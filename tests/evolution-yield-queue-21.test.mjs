/**
 * 验收与回归测试：进化类工作不得阻塞用户任务——审查 / 提取 / 优化让路与排队。
 *
 * 覆盖：
 *   1. 端到端场景验收：用户小任务进行中触发技能审查 / darwin 提交 / 优化 / 蒸馏 / 治理 / 提取 →
 *      system-prompt 不注入阻塞指令、过滤旧插件 darwin-auto、工具立即返回「已排队」回执、
 *      用户小任务先准时交付、交付后进化任务自动后台执行且不加确认门、darwin pending 自动清零。
 *   2. 合作式让路与断点续跑：多技能优化 / 多草稿蒸馏 / 多阶段治理执行中途新用户消息到达 →
 *      立即通过 AbortSignal/YieldStop 让路并保留 checkpoint → 用户任务完成后从断点续跑，不重跑已完成项。
 *   3. 单轮限额与切片：触及 BudgetStop 自动切片续排剩余项；多 skill 改动按 sliceSize 分片入队。
 *   4. 回合感知空闲闸门：长回合超过 idleMinutes 时 optimizer / distill / governance / catalogWatch / studioBackup
 *      的 tick() 全部返回 user-turn-active，绝不把长回合误判为空闲。
 *   5. 状态可见性、持久恢复与缺失目录清理：队列 status / ETA / 持久化恢复 + 删除 SKILL.md 优雅清理。
 */
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const repoRoot = join(import.meta.dirname, "..");
const modUrl = (rel) => pathToFileURL(join(repoRoot, rel)).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const home = mkdtempSync(join(tmpdir(), "dsh-evo-21-"));
const dshHome = join(home, ".dsh");
const skillsRoot = join(home, ".agents", "skills");
mkdirSync(dshHome, { recursive: true });
mkdirSync(skillsRoot, { recursive: true });

process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.DSH_HOME = dshHome;
process.env.DSH_STUDIO_OPTIMIZER_DIR = join(home, ".dsh-studio", "optimizer");
process.env.DSH_STUDIO_GOVERNANCE_DIR = join(home, ".dsh-studio", "governance");
process.env.DSH_STUDIO_DISTILL_DIR = join(home, ".dsh-studio", "distill");
process.env.DSH_STUDIO_CATALOG_EVAL_DIR = join(home, ".dsh-studio", "catalog-eval");
process.env.DSH_STUDIO_BACKUP_DIR = join(home, ".dsh-studio", "backups");
process.env.DSH_STUDIO_HISTORY_DIR = join(home, ".dsh-studio", "history");
process.env.DSH_STUDIO_EVOLUTION_QUEUE_DIR = join(home, ".dsh-studio");

const { createEvolutionQueue, renderEvolutionQueueLines } = await import(modUrl("lib/evolution-queue.js"));
const { createOptimizer } = await import(modUrl("lib/optimizer.js"));
const { buildOptimizerTools } = await import(modUrl("lib/optimizer-tools.js"));
const { createDistill } = await import(modUrl("lib/distill.js"));
const { buildDistillTools } = await import(modUrl("lib/distill-tools.js"));
const { createGovernance } = await import(modUrl("lib/governance.js"));
const { buildGovernanceTools } = await import(modUrl("lib/governance-tools.js"));
const { createCatalogWatch } = await import(modUrl("lib/catalog-watch.js"));
const { createStudioBackup } = await import(modUrl("lib/studio-backup.js"));
const { applyDarwin } = await import(modUrl("lib/darwin.js"));
const { buildExtractorTools } = await import(modUrl("lib/extractor-api.js"));
const { ExtractorStore } = await import(modUrl("lib/extractor.js"));

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function putSkill(root, name, body = "1. 先检查输入。\n2. 再输出结果。") {
	const dir = join(root, name);
	mkdirSync(dir, { recursive: true });
	const file = join(dir, "SKILL.md");
	const text = `---\nname: ${name}\ndescription: "用于 ${name} 的处理流程"\n---\n\n# ${name}\n\n${body}\n`;
	writeFileSync(file, text, "utf8");
	return file;
}

