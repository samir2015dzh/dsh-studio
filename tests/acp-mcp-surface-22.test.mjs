/**
 * ACP 会话（`dsh --profile acp`，没有 webServer）也能用 studio 注册表里的 MCP。
 *
 * 全在伪 HOME / 伪 DSH_HOME 里跑；MCP 对端是 tests/fixtures/mock-mcp-server.mjs（stdio 子进程），不联网、不碰真机。
 *   [1] 判定：按 loader 已组装的条目决定挂不挂（Desktop / web 让位；ACP 挂；拿不准不挂；mode 覆盖）
 *   [2] ACP 形态：只挂 mcp_list / mcp_load / mcp_call / mcp_verify + 目录段；按需语义（apply 时零连接）；
 *       on-demand 调通；disabled 拒绝；注册表只读（字节不变）；遥测照记；卸载断开上游
 *   [3] 让位形态：一个工具、一个段都不挂（与完整插件不撞名）
 *   [4] 包装配：exports 子路径、bundle patch 里的伴随行、发布检查认子路径
 *   [5] profile 改写的纯函数：bundles / dependencies 幂等；新建 profile 的 `[]` patch 追加后仍是合法结构、撤销逐字节还原
 *   [6] scripts/acp-profile.mjs：检查 → 安装 → 再检查 → 撤销，全程只动目标 profile，Desktop profile 与代码目录不动
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const modUrl = (rel) => pathToFileURL(join(pluginRoot, rel)).href;
const fakeHome = mkdtempSync(join(tmpdir(), "dsh-acp-surface-"));
process.env.HOME = fakeHome;
process.env.USERPROFILE = fakeHome;
process.env.DSH_HOME = join(fakeHome, ".dsh");
delete process.env.DSH_STUDIO_HISTORY_DIR;
const telemetryDir = join(fakeHome, "telemetry");
process.env.DSH_STUDIO_TELEMETRY_DIR = telemetryDir;
const spawnLog = join(fakeHome, "spawn.log");

const surface = await import(modUrl("lib/mcp-surface.js"));
const { storePath } = await import(modUrl("lib/mcp.js"));
const { getTelemetry } = await import(modUrl("lib/telemetry.js"));
const acp = await import(modUrl("lib/acp-profile.js"));
const { dropEmptyFlowSeq, setProfileOverride } = await import(modUrl("lib/profile-mcp.js"));

const mockServer = join(pluginRoot, "tests", "fixtures", "mock-mcp-server.mjs");
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const entry = (name, disabled = false) => ({ options: { name }, disabled });
const ACP_ENTRIES = [entry("@deepseek-ai/dsh-acp"), entry("dsh-studio", true), entry("dsh-studio/mcp-surface")];
const WEB_ENTRIES = [entry("@deepseek-ai/dsh-host-webserver"), entry("dsh-studio"), entry("dsh-studio/mcp-surface")];

/** 最小宿主替身：工具注册撞名即抛（与 dsh-tools 同口径）、系统提示段、effect / interval 可整体卸载。 */
function fakeCtx(entries) {
	const tools = new Map();
	const sections = [];
	const disposers = [];
	const ctx = {
		logger: quiet,
		get(name) {
			if (name === "loader") return entries === null ? undefined : { *entries() { yield* entries; } };
			return undefined;
		},
		tools: {
			register(tool) {
				if (tools.has(tool.name)) throw new Error("duplicate tool " + tool.name);
				tools.set(tool.name, tool);
				return () => tools.delete(tool.name);
			}
		},
		systemPrompt: {
			section(spec) {
				sections.push(spec);
				return () => {
					const at = sections.indexOf(spec);
					if (at >= 0) sections.splice(at, 1);
				};
			}
		},
		effect(fn) {
			const dispose = fn();
			disposers.push(dispose);
			return () => dispose?.();
		},
		interval(fn, ms) {
			const handle = setInterval(fn, ms);
			handle.unref?.();
			const dispose = () => clearInterval(handle);
			disposers.push(dispose);
			return dispose;
		}
	};
	const dispose = async () => {
		for (const d of disposers.reverse()) await d?.();
	};
	return { ctx, tools, sections, dispose };
}

