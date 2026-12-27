/**
 * dsh-studio 的「MCP 面」伴随插件——让没有 webServer 的 profile（典型：外部调度派发的
 * `dsh --profile acp` 会话）也能用上 studio 注册表里的 MCP。
 *
 * 为什么要单独一行插件：完整插件（index.js，cordis 名 `skill-manager`）的 inject 里有 `webServer`，
 * 而 ACP profile（dsh-base + dsh-acp-app）根本不组装 `dsh-host-webserver`——装进去也永远 PENDING，
 * mcp_call / mcp_load 一个都注册不上。webServer 又是异步 `Service.init` 起来的，不能改成「apply 时
 * 探一下有没有 webServer」：Desktop 上探的那一刻它可能还没起来，会误判成无头环境、两份工具撞名。
 *
 * 所以判定走「这个 profile 组装了什么」，而不是「此刻有什么服务」：loader 在任何插件 apply 之前
 * 就已把整棵条目树建好，`ctx.loader.entries()` 里有没有启用着的 `@deepseek-ai/dsh-host-webserver` 行与
 * 完整 studio 行是确定的。两者都在 → 完整插件会起来、MCP 面由它挂，本插件什么都不做（Desktop / web
 * 行为零变化）；否则 → 本插件挂 MCP 面。`mode: "on" | "off"` 可强制覆盖自动判定。
 * （ACP profile 里完整插件那一行由 scripts/acp-profile.mjs 在 profile 层显式关掉，免得每次启动都报一条
 *  「skill-manager pending (waiting for service: webServer)」；关没关都不影响本插件挂不挂。）
 *
 * 本插件只挂「用」的那一半，不挂「管」的那一半：
 *   - 挂：mcp_list / mcp_load / mcp_call / mcp_verify、eager 档的 mcp__<server>__<tool>、系统提示里的
 *     MCP 目录段、空闲回收与健康检查（和完整插件同一套 McpRuntime 口径，on-demand 仍是选中才连）。
 *   - 不挂：登记 / 注销 / 接管 / 面板路由、启动对账（不写任何 cordis.patch.yml）、启动预热（不为体检去连
 *     没被选中的 server）、技能与进化全家（提取 / 蒸馏 / 优化 / 治理 / 备份的定时器）。每派一条 ACP 会话就是
 *     一个新进程，这些批活在那里跑只会和 Desktop 抢锁、重复花钱。
 *   - 注册表在这里只读：注册表的唯一写入方仍是 Desktop 里的完整插件（「只在 studio 里登记一次」）。
 *     本进程观察到的工具清单 / 握手结论只留在内存里用，不回写 mcp.json，免得两个进程交错读-改-写。
 *   - 遥测照记（mcp.load / mcp.call / mcp.verify …，按日 append 的 jsonl），ACP 会话里的真实使用要算进 G4。
 */
import { createEagerMount } from "./mcp-eager-mount.js";
import { createMcpCatalogMount } from "./mcp-catalog-mount.js";
import { buildEagerTools, buildMcpCatalog, buildMcpTools, McpRuntime, McpStore, SWEEP_INTERVAL_MS } from "./mcp.js";
import { configureTelemetry } from "./telemetry.js";
import { interval } from "./timer-compat.js";

/** cordis 名：与完整插件的 `skill-manager` 区分开。 */
export const name = "skill-manager-mcp";
/** 只要工具与系统提示——刻意不要 webServer / llm / skills；定时器走 timer-compat，不进 inject（服务名随宿主版本变）。 */
export const inject = ["tools", "systemPrompt"];

/** 在无 webServer 的 profile 里挂出来的工具（注册表「管」的工具留在 Desktop）。 */
export const SURFACE_TOOL_NAMES = Object.freeze(["mcp_list", "mcp_load", "mcp_call", "mcp_verify"]);

/** 组装进 profile 就意味着有 webServer 的那一行插件。 */
export const WEBSERVER_PLUGIN = "@deepseek-ai/dsh-host-webserver";

