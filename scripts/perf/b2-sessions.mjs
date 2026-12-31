#!/usr/bin/env node
/**
 * B2 / B3 量测：所有者机器量级的会话目录（默认 945 份 zstd 日志，都在窗口内），
 * 跑「一轮提取的会话收集」（第一轮冷、第二轮无变化、第三轮只有最新一份变了）与逐轮判定的收集。
 *
 *   node scripts/perf/b2-sessions.mjs [--lib <lib 目录>] [--sessions 945] [--msgs 20]
 *
 * 全程在临时目录里跑。
 */
import { mkdtemp, mkdir, rm, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { zstdCompressSync } from "node:zlib";

const arg = (name, dflt) => {
	const i = process.argv.indexOf(name);
	return i > 0 ? process.argv[i + 1] : dflt;
};
const libDir = resolve(arg("--lib", new URL("../../lib", import.meta.url).pathname));
const N = Number(arg("--sessions", 945));
const MSGS = Number(arg("--msgs", 20));

const home = await mkdtemp(join(tmpdir(), "b2-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.DSH_HOME = join(home, ".dsh");
const root = join(home, ".dsh", "sessions");
process.env.DSH_SKILL_EXTRACTOR_SESSIONS = root;
process.env.DSH_SKILL_EXTRACTOR_CONFIG = join(home, "extractor.json");
process.env.DSH_SKILL_EXTRACTOR_CANDIDATES = join(home, "candidates.json");
process.env.DSH_STUDIO_HISTORY_DIR = join(home, "history");
process.env.DSH_STUDIO_TELEMETRY_DIR = join(home, "telemetry");

// 事件形状与分帧照真实的 DSH 0.4 v4 日志：每批事件一帧，大头是请求头、流式记录与工具结果
const sessionFrames = (i, extra = "") => {
	const at = Date.now();
	let seq = 0;
	const row = (type, data) => JSON.stringify({ type, seq: (seq += 1), time: at, data }) + "\n";
	const say = (m) => `第 ${m} 条消息 ${extra} ` + "内容".repeat(150);
	const frames = [JSON.stringify({ type: "session", version: 4, id: `sess-${i}`, createdAt: at - i * 3600_000, cwd: `/work/p${i % 30}` }) + "\n"];
	frames.push(row("request/header", { header: { config: { provider: "p", model: "m" }, tools: Array.from({ length: 20 }, (_, k) => ({ name: `tool-${k}`, description: "说明 text ".repeat(60) })) } }));
	for (let m = 0; m < MSGS; m += 1) {
		const user = { role: "user", content: [{ type: "text", text: say(m) }], source: { kind: "user" } };
		frames.push(row("agent/inbox/spliced", { target: "next-turn", start: 0, inserted: [user] }) + row("turn/start", { turn: m }) + row("user/message", user));
		const text = say(m) + "，已经验证过";
		const call = { name: m % 7 === 0 ? "skill" : "bash", arguments: JSON.stringify(m % 7 === 0 ? { name: `skill-${m % 5}` } : { command: "ls" }) };
		frames.push(row("assistant/message", { turn: m, step: 1, message: { role: "assistant", content: [{ type: "text", text }, { type: "tool-call", id: `c${m}`, ...call }] }, stream: Array.from({ length: 30 }, (_, k) => ({ t: k * 20, chunk: { type: "text-delta", index: 0, text: text.slice(k * 10, k * 10 + 10) } })) }) + row("tool/call", { turn: m, step: 1, callId: `c${m}`, ...call }));
		frames.push(row("tool/result", { turn: m, step: 1, message: { role: "tool", toolCallId: `c${m}`, content: [{ type: "text", text: `line ${m} ok\n`.repeat(200) }] } }) + row("step/end", { turn: m, step: 1 }) + row("turn/end", { turn: m, reason: { kind: "completed" } }));
	}
	return frames;
};
const writeSession = async (i, extra = "") => {
	const dir = join(root, `sess-${i}`);
	await mkdir(dir, { recursive: true });
	const plain = join(dir, "session.v4.jsonl");
	await writeFile(plain + ".zstd", Buffer.concat(sessionFrames(i, extra).map((f) => zstdCompressSync(f))));
	const t = new Date(Date.now() - i * 60_000 + (extra ? 120_000 : 0));
	await utimes(plain + ".zstd", t, t);
};
for (let i = 0; i < N; i += 1) await writeSession(i);

const ex = await import(pathToFileURL(join(libDir, "extractor.js")).href);
const t = async (label, fn) => {
	const s = performance.now();
	const r = await fn();
	console.log(`${label.padEnd(40)} ${(performance.now() - s).toFixed(0).padStart(7)} ms`);
	return r;
};
console.log(`lib = ${libDir}\n会话 ${N} 份，每份 ${MSGS} 轮、${MSGS * 3 + 2} 帧`);
const collect = typeof ex.scanSessionsForExtraction === "function" ? () => ex.scanSessionsForExtraction(root, 30, 12) : () => ex.collectSessionLogs(root, 30);
await t("提取收集：第 1 轮（冷）", collect);
if (typeof ex.resetSessionScanCache === "function") ex.resetSessionScanCache();
await t("提取收集：重启后第 1 轮（日志没变）", collect);
await t("提取收集：第 2 轮（无变化）", collect);
await writeSession(0, "续写");
await t("提取收集：第 3 轮（最新一份变了）", collect);
await t("逐轮判定收集（最新 1 份）", () => ex.collectSessionDigests(root, 1, 1));
await t("逐轮判定收集（再来一次）", () => ex.collectSessionDigests(root, 1, 1));
await rm(home, { recursive: true, force: true });
