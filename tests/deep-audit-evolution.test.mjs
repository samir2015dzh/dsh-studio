// 进化链路的回归测试：每条都对应一个真实出现过的缺陷，先在修复前的代码上复现过。
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "deep-audit-evo-"));
for (const k of Object.keys(process.env)) if (k.startsWith("DSH_STUDIO_") || k.startsWith("DSH_SKILL_")) delete process.env[k];
Object.assign(process.env, { HOME: home, USERPROFILE: home, DSH_HOME: join(home, ".dsh"), DSH_SKILL_EXTRACTOR_SESSIONS: join(home, "sessions") });
after(() => rmSync(home, { recursive: true, force: true }));

const skillsRoot = join(home, "skills");
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const { defaults, shouldExtract } = await import("../lib/extractor.js");
const { createEvolutionQueue } = await import("../lib/evolution-queue.js");
const { createOptimizer } = await import("../lib/optimizer.js");
const { createGovernance } = await import("../lib/governance.js");
const { applyDarwin } = await import("../lib/darwin.js");
const { createHostModel } = await import("../lib/optimizer-model.js");
const { acquireRoundLock } = await import("../lib/round-kit.js");
const { savePendingRemember, takePendingRemember } = await import("../lib/remember.js");
const { UserError } = await import("../lib/errors.js");

function putSkill(name, body = "1. 先检查输入。\n2. 再输出结果。") {
	const file = join(skillsRoot, name, "SKILL.md");
	mkdirSync(join(skillsRoot, name), { recursive: true });
	writeFileSync(file, `---\nname: ${name}\ndescription: "用于 ${name} 的处理流程"\n---\n\n# ${name}\n\n${body}\n`);
	return file;
}

function putSession(id, text, at) {
	const file = join(home, "sessions", id, "session.jsonl");
	mkdirSync(join(home, "sessions", id), { recursive: true });
	const say = (role, t) => ({ type: "agent/inbox/spliced", data: { inserted: [{ role, content: [{ type: "text", text: t }] }] } });
	writeFileSync(file, [{ type: "session", id, createdAt: new Date(at).toISOString(), cwd: "/p" }, say("user", text), say("assistant", "答")].map((r) => JSON.stringify(r)).join("\n") + "\n");
	utimesSync(file, new Date(at), new Date(at));
}

/** 与宿主适配器同形的模型流：逐字增量之后，block-end 再带一遍整块全文。 */
const hostLlm = (answer, seen = {}) => ({
	listProviders: () => [{ id: "p" }],
	listModels: async () => ["m"],
	prepareCall: async (config, signal) => {
		seen.signal = signal;
		return {
			config,
			stream: async function* (options) {
				seen.prompt = options.messages[0].content[0].text;
				yield { type: "text-delta", index: 0, text: answer.slice(0, 1) };
				yield { type: "text-delta", index: 0, text: answer.slice(1) };
				yield { type: "block-end", index: 0, block: { type: "text", text: answer } };
				yield { type: "finish", reason: { kind: "stop" } };
			}
		};
	}
});

const newQueue = (name, extra = {}) => createEvolutionQueue({ stateFile: join(home, name + ".json"), autoDrain: false, logger: quiet, ...extra });

test("每轮判定：适配器在增量后又发整块全文，回答不能拼成两遍", async () => {
	putSession("s-new", "帮我看看构建", Date.now());
	assert.equal((await shouldExtract(defaults(), { llm: hostLlm("YES") })).worth, true);
	assert.equal((await shouldExtract(defaults(), { llm: hostLlm("NO") })).worth, false);
});

test("每轮判定看的是刚结束的那个会话，不是磁盘上最后写入的那个", async () => {
	putSession("s-mine", "这是刚结束的会话", Date.now() - 60_000);
	putSession("s-other", "这是另一个窗口", Date.now());
	const seen = {};
	await shouldExtract(defaults(), { llm: hostLlm("NO", seen), sessionId: "s-mine" });
	assert.match(seen.prompt, /这是刚结束的会话/);
	assert.doesNotMatch(seen.prompt, /这是另一个窗口/);
});

test("让路信号传到宿主的模型调用上，不只是不等它", async () => {
	const seen = {};
	const ctl = new AbortController();
	await createHostModel({ llm: hostLlm("ok", seen), routeConfig: async () => defaults() }).complete({ prompt: "x", signal: ctl.signal });
	assert.equal(seen.signal.aborted, false);
	ctl.abort();
	assert.equal(seen.signal.aborted, true);
});

