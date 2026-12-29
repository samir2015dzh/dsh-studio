/** 会话日志在进程内解压：不依赖外部 zstd 命令；多帧、没写完的尾帧、坏文件各自的口径。 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";

const home = mkdtempSync(join(tmpdir(), "dsh-studio-zstd-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, DSH_HOME: join(home, ".dsh"), PATH: join(home, "empty-path") });
test.after(() => rmSync(home, { recursive: true, force: true }));
const { collectSessionLogs } = await import("../lib/extractor.js");

const row = (value) => JSON.stringify(value) + "\n";
const say = (text) => row({ type: "agent/inbox/spliced", data: { inserted: [{ role: "user", content: [{ type: "text", text }] }] } });
const frame = (text) => zstdCompressSync(Buffer.from(text));
const header = row({ type: "session", id: "s1", cwd: "/w" });

async function read(name, bytes) {
	const root = join(home, name);
	mkdirSync(join(root, "a"), { recursive: true });
	writeFileSync(join(root, "a", "session.v4.jsonl.zstd"), bytes);
	const logs = await collectSessionLogs(root, 7);
	return logs[0]?.log?.msgs.map((m) => m.text) ?? null;
}

test("PATH 里没有 zstd 命令也读得出，逐批追加的多帧全部读到", async () => {
	const texts = Array.from({ length: 40 }, (_, i) => `第 ${i} 条中文消息`);
	assert.deepEqual(await read("multi", Buffer.concat([frame(header), ...texts.map((t) => frame(say(t)))])), texts);
});

test("一个多字节字符被切在两帧里也不会变成乱码", async () => {
	const body = Buffer.from(header + say("切开的汉字"));
	const cut = body.indexOf(Buffer.from("汉")) + 1;
	assert.deepEqual(await read("split", Buffer.concat([zstdCompressSync(body.subarray(0, cut)), zstdCompressSync(body.subarray(cut))])), ["切开的汉字"]);
});

test("正在写、最后一帧没写完：前面写好的照样读到，不整份丢掉", async () => {
	const last = frame(say("没写完的一条" + "x".repeat(50)));
	assert.deepEqual(await read("torn", Buffer.concat([frame(header), frame(say("写好的一条")), last.subarray(0, last.length - 6)])), ["写好的一条"]);
});

test("不是 zstd 的坏文件：按读不出处理，不抛错", async () => {
	assert.equal(await read("bad", Buffer.from("不是 zstd")), null);
});
