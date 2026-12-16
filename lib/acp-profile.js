/**
 * ACP profile 里 dsh-studio 的安装状态，与「照 Desktop 的装法给 ACP profile 也装上」的纯函数部分。
 *
 * DSH 0.3.0 的 profile 是「bundle 层按 dsh.profile.bundles 顺序叠 patch」：只要 `dsh-studio` 进了 ACP profile 的
 * bundles、`node_modules/dsh-studio` 能解析到，studio 的 bundle patch 就会把两行插件（完整的 skill-manager 与
 * MCP 面 skill-manager-mcp）一起插进 ACP 的组合；ACP 没有 webServer，完整插件 PENDING、MCP 面挂出来。
 *
 * 这里只读、只算；真正写文件的是 scripts/acp-profile.mjs（默认只检查，带 --apply 才动 profile）。
 */
import { lstat, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { dropEmptyFlowSeq } from "./profile-mcp.js";

export const STUDIO_PACKAGE = "dsh-studio";
export const ACP_PROFILE = "acp";
export const DESKTOP_PROFILE = "desktop";
/** profile 层覆盖里关掉 MCP 面用的条目 id（与 cordis.patch.yml 里那一行同名）。 */
export const SURFACE_ROW_ID = "skill-manager-mcp";
/** 完整插件那一行的条目 id：ACP 没有 webServer，它只会 PENDING，安装时在 profile 层显式关掉。 */
export const FULL_ROW_ID = "skill-manager";
/** 本模块写进 profile cordis.patch.yml 的覆盖块的标记注释（--remove 只认带这行标记的块）。 */
export const ACP_OVERRIDE_MARK = "# dsh-studio: 本 profile 没有 webServer，完整插件只会 PENDING；MCP 面由 skill-manager-mcp 提供";

export function dshHomeOf(env = process.env) {
	const raw = typeof env.DSH_HOME === "string" ? env.DSH_HOME.trim() : "";
	return raw !== "" ? raw : join(homedir(), ".dsh");
}

export function profileDirOf(dshHome, profile) {
	return join(dshHome, "profiles", profile);
}

async function readJson(file) {
	try {
		return JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
	} catch {
		return null;
	}
}

async function realOrNull(path) {
	try {
		return await realpath(path);
	} catch {
		return null;
	}
}

/** profile 自己的 cordis.patch.yml 里，某个顶层 `- id: <rowId>` 块有没有写 `disabled: true`。 */
export function rowDisabledIn(patchText, rowId) {
	let inRow = false;
	for (const line of String(patchText ?? "").split(/\r?\n/)) {
		const id = /^- id:\s*["']?([^"'\s]+)["']?\s*$/.exec(line);
		if (id !== null) {
			inRow = id[1] === rowId;
			continue;
		}
		if (/^\S/.test(line)) inRow = false;
		if (inRow && /^\s+disabled:\s*true\s*(#.*)?$/.test(line)) return true;
	}
	return false;
}

/** profile 层有没有把 MCP 面那一行关掉。 */
export function surfaceDisabledIn(patchText) {
	return rowDisabledIn(patchText, SURFACE_ROW_ID);
}

/**
 * 在 profile 的 cordis.patch.yml 末尾追加「关掉完整插件」的覆盖块（带标记注释）。已经关着就不动。
 * 按文件自己的换行符写，其余内容逐字节不变。
 * @returns {{text: string, changed: boolean}}
 */
export function withFullRowDisabled(patchText) {
	const original = String(patchText ?? "");
	if (rowDisabledIn(original, FULL_ROW_ID)) return { text: original, changed: false };
	// 新建 profile 的 patch 是 `[]`，直接追加块式条目会变成非法 YAML
	const src = dropEmptyFlowSeq(original);
	if (new RegExp(`^- id:\\s*["']?${FULL_ROW_ID}["']?\\s*$`, "m").test(src)) {
		// 已有同 id 的块（用户自己写的）却没关：不去改别人的块，交给调用方报告
		return { text: original, changed: false, conflict: true };
	}
	const eol = /\r\n/.test(src) ? "\r\n" : "\n";
	const sep = src === "" || src.endsWith("\n") ? "" : eol;
	const block = [ACP_OVERRIDE_MARK, `- id: ${FULL_ROW_ID}`, "  disabled: true", ""].join(eol);
	return { text: src + sep + block, changed: true };
}

/** 撤销 withFullRowDisabled：只删带本模块标记的那一块（标记行 + 紧随的 `- id: skill-manager` 块）。 */
export function withFullRowRestored(patchText) {
	const src = String(patchText ?? "");
	const lines = src.split(/(?<=\n)/);
	const at = lines.findIndex((line) => line.replace(/\r?\n$/, "") === ACP_OVERRIDE_MARK);
	if (at < 0) return { text: src, changed: false };
	let end = at + 1;
	if (end < lines.length && new RegExp(`^- id:\\s*["']?${FULL_ROW_ID}["']?\\s*$`).test(lines[end].replace(/\r?\n$/, ""))) {
		end += 1;
		while (end < lines.length && /^\s+\S/.test(lines[end])) end += 1;
	}
	let text = lines.slice(0, at).join("") + lines.slice(end).join("");
	// 拿掉之后一个顶层条目都不剩：放回宿主新建 profile 时的那行 `[]`，否则空文档解析成 null
	if (!/^- /m.test(text) && !/^\[/m.test(text)) {
		const eol = /\r\n/.test(src) ? "\r\n" : "\n";
		text = text + (text === "" || text.endsWith("\n") ? "" : eol) + "[]" + eol;
	}
	return { text, changed: true };
}

/**
 * 某个 profile 里 dsh-studio 的安装状态。
 * @returns {Promise<{profile:string, dir:string, exists:boolean, bundles:string[], inBundles:boolean,
 *   dependency:string|null, resolved:string|null, linked:boolean, surfaceDisabled:boolean, fullRowDisabled:boolean, ready:boolean}>}
 */
export async function profileStudioStatus(dshHome, profile) {
	const dir = profileDirOf(dshHome, profile);
	const manifest = await readJson(join(dir, "package.json"));
	const bundles = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles.filter((b) => typeof b === "string") : [];
	const dependency = typeof manifest?.dependencies?.[STUDIO_PACKAGE] === "string" ? manifest.dependencies[STUDIO_PACKAGE] : null;
	const modulePath = join(dir, "node_modules", STUDIO_PACKAGE);
	const resolved = await realOrNull(modulePath);
	let linked = false;
	try {
		linked = (await lstat(modulePath)).isSymbolicLink();
	} catch {
		linked = false;
	}
	const hasPackage = resolved !== null && (await readJson(join(resolved, "package.json")))?.name === STUDIO_PACKAGE;
	let patch = "";
	try {
		patch = await readFile(join(dir, "cordis.patch.yml"), "utf8");
	} catch {
		patch = "";
	}
	const surfaceDisabled = surfaceDisabledIn(patch);
	const fullRowDisabled = rowDisabledIn(patch, FULL_ROW_ID);
	const inBundles = bundles.includes(STUDIO_PACKAGE);
	return {
		profile,
		dir,
		exists: manifest !== null,
		bundles,
		inBundles,
		dependency,
		resolved: hasPackage ? resolved : null,
		linked,
		surfaceDisabled,
		fullRowDisabled,
		ready: manifest !== null && inBundles && hasPackage && !surfaceDisabled
	};
}

/**
 * ACP profile 相对 Desktop 的状态与下一步。
 * @returns {Promise<{acp: object, desktop: object, sameCode: boolean|null, problems: string[], next: string[]}>}
 */
export async function acpStudioReport(dshHome, { acpProfile = ACP_PROFILE, desktopProfile = DESKTOP_PROFILE } = {}) {
	const acp = await profileStudioStatus(dshHome, acpProfile);
	const desktop = await profileStudioStatus(dshHome, desktopProfile);
	const problems = [];
	const next = [];
	if (!acp.exists) {
		problems.push(`profile「${acpProfile}」还没初始化（${acp.dir} 下没有 package.json）`);
		next.push(`先让宿主初始化一次：dsh --profile ${acpProfile} --dump-config（只打印组合、不启动会话）`);
	} else {
		if (!acp.inBundles) problems.push(`profile「${acpProfile}」的 dsh.profile.bundles 里没有 ${STUDIO_PACKAGE}`);
		if (acp.resolved === null) problems.push(`profile「${acpProfile}」的 node_modules/${STUDIO_PACKAGE} 解析不到`);
		if (acp.surfaceDisabled) problems.push(`profile「${acpProfile}」的 cordis.patch.yml 把 ${SURFACE_ROW_ID} 设成了 disabled`);
		if (!acp.ready) next.push("node scripts/acp-profile.mjs --apply（照 Desktop 的装法装进 ACP profile；之后新派的 ACP 会话生效）");
	}
	const sameCode = acp.resolved !== null && desktop.resolved !== null ? acp.resolved === desktop.resolved : null;
	if (sameCode === false) problems.push(`ACP 与 Desktop 解析到的 ${STUDIO_PACKAGE} 不是同一份代码（${acp.resolved} ≠ ${desktop.resolved}）`);
	return { acp, desktop, sameCode, problems, next };
}

/**
 * 算出把 dsh-studio 装进某个 profile 要改的 package.json（不写盘）。
 * @param manifest profile 现有的 package.json 对象
 * @param dependency 依赖串（照 Desktop 的写，如 `link:D:/dsh-plugins/dsh-studio`）
 * @returns {{manifest: object, changed: boolean}}
 */
export function withStudioInstalled(manifest, dependency) {
	const next = structuredClone(manifest ?? {});
	let changed = false;
	next.dependencies = next.dependencies && typeof next.dependencies === "object" ? next.dependencies : {};
	if (next.dependencies[STUDIO_PACKAGE] !== dependency) {
		next.dependencies[STUDIO_PACKAGE] = dependency;
		changed = true;
	}
	next.dsh = next.dsh && typeof next.dsh === "object" ? next.dsh : {};
	next.dsh.profile = next.dsh.profile && typeof next.dsh.profile === "object" ? next.dsh.profile : {};
	const bundles = Array.isArray(next.dsh.profile.bundles) ? next.dsh.profile.bundles : [];
	if (!bundles.includes(STUDIO_PACKAGE)) {
		// 追加在最后：studio 的 patch 叠在 base / acp-app 之上，与 Desktop 里的相对顺序一致
		next.dsh.profile.bundles = [...bundles, STUDIO_PACKAGE];
		changed = true;
	} else {
		next.dsh.profile.bundles = bundles;
	}
	return { manifest: next, changed };
}

/** 反操作：从 bundles 与 dependencies 里拿掉 dsh-studio（只动这两处）。 */
export function withStudioRemoved(manifest) {
	const next = structuredClone(manifest ?? {});
	let changed = false;
	if (next.dependencies && typeof next.dependencies === "object" && STUDIO_PACKAGE in next.dependencies) {
		delete next.dependencies[STUDIO_PACKAGE];
		changed = true;
	}
	const bundles = next?.dsh?.profile?.bundles;
	if (Array.isArray(bundles) && bundles.includes(STUDIO_PACKAGE)) {
		next.dsh.profile.bundles = bundles.filter((b) => b !== STUDIO_PACKAGE);
		changed = true;
	}
	return { manifest: next, changed };
}
