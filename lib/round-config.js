/**
 * 闲时轮次（优化 / 治理 / 蒸馏 / 目录巡检 / studio 备份）共用的配置读法。
 *
 * 三层合并，后者逐字段覆盖前者，类型不对的值忽略：默认值 → 插件配置行 → 数据目录里的 config.json（可选）。
 * 数据目录默认 `~/.dsh-studio/<dir>/`，刻意放在 `.dsh` 之外（那个目录整个被清空过），各有一个环境变量可改。
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { clean, errText, isObj } from "./util.js";

/** 闲时窗口的时刻 `H:MM` / `HH:MM`。 */
export const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
export const wholeAtLeast = (min, value) => Math.max(min, Math.floor(value));
export const between = (min, max, value) => Math.min(max, Math.max(min, value));

/** 逐字段深合并：只接受与默认值同类型的值（数字须有限、≥0），其它忽略。 */
export function mergeInto(base, patch) {
	if (!isObj(patch)) return base;
	const out = { ...base };
	for (const [key, def] of Object.entries(base)) {
		if (!Object.hasOwn(patch, key)) continue;
		const value = patch[key];
		if (isObj(def)) out[key] = mergeInto(def, value);
		else if (Array.isArray(def)) {
			if (Array.isArray(value)) out[key] = value.filter((x) => typeof x === "string" && x.trim() !== "").map((x) => x.trim());
		} else if (typeof def === "number") {
			const n = Number(value);
			if (Number.isFinite(n) && n >= 0) out[key] = n;
		} else if (typeof def === "boolean") {
			if (typeof value === "boolean") out[key] = value;
		} else if (typeof def === "string") {
			if (typeof value === "string") out[key] = value.trim();
		}
	}
	return out;
}

/** 不存在 → 两项都是 null；坏文件 → 忽略这一层并给出原因（状态页会显示）。 */
async function readConfigFile(file) {
	let text;
	try {
		text = await readFile(file, "utf8");
	} catch {
		return { value: null, error: null };
	}
	try {
		const parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
		return isObj(parsed) ? { value: parsed, error: null } : { value: null, error: "config.json 不是 JSON 对象，已忽略" };
	} catch (error) {
		return { value: null, error: "config.json 解析失败，已忽略：" + errText(error) };
	}
}

/**
 * @param {{dir: string, env: string, defaults?: object, normalize?: (config: object) => void}} spec
 *   normalize 就地收紧合并后的值（取整、上下限）
 */
export function roundConfig({ dir, env, defaults, normalize }) {
	const root = () => {
		const override = (process.env[env] ?? "").trim();
		return override !== "" ? resolve(override) : resolve(homedir(), ".dsh-studio", dir);
	};
	const file = () => join(root(), "config.json");
	return {
		root,
		file,
		read: () => readConfigFile(file()),
		/** sources 说明每层是否生效（给 status 看）。 */
		resolve(pluginConfig, fileConfig) {
			const config = mergeInto(mergeInto(clean(defaults), pluginConfig), fileConfig);
			for (const edge of ["start", "end"]) if (!HHMM.test(config.idleWindow[edge])) config.idleWindow[edge] = defaults.idleWindow[edge];
			normalize?.(config);
			return { config, sources: { defaults: true, plugin: isObj(pluginConfig), file: isObj(fileConfig) } };
		}
	};
}

/** 现在是否落在闲时窗口里（本地时间；start > end 表示跨午夜）。 */
export function inIdleWindow(window, at = Date.now()) {
	const d = new Date(at);
	const minutes = d.getHours() * 60 + d.getMinutes();
	const parse = (s) => {
		const m = HHMM.exec(String(s));
		return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
	};
	const start = parse(window?.start);
	const end = parse(window?.end);
	if (start === end) return false;
	return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}
