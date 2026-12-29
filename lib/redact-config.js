/**
 * 整份配置的字段级脱敏与补回：快照 / studio 备份包出机前把凭据换成占位符，恢复时按同一个位置从本机现值补回来。
 * 前半是 JSON（mcp.json / extractor.json），后半是 YAML（cordis.patch.yml：DSH 原生 MCP 的 headers / env / url 都写在里面）。
 * 「什么算凭据」只有 redact.js 那一份口径。
 */
import { REDACTED, isSensitiveField, looksLikeSecretValue, rewriteArgSecrets, rewriteUrlSecrets, scrubSecrets } from "./redact.js";

/**
 * 一个字符串（URL 规则）或一组命令行参数（`args`，参数规则）里内嵌的凭据换成占位符。
 * 识别与展示侧的 maskUrlSecrets / maskArgs 是 redact.js 里同一份实现；返回的路径形如
 * `servers[0].url{query:exaApiKey}`、`servers[1].args{flag:--api-key}`，花括号里是恢复时按它补回的键。
 */
function redactEmbedded(value, path) {
	const hits = [];
	const replace = (key, original) => {
		if (original === "" || original === REDACTED) return original;
		hits.push(`${path}{${key}}`);
		return REDACTED;
	};
	const out = Array.isArray(value) ? rewriteArgSecrets(value, replace) : rewriteUrlSecrets(value, replace);
	return { value: out, hits };
}

const isStringArray = (value) => Array.isArray(value) && value.every((v) => typeof v === "string");

/**
 * 把一份配置 JSON 里的凭据就地换成占位符，返回被脱敏的字段路径。
 * - 整个字段是凭据：按键名判定，外加值本身一眼就是凭据的形态（厂商 token 前缀、`Bearer …`、带口令的 URL）——整值换掉；
 * - 字段里内嵌了凭据：`args` 里的 `--api-key xxx` / `--token=xxx` / 裸 token，任意字符串里 URL 的
 *   userinfo 与像凭据的查询参数——只换掉那一段，其余原样保留，恢复时按键补回。
 * 原本为空的值不算命中。
 */
export function redactCredentials(node, path = "") {
	const hits = [];
	if (Array.isArray(node)) {
		node.forEach((v, i) => {
			const here = `${path}[${i}]`;
			if (typeof v !== "string") {
				hits.push(...redactCredentials(v, here));
				return;
			}
			const r = redactEmbedded(v, here);
			if (r.hits.length > 0) {
				node[i] = r.value;
				hits.push(...r.hits);
			}
		});
		return hits;
	}
	if (node === null || typeof node !== "object") return hits;
	for (const [key, value] of Object.entries(node)) {
		const here = path === "" ? key : `${path}.${key}`;
		if (isSensitiveField(key, value)) {
			node[key] = REDACTED;
			hits.push(here);
		} else if (typeof value === "string" || (key === "args" && isStringArray(value))) {
			const r = redactEmbedded(value, here);
			if (r.hits.length > 0) {
				node[key] = r.value;
				hits.push(...r.hits);
			}
		} else hits.push(...redactCredentials(value, here));
	}
	return hits;
}

/** 这份（已脱敏的）JSON 里有没有内嵌占位符——即占位符只是某个字符串的一段，或在 `args` 里。 */
export function hasEmbeddedPlaceholder(node, key = "") {
	if (typeof node === "string") return node !== REDACTED && node.includes(REDACTED);
	if (Array.isArray(node)) return (key === "args" && node.includes(REDACTED)) || node.some((v) => hasEmbeddedPlaceholder(v));
	if (node === null || typeof node !== "object") return false;
	return Object.entries(node).some(([k, v]) => hasEmbeddedPlaceholder(v, k));
}

/**
 * 内嵌占位符按键补回：对目标机现值跑同一套识别取出各键的原值，模板里是占位符的那一段换成同键现值。
 * 现值里没有这个键的，占位符原样留着并记进 missing（不静默留空，也不拿别的键的值顶）。
 */
