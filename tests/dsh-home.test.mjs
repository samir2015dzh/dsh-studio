/**
 * DSH 数据路径统一认 DSH_HOME：
 *   - 没设（或空白）时逐字节等于老路径 `~/.dsh/…`，老用户的数据还在原处；
 *   - 设了就全部落在 DSH_HOME 里，`~/.dsh` 一个文件都不多；
 *   - 各处已有的专用环境变量仍然优先。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { dshHome, dshHomeLabel } from "../lib/dsh-home.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const OVERRIDES = [
	"DSH_HOME",
	"DSH_AGENTS_HOME",
	"DSH_SKILL_EXTRACTOR_CONFIG",
	"DSH_SKILL_EXTRACTOR_CANDIDATES",
	"DSH_SKILL_EXTRACTOR_SESSIONS",
	"DSH_STUDIO_TELEMETRY_DIR",
	"DSH_STUDIO_HISTORY_DIR",
	"DSH_STUDIO_EVOLUTION_QUEUE_DIR"
];

/** 起一个全新进程跑探针；extra 里的函数收到 { home, other } 后给出要设的环境变量。 */
function probe(t, extra = () => ({})) {
	const base = mkdtempSync(join(tmpdir(), "dsh-home-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const home = join(base, "home");
	const other = join(base, "moved", "dsh");
	const cwd = join(base, "work");
	mkdirSync(home);
	mkdirSync(join(cwd, ".git"), { recursive: true });
	const env = { ...process.env, HOME: home, USERPROFILE: home, DSH_PROBE_HOME: home };
	for (const key of OVERRIDES) delete env[key];
	Object.assign(env, extra({ home, other, base }));
	const run = spawnSync(process.execPath, [join(root, "tests", "fixtures", "dsh-home-probe.mjs")], { cwd, env, encoding: "utf8", timeout: 60_000 });
	assert.equal(run.status, 0, run.stderr);
	return { home, other, base, cwd, ...JSON.parse(run.stdout.trim().split("\n").at(-1)) };
}

/** 期望值刻意写成字面拼接，不借用被测的 dshHome()。 */
const expectedPaths = (dsh) => ({
	home: dsh,
	acpHome: dsh,
	extractorConfig: join(dsh, "dsh-studio", "extractor.json"),
	candidates: join(dsh, "dsh-studio", "candidates.json"),
	sessions: join(dsh, "sessions"),
	provenance: join(dsh, "dsh-studio", "provenance"),
	lifecycle: join(dsh, "dsh-studio", "skill-lifecycle.json"),
	archive: join(dsh, "skill-archive-20260102-030405006"),
	stash: join(dsh, "dsh-studio", "mcp-credential-stash.json"),
	userSkills: join(dsh, "skills"),
	exports: join(dsh, "dsh-studio", "exports", "demo.tar.gz"),
	skillLock: join(dsh, "dsh-studio", "skill-lock.json"),
	snapshots: join(dsh, "dsh-studio", "snapshots"),
	backupExtractor: join(dsh, "dsh-studio", "extractor.json"),
	telemetry: join(dsh, "dsh-studio", "telemetry"),
	trash: join(dsh, "dsh-studio", "trash"),
	pluginData: join(dsh, "dsh-studio"),
	usageSignals: join(dsh, "dsh-studio", "usage-signals.json"),
	darwinState: join(dsh, "darwin-auto", "state.json"),
	darwinSkills: join(dsh, "skills"),
	optimizerSkills: join(dsh, "skills")
});

const WRITTEN = ["mcp.json", "sync.json", "snapshot.json", "skill-lifecycle.json", "registry-cache.json"];

function assertWritten(dsh) {
	const have = readdirSync(join(dsh, "dsh-studio"));
	for (const file of WRITTEN) assert.ok(have.includes(file), `${file} 应写在 ${dsh}/dsh-studio，实际只有 ${have.join("、")}`);
	assert.match(readFileSync(join(dsh, "skills", "demo", "SKILL.md"), "utf8"), /new/);
}

test("dshHome()：非空才用，空白当没设，~ 展开，相对路径转绝对", () => {
	const fallback = join(homedir(), ".dsh");
	assert.equal(dshHome({}), fallback);
	assert.equal(dshHome({ DSH_HOME: "" }), fallback, "空串不能退化成当前目录");
	assert.equal(dshHome({ DSH_HOME: "  " }), fallback);
	assert.equal(dshHome({ DSH_HOME: resolve("/x/dsh") }), resolve("/x/dsh"));
	assert.equal(dshHome({ DSH_HOME: "~" }), resolve(homedir()));
	assert.equal(dshHome({ DSH_HOME: "~/alt" }), join(homedir(), "alt"));
	assert.equal(dshHome({ DSH_HOME: "rel/dsh" }), resolve("rel/dsh"));
});

/** 「记住」提示里三处都要指向宿主真正会读的那份 AGENTS.md。 */
function assertRemember(r, file) {
	assert.equal(r.pendingWritten, true);
	assert.ok(r.remember?.includes(`偏好 / 规矩（写进 \`${file}\`）`), r.remember);
	assert.ok(r.remember.includes(`| 偏好 / 规矩（以后都这样） | \`${file}\` | 每轮常驻 |`), r.remember);
	assert.ok(r.remember.includes(`- AGENTS.md → 直接编辑 \`${file}\``), r.remember);
}

test("dshHomeLabel()：默认位置写 ~/.dsh，搬过家给绝对路径", () => {
	assert.equal(dshHomeLabel("AGENTS.md", {}), "~/.dsh/AGENTS.md");
	assert.equal(dshHomeLabel("AGENTS.md", { DSH_HOME: join(homedir(), ".dsh") }), "~/.dsh/AGENTS.md");
	assert.equal(dshHomeLabel("AGENTS.md", { DSH_HOME: resolve("/x/dsh") }), join(resolve("/x/dsh"), "AGENTS.md"));
});

test("没设 DSH_HOME：所有路径与老路径 ~/.dsh/… 完全一致", (t) => {
	const r = probe(t);
	assert.deepEqual(r.paths, expectedPaths(join(r.home, ".dsh")));
	assert.equal(r.backupSkillRootId, "dsh");
	assertWritten(join(r.home, ".dsh"));
	assertRemember(r, "~/.dsh/AGENTS.md");
});

test("DSH_HOME 为空串：等同没设，不往当前目录写", (t) => {
	const r = probe(t, () => ({ DSH_HOME: "" }));
	assert.deepEqual(r.paths, expectedPaths(join(r.home, ".dsh")));
	assertWritten(join(r.home, ".dsh"));
	assert.deepEqual(readdirSync(r.cwd), [".git"]);
});

test("设了 DSH_HOME：全部落在 DSH_HOME，~/.dsh 不出现；~/.dsh-studio 不受影响", (t) => {
	const r = probe(t, ({ other }) => ({ DSH_HOME: other }));
	assert.deepEqual(r.paths, expectedPaths(r.other));
	assert.equal(r.backupSkillRootId, "dsh");
	assertWritten(r.other);
	assertRemember(r, join(r.other, "AGENTS.md"));
	assert.ok(!r.remember.includes("~/.dsh/"), r.remember);
	assert.equal(existsSync(join(r.home, ".dsh")), false, "真实 ~/.dsh 不该被创建");
	assert.equal(r.historyRoot, join(r.home, ".dsh-studio", "history"));
});

test("专用环境变量优先于 DSH_HOME", (t) => {
	const r = probe(t, ({ other, base }) => ({
		DSH_HOME: other,
		DSH_STUDIO_TELEMETRY_DIR: join(base, "tele"),
		DSH_SKILL_EXTRACTOR_CONFIG: join(base, "ex.json"),
		DSH_SKILL_EXTRACTOR_CANDIDATES: join(base, "cand.json"),
		DSH_SKILL_EXTRACTOR_SESSIONS: join(base, "sess")
	}));
	assert.deepEqual(r.paths, {
		...expectedPaths(r.other),
		telemetry: join(r.base, "tele"),
		extractorConfig: join(r.base, "ex.json"),
		candidates: join(r.base, "cand.json"),
		sessions: join(r.base, "sess")
	});
});

test("lib/ 里只有 dsh-home.js 可以自己拼 ~/.dsh", () => {
	const offenders = [];
	for (const file of readdirSync(join(root, "lib")).filter((f) => f.endsWith(".js") && f !== "dsh-home.js" && f !== "client.js")) {
		readFileSync(join(root, "lib", file), "utf8").split("\n").forEach((line, i) => {
			if (/(homedir\(\)|\bHOME\b).*["'`/]\.dsh["'`/]/.test(line) || /process\.env\.DSH_HOME/.test(line)) offenders.push(`${file}:${i + 1}`);
		});
	}
	assert.deepEqual(offenders, [], "改用 lib/dsh-home.js 的 dshHome()");
});

test("测试伪造 HOME 时必须同时伪造 DSH_HOME", () => {
	// 机器上设了 DSH_HOME 时它优先于 HOME：只伪造 HOME 的测试会把假数据写进真实的 $DSH_HOME。
	const offenders = [];
	for (const dir of ["tests", "tests/fixtures"]) {
		for (const file of readdirSync(join(root, dir)).filter((f) => f.endsWith(".mjs") && f !== "dsh-home.test.mjs")) {
			const text = readFileSync(join(root, dir, file), "utf8");
			// 传给子进程的环境：同一个对象字面量里要有 DSH_HOME
			for (const m of text.matchAll(/\{[^{}]*\.\.\.process\.env\b[^{}]*\}/g)) {
				if (/\b(HOME|USERPROFILE):/.test(m[0].replace(/\bDSH_\w*HOME:/g, "")) && !/\bDSH_HOME:/.test(m[0])) {
					offenders.push(`${dir}/${file}:${text.slice(0, m.index).split("\n").length}`);
				}
			}
			// 改本进程环境：每次换 HOME 都要跟着换 DSH_HOME
			const count = (re) => (text.match(re) ?? []).length;
			if (count(/process\.env\.HOME = /g) > count(/process\.env\.DSH_HOME = /g)) offenders.push(`${dir}/${file}`);
		}
	}
	assert.deepEqual(offenders, [], "补上 DSH_HOME: join(<伪 HOME>, \".dsh\")");
});
