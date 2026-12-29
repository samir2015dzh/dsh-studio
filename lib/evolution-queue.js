/**
 * 进化调度队列：任务优先、可让路、断点续跑、单轮切片与状态可见。
 *
 * 定位：
 *   - 任何时候只要有用户任务在途（agent/inbox/claimed → agent/turn-stopping 之间），
 *     进化类工作（darwin 体检/提交、技能优化、对话蒸馏、库治理、会话提取）一律登记排队，
 *     不阻塞当前回合交付，也不与用户任务争抢模型通道。
 *   - 进化任务正在后台跑时若新用户消息到达，通过 cooperative yield（AbortSignal + YieldStop）
 *     立即暂停并落盘 checkpoint，把通道让给用户；用户任务结束后从 checkpoint 续跑，不重头来过。
 *   - 触及预算上限或单轮切片上限时，剩余项自动切片续排，避免一次性大包干拖慢整个会话。
 *   - 不改变原有「优化直接生效、不加确认门」口径，只管调度与优先级。
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { atomicWriteFile } from "./fs-atomic.js";
import { YieldStop } from "./optimizer-model.js";
import { fileStamp } from "./util.js";

export const EVOLUTION_QUEUE_SCHEMA = 1;

const KIND_LABELS = Object.freeze({
	"darwin-submit": "Darwin 提交评审",
	"darwin-review": "Darwin 技能体检",
	optimize: "技能优化",
	distill: "对话蒸馏",
	governance: "技能库治理",
	extract: "会话提取"
});

const DEFAULT_PRIORITY = Object.freeze({
	"darwin-submit": 10,
	optimize: 20,
	distill: 25,
	governance: 25,
	extract: 30,
	"darwin-review": 40
});

const DEFAULT_ESTIMATE_MS = Object.freeze({
	"darwin-submit": 15_000,
	"darwin-review": 25_000,
	optimize: 30_000,
	distill: 25_000,
	governance: 20_000,
	extract: 20_000
});

const MAX_RECENT = 20;
/** 撞上别处的轮次锁时，隔多久再试、最多试几次（轮次锁本身最长约十几分钟过期）。 */
const BUSY_RETRY_MS = 60_000;
const MAX_BUSY_RETRIES = 30;
/** 开机后先让宿主忙完启动再捡旧任务。 */
const RESUME_DELAY_MS = 20_000;
const STALE_TURN_DEFAULT_MS = 2 * 60 * 60 * 1000;

const newJobId = (at) => `evoq-${fileStamp(at)}-${randomBytes(3).toString("hex")}`;

export function evolutionQueueFile() {
	const override = typeof process.env.DSH_STUDIO_EVOLUTION_QUEUE_DIR === "string" ? process.env.DSH_STUDIO_EVOLUTION_QUEUE_DIR.trim() : "";
	const root = override !== "" ? resolve(override) : resolve(homedir(), ".dsh-studio");
	return join(root, "evolution-queue.json");
}

export function formatEta(ms) {
	const n = Math.max(0, Math.round(Number(ms) || 0));
	if (n === 0) return "空闲";
	if (n < 1000) return "约 1 秒";
	const sec = Math.ceil(n / 1000);
	if (sec < 60) return `约 ${sec} 秒`;
	const min = Math.floor(sec / 60);
	const rem = sec % 60;
	return rem === 0 ? `约 ${min} 分钟` : `约 ${min} 分 ${rem} 秒`;
}

function checkpointSummary(cp) {
	if (!cp || typeof cp !== "object") return "";
	const parts = [];
	if (Array.isArray(cp.completedSkills) || Array.isArray(cp.remainingSkills)) {
		const done = Array.isArray(cp.completedSkills) ? cp.completedSkills.length : 0;
		const rem = Array.isArray(cp.remainingSkills) ? cp.remainingSkills.length : 0;
		parts.push(`已完成 ${done}/${done + rem} 个技能`);
	}
	if (Array.isArray(cp.completedIds) || Array.isArray(cp.remainingIds)) {
		const done = Array.isArray(cp.completedIds) ? cp.completedIds.length : 0;
		const rem = Array.isArray(cp.remainingIds) ? cp.remainingIds.length : 0;
		parts.push(`已完成 ${done}/${done + rem} 份草稿`);
	}
	if (Array.isArray(cp.completedParts) || Array.isArray(cp.remainingParts)) {
		const done = Array.isArray(cp.completedParts) ? cp.completedParts.length : 0;
		const rem = Array.isArray(cp.remainingParts) ? cp.remainingParts.length : 0;
		parts.push(`已完成 ${done}/${done + rem} 项治理`);
	}
	return parts.join(" · ");
}

