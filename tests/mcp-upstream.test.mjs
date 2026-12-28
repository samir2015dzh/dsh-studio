/**
 * mcp_update_check 的来源判定与版本比对（lib/mcp-upstream.js）。
 *
 * 全本地：npm registry 与 git ls-remote 都注入 stub，不联网；唯一真跑的是本地
 * git init/commit 造的临时仓库（那是被测逻辑要读的东西本身）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkServerUpdates, probeServerSource } from "../lib/mcp-upstream.js";

const tmp = (name) => mkdtempSync(path.join(os.tmpdir(), "dsh-studio-" + name + "-"));
const json = (file, value) => {
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, JSON.stringify(value));
};

/** 造一个装了 npm 包的 node_modules 树 */
function npmFixture(root, pkg, version) {
	json(path.join(root, "node_modules", pkg, "package.json"), { name: pkg, version });
	return path.join(root, "node_modules", pkg, "bin", "cli.mjs");
}

/** 造一个真有 origin 与 HEAD 的本地仓库 */
function gitFixture(root) {
	mkdirSync(root, { recursive: true });
	const git = (...args) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
	git("init", "-q");
	git("config", "user.email", "test@example.com");
	git("config", "user.name", "test");
	writeFileSync(path.join(root, "README.md"), "x\n");
	git("add", ".");
	git("commit", "-qm", "init");
	git("remote", "add", "origin", "https://github.com/example/app.git");
	return root;
}

const stubFetch = (version) => async () => new Response(JSON.stringify({ version }), { status: 200, headers: { "content-type": "application/json" } });
const stub404 = async () => new Response("{}", { status: 404 });

test("npm 型：node_modules/<pkg> 定源，比 registry latest", async () => {
	const root = tmp("npm");
	const entry = { name: "pkg-server", transport: "stdio", command: process.execPath, args: [npmFixture(root, "rea-agents", "6.8.0")] };
	const probe = probeServerSource(entry);
	assert.equal(probe.via, "npm");
	assert.equal(probe.pkg, "rea-agents");
	assert.equal(probe.localVersion, "6.8.0");

	const behind = await checkServerUpdates([entry], { fetchImpl: stubFetch("6.9.0"), lsRemote: async () => assert.fail("npm 型不该走 git") });
	assert.equal(behind[0].status, "behind");
	assert.equal(behind[0].remoteVersion, "6.9.0");

	const latest = await checkServerUpdates([entry], { fetchImpl: stubFetch("6.8.0"), lsRemote: async () => "" });
	assert.equal(latest[0].status, "latest");

	const unpublished = await checkServerUpdates([entry], { fetchImpl: stub404, lsRemote: async () => "" });
	assert.equal(unpublished[0].status, "unknown-source");
	assert.match(unpublished[0].note, /npm 上没有这个包/);
	rmSync(root, { recursive: true, force: true });
});

test("npm 型：scoped 包名与 pnpm 布局都能定源", () => {
	const root = tmp("scoped");
	const entry = { name: "s", transport: "stdio", command: process.execPath, args: [npmFixture(root, "@scope/tool", "1.2.3")] };
	const probe = probeServerSource(entry);
	assert.equal(probe.pkg, "@scope/tool");
	assert.equal(probe.localVersion, "1.2.3");
	rmSync(root, { recursive: true, force: true });
});

test("git 型：cwd 的 .git origin 与 HEAD 被读出来，sha 不同即有新版", async () => {
	const root = tmp("git");
	gitFixture(root);
	const entry = { name: "git-server", transport: "stdio", command: process.execPath, args: [path.join(root, "srv.mjs")], cwd: root };
	const probe = probeServerSource(entry);
	assert.equal(probe.via, "git");
	assert.equal(probe.dir, root);

	const remote = "a".repeat(40);
	const behind = await checkServerUpdates([entry], { fetchImpl: async () => assert.fail("git 型不该走 registry"), lsRemote: async (repo, ref) => {
		assert.equal(repo, "https://github.com/example/app");
		assert.equal(ref, "");
		return remote;
	} });
	assert.equal(behind[0].status, "behind");
	assert.equal(behind[0].source, "https://github.com/example/app");
	assert.equal(behind[0].remoteVersion, "aaaaaaa");

	// 本地 HEAD 与远端一致 → 最新
	const local = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
	const latest = await checkServerUpdates([entry], { fetchImpl: async () => assert.fail(), lsRemote: async () => local });
	assert.equal(latest[0].status, "latest");
	rmSync(root, { recursive: true, force: true });
});