test("一轮预算做不完的技能不会无限续排，后面的照常轮到", async () => {
	const q = newQueue("stuck");
	const ran = [];
	q.registerRunner("optimize", async (job) => {
		ran.push(job.payload.skills);
		return job.payload.skills[0] === "big" ? { status: "budget-stop", remaining: { skills: job.payload.skills } } : { status: "completed" };
	});
	await q.enqueue({ kind: "optimize", key: "k", payload: { skills: ["big", "small"] } });
	await q.drain();
	assert.deepEqual(ran, [["big", "small"], ["big", "small"], ["small"]]);
	assert.equal(q.status().counts.total, 0);
	assert.match(q.status().recent.map((r) => r.note).join("\n"), /「big」连续两轮都没做完/);
});

test("撞上别处的轮次锁：任务留着稍后再试，而不是当失败丢掉", async () => {
	let t = Date.now();
	const q = newQueue("busy", { now: () => t });
	let calls = 0;
	q.registerRunner("governance", async () => {
		if (++calls === 1) throw new UserError("另一轮治理正在进行", 409);
		return { status: "completed" };
	});
	await q.enqueue({ kind: "governance", key: "g" });
	assert.equal((await q.drain())[0].status, "retry");
	assert.equal(q.status().counts.pending, 1);
	assert.equal((await q.runOne()).reason, "retry-later");
	t += 61_000;
	assert.equal((await q.runOne()).status, "completed");
});

test("正在评上一稿时提交的新稿另排一个任务", async () => {
	const q = newQueue("submit");
	const seen = [];
	q.registerRunner("darwin-submit", async (job) => {
		seen.push(job.payload.content);
		if (seen.length === 1) await q.enqueue({ kind: "darwin-submit", key: "a", payload: { skill: "a", content: "v2" } });
		return { status: "completed" };
	});
	await q.enqueue({ kind: "darwin-submit", key: "a", payload: { skill: "a", content: "v1" } });
	await q.drain();
	assert.deepEqual(seen, ["v1", "v2"]);
});

test("开机恢复：盘上的旧任务与同时入队的新任务都在", async () => {
	writeFileSync(join(home, "boot.json"), JSON.stringify({ v: 1, jobs: [{ id: "old", kind: "distill", key: "old", status: "running" }] }));
	const q = newQueue("boot");
	await Promise.all([q.resume(), q.enqueue({ kind: "governance", key: "new" }), q.enqueue({ kind: "optimize", key: "new2" })]);
	assert.deepEqual(q.status().pending.map((j) => j.kind).sort(), ["distill", "governance", "optimize"]);
});

const usage = (names) => () => ({ stats: async () => ({ weeks: [{ skills: names.map((skill, i) => ({ skill, triggers: 50 - i, injections: 0, failures: 0 })) }] }) });
const optimizer = (extra = {}) =>
	createOptimizer({ pluginConfig: { roots: [skillsRoot], limits: { maxSkills: 1 }, ...extra.config }, model: () => ({ complete: async () => { throw new Error("不该调模型"); } }), telemetry: usage([]), logger: quiet, ...extra.deps });

test("排除名单对点名同样生效", async () => {
	const file = putSkill("darwin-skill");
	const before = readFileSync(file, "utf8");
	const r = await optimizer().runRound({ skills: ["darwin-skill"] });
	assert.equal(r.skills.length, 0);
	assert.deepEqual(r.ignored, [{ skill: "darwin-skill", why: "在排除名单里" }]);
	assert.equal(readFileSync(file, "utf8"), before);
});

test("自动挑选：排头的技能找不到文件时换下一个，不空转", async () => {
	putSkill("real-one");
	const r = await optimizer({ deps: { telemetry: usage(["gone-skill", "real-one", "third"]) } }).runRound({ trigger: "auto" });
	assert.deepEqual(r.skills.map((s) => s.skill), ["gone-skill", "real-one"]);
});

