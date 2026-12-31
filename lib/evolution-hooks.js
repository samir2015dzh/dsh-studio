/**
 * 宿主事件 → 遥测与版本归属。全部是旁路：每个监听器自己 try/catch，
 * 出错只丢统计，绝不改变工具调用的结果，也不把异常抛回宿主。
 *
 *   - tools/execute（环绕）：记调用开始时间；把「谁、哪个会话」挂进写上下文，内层的
 *     skill / 注册表写入点据此填 actor 与来源会话 id；模型直接用 write/edit 类工具改
 *     skill 根下的 SKILL.md 时，前后各取一次状态记版本。
 *   - tools/result（只读通知）：skill 工具 → skill.trigger；DSH 原生 mcp__<server>__<tool>
 *     → mcp.call(via=native)。本插件自己的 mcp_call / eager 工具由 McpRuntime.call 计时记录，
 *     这里跳过，避免重复计数。
 *   - agent/inbox/claimed：轮次开始，记一次本轮模型可见的 MCP 目录候选（catalog.inject）。
 *   - 用户用 `/技能名` 调用 skill → skill.inject（见 onSkillInvocation）。
 *   - agent/turn-stopping：轮次结束，出 catalog.outcome（看了 / 用了 / 看了没用）。
 */
import { isAbsolute, resolve } from "node:path";
import { isUnderSkillRoot } from "./scanner.js";
import { errorClassOf } from "./telemetry.js";
import { captureSkillBefore, recordSkillAfter } from "./versions.js";
import { runWithWriteContext, sessionIdOf } from "./write-context.js";

