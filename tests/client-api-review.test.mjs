import { test } from "node:test";
import assert from "node:assert/strict";
import { Api } from "../src/client/api.js";

test("[review S3] JSON POST 精简保留已有路径、参数与精确 body", async () => {
	const cases = [
		["save", ["n", "text", { expectedMtime: 0, overwrite: true }], "skill", { name: "n", content: "text", expectedMtime: 0, overwrite: true }],
		["save", ["n", "text"], "skill", { name: "n", content: "text" }],
		["setPolicy", ["n", { enabled: false }], "policy", { name: "n", enabled: false }],
		["trashSkill", ["n"], "trash", { name: "n" }],
		["restoreTrash", ["i"], "restore", { id: "i" }],
		["purgeTrash", ["i", "n"], "purge", { id: "i", name: "n" }],
		["snapshotCreate", ["l"], "snapshot", { label: "l" }],
		["snapshotRestore", ["i", true, []], "snapshot/restore", { id: "i", dryRun: true, pathMap: [] }],
		["snapshotPrune", [3], "snapshot/prune", { keep: 3 }],
		["snapshotDelete", ["i"], "snapshot/delete", { id: "i" }],
		["syncConfig", [{}], "sync", {}],
		["syncPush", ["i", "webdav"], "sync/push", { snapshotId: "i", channel: "webdav" }],
		["syncPull", ["webdav", "l"], "sync/pull", { channel: "webdav", label: "l" }],
		["snapshotSchedule", [{ enabled: false }], "snapshot/schedule", { enabled: false }],
		["skillImport", ["file"], "skill-import", { source: "file" }],
		["skillExport", ["n", ""], "skill-export", { name: "n" }],
		["snapshotTransfer", [{ action: "export" }], "snapshot/transfer", { action: "export" }],
		["extractConfig", [{ enabled: false }], "extract-config", { enabled: false }],
		["extractCandidate", ["i", { body: "b" }], "extract-candidate", { id: "i", body: "b" }],
		["extractAccept", [["i"]], "extract-accept", { ids: ["i"] }],
		["extractReject", [["i"]], "extract-reject", { ids: ["i"] }],
		["mcpCorruptAck", [], "mcp/registry-corrupt", { confirm: true }],
		["mcpUpsert", [{ name: "n" }], "mcp", { name: "n" }],
		["mcpReload", ["n"], "mcp/reload", { name: "n" }],
		["mcpPrefetch", ["n"], "mcp/prefetch", { name: "n" }],
		["mcpTools", ["n", "include", []], "mcp/tools", { name: "n", mode: "include", names: [] }],
		["mcpTakeover", ["n"], "mcp/takeover", { name: "n" }],
		["mcpSettings", [{}], "mcp/settings", {}],
		["mcpCredential", ["n", "env", "K"], "mcp/credential", { name: "n", kind: "env", key: "K" }],
		["mcpVerify", ["rea", { resetBreaker: true }], "mcp/verify", { name: "rea", resetBreaker: true }],
		["distillRun", [], "distill/run", {}],
		["distillDecide", ["i", "requeue", "why"], "distill/decide", { id: "i", decision: "requeue", reason: "why" }],
		["historyRollback", ["alpha", "v-1", "手动回退"], "history/rollback", { target: "alpha", versionId: "v-1", reason: "手动回退" }],
		["optimizerRun", ["alpha"], "optimizer/run", { skill: "alpha" }],
		["optimizerDecide", ["prop-1", "approve", "ok"], "optimizer/decide", { id: "prop-1", decision: "approve", reason: "ok" }],
		["optimizerOverride", ["disc-1", "特批放行"], "optimizer/override", { discardId: "disc-1", reason: "特批放行" }],
		["governanceRun", [["conflicts", "merge"]], "governance/run", { only: ["conflicts", "merge"] }],
		["governanceDecide", ["gprop-1", "approve", "同意合并"], "governance/decide", { id: "gprop-1", decision: "approve", reason: "同意合并" }],
		["studioBackupExport", ["before-upgrade", "/tmp/a.tgz"], "studio-backup/export", { label: "before-upgrade", to: "/tmp/a.tgz" }],
		["studioBackupVerify", [{ id: "studio-1" }], "studio-backup/verify", { id: "studio-1" }],
		["studioBackupRestore", [{ id: "studio-1", dryRun: true }], "studio-backup/restore", { id: "studio-1", dryRun: true }],
		["studioBackupRemote", ["push", "studio-1"], "studio-backup/remote", { action: "push", id: "studio-1" }]
	];
	const original = globalThis.fetch;
	let last;
	globalThis.fetch = async (path, init) => { last = { path, init }; return { ok: true, json: async () => ({ ok: true }) }; };
	try {
		const api = new Api();
		for (const [method, args, path, body] of cases) {
			await api[method](...args);
			assert.deepEqual(last, { path: "/api/dsh-studio/" + path, init: { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } }, method);
		}
		await api.extractRun();
		assert.deepEqual(last.init, { method: "POST" }, "原无 body 请求不能变成 JSON 空对象");
		await api.mcpCatalogEvalRun();
		assert.deepEqual(last, { path: "/api/dsh-studio/mcp/catalog-eval/run", init: { method: "POST" } });
		await api.syncConfig();
		assert.equal(last.init, undefined, "无 patch 仍 GET");
		await api.telemetryStats(2);
		assert.equal(last.path, "/api/dsh-studio/telemetry/stats?weeks=2");
		await api.historyList({ name: "a/b", kind: "skill", limit: 10 });
		assert.equal(last.path, "/api/dsh-studio/history?name=a%2Fb&kind=skill&limit=10");
		await api.optimizerStatus();
		assert.equal(last.path, "/api/dsh-studio/optimizer/status");
		await api.optimizerReport("r/1");
		assert.equal(last.path, "/api/dsh-studio/optimizer/report?id=r%2F1");
		await api.governanceStatus("my-skill");
		assert.equal(last.path, "/api/dsh-studio/governance/status?skill=my-skill");
		await api.governanceReport("g/1");
		assert.equal(last.path, "/api/dsh-studio/governance/report?id=g%2F1");
		await api.studioBackupStatus();
		assert.equal(last.path, "/api/dsh-studio/studio-backup/status");
		await api.studioBackupReport("restore-1");
		assert.equal(last.path, "/api/dsh-studio/studio-backup/report?id=restore-1");
		await api.mcpCatalogEval();
		assert.equal(last.path, "/api/dsh-studio/mcp/catalog-eval");
		await api.distillSource("a/b");
		assert.equal(last.path, "/api/dsh-studio/distill/source?id=a%2Fb");
		globalThis.fetch = async () => ({ ok: false, status: 409, json: async () => ({ error: "冲突", code: "SKILL_CHANGED" }) });
		await assert.rejects(api.save("n", "text"), (error) => error.status === 409 && error.code === "SKILL_CHANGED" && error.message === "冲突");
	} finally {
		globalThis.fetch = original;
	}
});

test("[ui] MarkdownPreview 与新建面板组件渲染无未捕获异常且不注入危险 HTML", async () => {
	const { MarkdownPreview, ToastBar, EmptyState } = await import("../src/client/ui-base.js");
	const mdTree = MarkdownPreview({
		text: "---\nname: demo-skill\ndescription: \"Use when testing\"\n---\n\n# 标题一\n\n> 提示段落\n\n- 列表项 `inline` 与 **加粗**\n\n```js\nconst x = 1;\n```\n"
	});
	assert.equal(mdTree.props.className, "dshs-md");
	const flatJson = JSON.stringify(mdTree);
	assert.match(flatJson, /demo-skill/);
	assert.match(flatJson, /标题一/);
	assert.doesNotMatch(flatJson, /dangerouslySetInnerHTML/);
	const toastTree = ToastBar({ msg: "操作成功", err: "", onDismiss: () => {} });
	assert.equal(toastTree.props.className, "dshs-toast");
	const emptyTree = EmptyState({ icon: "search", title: "空标题", sub: "副说明" });
	assert.equal(emptyTree.props.className, "dshs-empty");
});