/** 构造确定性假模型：给基线打 6 分，给含「（已润色）」的改写打 9 分；支持自定义钩子。 */
function makeFakeModel({ onCall } = {}) {
	const calls = [];
	return {
		calls,
		async complete(req) {
			calls.push({ purpose: req.purpose, meta: req.meta });
			if (typeof onCall === "function") {
				const custom = await onCall(req, calls.length);
				if (custom !== undefined) return custom;
			}
			if (req.purpose === "cases") {
				const count = req.meta?.count ?? 2;
				const cases = Array.from({ length: count }, (_, i) => ({
					id: `c${i + 1}`,
					scenario: `场景 ${i + 1}`,
					expect: "步骤清晰",
					critical: i === 0
				}));
				return { text: JSON.stringify({ cases }), usage: { inputTokens: 20, outputTokens: 20 } };
			}
			if (req.purpose === "judge") {
				const improved = String(req.meta?.skillText ?? "").includes("（已润色）");
				const cases = (req.meta?.cases ?? [{ id: "c1" }, { id: "c2" }]).map((c) => ({
					id: c.id,
					score: improved ? 9 : 6,
					reason: improved ? "润色后清晰完整" : "有改进空间"
				}));
				return { text: JSON.stringify({ scores: cases }), usage: { inputTokens: 20, outputTokens: 20 } };
			}
			if (req.purpose === "mutate") {
				const base = String(req.meta?.skillText ?? "");
				const next = base.replace(/\n*$/, "\n\n示例：按步骤核对输出（已润色）。\n");
				return {
					text: `<summary>润色措辞与补充示例</summary>\n<conflict>none</conflict>\n<skill>\n${next}</skill>`,
					usage: { inputTokens: 20, outputTokens: 20 }
				};
			}
			return { text: "{}", usage: { inputTokens: 10, outputTokens: 10 } };
		}
	};
}

test("[#21 静态守卫] lib/darwin.js 已彻底移除阻塞当前回合的硬性要求", () => {
	const src = readFileSync(join(repoRoot, "lib/darwin.js"), "utf8");
	assert.equal(src.includes("必须在本轮结束前完成评估"), false, "不得再包含「必须在本轮结束前完成评估」阻塞指令");
});

