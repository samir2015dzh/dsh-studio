/** 各模块共用的小工具：文件探测、宽松读 JSON、时间戳 id、有界并发。只依赖 Node 内置模块与原子写。 */
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { atomicWriteFile } from "./fs-atomic.js";

export const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** 深拷贝成纯 JSON（工具输出用：去掉 undefined / 函数）。 */
export const clean = (v) => JSON.parse(JSON.stringify(v ?? null));
export const errText = (error) => (error instanceof Error ? error.message : String(error));
export const p2 = (n) => String(n).padStart(2, "0");
/** 折成一行并截断。 */
export const clip = (s, n = 160) => {
	const t = String(s ?? "").replace(/\s+/g, " ").trim();
	return t.length > n ? t.slice(0, n) + "…" : t;
};

/** 本地时间 `20261230-080910`；ms=true 时再带三位毫秒（同一秒里会连建几份的地方用）。 */
export function fileStamp(at = Date.now(), ms = false) {
	const d = new Date(at);
	return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}${ms ? String(d.getMilliseconds()).padStart(3, "0") : ""}`;
}
export const newId = (prefix, at) => `${prefix}-${fileStamp(at)}-${randomBytes(3).toString("hex")}`;

export const statOrNull = (path) => stat(path).catch(() => null);
export const pathExists = async (path) => (await statOrNull(path)) !== null;
export const isDir = async (path) => (await statOrNull(path))?.isDirectory() === true;

/** 宽松读：没有 / 读不出 / 坏了都回 fallback。会据此写回的状态文件不要用它，用 json-file.js 的 readJsonState。 */
export async function readJson(file, fallback) {
	try {
		return JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
	} catch {
		return fallback;
	}
}
export const writeJson = (file, value) => atomicWriteFile(file, JSON.stringify(value, null, 2) + "\n", "utf8");

/** 读 JSONL，坏行跳过。 */
export async function readJsonl(file) {
	const out = [];
	for (const line of (await readFile(file, "utf8").catch(() => "")).split(/\r?\n/)) {
		if (line.trim() === "") continue;
		try {
			out.push(JSON.parse(line));
		} catch {
			/* 坏行跳过 */
		}
	}
	return out;
}

/** 流式 sha256：大文件不整份进内存；结果与 sha256(readFile(file)) 逐位相同。 */
export function sha256File(file) {
	return new Promise((done, fail) => {
		const hash = createHash("sha256");
		createReadStream(file, { highWaterMark: 1024 * 1024 }).on("error", fail).on("data", (chunk) => hash.update(chunk)).on("end", () => done(hash.digest("hex")));
	});
}

/** 有界并发的 map，结果顺序与输入一致。 */
export async function mapLimit(items, limit, fn) {
	const out = new Array(items.length);
	let cursor = 0;
	const worker = async () => {
		while (cursor < items.length) {
			const i = cursor;
			cursor += 1;
			out[i] = await fn(items[i], i);
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
	return out;
}

/** 等 promise，但调用方取消时立刻以取消原因返回；promise 自己照常跑完（共用的连接不能因为一个人不等了就断掉）。 */
export function untilAborted(promise, signal) {
	if (!signal) return promise;
	let stop;
	const aborted = new Promise((_, reject) => {
		stop = () => reject(signal.reason);
		if (signal.aborted) stop();
		else signal.addEventListener("abort", stop, { once: true });
	});
	return Promise.race([promise, aborted]).finally(() => signal.removeEventListener("abort", stop));
}
