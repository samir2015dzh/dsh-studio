/**
 * 同步通道：把最新快照推到远端，或从远端取回来。
 *
 * 四条通道统一两个动作：
 *   push(channel, config, snapshotId)  → 上传（{ channel, snapshotId, pushed }）
 *   pull(channel, config)              → 取回并落成一份本地快照
 *
 * 配置在 `~/.dsh/dsh-studio/sync.json`，结构：
 *   { channel: "git" | "webdav" | "gist" | "s3", git: {...}, webdav: {...}, ... }
 *
 * 凭据只从这份文件读，不进快照（collectFiles 的白名单里没有 sync.json）。
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, createHmac } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { CREDENTIAL_FILE_MODE, hardenPermissions } from "./fs-perms.js";
import { atomicWriteFile } from "./fs-atomic.js";
import { CorruptFileError, isObjectJson, readJsonState } from "./json-file.js";
import { assertSnapshotId } from "./paths.js";
import { fetchWithTimeout } from "./http.js";
import { unpackTarGz } from "./tar.js";
import { isSensitiveField, maskSecret, maskUrlSecrets } from "./redact.js";
import { newSnapshotId } from "./snapshot.js";
import { withFileLock } from "./state-lock.js";
import { dshHome } from "./dsh-home.js";
import { join, resolve } from "node:path";
import { pathExists } from "./util.js";

const execFileAsync = promisify(execFile);
const syncFile = () => resolve(dshHome(), "dsh-studio", "sync.json");
const snapshotsDir = () => resolve(dshHome(), "dsh-studio", "snapshots");

const CHANNELS = ["git", "webdav", "gist", "s3"];
const DEFAULT_SYNC = { channel: "git", git: {}, webdav: {}, gist: {}, s3: {} };

/**
 * 读同步配置。文件不存在 → 默认值；存在但解析失败 → 抛 CorruptFileError（审计 2：
 * 原文件保留并留档，不静默回默认——否则下一次 saveSync 会用空配置把 WebDAV 凭据覆盖掉）。
 */
export async function loadSync() {
	const read = await readJsonState(syncFile(), { validate: isObjectJson });
	if (read.status === "missing") return { ...DEFAULT_SYNC };
	if (read.status === "corrupt") throw new CorruptFileError(syncFile(), read);
	const parsed = read.value;
	const out = { ...DEFAULT_SYNC };
	out.channel = CHANNELS.includes(parsed?.channel) ? parsed.channel : "git";
	for (const name of CHANNELS) {
		out[name] = typeof parsed?.[name] === "object" && parsed[name] !== null ? parsed[name] : {};
	}
	return out;
}

/** 单个通道配置的脱敏视图（WO-SEC-1）：凭据字段打码，其余字符串抹掉 URL 里的 userinfo / 凭据查询参数。 */
export function redactChannelConfig(config) {
	const out = {};
	for (const [key, value] of Object.entries(config ?? {})) {
		if (typeof value !== "string" || value === "") out[key] = value;
		else out[key] = isSensitiveField(key, value) ? maskSecret(value) : maskUrlSecrets(value);
	}
	return out;
}

/**
 * 整份同步配置的脱敏视图：面板路由与工具返回值只许带这个。
 * 明文凭据留在 sync.json 里，推 / 拉时由服务端自己读，前端与模型都不需要拿到原值。
 */
export function redactSyncConfig(sync) {
	const out = { channel: sync.channel };
	for (const name of CHANNELS) out[name] = redactChannelConfig(sync[name]);
	return out;
}