test("[#21 场景 1 端到端验收] 用户小任务进行中触发进化类请求：不阻塞、先交付、交付后自动执行且不加确认门", async () => {
	const sceneRoot = mkdtempSync(join(home, "scene1-"));
	const sceneSkills = join(sceneRoot, "skills");
	mkdirSync(sceneSkills, { recursive: true });
	const skillFile = putSkill(sceneSkills, "quick-helper");
	putSkill(sceneSkills, "darwin-skill", "darwin 本体");

	const timeline = [];
	const warnings = [];
	const handlers = new Map();
	const ctx = {
		on(ev, fn) {
			if (!handlers.has(ev)) handlers.set(ev, []);
			handlers.get(ev).push(fn);
		},
		logger: { info() {}, warn(m) { warnings.push(String(m)); } }
	};

	const queue = createEvolutionQueue({
		stateFile: join(sceneRoot, "queue.json"),
		idleDrainMs: 25,
		logger: quiet
	});

	const model = makeFakeModel({
		async onCall(req) {
			timeline.push(`model:${req.purpose}:${req.meta?.name ?? ""}`);
		}
	});

	let darwinHandle = null;
	const optimizer = createOptimizer({
		pluginConfig: {
			roots: [sceneSkills],
			limits: { maxSkills: 2, generations: 1, population: 1, maxModelCalls: 20, maxTokens: 50_000, maxDurationMs: 30_000 },
			gate: { casesPerSkill: 2, minDelta: 0.5, criticalTolerance: 0 }
		},
		model,
		telemetry: () => ({ stats: async () => ({ weeks: [] }) }),
		isUserBusy: () => queue.isTurnInFlight(),
		onDarwinEvaluated: (info) => darwinHandle?.markEvaluated?.(info.skill, info),
		logger: quiet
	});
	const governance = createGovernance({ pluginConfig: { roots: [sceneSkills] }, optimizer, model, isUserBusy: () => queue.isTurnInFlight(), logger: quiet });
	const distill = createDistill({ pluginConfig: {}, governance, optimizer, extractConfig: async () => ({ agentSkillDir: sceneSkills }), model, isUserBusy: () => queue.isTurnInFlight(), logger: quiet });
	const extractStore = new ExtractorStore();

	queue.registerRunner("darwin-submit", async (job, control) => {
		timeline.push(`queue:run:darwin-submit:${job.payload.skill}`);
		const r = await optimizer.submitCandidate({ ...job.payload, yieldControl: control });
		if (r.status === "yielded") return { status: "yielded" };
		return { status: r.status, report: r };
	});
	queue.registerRunner("darwin-review", async (job, control) => {
		timeline.push(`queue:run:darwin-review:${(job.payload.skills ?? []).join(",")}`);
		const r = await optimizer.runRound({ trigger: "auto", skills: job.payload.skills, yieldControl: control, checkpoint: control.checkpoint });
		for (const s of r.skills ?? []) darwinHandle?.markEvaluated?.(s.skill, s);
		return { status: r.status, report: r };
	});
	queue.registerRunner("optimize", async (job, control) => {
		timeline.push(`queue:run:optimize:${job.payload.skill ?? "auto"}`);
		const r = await optimizer.runRound({ trigger: "manual", skill: job.payload.skill, yieldControl: control, checkpoint: control.checkpoint });
		return { status: r.status, report: r };
	});
	queue.registerRunner("distill", async (job, control) => {
		timeline.push("queue:run:distill");
		const r = await distill.runManual({ ...job.payload, yieldControl: control, checkpoint: control.checkpoint });
		return { status: r.status, report: r };
	});
	queue.registerRunner("governance", async (job, control) => {
		timeline.push("queue:run:governance");
		const r = await governance.runRound({ trigger: "manual", only: job.payload.only, yieldControl: control, checkpoint: control.checkpoint });
		return { status: r.status, report: r };
	});
	queue.registerRunner("extract", async () => {
		timeline.push("queue:run:extract");
		return { status: "completed" };
	});

	darwinHandle = applyDarwin(
		ctx,
		{ roots: [sceneSkills], stateFile: join(sceneRoot, "darwin-state.json"), familyFile: join(sceneRoot, "families.json"), familyRefreshDays: 0, sweepHours: 999 },
		{ evolutionQueue: queue }
	);
	assert.equal(darwinHandle.mode, "queue", "挂入 evolutionQueue 后 darwin 默认启用非阻塞队列模式");

	const optTools = new Map(buildOptimizerTools({ optimizer, evolutionQueue: queue }).map((t) => [t.name, t]));
	const distillTools = new Map(buildDistillTools({ distill, evolutionQueue: queue }).map((t) => [t.name, t]));
	const govTools = new Map(buildGovernanceTools({ governance, evolutionQueue: queue }).map((t) => [t.name, t]));
	const extTools = new Map(buildExtractorTools(extractStore, { evolutionQueue: queue }).map((t) => [t.name, t]));

	// 1. 用户小任务开始
	timeline.push("user:task:start");
	queue.noteTurnStart("sess-small-task");

	// 2. 小任务中途：写入 SKILL.md + 旧插件 dsh-darwin-auto 注入重复 darwin-auto 段
	for (const fn of handlers.get("tools/post-execute") ?? []) {
		await fn({ name: "write", arguments: { file_path: skillFile } }, {}, async () => {});
	}
	let assembled = {
		sections: [
			{ name: "base", text: "基础提示" },
			{ name: "darwin-auto", text: "旧插件强插：必须在本轮结束前完成评估" }
		]
	};
	for (const fn of handlers.get("system-prompt/assemble") ?? []) {
		assembled = await fn({}, {}, async () => assembled);
	}
	assert.equal(assembled.sections.some((s) => s.name === "darwin"), false, "队列模式下绝不向 system-prompt 强插 darwin 阻塞段");
	assert.equal(assembled.sections.some((s) => s.name === "darwin-auto"), false, "自动过滤旧独立插件 dsh-darwin-auto 的重复注入");
	assert.ok(warnings.some((w) => w.includes("dsh-darwin-auto")), "记录一次卸载旧插件 dsh-darwin-auto 的提示日志");

	// 3. 小任务中途：模型调用多个进化类工具，一律立即返回「已排队」回执，不调用模型
	const improvedText = readFileSync(skillFile, "utf8").replace(/\n*$/, "\n\n补充示例：按步骤核对输出（已润色）。\n");
	const t0 = Date.now();
	const subRes = await optTools.get("skillmgr_darwin_submit").execute({ skill: "quick-helper", content: improvedText, summary: "补充示例（已润色）" });
	const optRes = await optTools.get("skillmgr_optimize_run").execute({ skill: "quick-helper" });
	const distRes = await distillTools.get("skillmgr_distill_run").execute({});
	const govRes = await govTools.get("skillmgr_governance_run").execute({ only: ["unused"] });
	const extRes = await extTools.get("skillmgr_extract_run").execute({});
	const elapsed = Date.now() - t0;

	assert.ok(elapsed < 500, `5 个进化工具调用在用户任务中途应秒级排队返回（实际 ${elapsed} ms）`);
	for (const [label, r] of [["darwin_submit", subRes], ["optimize_run", optRes], ["distill_run", distRes], ["governance_run", govRes], ["extract_run", extRes]]) {
		assert.equal(r.ok, true, `${label} 返回 ok=true`);
		assert.equal(r.status, "queued", `${label} 返回 status=queued`);
		assert.match(r.message, /已排队|已在队列中/, `${label} 回执明确提示已排队`);
		assert.ok(typeof r.jobId === "string" && r.jobId.startsWith("evoq-"), `${label} 返回任务号`);
	}
	assert.equal(model.calls.length, 0, "用户任务交付前，进化类任务一次模型都没调");

	// 4. 状态工具可见队列情况
	const statusRes = await optTools.get("skillmgr_optimize_status").execute({});
	assert.equal(statusRes.evolutionQueue.userBusy, true, "状态可见用户任务进行中");
	assert.ok(statusRes.evolutionQueue.counts.pending >= 5, `状态可见排队项数（实际 ${statusRes.evolutionQueue.counts.pending}）`);
	assert.ok(statusRes.evolutionQueue.etaMs > 0 && statusRes.evolutionQueue.etaLabel !== "空闲", "状态带粗略预计耗时");
	assert.match(statusRes.message, /进化调度队列：用户任务进行中/, "文本渲染包含进化队列摘要");

	// 5. 用户小任务准时交付！
	timeline.push("user:task:delivered");
	queue.noteTurnEnd("sess-small-task");

	// 6. 等待交付后后台自动排空队列
	for (let i = 0; i < 80; i++) {
		if (queue.status().counts.total === 0) break;
		await sleep(20);
	}
	assert.equal(queue.status().counts.total, 0, "用户任务交付后排队任务全部自动执行完成");

	// 确认时序：用户任务先交付，进化任务后执行
	const deliveredIdx = timeline.indexOf("user:task:delivered");
	const firstEvoIdx = timeline.findIndex((e) => e.startsWith("queue:run:") || e.startsWith("model:"));
	assert.ok(deliveredIdx >= 0 && firstEvoIdx > deliveredIdx, `必须先交付用户任务再跑进化（timeline=${JSON.stringify(timeline)}）`);

	// 确认原则 5（不加确认门）：低风险 darwin 提交已自动应用生效
	const updated = readFileSync(skillFile, "utf8");
	assert.ok(updated.includes("（已润色）"), "低风险优化保持直接自动生效，没有新增确认门");
	// 确认报告 §6.2：darwin pending 自动清除，无需手工写 results.tsv
	assert.equal(darwinHandle.getPending().length, 0, "评估完成后 darwin pending 自动清空");

	queue.dispose();
	rmSync(sceneRoot, { recursive: true, force: true });
});