/** 目录段名与完整插件一致：同一时刻只会有一方挂着（见 decideSurface）。 */
const CATALOG_SECTION = "plugin:dsh-studio:mcp";
const CATALOG_ORDER = 151;
const GUIDANCE_SECTION = "plugin:dsh-studio:mcp-surface";
const GUIDANCE_ORDER = 150;
const GUIDANCE =
	"本会话由 dsh-studio 的 MCP 面提供注册表里的 MCP（与 DSH Desktop 同一份注册表）：mcp_call {name, tool, args} 直接调用（按需连接，不需要先 load），" +
	"参数拿不准时 mcp_load {name, filter} 取 inputSchema，mcp_list 看档位与连接状态。登记 / 改档 / 接管等管理操作请在 DSH Desktop 的「Skill 工作台 → MCP」里做，本会话不提供。";

/** 一条 loader 条目的插件名（Entry.options.name）。 */
function entryName(entry) {
	const value = entry?.options?.name;
	return typeof value === "string" ? value : "";
}

/** 条目是否启用（Entry.disabled 已经叠了父级与 !!js 表达式）；取不到按启用算。 */
function entryEnabled(entry) {
	try {
		return entry?.disabled !== true;
	} catch {
		return true;
	}
}

/** 完整插件那一行的包名（cordis.patch.yml 里 `name: dsh-studio`）。 */
export const FULL_PLUGIN = "dsh-studio";

/**
 * 这个 profile 组装了什么：有没有启用着的 webServer 行、有没有启用着的完整 studio 行。
 * @returns {{webServer: boolean, fullStudio: boolean}|undefined} undefined = 看不到 loader（拿不准）
 */
export function profileComposition(ctx) {
	let loader;
	try {
		loader = typeof ctx?.get === "function" ? ctx.get("loader", false) : undefined;
		if (loader === undefined) loader = ctx?.loader;
	} catch {
		loader = undefined;
	}
	if (loader === undefined || loader === null || typeof loader.entries !== "function") return undefined;
	try {
		let webServer = false;
		let fullStudio = false;
		for (const entry of loader.entries()) {
			const pluginName = entryName(entry);
			if (pluginName === WEBSERVER_PLUGIN && entryEnabled(entry)) webServer = true;
			if (pluginName === FULL_PLUGIN && entryEnabled(entry)) fullStudio = true;
		}
		return { webServer, fullStudio };
	} catch {
		return undefined;
	}
}

/**
 * 要不要挂 MCP 面。
 *   - mode "off"：不挂；mode "on"：一定挂（自己确认 profile 里没有完整插件时用）。
 *   - mode "auto"（默认）：完整插件会起来（组装了 webServer、且完整插件那行启用着）→ 让给它；
 *     否则（没有 webServer，如 ACP；或完整插件那行被关掉）→ 挂；
 *     看不到 loader（拿不准）→ 不挂。宁可少一份也不撞名：撞名会让整批工具注册失败。
 * @returns {{mount: boolean, reason: string}}
 */
export function decideSurface(ctx, config) {
	const mode = typeof config?.mode === "string" ? config.mode : "auto";
	if (config?.enabled === false || mode === "off") return { mount: false, reason: "mode=off" };
	if (mode === "on") return { mount: true, reason: "mode=on" };
	const composed = profileComposition(ctx);
	if (composed === undefined) return { mount: false, reason: "看不到 loader 条目，无法确认 profile 组成，保守不挂（可设 mode: on 强制）" };
	if (composed.webServer && composed.fullStudio) return { mount: false, reason: "profile 组装了 dsh-host-webserver 与完整 studio，MCP 面由完整插件挂" };
	if (!composed.webServer) return { mount: true, reason: "profile 未组装 webServer（如 ACP），由本插件挂 MCP 面" };
	return { mount: true, reason: "完整 studio 那一行没启用，由本插件挂 MCP 面" };
}

/**
 * 注册表的只读外观：读照常（含 mtime 缓存与损坏闸状态），写一律不落盘。
 * mcp_load / mcp_verify 里「顺手把新清单 / 结论落盘」的那几步因此变成空操作，调用本身不受影响；
 * 返回值按「写成功后的条目」给，调用方拿去继续用不会拿到 undefined。
 */
export function readOnlyRegistry(store) {
	const merged = async (name, patch) => {
		const state = await store.load();
		const entry = state.servers.find((s) => s.name === name);
		return entry === undefined ? undefined : { ...entry, ...(patch ?? {}) };
	};
	return {
		readonly: true,
		load: () => store.load(),
		serial: (fn) => store.serial(fn),
		corruptStatus: typeof store.corruptStatus === "function" ? () => store.corruptStatus() : async () => null,
		save: async () => undefined,
		upsert: async (entry) => entry,
		patchServer: (name, patch) => merged(name, patch),
		patchSetting: async () => undefined,
		remove: async () => false,
		migrate: async () => null
	};
}

