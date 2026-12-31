/**
 * 技能自动优化回路的配置（插件配置行 `optimizer: {...}`；合并规则见 round-config.js）。
 * `~/.dsh-studio/optimizer/config.json` 所有者可直接编辑，或走面板路由 POST /optimizer/config。
 *
 * 红线（权限 / 安全段落）**不在这里**：内置清单在 lib/skill-redlines.js 的 BUILTIN_REDLINES，
 * 配置只能往上追加（redlines.extra*），不能删减内置项。
 *
 * 数据目录 `~/.dsh-studio/optimizer/`，可用环境变量 DSH_STUDIO_OPTIMIZER_DIR 改位置。
 */
import { between, roundConfig, wholeAtLeast } from "./round-config.js";

export const OPTIMIZER_DEFAULTS = Object.freeze({
	/** 自动轮次总开关。默认关：不开就只有所有者手动 skillmgr_optimize_run / 面板「立即跑一轮」。 */
	enabled: false,
	/** 闲时窗口（本机本地时间，HH:MM，可跨午夜）。自动轮次只在窗口内启动。 */
	idleWindow: { start: "02:00", end: "06:00" },
	/** 距最近一次会话活动（回合开始 / 结束）至少多少分钟才算「闲」。 */
	idleMinutes: 30,
	/** 两轮自动优化之间至少隔多少小时。 */
	minIntervalHours: 20,
	/** 定时器多久看一次「该不该跑」（分钟）。 */
	checkEveryMinutes: 10,
	/** 每轮的成本 / 时长上限：任何一项超了立即停轮并在报告里写明。 */
	limits: Object.freeze({
		/** 每轮最多优化几个技能 */
		maxSkills: 1,
		/** 达尔文迭代代数（每代在当前最优上再变异） */
		generations: 2,
		/** 每代变异几个（第 1 个只许改措辞 / 示例 / 顺序，第 2 个起允许结构改动） */
		population: 2,
		/** 每轮最多调几次模型（出评估集 + 基线打分 + 每个变异 2 次） */
		maxModelCalls: 12,
		/** 每轮 token 上限（输入 + 输出；宿主没报 usage 时按字符数 / 4 估算） */
		maxTokens: 40000,
		/** 每轮时长上限（毫秒）；进行中的模型调用到点直接放弃 */
		maxDurationMs: 5 * 60_000,
		/** 单次模型调用的输出上限 */
		maxOutputTokens: 4000
	}),
	/** 候选挑选：只看遥测里有数据的技能。 */
	selection: Object.freeze({
		/** 看最近几周的遥测（1–13） */
		weeks: 2,
		/** 触发 + 注入至少几次才进候选 */
		minUses: 3,
		/** 失败率加权：分数 = 使用次数 × (1 + failureWeight × 失败率) */
		failureWeight: 10,
		/** 永不进自动优化的技能名 */
		exclude: Object.freeze(["darwin-skill"])
	}),
	/** G1 评估门。 */
	gate: Object.freeze({
		/** 候选平均分须 ≥ 基线平均分 + minDelta（默认 0 = 不低于基线） */
		minDelta: 0,
		/** 关键场景（critical）每一条的分数都不许低于基线 − criticalTolerance（默认 0 = 零回退） */
		criticalTolerance: 0,
		/** 只有比基线严格更好（> minGain）才真正改动；持平记 no-gain 丢弃，避免无意义改写 */
		minGain: 0,
		/** 长度护栏：候选正文长度 / 基线长度须落在 [min, max]（挡掉「整段删光」「灌水」型劣化） */
		minLengthRatio: 0.5,
		maxLengthRatio: 2.0,
		/** 新建评估集时让模型出几条场景 */
		casesPerSkill: 4
	}),
	/** G3 自治分级。kind → 分级；没列出的 kind 一律按结构性处理（保守）。 */
	autonomy: Object.freeze({
		/** 低风险改动过门后是否自动应用（关掉 = 一切都只出提案） */
		autoApplyLowRisk: true,
		lowRisk: Object.freeze(["wording", "example", "order", "format"]),
		structural: Object.freeze(["steps", "trigger", "tools", "sections", "frontmatter"]),
		/** 这些 frontmatter 键的任何变化都算「改触发条件」 */
		triggerKeys: Object.freeze(["when_to_use", "whenToUse", "when-to-use", "triggers", "trigger", "keywords", "paths", "globs", "arguments", "argument-hint"]),
		/** description 改动的字符二元组相似度 ≥ 此值算「措辞润色」，低于算「改触发条件」 */
		descriptionSimilarity: 0.5
	}),
	/**
	 * ：自动应用之后的回归监测。自动应用落地时记下应用前的评估结果与版本指针，之后每轮优化开头复评；
	 * 复评按 G1 评估门同一口径（gate）跟应用前比，不过门 = 退化 → 自动回滚到应用前版本，该技能此后不再自动应用。
	 */
	regression: Object.freeze({
		/** 关掉 = 自动应用后不复评（不推荐） */
		enabled: true,
		/** 连续这么多轮复评都没退化就结束观察 */
		checks: 2
	}),
	/** 红线追加项（内置项见 lib/skill-redlines.js，不可删减）。 */
	redlines: Object.freeze({ extraFrontmatterKeys: Object.freeze([]), extraHeadingPatterns: Object.freeze([]), extraLinePatterns: Object.freeze([]) }),
	/** 模型路由：留空 = 跟随提取器配置 / 当前会话 / DSH 默认（与提取器同一套口径） */
	provider: "",
	model: "",
	/** 只在这些根下找技能文件；留空 = ~/.dsh/skills 与 ~/.agents/skills（DSH_AGENTS_HOME 生效） */
	roots: Object.freeze([])
});

export const { root: optimizerRoot, file: optimizerConfigFile, resolve: resolveOptimizerConfig, read: readOptimizerConfigFile } = roundConfig({
	dir: "optimizer",
	env: "DSH_STUDIO_OPTIMIZER_DIR",
	defaults: OPTIMIZER_DEFAULTS,
	normalize(config) {
		for (const k of ["maxSkills", "generations", "population"]) config.limits[k] = wholeAtLeast(1, config.limits[k]);
		config.selection.weeks = between(1, 13, Math.floor(config.selection.weeks));
		config.gate.casesPerSkill = between(1, 12, Math.floor(config.gate.casesPerSkill));
		config.regression.checks = between(1, 20, Math.floor(config.regression.checks));
	}
});