/** 改同步配置。load → 合并 → 写在同一把锁里：面板与工具同时改时不互相盖掉。 */
export const saveSync = (patch = {}) =>
	withFileLock(syncFile(), async () => {
		const current = await loadSync();
		const next = { ...current };
		if (CHANNELS.includes(patch.channel)) next.channel = patch.channel;
		for (const name of CHANNELS) {
			if (typeof patch[name] !== "object" || patch[name] === null) continue;
			// 调用方拿到的是脱敏视图，原样回传的字段（掩码 / 抹过凭据的 URL）= 「没改」，不许把掩码当新值存进去
			const shown = redactChannelConfig(current[name]);
			const incoming = { ...patch[name] };
			for (const [key, value] of Object.entries(incoming)) {
				if (typeof value === "string" && value === shown[key] && value !== current[name]?.[key]) delete incoming[key];
			}
			next[name] = { ...current[name], ...incoming };
		}
		await atomicWriteFile(syncFile(), JSON.stringify(next, null, 2), { encoding: "utf8", mode: CREDENTIAL_FILE_MODE });
		await hardenPermissions(syncFile());
		return next;
	});

/**
 * 快照包传输的超时。默认的 30 秒连同请求体上传 / 响应体下载一起算，家用上行传一个几十 MB 的包根本不够——
 * 而 pull 正是灾备路径。控制类请求（MKCOL、LATEST、列表）仍用默认值。
 */
const ARCHIVE_TIMEOUT_MS = 10 * 60_000;

/** 打一次超时上限，网络慢时不至于挂死（超时实现见 lib/http.js）。 */
async function httpJson(url, init = {}, timeoutMs = undefined) {
	const response = await fetchWithTimeout(url, init, timeoutMs);
	const text = await response.text();
	if (!response.ok) throw new Error(`HTTP ${response.status} · ${text.slice(0, 200)}`);
	return text === "" ? null : JSON.parse(text);
}

// ── Git 通道 ──────────────────────────────────────────────────────────────

async function git(workDir, args) {
	const { stdout } = await execFileAsync("git", args, {
		cwd: workDir,
		timeout: 120_000,
		windowsHide: true,
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
	});
	return String(stdout).trim();
}

/** 同步仓库里归本插件管的三个文件；用户自己指定的工作目录里别的东西一概不碰。 */
const SYNC_FILES = ["config.tar.gz", "manifest.json", "LATEST"];

/**
 * 确保工作副本存在且指向远端的最新提交。
 *
 * 不用 `git clone`：空仓库（bare 但没有任何 commit）clone 出来没有 HEAD，
 * 之后的 `git pull --ff-only` 会报 "no tracking information"。改成
 * init → remote add → fetch → 有分支才 checkout，空仓库就停在未跟踪状态，
 * 等第一次 push 再建分支。
 * @returns {Promise<{work: string, fetched: boolean, branch: string}>} branch 为空 = 远端还没有任何分支
 */
