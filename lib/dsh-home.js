/**
 * DSH 家目录的唯一口径：插件读写 `~/.dsh` 下任何东西，根都从这里取。
 *
 * 以前各文件各写一份 `resolve(homedir(), ".dsh", …)`，只有少数几处认 DSH_HOME——宿主搬到
 * 别处（或 check:host 用临时 DSH_HOME 隔离）时，插件的数据仍落进真实的 `~/.dsh`。
 *
 * 规则与宿主的 `@deepseek-ai/dsh-home-paths` 一致：
 *   - DSH_HOME 非空 → 用它（开头的 `~` 展开成家目录，相对路径按 cwd 转绝对）；
 *   - 未设、空串、只有空白 → `~/.dsh`。空串绝不能退化成当前目录。
 *
 * 必须在用到时再调用，不要在模块顶层存成常量给别处改环境变量后继续用。
 * 注意：`~/.dsh-studio`（版本史 / 优化 / 治理 / 蒸馏 / 备份包）是另一个目录，刻意在 `.dsh` 之外，不归这里管。
 */
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** @param {NodeJS.ProcessEnv} [env] */
export function dshHome(env = process.env) {
	const raw = typeof env.DSH_HOME === "string" ? env.DSH_HOME : "";
	if (raw.trim() === "") return join(homedir(), ".dsh");
	if (raw === "~") return resolve(homedir());
	return resolve(/^~[\\/]/.test(raw) ? join(homedir(), raw.slice(2)) : raw);
}

/**
 * 给模型 / 用户看的 `<DSH 家目录>/<name>`：在默认位置就写 `~/.dsh/<name>`（与老文案一致），
 * 搬过家就给绝对路径——模型会照着这个路径去编辑文件，写成 `$DSH_HOME/…` 文件工具不一定展开。
 * @param {string} name
 * @param {NodeJS.ProcessEnv} [env]
 */
export function dshHomeLabel(name, env = process.env) {
	const home = dshHome(env);
	return resolve(home) === resolve(homedir(), ".dsh") ? `~/.dsh/${name}` : join(home, name);
}
