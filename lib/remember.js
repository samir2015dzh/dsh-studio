/**
 * 「记住 X」请求：从原话猜落点，并把待确认的请求挂到下一轮。
 * （从 index.js 拆出，逻辑未改。）
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { dshHome } from "./dsh-home.js";
import { atomicWriteFile } from "./fs-atomic.js";
import { withFileLock } from "./state-lock.js";

/**
 * 从「记住 X」的原话猜落点（WO-EVO-6）。
 *
 * 用户的既定原则是「优化类不要确认」，所以默认不提问：能判定唯一类别就直接落位并
 * 一句话告知，只有同时像两三类、确实分不清时才发问。返回 null 表示模糊。
 *   agents 偏好 / 规矩（以后都这样）
 *   memory 事实 / 环境（这台机器、这个项目的事实）
 *   skill  可复用的方法 / 流程（带模板、步骤、清单这类可固化产出物）
 */
const PREFERENCE_HINT = /(以后都|以后不|下次都|下次也|每次|一律|总是|永远|先给结论|先说结论|不要|别用|风格|语气|口吻|格式|回答时)/;
const FACT_HINT = /(这台机器|本机|这个项目|这个仓库|仓库是|端口|路径|版本是|jdk|node|python|配置是|地址是|装在)/;
const METHOD_HINT = /(怎么做|怎么写|该如何写|如何做|流程|步骤|方法|写法|模板|清单|套路|检查表)/;
const CRAFT_HINT = /(模板|清单|检查表|步骤|套路|流程)/;

export function guessRememberTarget(text) {
	const raw = String(text ?? "");
	if (raw.trim() === "") return null;
	const pref = PREFERENCE_HINT.test(raw);
	const fact = FACT_HINT.test(raw);
	const method = METHOD_HINT.test(raw);
	const hits = (pref ? 1 : 0) + (fact ? 1 : 0) + (method ? 1 : 0);
	// 0 类（看不出来）或 2 类以上（同时像几种）都算模糊，交给模型问一句
	if (hits !== 1) return null;
	if (pref) return "agents";
	if (fact) return "memory";
	// 只说了「怎么做」但没有可固化的产出物（模板/步骤/清单）→ 仍是模糊
	return CRAFT_HINT.test(raw) ? "skill" : null;
}

/** 用户说「记住」时挂起的确认请求；注入一次 system-prompt 后清空。 */
const PENDING_REMEMBER_FILE = () => resolve(dshHome(), "dsh-studio", "pending-remember.json");
/** 已处理过的「记住」原话只留最近这么多条的指纹。 */
const HANDLED_KEEP = 50;
/** 同时排着等落位的「记住」请求上限。 */
const WAITING_KEEP = 10;

/**
 * 一句「记住」的指纹 = 会话 id + 原话。每轮判定都会回看最新会话的最后 20 条消息，同一句话在被 20 条新消息挤出窗口之前
 * 每一轮都会再命中一次——没有这份指纹，同一个请求会被反复挂起、反复注入「直接落位」，其间正常的逐轮提取也一直被短路。
 * 带上会话 id：换个会话再说同一句话算新的请求。
 */
function rememberKey(sessionId, text) {
	return createHash("sha256").update(String(sessionId ?? "") + "\n" + String(text ?? ""), "utf8").digest("hex").slice(0, 16);
}

async function readHandled() {
	try {
		const parsed = JSON.parse(await readFile(PENDING_REMEMBER_FILE(), "utf8"));
		return Array.isArray(parsed?.handled) ? parsed.handled.filter((k) => typeof k === "string") : [];
	} catch {
		return [];
	}
}

/** 还没取走的请求，先来的在前（首条平铺在顶层，其余在 more）。 */
const waitingOf = (parsed) => [parsed, ...(Array.isArray(parsed?.more) ? parsed.more : [])].filter((w) => typeof w?.text === "string" && w.text !== "").map(({ text, at, target }) => ({ text, at, target }));

async function readWaiting() {
	try {
		return waitingOf(JSON.parse(await readFile(PENDING_REMEMBER_FILE(), "utf8")));
	} catch {
		return [];
	}
}

const savePending = ([first, ...more], handled) =>
	atomicWriteFile(PENDING_REMEMBER_FILE(), JSON.stringify({ ...first, ...(more.length > 0 ? { more } : {}), ...(handled.length > 0 ? { handled: handled.slice(-HANDLED_KEEP) } : {}) }), "utf8");

/** 已处理过的「记住」指纹集合（读不到就当没有）。 */
async function loadHandledRemember() {
	return new Set(await readHandled());
}

/** 判定（写）与组装提示词（取）会撞在一起，几个会话也会同时写：读-改-写都在同一把锁里，否则后写的会盖掉先写的。 */
async function savePendingRemember(text, target = null, key = null) {
	try {
		await withFileLock(PENDING_REMEMBER_FILE(), async () => {
			const handled = await readHandled();
			if (typeof key === "string" && key !== "" && !handled.includes(key)) handled.push(key);
			// 上一条还没被取走时排在它后面：直接覆盖会让先说的那句「记住」悄悄丢掉
			const waiting = await readWaiting();
			if (!waiting.some((w) => w.text === text)) waiting.push({ text, at: Date.now(), target });
			await savePending(waiting.slice(-WAITING_KEEP), handled);
		});
		return true;
	} catch {
		return false;
	}
}

/** 取走最早的一条；没有就返回 null。每轮组装提示词都会来问，所以没有请求时只读一次文件、不碰锁。 */
async function takePendingRemember(logger) {
	const read = async () => {
		let raw;
		try {
			raw = await readFile(PENDING_REMEMBER_FILE(), "utf8");
		} catch {
			return null;
		}
		try {
			const parsed = JSON.parse(raw);
			return waitingOf(parsed).length > 0 ? parsed : null;
		} catch (error) {
			// 坏文件原样留着：清掉就把还没落位的请求吞了
			logger?.warn?.("[dsh-studio] pending-remember.json 解析失败，保留原文件：" + (error instanceof Error ? error.message : String(error)));
			return null;
		}
	};
	if ((await read()) === null) return null;
	return withFileLock(PENDING_REMEMBER_FILE(), async () => {
		const parsed = await read();
		if (parsed === null) return null;
		const [first, ...rest] = waitingOf(parsed);
		// 已处理的指纹留着：下一轮判定靠它跳过同一句话。清空失败不阻断，下次仍会再取到
		await savePending(rest, Array.isArray(parsed.handled) ? parsed.handled.filter((k) => typeof k === "string") : []).catch(() => {});
		return first;
	});
}

export { loadHandledRemember, rememberKey, savePendingRemember, takePendingRemember };