async function gitEnsureWork(config) {
	const ownWork = resolve(dshHome(), "dsh-studio", "sync-work");
	const work = typeof config.workDir === "string" && config.workDir !== "" ? resolve(config.workDir) : ownWork;
	const remote = typeof config.remote === "string" ? config.remote.trim() : "";
	const owned = work === ownWork;
	let hasGit = await pathExists(join(work, ".git"));
	if (hasGit && remote !== "") {
		const origin = await git(work, ["config", "--get", "remote.origin.url"]).catch(() => "");
		if (origin !== remote) {
			// 换了仓库地址：插件自己的副本直接按新地址重建；用户指定的目录可能是正在用的仓库，不改它的 origin
			if (!owned) throw new Error(`工作目录 ${work} 的 origin 是 ${maskUrlSecrets(origin) || "空"}，和配置的仓库地址不一致。请换一个空目录，或留空 git.workDir。`);
			hasGit = false;
		}
	}
	if (!hasGit) {
		if (remote === "") throw new Error("Git 通道需要 remote（仓库地址）");
		// 没有 .git 的工作目录只在「它是插件自己的 sync-work」时才清空重建。git.workDir 可由面板 / 模型改成任意路径
		//（"." 会解析成进程 cwd），旧写法对它直接 rm -rf：指到 Documents 就把 Documents 清了。
		// 自定义目录必须不存在或为空，否则拒绝，一个文件都不碰。
		if (owned) await rm(work, { recursive: true, force: true });
		else {
			const existing = await readdir(work).catch((error) => (error?.code === "ENOENT" ? [] : Promise.reject(error)));
			if (existing.length > 0) {
				throw new Error(`Git 通道的工作目录 ${work} 不是 git 仓库且非空（${existing.length} 项），拒绝清空。请把 git.workDir 指向一个空目录，或留空使用默认位置。`);
			}
		}
		await mkdir(work, { recursive: true });
		await git(work, ["init"]);
		await git(work, ["remote", "add", "origin", remote]);
	}

	// 远端可能连不上、也可能是空仓库。这里把「fetch 到底成没成」交给调用方判断：
	// pull 必须失败，push 可以先按本地副本走（WO-FIX-4）。
	const fetched = await git(work, ["fetch", "origin"])
		.then(() => true)
		.catch(() => false);
	if (!owned) {
		const dirty = (await git(work, ["status", "--porcelain", "--untracked-files=no"])).split(/\r?\n/).filter((line) => line !== "" && !SYNC_FILES.some((name) => line.endsWith(" " + name)));
		if (dirty.length > 0) throw new Error(`工作目录 ${work} 里有 ${dirty.length} 处没提交的改动，同步会切分支，先提交或换一个空目录。`);
	}
	if (!fetched) return { work, fetched: false, branch: "" };

	const branch = await syncBranch(work);
	if (branch !== "") {
		if (!owned) {
			// `checkout -B` 会把本地分支重置到远端：用户自己没推的提交不能这样丢掉（自己上次没推成的 sync 提交可以）
			const ahead = await git(work, ["log", "--format=%s", `origin/${branch}..refs/heads/${branch}`]).catch(() => "");
			const theirs = ahead.split(/\r?\n/).filter((line) => line !== "" && !line.startsWith("sync: "));
			if (theirs.length > 0) throw new Error(`工作目录 ${work} 的 ${branch} 分支有 ${theirs.length} 个没推送的提交，同步会把它们丢掉，已停下。先推送或换一个空目录。`);
		}
		// 切不过去必须报错：吞掉的话 pull 会把本地旧副本当成远端最新的交出去
		await git(work, ["checkout", "-f", "-B", branch, `origin/${branch}`]);
	}
	return { work, fetched: true, branch };
}

/**
 * 同步用哪个分支：远端的默认分支。只有它上面没有快照、别的分支上有时才用那一个
 *（早先的版本在有多个分支的仓库里认的是字母序第一个，快照可能已经推在那里了）。
 */
async function syncBranch(work) {
	const names = (await git(work, ["for-each-ref", "--format=%(refname:strip=3)", "refs/remotes/origin"])).split(/\r?\n/).filter((name) => name !== "" && name !== "HEAD");
	if (names.length < 2) return names[0] ?? "";
	const head = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(await git(work, ["ls-remote", "--symref", "origin", "HEAD"]).catch(() => ""))?.[1];
	const ordered = names.includes(head) ? [head, ...names.filter((name) => name !== head)] : names;
	for (const name of ordered) if (await git(work, ["cat-file", "-e", `origin/${name}:LATEST`]).then(() => true, () => false)) return name;
	return ordered[0];
}

/** commit 兜底：机器上没配 user.name/email 时不让提交失败。 */
const COMMIT_IDENTITY = ["-c", "user.name=dsh-studio", "-c", "user.email=dsh-studio@local"];