/**
 * @param ctx 宿主插件上下文（tools / systemPrompt）
 * @param config 组合行的 config：{ mode?: "auto"|"on"|"off", announceToAgent?: boolean, telemetry?: {enabled?, retentionDays?}, mcp?: {breaker?} }
 */
export function apply(ctx, config) {
	const decision = decideSurface(ctx, config);
	if (decision.mount === false) {
		ctx.logger?.debug?.(`[dsh-studio] MCP 面不挂：${decision.reason}`);
		return;
	}
	const announceToAgent = config?.announceToAgent !== false;
	configureTelemetry({
		logger: ctx.logger,
		enabled: config?.telemetry?.enabled !== false,
		retentionDays: config?.telemetry?.retentionDays
	});
	const mcpConfig = config?.mcp && typeof config.mcp === "object" ? config.mcp : {};
	const store = readOnlyRegistry(new McpStore({ logger: ctx.logger }));
	const runtime = new McpRuntime(ctx.logger, { breaker: mcpConfig.breaker });

	const catalogMount = createMcpCatalogMount(ctx, {
		name: CATALOG_SECTION,
		order: CATALOG_ORDER,
		build: () => buildMcpCatalog(store, runtime)
	});
	// 熔断开合 / 验证结论变化会改变目录候选：防抖重建（与完整插件同一口径）
	let refreshTimer;
	runtime.onCatalogStale = () => {
		if (refreshTimer !== void 0) return;
		refreshTimer = setTimeout(() => {
			refreshTimer = void 0;
			catalogMount.refresh();
		}, 1500);
		refreshTimer.unref?.();
	};
	const eagerMount = createEagerMount({
		build: () => buildEagerTools(store, runtime),
		register: (tool) => ctx.tools.register(tool),
		logger: ctx.logger
	});

	ctx.effect(() => {
		const tools = buildMcpTools(store, runtime, {}).filter((tool) => SURFACE_TOOL_NAMES.includes(tool.name));
		const disposers = tools.map((tool) => ctx.tools.register(tool));
		return () => {
			for (const dispose of disposers) dispose();
		};
	}, "dsh-studio: mcp surface tools");
	ctx.effect(() => () => eagerMount.dispose(), "dsh-studio: mcp surface eager");
	void eagerMount.mount();
	if (announceToAgent) {
		ctx.effect(() => ctx.systemPrompt.section({ name: GUIDANCE_SECTION, order: GUIDANCE_ORDER, text: GUIDANCE, interpolate: false }), "dsh-studio: mcp surface guidance");
		ctx.effect(() => {
			catalogMount.mount();
			return () => catalogMount.dispose();
		}, "dsh-studio: mcp surface catalog");
	}
	ctx.effect(() => () => {
		if (refreshTimer !== void 0) clearTimeout(refreshTimer);
		refreshTimer = void 0;
	}, "dsh-studio: mcp surface catalog refresh");
	// 空闲回收 + 只 ping 已连着的 server（不为体检去起进程），与完整插件同一个节奏
	interval(ctx, () => {
		void (async () => {
			try {
				await runtime.sweep(await store.load());
			} catch (error) {
				ctx.logger?.warn?.("[dsh-studio] MCP 空闲扫描失败：" + (error instanceof Error ? error.message : String(error)));
			}
			try {
				await runtime.pingConnected();
			} catch (error) {
				ctx.logger?.warn?.("[dsh-studio] MCP 健康检查失败：" + (error instanceof Error ? error.message : String(error)));
			}
		})();
	}, SWEEP_INTERVAL_MS);
	// 卸载时断开全部上游（stdio 档是子进程，不关会留孤儿）；返回 promise，宿主会等它
	ctx.effect(
		() => () =>
			runtime.closeAll().catch(() => {
				/* 卸载路径上不抛 */
			}),
		"dsh-studio: mcp surface runtime"
	);
	ctx.logger?.info?.(`[dsh-studio] MCP 面已挂载（${decision.reason}）：${SURFACE_TOOL_NAMES.join(" / ")}，注册表只读`);
}