const waitFor = async (check, tries = 100) => {
	for (let i = 0; i < tries; i += 1) {
		if (check()) return true;
		await new Promise((r) => setTimeout(r, 30));
	}
	return check();
};

const writeRegistry = () => {
	mkdirSync(dirname(storePath()), { recursive: true });
	const verified = { status: "verified", checkedAt: "2026-12-15T00:00:00.000Z", toolCount: 1, via: "connect" };
	const servers = [
		{ name: "shell-runner", tier: "on-demand", transport: "stdio", command: process.execPath, args: [mockServer], env: { MOCK_MCP_SPAWN_LOG: spawnLog, MOCK_MCP_TAG: "shell-runner" }, cwd: "", trial: false, verify: verified, tools: [{ name: "echo", description: "原样回显 text 参数" }], toolsCheckedAt: "2026-12-15T00:00:00.000Z", catalog: { summary: "快速 shell", useWhen: ["要跑命令行"], avoidWhen: [] } },
		{ name: "other", tier: "on-demand", transport: "stdio", command: process.execPath, args: [mockServer], env: { MOCK_MCP_SPAWN_LOG: spawnLog, MOCK_MCP_TAG: "other" }, cwd: "", trial: false, verify: verified },
		{ name: "offline", tier: "disabled", transport: "stdio", command: join(fakeHome, "nope"), args: [], env: {}, cwd: "" }
	];
	writeFileSync(storePath(), JSON.stringify({ version: 2, idleTimeoutMinutes: 10, toolDescriptionMaxLength: 150, servers }, null, 2) + "\n");
	return readFileSync(storePath());
};

const spawned = () => (existsSync(spawnLog) ? readFileSync(spawnLog, "utf8").split("\n").filter((l) => l.trim() !== "") : []);

test("[1] 判定：按 profile 组装的条目决定挂不挂", () => {
	assert.equal(surface.decideSurface(fakeCtx(ACP_ENTRIES).ctx, {}).mount, true, "ACP（无 webServer）→ 挂");
	assert.equal(surface.decideSurface(fakeCtx(WEB_ENTRIES).ctx, {}).mount, false, "Desktop / web（webServer + 完整插件）→ 让位");
	assert.equal(
		surface.decideSurface(fakeCtx([entry("@deepseek-ai/dsh-host-webserver"), entry("dsh-studio", true)]).ctx, {}).mount,
		true,
		"有 webServer 但完整插件那行被关 → 挂（不许两边都不挂）"
	);
	assert.equal(
		surface.decideSurface(fakeCtx([entry("@deepseek-ai/dsh-host-webserver", true), entry("dsh-studio")]).ctx, {}).mount,
		true,
		"webServer 行被关（完整插件起不来）→ 挂"
	);
	assert.equal(surface.decideSurface(fakeCtx(null).ctx, {}).mount, false, "看不到 loader → 保守不挂");
	assert.equal(surface.decideSurface(fakeCtx(null).ctx, { mode: "on" }).mount, true, "mode=on 强制挂");
	assert.equal(surface.decideSurface(fakeCtx(ACP_ENTRIES).ctx, { mode: "off" }).mount, false, "mode=off 不挂");
	assert.equal(surface.decideSurface(fakeCtx(ACP_ENTRIES).ctx, { enabled: false }).mount, false, "enabled=false 不挂");
	assert.deepEqual(surface.inject, ["tools", "systemPrompt", "timer"], "伴随插件不依赖 webServer / llm / skills");
	assert.notEqual(surface.name, "skill-manager", "cordis 名与完整插件区分");
});