function fillEmbedded(template, current, missing, path, isArgs) {
	const known = new Map();
	const learn = (key, value) => {
		if (value !== "" && value !== REDACTED) known.set(key, value);
		return value;
	};
	if (isArgs) {
		if (isStringArray(current)) rewriteArgSecrets(current, learn);
	} else if (typeof current === "string") rewriteUrlSecrets(current, learn);
	let reported = 0;
	const fill = (key, value) => {
		if (value !== REDACTED) return value;
		if (known.has(key)) return known.get(key);
		missing?.push(`${path}{${key}}`);
		reported += 1;
		return value;
	};
	const out = isArgs
		? rewriteArgSecrets(template, fill, (v) => v === REDACTED || looksLikeSecretValue(v))
		: rewriteUrlSecrets(template, fill);
	// 识别规则认不出位置的占位符（手改过的包）补不回，也得报出来
	if (reported === 0 && (isArgs ? out.some((v) => v.includes(REDACTED)) : out.includes(REDACTED))) missing?.push(path);
	return out;
}

/**
 * 把包内 JSON 的占位符换回目标机现值。
 * - 整字段占位符：目标机有现值就用现值，没有就不留这个键；
 * - 内嵌占位符：按键补回同键现值，没有的占位符原样留着（配置一眼看得出缺什么，运行时也会拒绝带占位符连接）。
 * 两种补不回的都记进 `missing`（字段路径，内嵌的带 `{键}`），由调用方写进恢复报告。
 * 数组里带 `name` 的对象只按名字对齐（mcp.json 的 servers 顺序可能不同；名字对不上就是没有现值，
 * 不退回按下标配对——那会让一个 server 拿到排在同一位置的别的 server 的凭据），其余按索引。
 * @param {string[] | null} [missing]
 */
export function mergeRedacted(incoming, current, missing = null, path = "", fieldKey = "") {
	if (incoming === REDACTED) {
		if (typeof current === "string" && current !== "" && current !== REDACTED) return current;
		missing?.push(path);
		return undefined;
	}
	if (typeof incoming === "string") return incoming.includes(REDACTED) ? fillEmbedded(incoming, current, missing, path, false) : incoming;
	if (Array.isArray(incoming)) {
		if (fieldKey === "args" && isStringArray(incoming) && incoming.some((v) => v.includes(REDACTED))) {
			return fillEmbedded(incoming, current, missing, path, true);
		}
		const base = Array.isArray(current) ? current : [];
		const byName = new Map(
			base.filter((x) => x !== null && typeof x === "object" && typeof x.name === "string").map((x) => [x.name, x])
		);
		const out = [];
		incoming.forEach((value, i) => {
			const named = value !== null && typeof value === "object" && typeof value.name === "string";
			const peer = named ? byName.get(value.name) : base[i];
			const merged = mergeRedacted(value, peer, missing, `${path}[${i}]`);
			if (merged !== undefined) out.push(merged);
		});
		return out;
	}
	if (incoming !== null && typeof incoming === "object") {
		const base = current !== null && typeof current === "object" && !Array.isArray(current) ? current : {};
		const out = {};
		for (const [key, value] of Object.entries(incoming)) {
			const merged = mergeRedacted(value, base[key], missing, path === "" ? key : `${path}.${key}`, key);
			if (merged !== undefined) out[key] = merged;
		}
		return out;
	}
	return incoming;
}

// ── YAML ─────────────────────────────────────────────────────────────────
// 不求值、不重排：cordis.patch.yml 里有注释、`!!js` 表达式和用户自己的排版，走通用解析器再写回会全部丢掉。
// 这里只扫出每个标量在原文里的起止位置和它的路径，换掉的只有凭据那几段，其余逐字节不动。

/** 整个值就是一次环境变量引用：不是凭据本身，换掉反而恢复不了。 */
const ENV_REF = /^\$\{\{?\s*[\w.]+\s*\}?\}$/;
const NOT_STRING = /^(?:true|false|yes|no|on|off|null|~|[-+]?[\d._]+(?:e[-+]?\d+)?)$/i;
const KEY_RE = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'#[\]{},&*!|>%@`-][^#]*?|-[^\s#][^#]*?)\s*:(?=\s|$)/;

function unquote(raw) {
	if (raw.startsWith('"')) {
		try {
			return JSON.parse(raw);
		} catch {
			return raw.slice(1, -1);
		}
	}
	return raw.startsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : raw;
}

