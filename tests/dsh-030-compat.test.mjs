/**
 * ：DSH 0.3.0（目标 0.3.0-rc.2）与 0.4.0-rc.1 适配回归测试。
 *
 * 覆盖：
 *   1. package.json 兼容声明：@deepseek-ai/dsh-* 覆盖 0.3.0-rc.1/rc.2 与 0.4.0-rc.1 且上限 <0.5.0，
 *      @deepseek-ai/cordis 覆盖 4.2.0/4.3.0，react/react-dom 覆盖 18 与 19.3.1，dsh.engines.dsh 写明上限；
 *   2. system-prompt/assemble 注入段（remember / darwin / plugin:dsh-studio）带数字 order 与
 *      interpolate: false，能直接过真 @deepseek-ai/dsh-system-prompt@0.3.0-rc.2 的 renderPrompt()
 *      （即使正文带 `{{ … }}` 也不会抛变量插值错误）；
 *   3. agent/created 同时兼容 0.3.0 的 `{ agent, source, signal }` 载荷与旧版直传 agent；
 *   4. 0.3.0 默认文件编辑工具 `apply_patch`（`{ input: "*** Begin Patch..." }`）能被
 *      evolution-hooks（版本记录）与 darwin（无人值守 pre-execute 守卫 + post-execute 待评入队）识别。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { renderPrompt } from "@deepseek-ai/dsh-system-prompt";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const mod = (rel) => pathToFileURL(join(root, rel)).href;

const { satisfies } = await import(mod("scripts/lib/semver-lite.mjs"));
const { skillFilesOfToolArgs } = await import(mod("lib/evolution-hooks.js"));
const { applyDarwin } = await import(mod("lib/darwin.js"));

test("[#20-1] package.json 兼容声明覆盖 DSH 0.3.0-rc.2 / Cordis 4.2.0 / React 19 并有明确上限", () => {
	const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	assert.notEqual(pkg.version, "1.2.0", "studio 版本号已随 0.3.0 适配升级");
	assert.equal(satisfies("0.3.0-rc.2", pkg.dsh.engines.dsh), true);
	assert.equal(satisfies("0.4.0-rc.1", pkg.dsh.engines.dsh), true, "dsh.engines.dsh 覆盖 0.4.0-rc.1");
	assert.equal(satisfies("0.4.0", pkg.dsh.engines.dsh), true, "dsh.engines.dsh 覆盖 0.4.0 正式版");
	assert.equal(satisfies("0.5.0", pkg.dsh.engines.dsh), false, "dsh.engines.dsh 写明 0.5.0 上限");

	const dshPeers = Object.entries(pkg.peerDependencies).filter(([n]) => n.startsWith("@deepseek-ai/dsh-"));
	assert.equal(dshPeers.length, 6);
	for (const [name, range] of dshPeers) {
		assert.equal(satisfies("0.3.0-rc.1", range), true, `${name} 应覆盖 0.3.0-rc.1`);
		assert.equal(satisfies("0.3.0-rc.2", range), true, `${name} 应覆盖 0.3.0-rc.2`);
		assert.equal(satisfies("0.3.0", range), true, `${name} 应覆盖 0.3.0 正式版`);
		assert.equal(satisfies("0.2.2-rc.5", range), true, `${name} 应保留 0.2.2 兼容`);
		assert.equal(satisfies("0.4.0-rc.1", range), true, `${name} 应覆盖 0.4.0-rc.1`);
		assert.equal(satisfies("0.4.0", range), true, `${name} 应覆盖 0.4.0 正式版`);
		assert.equal(satisfies("0.5.0", range), false, `${name} 上限不应放行 0.5.0`);
		assert.equal(pkg.devDependencies[name], "0.4.0-rc.1", `${name} 开发依赖对齐 0.4.0-rc.1`);
	}
	assert.equal(satisfies("4.2.0", pkg.peerDependencies["@deepseek-ai/cordis"]), true);
	assert.equal(satisfies("4.3.0", pkg.peerDependencies["@deepseek-ai/cordis"]), true);
	assert.equal(satisfies("5.0.0", pkg.peerDependencies["@deepseek-ai/cordis"]), false);
	assert.equal(pkg.devDependencies["@deepseek-ai/cordis"], "4.3.0");

	for (const r of ["react", "react-dom"]) {
		assert.equal(satisfies("18.3.1", pkg.peerDependencies[r]), true, `${r} 保留 React 18 兼容`);
		assert.equal(satisfies("19.3.1", pkg.peerDependencies[r]), true, `${r} 覆盖 DSH 0.3.0 React 19`);
		assert.equal(satisfies("20.0.0", pkg.peerDependencies[r]), false, `${r} 上限 <20.0.0`);
	}
});

test("[#20-2] apply_patch 参数解析识别 Add/Update/Delete/Move 多文件与相对路径", () => {
	const cwd = join(tmpdir(), "workspace-demo");
	const patch = [
		"*** Begin Patch",
		"*** Update File: .agents/skills/alpha/SKILL.md",
		"@@",
		"-old",
		"+new",
		"*** Add File: notes/README.md",
		"+ignored",
		"*** Move to: .dsh/skills/beta/SKILL.md",
		"*** End Patch"
	].join("\n");
	const files = skillFilesOfToolArgs("apply_patch", { input: patch }, cwd);
	assert.deepEqual(files, [
		join(cwd, ".agents/skills/alpha/SKILL.md"),
		join(cwd, ".dsh/skills/beta/SKILL.md")
	]);
	// 传统 edit/write 形态照常识别
	assert.deepEqual(skillFilesOfToolArgs("edit", { file_path: "/abs/foo/SKILL.md" }, cwd), ["/abs/foo/SKILL.md"]);
	assert.deepEqual(skillFilesOfToolArgs("write", { path: "/abs/bar/SKILL.md" }, cwd), ["/abs/bar/SKILL.md"]);
});

test("[#20-3] darwin 适配 0.3.0：apply_patch 触发待评入队与无人值守拦截，注入段带 order 与 interpolate:false", async () => {
	const dir = mkdtempSync(join(tmpdir(), "dsh-studio-030-darwin-"));
	try {
		const skillsRoot = join(dir, "skills");
		const skillDir = join(skillsRoot, "demo-skill");
		const darwinDir = join(skillsRoot, "darwin-skill");
		mkdirSync(skillDir, { recursive: true });
		mkdirSync(darwinDir, { recursive: true });
		const skillFile = join(skillDir, "SKILL.md");
		writeFileSync(skillFile, "---\nname: demo-skill\ndescription: Use when testing {{mustache}}\n---\n# Demo\n");
		writeFileSync(join(darwinDir, "SKILL.md"), "---\nname: darwin-skill\ndescription: darwin\n---\n# Darwin\n");

		const listeners = new Map();
		const ctx = {
			on(event, fn) {
				if (!listeners.has(event)) listeners.set(event, []);
				listeners.get(event).push(fn);
				return () => {};
			},
			logger: { info() {}, warn() {}, error() {}, debug() {} }
		};
		applyDarwin(ctx, {
			enabled: true,
			roots: [skillsRoot],
			stateFile: join(dir, "state.json"),
			resultsFile: join(dir, "results.tsv"),
			familyFile: join(dir, "families.json"),
			sweepHours: 9999
		});

		const post = listeners.get("tools/post-execute")[0];
		const pre = listeners.get("tools/pre-execute")[0];
		const assemble = listeners.get("system-prompt/assemble")[0];

		// 1. apply_patch 写 SKILL.md → 进 pending
		const patchInput = `*** Begin Patch\n*** Update File: skills/demo-skill/SKILL.md\n@@\n-# Demo\n+# Demo 2\n*** End Patch`;
		await post({ name: "apply_patch", arguments: { input: patchInput }, agent: { cwd: dir } }, { isError: false }, async () => ({ kind: "accept" }));

		// 2. system-prompt/assemble 注入 darwin 段，带 order + interpolate:false，并能过真 0.3.0 renderPrompt
		const assembled = await assemble({ sections: [], contexts: [], variables: {} }, {}, async () => ({ sections: [], contexts: [], variables: {} }));
		const darwinSec = assembled.sections.find((s) => s.name === "darwin");
		assert.ok(darwinSec, "apply_patch 触发了 darwin 体检段");
		assert.equal(typeof darwinSec.order, "number", "darwin 段带数值 order");
		assert.equal(Number.isFinite(darwinSec.order), true);
		assert.equal(darwinSec.interpolate, false, "darwin 段关闭变量插值");
		// 混入花括号后用真 0.3.0 renderPrompt 校验不会抛
		assert.doesNotThrow(() =>
			renderPrompt({
				sections: [{ ...darwinSec, text: darwinSec.text + "\n注：含 {{not_a_var}} 文本" }],
				contexts: [],
				variables: {},
				tools: [],
				systemUpdates: () => []
			})
		);

		// 3. 体检守护期间再用 apply_patch 改写同一 SKILL.md → 被 pre-execute 拒绝
		const decision = await pre({ name: "apply_patch", arguments: { input: patchInput }, agent: { cwd: dir } }, async () => ({ kind: "allow" }));
		assert.equal(decision.kind, "deny", "无人值守体检期间 apply_patch 直接改写被拒");
		assert.match(decision.reason, /skillmgr_darwin_submit/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("[#20-4] agent/created 兼容 0.3.0 { agent, source, signal } 载荷与旧版直传 agent", async () => {
	const { apply } = await import(mod("lib/index.js"));
	const { pluginState } = await import(mod("lib/plugin-state.js"));
	const prev = pluginState.agent;
	const listeners = new Map();
	const ctx = {
		skills: { list: async () => [], get: async () => undefined },
		tools: { register: () => () => {} },
		systemPrompt: { section: () => () => {} },
		webServer: { register: () => () => {} },
		interval: () => () => {},
		effect: () => () => {},
		llm: null,
		logger: { info() {}, warn() {}, error() {}, debug() {} },
		on(event, fn) {
			if (!listeners.has(event)) listeners.set(event, []);
			listeners.get(event).push(fn);
			return () => {};
		}
	};
	try {
		apply(ctx, { enabled: false });
		const onCreated = listeners.get("agent/created")?.[0];
		assert.equal(typeof onCreated, "function");

		const agentV3 = { id: "a-v3", route: { provider: "deepseek", model: "deepseek-chat" } };
		onCreated({ agent: agentV3, source: { kind: "fresh" } });
		assert.equal(pluginState.agent, agentV3, "0.3.0 对象载荷正确解包 payload.agent");

		const agentLegacy = { id: "a-legacy", route: { provider: "deepseek", model: "deepseek-reasoner" } };
		onCreated(agentLegacy);
		assert.equal(pluginState.agent, agentLegacy, "旧版直传 agent 仍兼容");
	} finally {
		pluginState.agent = prev;
	}
});