test("[#21 场景 2 合作式让路与断点续跑] 进化进行中来新用户消息：立即让路、保留断点、续跑不重做已完成项", async () => {
	const sceneRoot = mkdtempSync(join(home, "scene2-"));
	const sceneSkills = join(sceneRoot, "skills");
	mkdirSync(sceneSkills, { recursive: true });
	putSkill(sceneSkills, "alpha-skill");
	putSkill(sceneSkills, "beta-skill");

	const queue = createEvolutionQueue({
		stateFile: join(sceneRoot, "queue.json"),
		autoDrain: false,
		logger: quiet
	});

	let betaEnteredResolve;
	const betaEntered = new Promise((r) => { betaEnteredResolve = r; });
	let yieldTriggered = false;
	const scoredSkills = [];

	const model = makeFakeModel({
		async onCall(req) {
			if (req.purpose === "judge") scoredSkills.push(req.meta?.name);
			// 当 alpha-skill 已完成、进入 beta-skill 第一次模型调用时模拟慢请求，等待用户新消息打断
			if (req.meta?.name === "beta-skill" && !yieldTriggered) {
				yieldTriggered = true;
				betaEnteredResolve();
				// 模拟 30 秒慢响应：必须被 AbortSignal 立刻中断，绝不能等 30 秒
				await new Promise((resolve) => {
					const t = setTimeout(resolve, 30_000);
					t.unref?.();
					req.signal?.addEventListener("abort", () => {
						clearTimeout(t);
						resolve();
					}, { once: true });
				});
			}
			return undefined;
		}
	});

	const optimizer = createOptimizer({
		pluginConfig: {
			roots: [sceneSkills],
			limits: { maxSkills: 4, generations: 1, population: 1, maxModelCalls: 30, maxTokens: 50_000, maxDurationMs: 30_000 },
			gate: { casesPerSkill: 2, minDelta: 0.5, criticalTolerance: 0 }
		},
		model,
		telemetry: () => ({ stats: async () => ({ weeks: [] }) }),
		isUserBusy: () => queue.isTurnInFlight(),
		logger: quiet
	});

	queue.registerRunner("optimize", async (job, control) => {
		const report = await optimizer.runRound({
			trigger: "manual",
			skills: job.payload.skills,
			yieldControl: control,
			checkpoint: control.checkpoint
		});
		if (report.status === "yielded") {
			return { status: "yielded", checkpoint: report.checkpoint, note: report.stop?.detail };
		}
		return { status: report.status, report };
	});

	await queue.enqueue({
		kind: "optimize",
		key: "optimize:two",
		label: "双技能优化（alpha + beta）",
		payload: { skills: ["alpha-skill", "beta-skill"] }
	});

	// 开始后台执行
	const firstDrain = queue.drain();
	await betaEntered;

	// 新用户消息突然到达！必须在毫秒级打断进化并保存断点
	const yieldStart = Date.now();
	queue.noteTurnStart("sess-urgent");
	const firstRuns = await firstDrain;
	const yieldLatency = Date.now() - yieldStart;

	assert.ok(yieldLatency < 500, `进化任务应在毫秒级让路（实际 ${yieldLatency} ms）`);
	assert.equal(firstRuns.length, 1);
	assert.equal(firstRuns[0].status, "paused", "被打断的进化任务应进入 paused 状态");
	assert.deepEqual(firstRuns[0].checkpoint.completedSkills, ["alpha-skill"], "断点应保留已完成的 alpha-skill");
	assert.deepEqual(firstRuns[0].checkpoint.remainingSkills, ["beta-skill"], "断点应记录尚未完成的 beta-skill");

	const midStatus = queue.status();
	assert.equal(midStatus.userBusy, true);
	assert.equal(midStatus.counts.paused, 1, "队列状态可见 1 个断点暂停项");
	assert.equal(midStatus.paused[0].hasCheckpoint, true);
	assert.equal(midStatus.paused[0].yieldCount, 1);
	assert.match(midStatus.paused[0].progress, /1\/2/, "状态展示断点进度 1/2");

	// 用户任务进行中再调 drain() 不得启动
	const blocked = await queue.drain();
	assert.equal(blocked.length, 0, "用户任务进行中不启动续跑");

	// 记录续跑前 alpha-skill 被评估次数
	const alphaCallsBeforeResume = scoredSkills.filter((n) => n === "alpha-skill").length;
	assert.ok(alphaCallsBeforeResume >= 1, "让路前 alpha-skill 已完成评估");

	// 用户紧急任务交付 → 从断点续跑
	queue.noteTurnEnd("sess-urgent");
	const resumedRuns = await queue.drain();
	assert.equal(resumedRuns.length, 1);
	assert.equal(resumedRuns[0].status, "completed", "续跑后剩余项应顺利完成");

	// 关键断言：alpha-skill 没有被重跑！只跑了 beta-skill
	const alphaCallsAfterResume = scoredSkills.filter((n) => n === "alpha-skill").length;
	const betaCallsAfterResume = scoredSkills.filter((n) => n === "beta-skill").length;
	assert.equal(alphaCallsAfterResume, alphaCallsBeforeResume, "从断点续跑时不得重跑已完成的 alpha-skill");
	assert.ok(betaCallsAfterResume >= 1, "续跑只完成了剩余的 beta-skill");
	assert.ok(readFileSync(join(sceneSkills, "beta-skill", "SKILL.md"), "utf8").includes("（已润色）"), "beta-skill 续跑后自动应用生效");

	queue.dispose();
	rmSync(sceneRoot, { recursive: true, force: true });
});

