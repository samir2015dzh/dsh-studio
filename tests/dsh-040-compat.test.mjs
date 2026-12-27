/**
 * DSH 0.4.x 适配回归测试。
 *
 * 覆盖：
 *   1. 兼容声明按宿主口径（includePrerelease）覆盖整个 0.4.x（含后续补丁号的 rc），不放进 0.5.0 的任何版本；
 *      开发依赖彼此同版本、且落在声明范围里——不写死具体 rc，宿主升补丁号时不用改这里；
 *   2. 定时器兼容层跑在真 cordis 上：`std:timer`（0.4）/ `timer`（0.3）/ 没有 timer 服务三种宿主，
 *      都能起、能单独停、插件卸载后不再触发；
 *   3. 两个插件的 inject 都不含 timer 服务名（写了哪一个，另一代宿主上插件就永远 PENDING）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Context, Service } from "@deepseek-ai/cordis";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const mod = (rel) => pathToFileURL(join(root, rel)).href;

const { satisfies } = await import(mod("scripts/lib/semver-lite.mjs"));
const { interval } = await import(mod("lib/timer-compat.js"));

const HOST_04 = ["0.4.0-rc.1", "0.4.0-rc.9", "0.4.0", "0.4.1-alpha.1", "0.4.1-rc.1", "0.4.1", "0.4.12-rc.3", "0.4.12"];
const HOST_05 = ["0.5.0-alpha.1", "0.5.0-rc.1", "0.5.0"];

test("[1] 兼容声明覆盖整个 0.4.x、不放进 0.5.0，开发依赖彼此一致", () => {
	const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	const host = (version, range) => satisfies(version, range, { includePrerelease: true });
	const peers = Object.entries(pkg.peerDependencies).filter(([n]) => n.startsWith("@deepseek-ai/dsh-"));
	for (const [name, range] of [...peers, ["dsh.engines.dsh", pkg.dsh.engines.dsh]]) {
		for (const v of HOST_04) assert.equal(host(v, range), true, `${name} 应覆盖 ${v}`);
		for (const v of HOST_05) assert.equal(host(v, range), false, `${name} 不应放行 ${v}`);
	}
	const versions = new Set(peers.map(([name]) => pkg.devDependencies[name]));
	assert.equal(versions.size, 1, `dsh-* 开发依赖应同一版本：${[...versions].join("、")}`);
	for (const [name, range] of Object.entries(pkg.peerDependencies)) {
		if (name.startsWith("@deepseek-ai/")) assert.equal(host(pkg.devDependencies[name], range), true, `${name} 开发依赖应落在 peer 范围里`);
	}
});

/** 与 cordis-plugin-timer 同形的最小 timer 服务；0.3 叫 `timer`，0.4 叫 `std:timer`。 */
const timerService = (key, calls) =>
	class extends Service {
		constructor(ctx) {
			super(ctx, key);
		}
		interval(callback, delay) {
			calls.push(delay);
			return this.ctx.effect(() => {
				const timer = setInterval(callback, delay);
				return () => clearInterval(timer);
			}, "ctx.interval()");
		}
	};

for (const key of ["std:timer", "timer", null]) {
	test(`[2] 真 cordis + ${key ?? "没有 timer 服务"}：能起、能单独停、卸载后不再触发`, async () => {
		const app = new Context();
		const calls = [];
		if (key !== null) await app.plugin(timerService(key, calls));
		let stopped = 0;
		let running = 0;
		let stop;
		const fiber = await app.plugin({
			name: "timer-compat-probe",
			apply(ctx) {
				stop = interval(ctx, () => stopped++, 5);
				interval(ctx, () => running++, 5);
			}
		});
		assert.equal(calls.length, key === null ? 0 : 2, "有 timer 服务就用服务，没有才退回原生定时器");
		await sleep(60);
		assert.ok(stopped > 0 && running > 0, "两个定时器都在跑");

		await stop();
		const [stoppedAt, runningAt] = [stopped, running];
		await sleep(60);
		assert.equal(stopped, stoppedAt, "停掉的不再触发");
		assert.ok(running > runningAt, "另一个不受影响");

		await fiber.dispose();
		const afterUnload = running;
		await sleep(40);
		assert.equal(running, afterUnload, "插件卸载后不再触发");
	});
}

test("[3] 两个插件的 inject 都不含 timer 服务名", async () => {
	const full = await import(mod("lib/index.js"));
	const surface = await import(mod("lib/mcp-surface.js"));
	for (const { name, inject } of [full, surface]) {
		assert.ok(Array.isArray(inject), `${name} 声明了 inject`);
		assert.deepEqual(inject.filter((s) => /timer/.test(s)), [], `${name} 不 inject timer`);
	}
});