test("配置文件有语法错误时拒绝改设置，用户的其它设置原样保留", async () => {
	const { optimizerConfigFile, optimizerRoot } = await import("../lib/optimizer-config.js");
	const { governanceConfigFile, governanceRoot } = await import("../lib/governance-config.js");
	mkdirSync(optimizerRoot(), { recursive: true });
	mkdirSync(governanceRoot(), { recursive: true });
	const text = '{ "limits": { "maxTokens": 9999 }, }';
	for (const [file, target] of [[optimizerConfigFile(), optimizer()], [governanceConfigFile(), createGovernance({ logger: quiet })]]) {
		writeFileSync(file, text);
		await assert.rejects(target.patchConfig({ enabled: true }), /语法错误/);
		assert.equal(readFileSync(file, "utf8"), text);
		rmSync(file);
	}
});

test("轮次锁：别人刚建好还没写内容的锁不能当过期删掉", async () => {
	const file = join(home, "round.lock");
	writeFileSync(file, "");
	await assert.rejects(acquireRoundLock({ file, maxMs: 1000, what: "另一轮" }), (e) => e.statusCode === 409);
	const old = new Date(Date.now() - 3_600_000);
	utimesSync(file, old, old);
	await (await acquireRoundLock({ file, maxMs: 1000, what: "另一轮" }))();
});

test("进程锁：信号被拒（EPERM）说明进程还活着，不能收走它的锁", async () => {
	const { withFsLock } = await import("../lib/state-lock.js");
	const file = join(home, "eperm.lock");
	writeFileSync(file, JSON.stringify({ pid: 4242, at: Date.now() }));
	const kill = process.kill;
	process.kill = () => { throw Object.assign(new Error("EPERM"), { code: "EPERM" }); };
	try {
		await assert.rejects(withFsLock(file, async () => {}, { timeoutMs: 60, pollMs: 10 }), { code: "DSH_STUDIO_LOCK_TIMEOUT" });
	} finally {
		process.kill = kill;
	}
});

test("连着两句「记住」都会被处理", async () => {
	mkdirSync(join(home, ".dsh", "dsh-studio"), { recursive: true });
	await savePendingRemember("第一句", "a", "k1");
	await savePendingRemember("第二句", "b", "k2");
	assert.equal((await takePendingRemember(quiet)).text, "第一句");
	assert.equal((await takePendingRemember(quiet)).text, "第二句");
	assert.equal(await takePendingRemember(quiet), null);
});

test("darwin：自动应用自己改写的文件，不会又触发一轮体检", async () => {
	const file = putSkill("self-edit");
	const stateFile = join(home, "darwin-state.json");
	writeFileSync(stateFile, JSON.stringify({ seen: { [file.toLowerCase()]: 1 }, scores: {} }));
	const queued = [];
	const handlers = new Map();
	const handle = applyDarwin({ on: (ev, fn) => handlers.set(ev, fn), logger: quiet }, { roots: [skillsRoot], stateFile, resultsFile: join(home, "results.tsv"), familyFile: join(home, "families.json") }, { evolutionQueue: { isTurnInFlight: () => false, enqueueChunked: async (x) => { queued.push(...x.items.map((i) => i.name)); return []; } } });
	handle.markEvaluated("self-edit", { outcome: "applied" });
	await handlers.get("system-prompt/assemble")({}, {}, async () => ({ sections: [] }));
	assert.equal(queued.includes("self-edit"), false, "排队：" + queued.join(","));
});

test("治理：后台检查与面板裁决同时写冲突库，谁的改动都不丢", async () => {
	for (const n of ["dup-a", "dup-b"]) putSkill(n, "1. 发布前一律使用 npm publish。\n2. 核对产物目录。\n3. 通知团队。");
	const g = createGovernance({ pluginConfig: { roots: [skillsRoot] }, logger: quiet });
	const { governanceRoot } = await import("../lib/governance-config.js");
	const { CONFLICT_DETECTOR_SCHEMA } = await import("../lib/governance-scan.js");
	const items = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ["conf-" + i, { id: "conf-" + i, type: "tool-conflict", status: "open", pair: [{ name: "x" + i, key: "x" + i }, { name: "y", key: "y" }], evidence: [] }]));
	writeFileSync(join(governanceRoot(), "conflicts.json"), JSON.stringify({ v: 1, detectorVersion: CONFLICT_DETECTOR_SCHEMA, items }));
	await Promise.all(Object.keys(items).map((id) => g.decide({ id, decision: "dismiss", reason: id })));
	const { conflictCounts } = await g.status();
	assert.equal(conflictCounts.dismissed, 12);
});