async function gitPush(config, snapshotId) {
	const { work, fetched, branch } = await gitEnsureWork(config);
	const src = join(snapshotsDir(), snapshotId);
	await cp(join(src, "config.tar.gz"), join(work, "config.tar.gz"));
	await cp(join(src, "manifest.json"), join(work, "manifest.json"));
	await writeFile(join(work, "LATEST"), snapshotId + "\n", "utf8");
	await git(work, ["add", "-f", "--", ...SYNC_FILES]);
	const clean = (await git(work, ["status", "--porcelain", "--", ...SYNC_FILES])) === "";
	// 没有新内容、又确认本地就停在远端那次提交上，才算「已经是最新的」；上次提交了却没推成的不算
	if (clean && fetched && branch !== "") return { channel: "git", snapshotId, pushed: false, note: "远端已经是最新的" };
	if (!clean) await git(work, [...COMMIT_IDENTITY, "commit", "-m", `sync: ${snapshotId}`, "--", ...SYNC_FILES]);
	// 空仓库第一次 push 要带 -u 建上游，之后才能 pull --ff-only
	const current = await git(work, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "master");
	await git(work, ["push", "-u", "origin", current === "HEAD" ? "master" : current]);
	// fetch 失败时 push 仍可能成功（远端可达但 fetch 被拒/超时）：允许降级，但必须说清楚
	return { channel: "git", snapshotId, pushed: true, ...(fetched ? {} : { note: "远端 fetch 失败，按本地副本推送（未与远端对齐）" }) };
}

async function gitPull(config) {
	const { work, fetched, branch } = await gitEnsureWork(config);
	// fetch 没成功就没有「远端最新」这回事：拿工作副本里的旧文件当 pulled 结果
	// 会悄悄把用户回退到上一个版本（WO-FIX-4），这里必须失败。
	if (!fetched) throw new Error("git fetch 失败：拿不到远端最新状态，拒绝用本地旧副本冒充远端结果");
	if (branch === "") throw new Error("远端仓库是空的，还没有推送过快照");
	const latest = (await readFile(join(work, "LATEST"), "utf8").catch((error) => {
		throw error?.code === "ENOENT" ? new Error(`远端分支 ${branch} 上还没有推送过快照`) : error;
	})).trim();
	return { archive: await readFile(join(work, "config.tar.gz")), manifest: JSON.parse(await readFile(join(work, "manifest.json"), "utf8")), remoteId: latest };
}

// ── Gist 通道 ─────────────────────────────────────────────────────────────

async function gistPush(config, snapshotId) {
	const token = typeof config.token === "string" ? config.token.trim() : "";
	if (token === "") throw new Error("Gist 通道需要 token");
	const src = join(snapshotsDir(), snapshotId);
	const archive = await readFile(join(src, "config.tar.gz"));
	const manifest = await readFile(join(src, "manifest.json"), "utf8");
	const files = {
		"config.tar.gz": { content: archive.toString("base64") },
		"manifest.json": { content: manifest },
		"LATEST": { content: snapshotId + "\n" }
	};
	const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" };
	const existing = typeof config.gistId === "string" ? config.gistId.trim() : "";
	if (existing === "") {
		const created = await httpJson("https://api.github.com/gists", {
			method: "POST",
			headers,
			body: JSON.stringify({ description: `dsh-studio 配置快照 ${snapshotId}`, public: false, files })
		}, ARCHIVE_TIMEOUT_MS);
		// 记住新建的 gistId：不存的话下次推送又新建一个，拉取则一直报「需要 gistId」
		await saveSync({ gist: { gistId: created.id } });
		return { channel: "gist", snapshotId, pushed: true, gistId: created.id, created: true };
	}
	await httpJson(`https://api.github.com/gists/${existing}`, {
		method: "PATCH",
		headers,
		body: JSON.stringify({ description: `dsh-studio 配置快照 ${snapshotId}`, files })
	}, ARCHIVE_TIMEOUT_MS);
	return { channel: "gist", snapshotId, pushed: true, gistId: existing, created: false };
}

/**
 * 从 Gist 元数据里读一个文件的**原文**。
 *
 * GitHub 的 Gist 只存文本：`files[].content` 是文件原文（不是 base64）。
 * 超过 ~900 KB 时 content 会被截断（`truncated: true`，实测 1.5 MB 的文件 content 只给 921600 字符），
 * 这时要走 `raw_url` —— 它返回的也是**原文文本**（content-type: text/plain），不是二进制。
 */
