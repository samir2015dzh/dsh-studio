/**
 * 审计与真机快照 EPERM 缺陷回归测试（2026-11-30）。
 * 全程在独立临时 HOME 下运行，不触碰真机目录。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateJsonSchemaValue } from "@deepseek-ai/dsh-tools";

const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const modUrl = (rel) => pathToFileURL(join(pluginRoot, rel)).href;

const fakeHome = mkdtempSync(join(tmpdir(), "dsh-audit-fixes-"));
process.env.HOME = fakeHome;
process.env.USERPROFILE = fakeHome;
process.env.DSH_HOME = join(fakeHome, ".dsh");
process.env.DSH_AGENTS_HOME = join(fakeHome, ".agents");
process.env.DSH_STUDIO_HISTORY_DIR = join(fakeHome, ".dsh-studio", "history");
process.env.DSH_STUDIO_TELEMETRY_DIR = join(fakeHome, ".dsh-studio", "telemetry");
process.env.DSH_STUDIO_OPTIMIZER_DIR = join(fakeHome, ".dsh-studio", "optimizer");
process.env.DSH_STUDIO_GOVERNANCE_DIR = join(fakeHome, ".dsh-studio", "governance");

const { isInside } = await import(modUrl("lib/paths.js"));
const { REDACTED, hasEmbeddedSecret } = await import(modUrl("lib/redact.js"));
const { parseMcpRows } = await import(modUrl("lib/profile-mcp.js"));
const { collectFiles, createSnapshot, restoreSnapshot, remapText, redactCredentials, mergeRedacted, snapshotsDir } = await import(modUrl("lib/snapshot.js"));
const { createStudioBackup } = await import(modUrl("lib/studio-backup.js"));
const { captureSkillState } = await import(modUrl("lib/versions.js"));
const { pushSnapshot, pullSnapshot } = await import(modUrl("lib/sync.js"));
const { McpStore } = await import(modUrl("lib/mcp.js"));
const { buildEvolutionTools } = await import(modUrl("lib/evolution-tools.js"));
const { skillmgrUpdateApplyTool } = await import(modUrl("lib/skill-tools.js"));
const { parseSkillFile, invalidateScanCache } = await import(modUrl("lib/scanner.js"));
const { classifyChange } = await import(modUrl("lib/optimizer-classify.js"));
const { OPTIMIZER_DEFAULTS } = await import(modUrl("lib/optimizer-config.js"));
const { effectiveRedlines } = await import(modUrl("lib/skill-redlines.js"));
const { createOptimizer } = await import(modUrl("lib/optimizer.js"));
const { createGovernance } = await import(modUrl("lib/governance.js"));
const { buildGovernanceRoutes, GOVERNANCE_API } = await import(modUrl("lib/governance-tools.js"));
const { createDistill } = await import(modUrl("lib/distill.js"));
const { configureTelemetry } = await import(modUrl("lib/telemetry.js"));
const { pruneEvolutionStore } = await import(modUrl("lib/store-retention.js"));

const lockedFiles = [];
function denyRead(file) {
	if (process.platform === "win32") {
		const user = process.env.USERNAME || "Everyone";
		execFileSync("icacls", [file, "/inheritance:r", "/deny", `${user}:(R)`], { stdio: "ignore" });
		lockedFiles.push({ file, user });
	} else {
		chmodSync(file, 0o000);
		lockedFiles.push({ file, user: null });
	}
}
function restoreReadAll() {
	for (const item of lockedFiles.splice(0)) {
		try {
			if (process.platform === "win32") {
				execFileSync("icacls", [item.file, "/reset"], { stdio: "ignore" });
			} else {
				chmodSync(item.file, 0o644);
			}
		} catch {
			/* ignore */
		}
	}
}

function makeTarEntry(relPath, contentBuf) {
	const header = Buffer.alloc(512, 0);
	Buffer.from(relPath, "utf8").copy(header, 0, 0, 100);
	Buffer.from("0000644\0", "ascii").copy(header, 100);
	Buffer.from("0000000\0", "ascii").copy(header, 108);
	Buffer.from("0000000\0", "ascii").copy(header, 116);
	Buffer.from(contentBuf.length.toString(8).padStart(11, "0") + "\0", "ascii").copy(header, 124);
	Buffer.from(Math.floor(Date.now() / 1000).toString(8).padStart(11, "0") + "\0", "ascii").copy(header, 136);
	header.fill(0x20, 148, 156);
	header[156] = "0".charCodeAt(0);
	Buffer.from("ustar\0", "ascii").copy(header, 257);
	Buffer.from("00", "ascii").copy(header, 263);
	let sum = 0;
	for (let i = 0; i < 512; i++) sum += header[i];
	Buffer.from(sum.toString(8).padStart(6, "0") + "\0 ", "ascii").copy(header, 148);
	const pad = (512 - (contentBuf.length % 512)) % 512;
	return Buffer.concat([header, contentBuf, Buffer.alloc(pad, 0)]);
}

test.after(() => {
	restoreReadAll();
	rmSync(fakeHome, { recursive: true, force: true });
});

test("[1] isInside Windows 大小写根相等与越界防护", () => {
	const root = join(fakeHome, "CaseCheck");
	if (process.platform === "win32") {
		assert.equal(isInside(root.toUpperCase(), root.toLowerCase()), true);
	}
	assert.equal(isInside(root, root), true);
	assert.equal(isInside(root, join(root, "..", "other")), false);
});

