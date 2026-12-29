/** Error carrying the route's JSON error message. */
var ApiError = class extends Error {
	constructor(message, extra) {
		super(message);
		this.name = "SkillManagerApiError";
		this.status = extra && extra.status;
		this.code = extra && extra.code;
		this.body = extra && extra.body;
	}
};
/** Parse a JSON response or throw an ApiError. */
async function readJson(response) {
	let body;
	try {
		body = await response.json();
	} catch {
		throw new ApiError("HTTP " + response.status + ": invalid JSON response");
	}
	if (!response.ok) {
		throw new ApiError(typeof body === "object" && body !== null && typeof body.error === "string" ? body.error : "HTTP " + response.status, {
			status: response.status,
			code: typeof body === "object" && body !== null && typeof body.code === "string" ? body.code : undefined,
			body
		});
	}
	return body;
}
/** Plain fetch helper with an error wrapper. */
async function request(path, init) {
	let response;
	try {
		response = await fetch(path, init);
	} catch (error) {
		throw new ApiError("网络请求失败：" + String(error instanceof Error ? error.message : error));
	}
	return readJson(response);
}
/** 只合并 JSON POST 装配；无 body 的提取请求仍走原 request。 */
function postJson(path, body) {
	return request(path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body)
	});
}
/** The skill-manager panel API. */
var Api = class {
	async list() {
		return request("/api/dsh-studio/list");
	}
	async get(name) {
		const result = await request("/api/dsh-studio/skill?name=" + encodeURIComponent(name));
		// 编辑框只会交回 LF；基线也用 LF，否则 CRLF 文件一动就永远「未保存」。写回时服务端会还原原换行
		if (result.skill && typeof result.skill.content === "string") result.skill.content = result.skill.content.replace(/\r\n/g, "\n");
		return result;
	}
	async save(name, content, opts) {
		const body = { name, content };
		if (opts && opts.expectedMtime !== undefined) body.expectedMtime = opts.expectedMtime;
		if (opts && opts.overwrite === true) body.overwrite = true;
		return postJson("/api/dsh-studio/skill", body);
	}
	async setPolicy(name, patch) {
		return postJson("/api/dsh-studio/policy", Object.assign({ name }, patch));
	}
	/** 回收站：列表 / 删除到回收站 / 恢复 / 永久删除。 */
	async trashList() {
		return request("/api/dsh-studio/trash");
	}
	async trashSkill(name, cwd) {
		return postJson("/api/dsh-studio/trash", { name, cwd });
	}
	async restoreTrash(id, name) {
		return postJson("/api/dsh-studio/restore", { id, name });
	}
	async purgeTrash(id, name) {
		return postJson("/api/dsh-studio/purge", { id, name });
	}
	/** 配置快照：建 / 列 / 恢复 / 清理 / 导出导入。 */
	async snapshotList() {
		return request("/api/dsh-studio/snapshot");
	}
	async snapshotCreate(label) {
		return postJson("/api/dsh-studio/snapshot", { label });
	}
	async snapshotRestore(id, dryRun, pathMap) {
		return postJson("/api/dsh-studio/snapshot/restore", { id, dryRun, pathMap });
	}
	async snapshotPrune(keep) {
		return postJson("/api/dsh-studio/snapshot/prune", { keep });
	}
	async syncConfig(patch) {
		if (patch === undefined) return request("/api/dsh-studio/sync");
		return postJson("/api/dsh-studio/sync", patch);
	}
	async syncPush(snapshotId, channel) {
		return postJson("/api/dsh-studio/sync/push", { snapshotId, channel });
	}
	async syncPull(channel, label) {
		return postJson("/api/dsh-studio/sync/pull", { channel, label });
	}
	async snapshotSchedule(patch) {
		if (patch === undefined) return request("/api/dsh-studio/snapshot/schedule");
		return postJson("/api/dsh-studio/snapshot/schedule", patch);
	}
	async snapshotDelete(id) {
		return postJson("/api/dsh-studio/snapshot/delete", { id });
	}
	async skillImport(source) {
		return postJson("/api/dsh-studio/skill-import", { source });
	}
	async skillExport(name, path) {
		const body = { name };
		if (path) body.path = path;
		return postJson("/api/dsh-studio/skill-export", body);
	}
	async snapshotTransfer(payload) {
		return postJson("/api/dsh-studio/snapshot/transfer", payload);
	}
	async extractStatus() {
		return request("/api/dsh-studio/extract-status");
	}
	async extractConfig(patch) {
		return postJson("/api/dsh-studio/extract-config", patch);
	}
	async extractRun() {
		return request("/api/dsh-studio/extract-run", { method: "POST" });
	}
	async extractCandidates() {
		return request("/api/dsh-studio/extract-candidates");
	}
	async extractCandidate(id, patch) {
		return postJson("/api/dsh-studio/extract-candidate", Object.assign({ id }, patch));
	}
	async extractAccept(ids) {
		return postJson("/api/dsh-studio/extract-accept", { ids });
	}
	async extractRecent() {
		return request("/api/dsh-studio/extract-recent");
	}
	async extractReject(ids) {
		return postJson("/api/dsh-studio/extract-reject", { ids });
	}
	/** 新蒸馏队列与历史候选并存；不提供绕过评估门的接受接口。 */
	async distillStatus(id) {
		return request("/api/dsh-studio/distill/status" + (id ? "?id=" + encodeURIComponent(id) : ""));
	}
	async distillRun() {
		return postJson("/api/dsh-studio/distill/run", {});
	}
	async distillDecide(id, decision, reason) {
		return postJson("/api/dsh-studio/distill/decide", { id, decision, reason });
	}
	async distillConfig(patch) {
		return postJson("/api/dsh-studio/distill/decide", { decision: "config", patch: patch || {} });
	}
	async distillBatchDecide(items) {
		return postJson("/api/dsh-studio/distill/decide", { items });
	}
	async distillSource(id) {
		return request("/api/dsh-studio/distill/source?id=" + encodeURIComponent(id));
	}
	/** 进化地基：7天遥测、版本历史与一键回滚。 */
	async telemetryStats(weeks) {
		const qs = weeks !== undefined ? "?weeks=" + encodeURIComponent(String(weeks)) : "";
		return request("/api/dsh-studio/telemetry/stats" + qs);
	}
	async historyList(params) {
		const parts = [];
		if (params && params.name) parts.push("name=" + encodeURIComponent(params.name));
		if (params && params.kind) parts.push("kind=" + encodeURIComponent(params.kind));
		if (params && params.limit) parts.push("limit=" + encodeURIComponent(String(params.limit)));
		return request("/api/dsh-studio/history" + (parts.length > 0 ? "?" + parts.join("&") : ""));
	}
	async historyRollback(target, versionId, reason) {
		const body = { target, versionId };
		if (reason) body.reason = reason;
		return postJson("/api/dsh-studio/history/rollback", body);
	}
	/** 技能自动优化回路与点名放行（override 仅限面板 loopback）。 */
	async optimizerStatus() {
		return request("/api/dsh-studio/optimizer/status");
	}
	async optimizerRun(skill) {
		return postJson("/api/dsh-studio/optimizer/run", skill ? { skill } : {});
	}
	async optimizerDecide(id, decision, reason) {
		const body = { id, decision };
		if (reason) body.reason = reason;
		return postJson("/api/dsh-studio/optimizer/decide", body);
	}
	async optimizerConfig(patch) {
		return postJson("/api/dsh-studio/optimizer/decide", { decision: "config", patch: patch || {} });
	}
	async optimizerBatchDecide(items) {
		return postJson("/api/dsh-studio/optimizer/decide", { items });
	}
	async optimizerOverride(discardId, reason) {
		return postJson("/api/dsh-studio/optimizer/override", { discardId, reason });
	}
	async optimizerReport(id) {
		return request("/api/dsh-studio/optimizer/report?id=" + encodeURIComponent(id));
	}
	/** 技能库治理：合并提案、冲突报告、经验教训。 */
	async governanceStatus(skill) {
		const qs = skill ? "?skill=" + encodeURIComponent(skill) : "";
		return request("/api/dsh-studio/governance/status" + qs);
	}
	async governanceRun(only) {
		return postJson("/api/dsh-studio/governance/run", Array.isArray(only) ? { only } : {});
	}
	async governanceDecide(id, decision, reason, extra) {
		const body = { id, decision };
		if (reason) body.reason = reason;
		if (extra && typeof extra === "object") Object.assign(body, extra);
		return postJson("/api/dsh-studio/governance/decide", body);
	}
	async governanceAdvise(ids, opts) {
		const body = { decision: "advise" };
		if (Array.isArray(ids) && ids.length > 0) body.ids = ids;
		if (opts && typeof opts === "object") Object.assign(body, opts);
		return postJson("/api/dsh-studio/governance/decide", body);
	}
	async governanceBatchDecide(items) {
		return postJson("/api/dsh-studio/governance/decide", { items });
	}
	async governanceConfig(patch) {
		return postJson("/api/dsh-studio/governance/decide", { decision: "config", patch: patch || {} });
	}
	async governanceReport(id) {
		return request("/api/dsh-studio/governance/report?id=" + encodeURIComponent(id));
	}
	/** Studio 级全量备份包与跨机恢复。 */
	async studioBackupStatus() {
		return request("/api/dsh-studio/studio-backup/status");
	}
	async studioBackupExport(label, to) {
		const body = {};
		if (label) body.label = label;
		if (to) body.to = to;
		return postJson("/api/dsh-studio/studio-backup/export", body);
	}
	async studioBackupVerify(payload) {
		return postJson("/api/dsh-studio/studio-backup/verify", payload || {});
	}
	async studioBackupRestore(payload) {
		return postJson("/api/dsh-studio/studio-backup/restore", payload || {});
	}
	async studioBackupRemote(action, id) {
		const body = { action };
		if (id) body.id = id;
		return postJson("/api/dsh-studio/studio-backup/remote", body);
	}
	async studioBackupReport(id) {
		return request("/api/dsh-studio/studio-backup/report?id=" + encodeURIComponent(id));
	}
	/** MCP 按需加载：注册表、档位、空闲阈值、重验与目录评测。 */
	async mcpList() {
		return request("/api/dsh-studio/mcp");
	}
	/** ：注册表损坏闸——所有者确认后解闸（坏文件仍留档）。 */
	async mcpCorruptAck() {
		return postJson("/api/dsh-studio/mcp/registry-corrupt", { confirm: true });
	}
	async mcpUpsert(entry) {
		return postJson("/api/dsh-studio/mcp", entry);
	}
	async mcpRemove(name) {
		return request("/api/dsh-studio/mcp?name=" + encodeURIComponent(name), { method: "DELETE" });
	}
	async mcpReload(name) {
		return postJson("/api/dsh-studio/mcp/reload", { name });
	}
	async mcpPrefetch(name) {
		return postJson("/api/dsh-studio/mcp/prefetch", { name });
	}
	async mcpTools(name, mode, names) {
		return postJson("/api/dsh-studio/mcp/tools", { name, mode, names });
	}
	async mcpTakeover(name) {
		return postJson("/api/dsh-studio/mcp/takeover", { name });
	}
	async mcpSettings(patch) {
		return postJson("/api/dsh-studio/mcp/settings", patch);
	}
	async mcpVerify(name, opts) {
		return postJson("/api/dsh-studio/mcp/verify", Object.assign({ name }, opts));
	}
	async mcpCatalogEval() {
		return request("/api/dsh-studio/mcp/catalog-eval");
	}
	async mcpCatalogEvalRun() {
		return request("/api/dsh-studio/mcp/catalog-eval/run", { method: "POST" });
	}
	/** 凭据明文只走这条 loopback 路由按需取，列表里永远是掩码。 */
	async mcpCredential(name, kind, key) {
		return postJson("/api/dsh-studio/mcp/credential", { name, kind, key });
	}
	/** 上游版本检查：会联网查 npm registry / git ls-remote，只在用户点按钮时调。 */
	async mcpUpdateCheck(name) {
		const query = typeof name === "string" && name !== "" ? "?name=" + encodeURIComponent(name) : "";
		return request("/api/dsh-studio/mcp/update-check" + query);
	}
};

export { Api };
