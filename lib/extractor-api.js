/**
 * 提取功能的对外面：面向模型的提取工具，以及设置面板调用的提取路由。
 * （从 index.js 拆出，逻辑未改。）
 */
import { tool } from "./tool-kit.js";
import {
	archiveCandidates,
	candidateFile,
	defaults as extractorDefaults,
	loadCandidates,
	parseCandidateDraft,
	recentSkills,
	runtimeState,
	saveCandidates,
	updateCandidate,
	writeSkillDual
} from "./extractor.js";
import { listArchived, loadState as loadLifecycleState, scanLifecycle } from "./lifecycle.js";
import { collectQualityMetrics } from "./quality.js";
import { loadLock as loadSkillLock } from "./skillsrc.js";
import { withFileLock } from "./state-lock.js";
import { API } from "./plugin-meta.js";
import { listAvailableModels, pluginState, runExtract } from "./plugin-state.js";
import { renderEvolutionQueueLines } from "./evolution-queue.js";
import { ErrorMsg, need, route, withQueue } from "./route-util.js";

/** 从待确认队列移除并留档。写盘在锁外做完；进锁后重新读最新队列，只删点名的 id（期间新来的候选不受影响）。 */
async function settleCandidates(settled, decision) {
	const ids = new Set(settled.map((c) => c.id));
	await withFileLock(candidateFile(), async () => {
		await saveCandidates((await loadCandidates()).filter((c) => !ids.has(c.id)));
	});
	// M-6：接受 / 拒绝的候选都留档（接受率可复盘），主表只留未决项
	await archiveCandidates(settled, { decision });
}
const pickCandidates = async (ids) => (await loadCandidates()).filter((c) => ids.includes(c.id));

/** 接受候选：写进技能库，写成功的出队。@returns {Promise<{written: string[], skipped: number}>} */
async function acceptCandidates(cfg, ids) {
	const picked = await pickCandidates(ids);
	const accepted = [];
	for (const c of picked) if ((await writeSkillDual(cfg.agentSkillDir, cfg.mirrorDir, c)).written?.length > 0) accepted.push(c);
	await settleCandidates(accepted, "accepted");
	return { written: accepted.map((c) => c.name), skipped: picked.length - accepted.length };
}

/** 拒绝候选：直接出队。 */
async function rejectCandidates(ids) {
	const picked = await pickCandidates(ids);
	await settleCandidates(picked, "rejected");
	return picked;
}

/** 手动提取一次（面板与工具共用），记下这次结果。 */
async function runAndRecord(store) {
	const result = await runExtract(await store.load());
	if (result.site) await store.patch(result.site);
	return result;
}

