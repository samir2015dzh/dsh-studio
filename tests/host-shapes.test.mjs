/** 宿主对象与会话日志的真实形状（取自 DSH 0.4.0-rc.1 实跑）：读法对不上时功能会静默失效，单测里的简化假对象发现不了。 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "dsh-studio-shapes-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, DSH_HOME: join(home, ".dsh"), DSH_STUDIO_HISTORY_DIR: join(home, "history") });
test.after(() => rmSync(home, { recursive: true, force: true }));
const { buildDigest, collectSessionLogs, shouldExtract } = await import("../lib/extractor.js");
const { installEvolutionHooks } = await import("../lib/evolution-hooks.js");
const lifecycle = await import("../lib/lifecycle.js");
const { ingestUsageSignals } = await import("../lib/usage-signals.js");
const remember = await import("../lib/remember.js");

const now = Date.now();
let seq = 0;
const event = (type, data) => ({ type, seq: (seq += 1), time: now, data });
const user = (text, source = { kind: "user" }) => ({ role: "user", id: `m${(seq += 1)}`, content: [{ type: "text", text }], source });
const say = (text) => [event("agent/inbox/spliced", { target: "next-turn", start: 0, inserted: [user(text)] }), event("user/message", user(text))];
const reply = (text) => event("assistant/message", { turn: 1, step: 1, message: { role: "assistant", content: [{ type: "text", text }], source: { kind: "model" } }, stream: [] });
const invoke = (name) => event("user/message", user(`<skill_content name="${name}">`, { kind: "skill-invocation", name, form: "instructions" }));

function writeLog(id, rows) {
	const dir = join(home, ".dsh", "sessions", "--w--", id);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "session.v4.jsonl"), [{ type: "session", version: 4, id, createdAt: now, cwd: "/w" }, ...rows].map((r) => JSON.stringify(r)).join("\n") + "\n");
}
const readLog = async (id) => (await collectSessionLogs(join(home, ".dsh", "sessions"), 7)).find((e) => e.log.session.id === id).log;

test("摘要里有助手的回复；一轮里只留最后一句，宿主注入的提醒不算用户说的话", async () => {
	writeLog("s-reply", [...say("端口被占用怎么办"), reply("我先看看"), event("tool/call", { name: "bash", arguments: "{}" }), event("tool/result", {}), reply("结论：先杀进程，已验证"), event("agent/inbox/spliced", { inserted: [user("记住这条提醒", { kind: "reminder" })] })]);
	const log = await readLog("s-reply");
	assert.deepEqual(log.msgs.map((m) => [m.role, m.text]), [["user", "端口被占用怎么办"], ["assistant", "结论：先杀进程，已验证"]]);
	assert.deepEqual([log.toolCalls, log.toolResults], [1, 1]);
	assert.match(buildDigest(log), /- 助手：结论：先杀进程，已验证/);
});

test("用户说过「记住」之后助手又回了很多话，仍然认得出来", async () => {
	writeLog("s-remember", [...say("记住：发版前先跑一遍全部测试"), ...Array.from({ length: 30 }, (_, i) => [reply(`第 ${i} 句`), ...(i % 3 === 0 ? say(`追问 ${i}`) : [])]).flat()]);
	const verdict = await shouldExtract({}, { sessionId: "s-remember" });
	assert.equal(verdict.remember, true);
	assert.match(verdict.rememberText, /发版前先跑/);
});

test("会话中途换了模型，跟随的是现在这个", async () => {
	writeLog("s-model", say("随便聊聊"));
	let used = null;
	const llm = {
		prepareCall: async (config) => ({
			config: (used = config),
			stream: async function* () {
				yield { type: "text-delta", index: 0, text: "NO" };
			}
		})
	};
	const agent = { options: { provider: "p", model: "old" }, model: { current: () => ({ provider: "p", model: "new" }) } };
	await shouldExtract({}, { llm, agent, sessionId: "s-model" });
	assert.equal(used.model, "new");
});

test("模型用相对路径的 apply_patch 改技能，按会话目录找到文件并记版本", async () => {
	const cwd = join(home, "project");
	const file = join(cwd, ".agents", "skills", "tip", "SKILL.md");
	const hooks = new Map();
	installEvolutionHooks({ on: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]) }, { telemetry: { record() {} }, studioToolNames: new Set(), catalogCandidates: async () => null });
	const agent = { id: "s1", session: { id: "s1", header: { cwd } } };
	await hooks.get("tools/execute")[0]({ name: "apply_patch", callId: "c", agent, arguments: { input: "*** Begin Patch\n*** Add File: .agents/skills/tip/SKILL.md\n+x\n*** End Patch" } }, async () => {
		mkdirSync(join(file, ".."), { recursive: true });
		writeFileSync(file, "---\nname: tip\ndescription: d\n---\nx\n");
		return {};
	});
	const [record] = readFileSync(join(home, "history", "versions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
	assert.deepEqual([record.name, record.action, record.sessionId], ["tip", "create", "s1"]);
});

test("用户用 /技能名 调用：遥测记一次，早先宿主两处都发时也不重复", () => {
	const records = [];
	const hooks = new Map();
	installEvolutionHooks({ on: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]) }, { telemetry: { record: (type, f) => records.push([type, f.skill, f.sid]), beginTurn: () => false }, studioToolNames: new Set(), catalogCandidates: async () => null });
	const emit = (name, ...args) => hooks.get(name).forEach((fn) => fn(...args));
	const { data: message } = invoke("deploy");
	emit("agent/inbox/claimed", { agent: { id: "s1" }, turn: 1, message });
	emit("session/event", { id: "s1" }, event("user/message", message));
	assert.deepEqual(records, [["skill.inject", "deploy", "s1"]]);
});

const oldSkill = (root, name) => {
	const file = join(root, name, "SKILL.md");
	mkdirSync(join(root, name), { recursive: true });
	writeFileSync(file, `---\nname: ${name}\ndescription: d\n---\nx\n`);
	const long = new Date(now - 300 * 86_400_000);
	utimesSync(file, long, long);
	return file;
};

test("只由用户手动调用的技能算在用；使用记录坏了就拒绝归档，不当成从没用过", async () => {
	const root = join(home, "lib");
	const file = oldSkill(root, "deploy");
	writeLog("s-invoke", [invoke("deploy")]);
	await ingestUsageSignals(await collectSessionLogs(join(home, ".dsh", "sessions"), 7));
	const cfg = { agentSkillDir: root };
	assert.deepEqual((await lifecycle.scanLifecycle(cfg, { apply: false })).archived, []);
	const state = lifecycle.lifecyclePath();
	writeFileSync(state, readFileSync(state, "utf8").slice(0, -20));
	await assert.rejects(lifecycle.scanLifecycle(cfg, { apply: true }), { code: "STATE_FILE_CORRUPT" });
	assert.equal(existsSync(file), true);
});

test("几句「记住」同时挂起、边挂边取，一句都不丢", async () => {
	await Promise.all(["甲", "乙", "丙"].map((t) => remember.savePendingRemember(t, null, t)));
	const [first] = await Promise.all([remember.takePendingRemember(), remember.savePendingRemember("丁", null, "丁")]);
	const got = [first.text];
	for (let p; (p = await remember.takePendingRemember()) !== null; ) got.push(p.text);
	assert.deepEqual(got.sort(), ["丁", "丙", "乙", "甲"].sort());
	assert.equal((await remember.loadHandledRemember()).size, 4);
});