async function readGistText(meta, name, token) {
	const file = meta?.files?.[name];
	if (file === undefined) throw new Error(`这个 Gist 里没有 ${name}`);
	if (file.truncated === true && typeof file.raw_url === "string") {
		const response = await fetchWithTimeout(file.raw_url, { headers: { Authorization: `Bearer ${token}` } }, ARCHIVE_TIMEOUT_MS);
		if (!response.ok) throw new Error(`读取 ${name} 的 raw_url 失败（HTTP ${response.status}）`);
		return await response.text();
	}
	return String(file.content ?? "");
}

async function gistPull(config) {
	const token = typeof config.token === "string" ? config.token.trim() : "";
	const gistId = typeof config.gistId === "string" ? config.gistId.trim() : "";
	if (token === "" || gistId === "") throw new Error("Gist 通道需要 token 与 gistId");
	const meta = await httpJson(`https://api.github.com/gists/${gistId}`, {
		headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }
	}, ARCHIVE_TIMEOUT_MS);
	// config.tar.gz 是二进制，push 时编成了 base64 存进去，读回来要解回去
	const archiveB64 = await readGistText(meta, "config.tar.gz", token);
	const archive = Buffer.from(archiveB64, "base64");
	// manifest.json 与 LATEST 是纯文本，直接读，不做 base64 解码
	const manifestRaw = await readGistText(meta, "manifest.json", token);
	let manifest;
	try {
		manifest = JSON.parse(manifestRaw);
	} catch {
		throw new Error("Gist 里的 manifest.json 不是合法 JSON（可能是空文件或损坏）");
	}
	const remoteId = (await readGistText(meta, "LATEST", token)).trim();
	return { archive, manifest, remoteId };
}

// ── WebDAV 通道 ───────────────────────────────────────────────────────────

export function webdavHeaders(config) {
	const headers = {};
	if (typeof config.username === "string" && config.username !== "") {
		const pair = `${config.username}:${config.password ?? ""}`;
		headers.Authorization = "Basic " + Buffer.from(pair, "utf8").toString("base64");
	}
	return headers;
}

export async function webdavBase(config) {
	const base = typeof config.url === "string" ? config.url.trim().replace(/\/+$/, "") : "";
	if (base === "") throw new Error("WebDAV 通道需要 url（例如 https://dav.example.com/dsh）");
	return base;
}

/**
 * 保证远端目录存在。WebDAV 的 PUT 在父集合不存在时返回 409，所以推之前先 MKCOL。
 * 201 = 新建成功，405 = 已存在（RFC 4918 规定对已存在的集合 MKCOL 返回 405），
 * 301/302 是有些服务端把「已存在」重定向过去，这几种都算成功。
 */
export async function webdavEnsureDir(base, headers) {
	const response = await fetchWithTimeout(`${base}/`, { method: "MKCOL", headers });
	if (response.ok || response.status === 405 || response.status === 301 || response.status === 302) return;
	throw new Error(`创建远端目录失败（MKCOL → HTTP ${response.status}）`);
}

/**
 * WebDAV 与 S3 共用的远端布局：每个快照用带版本号的文件名 `config-<id>.tar.gz` / `manifest-<id>.json`，
 * `LATEST` 是唯一指针、最后才切；`PREVIOUS` 记上一版，远端只留这两版。
 * 旧写法原地覆盖唯一一份 `config.tar.gz` 再改 `LATEST`：中途断掉，远端就是半份包，指针还指着旧版或对不上。
 * 现在中途断掉只会多几个没被指向的版本文件，`LATEST` 指的那一版始终完整。
 * 切完指针后照旧更新两个旧名字（`config.tar.gz` / `manifest.json`），给只认它们的旧版拉取方。
 */
const archiveName = (id) => `config-${id}.tar.gz`;
const manifestName = (id) => `manifest-${id}.json`;
const isPlainId = (id) => /^[\w.-]+$/.test(id ?? "");