test("notes 型：备注里的 owner/repo@sha 定源，短 sha 用前缀比", async () => {
	const entry = {
		name: "launcher",
		transport: "stdio",
		command: process.execPath,
		args: [path.join(os.tmpdir(), "does-not-exist", "launcher.cjs")],
		notes: "GitHub Fanqi89/dsh-craft-anything@e5abcb2 的启动定义（inline launcher）"
	};
	const probe = probeServerSource(entry);
	assert.equal(probe.via, "notes");
	assert.equal(probe.repo, "https://github.com/Fanqi89/dsh-craft-anything");
	assert.equal(probe.localSha, "e5abcb2");

	const same = await checkServerUpdates([entry], { fetchImpl: async () => assert.fail(), lsRemote: async () => "e5abcb2" + "0".repeat(33) });
	assert.equal(same[0].status, "latest");

	const behind = await checkServerUpdates([entry], { fetchImpl: async () => assert.fail(), lsRemote: async () => "668cb2d" + "0".repeat(33) });
	assert.equal(behind[0].status, "behind");
	assert.equal(behind[0].remoteVersion, "668cb2d");
});

test("备注里没有仓库线索的本地目录落 unknown-source，不当成 repo 误判", () => {
	const root = tmp("local");
	const entry = {
		name: "baimiao",
		transport: "stdio",
		command: process.execPath,
		args: ["mcp/local-mcp.mjs"],
		cwd: root,
		notes: "本地工具箱：PDF/Office/图片/GIF/视频处理 + 云端 OCR"
	};
	assert.equal(probeServerSource(entry), null);
	rmSync(root, { recursive: true, force: true });
});

test("远程 HTTP 端点落 unknown-source 并说明原因", async () => {
	const entries = [{ name: "remote", transport: "streamable-http", url: "https://example.com/mcp" }];
	const results = await checkServerUpdates(entries, { fetchImpl: async () => assert.fail(), lsRemote: async () => assert.fail() });
	assert.equal(results[0].status, "unknown-source");
	assert.match(results[0].note, /远程 HTTP/);
});

test("单个失败不中断全量，失败项带原因", async () => {
	const root = tmp("mixed");
	const gitRoot = gitFixture(root);
	const okEntry = { name: "ok-git", transport: "stdio", command: process.execPath, args: [path.join(gitRoot, "a.mjs")], cwd: gitRoot };
	const badEntry = { name: "bad-git", transport: "stdio", command: process.execPath, args: [path.join(os.tmpdir(), "nope", "b.mjs")], notes: "see example-org/example-repo@1234567" };
	const entries = [okEntry, badEntry, { name: "http", transport: "streamable-http", url: "https://example.com/mcp" }];
	const results = await checkServerUpdates(entries, {
		fetchImpl: async () => assert.fail(),
		lsRemote: async (repo) => {
			if (repo.includes("example-repo")) throw new Error("ls-remote 超时");
			return "b".repeat(40);
		}
	});
	assert.equal(results.length, 3);
	assert.equal(results.find((r) => r.name === "ok-git").status, "behind");
	assert.equal(results.find((r) => r.name === "bad-git").status, "failed");
	assert.match(results.find((r) => r.name === "bad-git").note, /ls-remote 超时/);
	assert.equal(results.find((r) => r.name === "http").status, "unknown-source");
	rmSync(root, { recursive: true, force: true });
});

// ---- monorepo 子目录
const TREE = "https://github.com/example-org/plugins/tree/main/plugins/toolbox";
const copied = (root, notes, manifest = { name: "toolbox", version: "0.6.0" }) => {
	if (manifest !== null) json(path.join(root, "package.json"), manifest);
	return { name: "toolbox", transport: "stdio", command: process.execPath, args: ["mcp/local-mcp.mjs"], cwd: root, notes };
};
const noGit = async () => assert.fail("子目录型不该走整仓 ls-remote");
/** 按网址回应，并记下请求过的网址 */
const router = (route) => {
	const urls = [];
	const fetchImpl = async (url) => {
		urls.push(String(url));
		const { status = 200, body = {} } = route(new URL(String(url)));
		return new Response(JSON.stringify(body), { status });
	};
	return { urls, fetchImpl };
};