test("[2] ACP 形态：只挂「用」的工具，按需连接，注册表只读", async () => {
	const before = writeRegistry();
	const { ctx, tools, sections, dispose } = fakeCtx(ACP_ENTRIES);
	surface.apply(ctx, {});
	try {
		assert.deepEqual([...tools.keys()].sort(), [...surface.SURFACE_TOOL_NAMES].sort(), "工具集 = mcp_list / mcp_load / mcp_call / mcp_verify");
		for (const name of ["mcp_register", "mcp_unregister", "mcp_takeover", "mcp_update_check", "skillmgr_list"]) assert(!tools.has(name), `不挂管理工具 ${name}`);
		assert(await waitFor(() => sections.some((s) => s.name === "plugin:dsh-studio:mcp")), "系统提示里挂出 MCP 目录段");
		const catalog = sections.find((s) => s.name === "plugin:dsh-studio:mcp");
		assert(catalog.text.includes("`shell-runner`") && catalog.text.includes("`other`"), "目录里有两台 on-demand server");
		assert(!catalog.text.includes("`offline`"), "disabled 的不进目录");
		assert.equal(catalog.interpolate, false, "目录段不做模板插值");
		assert(sections.some((s) => s.name === "plugin:dsh-studio:mcp-surface" && s.text.includes("Desktop")), "有一句用法说明，指明管理操作在 Desktop");

		await new Promise((r) => setTimeout(r, 200));
		assert.deepEqual(spawned(), [], "按需语义：apply 之后一台 server 都没起（不预热、不 eager）");

		const out = await tools.get("mcp_call").execute({ name: "shell-runner", tool: "echo", args: { text: "shell-runner-ok" } });
		assert.match(JSON.stringify(out), /shell-runner-ok/, "on-demand 的 shell-runner 调用拿到输出");
		assert.deepEqual(spawned().map((l) => l.split(" ")[0]), ["shell-runner"], "只起了被调用的那一台");

		const loaded = await tools.get("mcp_load").execute({ name: "other" });
		assert.match(loaded.summary, /echo/, "另一台 on-demand 条目同样可按需加载，拿到 inputSchema");
		const other = await tools.get("mcp_call").execute({ name: "other", tool: "echo", args: { text: "other-ok" } });
		assert.match(JSON.stringify(other), /other-ok/, "另一台调用成功");

		await assert.rejects(tools.get("mcp_call").execute({ name: "offline", tool: "x", args: {} }), /已禁用/, "disabled 条目拒绝调用");
		const listed = await tools.get("mcp_list").execute({});
		assert.deepEqual(listed.servers.map((s) => s.name), ["shell-runner", "other", "offline"], "mcp_list 读的是同一份注册表");

		const verified = await tools.get("mcp_verify").execute({ name: "other" });
		assert.equal(verified.ok ?? true, true, "mcp_verify 可用（结论只在本进程内存里生效）");
		assert.deepEqual(readFileSync(storePath()), before, "注册表字节不变：ACP 进程不回写 mcp.json（mcp_load 换清单、verify 结论都不落盘）");

		await getTelemetry().flush?.();
		const events = existsSync(telemetryDir)
			? readdirSync(telemetryDir).flatMap((f) => readFileSync(join(telemetryDir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)))
			: [];
		assert(events.some((e) => e.type === "mcp.call" && e.server === "shell-runner" && e.ok === true), "遥测记下了 ACP 会话里的真实调用（G4）");
	} finally {
		await dispose();
	}
	assert.deepEqual([...tools.keys()], [], "卸载后工具全部注销");
	assert.deepEqual(sections, [], "卸载后系统提示段全部撤下");
});

test("[3] 让位形态：Desktop / web 里一个工具、一个段都不挂", async () => {
	writeRegistry();
	const { ctx, tools, sections, dispose } = fakeCtx(WEB_ENTRIES);
	surface.apply(ctx, {});
	await new Promise((r) => setTimeout(r, 100));
	assert.equal(tools.size, 0, "没有注册任何工具（与完整插件的 mcp_* 不撞名）");
	assert.equal(sections.length, 0, "没有任何系统提示段（目录段只由完整插件挂）");
	await dispose();
});

