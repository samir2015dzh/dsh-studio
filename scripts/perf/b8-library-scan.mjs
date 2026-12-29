#!/usr/bin/env node
/**
 * 技能库两两比对（冲突检测 / 合并候选 / 增量检查）与每轮系统提示词组装的耗时。技能互不相同、带正反指令与工具引用。
 *   node scripts/perf/b8-library-scan.mjs [--lib <lib 目录>] [--skills 300]
 */
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const arg = (name, dflt) => {
	const i = process.argv.indexOf(name);
	return i > 0 ? process.argv[i + 1] : dflt;
};
const here = dirname(fileURLToPath(import.meta.url));
const libDir = resolve(arg("--lib", join(here, "..", "..", "lib")));
const N = Number(arg("--skills", 300));
const home = await mkdtemp(join(tmpdir(), "b8-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, DSH_HOME: join(home, ".dsh"), DSH_STUDIO_HISTORY_DIR: join(home, "history"), DSH_STUDIO_TELEMETRY_DIR: join(home, "telemetry") });
let seed = 7;
const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const words = "数据 报表 接口 部署 日志 缓存 图片 表格 邮件 会议 测试 编译 登录 支付 搜索 翻译 备份 监控 队列 权限".split(" ");
const w = () => words[rnd(words.length)];
const root = join(home, ".agents", "skills");
for (let i = 0; i < N; i += 1) {
	const steps = Array.from({ length: 10 }, (_, k) => `${k + 1}. 用 \`tool-${rnd(60)} run\` 处理${w()}里的${w()}，再核对${w()}`);
	const rules = Array.from({ length: 8 }, () => (rnd(2) ? `- 必须先检查${w()}与${w()}再提交${w()}` : `- 不要直接使用 \`tool-${rnd(60)}\` 改动${w()}和${w()}`));
	await mkdir(join(root, `skill-${i}`), { recursive: true });
	await writeFile(join(root, `skill-${i}`, "SKILL.md"), `---\nname: skill-${i}\ndescription: 处理${w()}${w()}与${w()}${w()}的流程，适合${w()}场景\n---\n# 技能 ${i}\n\n## 步骤\n${steps.join("\n")}\n\n## 规则\n${rules.join("\n")}\n`);
}
const load = (f) => import(pathToFileURL(join(libDir, f)).href);
const gs = await load("governance-scan.js");
const { applyDarwin } = await load("darwin.js");
const median = async (label, fn, n) => {
	const times = [];
	let out;
	for (let i = 0; i < n; i += 1) {
		const s = performance.now();
		out = await fn();
		times.push(performance.now() - s);
	}
	times.sort((a, b) => a - b);
	console.log(`${label.padEnd(32)} ${times[Math.floor(n / 2)].toFixed(1).padStart(8)} ms${Array.isArray(out) ? `（${out.length} 条）` : ""}`);
	return out;
};
console.log(`lib = ${libDir}\n技能 ${N} 个`);
const library = await gs.loadLibrary([root]);
const conflict = { triggerOverlap: 0.5, contradiction: 0.6 };
const merge = { minScore: 0.3, weights: { trigger: 0.4, steps: 0.3, tools: 0.2, coTrigger: 0.1 } };
const usage = gs.usageFromEvents([]);
const total = gs.pairTotal(N);
await median("loadLibrary（全部命中缓存）", () => gs.loadLibrary([root]), 5);
await median(`冲突检测，全库 ${total} 对`, () => gs.detectConflicts(library, conflict, { maxPairs: total }), 1);
await median("冲突检测，一轮 2000 对", () => gs.detectConflicts(library, conflict, { maxPairs: 2000, offset: 500 }), 3);
await median("冲突检测，只查一个技能", () => gs.detectConflicts(library, conflict, { focus: library[N >> 1].key }), 5);
await median("合并候选，一轮 2000 对", () => gs.discoverMergeCandidates(library, usage, merge, { maxPairs: 2000, offset: 500 }), 3);
await median("查一份草稿的相似技能", () => gs.findSimilar(library[3], library, merge), 5);

const hooks = new Map();
applyDarwin({ on: (n, f) => hooks.set(n, f), logger: { info() {}, warn() {}, error() {} } }, { roots: [root] }, { evolutionQueue: { enqueue: async () => ({}) } });
const assemble = () => hooks.get("system-prompt/assemble")({}, {}, async () => ({ sections: [] }));
await median("提示词组装，开机第一轮", assemble, 1);
await median("提示词组装，之后每轮", assemble, 9);
await rm(home, { recursive: true, force: true });
