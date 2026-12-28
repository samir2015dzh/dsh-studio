/**
 * MCP server 上游版本检查（只读）。给 mcp_update_check 用。
 *
 * 来源判定按证据强度分四层，取第一个命中的：
 *   npm   —— command/args 落在 node_modules/<pkg>/ 里：本地 package.json 版本 vs registry latest。
 *   subdir —— 备注里写了 https://github.com/<owner>/<repo>/tree/<ref>/<子目录>：上游是 monorepo。
 *            ref 是分支时比两边 package.json 的版本；ref 是 commit 时比该子目录的最后一次提交。
 *            排在 git 前面：整仓 HEAD 会因为别的子目录有提交而误报。
 *   git   —— cwd 或 args 里存在的路径向上找到 .git：origin HEAD vs 本地 HEAD。
 *   notes —— 备注里显式写的 owner/repo@sha（inline launcher 型，没有 .git 也没有包名）。
 * 都命中不了（streamable-http、纯本地目录）落 unknown-source，并把原因说清楚。
 *
 * 只比「相同 / 不同」，不排大小：本地版本领先上游是开发中的正常态，用两串版本号
 * 直接摆出来比一个假的大小判断更诚实。不下载、不更新、不改注册表。
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { fetchWithTimeout } from "./http.js";
import { maskUrlSecrets } from "./redact.js";
import { lsRemoteSha } from "./upstream.js";

const execFileAsync = promisify(execFile);
/** node_modules/<pkg>/…，兼容 scoped（node_modules/@scope/name/…）与 pnpm 的 .pnpm 布局 */
const NM_RE = /[\\/]node_modules[\\/](@[^\\/]+[\\/][^\\/]+|[^\\/]+)/;
/** 备注里的 owner/repo 与可选的短 sha：Fanqi89/dsh-craft-anything@e5abcb2 */
const NOTES_REPO_RE = /(?:github\.com[\\/:])?([\w.-]+\/[\w.-]+)(?:@([0-9a-f]{7,40}))?/i;
/** 备注里的 GitHub 子目录网址；到空白或中英文收尾标点为止（分支名含 / 的认不出） */
const NOTES_TREE_RE = /github\.com\/([\w.-]+\/[\w.-]+)\/tree\/([^/\s]+)\/([^\s<>"'`()[\]?#，。；：、（）【】「」]+)/i;
const SHA_RE = /^[0-9a-f]{7,40}$/i;
/** 从文件路径向上找 .git 的层数上限（别一路走到盘符） */
const ASCEND_LIMIT = 5;

function isDir(target) {
	try {
		return fs.statSync(target).isDirectory();
	} catch {
		return false;
	}
}

function isFile(target) {
	try {
		return fs.statSync(target).isFile();
	} catch {
		return false;
	}
}

function readJson(file) {
	try {
		const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
		return parsed && typeof parsed === "object" ? parsed : null;
	} catch {
		return null;
	}
}

/** 把 `owner/repo`、`https://github.com/owner/repo.git`、`git@github.com:owner/repo` 归一成 https 仓库根。 */
function normalizeRepo(raw) {
	const text = String(raw ?? "")
		.trim()
		.replace(/^git@([^:]+):/, "https://$1/")
		.replace(/\.git$/i, "")
		.replace(/\/+$/, "");
	if (text === "") return "";
	if (/^https?:\/\//i.test(text)) return text;
	if (/^[\w.-]+\/[\w.-]+$/.test(text)) return "https://github.com/" + text;
	return "";
}

/** command + args 里出现的所有绝对路径（args 里既有脚本路径也可能有相对路径，相对的不算）。 */
function absolutePaths(entry) {
	const out = [];
	for (const raw of [entry.command, ...(entry.args ?? [])]) {
		const text = String(raw ?? "").trim();
		if (text === "") continue;
		if (path.isAbsolute(text)) out.push(text);
	}
	return out;
}

/** cwd 与脚本所在目录：找本地 .git / package.json 的起点。 */
function startDirs(entry, paths) {
	const starts = [];
	if (typeof entry.cwd === "string" && entry.cwd.trim() !== "") starts.push(path.resolve(entry.cwd.trim()));
	for (const p of paths) starts.push(isDir(p) ? p : path.dirname(p));
	return starts;
}

/** 从各起点向上找第一个满足 test 的目录；找不到返回 ""。 */
function ascend(starts, test) {
	for (const start of starts) {
		let dir = start;
		for (let i = 0; i <= ASCEND_LIMIT; i += 1) {
			if (test(dir)) return dir;
			const parent = path.dirname(dir);
			if (parent === dir) break;
			dir = parent;
		}
	}
	return "";
}

/** 备注里的 /tree/<ref>/<子目录> 网址；没写或路径不正常返回 null。 */
function parseTreeUrl(notes) {
	const m = NOTES_TREE_RE.exec(notes);
	if (m === null) return null;
	let ref = m[2];
	let subPath = m[3];
	try {
		ref = decodeURIComponent(ref);
		subPath = decodeURIComponent(subPath);
	} catch {
		// 不是合法的百分号编码就按原文用
	}
	const segments = subPath.replace(/[/.,;:!]+$/, "").split("/");
	if (segments.some((s) => s === "" || s === "." || s === "..")) return null;
	return { repo: normalizeRepo(m[1]), ref, subPath: segments.join("/") };
}

/**
 * 从一条注册表记录判定上游。同步、纯本地、不联网。
 * @returns {null | {via:"npm", pkg:string, pkgRoot:string, localVersion:string}
 *              | {via:"subdir", repo:string, ref:string, subPath:string, localSha:string, localName:string, localVersion:string}
 *              | {via:"git", repo:string, localSha:string, dir:string}
 *              | {via:"notes", repo:string, localSha:string}}
 */
export function probeServerSource(entry) {
	const paths = absolutePaths(entry);

	// ---- npm：args 里出现 node_modules/<pkg>/ 就是包安装
	for (const p of paths) {
		const hit = NM_RE.exec(p);
		if (hit === null) continue;
		const pkg = hit[1].replace(/\\/g, "/");
		// hit[0] 是 `…/node_modules/<pkg>`，结尾正好是包根
		const pkgRoot = path.resolve(p.slice(0, hit.index + hit[0].length));
		const manifest = readJson(path.join(pkgRoot, "package.json"));
		if (manifest === null) continue;
		return {
			via: "npm",
			pkg: typeof manifest.name === "string" && manifest.name !== "" ? manifest.name : pkg,
			pkgRoot,
			localVersion: String(manifest.version ?? "")
		};
	}

	const notes = String(entry.notes ?? "");
	const starts = startDirs(entry, paths);
	const gitDir = ascend(starts, (dir) => isDir(path.join(dir, ".git")));

	// ---- subdir：备注写明了 monorepo 里的子目录
	const tree = parseTreeUrl(notes);
	if (tree !== null) {
		const localSha = SHA_RE.test(tree.ref) ? tree.ref.toLowerCase() : "";
		// 只认最近的那个包（dist/ 里只写 type 的 package.json 不算），不越过它去拿上层项目的版本
		let manifest = null;
		ascend(starts, (dir) => {
			manifest = readJson(path.join(dir, "package.json"));
			return Boolean(manifest?.name || manifest?.version);
		});
		const localName = String(manifest?.name ?? "");
		const localVersion = String(manifest?.version ?? "");
		// 没有可比的版本也没写 commit，但本地有 .git：退回整仓比对，总比判不了强
		if (localSha !== "" || localVersion !== "" || gitDir === "") return { via: "subdir", ...tree, localSha, localName, localVersion };
	}

	// ---- git：cwd 或脚本路径所在目录向上找 .git
	if (gitDir !== "") return { via: "git", repo: "", localSha: "", dir: gitDir };

	// ---- notes：没有仓库也没有包，但备注里写明了来源仓库
	const m = NOTES_REPO_RE.exec(notes);
	if (m !== null && /github\.com|[\w.-]+\/[\w.-]+@[0-9a-f]{7,40}/i.test(notes)) {
		const repo = normalizeRepo(m[1]);
		if (repo !== "") {
			return { via: "notes", repo, localSha: SHA_RE.test(m[2] ?? "") ? String(m[2]).toLowerCase() : "" };
		}
	}

	return null;
}

/** 读本地 git 仓库的 origin 与 HEAD；本地没有 .git 或读不出 origin 就返回 null。 */
async function readGitLocal(dir, timeoutMs) {
	const run = async (args) => {
		try {
			const { stdout } = await execFileAsync("git", ["-C", dir, ...args], { timeout: timeoutMs, windowsHide: true });
			return String(stdout ?? "").trim();
		} catch {
			return "";
		}
	};
	const origin = normalizeRepo(await run(["remote", "get-url", "origin"]));
	if (origin === "") return null;
	const sha = (await run(["rev-parse", "HEAD"])).toLowerCase();
	return { repo: origin, localSha: SHA_RE.test(sha) ? sha : "" };
}

/** 查 npm registry 的 latest 版本；包不存在（404）与网络失败分开报。 */
async function fetchNpmLatest(pkg, { timeoutMs, fetchImpl }) {
	const url = "https://registry.npmjs.org/" + pkg.replace("/", "%2f") + "/latest";
	const response = await fetchWithTimeout(url, { headers: { accept: "application/json" } }, timeoutMs, fetchImpl);
	if (response.status === 404) return { status: "not-published" };
	if (!response.ok) throw new Error("registry " + response.status + " " + pkg);
	const body = await response.json();
	const version = String(body?.version ?? "");
	if (version === "") throw new Error("registry 没给版本号：" + pkg);
	return { status: "ok", version };
}

const encodePath = (text) => text.split("/").map(encodeURIComponent).join("/");

/** 某个 ref（空 = 默认分支）上，子目录的最后一次提交；子目录不存在返回 ""。 */
async function fetchSubdirCommit(slug, subPath, ref, { timeoutMs, fetchImpl }) {
	const query = new URLSearchParams({ path: subPath, per_page: "1" });
	if (ref !== "") query.set("sha", ref);
	const response = await fetchWithTimeout(
		`https://api.github.com/repos/${slug}/commits?${query}`,
		{ headers: { accept: "application/vnd.github+json" } },
		timeoutMs,
		fetchImpl
	);
	if (response.status === 403 || response.status === 429) throw new Error("GitHub API 限流（" + response.status + "），稍后再查");
	if (!response.ok) throw new Error("GitHub API " + response.status + " " + slug + (ref === "" ? "" : "@" + ref));
	const body = await response.json();
	return String(body?.[0]?.sha ?? "").toLowerCase();
}

/** subdir 型比对。写了 commit 就比子目录的最后一次提交，否则比 package.json 版本。 */
async function checkSubdir(probe, base, http) {
	const slug = probe.repo.replace(/^https:\/\/github\.com\//i, "");
	const out = { ...base, via: "subdir", source: `${probe.repo}/tree/${probe.ref}/${probe.subPath}` };
	if (probe.localSha !== "") {
		// 备注里的 sha 是拷贝时的仓库 commit，不一定动过这个子目录：两边都折算成子目录的最后一次提交再比
		const [local, remote] = await Promise.all([
			fetchSubdirCommit(slug, probe.subPath, probe.localSha, http),
			fetchSubdirCommit(slug, probe.subPath, "", http)
		]);
		const versions = { localVersion: local.slice(0, 7), remoteVersion: remote.slice(0, 7) };
		if (local === "" || remote === "") return { ...out, ...versions, note: "上游没有这个子目录：" + probe.subPath };
		return { ...out, ...versions, status: local === remote ? "latest" : "behind" };
	}
	if (probe.localVersion === "") return { ...out, note: "知道上游子目录，但本地 package.json 没有版本号可比" };
	const url = `https://raw.githubusercontent.com/${slug}/${encodeURIComponent(probe.ref)}/${encodePath(probe.subPath)}/package.json`;
	const response = await fetchWithTimeout(url, {}, http.timeoutMs, http.fetchImpl);
	const known = { ...out, localVersion: probe.localVersion };
	if (response.status === 404) return { ...known, note: "上游读不到该子目录的 package.json（路径或分支不对，或仓库私有）" };
	if (!response.ok) throw new Error("GitHub " + response.status + " " + slug);
	const manifest = await response.json();
	const remoteVersion = String(manifest?.version ?? "");
	if (remoteVersion === "") return { ...known, note: "上游子目录的 package.json 没有版本号" };
	const remoteName = String(manifest?.name ?? "");
	const renamed = probe.localName !== "" && remoteName !== "" && probe.localName !== remoteName;
	return {
		...known,
		remoteVersion,
		status: remoteVersion === probe.localVersion ? "latest" : "behind",
		note: renamed ? `两边包名不同（本地 ${probe.localName}，上游 ${remoteName}），请确认备注里的网址` : ""
	};
}

/**
 * 检查一批 server 的上游版本。
 * status: latest（与上游一致）/ behind（与上游不同）/ unknown-source（没有可判定的上游）/ failed（查询失败）
 */
export async function checkServerUpdates(entries, options = {}) {
	const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 8000;
	const fetchImpl = options.fetchImpl ?? fetch;
	const lsRemote = options.lsRemote ?? lsRemoteSha;
	const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs >= 0 ? options.ttlMs : 0;

	const results = await Promise.all(
		(entries ?? []).map(async (entry) => {
			const base = { name: entry.name, via: "", source: "", localVersion: "", remoteVersion: "", status: "unknown-source", note: "" };
			let probe;
			try {
				probe = probeServerSource(entry);
			} catch (error) {
				return { ...base, status: "failed", note: String(error?.message ?? error).slice(0, 200) };
			}
			if (probe === null) {
				return { ...base, note: entry.transport === "streamable-http" ? "远程 HTTP 端点，没有可比的版本" : "本地目录，既不是 npm 包也没有 .git origin；可在备注里写上游网址 https://github.com/<owner>/<repo>/tree/<分支>/<子目录>" };
			}

			// ---- npm
			if (probe.via === "npm") {
				const out = { ...base, via: "npm", source: probe.pkg, localVersion: probe.localVersion };
				try {
					const remote = await fetchNpmLatest(probe.pkg, { timeoutMs, fetchImpl });
					if (remote.status === "not-published") {
						return { ...out, status: "unknown-source", note: "npm 上没有这个包（本地私有/未发布）" };
					}
					const same = remote.version === probe.localVersion;
					return { ...out, remoteVersion: remote.version, status: same ? "latest" : "behind" };
				} catch (error) {
					return { ...out, status: "failed", note: String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 200) };
				}
			}

			// ---- subdir（monorepo 子目录）
			if (probe.via === "subdir") {
				try {
					return await checkSubdir(probe, base, { timeoutMs, fetchImpl });
				} catch (error) {
					return {
						...base,
						via: "subdir",
						source: `${probe.repo}/tree/${probe.ref}/${probe.subPath}`,
						localVersion: probe.localSha.slice(0, 7) || probe.localVersion,
						status: "failed",
						note: String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 200)
					};
				}
			}

			// ---- git（本地 .git）与 notes（备注声明的仓库）共用 ls-remote
			let repo = probe.repo;
			let localSha = probe.localSha;
			if (probe.via === "git") {
				const local = await readGitLocal(probe.dir, timeoutMs);
				if (local === null) {
					return { ...base, via: "git", note: "有 .git 但读不出 origin" };
				}
				repo = local.repo;
				localSha = local.localSha;
			}
			// source 会进工具返回值与面板：origin 可能是 https://user:token@… 形态，展示前抹掉 userinfo
			const out = { ...base, via: probe.via, source: maskUrlSecrets(repo), localVersion: localSha.slice(0, 7) };
			if (localSha === "") return { ...out, status: "unknown-source", note: "只知道上游仓库，本地没有可比的 commit" };
			try {
				const remote = await lsRemote(repo, "", { timeoutMs, ttlMs });
				// notes 型只有短 sha，用前缀比；git 型两边都是全长 sha
				const same = localSha.length === 40 ? remote === localSha : remote.startsWith(localSha);
				return { ...out, remoteVersion: remote.slice(0, 7), status: same ? "latest" : "behind" };
			} catch (error) {
				return { ...out, status: "failed", note: String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 200) };
			}
		})
	);
	return results;
}