/**
 * @param {{request: (method: string, name: string, body?: Buffer|string, timeoutMs?: number) => Promise<Response>, putLegacy?: (name: string, body: Buffer) => Promise<void>}} store
 */
async function pushVersioned(store, snapshotId) {
	const put = async (name, body, timeoutMs) => {
		const response = await store.request("PUT", name, body, timeoutMs);
		if (!response.ok) throw new Error(`PUT ${name} → HTTP ${response.status} · ${(await response.text().catch(() => "")).slice(0, 160)}`);
	};
	const getText = async (name) => {
		const response = await store.request("GET", name);
		return response.ok ? (await response.text()).trim() : "";
	};
	const src = join(snapshotsDir(), snapshotId);
	const archive = await readFile(join(src, "config.tar.gz"));
	const manifest = await readFile(join(src, "manifest.json"));
	const prevId = await getText("LATEST");
	// 1. 新版本文件：新名字，传到一半断了也碰不到任何正在被指向的东西
	await put(archiveName(snapshotId), archive, ARCHIVE_TIMEOUT_MS);
	await put(manifestName(snapshotId), manifest, ARCHIVE_TIMEOUT_MS);
	// 2. 切指针。LATEST 是「远端当前版本」的唯一指针，写失败就不能报成功（WO-FIX-4）
	await put("LATEST", snapshotId + "\n");
	// 3. 旧版拉取方用的旧名字
	const putLegacy = store.putLegacy ?? ((name, body) => put(name, body, ARCHIVE_TIMEOUT_MS));
	await putLegacy("config.tar.gz", archive);
	await putLegacy("manifest.json", manifest);
	// 4. 远端只留当前 + 上一版：上一版记进 PREVIOUS，再往前那版删掉（尽力而为，失败不影响本次推送）
	if (prevId !== "" && prevId !== snapshotId) {
		const older = await getText("PREVIOUS").catch(() => "");
		const recorded = await put("PREVIOUS", prevId + "\n").then(() => true, () => false);
		if (recorded && older !== snapshotId && older !== prevId && isPlainId(older)) {
			for (const name of [archiveName(older), manifestName(older)]) await store.request("DELETE", name).catch(() => {});
		}
	}
}

async function pullVersioned(store) {
	const latest = await store.request("GET", "LATEST");
	if (!latest.ok) throw new Error(`远端没有 LATEST（HTTP ${latest.status}）`);
	const remoteId = (await latest.text()).trim();
	// 先找带版本号的文件；旧版推上去的远端只有旧名字，退回去读。S3 没有列举权限时，不存在的对象回的是 403
	let manifestFile = manifestName(remoteId);
	let response = isPlainId(remoteId) ? await store.request("GET", archiveName(remoteId), undefined, ARCHIVE_TIMEOUT_MS) : null;
	if (response === null || response.status === 404 || response.status === 403) {
		response = await store.request("GET", "config.tar.gz", undefined, ARCHIVE_TIMEOUT_MS);
		manifestFile = "manifest.json";
	}
	if (!response.ok) throw new Error(`读取远端快照包失败（HTTP ${response.status}）`);
	const archive = Buffer.from(await response.arrayBuffer());
	const manifestRes = await store.request("GET", manifestFile);
	const manifest = manifestRes.ok ? await manifestRes.text().then(JSON.parse).catch(() => null) : null;
	return { archive, manifest, remoteId };
}

