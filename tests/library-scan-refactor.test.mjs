/** 人工维护的技能不进合并候选；「最近添加」只读排在前面的几份。 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "dsh-studio-lib-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, DSH_HOME: join(home, ".dsh") });
test.after(() => rmSync(home, { recursive: true, force: true }));
const { discoverMergeCandidates, loadLibrary, mergeable, usageFromEvents } = await import("../lib/governance-scan.js");
const { recentSkills } = await import("../lib/extractor.js");

const put = (root, dir, { name = dir, extra = "", description = "整理周报的流程" } = {}) => {
	mkdirSync(join(root, dir), { recursive: true });
	writeFileSync(join(root, dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n${extra}---\n# x\n\n1. 收集本周数据\n2. 写成周报\n`);
	return join(root, dir, "SKILL.md");
};

test("protected: true 与 .no-merge 的技能不会被提议合并，也不影响其它技能", async () => {
	const root = join(home, "merge");
	put(root, "weekly-a");
	put(root, "weekly-b");
	put(root, "hand-made", { extra: "protected: true\n" });
	put(root, "flagged");
	writeFileSync(join(root, "flagged", ".no-merge"), "");
	const library = await loadLibrary([root]);
	assert.equal(library.length, 4, "治理的其它检查仍看得到全部技能");
	const cfg = { minScore: 0.5, weights: { trigger: 0.4, steps: 0.4, tools: 0.1, coTrigger: 0.1 } };
	const pairs = discoverMergeCandidates(await mergeable(library), usageFromEvents([]), cfg).map((c) => [c.keep.name, c.drop.name].sort().join("+"));
	assert.deepEqual(pairs, ["weekly-a+weekly-b"]);
});

test("最近添加：按改动时间倒序，读不出的往后补，带引号的描述还原", async () => {
	const root = join(home, "recent");
	const files = ["old", "mid", "new"].map((n) => put(root, n, { description: `"${n}: 说明"` }));
	files.forEach((f, i) => utimesSync(f, 1000 + i * 100, 1000 + i * 100));
	mkdirSync(join(root, "broken", "SKILL.md"), { recursive: true });
	mkdirSync(join(root, "empty"), { recursive: true });
	const got = await recentSkills(root, 2);
	assert.deepEqual(got.map((s) => [s.name, s.description]), [["new", "new: 说明"], ["mid", "mid: 说明"]]);
	assert.equal(got[0].path, files[2]);
	assert.deepEqual(await recentSkills(join(home, "missing")), []);
});