test("[2] 快照 / 全量包 / 版本捕获：跳过 vendor/python 等内嵌运行时，遇到 EPERM 文件优雅降级不崩", async () => {
	const dshStudioDir = join(fakeHome, ".dsh", "dsh-studio");
	const extSkills = join(fakeHome, ".agents", "skills");
	const dshSkills = join(fakeHome, ".dsh", "skills");
	mkdirSync(dshStudioDir, { recursive: true });
	mkdirSync(extSkills, { recursive: true });
	mkdirSync(dshSkills, { recursive: true });
	writeFileSync(join(dshStudioDir, "extractor.json"), JSON.stringify({ agentSkillDir: extSkills }, null, 2) + "\n");

	const audioSkill = join(extSkills, "audio-to-doc");
	mkdirSync(join(audioSkill, "vendor", "python", "Lib", "site-packages"), { recursive: true });
	mkdirSync(join(audioSkill, ".venv", "lib"), { recursive: true });
	mkdirSync(join(audioSkill, "__pycache__"), { recursive: true });
	writeFileSync(join(audioSkill, "SKILL.md"), "---\nname: audio-to-doc\ndescription: 录音转文档\n---\n# 正文\n");
	writeFileSync(join(audioSkill, "vendor", "python", "Lib", "site-packages", "typing_extensions.py"), "# embedded python\n");
	writeFileSync(join(audioSkill, ".venv", "lib", "pkg.py"), "# venv\n");
	writeFileSync(join(audioSkill, "__pycache__", "mod.pyc"), "pyc");

	const lockedFile = join(audioSkill, "unreadable-secret.txt");
	writeFileSync(lockedFile, "cannot read me\n");
	denyRead(lockedFile);

	try {
		const collected = await collectFiles();
		const rels = collected.map((f) => f.rel);
		assert.ok(rels.some((r) => r.endsWith("audio-to-doc/SKILL.md")));
		assert.ok(!rels.some((r) => r.includes("vendor/python")), "vendor/python 不进快照");
		assert.ok(!rels.some((r) => r.includes(".venv")), ".venv 不进快照");
		assert.ok(!rels.some((r) => r.includes("__pycache__")), "__pycache__ 不进快照");

		const snap = await createSnapshot("eperm-resilience");
		assert.ok(snap.files.some((f) => f.rel.endsWith("audio-to-doc/SKILL.md")));
		assert.ok(!snap.files.some((f) => f.rel.endsWith("unreadable-secret.txt")), "不可读文件被跳过且不卡死打包");
		assert.ok(snap.excluded.some((e) => e.file.endsWith("unreadable-secret.txt")));

		const sb = createStudioBackup();
		const pkg = await sb.exportPackage({ label: "eperm-pkg" });
		assert.ok(pkg.id.startsWith("studio-"));
		assert.ok(pkg.skippedFiles.some((s) => s.path.endsWith("unreadable-secret.txt")));
		const ver = await sb.verify({ id: pkg.id });
		assert.equal(ver.ok, true, (ver.errors || []).join("; "));

		const verState = await captureSkillState(audioSkill);
		assert.equal(verState.exists, true);
		assert.ok(Object.hasOwn(verState.files, "SKILL.md"));
		assert.ok(!Object.keys(verState.files).some((k) => k.includes("vendor/python")));
		assert.ok(!Object.hasOwn(verState.files, "unreadable-secret.txt"));
	} finally {
		restoreReadAll();
	}
});