async function webdavStore(config) {
	const base = await webdavBase(config);
	const headers = webdavHeaders(config);
	const request = (method, name, body, timeoutMs, extra = {}) =>
		fetchWithTimeout(`${base}/${name}`, { method, headers: { ...headers, ...(Buffer.isBuffer(body) ? { "Content-Type": "application/octet-stream" } : {}), ...extra }, body }, timeoutMs);
	/** 旧名字：先传到 .part，再 MOVE 覆盖；MOVE 不被支持就直接 PUT（只影响旧版读者，新版不读它们）。 */
	const putLegacy = async (name, body) => {
		const put = async (to) => {
			const response = await request("PUT", to, body, ARCHIVE_TIMEOUT_MS);
			if (!response.ok) throw new Error(`PUT ${to} → HTTP ${response.status}`);
		};
		await put(name + ".part");
		const moved = await request("MOVE", name + ".part", undefined, undefined, { Destination: `${base}/${name}`, Overwrite: "T" });
		if (moved.ok) return;
		await request("DELETE", name + ".part").catch(() => {});
		await put(name);
	};
	return { base, headers, request, putLegacy };
}

async function webdavPush(config, snapshotId) {
	const store = await webdavStore(config);
	await webdavEnsureDir(store.base, store.headers);
	await pushVersioned(store, snapshotId);
	return { channel: "webdav", snapshotId, pushed: true };
}

/**
 * 拉下来的包按清单逐条校验：清单里的快照 id 要与 LATEST 一致、包的字节数对得上，
 * 解包后每个条目都在清单里且字节数与 sha256 一致，清单里的条目一个不少。任何一项不过就不落盘。
 */
export async function verifyPulledArchive(archive, manifest, remoteId) {
	const fail = (why) => {
		throw new Error(`远端快照校验未通过，未落盘：${why}`);
	};
	if (manifest === null || typeof manifest !== "object" || !Array.isArray(manifest.files) || manifest.files.length === 0) fail("manifest.json 缺失或没有逐文件清单，无法校验");
	if (typeof manifest.id === "string" && remoteId !== "" && manifest.id !== remoteId) fail(`清单是 ${manifest.id}，LATEST 指的是 ${remoteId}（推送中途断过？）`);
	if (Number.isFinite(manifest.archiveBytes) && manifest.archiveBytes !== archive.length) fail(`包 ${archive.length} 字节，清单记的是 ${manifest.archiveBytes}`);
	let entries;
	try {
		entries = unpackTarGz(archive);
	} catch (error) {
		fail("包解不开：" + (error instanceof Error ? error.message : String(error)));
	}
	const listed = new Map(manifest.files.filter((f) => f && typeof f.rel === "string").map((f) => [f.rel, f]));
	const bad = [];
	for (const entry of entries) {
		const want = listed.get(entry.rel);
		if (want === undefined) {
			bad.push(`${entry.rel}（清单外）`);
			continue;
		}
		listed.delete(entry.rel);
		const sha = createHash("sha256").update(entry.data).digest("hex");
		if (want.bytes !== entry.data.length || want.sha !== sha) bad.push(`${entry.rel}（内容与清单不符）`);
	}
	for (const rel of listed.keys()) bad.push(`${rel}（包里缺）`);
	if (bad.length > 0) fail(`${bad.length} 条对不上：${bad.slice(0, 5).join("、")}${bad.length > 5 ? "…" : ""}`);
}

const webdavPull = async (config) => pullVersioned(await webdavStore(config));

// ── S3 通道 ───────────────────────────────────────────────────────────────

function encodeKey(key) {
	return String(key)
		.split("/")
		.map((part) => encodeURIComponent(part))
		.join("/");
}

function sha256Hex(input) {
	return createHash("sha256").update(input).digest("hex");
}

function hmac(key, data) {
	return createHmac("sha256", key).update(data).digest();
}

function s3Endpoint(config) {
	const endpoint = typeof config.endpoint === "string" ? config.endpoint.trim().replace(/\/+$/, "") : "";
	const bucket = typeof config.bucket === "string" ? config.bucket.trim() : "";
	if (endpoint === "" || bucket === "") throw new Error("S3 通道需要 endpoint 与 bucket");
	return { endpoint, bucket };
}

/**
 * 生成 SigV4 签名的请求头。
 * 只实现无 query 的 path-style 请求，够本插件用。
 */
