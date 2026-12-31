/** 回合怎么算结束、谁算用户、取消怎么传下去：都按 DSH 0.4.0-rc.1 实跑出来的事件顺序写。 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "dsh-studio-turns-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, DSH_HOME: join(home, ".dsh"), DSH_STUDIO_HISTORY_DIR: join(home, "history"), DSH_STUDIO_TELEMETRY_DIR: join(home, "telemetry"), DSH_STUDIO_EVOLUTION_QUEUE_DIR: join(home, "queue"), GIT_CONFIG_GLOBAL: join(home, "gitconfig") });
test.after(() => rmSync(home, { recursive: true, force: true }));
const { apply } = await import("../lib/index.js");
const { pluginState } = await import("../lib/plugin-state.js");
const { savePendingRemember } = await import("../lib/remember.js");
const { collectSessionDigests } = await import("../lib/extractor.js");
const { applyDarwin } = await import("../lib/darwin.js");
const { McpRuntime } = await import("../lib/mcp.js");
const { createSnapshot } = await import("../lib/snapshot.js");
const { pullSnapshot, pushSnapshot } = await import("../lib/sync.js");

const quiet = { info() {}, warn() {}, error() {} };
function mount() {
	const hooks = new Map();
	const tools = new Map();
	const disposers = [];
	apply(
		{
			skills: { list: async () => [], get: async () => undefined },
			tools: { register: (t) => (tools.set(t.name, t), () => {}) },
			webServer: { register: () => () => {} },
			systemPrompt: { section: () => () => {} },
			effect: (fn) => (disposers.push(fn()), () => {}),
			get: () => null,
			interval: () => () => {},
			on: (name, fn) => (hooks.set(name, [...(hooks.get(name) ?? []), fn]), () => {}),
			logger: quiet
		},
		{}
	);
	return {
		emit: (name, payload) => hooks.get(name)?.forEach((fn) => fn(payload)),
		assemble: (context) => hooks.get("system-prompt/assemble").reduceRight((next, fn) => () => fn({}, context, next), async () => ({ sections: [] }))(),
		busy: async () => (await tools.get("skillmgr_distill_status").execute({})).evolutionQueue.userBusy,
		dispose: () => disposers.forEach((d) => typeof d === "function" && d())
	};
}
const agent = (id, origin) => ({ id, session: { id, header: { cwd: home, ...(origin ? { origin } : {}) } } });

test("用户取消、模型报错的回合只会变回空闲：队列照样知道用户不忙了，且不误收别的会话", async () => {
	const host = mount();
	const [a, b] = [agent("a"), agent("b")];
	host.emit("agent/inbox/claimed", { agent: a, message: {}, turn: 1 });
	host.emit("agent/inbox/claimed", { agent: b, message: {}, turn: 1 });
	host.emit("agent/status", { agent: a, status: "idle" });
	host.emit("agent/status", { agent: a, status: "idle" });
	assert.equal(await host.busy(), true, "b 还在跑");
	host.emit("agent/status", { agent: b, status: "idle" });
	assert.equal(await host.busy(), false);
	host.dispose();
});

test("子 agent 不取走用户的「记住」，也不当成用户最近在用的会话", async () => {
	const host = mount();
	const [main, sub] = [agent("main"), agent("sub", "subagent")];
	await savePendingRemember("记住回答先给结论", "agents");
	host.emit("agent/created", { agent: main });
	host.emit("agent/created", { agent: sub });
	host.emit("agent/inbox/claimed", { agent: sub, message: {}, turn: 1 });
	assert.equal(pluginState.agent, main);
	const names = async (who) => (await host.assemble({ agent: who })).sections.map((s) => s.name);
	assert.deepEqual(await names(sub), []);
	assert.deepEqual(await names(main), ["plugin:dsh-studio:remember"]);
	host.dispose();
});

test("子 agent 的会话不占摘要名额", async () => {
	const root = join(home, "sessions");
	const write = (id, head) => {
		mkdirSync(join(root, id), { recursive: true });
		const said = { type: "agent/inbox/spliced", data: { inserted: [{ role: "user", content: [{ type: "text", text: "你好" }], source: { kind: "user" } }] } };
		writeFileSync(join(root, id, "session.v4.jsonl"), [{ type: "session", id, createdAt: Date.now(), ...head }, said].map((r) => JSON.stringify(r)).join("\n") + "\n");
	};
	write("mine", {});
	write("child", { origin: "subagent", parentSession: "mine" });
	assert.deepEqual((await collectSessionDigests(root, 7)).map((d) => d.log.session.id), ["mine"]);
});

test("没写成的 SKILL.md 不排体检；写成了才排", async () => {
	const roots = [join(home, "skills")];
	const file = join(roots[0], "tip", "SKILL.md");
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, "---\nname: tip\ndescription: d\n---\nx\n");
	const hooks = new Map();
	const darwin = applyDarwin({ on: (name, fn) => hooks.set(name, fn), logger: quiet }, { roots, stateFile: join(home, "state.json"), familyFile: join(home, "families.json"), resultsFile: join(home, "results.tsv") });
	const write = (result) => hooks.get("tools/post-execute")({ name: "edit", arguments: { file_path: file } }, result, async () => {});
	await write({ isError: true });
	assert.equal(darwin.getPending().length, 0);
	await write({});
	assert.equal(darwin.getPending().length, 1);
});

test("MCP 工具跑到一半用户点停止：立刻放手、通知上游，不算上游故障，连接照常可用", async () => {
	const log = join(home, "cancelled.log");
	const server = `
		const say = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\\n");
		require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
			const m = JSON.parse(line);
			if (m.method === "initialize") say({ id: m.id, result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: {} } });
			if (m.method === "tools/list") say({ id: m.id, result: { tools: [{ name: "get_slow" }, { name: "get_fast" }] } });
			if (m.method === "tools/call" && m.params.name === "get_fast") say({ id: m.id, result: { content: [] } });
			if (m.method === "notifications/cancelled") require("fs").writeFileSync(${JSON.stringify(log)}, String(m.params.requestId));
		});`;
	const runtime = new McpRuntime(quiet, { breaker: { threshold: 1 } });
	const entry = { name: "slow", tier: "on-demand", transport: "stdio", command: process.execPath, args: ["-e", server] };
	try {
		await runtime.call(entry, "get_fast", {});
		const stop = new AbortController();
		const running = runtime.call(entry, "get_slow", {}, stop.signal);
		setTimeout(() => stop.abort(new Error("用户停止")), 50);
		await assert.rejects(running, /用户停止/);
		await runtime.call(entry, "get_fast", {});
		assert.equal(runtime.breaker.state("slow"), "closed");
		assert.ok(existsSync(log) && readFileSync(log, "utf8") !== "", "上游收到了取消通知");
	} finally {
		await runtime.closeAll();
	}
});

test("git 同步推到远端的默认分支；快照早先已经推在别的分支上时继续用那个", async () => {
	mkdirSync(join(home, ".dsh"), { recursive: true });
	writeFileSync(join(home, ".dsh", "AGENTS.md"), "# r\n");
	const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "pipe" }).toString().trim();
	const makeRemote = (name) => {
		const [bare, seed] = [join(home, name + ".git"), join(home, name)];
		git("init", "-q", "--bare", bare);
		git("--git-dir", bare, "symbolic-ref", "HEAD", "refs/heads/main");
		git("init", "-q", seed);
		git("-C", seed, "commit", "-q", "--allow-empty", "-m", "init");
		git("-C", seed, "push", "-q", bare, "HEAD:refs/heads/main", "HEAD:refs/heads/archive");
		return { bare, tip: (branch) => git("--git-dir", bare, "log", "-1", "--format=%s", branch), seed };
	};
	const first = await createSnapshot("one");
	const fresh = makeRemote("fresh");
	await assert.rejects(pullSnapshot("git", { remote: fresh.bare }), /main 上还没有推送过快照/);
	await pushSnapshot("git", { remote: fresh.bare }, first.id);
	assert.deepEqual([fresh.tip("main"), fresh.tip("archive")], [`sync: ${first.id}`, "init"]);
	assert.equal((await pullSnapshot("git", { remote: fresh.bare })).remoteId, first.id);

	const legacy = makeRemote("legacy");
	writeFileSync(join(legacy.seed, "LATEST"), "old\n");
	git("-C", legacy.seed, "add", "LATEST");
	git("-C", legacy.seed, "commit", "-q", "-m", "sync: old");
	git("-C", legacy.seed, "push", "-q", legacy.bare, "HEAD:refs/heads/archive");
	await pushSnapshot("git", { remote: legacy.bare }, first.id);
	assert.deepEqual([legacy.tip("main"), legacy.tip("archive")], ["init", `sync: ${first.id}`]);
});
