/**
 * 工具与路由共用的小工具：文本内容块、错误文案、JSON 请求体读写、路由错误包装。
 * （从 index.js 拆出，逻辑未改。）
 */
import { UserError } from "./errors.js";
import { isLocalRequest } from "./guard.js";

/** Cap on JSON request bodies (skill bodies can be long). */
const MAX_JSON_BODY_BYTES = 1024 * 1024;
/** One text content block (the only render shape these tools emit). */
function text(value) {
	return [{
		type: "text",
		text: value
	}];
}
/** Normalize a thrown value to a printable string. */
function ErrorMsg(error) {
	return error instanceof Error ? error.message : String(error);
}
/** One JSON response. */
function writeJson(res, status, body) {
	const payload = JSON.stringify(body);
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"referrer-policy": "no-referrer"
	});
	res.end(payload);
}
/**
 * 请求体超过上限：以前和「解析不了」一样返回 undefined，调用方一律报「invalid JSON body (name required)」，
 * 一份 1 MB 以上的技能正文保存失败，看到的却是「缺 name」。现在单独报 413 与真实原因（handle 把 UserError 映射成对应状态码）。
 */
function bodyTooLarge(limit = MAX_JSON_BODY_BYTES) {
	return new UserError(`请求体超过 ${Math.round(limit / 1024 / 1024)} MB 上限，没有处理（技能正文过大？把大段素材拆到技能目录里的单独文件）`, 413, { code: "BODY_TOO_LARGE" });
}
/** Read a JSON request body (undefined when unparseable or empty; throws 413 when too large). `empty` = 空请求体当成什么。 */
async function readJsonBody(req, empty = void 0) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		const buffer = chunk;
		size += buffer.length;
		if (size > MAX_JSON_BODY_BYTES) throw bodyTooLarge();
		chunks.push(buffer);
	}
	try {
		const raw = Buffer.concat(chunks).toString("utf8");
		if (raw.trim() === "") return empty;
		const parsed = JSON.parse(raw);
		return typeof parsed === "object" && parsed !== null ? parsed : void 0;
	} catch {
		return;
	}
}
/** Read a query value from a request URL. */
function queryValue(req, key) {
	try {
		const url = new URL(req.url ?? "", "http://127.0.0.1");
		return url.searchParams.get(key) ?? void 0;
	} catch {
		return void 0;
	}
}
/** Wrap an async route handler with uniform error → JSON mapping. */
function handle(ctx, fn) {
	return async (req, res) => {
		try {
			await fn(req, res);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (error instanceof UserError) {
				const body = { error: message };
				if (typeof error.code === "string") body.code = error.code;
				if (error.payload && typeof error.payload === "object") Object.assign(body, error.payload);
				writeJson(res, error.statusCode || 400, body);
				return;
			}
			const status = typeof error?.statusCode === "number" ? error.statusCode : 500;
			if (status >= 500) ctx.logger?.error?.(`[dsh-studio] route error: ${message}`);
			writeJson(res, status, { error: message });
		}
	};
}

/** 条件不成立就以 4xx 结束请求（route 里用，正文是 {error: message}）。 */
function need(condition, message, status = 400) {
	if (!condition) throw new UserError(message, status);
}

/**
 * 一条面板路由：先验本机来源，再按方法分发，返回值就是 200 的 JSON 正文，要报 4xx 就抛 UserError（或用 need）。
 * GET / DELETE 的处理函数收到 (req)，POST 收到 (body, req)；请求体解析不了时 body 是 undefined。
 */
function route(ctx, path, methods, { empty, headers } = {}) {
	return {
		kind: "exact",
		path,
		handler: handle(ctx, async (req, res) => {
			for (const [name, value] of Object.entries(headers ?? {})) res.setHeader?.(name, value);
			need(isLocalRequest(req), "forbidden: loopback-only", 403);
			const method = req.method ?? "GET";
			need(Object.hasOwn(methods, method), "method not allowed: " + method, 405);
			writeJson(res, 200, (await (method === "POST" ? methods.POST(await readJsonBody(req, empty), req) : methods[method](req))) ?? null);
		})
	};
}

/** 自进化各面板（优化 / 蒸馏 / 治理）共用的 POST decide：改配置、批量（最多 50 条）、单条。 */
function decideRoute(ctx, path, service, one, afterBatch) {
	return route(ctx, path, {
		POST: async (body) => {
			need(body !== undefined, "请求体不是合法 JSON");
			if (body.decision === "config") return service.patchConfig(body.patch ?? {});
			if (!Array.isArray(body.items) || body.items.length === 0) return one(body);
			const items = body.items.slice(0, 50);
			const results = [];
			for (const item of items) results.push(await one(item ?? {}, true));
			await afterBatch?.(items, results);
			return { ok: true, kind: "batch", count: results.length, results };
		}
	});
}

/** 状态正文带上后台进化队列（没有队列就原样）。 */
function withQueue(status, evolutionQueue) {
	const queue = evolutionQueue?.status?.() ?? null;
	return queue ? { ...status, evolutionQueue: queue } : status;
}

export { decideRoute, need, route, withQueue, ErrorMsg, MAX_JSON_BODY_BYTES, bodyTooLarge, handle, queryValue, readJsonBody, text, writeJson };
