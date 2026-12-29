/**
 * 闲时轮次的共用脚手架：优化、蒸馏、治理、目录巡检、studio 自动打包都是同一个节奏——
 * 「每分钟问一次，开关 / 窗口 / 空闲 / 间隔全满足才跑」，前三者还共用「轮次锁 + 改配置文件」。
 */
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { UserError } from "./errors.js";
import { atomicWriteFile } from "./fs-atomic.js";
import { isObjectJson, readJsonState } from "./json-file.js";
import { inIdleWindow } from "./optimizer-config.js";

/**
 * 「现在该不该自动跑」的判定。
 * 节流先用上次读到的 checkEveryMinutes 挡一遍（首次为 0，不挡），每分钟的定时器才不会每次都读配置；读到新配置后按新值再判一次。
 * @param {{effective: () => Promise<{config: object}>, lastRunAt: () => Promise<number>, isUserBusy?: () => boolean, isRunning: () => boolean, now: () => number}} deps
 */
export function createIdleGate({ effective, lastRunAt, isUserBusy, isRunning, now }) {
	let lastActivityAt = now();
	let lastCheckAt = 0;
	let lastCheckEveryMs = 0;
	return {
		noteActivity(at = now()) {
			lastActivityAt = at;
		},
		idleMs: () => now() - lastActivityAt,
		/** 改过配置：下一次询问立刻按新配置判。 */
		reset() {
			lastCheckAt = 0;
		},
		/** @returns {Promise<{blocked: string} | {blocked: null, config: object, at: number}>} */
		async check() {
			const t = now();
			if (t - lastCheckAt < lastCheckEveryMs) return { blocked: "throttled" };
			const { config } = await effective();
			lastCheckEveryMs = config.checkEveryMinutes * 60_000;
			if (t - lastCheckAt < lastCheckEveryMs) return { blocked: "throttled" };
			lastCheckAt = t;
			if (config.enabled !== true) return { blocked: "disabled" };
			if (!inIdleWindow(config.idleWindow, t)) return { blocked: "outside-window" };
			if (isUserBusy?.()) return { blocked: "user-turn-active" };
			if (t - lastActivityAt < config.idleMinutes * 60_000) return { blocked: "busy" };
			if (t - (Number(await lastRunAt()) || 0) < config.minIntervalHours * 3_600_000) return { blocked: "too-soon" };
			if (isRunning()) return { blocked: "running" };
			return { blocked: null, config, at: t };
		}
	};
}

/**
 * 跨进程的轮次锁：同一时刻只跑一轮，拿不到就报 409（不排队等）。
 * 锁文件是「先建、再写内容」：读不出内容时按文件修改时间判断新旧，不能当成过期的删掉。
 * @returns {Promise<() => Promise<void>>} 放锁函数
 */
export async function acquireRoundLock({ file, maxMs, what, now = Date.now }) {
	await mkdir(dirname(file), { recursive: true });
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const fh = await open(file, "wx");
			try {
				await fh.writeFile(JSON.stringify({ pid: process.pid, at: now() }));
			} finally {
				await fh.close();
			}
			return async () => rm(file, { force: true });
		} catch (error) {
			if (error?.code !== "EEXIST") throw error;
		}
		let held = null;
		let age = Infinity;
		try {
			held = JSON.parse(await readFile(file, "utf8"));
			age = now() - Number(held.at);
		} catch {
			const info = await stat(file).catch(() => null);
			if (info !== null) age = Date.now() - info.mtimeMs;
		}
		if (age < maxMs + 60_000) throw new UserError(`${what}正在进行（pid ${held?.pid ?? "未知"}），本次不启动`, 409);
		await rm(file, { force: true });
	}
	throw new UserError(`拿不到锁：${what}`, 409);
}

/** 改一份 JSON 配置。文件存在但解析不了时拒绝写：静默重写会把用户手改的其它设置整份抹掉。 */
export async function patchJsonConfig(file, change) {
	const read = await readJsonState(file, { validate: isObjectJson });
	if (read.status === "corrupt") throw new UserError(`配置文件有语法错误，先修好再改设置：${file}（${read.error}）`, 409);
	const next = { ...(read.value ?? {}) };
	change(next);
	await atomicWriteFile(file, JSON.stringify(next, null, 2) + "\n", "utf8");
	return next;
}

/** 面板三处配置共有的两项：自动开关与闲时窗口。 */
export function applyCommonPatch(next, patch) {
	if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
	if (patch.idleWindow && typeof patch.idleWindow === "object") next.idleWindow = { ...(next.idleWindow ?? {}), ...patch.idleWindow };
}