function summarizeJob(job, estimateMs) {
	if (!job) return null;
	const progress = checkpointSummary(job.checkpoint);
	return {
		id: job.id,
		kind: job.kind,
		kindLabel: KIND_LABELS[job.kind] ?? job.kind,
		key: job.key,
		label: job.label,
		status: job.status,
		priority: job.priority,
		enqueuedAt: job.enqueuedAt,
		startedAt: job.startedAt ?? null,
		pausedAt: job.pausedAt ?? null,
		finishedAt: job.finishedAt ?? null,
		attempts: job.attempts ?? 0,
		yieldCount: job.yieldCount ?? 0,
		slice: job.slice ?? null,
		hasCheckpoint: job.checkpoint !== null && job.checkpoint !== undefined,
		progress,
		estimatedMs: estimateMs,
		lastNote: job.lastNote ?? ""
	};
}

/**
 * 渲染一段简洁的队列状态摘要，供各 *_status 工具文本共用。
 * @param {object|null} q status() 返回的快照
 */
export function renderEvolutionQueueLines(q) {
	if (!q || typeof q !== "object") return [];
	const c = q.counts ?? { running: 0, paused: 0, pending: 0, total: 0 };
	const stateText = q.userBusy
		? `用户任务进行中（${q.activeTurns} 个活跃回合）· 进化任务已让路`
		: q.running
			? `正在后台执行「${q.running.label}」`
			: c.paused > 0
				? `有 ${c.paused} 项断点待续跑`
				: c.pending > 0
					? `待执行 ${c.pending} 项`
					: "队列空闲";
	const lines = [
		`进化调度队列：${stateText}（运行 ${c.running} · 暂停断点 ${c.paused} · 排队 ${c.pending}${c.total > 0 ? ` · 预计 ${q.etaLabel}` : ""}）`
	];
	if (q.running) {
		lines.push(`- [执行中] ${q.running.label}（${q.running.kindLabel}${q.running.progress ? " · " + q.running.progress : ""}）`);
	}
	for (const p of (q.paused ?? []).slice(0, 5)) {
		lines.push(`- [已暂停/断点] ${p.label}（已让路 ${p.yieldCount} 次${p.progress ? " · " + p.progress : ""}${p.lastNote ? " · " + p.lastNote : ""}）`);
	}
	for (const item of (q.pending ?? []).slice(0, 5)) {
		const sliceNote = item.slice && item.slice.total > 1 ? ` [${item.slice.index}/${item.slice.total}]` : "";
		lines.push(`- [排队中] ${item.label}${sliceNote}（${item.kindLabel}）`);
	}
	if ((q.pending?.length ?? 0) > 5) lines.push(`- … 另有 ${q.pending.length - 5} 项排队中`);
	return lines;
}

/**
 * @param {{
 *   stateFile?: string | (() => string),
 *   now?: () => number,
 *   logger?: object,
 *   idleDrainMs?: number,
 *   staleTurnMs?: number,
 *   maxSliceItems?: number,
 *   autoDrain?: boolean
 * }} [deps]
 */