test("[4] 包装配：子路径导出、bundle patch 伴随行、发布检查", () => {
	const pkg = JSON.parse(readFileSync(join(pluginRoot, "package.json"), "utf8"));
	assert.equal(pkg.exports["./mcp-surface"], "./lib/mcp-surface.js", "exports 声明了 ./mcp-surface");
	const patch = readFileSync(join(pluginRoot, "cordis.patch.yml"), "utf8");
	assert.match(patch, /- id: skill-manager\n\s+name: dsh-studio\n/, "完整插件行原样保留");
	assert.match(patch, /- id: skill-manager-mcp\n\s+name: dsh-studio\/mcp-surface\n/, "伴随行插在同一个 bundle patch 里");
	assert.match(patch, /mode: auto/, "默认自动判定");
	const check = spawnSync(process.execPath, [join(pluginRoot, "scripts", "release.mjs"), "--check"], { cwd: pluginRoot, encoding: "utf8" });
	assert.doesNotMatch(check.stdout + check.stderr, /cordis\.patch\.yml 的 name/, "发布检查认得子路径行：" + (check.stdout + check.stderr).slice(-400));
});

test("[5] profile 改写纯函数：幂等、可逆、新建 profile 的 `[]` 不出非法 YAML", () => {
	const fresh = "# Your patch layer for this dsh profile\n# comment\n[]\n";
	assert.equal(dropEmptyFlowSeq(fresh), "# Your patch layer for this dsh profile\n# comment\n", "去掉单独一行的顶层 []");
	assert.equal(dropEmptyFlowSeq("- id: a\n  disabled: true\n"), "- id: a\n  disabled: true\n", "已有块式条目时不动");

	const off = acp.withFullRowDisabled(fresh);
	assert(off.changed && !/^\[\]/m.test(off.text) && /^- id: skill-manager\n {2}disabled: true$/m.test(off.text), "追加覆盖块，且不再残留 []");
	assert.equal(acp.withFullRowDisabled(off.text).changed, false, "幂等");
	assert.equal(acp.withFullRowRestored(off.text).text, fresh, "撤销逐字节还原（放回 []）");
	const crlf = "x: 1\r\n- id: keep\r\n  disabled: true\r\n";
	const crlfOff = acp.withFullRowDisabled(crlf);
	assert(!/[^\r]\n/.test(crlfOff.text), "CRLF 文件按 CRLF 写");
	assert.equal(acp.withFullRowRestored(crlfOff.text).text, crlf, "CRLF 撤销逐字节还原");
	const mine = "- id: skill-manager\n  config: {}\n";
	const conflict = acp.withFullRowDisabled(mine);
	assert(conflict.changed === false && conflict.conflict === true && conflict.text === mine, "用户自己写的同 id 块不去改");

	const takeover = setProfileOverride(fresh, { rowId: "memory-bank-mcp", disabled: true });
	assert(!/^\[\]/m.test(takeover.text) && /^- id: memory-bank-mcp$/m.test(takeover.text), "接管写覆盖块时同样先去掉 []（原先会写出非法 YAML）");

	const manifest = { name: "dsh-profile-acp", private: true, dependencies: {}, dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-acp-app"] } } };
	const installed = acp.withStudioInstalled(manifest, "link:D:/dsh-plugins/dsh-studio");
	assert.deepEqual(installed.manifest.dsh.profile.bundles, ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-acp-app", "dsh-studio"], "dsh-studio 追加在 bundles 末尾");
	assert.equal(installed.manifest.dependencies["dsh-studio"], "link:D:/dsh-plugins/dsh-studio");
	assert.equal(acp.withStudioInstalled(installed.manifest, "link:D:/dsh-plugins/dsh-studio").changed, false, "幂等");
	assert.deepEqual(acp.withStudioRemoved(installed.manifest).manifest, manifest, "撤销后与原清单一致");
	assert.deepEqual(manifest.dsh.profile.bundles.length, 2, "纯函数不改入参");
});

test("[6] scripts/acp-profile.mjs：检查 → 安装 → 撤销，只动目标 profile", () => {
	const home = mkdtempSync(join(tmpdir(), "dsh-acp-script-"));
	const profiles = join(home, "profiles");
	const acpDir = join(profiles, "acp");
	const desktopDir = join(profiles, "desktop");
	mkdirSync(acpDir, { recursive: true });
	mkdirSync(join(desktopDir, "node_modules"), { recursive: true });
	const acpManifest = JSON.stringify({ name: "dsh-profile-acp", private: true, dependencies: {}, dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-acp-app"] } } }, null, 2) + "\n";
	const acpPatch = "# Your patch layer for this dsh profile\n[]\n";
	writeFileSync(join(acpDir, "package.json"), acpManifest);
	writeFileSync(join(acpDir, "cordis.patch.yml"), acpPatch);
	const desktopManifest = JSON.stringify({ name: "dsh-profile-desktop", dependencies: { "dsh-studio": "link:D:/dsh-plugins/dsh-studio" }, dsh: { profile: { bundles: ["dsh-studio"] } } }, null, 2);
	writeFileSync(join(desktopDir, "package.json"), desktopManifest);
	symlinkSync(pluginRoot, join(desktopDir, "node_modules", "dsh-studio"), process.platform === "win32" ? "junction" : "dir");
	const run = (...args) => spawnSync(process.execPath, [join(pluginRoot, "scripts", "acp-profile.mjs"), ...args], { encoding: "utf8", env: { ...process.env, DSH_HOME: home } });
	try {
		const before = run();
		assert.equal(before.status, 1, "未装时检查退出码 1：" + before.stdout);
		assert.match(before.stdout, /--apply/, "检查输出给出下一步命令");

		const applied = run("--apply");
		assert.equal(applied.status, 0, "安装成功：" + applied.stdout + applied.stderr);
		const manifest = JSON.parse(readFileSync(join(acpDir, "package.json"), "utf8"));
		assert.equal(manifest.dependencies["dsh-studio"], "link:D:/dsh-plugins/dsh-studio", "依赖串照抄 Desktop");
		assert.equal(manifest.dsh.profile.bundles.at(-1), "dsh-studio", "进了 bundles");
		assert(lstatSync(join(acpDir, "node_modules", "dsh-studio")).isSymbolicLink(), "node_modules/dsh-studio 是链接");
		const patch = readFileSync(join(acpDir, "cordis.patch.yml"), "utf8");
		assert(/^- id: skill-manager\n {2}disabled: true$/m.test(patch) && !/^\[\]/m.test(patch), "profile 层关掉了完整插件行，且没留下 []");
		assert(readdirSync(acpDir).some((f) => f.startsWith("package.json.dsh-studio-bak-")), "改前留了备份");

		const after = run("--json");
		assert.equal(after.status, 0, "装好后检查退出码 0");
		const report = JSON.parse(after.stdout);
		assert.equal(report.acp.ready, true);
		assert.equal(report.sameCode, true, "ACP 与 Desktop 解析到同一份代码");
		assert.equal(run("--apply").stdout.includes("无需改动"), true, "重复安装幂等");

		const removed = run("--remove");
		assert.equal(removed.status, 0, "撤销成功：" + removed.stdout + removed.stderr);
		assert.deepEqual(JSON.parse(readFileSync(join(acpDir, "package.json"), "utf8")), JSON.parse(acpManifest), "package.json 还原");
		assert.equal(readFileSync(join(acpDir, "cordis.patch.yml"), "utf8"), acpPatch, "cordis.patch.yml 逐字节还原");
		assert(!existsSync(join(acpDir, "node_modules", "dsh-studio")), "链接已删");
		assert(existsSync(join(pluginRoot, "package.json")), "只删链接，没顺着链接删到代码目录");
		assert.equal(readFileSync(join(desktopDir, "package.json"), "utf8"), desktopManifest, "Desktop profile 全程没动");
		assert.equal(run("--profile", "desktop", "--apply").status, 2, "拒绝改 desktop profile");
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

test.after(() => {
	rmSync(fakeHome, { recursive: true, force: true });
});