test("[3] remapText 单趟替换不叠词 + JSON 反斜杠合法转义；反斜杠 tar 条目仍走凭据回填", async () => {
	const plain = Buffer.from("path=C:/Users/ann/work and C:\\Users\\ann\\bin\n", "utf8");
	const remappedPlain = remapText(plain, [{ from: "C:/Users/ann", to: "C:/Users/anna" }, { from: "C:\\Users\\ann", to: "C:\\Users\\anna" }]);
	assert.equal(remappedPlain.changed, true);
	assert.equal(remappedPlain.data.toString("utf8"), "path=C:/Users/anna/work and C:\\Users\\anna\\bin\n");

	const jsonBuf = Buffer.from(JSON.stringify({ agentSkillDir: "C:/Users/ann/.agents/skills", winDir: "C:\\Users\\ann\\.dsh" }, null, 2), "utf8");
	const remappedJson = remapText(jsonBuf, [{ from: "C:/Users/ann", to: "C:\\Users\\anna" }, { from: "C:\\Users\\ann", to: "C:\\Users\\anna" }]);
	assert.equal(remappedJson.changed, true);
	const parsed = JSON.parse(remappedJson.data.toString("utf8"));
	assert.equal(parsed.agentSkillDir, "C:\\Users\\anna/.agents/skills");
	assert.equal(parsed.winDir, "C:\\Users\\anna\\.dsh");

	// 构造含 Windows 反斜杠路径 dsh-studio\mcp.json 的快照，确认恢复时回填本机凭据而不是裸写占位符
	const mcpPath = join(fakeHome, ".dsh", "dsh-studio", "mcp.json");
	writeFileSync(
		mcpPath,
		JSON.stringify({ version: 2, idleTimeoutMinutes: 5, servers: [{ name: "gh", transport: "stdio", command: "npx", args: ["gh-mcp"], env: { GITHUB_TOKEN: "ghp_LOCAL_LIVE_TOKEN" } }] }, null, 2) + "\n"
	);
	const incomingBuf = Buffer.from(
		JSON.stringify({ version: 2, idleTimeoutMinutes: 15, servers: [{ name: "gh", transport: "stdio", command: "npx", args: ["gh-mcp"], env: { GITHUB_TOKEN: REDACTED } }] }, null, 2) + "\n",
		"utf8"
	);
	const tarGz = gzipSync(Buffer.concat([makeTarEntry("dsh-studio\\mcp.json", incomingBuf), Buffer.alloc(1024, 0)]));
	const snapId = "20261130-120000000-backslash";
	const snapDir = join(snapshotsDir(), snapId);
	mkdirSync(snapDir, { recursive: true });
	writeFileSync(join(snapDir, "config.tar.gz"), tarGz);
	writeFileSync(
		join(snapDir, "manifest.json"),
		JSON.stringify({
			id: snapId,
			label: "backslash",
			at: Date.now(),
			archiveBytes: tarGz.length,
			files: [{ rel: "dsh-studio\\mcp.json", bytes: incomingBuf.length, sha: createHash("sha256").update(incomingBuf).digest("hex") }]
		})
	);
	await restoreSnapshot(snapId);
	const afterMcp = JSON.parse(readFileSync(mcpPath, "utf8"));
	assert.equal(afterMcp.idleTimeoutMinutes, 15);
	assert.equal(afterMcp.servers[0].env.GITHUB_TOKEN, "ghp_LOCAL_LIVE_TOKEN", "反斜杠 tar 路径必须走凭据合并，保留本机活凭据");

	// 本机凭据文件损坏时拒绝静默覆盖
	writeFileSync(mcpPath, "{corrupt json");
	await assert.rejects(() => restoreSnapshot(snapId), /无法解析/);
	writeFileSync(
		mcpPath,
		JSON.stringify({ version: 2, idleTimeoutMinutes: 5, servers: [{ name: "gh", transport: "stdio", command: "npx", args: ["gh-mcp"], env: { GITHUB_TOKEN: "ghp_LOCAL_LIVE_TOKEN" } }] }, null, 2) + "\n"
	);
});

test("[4] redact.js Docker -e / HTTP --header 凭据脱敏与回填 + profile-mcp.js 连字符请求头解析", () => {
	const doc = {
		servers: [
			{
				name: "docker-gh",
				command: "docker",
				args: ["run", "-i", "-e", "GITHUB_PERSONAL_ACCESS_TOKEN=ghp_super_secret_999", "--env=OPENAI_API_KEY=sk-live-123", "ghcr.io/github/github-mcp-server"]
			},
			{
				name: "remote-gw",
				command: "npx",
				args: ["-y", "mcp-remote", "https://mcp.example.com/sse", "--header", "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9", "-H", "X-API-Key: sec_abc"]
			}
		]
	};
	const liveCopy = JSON.parse(JSON.stringify(doc));
	assert.equal(hasEmbeddedSecret(doc.servers[0].args), true);
	assert.equal(hasEmbeddedSecret(doc.servers[1].args), true);

	const hits = redactCredentials(doc);
	assert.ok(hits.length >= 4);
	const serialized = JSON.stringify(doc);
	assert.ok(!serialized.includes("ghp_super_secret_999"));
	assert.ok(!serialized.includes("sk-live-123"));
	assert.ok(!serialized.includes("eyJhbGciOiJIUzI1NiJ9"));
	assert.ok(!serialized.includes("sec_abc"));

	const missing = [];
	const restored = mergeRedacted(doc, liveCopy, missing);
	assert.equal(missing.length, 0);
	assert.deepEqual(restored, liveCopy);

	const yaml = [
		"composition:",
		"  - id: remote-http",
		"    name: \"@deepseek-ai/dsh-mcp-client\"",
		"    config:",
		"      serverName: remote-http",
		"      transport: streamable-http",
		"      url: https://api.example.com/mcp",
		"      headers:",
		"        X-API-Key: \"k-123\"",
		"        Authorization: Bearer t-456",
		"  - id: plain-stdio",
		"    name: \"@deepseek-ai/dsh-mcp-client\"",
		"    config:",
		"      serverName: plain-stdio",
		"      command: node",
		"      args:",
		"        - server.js"
	].join("\n");
	const rows = parseMcpRows(yaml);
	assert.equal(rows.length, 2);
	assert.equal(rows[0].config.headers["X-API-Key"], "k-123");
	assert.equal(rows[0].config.headers.Authorization, "Bearer t-456");
	assert.equal(rows[1].config.headers, undefined);
});