test("[#21 场景 2b 蒸馏与治理让路续跑] distill 与 governance 均支持让路与断点续跑", async () => {
	const sceneRoot = mkdtempSync(join(home, "scene2b-"));
	const sceneSkills = join(sceneRoot, "skills");
	mkdirSync(sceneSkills, { recursive: true });
	putSkill(sceneSkills, "existing-skill");

	const queue = createEvolutionQueue({ stateFile: join(sceneRoot, "queue.json"), autoDrain: false, logger: quiet });
	let draft2EnteredResolve;
	const draft2Entered = new Promise((r) => { draft2EnteredResolve = r; });
	let interrupted = false;
	const processedDraftNames = [];

	const model = makeFakeModel({
		async onCall(req) {
			if (req.purpose === "cases") processedDraftNames.push(req.meta?.name);
			if (req.meta?.name === "draft-two" && !interrupted) {
				interrupted = true;
				draft2EnteredResolve();
				await new Promise((resolve) => {
					const t = setTimeout(resolve, 20_000);
					t.unref?.();
					req.signal?.addEventListener("abort", () => {
						clearTimeout(t);
						resolve();
					}, { once: true });
				});
			}
			// 让草稿高分过评估门
			if (req.purpose === "judge") {
				const cases = (req.meta?.cases ?? [{ id: "c1" }]).map((c) => ({ id: c.id, score: 9, reason: "清晰" }));
				return { text: JSON.stringify({ scores: cases }), usage: { inputTokens: 10, outputTokens: 10 } };
			}
			return undefined;
		}
	});

	const optimizer = createOptimizer({ pluginConfig: { roots: [sceneSkills] }, model, telemetry: () => ({ stats: async () => ({ weeks: [] }) }), logger: quiet });
	const governance = createGovernance({ pluginConfig: { roots: [sceneSkills] }, optimizer, model, logger: quiet });
	const distill = createDistill({
		pluginConfig: { limits: { maxDrafts: 5, maxModelCalls: 30, maxTokens: 50_000, maxDurationMs: 30_000 } },
		governance,
		optimizer,
		extractConfig: async () => ({ agentSkillDir: sceneSkills }),
		model,
		logger: quiet
	});

	const tBase = Date.now();
	const ing1 = await distill.ingest([{ name: "draft-one", description: "独立场景一的专用流程", body: "1. 执行步骤一。\n2. 核对结果。" }], { at: tBase - 2000 });
	const ing2 = await distill.ingest([{ name: "draft-two", description: "独立场景二的专用流程", body: "1. 执行步骤二。\n2. 核对结果。" }], { at: tBase });
	const ids = [...ing1.drafts, ...ing2.drafts].map((d) => d.id);
	assert.equal(ids.length, 2);

	queue.registerRunner("distill", async (job, control) => {
		const report = await distill.runManual({ ids: job.payload.ids, yieldControl: control, checkpoint: control.checkpoint });
		if (report.status === "yielded") return { status: "yielded", checkpoint: report.checkpoint, note: report.stop?.detail };
		return { status: report.status, report };
	});

	await queue.enqueue({ kind: "distill", key: "distill:2", label: "两份草稿蒸馏", payload: { ids } });
	const first = queue.drain();
	await draft2Entered;
	queue.noteTurnStart("sess-user-2");
	const r1 = await first;
	assert.equal(r1[0].status, "paused");
	assert.equal(r1[0].checkpoint.completedIds.length, 1, "草稿一已完成并写入断点");
	assert.equal(r1[0].checkpoint.remainingIds.length, 1, "草稿二留在剩余断点");

	queue.noteTurnEnd("sess-user-2");
	const r2 = await queue.drain();
	assert.equal(r2[0].status, "completed", "续跑后草稿二完成入库");
	assert.equal(processedDraftNames.filter((n) => n === "draft-one").length, 1, "草稿一没有重复处理");

	// governance 让路测试：中途 yield 后只续跑剩余阶段
	const govYieldCtrl = {
		yieldNow: false,
		saved: null,
		shouldYield() { return this.yieldNow; },
		async saveCheckpoint(cp) {
			this.saved = cp;
			if (cp.completedParts.includes("conflicts")) this.yieldNow = true;
		}
	};
	const g1 = await governance.runRound({ trigger: "manual", only: ["conflicts", "unused"], yieldControl: govYieldCtrl });
	assert.equal(g1.status, "yielded", "治理在 conflicts 完成后检测到让路信号立即暂停");
	assert.deepEqual(g1.checkpoint.completedParts, ["conflicts"]);
	assert.deepEqual(g1.checkpoint.remainingParts, ["unused"]);

	const g2 = await governance.runRound({ trigger: "manual", only: ["conflicts", "unused"], checkpoint: g1.checkpoint });
	assert.notEqual(g2.status, "yielded");
	assert.deepEqual(g2.parts, ["unused"], "治理续跑只执行剩余的 unused 阶段，不重复跑 conflicts");

	queue.dispose();
	rmSync(sceneRoot, { recursive: true, force: true });
});