/** 会写文件的宿主工具名（与 darwin.js 的 WRITE_TOOLS 同口径）。 */
const WRITE_TOOLS = new Set(["write", "edit", "apply_patch", "write_file", "multi_edit"]);
const START_CAP = 5000;
const SKILL_MD_RE = /(^|[\\/])SKILL\.md$/i;
const PATCH_FILE_RE = /^\*\*\*\s+(?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/;

/** DSH 原生 MCP 工具名 `mcp__<server>__<tool>` → {server, tool}；不是这个形态返回 null。 */
export function parseNativeMcpName(name) {
	const m = /^mcp__(.+?)__(.+)$/.exec(String(name ?? ""));
	return m ? { server: m[1], tool: m[2] } : null;
}

/**
 * 会话的工作目录：apply_patch 的路径相对它。DSH 把它记在会话头里；取不到才退回进程目录——
 * 那是 DSH 自己的启动目录，拿它拼相对路径会指到别处，模型改的技能就漏记、无人值守守卫也拦不住。
 */
export function cwdOfAgent(agent) {
	const raw = agent?.session?.header?.cwd ?? agent?.cwd ?? agent?.meta?.cwd ?? agent?.options?.cwd;
	return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : process.cwd();
}

/**
 * 从写类工具参数里提取命中的 SKILL.md 路径列表（去重）。
 * DSH 0.3.0 默认文件编辑工具切换为 `apply_patch`，其参数是 `{ input: "*** Begin Patch..." }`
 * 而非 `file_path` / `path`；这里同时认两种形态。
 * @param {string} toolName
 * @param {object} args
 * @param {string} [cwd]
 * @returns {string[]}
 */
export function skillFilesOfToolArgs(toolName, args, cwd) {
	if (!args || typeof args !== "object") return [];
	const found = [];
	const push = (raw) => {
		const trimmed = typeof raw === "string" ? raw.trim() : "";
		if (trimmed === "" || !SKILL_MD_RE.test(trimmed)) return;
		const full = isAbsolute(trimmed) ? trimmed : cwd ? resolve(cwd, trimmed) : trimmed;
		if (!found.includes(full)) found.push(full);
	};
	if (typeof args.file_path === "string") push(args.file_path);
	if (typeof args.path === "string") push(args.path);
	if (toolName === "apply_patch") {
		const patchText = typeof args.input === "string" ? args.input : typeof args.patch === "string" ? args.patch : "";
		if (patchText !== "") {
			for (const line of patchText.split(/\r?\n/)) {
				const m = PATCH_FILE_RE.exec(line);
				if (m !== null) push(m[1]);
			}
		}
	}
	return found;
}

/**
 * 用户用 `/技能名` 调用技能时回调 fn({ sid, name })。
 * 宿主在组装这一轮时才注入带 `source.kind = skill-invocation` 的消息，它不经过收件箱，只在会话事件里看得到；
 * 早先的宿主走收件箱，两处都听，按消息 id 去重。
 * @param {(event: string, fn: Function) => void} on 注册监听（调用方负责旧宿主没有该事件的情形）
 */
export function onSkillInvocation(on, fn) {
	let lastId = null;
	const see = (message, sid) => {
		if (message?.source?.kind !== "skill-invocation" || typeof message.source.name !== "string") return;
		if (message.id !== undefined && message.id === lastId) return;
		lastId = message.id;
		fn({ sid, name: message.source.name });
	};
	on("session/event", (session, event) => {
		if (event?.type === "user/message") see(event.data, sessionIdOf(session));
	});
	on("agent/inbox/claimed", (payload) => see(payload?.message, sessionIdOf(payload?.agent)));
}

/**
 * @param {object} ctx 宿主 ctx（需要 ctx.on）
 * @param {{
 *   telemetry: ReturnType<import("./telemetry.js").createTelemetry>,
 *   studioToolNames: Set<string>,
 *   catalogCandidates: () => Promise<{servers: string[], toolCount: number} | null>,
 *   logger?: object
 * }} deps
 */
export function installEvolutionHooks(ctx, deps) {
	if (typeof ctx?.on !== "function") return () => {};
	const { telemetry, studioToolNames, catalogCandidates } = deps;
	const starts = new Map();
	const disposers = [];
	const on = (event, fn) => {
		try {
			const d = ctx.on(event, fn);
			if (typeof d === "function") disposers.push(d);
		} catch {
			/* 旧宿主没有这个事件：放弃这一项统计 */
		}
	};
	const keyOf = (exec) => exec?.token ?? exec?.callId;

	on("tools/execute", (exec, next) => {
		let meta = null;
		let skillFiles = [];
		let cwd;
		try {
			const key = keyOf(exec);
			if (key !== undefined) {
				if (starts.size > START_CAP) starts.clear();
				starts.set(key, Date.now());
			}
			const sid = sessionIdOf(exec?.agent);
			const toolName = String(exec?.name ?? "unknown");
			meta = { actor: "model:" + toolName, ...(sid !== "" ? { sessionId: sid } : {}) };
			cwd = cwdOfAgent(exec?.agent);
			if (WRITE_TOOLS.has(toolName)) skillFiles = skillFilesOfToolArgs(toolName, exec?.arguments, cwd);
		} catch {
			meta = null;
		}
		if (meta === null) return next();
		if (skillFiles.length === 0) return runWithWriteContext(meta, () => next());
		// 模型直接改 SKILL.md：前后各取一次状态（只在 skill 根之内才记）
		return runWithWriteContext(meta, async () => {
			const tracked = [];
			for (const skillFile of skillFiles) {
				try {
					const root = await isUnderSkillRoot(skillFile, cwd);
					if (root !== null) tracked.push({ skillFile, before: await captureSkillBefore(skillFile) });
				} catch {
					/* 旁路 */
				}
			}
			const result = await next();
			if (tracked.length > 0 && result?.isError !== true) {
				for (const { skillFile, before } of tracked) {
					await recordSkillAfter(skillFile, before, { action: "edit", reason: "模型用 " + String(exec?.name) + " 工具直接改写" });
				}
			}
			return result;
		});
	});

	on("tools/result", (exec, result) => {
		try {
			const name = String(exec?.name ?? "");
			const key = keyOf(exec);
			const started = key === undefined ? undefined : starts.get(key);
			if (key !== undefined) starts.delete(key);
			const ms = started === undefined ? undefined : Date.now() - started;
			const sid = sessionIdOf(exec?.agent);
			const ok = result?.isError !== true;
			const err = ok ? undefined : errorClassOf(result?.error);
			if (name === "skill") {
				const skill = typeof exec?.arguments?.name === "string" ? exec.arguments.name : "";
				if (skill !== "") void telemetry.record("skill.trigger", { sid, skill, via: "skill-tool", ok, ms, err });
				return;
			}
			if (name === "mcp_call" || studioToolNames.has(name)) return; // McpRuntime.call 已记
			const parsed = parseNativeMcpName(name);
			if (parsed !== null) void telemetry.record("mcp.call", { sid, server: parsed.server, tool: parsed.tool, via: "native", ok, ms, err });
		} catch {
			/* 旁路 */
		}
	});

	onSkillInvocation(on, ({ sid, name }) => {
		if (sid !== "") void telemetry.record("skill.inject", { sid, skill: name, via: "user-invocation", ok: true });
	});

	on("agent/inbox/claimed", (payload) => {
		try {
			const sid = sessionIdOf(payload?.agent);
			if (sid === "") return;
			const turn = Number(payload?.turn);
			const fresh = telemetry.beginTurn(sid, turn);
			if (!fresh) return;
			void Promise.resolve()
				.then(() => catalogCandidates())
				.then((catalog) => {
					if (catalog !== null && catalog.servers.length > 0) return telemetry.noteCatalogShown(sid, turn, catalog.servers, catalog.toolCount);
					return false;
				})
				.catch(() => {});
		} catch {
			/* 旁路 */
		}
	});

	on("agent/turn-stopping", (payload) => {
		try {
			const sid = sessionIdOf(payload?.agent);
			if (sid !== "") void telemetry.endTurn(sid, payload?.turn);
		} catch {
			/* 旁路 */
		}
	});

	return () => {
		for (const d of disposers.splice(0)) {
			try {
				d();
			} catch {
				/* ignore */
			}
		}
	};
}