//#region extractor (merged from dsh-skill-extractor)
/** Model-facing extraction tools. @returns an array of defineTool results. */
function buildExtractorTools(store, { evolutionQueue = null } = {}) {
	return [
		tool({
			name: "skillmgr_extract_status",
			description: "查看会话提取插件状态：是否启用、定时提取间隔（分钟）、扫描窗口（天）、LLM 是否配置（baseUrl/apiKey/model）、目标 skill 库目录、最近一次提取结果、候选队列里的待确认 skill 数量与进化调度队列状态。不会泄露任何密钥。",
			parameters: {},
			returns: {
				message: "string!", enabled: "boolean", intervalMinutes: "number", windowDays: "number", llmConfigured: "boolean",
				skillLanguage: "string", mirrorDir: "string", agentSkillDir: "string", autoAccept: "boolean", mergeThreshold: "number",
				lastRunAt: "string", lastRunSummary: "string", queued: "number", evolutionQueue: "object"
			},
			failure: "",
			async execute() {
				const view = await store.view();
				const queue = await loadCandidates();
				const pending = queue.filter((c) => c.status === "pending").length;
				const interval = view.intervalMinutes === 0 ? "已关闭定时" : `每 ${view.intervalMinutes} 分钟`;
				const evoQ = evolutionQueue?.status?.() ?? null;
				const evoSummary = evoQ ? " · " + renderEvolutionQueueLines(evoQ)[0] : "";
				return {
					ok: true,
					message:
						"插件" + (view.enabled ? "已启用" : "已禁用") + " · " + interval + " · 窗口 " + view.windowDays +
						" 天 · LLM " + (view.configured ? "已配置（" + view.llmModel + "）" : pluginState.llm ? "走 DSH 模型" : "未配置") + " · 待确认 " + pending + " 个 · 上次 " + (view.lastRunAt ? new Date(view.lastRunAt).toLocaleString() : "未运行") +
						" · 默认存 agent 根（" + view.agentSkillDir + "）" + (view.mirrorDir ? " · 额外镜像 " + view.mirrorDir : "") + " · 自动接受 " + (view.autoAccept ? "开" : "关") + " · 合并阈值 " + view.mergeThreshold + evoSummary,
					enabled: view.enabled,
					intervalMinutes: view.intervalMinutes,
					windowDays: view.windowDays,
					llmConfigured: view.configured,
					skillLanguage: view.skillLanguage,
					mirrorDir: view.mirrorDir,
					agentSkillDir: view.agentSkillDir,
					lastRunAt: view.lastRunAt,
					lastRunSummary: view.lastRunSummary,
					queued: pending,
					...(evoQ ? { evolutionQueue: evoQ } : {})
				};
			}
		}),
		tool({
			name: "skillmgr_extract_config",
			description: "配置会话提取：enabled（总开关）、intervalMinutes（每隔多少分钟自动提取一次，0=关闭）、windowDays（扫描最近几天会话）、maxCandidatesPerRun（每次最多候选数）、skillLanguage（正文语言 zh/en）、mirrorDir（可选额外镜像目录）、agentSkillDir（agent 自动加载根）、autoAccept（旧行为：提取后直接入库；起插件内的提取一律先成蒸馏草稿、过评估门才入库，此项不再生效）、mergeThreshold（旧的语义合并阈值，不再生效：查重看蒸馏配置的 dedupe.minScore）。**模型走 DSH 自己配置的 provider/model，不需要设置 baseUrl/apiKey/model**；llmBaseUrl/llmApiKey/llmModel 仅在 DSH 未提供 llm 服务时作为 HTTP 回退。持久化到 ~/.dsh/dsh-studio/extractor.json（0600）。传 reset: true 恢复默认。不会泄露 llmApiKey。",
			parameters: {
				enabled: { type: "boolean", description: "总开关" },
				intervalMinutes: { type: "number", description: "提取间隔（分钟），0 关闭" },
				windowDays: { type: "number", description: "扫描窗口（天）" },
				maxCandidatesPerRun: { type: "number", description: "每次最多候选数" },
				skillLanguage: { type: "string", enum: ["zh", "en"], description: "候选正文语言" },
				llmBaseUrl: { type: "string", description: "LLM Base URL（OpenAI 兼容）" },
				llmApiKey: { type: "string", description: "LLM API Key" },
				llmModel: { type: "string", description: "LLM 模型名" },
				mirrorDir: { type: "string", description: "可选额外镜像目录（默认关闭，留空=只存 agent 根）" },
				agentSkillDir: { type: "string", description: "agent 自动加载根（默认 ~/.agents/skills，必须，不用设置）" },
				autoAccept: { type: "boolean", description: "旧开关（不再生效：候选一律先成蒸馏草稿，过评估门才入库；见 skillmgr_distill_status）" },
				mergeThreshold: { type: "number", description: "旧开关（不再生效）：草稿与库里技能的查重看蒸馏配置的 dedupe.minScore" },
				provider: { type: "string", description: "手动指定 provider（留空=跟随当前会话 / DSH 默认）" },
				model: { type: "string", description: "手动指定 model（留空=跟随当前会话 / DSH 默认）" },
				reset: { type: "boolean", description: "恢复默认配置" }
			},
			returns: {
				message: "string!", enabled: "boolean", intervalMinutes: "number", windowDays: "number", llmConfigured: "boolean",
				skillLanguage: "string", mirrorDir: "string", agentSkillDir: "string", autoAccept: "boolean", mergeThreshold: "number"
			},
			failure: "配置失败：",
			async execute(args) {
				if (args !== void 0 && args.reset === true) await store.patch(extractorDefaults());
				else await store.patch(args);
				const view = await store.view();
				return {
					ok: true,
					message: "配置已保存：" + (view.enabled ? "启用" : "禁用") + " · " + (view.intervalMinutes === 0 ? "已关闭定时" : "每 " + view.intervalMinutes + " 分钟") + " · 窗口 " + view.windowDays + " 天 · 正文" + (view.skillLanguage === "en" ? "英文" : "中文") + " · LLM " + (view.configured ? "已配置" : pluginState.llm ? "走 DSH 模型" : "未配置") + " · 默认存 agent 根" + (view.mirrorDir ? " · 额外镜像 " + view.mirrorDir : "") + " · 自动接受 " + (view.autoAccept ? "开" : "关") + " · 合并阈值 " + view.mergeThreshold,
					enabled: view.enabled,
					intervalMinutes: view.intervalMinutes,
					windowDays: view.windowDays,
					llmConfigured: view.configured,
					skillLanguage: view.skillLanguage,
					mirrorDir: view.mirrorDir,
					agentSkillDir: view.agentSkillDir
				};
			}
		}),
		tool({
			name: "skillmgr_extract_run",
			description: "执行一次会话提取：扫描最近 windowDays 天的会话日志，调用 LLM 产出候选 skill 草稿，写入待确认队列（去重）。若当前会话有用户任务在途，会登记进后台进化队列并立即返回回执，等用户任务交付后自动执行，不阻塞当前回合。",
			parameters: {},
			returns: { message: "string!", status: "string", jobId: "string", queue: "object", candidates: "object[]", digests: "number", queued: "number" },
			async execute() {
				try {
					if (evolutionQueue?.isTurnInFlight?.()) {
						const enq = await evolutionQueue.enqueue({
							kind: "extract",
							key: "extract:manual",
							label: "会话提取（手动触发）",
							payload: { force: true },
							source: "tool"
						});
						return {
							ok: true,
							status: "queued",
							jobId: enq.job.id,
							queue: enq.queue,
							candidates: [],
							digests: 0,
							queued: enq.queue.counts.total,
							message: enq.message
						};
					}
					const result = await runAndRecord(store);
					return {
						ok: result.ok,
						message: (result.ok ? "提取完成：" : "提取失败：") + result.message + "；候选：" + ((result.candidates ?? []).map((c) => c.name).join(", ") || "无"),
						candidates: result.candidates ?? [],
						digests: result.digests ?? 0,
						queued: result.queued ?? 0
					};
				} catch (error) {
					const message = String(ErrorMsg(error));
					return { ok: false, message: error && error.code === "EXTRACT_BUSY" ? message : "提取失败：" + message };
				}
			}
		}),
		tool({
			name: "skillmgr_extract_list",
			description: "列出待确认的候选 skill 草稿（id、name、description、rationale、来源会话数、创建时间）。接受用 skillmgr_extract_accept，拒绝用 skillmgr_extract_reject；候选可在 Web 面板中编辑后再接受。",
			parameters: {},
			returns: { message: "string!", candidates: "object[]" },
			failure: "",
			async execute() {
				const queue = await loadCandidates();
				const pending = queue.filter((c) => c.status === "pending");
				if (pending.length === 0) return { ok: true, message: "候选队列为空", candidates: [] };
				return {
					ok: true,
					message: "候选 " + pending.length + " 个：\n" + pending.map((c) => `- ${c.name}（${c.id}）：${c.description}`).join("\n"),
					candidates: pending.map((c) => ({ id: c.id, name: c.name, description: c.description, rationale: c.rationale, sourceCount: c.sourceCount, created: c.created }))
				};
			}
		}),
		tool({
			name: "skillmgr_extract_accept",
			description: "接受候选：把给定 id 的候选 skill 写入目标库（2️⃣ AI/Skill/<name>/SKILL.md，去重），并从待确认队列移除。参数 ids：候选 id 数组。",
			parameters: {
				ids: { type: "array", items: { type: "string" }, description: "要接受的候选 id 数组" }
			},
			returns: { message: "string!", written: "string[]" },
			failure: "",
			async execute(args) {
				if (!Array.isArray(args?.ids) || args.ids.length === 0) return { ok: false, message: "请提供要接受的候选 id（ids）" };
				const { written, skipped } = await acceptCandidates(await store.load(), args.ids);
				return { ok: true, message: `已写入 ${written.length} 个：${written.join(", ") || "无"}；未写入 ${skipped} 个（可能已存在同名）`, written };
			}
		}),
		tool({
			name: "skillmgr_extract_reject",
			description: "拒绝候选：把给定 id 的候选从待确认队列移除，不写入正式库。参数 ids：候选 id 数组。",
			parameters: {
				ids: { type: "array", items: { type: "string" }, description: "要拒绝的候选 id 数组" }
			},
			returns: { message: "string!", removed: "number" },
			failure: "",
			async execute(args) {
				if (!Array.isArray(args?.ids) || args.ids.length === 0) return { ok: false, message: "请提供要拒绝的候选 id（ids）" };
				const removed = (await rejectCandidates(args.ids)).length;
				return { ok: true, message: `已移除 ${removed} 个候选`, removed };
			}
		}),
		tool({
			name: "skillmgr_quality",
			description: "只读的质量度量：聚合 provenance 裁决漏斗（SAVE/FOLD/DROP，全量 + 最近 30 天；有事件流水时按事件计数）、SAVE 队列的使用/活跃/归档比例（比例都带分母）、候选积压条数与最老等待时长、归档里的历史接受/拒绝计数（滚动上限 500 条）。使用侧数据来自会话日志里的真实加载事件（N-03），平均使用次数的单位是「加载过该 skill 的会话数」。字段缺失或 join 不上的指标报不可得并给原因；不写任何文件。",
			parameters: {},
			returns: {
				message: "string!", summary: "string", funnel: "object", cohort: "object", backlog: "object", history: "object",
				unavailable: "object[]", sources: "object"
			},
			failure: "质量度量失败：",
			failed: { summary: "", funnel: {}, cohort: {}, backlog: {}, unavailable: [], sources: {} },
			async execute() {
				const cfg = await store.load();
				const data = await collectQualityMetrics({
					skillRoots: [cfg.agentSkillDir, cfg.mirrorDir].filter((d) => typeof d === "string" && d !== "")
				});
				return { ok: true, message: data.summary, ...data };
			}
		})
	];
}