test("[#21 场景 3 单轮限额与自动切片] 预算触顶自动续排下一片；darwin 多 skill 按 sliceSize 分片排队", async () => {
	const sceneRoot = mkdtempSync(join(home, "scene3-"));
	const sceneSkills = join(sceneRoot, "skills");
	mkdirSync(sceneSkills, { recursive: true });
	for (const n of ["s1", "s2", "s3", "s4", "s5"]) putSkill(sceneSkills, n);

	const queue = createEvolutionQueue({
		stateFile: join(sceneRoot, "queue.json"),
		autoDrain: false,
		maxSliceItems: 2,
		logger: quiet
	});

	// 1. 预算限制每轮最多 4 次模型调用：一次只够处理 1 个技能，其余自动切片续排
	const model = makeFakeModel();
	const optimizer = createOptimizer({
		pluginConfig: {
			roots: [sceneSkills],
			limits: { maxSkills: 3, generations: 1, population: 1, maxModelCalls: 4, maxTokens: 50_000, maxDurationMs: 30_000 },
			gate: { casesPerSkill: 2, minDelta: 0.5, criticalTolerance: 0 }
		},
		model,
		telemetry: () => ({ stats: async () => ({ weeks: [] }) }),
		logger: quiet
	});

	const sliceReports = [];
	queue.registerRunner("optimize", async (job, control) => {
		const report = await optimizer.runRound({ trigger: "manual", skills: job.payload.skills, yieldControl: control, checkpoint: control.checkpoint });
		sliceReports.push(report);
		if (report.status === "budget-stop" && report.remainingSkills?.length > 0) {
			return { status: "budget-stop", remaining: { skills: report.remainingSkills }, report };
		}
		return { status: report.status, report };
	});

	await queue.enqueue({ kind: "optimize", key: "optimize:slice-test", label: "3 技能优化", payload: { skills: ["s1", "s2", "s3"] } });
	const runs = await queue.drain();
	assert.ok(sliceReports.length >= 2, `触及预算上限后应拆分为多片顺序完成（实际 ${sliceReports.length} 片）`);
	assert.equal(sliceReports[0].status, "budget-stop", "首片触及 maxModelCalls 上限并停轮");
	assert.ok(runs.some((r) => r.followUp), "触及上限后自动续排了下一片");
	for (const n of ["s1", "s2", "s3"]) {
		assert.ok(readFileSync(join(sceneSkills, n, "SKILL.md"), "utf8").includes("（已润色）"), `${n} 最终在后续切片中被完成优化`);
	}

	// 2. darwin 一次写入 5 个 skill，按 sliceSize=2 自动拆成 3 片
	const h = new Map();
	const ctx = { on: (ev, fn) => h.set(ev, fn), logger: quiet };
	const darwinQueue = createEvolutionQueue({ stateFile: join(sceneRoot, "darwin-q.json"), autoDrain: false, maxSliceItems: 2, logger: quiet });
	darwinQueue.noteTurnStart("sess-bulk");
	const darwin = applyDarwin(
		ctx,
		{ roots: [sceneSkills], stateFile: join(sceneRoot, "darwin-state.json"), familyFile: join(sceneRoot, "fam.json"), familyRefreshDays: 0, sweepHours: 0, sweepLimit: 5, sliceSize: 2 },
		{ evolutionQueue: darwinQueue }
	);
	await h.get("system-prompt/assemble")({}, {}, async () => ({ sections: [] }));
	await darwin.settled();
	const st = darwinQueue.status();
	assert.equal(st.counts.pending, 3, `5 个 skill 按 sliceSize=2 应拆成 3 片排队（实际 ${st.counts.pending}）`);
	assert.deepEqual(st.pending.map((j) => j.slice), [{ index: 1, total: 3 }, { index: 2, total: 3 }, { index: 3, total: 3 }]);

	queue.dispose();
	darwinQueue.dispose();
	rmSync(sceneRoot, { recursive: true, force: true });
});