function s3SignedHeaders(config, method, key, body, region) {
	const { endpoint, bucket } = s3Endpoint(config);
	const accessKey = String(config.accessKey ?? "");
	const secretKey = String(config.secretKey ?? "");
	if (accessKey === "" || secretKey === "") throw new Error("S3 通道需要 accessKey 与 secretKey");

	const url = new URL(`${endpoint}/${bucket}/${encodeKey(key)}`);
	const host = url.host;
	const path = url.pathname;
	const now = new Date();
	const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
	const dateStamp = amzDate.slice(0, 8);
	const payloadHash = sha256Hex(body ?? Buffer.alloc(0));

	const headers = {
		host,
		"x-amz-content-sha256": payloadHash,
		"x-amz-date": amzDate
	};
	const sortedKeys = Object.keys(headers).sort();
	const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join("");
	const signedHeaders = sortedKeys.join(";");
	const canonicalRequest = [method, path, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
	const scope = `${dateStamp}/${region}/s3/aws4_request`;
	const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
	const kDate = hmac("AWS4" + secretKey, dateStamp);
	const kRegion = hmac(kDate, region);
	const kService = hmac(kRegion, "s3");
	const kSigning = hmac(kService, "aws4_request");
	const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

	return {
		url: url.toString(),
		headers: {
			...headers,
			Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
		}
	};
}

const s3Store = (config) => ({
	request(method, name, body, timeoutMs) {
		const region = typeof config.region === "string" && config.region !== "" ? config.region : "us-east-1";
		const signed = s3SignedHeaders(config, method, name, body, region);
		return fetchWithTimeout(signed.url, { method, headers: signed.headers, body }, timeoutMs);
	}
});

async function s3Push(config, snapshotId) {
	await pushVersioned(s3Store(config), snapshotId);
	return { channel: "s3", snapshotId, pushed: true };
}

const s3Pull = (config) => pullVersioned(s3Store(config));

// ── 统一入口 ──────────────────────────────────────────────────────────────

/** 把一份本地快照推到当前通道。 */
export async function pushSnapshot(channel, config, snapshotId) {
	if (!CHANNELS.includes(channel)) throw new Error(`未知通道：${channel}`);
	// snapshotId 来自面板/工具入参，直接拼路径能被 `../` 带到外面（S-10）
	const safeId = assertSnapshotId(snapshotId);
	if (!(await pathExists(join(snapshotsDir(), safeId, "config.tar.gz")))) throw new Error(`快照不存在：${snapshotId}`);
	if (channel === "git") return gitPush(config, safeId);
	if (channel === "gist") return gistPush(config, safeId);
	if (channel === "webdav") return webdavPush(config, safeId);
	if (channel === "s3") return s3Push(config, safeId);
	throw new Error(`未知通道：${channel}`);
}

/** 从当前通道取回，落成一份本地快照（不写配置）。 */
export async function pullSnapshot(channel, config, label = "pulled") {
	if (!CHANNELS.includes(channel)) throw new Error(`未知通道：${channel}`);
	let result;
	if (channel === "git") result = await gitPull(config);
	else if (channel === "gist") result = await gistPull(config);
	else if (channel === "webdav") result = await webdavPull(config);
	else if (channel === "s3") result = await s3Pull(config);
	else throw new Error(`未知通道：${channel}`);

	await verifyPulledArchive(result.archive, result.manifest, result.remoteId ?? "");

	const id = newSnapshotId(label, "pulled");
	const dir = join(snapshotsDir(), id);
	await mkdir(dir, { recursive: true });
	await atomicWriteFile(join(dir, "config.tar.gz"), result.archive);
	const files = Array.isArray(result.manifest?.files) ? result.manifest.files : [];
	await atomicWriteFile(join(dir, "manifest.json"), JSON.stringify({ id, label, at: Date.now(), archiveBytes: result.archive.length, files, pulled: true }, null, 2), "utf8");
	return { channel, id, files: files.length, bytes: result.archive.length, remoteId: result.remoteId ?? "" };
}