test("[5] S3 SigV4 推送与拉取往返成功，远端包被篡改时 pullSnapshot 拒绝落盘", async () => {
	const snap = await createSnapshot("s3-roundtrip");
	const bucketStore = new Map();
	let sawAuth = "";
	const srv = http.createServer((req, res) => {
		if (req.headers.authorization) sawAuth = req.headers.authorization;
		const chunks = [];
		req.on("data", (c) => chunks.push(c));
		req.on("end", () => {
			const key = req.url || "/";
			if (req.method === "PUT") {
				bucketStore.set(key, Buffer.concat(chunks));
				res.writeHead(200);
				res.end("ok");
				return;
			}
			if (req.method === "GET") {
				const buf = bucketStore.get(key);
				if (!buf) {
					res.writeHead(404);
					res.end("missing");
					return;
				}
				res.writeHead(200);
				res.end(buf);
				return;
			}
			res.writeHead(405);
			res.end();
		});
	});
	await new Promise((resolvePromise) => srv.listen(0, "127.0.0.1", resolvePromise));
	const { port } = srv.address();
	const s3Cfg = { endpoint: `http://127.0.0.1:${port}`, bucket: "dsh-bkt", region: "us-east-1", accessKey: "AKIA_TEST", secretKey: "SECRET_TEST" };
	try {
		const pushed = await pushSnapshot("s3", s3Cfg, snap.id);
		assert.equal(pushed.pushed, true);
		assert.match(sawAuth, /^AWS4-HMAC-SHA256 Credential=AKIA_TEST\//);

		const pulled = await pullSnapshot("s3", s3Cfg, "from-s3");
		assert.equal(pulled.remoteId, snap.id);

		// 篡改远端归档字节，验证非 webdav 通道同样拦截损坏包
		for (const key of bucketStore.keys()) if (key.endsWith(".tar.gz")) bucketStore.set(key, Buffer.from("corrupted-bytes"));
		await assert.rejects(() => pullSnapshot("s3", s3Cfg, "tampered"), /校验|归档|gzip|损坏|不一致|为空/i);
	} finally {
		srv.close();
	}
});

test("[6] 工具输出 Schema 校验（skillmgr_rollback missingCredentials / skillmgr_update_apply prunedBackups）与无历史技能查询", async () => {
	const store = new McpStore();
	await store.upsert({ name: "temp-srv", command: "node", args: ["srv.js"], env: { API_TOKEN: "tok_temp_1" } });
	await store.upsert({ name: "temp-srv", command: "node", args: ["srv.js"], env: {} });
	// 清掉凭据暂存使回滚产生 missingCredentials
	const stashFile = join(fakeHome, ".dsh", "dsh-studio", "mcp-credential-stash.json");
	rmSync(stashFile, { force: true });

	const tools = new Map(
		buildEvolutionTools({
			registryPath: () => join(fakeHome, ".dsh", "dsh-studio", "mcp.json"),
			registrySerial: (fn) => store.serial(fn)
		}).map((t) => [t.name, t])
	);
	const regHist = await tools.get("skillmgr_history").execute({ name: "mcp-registry" });
	const firstVer = regHist.records.find((r) => r.diff?.added?.includes("temp-srv")) ?? regHist.records.at(-1);
	const rbOut = await tools.get("skillmgr_rollback").execute({ target: "mcp-registry", versionId: firstVer.id });
	assert.equal(rbOut.ok, true);
	assert.ok(Array.isArray(rbOut.missingCredentials) && rbOut.missingCredentials.length >= 1);
	assert.deepEqual(validateJsonSchemaValue(tools.get("skillmgr_rollback").output.schema, rbOut, "value"), []);

	// skillmgr_update_apply 带 prunedBackups 字段时通过 Schema 校验
	const applyTool = skillmgrUpdateApplyTool({ view: async () => ({ agentSkillDir: join(fakeHome, ".agents", "skills") }) }, 600_000);
	const applySchema = applyTool.output.schema;
	const sampleApplyOut = {
		ok: true,
		message: "已更新",
		name: "demo",
		changed: true,
		oldCommit: "1111111",
		newCommit: "2222222",
		added: 1,
		deleted: 0,
		modified: 1,
		backupPath: "/tmp/b",
		preservedFiles: [],
		annotationReapplied: false,
		lockUpdated: ["sha256"],
		prunedBackups: 2
	};
	assert.deepEqual(validateJsonSchemaValue(applySchema, sampleApplyOut, "value"), []);

	// 从未编辑过的新装技能与嵌套技能查询历史返回空数组而非 404
	const nestedDir = join(fakeHome, ".agents", "skills", "pack", "brand-new-nested");
	mkdirSync(nestedDir, { recursive: true });
	writeFileSync(join(nestedDir, "SKILL.md"), "---\nname: brand-new-nested\ndescription: 新装未改\n---\n# body\n");
	invalidateScanCache();
	const histUnmodified = await tools.get("skillmgr_history").execute({ name: "brand-new-nested", kind: "skill" });
	assert.equal(histUnmodified.ok, true);
	assert.deepEqual(histUnmodified.records, []);
});

test("[7] 顶层 YAML 块级数组 triggers 分级、sub-* 报告读取与排序、教训含禁令词不误触红线且拒绝后不死循环、保留清理护住 drop.textFile", async () => {
	// 7a. 顶层块级数组解析与自治分级
	const beforeDoc = "---\nname: trig-skill\ndescription: 触发测试技能\ntriggers:\n  - 部署\n  - 发布\n---\n# 步骤\n1. 执行检查\n";
	const afterDoc = "---\nname: trig-skill\ndescription: 触发测试技能\ntriggers:\n  - 部署\n  - 回滚线上\n---\n# 步骤\n1. 执行检查\n";
	const parsed = parseSkillFile(beforeDoc);
	assert.deepEqual(parsed.raw.triggers, ["部署", "发布"]);
	const cls = classifyChange(beforeDoc, afterDoc, OPTIMIZER_DEFAULTS, effectiveRedlines({}));
	assert.ok(cls.kinds.includes("trigger"), `triggers 改动必须识别为 trigger，实际为 ${cls.kinds.join(",")}`);
	assert.equal(cls.tier, "structural");

	// 7b. sub-* 报告可由 getReport 读取，且 listReports 按时间戳排在更新的 opt-* 之后
	const reportsDir = join(process.env.DSH_STUDIO_OPTIMIZER_DIR, "reports");
	mkdirSync(reportsDir, { recursive: true });
	writeFileSync(join(reportsDir, "sub-20261130-100000-aaa.json"), JSON.stringify({ roundId: "sub-20261130-100000-aaa", trigger: "darwin-submit", status: "completed", startedAt: "2026-11-30T10:00:00Z", counts: {} }));
	writeFileSync(join(reportsDir, "opt-20261130-110000-bbb.json"), JSON.stringify({ roundId: "opt-20261130-110000-bbb", trigger: "manual", status: "completed", startedAt: "2026-11-30T11:00:00Z", counts: {} }));
	const opt = createOptimizer({ logger: { info() {}, warn() {}, error() {} } });
	const subRep = await opt.getReport("sub-20261130-100000-aaa");
	assert.equal(subRep.report.roundId, "sub-20261130-100000-aaa");
	const listed = await opt.listReports(5);
	assert.equal(listed[0].roundId, "opt-20261130-110000-bbb", "时间更新的 opt-* 排在旧的 sub-* 前面");

	// 7c. 教训含 token / 禁止 等词不误触红线，且被拒绝后同版本不再每轮重复出提案
	const tele = configureTelemetry({ dir: process.env.DSH_STUDIO_TELEMETRY_DIR });
	const authSkillDir = join(fakeHome, ".agents", "skills", "token-guard-skill");
	mkdirSync(authSkillDir, { recursive: true });
	writeFileSync(join(authSkillDir, "SKILL.md"), "---\nname: token-guard-skill\ndescription: 鉴权检查技能\n---\n# 鉴权\n\n1. 检查配置\n");
	invalidateScanCache();
	tele.record("skill.trigger", { sid: "t1", skill: "token-guard-skill", ok: false, err: "invalid_token_permission" });
	tele.record("skill.trigger", { sid: "t2", skill: "token-guard-skill", ok: false, err: "invalid_token_permission" });
	await tele.flush();

	const gov = createGovernance({ logger: { info() {}, warn() {}, error() {} } });
	const r1 = await gov.runRound({ only: ["lessons"] });
	assert.ok(r1.counts.lessonProposals >= 1, "含 token/permission 错误类的教训应正常生成待批提案而非被红线误拦");
	const pending = (await gov.listProposals({ status: "pending" })).find((p) => p.skill === "token-guard-skill");
	assert.ok(pending);
	await gov.decide({ id: pending.id, decision: "reject", reason: "暂不合入" });
	const r2 = await gov.runRound({ only: ["lessons"] });
	const pendingAgain = (await gov.listProposals({ status: "pending" })).find((p) => p.skill === "token-guard-skill");
	assert.equal(pendingAgain, undefined, "同一版本被拒绝后不应在下一轮重复弹出提案");
	assert.equal(r2.lessons.some((x) => x.skill === "token-guard-skill"), false);

	// 7d. store-retention 保留待批提案引用的 drop.textFile
	const retRoot = join(fakeHome, "ret-check");
	mkdirSync(join(retRoot, "proposals"), { recursive: true });
	mkdirSync(join(retRoot, "candidates"), { recursive: true });
	const dropTextFile = join(retRoot, "candidates", "drop-draft.md");
	const candFile = join(retRoot, "candidates", "merged.md");
	writeFileSync(dropTextFile, "draft text\n");
	writeFileSync(candFile, "merged text\n");
	const oldTime = Date.now() - 120 * 86_400_000;
	writeFileSync(
		join(retRoot, "proposals", "gprop-1.json"),
		JSON.stringify({ id: "gprop-1", status: "pending", createdAt: new Date(oldTime).toISOString(), candidateFile: candFile, drop: { draft: true, textFile: dropTextFile } })
	);
	await pruneEvolutionStore({ proposalsDir: join(retRoot, "proposals"), candidatesDir: join(retRoot, "candidates"), retentionDays: 30, now: Date.now() });
	assert.equal(existsSync(dropTextFile), true, "待批合并提案的 drop.textFile 不得被孤儿清理误删");
});

test("[8] 冲突裁决建议：模型批量拟定 rule/dismiss 口径 + 无需手填一键 accept / 批量执行并即时沉淀教训", async () => {
	const govDir = join(fakeHome, "gov-advise-check");
	process.env.DSH_STUDIO_GOVERNANCE_DIR = govDir;
	const skillsDir = join(fakeHome, "advise-skills");
	mkdirSync(join(skillsDir, "bypass-403"), { recursive: true });
	mkdirSync(join(skillsDir, "host-header"), { recursive: true });
	mkdirSync(join(skillsDir, "strict-deploy"), { recursive: true });
	mkdirSync(join(skillsDir, "fast-deploy"), { recursive: true });
	writeFileSync(join(skillsDir, "bypass-403", "SKILL.md"), "---\nname: bypass-403\ndescription: Playbook when testing restricted HTTP endpoint access control bypass\n---\n# 403\n1. Check path\n");
	writeFileSync(join(skillsDir, "host-header", "SKILL.md"), "---\nname: host-header\ndescription: Playbook when testing restricted HTTP endpoint access control headers\n---\n# Host\n1. Check Host\n");
	writeFileSync(join(skillsDir, "strict-deploy", "SKILL.md"), "---\nname: strict-deploy\ndescription: 生产环境标准发布流程\n---\n# 生产\n1. 必须先跑完整回归测试再部署上线\n");
	writeFileSync(join(skillsDir, "fast-deploy", "SKILL.md"), "---\nname: fast-deploy\ndescription: 预览环境极速发布流程\n---\n# 预览\n1. 不要先跑完整回归测试再部署上线\n");

	let modelCalls = 0;
	const fakeLlm = {
		async complete(req) {
			modelCalls += 1;
			assert.equal(req.purpose, "conflict-advice");
			const ids = req.meta?.ids ?? [];
			return {
				text: JSON.stringify({
					items: ids.map((cid) =>
						req.prompt.includes(`${cid} 类型=触发重叠`)
							? { id: cid, decision: "dismiss", ruling: "bypass-403 针对状态码绕过，host-header 针对请求头路由，职责正交不冲突。" }
							: { id: cid, decision: "rule", ruling: "生产发布一律走 strict-deploy 跑全量回归，fast-deploy 仅限临时预览机。" }
					)
				})
			};
		}
	};

	const gov = createGovernance({ pluginConfig: { roots: [skillsDir] }, model: fakeLlm, logger: { info() {}, warn() {}, error() {} } });
	await gov.runRound({ only: ["conflicts"] });
	assert.equal(modelCalls, 0, "冲突检测阶段仍保持零模型调用");

	const st0 = await gov.status();
	assert.ok(st0.conflicts.length >= 2);
	assert.ok(st0.conflicts.every((c) => c.advice && typeof c.advice.ruling === "string" && c.advisedByModel === false), "未调模型前已有启发式兜底建议");

	const routes = buildGovernanceRoutes({ logger: { info() {}, warn() {}, error() {} } }, { governance: gov });
	const decideRoute = routes.find((r) => r.path === GOVERNANCE_API.decide);
	const postDecide = async (payload) => {
		const buf = Buffer.from(JSON.stringify(payload));
		const req = {
			method: "POST",
			url: GOVERNANCE_API.decide,
			headers: { host: "127.0.0.1" },
			socket: { remoteAddress: "127.0.0.1" },
			[Symbol.asyncIterator]: async function* () { yield buf; },
			on(ev, fn) { if (ev === "data") fn(buf); if (ev === "end") fn(); return this; }
		};
		let code = 200;
		let raw = "";
		const res = { statusCode: 200, setHeader() {}, writeHead(c) { code = c; return this; }, end(d) { raw = String(d ?? ""); } };
		await decideRoute.handler(req, res);
		return { code, body: JSON.parse(raw) };
	};

	const advRes = await postDecide({ decision: "advise", ids: st0.conflicts.map((c) => c.id) });
	assert.equal(advRes.code, 200);
	assert.equal(advRes.body.modelUsed, true);
	assert.equal(modelCalls, 1, "多条冲突合并为单次模型调用");

	const st1 = await gov.status();
	assert.ok(st1.conflicts.every((c) => c.advisedByModel === true));
	const overlapConf = st1.conflicts.find((c) => c.type === "trigger-overlap");
	const contraConf = st1.conflicts.find((c) => c.type === "contradiction");
	assert.equal(overlapConf.advice.decision, "dismiss");
	assert.equal(contraConf.advice.decision, "rule");

	// 批量一键执行（无需手工传 reason）：rule 项立即沉淀进 lessons，dismiss 项直接归入 dismissed
	const batchRes = await postDecide({
		items: [
			{ id: contraConf.id, decision: "accept", harvest: true },
			{ id: overlapConf.id, decision: "accept", harvest: true }
		]
	});
	assert.equal(batchRes.code, 200);
	assert.equal(batchRes.body.count, 2);

	const st2 = await gov.status();
	assert.equal(st2.conflicts.some((c) => c.id === contraConf.id || c.id === overlapConf.id), false, "两条冲突均已处理完毕");
	assert.equal(st2.conflictCounts.ruled, 1);
	assert.equal(st2.conflictCounts.dismissed, 1);
	assert.ok(st2.lessons.some((l) => l.skill === "strict-deploy" && l.text.includes("生产发布一律走 strict-deploy")), "采纳裁决后无需再跑巡检即沉淀为教训");
});

test("[9] 面板全自动开关（governance / optimizer / distill patchConfig）与未过门可放行候选自动枚举", async () => {
	const optDir = join(fakeHome, "opt-auto-cfg");
	const govDir = join(fakeHome, "gov-auto-cfg");
	const distDir = join(fakeHome, "dist-auto-cfg");
	process.env.DSH_STUDIO_OPTIMIZER_DIR = optDir;
	process.env.DSH_STUDIO_GOVERNANCE_DIR = govDir;
	process.env.DSH_STUDIO_DISTILL_DIR = distDir;

	mkdirSync(join(optDir, "candidates"), { recursive: true });
	const candPath = join(optDir, "candidates", "c1.md");
	writeFileSync(candPath, "---\nname: demo\ndescription: d\n---\nbody\n");
	writeFileSync(
		join(optDir, "discards.jsonl"),
		[
			JSON.stringify({ id: "disc-gate-1", skill: "demo", kind: "gate", overridable: true, candidateFile: candPath, before: 7.2, score: 7.1, reasons: ["均分 7.1 < 7.2"], at: "2026-11-30T10:00:00Z" }),
			JSON.stringify({ id: "disc-red-1", skill: "demo", kind: "redline", overridable: false, candidateFile: candPath, reasons: ["碰红线"], at: "2026-11-30T10:01:00Z" })
		].join("\n") + "\n"
	);

	const opt = createOptimizer({ logger: { info() {}, warn() {}, error() {} } });
	const optSt = await opt.patchConfig({ enabled: true, autoApplyLowRisk: true });
	assert.equal(optSt.config.enabled, true);
	assert.equal(optSt.config.autonomy.autoApplyLowRisk, true);
	assert.equal(optSt.overridableDiscards.length, 1);
	assert.equal(optSt.overridableDiscards[0].id, "disc-gate-1", "只列出可放行的非红线候选");

	const gov = createGovernance({ logger: { info() {}, warn() {}, error() {} } });
	const govSt = await gov.patchConfig({ enabled: true });
	assert.equal(govSt.config.enabled, true);

	const dist = createDistill({ logger: { info() {}, warn() {}, error() {} } });
	const distSt = await dist.patchConfig({ enabled: true });
	assert.equal(distSt.config.enabled, true);
});

test("[10] 教训补丁含红线字样批准不误拦 + 冲突检测消除英文双字母与通用命令误报 + 旧版误报自动消解", async () => {
	const govDir = join(fakeHome, "gov-redline-and-fp");
	const optDir = join(fakeHome, "opt-redline-and-fp");
	const skillsDir = join(fakeHome, "fp-skills");
	process.env.DSH_STUDIO_GOVERNANCE_DIR = govDir;
	process.env.DSH_STUDIO_OPTIMIZER_DIR = optDir;

	const putSkill = (name, content) => {
		mkdirSync(join(skillsDir, name), { recursive: true });
		const f = join(skillsDir, name, "SKILL.md");
		writeFileSync(f, content);
		return f;
	};

	const blockedFetchFile = putSkill(
		"blocked-url-fetch",
		[
			"---",
			"name: blocked-url-fetch",
			"description: Fetch blocked pages safely when direct HTTP fails.",
			"---",
			"# Blocked URL Fetch",
			"",
			"### 6. 禁止动作（DNS 污染场景尤其要看）",
			"- 严禁绕过沙箱代理私自探测。",
			""
		].join("\n")
	);

	putSkill(
		"401-403-bypass-techniques",
		"---\nname: 401-403-bypass-techniques\ndescription: 401/403 bypass playbook. Use when encountering access-denied responses on admin panels, API endpoints, or restricted paths. Covers path manipulation, HTTP method tampering, and header overrides.\n---\n# 403\n1. Test path normalization.\n"
	);
	putSkill(
		"http-host-header-attacks",
		"---\nname: http-host-header-attacks\ndescription: HTTP Host header injection and routing abuse playbook. Use when the application trusts the Host header for generating URLs, routing requests, or access control decisions.\n---\n# Host\n1. Probe X-Forwarded-Host.\n"
	);
	putSkill(
		"reverse-shell-techniques",
		[
			"---",
			"name: reverse-shell-techniques",
			"description: Reverse shell reference for authorized penetration testing.",
			"---",
			"# Reverse Shells",
			"```bash",
			"use exploit/multi/handler",
			"set PAYLOAD linux/x64/meterpreter/reverse_tcp",
			"run",
			"for p in 4444 4445; do echo $p; done",
			"python3 -c 'import socket'",
			"bash -i",
			"git status",
			"```",
			"1. Call `write_file` only inside authorized lab notes.",
			""
		].join("\n")
	);
	putSkill(
		"dataviz",
		[
			"---",
			"name: dataviz",
			"description: Data visualization design rules for charts and dashboards.",
			"---",
			"# Dataviz",
			"- Don't use pie charts for more than 5 categories.",
			"- Never truncate bar chart axes for visual drama.",
			"- Avoid rainbow palettes when a sequential set works.",
			"- Do not overload dashboards because users scan quickly.",
			""
		].join("\n")
	);
	putSkill(
		"dsh-file-ops-via-platform-tools",
		[
			"---",
			"name: dsh-file-ops-via-platform-tools",
			"description: Use platform file tools when reading or writing files inside DSH.",
			"---",
			"# File Ops",
			"- 不要用 bash 或 python3 逐个读写文件，也不要直接调 write_file 覆盖未备份原件。",
			"- 不要手动拼装客户端包，必须运行 `build_client_bundle`。",
			""
		].join("\n")
	);
	putSkill(
		"customize-skills-outside-upstream-git",
		[
			"---",
			"name: customize-skills-outside-upstream-git",
			"description: Use when modifying a skill inside an upstream git checkout before git pull.",
			"---",
			"# Upstream Skill",
			"- Never edit upstream skill files in place before git pull.",
			"- 必须运行 `build_client_bundle`。",
			""
		].join("\n")
	);

	// 预置旧版 v1 冲突库的误报 open 项 + 1 条已裁决项
	mkdirSync(govDir, { recursive: true });
	writeFileSync(
		join(govDir, "conflicts.json"),
		JSON.stringify(
			{
				v: 1,
				items: {
					"conf-91ad1330d1a7": {
						id: "conf-91ad1330d1a7",
						type: "trigger-overlap",
						similarity: 0.484,
						status: "open",
						pair: [{ name: "401-403-bypass-techniques" }, { name: "http-host-header-attacks" }],
						evidence: []
					},
					"conf-581ea8a22eb0": {
						id: "conf-581ea8a22eb0",
						type: "tool-conflict",
						tool: "use",
						status: "open",
						pair: [{ name: "dataviz" }, { name: "reverse-shell-techniques" }],
						evidence: []
					},
					"conf-ruled000001": {
						id: "conf-ruled000001",
						type: "contradiction",
						status: "ruled",
						ruling: "保留既有裁决",
						pair: [{ name: "dataviz", key: "k1" }, { name: "blocked-url-fetch", key: "k2" }],
						evidence: []
					}
				}
			},
			null,
			2
		)
	);

	// 预置含「红线 / 禁止」字样的优化丢弃记录，验证教训补丁生成与批准写入均不误报「补丁触碰红线，不应用」
	mkdirSync(optDir, { recursive: true });
	writeFileSync(
		join(optDir, "discards.jsonl"),
		JSON.stringify({
			id: "disc-20261130-redline-1",
			at: "2026-11-30T14:00:00Z",
			skill: "blocked-url-fetch",
			kind: "redline",
			reasons: ["红线：section added ### 6. 禁止动作（DNS 污染场景尤其要看）"]
		}) + "\n"
	);

	const gov = createGovernance({ pluginConfig: { roots: [skillsDir] }, logger: { info() {}, warn() {}, error() {} } });

	// 首次读取 status 即自动复核并消解旧版 v1 误报，同时保留已 ruled 记录
	const stInit = await gov.status();
	assert.equal(stInit.conflicts.length, 0, "旧版 v1 误报 open 项被自动复核消解：" + JSON.stringify(stInit.conflicts));
	assert.equal(stInit.conflictCounts.resolved, 2);
	assert.equal(stInit.conflictCounts.ruled, 1);

	// 跑全量冲突与教训轮次：无关技能 0 误报，含「禁止 / 红线」字样的教训提案可顺利批准写入与撤回
	const round = await gov.runRound({ only: ["conflicts", "lessons"] });
	assert.equal(round.counts.conflictsFound, 0, "重扫后无关技能间零误报：" + JSON.stringify(round.conflicts));
	const proposals = await gov.listProposals({ status: "pending" });
	const lessonProp = proposals.find((p) => p.skill === "blocked-url-fetch" && p.type === "lesson");
	assert.ok(lessonProp, "生成了 blocked-url-fetch 的教训补丁提案");

	const approved = await gov.decide({ id: lessonProp.id, decision: "approve" });
	assert.equal(approved.proposal.status, "approved");
	const afterPatch = readFileSync(blockedFetchFile, "utf8");
	assert.match(afterPatch, /## 经验教训（治理整理，所有者批准后写入）/);
	assert.match(afterPatch, /禁止动作/);

	// 撤回刚写入的含红线字样教训同样不被红线误拦
	const lessonId = lessonProp.lessonIds[0];
	const wd = await gov.decide({ id: lessonId, decision: "withdraw", reason: "测试撤回" });
	assert.ok(wd.proposal?.id);
	const wdDone = await gov.decide({ id: wd.proposal.id, decision: "approve" });
	assert.equal(wdDone.proposal.status, "approved");
	assert.doesNotMatch(readFileSync(blockedFetchFile, "utf8"), /经验教训/);

	// 安全兜底：若候选文件被篡改到了经验教训段以外的正文，approvePatch 仍会以 403 拒绝
	const { createHash } = await import("node:crypto");
	const tampered = readFileSync(blockedFetchFile, "utf8") + "\n额外篡改普通正文行\n";
	const tamperedSha = createHash("sha256").update(tampered).digest("hex");
	const tamperedCand = join(govDir, "candidates", tamperedSha + ".md");
	mkdirSync(join(govDir, "candidates"), { recursive: true });
	writeFileSync(tamperedCand, tampered);
	const baseRaw = readFileSync(blockedFetchFile, "utf8");
	const baseSha = createHash("sha256").update(baseRaw).digest("hex");
	writeFileSync(
		join(govDir, "proposals", "gprop-tampered-1.json"),
		JSON.stringify({
			id: "gprop-tampered-1",
			type: "lesson",
			status: "pending",
			skill: "blocked-url-fetch",
			key: "skill:" + blockedFetchFile,
			target: blockedFetchFile,
			baseSha,
			candidateFile: tamperedCand,
			candidateSha: tamperedSha,
			lessonIds: [],
			summary: "tampered"
		})
	);
	await assert.rejects(gov.decide({ id: "gprop-tampered-1", decision: "approve" }), /补丁触碰红线，不应用/);
});