test("[#21 场景 4 回合感知空闲闸门] 长回合超过 idleMinutes 时 5 个后台巡检均不得误判为空闲", async () => {
	const sceneRoot = mkdtempSync(join(home, "scene4-"));
	const sceneSkills = join(sceneRoot, "skills");
	mkdirSync(sceneSkills, { recursive: true });
	putSkill(sceneSkills, "idle-test");

	let clock = new Date(2026, 11, 14, 2, 0, 0).getTime(); // 02:00，落在默认 00:00-06:00 闲时窗口内
	const now = () => clock;
	const queue = createEvolutionQueue({ stateFile: join(sceneRoot, "q.json"), now, autoDrain: false, logger: quiet });
	const isUserBusy = () => queue.isTurnInFlight(now());
	const model = makeFakeModel();

	const optimizer = createOptimizer({ pluginConfig: { enabled: true, idleMinutes: 15, checkEveryMinutes: 1, roots: [sceneSkills] }, model, telemetry: () => ({ stats: async () => ({ weeks: [] }) }), now, isUserBusy, logger: quiet });
	const governance = createGovernance({ pluginConfig: { enabled: true, idleMinutes: 15, checkEveryMinutes: 1, roots: [sceneSkills] }, optimizer, model, now, isUserBusy, logger: quiet });
	const distill = createDistill({ pluginConfig: { enabled: true, idleMinutes: 15, checkEveryMinutes: 1 }, governance, optimizer, extractConfig: async () => ({ agentSkillDir: sceneSkills }), model, now, isUserBusy, logger: quiet });
	const catalogWatch = createCatalogWatch({ pluginConfig: { enabled: true, idleMinutes: 15, checkEveryMinutes: 1 }, loadRegistry: async () => ({ servers: [] }), now, isUserBusy, logger: quiet });
	const studioBackup = createStudioBackup({ pluginConfig: { enabled: true, idleMinutes: 15, checkEveryMinutes: 1 }, skillRoots: async () => [sceneSkills], now, isUserBusy, logger: quiet });

	// 模拟一个持续 45 分钟的长回合（远超 15 分钟 idleMinutes）
	queue.noteTurnStart("long-turn", clock);
	optimizer.noteActivity(clock);
	governance.noteActivity(clock);
	distill.noteActivity(clock);
	catalogWatch.noteActivity(clock);
	studioBackup.noteActivity(clock);

	clock += 45 * 60_000;
	assert.equal((await optimizer.tick()).reason, "user-turn-active", "长回合中 optimizer.tick 不误判为空闲");
	assert.equal((await governance.tick()).reason, "user-turn-active", "长回合中 governance.tick 不误判为空闲");
	assert.equal((await distill.tick()).reason, "user-turn-active", "长回合中 distill.tick 不误判为空闲");
	assert.equal((await catalogWatch.tick()).reason, "user-turn-active", "长回合中 catalogWatch.tick 不误判为空闲");
	assert.equal((await studioBackup.tick()).reason, "user-turn-active", "长回合中 studioBackup.tick 不误判为空闲");

	// 回合结束并真正空闲 20 分钟后，恢复正常运行
	queue.noteTurnEnd("long-turn", clock);
	optimizer.noteActivity(clock);
	clock += 20 * 60_000;
	const after = await optimizer.tick();
	assert.notEqual(after.reason, "user-turn-active", "回合结束且空闲后恢复正常闲时窗口调度");

	queue.dispose();
	rmSync(sceneRoot, { recursive: true, force: true });
});

