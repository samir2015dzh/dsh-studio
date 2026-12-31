/**
 * 功能清单：工具（参数、输出字段）、面板路由（方法）、监听的宿主事件、提示词段、对外导出、各项配置的默认值。
 * 重构时拿它和 fixtures/feature-contract.json 对，少一项就失败。
 * 有意改动时重新生成：UPDATE_CONTRACT=1 node --test tests/feature-contract.test.mjs，并在 PR 里说明差异。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

const home = mkdtempSync(join(tmpdir(), "dsh-studio-contract-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, DSH_HOME: join(home, ".dsh") });
for (const key of Object.keys(process.env)) if (/^DSH_(?:STUDIO|SKILL|AGENTS|EXTRA)_/.test(key)) delete process.env[key];
test.after(() => rmSync(home, { recursive: true, force: true }));

const lib = (name) => import(new URL(`../lib/${name}.js`, import.meta.url).href);
/** 只留形状：键名、类型、必填、取值范围；说明文字可以改。 */
const shape = (s) => {
	if (s === null || typeof s !== "object") return s;
	if (Array.isArray(s)) return s.map(shape);
	const { description, title, ...rest } = s;
	return Object.fromEntries(Object.keys(rest).sort().map((k) => [k, k === "properties" ? Object.fromEntries(Object.keys(rest[k]).sort().map((p) => [p, shape(rest[k][p])])) : shape(rest[k])]));
};

async function collect() {
	const tools = {};
	const routes = [];
	const events = new Set();
	const sections = new Set();
	const ctx = {
		skills: { list: async () => [], get: async () => undefined },
		tools: { register: (t) => ((tools[t.name] = { parameters: shape(t.parameters ?? t.input), output: shape(t.output?.schema) }), () => {}) },
		webServer: { register: (r) => (routes.push(r), () => {}) },
		systemPrompt: { section: (s) => (sections.add(s.name), () => {}) },
		effect: (fn) => (fn(), () => {}),
		get: () => null,
		interval: () => () => {},
		on: (name) => (events.add(name), () => {}),
		logger: { info() {}, warn() {}, error() {} }
	};
	const index = await lib("index");
	index.apply(ctx, {});
	const methods = {};
	for (const r of routes) {
		methods[r.path] = [];
		for (const method of ["GET", "POST", "PUT", "DELETE"]) {
			// 请求来自外部地址时，方法检查之前就会 403；所以用坏掉的请求体探 POST：支持的方法报 4xx / 200，不支持的报 405
			const req = Object.assign(Readable.from(["{坏"]), { method, url: r.path, headers: { host: "127.0.0.1:1" }, socket: { remoteAddress: "127.0.0.1" } });
			let status = 0;
			await r.handler(req, { setHeader() {}, writeHead: (s) => (status = s), write() {}, end() {} });
			if (status !== 405) methods[r.path].push(method);
		}
	}
	const defaults = {
		extractor: Object.keys((await lib("extractor")).defaults()).sort(),
		...Object.fromEntries(
			await Promise.all(["optimizer", "governance", "distill", "studio-backup"].map(async (n) => [n, Object.values(await lib(`${n}-config`)).find((v) => v !== null && typeof v === "object" && !Array.isArray(v) && Object.hasOwn(v, "enabled"))]))
		)
	};
	return JSON.parse(JSON.stringify({ tools: Object.fromEntries(Object.entries(tools).sort()), routes: Object.fromEntries(Object.entries(methods).sort()), events: [...events].sort(), sections: [...sections].sort(), exports: { index: Object.keys(index).sort(), "mcp-surface": Object.keys(await lib("mcp-surface")).sort() }, defaults }));
}

test("功能清单与基线一致", async () => {
	const file = new URL("./fixtures/feature-contract.json", import.meta.url);
	const now = await collect();
	if (process.env.UPDATE_CONTRACT) writeFileSync(file, JSON.stringify(now, null, "\t") + "\n");
	assert.deepEqual(now, JSON.parse(readFileSync(file, "utf8")));
	assert.equal(Object.keys(now.tools).length, 48);
	assert.equal(Object.keys(now.routes).length, 62);
});
