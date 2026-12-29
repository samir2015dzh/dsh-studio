/** 深度审查的回归测试：技能读写、候选草稿、MCP 连接与 profile 接管。 */
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "dsh-studio-core-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, DSH_HOME: join(home, ".dsh") });
test.after(() => rmSync(home, { recursive: true, force: true }));
const { applyPolicy, assembleFile, savePolicy, saveSkill } = await import("../lib/skill-core.js");
const { parseSkillFile } = await import("../lib/scanner.js");
const { diffLines } = await import("../lib/diff-lines.js");
const { atomicWriteFile } = await import("../lib/fs-atomic.js");
const { loadCandidates, parseCandidateDraft, saveCandidates, updateCandidate } = await import("../lib/extractor.js");
const { McpConnection } = await import("../lib/mcp-client.js");
const { createEagerMount } = await import("../lib/mcp-eager-mount.js");
const { applyProfileOverride, parseMcpRows, setProfileOverride, setRowDisabled } = await import("../lib/profile-mcp.js");
const { probeServerSource } = await import("../lib/mcp-upstream.js");

const posixOnly = { skip: process.platform === "win32" && "权限位只在 POSIX 上有意义" };
const ctx = { skills: { list: async () => [], get: async () => null, invalidateCache() {} } };

test("开关技能：整体缩进的 frontmatter 不写坏，重复的键全部改到", () => {
	const indented = '---\n  name: a\n  description: "x"\n---\n正文\n';
	const next = assembleFile(indented, applyPolicy('  name: a\n  description: "x"', { modelInvocable: false }));
	assert.deepEqual([parseSkillFile(next).fields.name, parseSkillFile(next).fields.disableModelInvocation], ["a", true]);
	const twice = applyPolicy("name: a\ndisable-model-invocation: false\ndescription: x\ndisable-model-invocation: false", { modelInvocable: false });
	assert.equal(twice.match(/disable-model-invocation/g).length, 1);
	assert.equal(parseSkillFile(`---\n${twice}\n---\n`).fields.disableModelInvocation, true);
});

test("保存与开关不改变原文件的换行风格；比较时换行风格不算差异", async () => {
	const file = join(home, ".agents", "skills", "win", "SKILL.md");
	mkdirSync(join(file, ".."), { recursive: true });
	writeFileSync(file, "---\r\nname: win\r\ndescription: d\r\n---\r\n\r\n第一行\r\n");
	await saveSkill(ctx, { name: "win", content: "---\nname: win\ndescription: d\n---\n\n第一行\n第二行\n", overwrite: true });
	assert.equal(readFileSync(file, "utf8"), "---\r\nname: win\r\ndescription: d\r\n---\r\n\r\n第一行\r\n第二行\r\n");
	await savePolicy(ctx, { name: "win", modelInvocable: false });
	assert.doesNotMatch(readFileSync(file, "utf8"), /[^\r]\n/);
	assert.ok(diffLines("a\r\nb\r\n", "a\nb\n").every((l) => l.type === "eq"), "只差换行的两份没有增删行");
});

test("改写文件时保留原来的权限位", posixOnly, async () => {
	const file = join(home, "run.sh");
	writeFileSync(file, "#!/bin/sh\n");
	chmodSync(file, 0o755);
	await atomicWriteFile(file, "#!/bin/sh\necho hi\n", "utf8");
	assert.equal(statSync(file).mode & 0o777, 0o755);
});

test("面板改候选草稿：分组与带引号的描述都保住", async () => {
	mkdirSync(join(home, ".dsh", "dsh-studio"), { recursive: true });
	await saveCandidates([{ id: "c1", status: "pending", name: "old", description: "d", group: "其他", body: "b" }]);
	const draft = parseCandidateDraft('---\nname: new-name\ndescription: "用 \\"引号\\": 与冒号"\nmetadata:\n  group: 代码工程\n---\n\n正文\n');
	await updateCandidate("c1", draft);
	const [saved] = await loadCandidates();
	assert.deepEqual([saved.name, saved.description, saved.group, saved.body], ["new-name", '用 "引号": 与冒号', "代码工程", "正文"]);
	assert.throws(() => parseCandidateDraft("没有 frontmatter"), /没有名称/);
});

test("MCP stdio：启动失败的真正原因（stderr）带进报错，凭据不带", async () => {
	const code = "console.error('missing API_KEY; tried token=ghp_abcdefghijklmnopqrstuvwxyz0123456789');process.exit(3)";
	const conn = new McpConnection({ transport: "stdio", command: process.execPath, args: ["-e", code], env: {}, cwd: "" }, { connectTimeoutMs: 8000 });
	await assert.rejects(conn.connect(), (error) => /missing API_KEY/.test(error.message) && !/ghp_abcdef/.test(error.message));
	await conn.close();
});