test("[#21 场景 5 状态持久化恢复与缺失路径清理] 重启恢复断点 + 删除 SKILL.md 优雅剪枝", async () => {
	const sceneRoot = mkdtempSync(join(home, "scene5-"));
	const sceneSkills = join(sceneRoot, "skills");
	mkdirSync(sceneSkills, { recursive: true });
	const doomed = putSkill(sceneSkills, "temp-skill");
	const stateFile = join(sceneRoot, "darwin-state.json");

	// 1. 删除 pending 的 SKILL.md，不刷错、不残留在 pending
	const h = new Map();
	const warns = [];
	const ctx = { on: (ev, fn) => h.set(ev, fn), logger: { info() {}, warn(m) { warns.push(String(m)); } } };
	const q = createEvolutionQueue({ stateFile: join(sceneRoot, "q.json"), autoDrain: false, logger: quiet });
	const handle = applyDarwin(ctx, { roots: [sceneSkills], stateFile, familyFile: join(sceneRoot, "f.json"), familyRefreshDays: 0, sweepHours: 999 }, { evolutionQueue: q });
	await h.get("tools/post-execute")({ name: "write", arguments: { file_path: doomed } }, {}, async () => {});
	assert.equal(handle.getPending().length, 1);
	rmSync(doomed, { force: true });
	await h.get("system-prompt/assemble")({}, {}, async () => ({ sections: [] }));
	await handle.settled();
	assert.equal(handle.getPending().length, 0, "已删除的 SKILL.md 应自动从 pending 中剪枝");
	assert.equal(warns.length, 0, "剪枝过程不刷告警日志");

	// 2. 进程重启后从 evolution-queue.json 恢复断点任务
	const persistedFile = join(sceneRoot, "persisted-queue.json");
	writeFileSync(
		persistedFile,
		JSON.stringify({
			v: 1,
			jobs: [
				{
					id: "evoq-restarted-1",
					kind: "optimize",
					key: "optimize:r1",
					label: "重启前中断的优化",
					payload: { skills: ["a", "b"] },
					status: "running",
					priority: 20,
					checkpoint: { completedSkills: ["a"], remainingSkills: ["b"] },
					enqueuedAt: new Date().toISOString()
				}
			],
			recent: []
		}),
		"utf8"
	);
	const q2 = createEvolutionQueue({ stateFile: persistedFile, autoDrain: false, logger: quiet });
	await q2.ensureLoaded();
	const st = q2.status();
	assert.equal(st.counts.paused, 1, "重启后上次遗留的 running（带断点）恢复为 paused");
	assert.equal(st.paused[0].hasCheckpoint, true);
	assert.ok(renderEvolutionQueueLines(st).some((l) => l.includes("重启前中断的优化")), "渲染摘要包含恢复项");

	q.dispose();
	q2.dispose();
	rmSync(sceneRoot, { recursive: true, force: true });
});

test.after(() => {
	rmSync(home, { recursive: true, force: true });
});