/** 按模板原来的引号风格写回一个值。 */
function requote(value, template) {
	if (template.startsWith("'")) return "'" + value.replace(/'/g, "''") + "'";
	return template.startsWith('"') || !/^[\w./\\:@%+=?&~-]+$/.test(value) || value.endsWith(":") ? JSON.stringify(value) : value;
}

/**
 * 扫出全部标量：{start, end, raw, value, key, path, kind}。kind：plain / quoted / block / expr / comment。
 * 列表项优先用它的 id（没有就用 name）当路径段：两台机器上条目顺序不同，按下标对会把一台 server 的凭据补给另一台。
 */
function scanYaml(text) {
	const out = [];
	const lines = [];
	for (let i = 0; i < text.length; ) {
		const nl = text.indexOf("\n", i);
		const end = nl === -1 ? text.length : nl;
		const body = text.slice(i, end).replace(/\r$/, "");
		lines.push({ start: i, body, indent: body.length - body.trimStart().length });
		i = end + 1;
	}
	const root = { col: -1, seg: "", key: "", items: 0, ids: new Map() };
	let stack = [root];
	const pathOf = () => stack.slice(1).map((s) => s.seg).join(".").replace(/\.\[/g, "[");
	const push = (start, end, key, path, kind) => out.push({ start, end, raw: text.slice(start, end), key, path, kind, value: kind === "quoted" ? unquote(text.slice(start, end)) : text.slice(start, end) });
	const lineAt = (offset) => {
		let lo = 0;
		let hi = lines.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (lines[mid].start <= offset) lo = mid;
			else hi = mid - 1;
		}
		return lo;
	};
	const quotedEnd = (i) => {
		const q = text[i];
		for (let j = i + 1; j < text.length; j += 1) {
			if (q === '"' && text[j] === "\\") j += 1;
			else if (text[j] === q) {
				if (q === "'" && text[j + 1] === "'") j += 1;
				else return j + 1;
			}
		}
		return text.length;
	};
	/** 流式写法 `[…]` / `{…}`，可跨行；返回结束位置。 */
	const flow = (i, key, path) => {
		const map = text[i] === "{";
		let n = 0;
		let name = null;
		for (i += 1; i < text.length; ) {
			const ch = text[i];
			if (/[\s,]/.test(ch)) {
				if (ch === ",") name = null;
				i += 1;
			} else if (ch === "#") {
				const nl = text.indexOf("\n", i);
				i = nl === -1 ? text.length : nl;
			} else if (ch === "]" || ch === "}") return i + 1;
			else {
				const here = map ? (name === null ? null : path + "." + name) : `${path}[${n}]`;
				if (ch === "[" || ch === "{") {
					i = flow(i, name ?? key, here ?? path);
					n += 1;
					name = null;
					continue;
				}
				const start = i;
				const quoted = ch === '"' || ch === "'";
				if (quoted) i = quotedEnd(i);
				else
					while (i < text.length && !/[,\]}\n]/.test(text[i]) && !(text[i] === ":" && /[\s,]/.test(text[i + 1] ?? " ")) && !(text[i] === "#" && /\s/.test(text[i - 1]))) {
						// `${VAR}` / `${{VAR}}` 里的右括号不是映射的结尾
						const ref = text[i] === "$" ? /^\$\{\{?[^{}\n]*\}?\}/.exec(text.slice(i, i + 200)) : null;
						i += ref === null ? 1 : ref[0].length;
					}
				let end = i;
				while (end > start && /\s/.test(text[end - 1])) end -= 1;
				if (map && name === null) {
					name = unquote(text.slice(start, end));
					while (/[\s:]/.test(text[i] ?? "")) i += 1;
					continue;
				}
				if (end > start) push(start, end, name ?? key, here ?? path, quoted ? "quoted" : "plain");
				else i += 1;
				n += 1;
				name = null;
			}
		}
		return i;
	};
	/** 从 offset 起读一个值；parentIndent 以内的缩进算出了这个值。返回下一行的行号。 */
	const value = (ln, offset, key, path, parentIndent) => {
		const line = lines[ln];
		const lineEnd = line.start + line.body.length;
		const nextLine = (from) => {
			let j = from;
			while (j < lines.length && (lines[j].body.trim() === "" || lines[j].indent > parentIndent)) j += 1;
			while (j > from && lines[j - 1].body.trim() === "") j -= 1;
			return j;
		};
		const ch = text[offset];
		if (ch === '"' || ch === "'") {
			const end = quotedEnd(offset);
			push(offset, end, key, path, "quoted");
			return lineAt(Math.max(offset, end - 1)) + 1;
		}
		if (ch === "[" || ch === "{") return lineAt(flow(offset, key, path) - 1) + 1;
		const isBlock = /^[|>][+-]?\d*[+-]?\s*(?:#.*)?$/.test(text.slice(offset, lineEnd));
		const isExpr = ch === "!";
		const until = nextLine(ln + 1);
		const last = lines[until - 1];
		let end = last.start + last.body.length;
		if (!isBlock && !isExpr && until === ln + 1) {
			const cut = / +#/.exec(text.slice(offset, lineEnd));
			if (cut !== null) end = offset + cut.index;
		}
		while (end > offset && /\s/.test(text[end - 1])) end -= 1;
		push(offset, end, key, path, isBlock ? "block" : isExpr ? "expr" : "plain");
		return until;
	};
	let comments = 0;
	for (let ln = 0; ln < lines.length; ) {
		const { start, body, indent } = lines[ln];
		const trimmed = body.trim();
		if (trimmed === "" || /^(?:---|\.\.\.)(?:\s|$)/.test(body)) {
			ln += 1;
			continue;
		}
		if (trimmed.startsWith("#")) {
			push(start + indent + 1, start + body.length, "", `#${(comments += 1)}`, "comment");
			ln += 1;
			continue;
		}
		let col = indent;
		let parentIndent = indent;
		for (let dash; (dash = /^-(?:\s+|$)/.exec(body.slice(col))) !== null; col += dash[0].length) {
			while (stack.length > 1 && (stack.at(-1).col > col || (stack.at(-1).col === col && stack.at(-1).item))) stack.pop();
			const parent = stack.at(-1);
			const inner = col + dash[0].length;
			let id = "";
			for (let j = ln; j < lines.length && (j === ln || lines[j].body.trim() === "" || lines[j].indent > col); j += 1) {
				const m = (j === ln || lines[j].indent === inner) && /^(id|name)\s*:\s+(\S.*)$/.exec(lines[j].body.slice(inner));
				if (!m) continue;
				id = unquote(m[2].replace(/\s+#.*$/, "").trim());
				if (m[1] === "id") break;
			}
			const seen = (parent.ids.get(id) ?? 0) + 1;
			parent.ids.set(id, seen);
			stack.push({ col, item: true, seg: id === "" ? `[${parent.items}]` : `[${id}${seen > 1 ? "#" + seen : ""}]`, key: parent.key, items: 0, ids: new Map() });
			parent.items += 1;
			parentIndent = col;
		}
		const rest = body.slice(col);
		if (rest === "") {
			ln += 1;
			continue;
		}
		const m = KEY_RE.exec(rest);
		if (m === null) {
			while (stack.length > 1 && !stack.at(-1).item && stack.at(-1).col >= col) stack.pop();
			ln = value(ln, start + col, stack.at(-1).key, pathOf(), Math.min(parentIndent, stack.at(-1).col));
			continue;
		}
		while (stack.length > 1 && stack.at(-1).col >= col) stack.pop();
		const key = unquote(m[1]);
		stack.push({ col, item: false, seg: key, key, items: 0, ids: new Map() });
		let at = col + m[0].length;
		const lead = /^\s*(?:&\S+\s*)?/.exec(body.slice(at));
		at += lead[0].length;
		if (at >= body.length || body[at] === "#") ln += 1;
		else ln = value(ln, start + at, key, pathOf(), col);
	}
	return out;
}

/** 同一个 `args` 列表里的标量归成一组，按命令行参数的规则整体判。 */
function argGroups(tokens) {
	const groups = new Map();
	for (const t of tokens) {
		if (t.key !== "args" || !/\[\d+\]$/.test(t.path) || t.kind === "expr" || t.kind === "block") continue;
		const list = t.path.replace(/\[\d+\]$/, "");
		if (!groups.has(list)) groups.set(list, []);
		groups.get(list).push(t);
	}
	return groups;
}

function splice(text, edits) {
	let out = text;
	for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
	return out;
}

const commentHasSecret = (body) => {
	if (scrubSecrets(body) !== body) return true;
	const kv = /^\s*(?:-\s+)?["']?([\w.-]+)["']?\s*[:=]\s+(\S+)\s*$/.exec(body);
	return kv !== null && !NOT_STRING.test(kv[2]) && !ENV_REF.test(unquote(kv[2])) && isSensitiveField(kv[1], unquote(kv[2]));
};

/**
 * YAML 文本里的凭据换成占位符。
 * @returns {{text: string, hits: string[], clean: boolean}} clean=false：换完之后仍看得到凭据形态的片段（写法认不出），调用方应整份排除
 */
export function redactYaml(source) {
	const text = String(source ?? "");
	const tokens = scanYaml(text);
	const edits = [];
	const hits = [];
	const whole = (t) => {
		edits.push({ start: t.start, end: t.end, text: t.kind === "comment" ? " " + REDACTED : REDACTED });
		hits.push(t.path);
	};
	const groups = argGroups(tokens);
	const grouped = new Set([...groups.values()].flat());
	for (const [path, list] of groups) {
		const r = redactEmbedded(list.map((t) => t.value), path);
		if (r.hits.length === 0) continue;
		hits.push(...r.hits);
		list.forEach((t, i) => r.value[i] !== t.value && edits.push({ start: t.start, end: t.end, text: requote(r.value[i], t.raw) }));
	}
	for (const t of tokens) {
		if (grouped.has(t) || t.value === "" || t.value.includes(REDACTED)) continue;
		if (t.kind === "comment") {
			if (commentHasSecret(t.value)) whole(t);
			continue;
		}
		if (t.kind === "plain" && NOT_STRING.test(t.value)) continue;
		if (ENV_REF.test(t.value)) continue;
		if (t.kind === "expr") {
			if (scrubSecrets(t.value) !== t.value) whole(t);
			continue;
		}
		if (isSensitiveField(t.key, t.value)) {
			whole(t);
			continue;
		}
		const r = t.kind === "block" ? { hits: [] } : redactEmbedded(t.value, t.path);
		if (r.hits.length > 0) {
			edits.push({ start: t.start, end: t.end, text: requote(r.value, t.raw) });
			hits.push(...r.hits);
		} else if (scrubSecrets(t.value) !== t.value || (t.kind === "block" && hasSecretLine(t.value))) whole(t);
	}
	const out = splice(text, edits);
	const rest = out.replaceAll(REDACTED, "x");
	return { text: out, hits, clean: scrubSecrets(rest) === rest };
}

const hasSecretLine = (value) => value.split("\n").some((line) => rewriteUrlSecrets(line, () => "") !== line);

/** 占位符按路径从本机现有的同一份 YAML 补回；补不回的原样留着并记进 missing。 */
export function fillYaml(source, current, missing = null) {
	const text = String(source ?? "");
	if (!text.includes(REDACTED)) return text;
	const local = scanYaml(String(current ?? ""));
	const byPath = new Map(local.filter((t) => t.kind !== "comment").map((t) => [t.path, t]));
	const localArgs = argGroups(local);
	const localComments = local.filter((t) => t.kind === "comment" && commentHasSecret(t.value));
	const tokens = scanYaml(text);
	const edits = [];
	const groups = argGroups(tokens);
	const grouped = new Set([...groups.values()].flat());
	for (const [path, list] of groups) {
		if (!list.some((t) => t.value.includes(REDACTED))) continue;
		const filled = fillEmbedded(list.map((t) => t.value), (localArgs.get(path) ?? []).map((t) => t.value), missing, path, true);
		list.forEach((t, i) => filled[i] !== t.value && edits.push({ start: t.start, end: t.end, text: requote(filled[i], t.raw) }));
	}
	for (const t of tokens) {
		if (grouped.has(t) || !t.value.includes(REDACTED)) continue;
		if (t.kind === "comment") {
			const peer = localComments.shift();
			if (peer !== undefined) edits.push({ start: t.start, end: t.end, text: peer.raw });
			continue;
		}
		const peer = byPath.get(t.path);
		if (t.value === REDACTED) {
			if (peer !== undefined && peer.value !== "" && !peer.value.includes(REDACTED)) edits.push({ start: t.start, end: t.end, text: peer.raw });
			else missing?.push(t.path);
			continue;
		}
		const filled = fillEmbedded(t.value, peer?.value, missing, t.path, false);
		if (filled !== t.value) edits.push({ start: t.start, end: t.end, text: requote(filled, t.raw) });
	}
	return splice(text, edits);
}