async function httpServer(handle, run) {
	const seen = [];
	const server = createServer(async (req, res) => {
		let text = "";
		for await (const chunk of req) text += chunk;
		const message = text === "" ? {} : JSON.parse(text);
		seen.push({ message, auth: req.headers.authorization });
		await handle(message, res, seen);
	});
	await new Promise((r) => server.listen(0, "127.0.0.1", r));
	try {
		await run(server.address().port, seen);
	} finally {
		server.closeAllConnections?.();
		await new Promise((r) => server.close(r));
	}
}
const reply = (res, body, type = "application/json") => res.writeHead(200, { "content-type": type }).end(typeof body === "string" ? body : JSON.stringify(body, null, 2));

test("MCP http：地址里的账号密码改走认证头；带缩进的 JSON 读得出；等 initialized 送达再列工具；应答 ping；游标打转会停", async () => {
	let ready = false;
	await httpServer(async (m, res) => {
		if (m.method === "initialize") return reply(res, { jsonrpc: "2.0", id: m.id, result: { capabilities: {} } });
		if (m.method === "notifications/initialized") {
			await new Promise((r) => setTimeout(r, 60));
			ready = true;
			return res.writeHead(202).end();
		}
		if (m.method === "tools/list") {
			if (!ready) return reply(res, { jsonrpc: "2.0", id: m.id, error: { code: -1, message: "还没初始化" } });
			const ping = JSON.stringify({ jsonrpc: "2.0", id: "srv-1", method: "ping" });
			const page = JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "t" }], nextCursor: "same" } });
			return reply(res, `data: ${ping}\n\ndata: ${page}\n\n`, "text/event-stream");
		}
		return res.writeHead(202).end();
	}, async (port, seen) => {
		const conn = new McpConnection({ transport: "streamable-http", url: `http://us%40er:p%3Ass@127.0.0.1:${port}/mcp`, headers: {} }, { connectTimeoutMs: 5000 });
		await conn.connect();
		assert.equal((await conn.listTools()).length, 2, "同一个游标再次出现就停");
		await new Promise((r) => setTimeout(r, 50));
		await conn.close();
		assert.equal(seen[0].auth, "Basic " + Buffer.from("us@er:p:ss").toString("base64"));
		assert.ok(seen.some((s) => s.message.id === "srv-1" && s.message.result), "server 的 ping 有回音");
	});
	assert.throws(() => new McpConnection({ transport: "streamable-http", url: "不是网址 secret", headers: {} }), (e) => !e.message.includes("secret"));
});

test("eager 工具重名：只跳过那一个，其余照常注册并能卸干净", async () => {
	const live = new Set(["taken"]);
	const mount = createEagerMount({
		build: async () => [{ name: "a" }, { name: "taken" }, { name: "b" }],
		register(tool) {
			if (live.has(tool.name)) throw new Error("duplicate");
			live.add(tool.name);
			return () => live.delete(tool.name);
		}
	});
	for (let i = 0; i < 2; i++) {
		assert.equal(await mount.mount(), true);
		assert.deepEqual([...live], ["taken", "a", "b"]);
	}
	mount.dispose();
	assert.deepEqual([...live], ["taken"]);
});

test("profile 接管：行尾注释认得出；求不出值的写法记为动态，不当字面量抄走", () => {
	const text = [
		"- id: srv # 说明",
		"  name: '@deepseek-ai/dsh-mcp-client'",
		"  disabled: true # 暂停",
		"  config:",
		"    serverName: srv",
		"    transport: stdio",
		"    command: *cmd",
		"    args:",
		"      - --port # 端口",
		"      - \"8080\"",
		""
	].join("\n");
	const [row] = parseMcpRows(text);
	assert.equal(row.rowId, "srv");
	assert.equal(row.disabled, true);
	assert.deepEqual(row.config.args, ["--port", "8080"]);
	assert.ok(row.dynamic.includes("command"), "别名求不出值");
});

test("profile 覆盖：块里手写的 config 不会被一次停用抹掉；读不到文件时不覆盖", async () => {
	const block = "# 我的配置\n- id: srv\n  config:\n    command: custom\n";
	const next = setProfileOverride(block, { rowId: "srv", disabled: true }).text;
	assert.match(next, /command: custom/);
	assert.match(next, /disabled: true/);
	assert.equal(setRowDisabled(next, "srv", false).text.includes("command: custom"), true);
	const dir = join(home, "patch-is-dir");
	mkdirSync(dir);
	assert.equal(await applyProfileOverride(dir, { rowId: "srv", disabled: true }), false);
});

test("MCP 上游识别：嵌套 node_modules 取最里面那个包", () => {
	const root = join(home, "nested", "node_modules", "outer", "node_modules", "@scope", "inner");
	mkdirSync(root, { recursive: true });
	writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@scope/inner", version: "1.2.3" }));
	writeFileSync(join(root, "index.js"), "");
	assert.match(JSON.stringify(probeServerSource({ name: "x", transport: "stdio", command: "node", args: [join(root, "index.js")] })), /@scope\/inner/);
});