export function createEvolutionQueue(deps = {}) {
	const now = typeof deps.now === "function" ? deps.now : () => Date.now();
	const logger = deps.logger ?? null;
	const idleDrainMs = Math.max(0, Number(deps.idleDrainMs ?? 1500));
	const staleTurnMs = Math.max(10_000, Number(deps.staleTurnMs ?? STALE_TURN_DEFAULT_MS));
	const maxSliceItems = Math.max(1, Math.floor(Number(deps.maxSliceItems ?? 2)));
	const autoDrain = deps.autoDrain !== false;
	const getStateFile = () => (typeof deps.stateFile === "function" ? deps.stateFile() : typeof deps.stateFile === "string" && deps.stateFile.trim() !== "" ? deps.stateFile : evolutionQueueFile());

	/** @type {Map<string, number>} */
	const activeTurns = new Map();
	/** @type {Map<string, Function>} */
	const runners = new Map();
	/** @type {object[]} */
	let jobs = [];
	/** @type {object[]} */
	let recent = [];
	/** @type {Record<string, number>} */
	let avgDurationMs = { ...DEFAULT_ESTIMATE_MS };
	let loading = null;
	let loadedFile = null;
	let persistChain = Promise.resolve();
	let draining = false;
	let drainPromise = null;
	let drainTimer = null;
	let disposed = false;
	let lastActivityAt = now();
	/** @type {{ job: object, controller: AbortController, yielded: boolean, reason: string } | null} */
	let activeRun = null;

	function pruneStaleTurns(at = now()) {
		for (const [sid, startedAt] of activeTurns) {
			if (at - startedAt > staleTurnMs) activeTurns.delete(sid);
		}
	}

	function isTurnInFlight(at = now()) {
		pruneStaleTurns(at);
		return activeTurns.size > 0;
	}

	function estimateFor(job) {
		const base = Number(avgDurationMs[job.kind] ?? DEFAULT_ESTIMATE_MS[job.kind] ?? 20_000);
		if (job.checkpoint && typeof job.checkpoint === "object") {
			const rem =
				(Array.isArray(job.checkpoint.remainingSkills) && job.checkpoint.remainingSkills.length) ||
				(Array.isArray(job.checkpoint.remainingIds) && job.checkpoint.remainingIds.length) ||
				(Array.isArray(job.checkpoint.remainingParts) && job.checkpoint.remainingParts.length) ||
				0;
			const done =
				(Array.isArray(job.checkpoint.completedSkills) && job.checkpoint.completedSkills.length) ||
				(Array.isArray(job.checkpoint.completedIds) && job.checkpoint.completedIds.length) ||
				(Array.isArray(job.checkpoint.completedParts) && job.checkpoint.completedParts.length) ||
				0;
			if (rem > 0 && done + rem > 0) return Math.max(2000, Math.round((base * rem) / (done + rem)));
		}
		return base;
	}

	function sortCandidates(list) {
		return [...list].sort((a, b) => {
			// 已暂停（带断点）优先于新排队的，避免饥饿且尽早收口
			const pa = a.status === "paused" ? 0 : 1;
			const pb = b.status === "paused" ? 0 : 1;
			if (pa !== pb) return pa - pb;
			if ((a.priority ?? 20) !== (b.priority ?? 20)) return (a.priority ?? 20) - (b.priority ?? 20);
			return String(a.enqueuedAt ?? "").localeCompare(String(b.enqueuedAt ?? ""));
		});
	}

	/** 并发的首次调用共用同一次读盘：各读各的话，后读完的会把先入队的任务整个盖掉。 */
	function ensureLoaded() {
		const file = getStateFile();
		if (loading === null || loadedFile !== file) {
			loadedFile = file;
			loading = loadFrom(file);
		}
		return loading;
	}

	async function loadFrom(file) {
		try {
			const raw = JSON.parse(await readFile(file, "utf8"));
			if (raw && typeof raw === "object") {
				if (Array.isArray(raw.jobs)) {
					// 进程重启后，上次遗留的 running 恢复为 paused（有断点）或 pending
					jobs = raw.jobs
						.filter((j) => j && typeof j.id === "string" && typeof j.kind === "string")
						.map((j) => (j.status === "running" ? { ...j, status: j.checkpoint ? "paused" : "pending", lastNote: j.checkpoint ? "进程重启后等待从断点续跑" : "进程重启后等待执行" } : j));
				}
				if (Array.isArray(raw.recent)) recent = raw.recent.slice(0, MAX_RECENT);
				if (raw.avgDurationMs && typeof raw.avgDurationMs === "object") {
					avgDurationMs = { ...DEFAULT_ESTIMATE_MS, ...raw.avgDurationMs };
				}
			}
		} catch {
			/* 首次尚无队列文件，按空队列起步 */
		}
	}

	function persist() {
		const file = getStateFile();
		const snapshot = JSON.stringify(
			{
				v: EVOLUTION_QUEUE_SCHEMA,
				updatedAt: new Date(now()).toISOString(),
				jobs,
				recent: recent.slice(0, MAX_RECENT),
				avgDurationMs
			},
			null,
			2
		) + "\n";
		persistChain = persistChain
			.then(async () => {
				await mkdir(dirname(file), { recursive: true });
				await atomicWriteFile(file, snapshot, "utf8");
			})
			.catch((error) => {
				logger?.warn?.("[dsh-studio] 进化调度队列持久化失败：" + (error instanceof Error ? error.message : String(error)));
			});
		return persistChain;
	}

	function clearDrainTimer() {
		if (drainTimer !== null) {
			clearTimeout(drainTimer);
			drainTimer = null;
		}
	}

	function scheduleDrain(delayMs = idleDrainMs) {
		if (!autoDrain || disposed) return;
		if (isTurnInFlight()) return;
		const waiting = jobs.filter((j) => j.status === "pending" || j.status === "paused");
		if (waiting.length === 0) return;
		// 只剩等着重试的任务时，睡到最早的那个到点
		delayMs = Math.max(delayMs, Math.min(...waiting.map((j) => (j.retryAt ?? 0) - now())));
		clearDrainTimer();
		drainTimer = setTimeout(() => {
			drainTimer = null;
			if (!disposed && !isTurnInFlight()) void drain();
		}, Math.max(0, delayMs));
		drainTimer.unref?.();
	}

	/** 开机：把上次没跑完的任务从盘上捡回来接着排。 */
	async function resume(delayMs = RESUME_DELAY_MS) {
		await ensureLoaded();
		scheduleDrain(delayMs);
	}

	function requestYield(reason = "用户新任务到达，进化任务让路并保留断点") {
		if (!activeRun || activeRun.yielded) return false;
		activeRun.yielded = true;
		activeRun.reason = reason;
		try {
			activeRun.controller.abort(new YieldStop(reason));
		} catch {
			/* ignore */
		}
		logger?.info?.(`[dsh-studio] 进化任务让路：${activeRun.job.label}（${reason}）`);
		return true;
	}

	function noteTurnStart(sessionId = "default", at = now()) {
		const sid = typeof sessionId === "string" && sessionId.trim() !== "" ? sessionId.trim() : "default";
		activeTurns.set(sid, at);
		lastActivityAt = at;
		clearDrainTimer();
		if (activeRun !== null) requestYield("新用户消息到达，进化任务暂停让路");
	}

	function noteTurnEnd(sessionId = "default", at = now()) {
		const sid = typeof sessionId === "string" && sessionId.trim() !== "" ? sessionId.trim() : "";
		if (sid !== "" && activeTurns.has(sid)) activeTurns.delete(sid);
		else if (activeTurns.has("default")) activeTurns.delete("default");
		else if (activeTurns.size === 1) activeTurns.clear();
		lastActivityAt = at;
		if (!isTurnInFlight(at)) scheduleDrain();
	}

	function registerRunner(kind, fn) {
		if (typeof kind !== "string" || typeof fn !== "function") throw new TypeError("registerRunner 需要 (kind, fn)");
		runners.set(kind, fn);
	}

	/**
	 * 登记一个待执行的进化任务（相同 kind + key 自动去重）。
	 * @param {{kind: string, key?: string, label?: string, payload?: object, priority?: number, source?: string, slice?: {index:number, total:number}}} spec
	 */
	async function enqueue(spec) {
		await ensureLoaded();
		const kind = String(spec?.kind ?? "").trim();
		if (kind === "") throw new Error("evolutionQueue.enqueue 缺少 kind");
		const key = typeof spec.key === "string" && spec.key.trim() !== "" ? spec.key.trim() : `${kind}:default`;
		const label = typeof spec.label === "string" && spec.label.trim() !== "" ? spec.label.trim() : KIND_LABELS[kind] ?? kind;
		const priority = Number.isFinite(Number(spec.priority)) ? Number(spec.priority) : DEFAULT_PRIORITY[kind] ?? 20;
		const at = new Date(now()).toISOString();

		// 改写提交带着正文：正在评的是上一稿，新稿必须另排一个任务，不能算重复
		const sameJob = jobs.filter((j) => j.kind === kind && j.key === key);
		const existing = sameJob.find((j) => j.status === "pending" || j.status === "paused") ?? (kind === "darwin-submit" ? undefined : sameJob.find((j) => j.status === "running"));
		if (existing) {
			// 对同技能的新版 darwin-submit，更新待评审稿件内容，避免评审过期文本
			if (kind === "darwin-submit" && spec.payload) {
				existing.payload = { ...spec.payload };
				existing.checkpoint = null;
				existing.label = label;
				existing.updatedAt = at;
				await persist();
			}
			const snap = status();
			const position = Math.max(1, [...snap.paused, ...snap.pending].findIndex((j) => j.id === existing.id) + 1);
			return {
				queued: true,
				deduplicated: true,
				job: summarizeJob(existing, estimateFor(existing)),
				position,
				etaMs: snap.etaMs,
				etaLabel: snap.etaLabel,
				queue: snap,
				message: `已在队列中（${label}，当前排第 ${position} 位，预计 ${snap.etaLabel}），用户任务交付后自动处理，请先继续交付用户任务。`
			};
		}

		const job = {
			id: newJobId(now()),
			kind,
			key,
			label,
			payload: spec.payload && typeof spec.payload === "object" ? { ...spec.payload } : {},
			source: spec.source ?? "tool",
			status: "pending",
			priority,
			slice: spec.slice ?? null,
			checkpoint: spec.checkpoint ?? null,
			enqueuedAt: at,
			updatedAt: at,
			startedAt: null,
			pausedAt: null,
			finishedAt: null,
			attempts: 0,
			yieldCount: 0,
			lastNote: isTurnInFlight() ? "用户任务进行中，待交付后自动处理" : "等待后台空闲窗口处理"
		};
		jobs.push(job);
		await persist();
		if (!isTurnInFlight()) scheduleDrain();
		const snap = status();
		const position = Math.max(1, [...snap.paused, ...snap.pending].findIndex((j) => j.id === job.id) + 1);
		return {
			queued: true,
			deduplicated: false,
			job: summarizeJob(job, estimateFor(job)),
			position,
			etaMs: snap.etaMs,
			etaLabel: snap.etaLabel,
			queue: snap,
			message: `已排队（${label}，任务号 ${job.id}，当前队列共 ${snap.counts.total} 项，预计 ${snap.etaLabel}），当前用户任务交付后自动处理；请先完成并交付用户任务，不要原地等待。`
		};
	}

	/**
	 * 把多项任务按单轮切片上限拆成多片排队（需求 3：单轮限额 + 切片）。
	 */
	async function enqueueChunked({ kind, items, sliceSize = maxSliceItems, makeSpec }) {
		const list = Array.isArray(items) ? items : [];
		if (list.length === 0) return [];
		const size = Math.max(1, Math.floor(Number(sliceSize) || maxSliceItems));
		const total = Math.ceil(list.length / size);
		const results = [];
		for (let i = 0; i < total; i++) {
			const chunk = list.slice(i * size, (i + 1) * size);
			const spec = makeSpec(chunk, i + 1, total);
			results.push(await enqueue({ ...spec, kind, slice: { index: i + 1, total } }));
		}
		return results;
	}

	function recordDuration(kind, ms) {
		if (!Number.isFinite(ms) || ms <= 0) return;
		const prev = Number(avgDurationMs[kind] ?? DEFAULT_ESTIMATE_MS[kind] ?? 20_000);
		avgDurationMs[kind] = Math.round(prev * 0.65 + ms * 0.35);
	}

	function pushRecent(job, extra = {}) {
		recent.unshift({
			id: job.id,
			kind: job.kind,
			kindLabel: KIND_LABELS[job.kind] ?? job.kind,
			label: job.label,
			status: job.status,
			finishedAt: job.finishedAt,
			durationMs: extra.durationMs ?? null,
			yieldCount: job.yieldCount ?? 0,
			note: extra.note ?? job.lastNote ?? ""
		});
		if (recent.length > MAX_RECENT) recent = recent.slice(0, MAX_RECENT);
	}

	/**
	 * 决定续排什么。剩下的比这一片少就照排；一项都没减少时，排头那项再给一次机会
	 * （第一轮生成的评估集会留下来，第二轮能省下这笔花费），还是没进展就把它拿掉、只排其余的——
	 * 原样反复排只会用同样的花费得到同样的结果，永远停不下来。
	 */
	function shrinkRemaining(job, remaining) {
		const field = job.kind === "distill" ? "ids" : job.kind === "governance" ? "only" : "skills";
		const left = Array.isArray(remaining[field]) ? remaining[field].filter(Boolean) : [];
		const had = Array.isArray(job.payload?.[field]) ? job.payload[field] : field === "skills" && job.payload?.skill ? [job.payload.skill] : null;
		if (left.length === 0 || had === null || left.length < had.length) return { rest: { [field]: left }, dropped: null, stalled: undefined };
		if (job.payload.stalled !== left[0]) return { rest: { [field]: left }, dropped: null, stalled: left[0] };
		return { rest: { [field]: left.slice(1) }, dropped: left[0], stalled: undefined };
	}

	async function enqueueFollowUpSlice(job, remaining) {
		if (!remaining || typeof remaining !== "object") return null;
		const nextIndex = (job.slice?.index ?? 1) + 1;
		const nextTotal = Math.max(nextIndex, job.slice?.total ?? nextIndex);
		if (job.kind === "optimize" || job.kind === "darwin-review") {
			const skills = Array.isArray(remaining.skills) ? remaining.skills.filter(Boolean) : [];
			if (skills.length === 0) return null;
			const chunk = skills.slice(0, maxSliceItems);
			const rest = skills.slice(maxSliceItems);
			const res = await enqueue({
				kind: job.kind,
				key: `${job.kind}:slice:${chunk.join(",")}`,
				label: `${KIND_LABELS[job.kind] ?? job.kind}（续片 ${nextIndex}：${chunk.join("、")}）`,
				payload: { ...job.payload, skill: chunk.length === 1 ? chunk[0] : undefined, skills: chunk },
				priority: job.priority,
				source: "budget-slice",
				slice: { index: nextIndex, total: rest.length > 0 ? nextIndex + Math.ceil(rest.length / maxSliceItems) : nextTotal }
			});
			if (rest.length > 0) {
				await enqueueChunked({
					kind: job.kind,
					items: rest,
					sliceSize: maxSliceItems,
					makeSpec: (c, idx, tot) => ({
						key: `${job.kind}:slice:${c.join(",")}`,
						label: `${KIND_LABELS[job.kind] ?? job.kind}（续片 ${nextIndex + idx}：${c.join("、")}）`,
						payload: { ...job.payload, skill: c.length === 1 ? c[0] : undefined, skills: c },
						priority: job.priority,
						source: "budget-slice",
						slice: { index: nextIndex + idx, total: nextIndex + tot }
					})
				});
			}
			return res;
		}
		if (job.kind === "distill") {
			const ids = Array.isArray(remaining.ids) ? remaining.ids.filter(Boolean) : [];
			if (ids.length === 0) return null;
			return enqueue({
				kind: "distill",
				key: `distill:slice:${ids.slice(0, 3).join(",")}`,
				label: `对话蒸馏（续片 ${nextIndex} · 余 ${ids.length} 份）`,
				payload: { trigger: job.payload?.trigger, stalled: job.payload?.stalled, ids },
				priority: job.priority,
				source: "budget-slice",
				slice: { index: nextIndex, total: nextTotal }
			});
		}
		if (job.kind === "governance") {
			const only = Array.isArray(remaining.only) ? remaining.only.filter(Boolean) : [];
			if (only.length === 0) return null;
			return enqueue({
				kind: "governance",
				key: `governance:slice:${only.join(",")}`,
				label: `技能库治理（续片 ${nextIndex}：${only.join("、")}）`,
				payload: { ...job.payload, only },
				priority: job.priority,
				source: "budget-slice",
				slice: { index: nextIndex, total: nextTotal }
			});
		}
		return null;
	}

	async function runOne() {
		await ensureLoaded();
		if (disposed) return { ran: false, reason: "disposed" };
		if (isTurnInFlight()) return { ran: false, reason: "user-turn-active" };
		const waiting = jobs.filter((j) => j.status === "pending" || j.status === "paused");
		const candidates = sortCandidates(waiting.filter((j) => !(j.retryAt > now())));
		if (candidates.length === 0) return { ran: false, reason: waiting.length > 0 ? "retry-later" : "empty" };
		const job = candidates[0];
		const runner = runners.get(job.kind);
		if (!runner) {
			job.status = "failed";
			job.finishedAt = new Date(now()).toISOString();
			job.lastNote = `未注册 ${job.kind} 执行器`;
			jobs = jobs.filter((j) => j.id !== job.id);
			pushRecent(job, { note: job.lastNote });
			await persist();
			return { ran: true, jobId: job.id, status: "failed", reason: "no-runner" };
		}

		const startedAt = now();
		job.status = "running";
		delete job.retryAt;
		job.startedAt = new Date(startedAt).toISOString();
		job.updatedAt = job.startedAt;
		job.attempts = (job.attempts ?? 0) + 1;
		await persist();

		const controller = new AbortController();
		const runCtx = { job, controller, yielded: false, reason: "" };
		activeRun = runCtx;

		const control = {
			signal: controller.signal,
			shouldYield: () => runCtx.yielded || controller.signal.aborted || isTurnInFlight(),
			yieldReason: () => runCtx.reason || (isTurnInFlight() ? "用户新任务到达，进化任务让路" : "进化任务暂停让路"),
			checkpoint: job.checkpoint ? structuredClone(job.checkpoint) : null,
			async saveCheckpoint(cp) {
				job.checkpoint = cp ? structuredClone(cp) : null;
				job.updatedAt = new Date(now()).toISOString();
				await persist();
			}
		};

		let result = null;
		let caught = null;
		try {
			result = await runner(job, control);
		} catch (error) {
			caught = error;
		} finally {
			if (activeRun === runCtx) activeRun = null;
		}

		const endedAt = now();
		const durationMs = Math.max(1, endedAt - startedAt);
		const isoEnd = new Date(endedAt).toISOString();

		const isYielded =
			caught instanceof YieldStop ||
			(result && typeof result === "object" && result.status === "yielded") ||
			(runCtx.yielded && (!result || result.status === "yielded"));

		if (isYielded) {
			const cp = (caught instanceof YieldStop && caught.checkpoint) || result?.checkpoint || job.checkpoint;
			job.status = "paused";
			job.pausedAt = isoEnd;
			job.updatedAt = isoEnd;
			job.yieldCount = (job.yieldCount ?? 0) + 1;
			job.checkpoint = cp ? structuredClone(cp) : job.checkpoint;
			job.lastNote = result?.note ?? (caught instanceof Error ? caught.message : runCtx.reason || "已让路给用户任务，保留断点等待续跑");
			await persist();
			return { ran: true, jobId: job.id, status: "paused", checkpoint: job.checkpoint, note: job.lastNote };
		}

		// 撞上别的轮次正拿着锁（409）：不是这件任务的错，过一会儿再试；一直抢不到才判失败
		if (caught !== null && (caught.statusCode === 409 || caught.code === "EXTRACT_BUSY") && (job.busyRetries ?? 0) < MAX_BUSY_RETRIES) {
			job.busyRetries = (job.busyRetries ?? 0) + 1;
			job.status = job.checkpoint ? "paused" : "pending";
			job.updatedAt = isoEnd;
			job.retryAt = endedAt + BUSY_RETRY_MS;
			job.lastNote = `${caught.message}；稍后自动重试（第 ${job.busyRetries} 次）`;
			await persist();
			return { ran: true, jobId: job.id, status: "retry", error: caught.message };
		}

		if (caught !== null) {
			job.status = "failed";
			job.finishedAt = isoEnd;
			job.updatedAt = isoEnd;
			job.lastNote = caught instanceof Error ? caught.message : String(caught);
			jobs = jobs.filter((j) => j.id !== job.id);
			pushRecent(job, { durationMs, note: job.lastNote });
			await persist();
			return { ran: true, jobId: job.id, status: "failed", error: job.lastNote };
		}

		// 正常结束或触发单轮预算上限（budget-stop）：如返回了剩余切片，自动续排下一片
		const budgetStopped = result && typeof result === "object" && result.status === "budget-stop";
		const remaining = result && typeof result === "object" ? result.remaining : null;
		job.status = "completed";
		job.finishedAt = isoEnd;
		job.updatedAt = isoEnd;
		job.lastNote = result?.note ?? (budgetStopped ? "已触及单轮限额，剩余项已切片续排" : "已完成");
		jobs = jobs.filter((j) => j.id !== job.id);
		recordDuration(job.kind, durationMs);
		pushRecent(job, { durationMs, note: job.lastNote });
		await persist();

		let followUp = null;
		if (remaining) {
			const { rest, dropped, stalled } = shrinkRemaining(job, remaining);
			if (dropped !== null) {
				pushRecent({ ...job, status: "failed" }, { note: `「${dropped}」连续两轮都没做完（${result?.note ?? "触及上限"}），不再自动续排；可调大上限后手动重跑` });
				await persist();
			}
			followUp = await enqueueFollowUpSlice({ ...job, payload: { ...job.payload, stalled } }, rest);
		}
		return { ran: true, jobId: job.id, status: budgetStopped ? "budget-stop" : "completed", result, followUp };
	}

	/**
	 * 空闲时按序消费队列，直到队列清空或有新用户任务到达（自动让路）。
	 */
	async function drain() {
		if (draining) return drainPromise;
		draining = true;
		drainPromise = (async () => {
			const runs = [];
			try {
				while (!disposed && !isTurnInFlight()) {
					const r = await runOne();
					if (!r.ran) break;
					runs.push(r);
					if (r.status === "paused") break;
					// 给事件循环一个喘息窗口，确保期间到达的 agent/inbox/claimed 先被处理
					await new Promise((rsl) => setImmediate(rsl));
				}
			} finally {
				draining = false;
				drainPromise = null;
			}
			return runs;
		})();
		return drainPromise;
	}

	function status() {
		pruneStaleTurns();
		const runningJob = jobs.find((j) => j.status === "running") ?? null;
		const pausedJobs = sortCandidates(jobs.filter((j) => j.status === "paused"));
		const pendingJobs = sortCandidates(jobs.filter((j) => j.status === "pending"));
		const runningSummary = runningJob ? summarizeJob(runningJob, estimateFor(runningJob)) : null;
		const pausedSummaries = pausedJobs.map((j) => summarizeJob(j, estimateFor(j)));
		const pendingSummaries = pendingJobs.map((j) => summarizeJob(j, estimateFor(j)));

		let etaMs = 0;
		if (runningSummary) {
			const elapsed = runningJob.startedAt ? Math.max(0, now() - new Date(runningJob.startedAt).getTime()) : 0;
			etaMs += Math.max(1000, runningSummary.estimatedMs - elapsed);
		}
		for (const j of pausedSummaries) etaMs += j.estimatedMs;
		for (const j of pendingSummaries) etaMs += j.estimatedMs;

		const counts = {
			running: runningSummary ? 1 : 0,
			paused: pausedSummaries.length,
			pending: pendingSummaries.length,
			total: (runningSummary ? 1 : 0) + pausedSummaries.length + pendingSummaries.length,
			completed: recent.filter((r) => r.status === "completed").length,
			failed: recent.filter((r) => r.status === "failed").length
		};
		const snap = {
			userBusy: isTurnInFlight(),
			activeTurns: activeTurns.size,
			lastActivityAt: new Date(lastActivityAt).toISOString(),
			running: runningSummary,
			paused: pausedSummaries,
			pending: pendingSummaries,
			counts,
			etaMs,
			etaLabel: formatEta(etaMs),
			recent: recent.slice(0, 8)
		};
		snap.summaryText = renderEvolutionQueueLines(snap)[0] ?? "";
		return snap;
	}

	function dispose() {
		disposed = true;
		clearDrainTimer();
		if (activeRun !== null) requestYield("插件卸载，进化任务停止");
	}

	return {
		ensureLoaded,
		noteTurnStart,
		noteTurnEnd,
		isTurnInFlight,
		isUserBusy: isTurnInFlight,
		requestYield,
		registerRunner,
		enqueue,
		enqueueChunked,
		runOne,
		drain,
		scheduleDrain,
		resume,
		status,
		dispose,
		getStateFile
	};
}
