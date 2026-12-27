// DSH_HOME 口径探针：由 tests/dsh-home.test.mjs 以不同的 HOME / DSH_HOME 组合各起一个子进程。
// 路径有的在模块加载时求值（darwin 的 DEFAULTS），所以必须每种环境一个全新进程。
// 先报出各模块解析到的路径，再真写一遍那些没有导出路径函数的文件。环境变量由父测试负责，本脚本不自设。
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

if (process.env.DSH_PROBE_HOME === undefined || homedir() !== process.env.DSH_PROBE_HOME) {
	throw new Error("探针只许在伪 HOME 里跑：" + homedir());
}

const lib = (name) => import(new URL(`../../lib/${name}.js`, import.meta.url).href);
const { dshHome } = await lib("dsh-home");
const { dshHomeOf } = await lib("acp-profile");
const extractor = await lib("extractor");
const lifecycle = await lib("lifecycle");
const { McpStore } = await lib("mcp");
const { stashPath } = await lib("mcp-credential-stash");
const { savePendingRemember } = await lib("remember");
const { skillRoots } = await lib("scanner");
const { saveSkill, warmRegistry } = await lib("skill-core");
const { resolveExportPath } = await lib("skill-export");
const { lockPath } = await lib("skillsrc");
const { saveSchedule, snapshotsDir } = await lib("snapshot");
const { CONFIG_OBJECTS, skillRootIds } = await lib("studio-backup");
const { saveSync } = await lib("sync");
const { telemetryDir } = await lib("telemetry");
const { trashRoot } = await lib("trash");
const { pluginDataDir } = await lib("update-apply");
const { usageSignalsPath } = await lib("usage-signals");
const { DEFAULTS } = await lib("darwin");
const { optimizerSkillRoots } = await lib("optimizer");
const { historyRoot } = await lib("history-paths");

const cwd = process.cwd();
const paths = {
	home: dshHome(),
	acpHome: dshHomeOf(),
	extractorConfig: extractor._internal.configPath(),
	candidates: extractor._internal.candidatePath(),
	sessions: extractor._internal.sessionsRoot(),
	provenance: extractor.provenanceDir(),
	lifecycle: lifecycle.lifecyclePath(),
	archive: lifecycle.archiveRoot(new Date(2026, 0, 2, 3, 4, 5, 6).getTime()),
	stash: stashPath(),
	userSkills: (await skillRoots(cwd)).find((r) => r.source === "user-dsh").path,
	exports: resolveExportPath("", "demo"),
	skillLock: lockPath(),
	snapshots: snapshotsDir(),
	backupExtractor: CONFIG_OBJECTS.find((o) => o.id === "extractor").file(),
	telemetry: telemetryDir(),
	trash: trashRoot(),
	pluginData: pluginDataDir(),
	usageSignals: usageSignalsPath(),
	darwinState: DEFAULTS.stateFile,
	darwinSkills: DEFAULTS.roots[1],
	optimizerSkills: optimizerSkillRoots({})[0]
};
const backupSkillRootId = skillRootIds([join(dshHome(), "skills")])[0].id;

// 真写：注册表、待确认的「记住」、同步 / 定时配置、技能写锁、registry 缓存（check:host 当初漏写的就是它）
const skillDir = join(paths.userSkills, "demo");
mkdirSync(skillDir, { recursive: true });
writeFileSync(join(skillDir, "SKILL.md"), "---\nname: demo\ndescription: demo\n---\nold\n");
await new McpStore().save({ version: 2, servers: [] });
await savePendingRemember("以后都这样", "agents");
await saveSync({ channel: "git" });
await saveSchedule({ enabled: false });
await lifecycle.saveState({});
const ctx = {
	skills: { get: async () => null, list: async () => [{ name: "rt", description: "x", source: "bundled", provider: "runtime", invocation: { modelInvocable: true, userInvocable: true } }] },
	logger: { info() {}, warn() {}, error() {} }
};
await saveSkill(ctx, { name: "demo", content: "---\nname: demo\ndescription: demo\n---\nnew\n" }, cwd);
warmRegistry(ctx, cwd);
// 后台写，没有可等的 promise：轮询到落盘为止（写到别处就超时，由父测试报「缺 registry-cache.json」）
const cache = join(dshHome(), "dsh-studio", "registry-cache.json");
for (let i = 0; i < 100 && !existsSync(cache); i += 1) await new Promise((done) => setTimeout(done, 20));

// 「记住」提示：装配真插件，取它注入系统提示的那一段（会消费掉上面写的 pending-remember.json）
const pendingWritten = existsSync(join(dshHome(), "dsh-studio", "pending-remember.json"));
const { apply } = await lib("index");
const handlers = [];
const disposers = [];
apply(
	{
		...ctx,
		tools: { register: () => () => {} },
		webServer: { register: () => () => {} },
		systemPrompt: { section: () => () => {} },
		effect: (fn) => {
			disposers.push(fn());
			return () => {};
		},
		get: () => null,
		interval: () => () => {},
		on: (event, fn) => {
			if (event === "system-prompt/assemble") handlers.push(fn);
			return () => {};
		}
	},
	{}
);
let remember = null;
for (const fn of handlers) {
	const out = await fn({}, {}, async () => ({ sections: [] }));
	remember ??= (out?.sections ?? []).find((s) => s.name === "plugin:dsh-studio:remember")?.text ?? null;
}
for (const dispose of disposers) if (typeof dispose === "function") await dispose();

process.stdout.write(JSON.stringify({ paths, backupSkillRootId, historyRoot: historyRoot(), pendingWritten, remember }) + "\n", () => process.exit(0));