test("subdir 型：没有 .git 的拷贝目录，按备注里的子目录网址比 package.json 版本", async (t) => {
	const root = tmp("subdir");
	t.after(() => rmSync(root, { recursive: true, force: true }));
	for (const notes of [`工具箱（移植自 ${TREE}）：PDF/Office 处理`, `上游：${TREE}/。`, `${TREE}?tab=readme`]) {
		const probe = probeServerSource(copied(root, notes));
		assert.deepEqual(
			[probe.via, probe.repo, probe.ref, probe.subPath, probe.localVersion],
			["subdir", "https://github.com/example-org/plugins", "main", "plugins/toolbox", "0.6.0"],
			notes
		);
	}
	const run = async (version) => {
		const r = router(() => ({ body: { name: "toolbox", version } }));
		const [res] = await checkServerUpdates([copied(root, TREE)], { fetchImpl: r.fetchImpl, lsRemote: noGit });
		assert.deepEqual(r.urls, ["https://raw.githubusercontent.com/example-org/plugins/main/plugins/toolbox/package.json"]);
		return res;
	};
	const behind = await run("0.6.5");
	assert.deepEqual([behind.status, behind.localVersion, behind.remoteVersion, behind.source, behind.note], ["behind", "0.6.0", "0.6.5", TREE, ""]);
	assert.equal((await run("0.6.0")).status, "latest");
});

test("subdir 型：网址里写 commit 就比该子目录的最后一次提交，别的子目录有提交不误报", async (t) => {
	const root = tmp("subdir-sha");
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const entry = copied(root, TREE.replace("/main/", "/8ca19fb/"));
	const check = async (atPinned, atHead) => {
		const r = router((url) => ({ body: [{ sha: url.searchParams.get("sha") === "8ca19fb" ? atPinned : atHead }] }));
		const [res] = await checkServerUpdates([entry], { fetchImpl: r.fetchImpl, lsRemote: noGit });
		assert.equal(r.urls.length, 2);
		assert.ok(r.urls.every((u) => u.includes("/repos/example-org/plugins/commits?path=plugins%2Ftoolbox")), r.urls.join());
		return res;
	};
	const a = "a".repeat(40);
	const b = "b".repeat(40);
	assert.equal((await check(a, a)).status, "latest", "整仓 HEAD 变了但子目录没动");
	const behind = await check(a, b);
	assert.deepEqual([behind.status, behind.localVersion, behind.remoteVersion], ["behind", "aaaaaaa", "bbbbbbb"]);
});

test("subdir 型：判定先后——npm 优先；有 .git 时子目录优先，没版本可比才退回整仓", (t) => {
	const root = tmp("subdir-order");
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const npm = { ...copied(path.join(root, "npm"), TREE), args: [npmFixture(root, "toolbox-npm", "1.0.0")] };
	assert.equal(probeServerSource(npm).via, "npm");
	const repo = gitFixture(path.join(root, "clone"));
	assert.equal(probeServerSource(copied(repo, TREE, null)).via, "git");
	assert.equal(probeServerSource(copied(repo, TREE)).via, "subdir");
	assert.equal(probeServerSource(copied(path.join(root, "bad"), TREE + "/../../etc"))?.via, "notes", "带 .. 的路径不当子目录用");
});

test("subdir 型：查不到时说清原因，不报「有新版」", async (t) => {
	const root = tmp("subdir-err");
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const check = async (entry, route) => (await checkServerUpdates([entry], { fetchImpl: router(route).fetchImpl, lsRemote: noGit }))[0];
	const main = copied(root, TREE);
	const pinned = copied(root, TREE.replace("/main/", "/8ca19fb/"));

	const missing = await check(main, () => ({ status: 404 }));
	assert.equal(missing.status, "unknown-source");
	assert.match(missing.note, /读不到该子目录/);
	const limited = await check(pinned, () => ({ status: 403 }));
	assert.equal(limited.status, "failed");
	assert.match(limited.note, /限流/);
	assert.equal(limited.localVersion, "8ca19fb");
	const gone = await check(pinned, () => ({ body: [] }));
	assert.equal(gone.status, "unknown-source");
	assert.match(gone.note, /没有这个子目录/);
	const renamed = await check(main, () => ({ body: { name: "other", version: "0.6.5" } }));
	assert.equal(renamed.status, "behind");
	assert.match(renamed.note, /包名不同/);
	const bare = await check(copied(path.join(root, "x"), TREE, { name: "toolbox" }), () => assert.fail("没有本地版本就不必联网"));
	assert.equal(bare.status, "unknown-source");
});