/** Build the /api/dsh-studio/extract-* routes. */
function buildExtractorRoutes(ctx, store, { evolutionQueue = null } = {}) {
	return [
		route(ctx, API.extractStatus, {
			GET: async () =>
				withQueue(
					{
						...(await store.view()),
						queued: (await loadCandidates()).filter((c) => c.status === "pending").length,
						availableModels: listAvailableModels(ctx),
						resolvedModel: runtimeState.lastRoute ? runtimeState.lastRoute.provider + " / " + runtimeState.lastRoute.model : ""
					},
					evolutionQueue
				)
		}),
		route(ctx, API.extractConfig, {
			GET: () => store.view(),
			POST: async (body) => {
				need(body !== undefined, "invalid JSON body");
				await store.patch(body.reset === true ? extractorDefaults() : body);
				return store.view();
			}
		}),
		route(ctx, API.extractRun, {
			POST: async () => {
				try {
					return await runAndRecord(store);
				} catch (error) {
					const message = String(ErrorMsg(error));
					return { ok: false, message: error?.code === "EXTRACT_BUSY" ? message : "提取失败：" + message };
				}
			}
		}),
		route(ctx, API.lifecycle, {
			GET: async () => {
				const cfg = await store.load();
				return {
					ok: true,
					state: await loadLifecycleState(),
					lock: await loadSkillLock(),
					archived: await listArchived(),
					preview: await scanLifecycle(cfg, { apply: false }),
					staleAfterDays: cfg.staleAfterDays,
					archiveAfterDays: cfg.archiveAfterDays
				};
			},
			POST: async () => ({ ok: true, ...(await scanLifecycle(await store.load(), { apply: true })) })
		}),
		route(ctx, API.extractCandidates, { GET: async () => ({ ok: true, candidates: (await loadCandidates()).filter((c) => c.status === "pending") }) }),
		route(ctx, API.extractCandidate, {
			POST: async (body) => {
				need(typeof body?.id === "string", "invalid JSON body (id required)");
				const updated = await updateCandidate(body.id, typeof body.raw === "string" ? parseCandidateDraft(body.raw) : body);
				need(updated !== null, "找不到这条候选。", 404);
				return { ok: true, candidate: updated };
			}
		}),
		route(ctx, API.extractAccept, {
			POST: async (body) => {
				if (!Array.isArray(body?.ids) || body.ids.length === 0) return { ok: false, message: "请提供要接受的候选 id（ids）" };
				return { ok: true, written: (await acceptCandidates(await store.load(), body.ids)).written };
			}
		}),
		route(ctx, API.extractReject, {
			POST: async (body) => {
				if (!Array.isArray(body?.ids) || body.ids.length === 0) return { ok: false, message: "请提供要拒绝的候选 id（ids）" };
				return { ok: true, removed: (await rejectCandidates(body.ids)).length };
			}
		}),
		route(ctx, API.extractRecent, { GET: async () => ({ skills: await recentSkills((await store.view()).agentSkillDir, 20) }) })
	];
}

export { buildExtractorRoutes, buildExtractorTools };
