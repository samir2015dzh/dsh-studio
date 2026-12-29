/**
 * 快照 / 同步 / 备份包深度审查的回归测试。每条都对应一个真实会丢数据、泄凭据或误报成功的场景。
 * 全程用临时 home（HOME / USERPROFILE / DSH_HOME 一起换），不碰本机数据。
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

const made = [];
function home(tag) {
	const dir = mkdtempSync(join(tmpdir(), `dsh-verify-home-${tag}-`));
	made.push(dir);
	use(dir);
	mkdirSync(join(dir, ".dsh", "dsh-studio"), { recursive: true });
	return dir;
}
function use(dir) {
	delete process.env.DSH_STUDIO_HISTORY_DIR;
	Object.assign(process.env, { HOME: dir, USERPROFILE: dir, DSH_HOME: join(dir, ".dsh"), GIT_CONFIG_GLOBAL: join(dir, ".gitconfig") });
}
home("boot");
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const S = await import("../lib/snapshot.js");
const { redactYaml, fillYaml } = await import("../lib/redact-config.js");
const T = await import("../lib/tar.js");
const V = await import("../lib/versions.js");
const Sync = await import("../lib/sync.js");
const Src = await import("../lib/skillsrc.js");

const put = (file, data) => {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, typeof data === "object" && !Buffer.isBuffer(data) ? JSON.stringify(data, null, 2) : data);
	return file;
};
const read = (file) => readFileSync(file, "utf8");
const archiveOf = (id) => T.unpackTarGz(readFileSync(join(S.snapshotsDir(), id, "config.tar.gz")));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const posixOnly = { skip: process.platform === "win32" ? "依赖 POSIX 权限位 / 符号链接" : false };

const PATCH = `# 补丁
- id: ctx7
  insert:
    config:
      url: https://h.example/mcp?apiKey=QUERYSECRET1&a=1
      headers:
        Authorization: "Bearer HEADERSECRET1"
        X-Env: \${HOME}
      env: { GITHUB_TOKEN: ENVSECRET1, MODE: fast, API_KEY: \${API_KEY} }
      args: ["-y", "--api-key", "ARGSECRET1"]
- id: other
  insert:
    config:
      env:
        DB_PASSWORD: OTHERSECRET1
`;

test("cordis.patch.yml：凭据不进包，恢复逐字节补回，条目换序也不串号", async () => {
	const h = home("yml");
	const file = put(join(h, ".dsh", "cordis.patch.yml"), PATCH);
	put(join(h, ".dsh", "profiles", "desk", "cordis.patch.yml"), PATCH);
	const snap = await S.createSnapshot("yml");
	for (const e of archiveOf(snap.id)) assert.doesNotMatch(e.data.toString("latin1"), /SECRET1/, e.rel + " 带着明文凭据");
	const packed = archiveOf(snap.id).find((e) => e.rel === S.NEEDS_NEWER_PREFIX + "cordis.patch.yml");
	assert.ok(packed, "带占位符的补丁挂在旧版会跳过的前缀下");
	assert.match(packed.data.toString("utf8"), /API_KEY: \$\{API_KEY\} \}/, "环境变量引用原样保留");

	put(file, PATCH.replace("MODE: fast", "MODE: slow"));
	const r = await S.restoreSnapshot(snap.id);
	assert.equal(read(file), PATCH);
	assert.deepEqual(r.missingCredentials, []);

	const [head, other] = [PATCH.slice(0, PATCH.indexOf("- id: other")), PATCH.slice(PATCH.indexOf("- id: other"))];
	const swapped = "# 补丁\n" + other + head.slice(head.indexOf("- id"));
	assert.equal(fillYaml(redactYaml(PATCH).text, swapped), PATCH);

	rmSync(file);
	const bare = await S.restoreSnapshot(snap.id);
	assert.ok(bare.missingCredentials.some((m) => m.file === "cordis.patch.yml" && m.field.includes("Authorization")), "补不回的要报出来");
});

test("YAML 脱敏：CRLF、多行块、注释掉的旧密钥；认不出位置的整份排除", () => {
	const text = "a:\r\n  token: abc123xyz\r\n  key: |\r\n    -----BEGIN RSA PRIVATE KEY-----\r\n    zzz\r\n    -----END RSA PRIVATE KEY-----\r\n#  password: oldsecret\r\n  maxTokens: 4000\r\n";
	const r = redactYaml(text);
	assert.doesNotMatch(r.text, /abc123xyz|PRIVATE KEY|oldsecret/);
	assert.match(r.text, /maxTokens: 4000\r\n/);
	assert.equal(fillYaml(r.text, text), text);
});

test("恢复前保护快照必须装下将被覆盖的大文件，平时的大小上限不适用", async () => {
	const h = home("protect");
	const big = join(h, ".dsh", "skills", "s", "big.bin");
	put(join(h, ".dsh", "skills", "s", "SKILL.md"), "x");
	put(big, Buffer.alloc(2048, 1));
	await S.saveSchedule({ maxSkillFileBytes: 0 });
	const snap = await S.createSnapshot("one");
	put(big, Buffer.alloc(4096, 2));
	await S.saveSchedule({ maxSkillFileBytes: 1024 });
	const r = await S.restoreSnapshot(snap.id);
	const kept = archiveOf(r.preSnapshot).find((e) => e.rel === "skills/s/big.bin");
	assert.equal(kept?.data.length, 4096);
});

test("链接进技能目录的技能也要备份；绕圈的链接不跟，断链记下来", posixOnly, async () => {
	const h = home("link");
	put(join(h, "repo", "foo", "SKILL.md"), "linked");
	mkdirSync(join(h, ".dsh", "skills"), { recursive: true });
	symlinkSync(join(h, "repo", "foo"), join(h, ".dsh", "skills", "foo"));
	symlinkSync(join(h, ".dsh"), join(h, ".dsh", "skills", "loop"));
	symlinkSync(join(h, "gone"), join(h, ".dsh", "skills", "dead"));
	const snap = await S.createSnapshot("link");
	assert.deepEqual(snap.files.map((f) => f.rel).filter((r) => r.startsWith("skills/")), ["skills/foo/SKILL.md"]);
	assert.ok(snap.skipped.some((s) => s.path === "skills/dead"));
	put(join(h, "repo", "foo", "SKILL.md"), "changed");
	await S.restoreSnapshot(snap.id);
	assert.equal(read(join(h, "repo", "foo", "SKILL.md")), "linked");
	assert.ok(lstatSync(join(h, ".dsh", "skills", "foo")).isSymbolicLink(), "恢复不把链接换成拷贝");
});

test("大技能只在远端真拉得回来时才只记链接；仓库地址里的口令不进包", async () => {
	const h = home("extern");
	const mk = (name, remote, pushed) => {
		const dir = join(h, ".dsh", "skills", name);
		put(join(dir, "SKILL.md"), name);
		for (let i = 0; i < 6; i += 1) put(join(dir, `a${i}.bin`), Buffer.alloc(1024 * 1024, i));
		git(dir, "init", "-q");
		git(dir, "add", ".");
		git(dir, "commit", "-qm", "x");
		git(dir, "remote", "add", "origin", remote);
		if (pushed) git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
	};
	mk("ok", "https://user:tok_SECRET@github.com/o/ok.git", true);
	mk("unpushed", "https://github.com/o/unpushed.git", false);
	mk("ssh", "git@gitlab.example:o/ssh.git", true);
	const snap = await S.createSnapshot("extern");
	const entries = archiveOf(snap.id);
	const has = (name) => entries.some((e) => e.rel === `skills/${name}/SKILL.md`);
	assert.deepEqual([has("ok"), has("unpushed"), has("ssh")], [false, true, true]);
	const note = entries.find((e) => e.rel === S.EXTERNAL_SKILLS_NOTE).data.toString("utf8");
	assert.doesNotMatch(note, /tok_SECRET/);
	assert.deepEqual(snap.external.map((e) => e.name), ["ok"]);
});

test("有文件没写进去时 ok=false；可执行位跟着恢复；标签里的 .. 不再造出打不开的快照", posixOnly, async () => {
	const h = home("misc");
	const run = put(join(h, ".dsh", "skills", "s", "run.sh"), "#!/bin/sh\n");
	put(join(h, ".dsh", "skills", "blocked", "x"), "1");
	execFileSync("chmod", ["755", run]);
	const snap = await S.createSnapshot("before..after");
	rmSync(join(h, ".dsh", "skills"), { recursive: true });
	put(join(h, ".dsh", "skills", "blocked"), "占着目录名的文件");
	const r = await S.restoreSnapshot(snap.id);
	assert.equal(r.ok, false);
	assert.deepEqual(r.failed.map((f) => f.rel), ["skills/blocked/x"]);
	assert.equal(statSync(run).mode & 0o777, 0o755);
	const manual = await S.createSnapshot("scheduled");
	assert.equal(manual.label, "manual-scheduled", "手动快照不能被自动清理当成自己的");
	await S.deleteSnapshot(snap.id);
});

test("路径重映射只换完整路径段；非 UTF-8 文件一个字节不动", () => {
	const map = [{ from: "/home/sam", to: "/home/x" }];
	assert.equal(S.remapText(Buffer.from('{"a":"/home/samuel/x","b":"/home/sam/y"}'), map).data.toString(), '{"a":"/home/samuel/x","b":"/home/x/y"}');
	const gbk = Buffer.concat([Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), Buffer.from(" /home/sam/a")]);
	assert.ok(S.remapText(gbk, map).data.equals(gbk));
});

test("tar：PAX 长路径、GNU 长路径、可执行位，同步与流式读法一致", posixOnly, async () => {
	const h = home("tar");
	const long = "目录".repeat(20) + "/" + "名".repeat(60) + ".md";
	put(join(h, "t", long), "正文");
	for (const format of ["pax", "gnu"]) {
		const file = join(h, format + ".tgz");
		execFileSync("tar", ["--format=" + format, "-czf", file, "-C", join(h, "t"), "目录".repeat(20)]);
		const list = T.unpackTarGz(readFileSync(file));
		assert.deepEqual(list.map((e) => [e.rel, e.data.toString()]), [[long, "正文"]]);
		const streamed = [];
		await T.forEachTarGzEntry(file, (e) => void streamed.push(e));
		assert.deepEqual(streamed, list);
	}
});

test("版本日志读不出时保留任务必须停下，不能把对象全删了", async () => {
	const h = home("retention");
	const file = put(join(h, ".dsh", "skills", "k", "SKILL.md"), "v1");
	await V.versionedSkillWrite(file, { action: "edit" }, async () => writeFileSync(file, "v2"));
	const root = join(h, ".dsh-studio", "history");
	const count = () => readdirSync(join(root, "objects"), { recursive: true }).filter((f) => String(f).endsWith(".gz")).length;
	const before = count();
	assert.ok(before >= 2);
	rmSync(join(root, "versions.jsonl"));
	mkdirSync(join(root, "versions.jsonl")); // 读它必抛 EISDIR
	await assert.rejects(V.applyVersionRetention({ graceMs: 0 }));
	assert.equal(count(), before);
});

test("别的机器并进来的版本不当成本机的上一版", async () => {
	const h = home("fork");
	const { mergeVersionLogText } = await import("../lib/history-paths.js");
	const file = put(join(h, ".dsh", "skills", "k", "SKILL.md"), "base");
	const edit = (text) => V.versionedSkillWrite(file, { action: "edit" }, async () => writeFileSync(file, text));
	await edit("mine");
	const log = join(h, ".dsh-studio", "history", "versions.jsonl");
	const mine = (await V.readVersionRecords()).at(-1);
	const sha = V.skillKeyOf(dirname(file));
	const theirs = { ...mine, id: "v29990101T000000000Z-ffffff", at: "2999-01-01T00:00:00.000Z", state: { exists: true, kind: "dir", files: { "SKILL.md": { sha: "f".repeat(64), size: 1, stored: false } } } };
	writeFileSync(log, mergeVersionLogText(JSON.stringify(theirs), read(log)));
	await edit("mine 2");
	const last = (await V.readVersionRecords()).filter((r) => r.key === sha && r.imported !== true).at(-1);
	assert.equal(last.parent, mine.id, "接在本机自己的上一版后面，而不是对方那版");
});

test("git 同步：换了仓库地址就推到新仓库；上次没推成的重试会真推；用户自己的仓库不动", async () => {
	const h = home("git");
	put(join(h, ".dsh", "AGENTS.md"), "a");
	const bare = (name) => {
		const dir = join(h, name);
		execFileSync("git", ["init", "-q", "--bare", dir]);
		return dir;
	};
	const [a, b] = [bare("a.git"), bare("b.git")];
	const s1 = await S.createSnapshot("one");
	await Sync.pushSnapshot("git", { remote: a }, s1.id);
	const s2 = await S.createSnapshot("two");
	await Sync.pushSnapshot("git", { remote: b }, s2.id);
	assert.equal((await Sync.pullSnapshot("git", { remote: b })).remoteId, s2.id);
	assert.match(git(a, "log", "-1", "--format=%s", "--all"), new RegExp(s1.id), "旧仓库停在旧快照");

	const hook = put(join(b, "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n");
	execFileSync("chmod", ["755", hook]);
	const s3 = await S.createSnapshot("three");
	await assert.rejects(Sync.pushSnapshot("git", { remote: b }, s3.id));
	rmSync(hook);
	assert.equal((await Sync.pushSnapshot("git", { remote: b }, s3.id)).pushed, true);
	assert.equal((await Sync.pullSnapshot("git", { remote: b })).remoteId, s3.id);

	const mine = join(h, "dotfiles");
	execFileSync("git", ["clone", "-q", b, mine], { stdio: "ignore" });
	put(join(mine, "note.txt"), "private");
	git(mine, "add", "note.txt");
	git(mine, "commit", "-qm", "my work");
	await assert.rejects(Sync.pushSnapshot("git", { remote: b, workDir: mine }, s3.id), /没推送的提交/);
	assert.equal(git(mine, "log", "-1", "--format=%s"), "my work");
	await assert.rejects(Sync.pushSnapshot("git", { remote: a, workDir: mine }, s3.id), /不一致/);
});

test("S3 推到一半断掉，远端上一版仍能完整拉回", async () => {
	const h = home("s3");
	put(join(h, ".dsh", "AGENTS.md"), "a");
	const store = new Map();
	let budget = Infinity;
	const real = globalThis.fetch;
	globalThis.fetch = async (url, init = {}) => {
		const key = new URL(url).pathname;
		if (init.method === "PUT") {
			if (budget-- <= 0) throw new TypeError("fetch failed");
			store.set(key, Buffer.from(init.body));
			return new Response("");
		}
		if (init.method === "DELETE") return new Response(String(store.delete(key)));
		return store.has(key) ? new Response(store.get(key)) : new Response("", { status: 404 });
	};
	try {
		const cfg = { endpoint: "http://s3.local", bucket: "b", accessKey: "a", secretKey: "s" };
		const one = await S.createSnapshot("one");
		await Sync.pushSnapshot("s3", cfg, one.id);
		const two = await S.createSnapshot("two");
		budget = 1;
		await assert.rejects(Sync.pushSnapshot("s3", cfg, two.id));
		assert.equal((await Sync.pullSnapshot("s3", cfg)).remoteId, one.id);
		budget = Infinity;
		await Sync.pushSnapshot("s3", cfg, two.id);
		const three = await S.createSnapshot("three");
		await Sync.pushSnapshot("s3", cfg, three.id);
		assert.equal((await Sync.pullSnapshot("s3", cfg)).remoteId, three.id);
		assert.ok(![...store.keys()].some((k) => k.includes(one.id)), "远端只留最近两版");
	} finally {
		globalThis.fetch = real;
	}
});

test("Gist 新建后记住 gistId；并发改同步配置不丢字段", async () => {
	const h = home("gist");
	put(join(h, ".dsh", "AGENTS.md"), "a");
	const snap = await S.createSnapshot("g");
	const real = globalThis.fetch;
	globalThis.fetch = async () => Response.json({ id: "g1" });
	try {
		await Sync.saveSync({ gist: { token: "t" } });
		await Sync.pushSnapshot("gist", { token: "t" }, snap.id);
	} finally {
		globalThis.fetch = real;
	}
	assert.equal((await Sync.loadSync()).gist.gistId, "g1");
	await Promise.all([Sync.saveSync({ webdav: { url: "https://x" } }), Sync.saveSync({ s3: { bucket: "b" } })]);
	const now = await Sync.loadSync();
	assert.deepEqual([now.webdav.url, now.s3.bucket, now.gist.gistId], ["https://x", "b", "g1"]);
});

test("技能来源锁 / 定时备份配置坏了：拒绝写，不拿空表盖掉", async () => {
	const h = home("corrupt");
	const lock = put(join(h, ".dsh", "dsh-studio", "skill-lock.json"), '{"a": {"source": "x"} "b": 1}');
	assert.deepEqual(await Src.loadLock(), {});
	const pkg = join(h, "p.tar.gz");
	writeFileSync(pkg, T.packTarGz([{ rel: "k/SKILL.md", data: Buffer.from("---\nname: k\n---\n") }]));
	await assert.rejects(Src.importSkill({ source: pkg, targetDir: join(h, "skills") }), /无法解析/);
	assert.match(read(lock), /"b": 1/);
	put(join(h, ".dsh", "dsh-studio", "snapshot.json"), '{"enabled": true,}');
	assert.match((await S.loadSchedule()).lastError, /语法错误/);
	await assert.rejects(S.saveSchedule({ keep: 3 }), /语法错误/);
});

test("单文件技能导出的包能导回来", async () => {
	const h = home("loose");
	const pkg = join(h, "loose.tar.gz");
	writeFileSync(pkg, T.packTarGz([{ rel: "my-note.md", data: Buffer.from("---\ndescription: d\n---\n正文\n") }]));
	const r = await Src.importSkill({ source: pkg, targetDir: join(h, "skills") });
	assert.equal(r.name, "my-note");
	assert.ok(existsSync(join(h, "skills", "my-note", "SKILL.md")));
});

test("上游版本：标签取标签的 commit，不退回 HEAD；钉死的 commit 不报有新版", async () => {
	const h = home("tag");
	const { lsRemoteSha } = await import("../lib/upstream.js");
	const repo = join(h, "r");
	mkdirSync(repo);
	git(repo, "init", "-q");
	git(repo, "commit", "-q", "--allow-empty", "-m", "1");
	const first = git(repo, "rev-parse", "HEAD");
	git(repo, "tag", "-a", "v1", "-m", "v1");
	git(repo, "commit", "-q", "--allow-empty", "-m", "2");
	assert.equal(await lsRemoteSha(repo, "v1"), first);
	assert.equal(await lsRemoteSha(repo, first), first);
	assert.equal(await lsRemoteSha(repo, ""), git(repo, "rev-parse", "HEAD"));
});
