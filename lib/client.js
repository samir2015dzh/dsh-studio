window.__ModuleLoader__.load({
	id: "dsh-studio",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let React = require("react");
		//#region src/client/api.js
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
		//#endregion
		//#region src/client/ui-base.js
		/**
		 * Skill 工作台与自进化面板公共设计基座。
		 * 只用 currentColor + color-mix() 适配宿主亮暗双主题；无外链字体/CDN、无动画库、无模糊阴影，
		 * 利用零模糊顶边内高光与底边微深描边营造干净利落的实体层次，过渡遵循 prefers-reduced-motion。
		 */
		const api = new Api();
		const h = React.createElement;

		const STUDIO_CSS = [
			".dshs-root{--ds-a:#3b82f6;--ds-a-text:color-mix(in srgb,#3b82f6 68%,currentColor);--ds-a-soft:color-mix(in srgb,#3b82f6 12%,transparent);--ds-a-line:color-mix(in srgb,#3b82f6 38%,var(--ds-line));--ds-line:color-mix(in srgb,currentColor 10%,transparent);--ds-line-2:color-mix(in srgb,currentColor 17.5%,transparent);--ds-line-hover:color-mix(in srgb,currentColor 28%,transparent);--ds-fill:color-mix(in srgb,currentColor 2.3%,transparent);--ds-fill-2:color-mix(in srgb,currentColor 5%,transparent);--ds-fill-3:color-mix(in srgb,currentColor 8.5%,transparent);--ds-input-bg:color-mix(in srgb,currentColor 1.2%,transparent);--ds-edge-hi:inset 0 1px 0 color-mix(in srgb,#fff 7%,transparent);--ds-ok:#2ea043;--ds-ok-text:color-mix(in srgb,#2ea043 74%,currentColor);--ds-warn:#d4892a;--ds-warn-text:color-mix(in srgb,#d4892a 76%,currentColor);--ds-bad:#d9534f;--ds-bad-text:color-mix(in srgb,#d9534f 75%,currentColor);",
			"font-family:system-ui,-apple-system,\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei\",sans-serif;max-width:880px;font-size:13px;line-height:1.5;display:flex;flex-direction:column;gap:12px;color:inherit}",
			".dshs-root *{box-sizing:border-box}",
			".dshs-head{display:flex;align-items:center;gap:11px;flex-wrap:wrap;padding-bottom:2px}",
			".dshs-title{font-weight:650;font-size:16px;margin:0;display:inline-flex;align-items:center;gap:8px;letter-spacing:-.015em}",
			".dshs-mark{display:inline-grid;place-items:center;width:32px;height:32px;border-radius:9px;background:var(--ds-a-soft);border:1px solid color-mix(in srgb,var(--ds-a) 26%,transparent);box-shadow:var(--ds-edge-hi);color:var(--ds-a-text);flex:0 0 auto}",
			".dshs-sub{font-size:12px;opacity:.6;margin:0}",
			".dshs-path{font-size:11.5px;opacity:.54;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}",
			".dshs-grow{flex:1 1 auto;min-width:0}",
			".dshs-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));border-radius:11px;border:1px solid var(--ds-line);border-bottom-color:var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi);overflow:hidden}",
			".dshs-stat{display:flex;align-items:baseline;justify-content:flex-start;gap:8px;padding:10px 15px;position:relative;min-width:0}",
			".dshs-stat+.dshs-stat::before{content:\"\";position:absolute;left:0;top:22%;bottom:22%;width:1px;background:var(--ds-line)}",
			".dshs-stat b{font-size:18.5px;font-weight:650;line-height:1.1;font-variant-numeric:tabular-nums;letter-spacing:-.025em}",
			".dshs-stat span{font-size:11.5px;opacity:.6;white-space:nowrap}",
			".dshs-stat.is-accent b{color:var(--ds-a-text)}.dshs-stat.is-warn b{color:var(--ds-warn-text)}.dshs-stat.is-ok b{color:var(--ds-ok-text)}.dshs-stat.is-bad b{color:var(--ds-bad-text)}",
			".dshs-status-strip{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 12px;border-radius:9px;border:1px solid var(--ds-line);background:var(--ds-fill);box-shadow:var(--ds-edge-hi);font-size:12px}",
			".dshs-status-strip.is-ok{border-color:color-mix(in srgb,var(--ds-ok) 26%,var(--ds-line));background:color-mix(in srgb,var(--ds-ok) 6.5%,transparent)}",
			".dshs-status-strip.is-warn{border-color:color-mix(in srgb,var(--ds-warn) 28%,var(--ds-line));background:color-mix(in srgb,var(--ds-warn) 7%,transparent)}",
			".dshs-status-strip.is-bad{border-color:color-mix(in srgb,var(--ds-bad) 30%,var(--ds-line));background:color-mix(in srgb,var(--ds-bad) 7.5%,transparent)}",
			".dshs-strip-title{display:inline-flex;align-items:center;gap:6px;font-weight:600}",
			".dshs-status-strip.is-ok .dshs-strip-title{color:var(--ds-ok-text)}",
			".dshs-status-strip.is-warn .dshs-strip-title{color:var(--ds-warn-text)}",
			".dshs-status-strip.is-bad .dshs-strip-title{color:var(--ds-bad-text)}",
			".dshs-strip-meta{opacity:.64;font-size:11.5px}",
			".dshs-toast{display:flex;align-items:center;gap:8px;padding:7px 11px;border-radius:9px;border:1px solid var(--ds-a-line);background:color-mix(in srgb,var(--ds-a) 8%,var(--ds-fill));font-size:12px;line-height:1.45}",
			".dshs-toast.is-err{border-color:color-mix(in srgb,var(--ds-bad) 38%,var(--ds-line));background:color-mix(in srgb,var(--ds-bad) 9%,var(--ds-fill));color:var(--ds-bad-text)}",
			".dshs-toast-ico{flex:0 0 auto;display:inline-grid;place-items:center;color:var(--ds-a-text)}",
			".dshs-toast.is-err .dshs-toast-ico{color:var(--ds-bad-text)}",
			".dshs-card{display:flex;flex-direction:column;gap:10px;padding:13px 15px;border-radius:12px;border:1px solid var(--ds-line);border-bottom-color:var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi)}",
			".dshs-card.is-toolbar{background:var(--ds-fill-2);border-color:var(--ds-line);padding:11px 13px;gap:8px}",
			".dshs-card.is-inset{padding:11px 13px;border-radius:10px;background:var(--ds-fill-2);box-shadow:none}",
			".dshs-card-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:24px}",
			".dshs-label{font-size:11px;font-weight:600;letter-spacing:.04em;opacity:.54;white-space:nowrap}",
			".dshs-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
			".dshs-field{display:grid;grid-template-columns:76px 1fr;align-items:center;gap:8px 10px;font-size:12px}",
			".dshs-field>span{opacity:.66}",
			".dshs-track{display:flex;align-items:center;gap:5px;flex-wrap:wrap}",
			".dshs-track>.dshs-label{min-width:32px}",
			".dshs-chip{display:inline-flex;align-items:center;gap:5px;font-size:12px;padding:2px 10px;border-radius:999px;cursor:pointer;user-select:none;border:1px solid var(--ds-line);background:var(--ds-fill);opacity:.84;line-height:1.55;white-space:nowrap;transition:background-color .12s ease,border-color .12s ease,color .12s ease,opacity .12s ease}",
			".dshs-chip:hover{opacity:1;background:var(--ds-fill-2);border-color:var(--ds-line-2)}",
			".dshs-chip.is-on{opacity:1;border-color:var(--ds-a-line);background:var(--ds-a-soft);color:var(--ds-a-text);font-weight:600}",
			".dshs-chip.is-empty{opacity:.36}",
			".dshs-chip i{font-style:normal;font-size:11px;opacity:.6;font-weight:500;font-variant-numeric:tabular-nums}",
			".dshs-tabs{display:inline-flex;align-items:center;padding:3px;gap:2px;border-radius:10px;background:var(--ds-fill-2);border:1px solid var(--ds-line)}",
			".dshs-tabs>.dshs-chip{border:1px solid transparent;background:transparent;border-radius:7px;padding:3px 12px;opacity:.68}",
			".dshs-tabs>.dshs-chip:hover{opacity:1;background:var(--ds-fill)}",
			".dshs-tabs>.dshs-chip.is-on{opacity:1;background:var(--ds-a-soft);border-color:color-mix(in srgb,var(--ds-a) 22%,transparent);color:var(--ds-a-text)}",
			".dshs-seg{display:inline-flex;align-items:center;padding:2px;gap:2px;border-radius:8px;background:var(--ds-fill-2);border:1px solid var(--ds-line);flex:0 0 auto}",
			".dshs-seg>span{font-size:12px;padding:2px 10px;border-radius:6px;cursor:pointer;user-select:none;opacity:.66;white-space:nowrap;line-height:1.55;transition:background-color .12s ease,color .12s ease,opacity .12s ease}",
			".dshs-seg>span:hover{opacity:1}",
			".dshs-seg>span.is-on{opacity:1;background:var(--ds-a-soft);color:var(--ds-a-text);font-weight:600}",
			".dshs-seg.is-sm>span{font-size:11px;padding:1px 8px}",
			".dshs-seg.is-busy>span{cursor:default}",
			".dshs-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:30px;padding:0 12px;border-radius:8px;cursor:pointer;border:1px solid var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi);color:inherit;font-size:12px;font-family:inherit;white-space:nowrap;line-height:1;transition:background-color .12s ease,border-color .12s ease,color .12s ease,transform .08s ease}",
			".dshs-btn:hover:not(:disabled){background:var(--ds-fill-2);border-color:var(--ds-line-hover)}",
			".dshs-btn:active:not(:disabled){transform:translateY(.5px)}",
			".dshs-btn:disabled{opacity:.38;cursor:not-allowed}",
			".dshs-btn-pri{background:var(--ds-a);border-color:color-mix(in srgb,var(--ds-a) 82%,#000);box-shadow:inset 0 1px 0 rgba(255,255,255,.22);color:#fff;font-weight:600}",
			".dshs-btn-pri:hover:not(:disabled){background:color-mix(in srgb,var(--ds-a) 88%,#000);border-color:color-mix(in srgb,var(--ds-a) 78%,#000)}",
			".dshs-btn-ghost{background:transparent;border-color:transparent;box-shadow:none}",
			".dshs-btn-ghost:hover:not(:disabled){background:var(--ds-fill-2);border-color:transparent}",
			".dshs-btn-sm{height:26px;padding:0 9px;font-size:11.5px;border-radius:7px}",
			".dshs-btn-danger:hover:not(:disabled),.dshs-btn.is-danger{border-color:color-mix(in srgb,var(--ds-bad) 45%,transparent);color:var(--ds-bad-text);background:color-mix(in srgb,var(--ds-bad) 10%,transparent)}",
			".dshs-btn.is-active{border-color:var(--ds-a-line);background:var(--ds-a-soft);color:var(--ds-a-text)}",
			".dshs-search,.dshs-input{height:30px;padding:0 10px;border-radius:8px;border:1px solid var(--ds-line-2);background:var(--ds-input-bg);color:inherit;font-size:12px;font-family:inherit;min-width:0;transition:border-color .12s ease,box-shadow .12s ease}",
			".dshs-search{padding-left:30px;background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' fill='none' stroke='%23888' stroke-width='1.6' stroke-linecap='round'%3E%3Ccircle cx='6' cy='6' r='4.3'/%3E%3Cpath d='M9.3 9.3 12.6 12.6'/%3E%3C/svg%3E\");background-repeat:no-repeat;background-position:9px 50%}",
			"select.dshs-input{appearance:none;-webkit-appearance:none;padding-right:26px;cursor:pointer;background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none' stroke='%23888' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3 4.6 6 7.6l3-3'/%3E%3C/svg%3E\");background-repeat:no-repeat;background-position:right 8px center}",
			".dshs-search:hover,.dshs-input:hover{border-color:var(--ds-line-hover)}",
			".dshs-search:focus,.dshs-input:focus{outline:none;border-color:var(--ds-a);box-shadow:0 0 0 2.5px var(--ds-a-soft)}",
			".dshs-input:disabled{opacity:.48;cursor:not-allowed}",
			".dshs-num{width:58px;text-align:center;font-variant-numeric:tabular-nums}",
			".dshs-chip:focus-visible,.dshs-seg>span:focus-visible,.dshs-btn:focus-visible,.dshs-micro-btn:focus-visible,.dshs-search:focus-visible,.dshs-input:focus-visible,.dshs-switch:focus-visible,.dshs-check:focus-visible,.dshs-item:focus-visible,.dshs-fold>summary:focus-visible{outline:2px solid var(--ds-a-line);outline-offset:1px}",
			".dshs-editor-frame{display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi);overflow:hidden}",
			".dshs-editor-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;background:var(--ds-fill-2);border-bottom:1px solid var(--ds-line)}",
			".dshs-editor-sub{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:8px 14px;border-bottom:1px solid var(--ds-line);font-size:12px}",
			".dshs-editor-body{padding:12px 14px;display:flex;flex-direction:column;gap:10px}",
			".dshs-code{width:100%;min-height:320px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.65;padding:12px 14px;border-radius:10px;border:1px solid var(--ds-line-2);background:var(--ds-input-bg);color:inherit;tab-size:2;transition:border-color .12s ease,box-shadow .12s ease}",
			".dshs-code:focus{outline:none;border-color:var(--ds-a);box-shadow:0 0 0 2.5px var(--ds-a-soft)}",
			".dshs-md{display:flex;flex-direction:column;gap:8px;padding:14px 16px;border-radius:10px;border:1px solid var(--ds-line);background:var(--ds-input-bg);font-size:12.5px;line-height:1.68;max-height:460px;overflow:auto}",
			".dshs-md h1,.dshs-md h2,.dshs-md h3{margin:6px 0 2px;line-height:1.35;letter-spacing:-.01em}",
			".dshs-md h1{font-size:15px;padding-bottom:5px;border-bottom:1px solid var(--ds-line)}.dshs-md h2{font-size:13.5px}.dshs-md h3{font-size:12.5px;opacity:.88}",
			".dshs-md p{margin:0}.dshs-md ul{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:3px}",
			".dshs-md blockquote{margin:0;padding:5px 10px;border-left:3px solid var(--ds-a-line);background:var(--ds-fill-2);border-radius:0 6px 6px 0;opacity:.88}",
			".dshs-md code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;padding:1px 5px;border-radius:5px;background:var(--ds-fill-2);border:1px solid var(--ds-line)}",
			".dshs-md pre{margin:0;padding:9px 11px;border-radius:8px;border:1px solid var(--ds-line);background:var(--ds-fill);overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:1.55}",
			".dshs-fm-grid{display:flex;flex-wrap:wrap;gap:6px;padding-bottom:8px;margin-bottom:4px;border-bottom:1px dashed var(--ds-line-2)}",
			".dshs-list{display:flex;flex-direction:column;gap:7px}",
			".dshs-item{display:flex;align-items:center;gap:12px;padding:10px 13px;border-radius:10px;border:1px solid var(--ds-line);border-bottom-color:var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi);cursor:pointer;min-width:0;transition:background-color .12s ease,border-color .12s ease}",
			".dshs-item:hover{border-color:var(--ds-line-hover);background:var(--ds-fill-2)}",
			".dshs-item.is-static{cursor:default}",
			".dshs-item.is-static:hover{background:var(--ds-fill);border-color:var(--ds-line-2)}",
			".dshs-item.is-sel{border-color:var(--ds-a-line);background:var(--ds-a-soft)}",
			".dshs-item.has-drawer{border-radius:10px 10px 0 0;border-bottom-color:var(--ds-line);background:var(--ds-fill-2)}",
			".dshs-drawer{display:flex;flex-direction:column;gap:9px;padding:12px 14px 12px 16px;border-radius:0 0 10px 10px;border:1px solid var(--ds-line-2);border-top:0;background:color-mix(in srgb,var(--ds-a) 3.5%,var(--ds-fill));box-shadow:inset 3px 0 0 var(--ds-a)}",
			".dshs-preview-box{display:flex;flex-direction:column;gap:7px;padding:12px 14px 12px 16px;border-radius:10px;border:1px solid var(--ds-line-2);background:color-mix(in srgb,var(--ds-a) 3.5%,var(--ds-fill));box-shadow:inset 3px 0 0 var(--ds-a);font-size:12px;max-height:280px;overflow:auto}",
			".dshs-draft-card{display:flex;flex-direction:column;gap:8px;padding:11px 13px;border-radius:10px;border:1px solid var(--ds-line);border-bottom-color:var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi)}",
			".dshs-source-pre{margin:0;padding:10px 12px;border-radius:8px;border:1px solid var(--ds-line);background:var(--ds-input-bg);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:1.55;white-space:pre-wrap;word-break:break-all;max-height:220px;overflow:auto}",
			".dshs-diff{border:1px solid var(--ds-line-2);border-radius:9px;background:var(--ds-input-bg);max-height:240px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:1.5}",
			".dshs-diff-row{display:grid;grid-template-columns:36px 18px 1fr;padding:1px 10px 1px 0;white-space:pre-wrap;word-break:break-all}",
			".dshs-diff-ln{text-align:right;padding-right:8px;opacity:.38;user-select:none;font-variant-numeric:tabular-nums}",
			".dshs-diff-mk{user-select:none;font-weight:600}",
			".dshs-diff-row.is-add{background:color-mix(in srgb,var(--ds-ok) 11%,transparent);color:var(--ds-ok-text)}",
			".dshs-diff-row.is-del{background:color-mix(in srgb,var(--ds-bad) 10%,transparent);color:var(--ds-bad-text)}",
			".dshs-timeline{display:flex;flex-direction:column;gap:0;position:relative;padding-left:18px}",
			".dshs-timeline::before{content:\"\";position:absolute;left:5px;top:10px;bottom:10px;width:1.5px;background:var(--ds-line-2)}",
			".dshs-tl-item{position:relative;padding:7px 0}",
			".dshs-tl-dot{position:absolute;left:-16.5px;top:14px;width:8px;height:8px;border-radius:50%;background:var(--ds-fill-3);border:1.8px solid var(--ds-a)}",
			".dshs-main{flex:1 1 auto;min-width:0}",
			".dshs-name{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}",
			".dshs-name>b{font-weight:600;font-size:13px;word-break:break-all}",
			".dshs-desc{font-size:12px;opacity:.62;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dshs-meta{font-size:11.5px;opacity:.56;margin-top:2px;word-break:break-all}",
			".dshs-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto}",
			".dshs-row-chev{opacity:.28;flex:0 0 auto;transition:opacity .12s ease,transform .12s ease}",
			".dshs-item:hover .dshs-row-chev{opacity:.78;transform:translateX(2px)}",
			"@media (hover:hover){.dshs-item .dshs-reveal{opacity:0;transition:opacity .12s ease}.dshs-item:hover .dshs-reveal,.dshs-item:focus-within .dshs-reveal{opacity:1}}",
			".dshs-dot{width:8px;height:8px;border-radius:50%;flex:0 0 auto;background:color-mix(in srgb,currentColor 24%,transparent)}",
			".dshs-dot.is-on{background:var(--ds-ok);box-shadow:0 0 0 3px color-mix(in srgb,var(--ds-ok) 18%,transparent)}",
			".dshs-dot.is-idle{background:transparent;border:1.8px solid color-mix(in srgb,currentColor 42%,transparent)}",
			".dshs-dot.is-bad{background:var(--ds-bad);box-shadow:0 0 0 3px color-mix(in srgb,var(--ds-bad) 20%,transparent)}",
			".dshs-dot.is-off{background:color-mix(in srgb,currentColor 18%,transparent)}",
			".dshs-tag{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;line-height:1.65;padding:0 7px;border-radius:999px;background:var(--ds-fill-2);white-space:nowrap;font-weight:500;font-variant-numeric:tabular-nums}",
			".dshs-tag.is-muted{background:transparent;border:1px solid var(--ds-line);opacity:.68;font-weight:400}",
			".dshs-tag.is-ok{background:color-mix(in srgb,var(--ds-ok) 15%,transparent);color:var(--ds-ok-text)}",
			".dshs-tag.is-warn{background:color-mix(in srgb,var(--ds-warn) 16%,transparent);color:var(--ds-warn-text)}",
			".dshs-tag.is-bad{background:color-mix(in srgb,var(--ds-bad) 15%,transparent);color:var(--ds-bad-text)}",
			".dshs-tag.is-accent{background:var(--ds-a-soft);color:var(--ds-a-text)}",
			".dshs-tag.is-line{background:transparent;border:1px solid var(--ds-line-2);opacity:.78}",
			".dshs-tool-row{display:flex;align-items:center;gap:9px;font-size:12px;padding:5px 8px;border-radius:7px;transition:background-color .11s ease,opacity .12s ease}",
			".dshs-tool-row:hover{background:var(--ds-fill-2)}",
			".dshs-tool-row.is-denied{opacity:.48}",
			".dshs-tool-row.is-denied .dshs-tool-name{text-decoration:line-through}",
			".dshs-cred-box{display:flex;flex-direction:column;gap:4px;margin-top:7px;padding:7px 10px;border-radius:8px;background:var(--ds-fill-2);border:1px solid var(--ds-line);font-size:11px}",
			".dshs-micro-btn{font-size:10.5px;padding:1px 7px;border-radius:5px;border:1px solid var(--ds-line);background:var(--ds-fill);color:inherit;opacity:.76;cursor:pointer;font-family:inherit;white-space:nowrap;flex:0 0 auto;transition:background-color .11s ease,border-color .11s ease,opacity .11s ease,color .11s ease}",
			".dshs-micro-btn:hover:not(:disabled){opacity:1;background:var(--ds-fill-3);border-color:var(--ds-line-2);color:var(--ds-a-text)}",
			".dshs-micro-btn:disabled{opacity:.38;cursor:not-allowed}",
			".dshs-switch{appearance:none;-webkit-appearance:none;margin:0;position:relative;width:32px;height:18px;border-radius:999px;background:color-mix(in srgb,currentColor 22%,transparent);cursor:pointer;flex:0 0 auto;transition:background-color .12s ease}",
			".dshs-switch::before{content:\"\";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.22);transition:transform .12s ease}",
			".dshs-switch:checked{background:var(--ds-a)}.dshs-switch:checked::before{transform:translateX(14px)}",
			".dshs-switch:disabled{opacity:.38;cursor:not-allowed}",
			".dshs-toggle{display:inline-flex;align-items:center;gap:7px;font-size:12px;cursor:pointer;user-select:none;white-space:nowrap}",
			".dshs-check{appearance:none;-webkit-appearance:none;margin:0;width:15px;height:15px;border-radius:4px;border:1.4px solid var(--ds-line-hover);background:var(--ds-input-bg);cursor:pointer;flex:0 0 auto;display:inline-grid;place-items:center;transition:background-color .11s ease,border-color .11s ease}",
			".dshs-check:checked{background:var(--ds-a);border-color:var(--ds-a)}",
			".dshs-check:checked::after{content:\"\";width:8px;height:4.5px;border-left:1.8px solid #fff;border-bottom:1.8px solid #fff;transform:rotate(-45deg) translateY(-.5px)}",
			".dshs-check:disabled{opacity:.42;cursor:not-allowed}",
			".dshs-note{font-size:12px;padding:8px 12px;border-radius:9px;background:var(--ds-fill-2);white-space:pre-wrap;word-break:break-all;border-left:3px solid var(--ds-line-2)}",
			".dshs-note.is-err{background:color-mix(in srgb,var(--ds-bad) 9%,transparent);border-left-color:var(--ds-bad);color:var(--ds-bad-text)}",
			".dshs-note.is-warn{background:color-mix(in srgb,var(--ds-warn) 10%,transparent);border-left-color:var(--ds-warn)}",
			".dshs-note.is-info{border-left-color:var(--ds-a)}",
			".dshs-empty{padding:24px 18px;border-radius:11px;border:1px dashed var(--ds-line-2);background:color-mix(in srgb,currentColor 1.2%,transparent);text-align:center;font-size:12px;display:flex;flex-direction:column;align-items:center;gap:7px}",
			".dshs-empty-ico{width:34px;height:34px;border-radius:10px;background:var(--ds-fill-2);border:1px solid var(--ds-line);display:inline-grid;place-items:center;opacity:.68;margin-bottom:2px}",
			".dshs-empty-title{font-weight:600;font-size:12.5px;opacity:.86}",
			".dshs-empty-sub{font-size:11.5px;opacity:.56;max-width:420px}",
			".dshs-fold{border:1px solid var(--ds-line);border-bottom-color:var(--ds-line-2);border-radius:12px;background:var(--ds-fill);box-shadow:var(--ds-edge-hi);padding:0 14px}",
			".dshs-fold[open]{padding-bottom:14px}",
			".dshs-fold>summary{list-style:none;display:flex;align-items:center;gap:9px;margin:0 -14px;padding:10px 14px;cursor:pointer;user-select:none;font-size:12.5px;font-weight:600;border-radius:12px;transition:background-color .12s ease}",
			".dshs-fold[open]>summary{border-bottom:1px solid var(--ds-line);border-radius:12px 12px 0 0}",
			".dshs-fold>summary::-webkit-details-marker{display:none}",
			".dshs-fold>summary:hover{background:var(--ds-fill-2)}",
			".dshs-fold .dshs-chev{transition:transform .12s ease;opacity:.58}",
			".dshs-fold[open]>summary .dshs-chev{transform:rotate(90deg)}",
			".dshs-quote-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px}",
			".dshs-quote-box{padding:8px 10px;border-radius:8px;border:1px solid var(--ds-line);background:var(--ds-input-bg);font-size:11.5px;line-height:1.5}",
			".dshs-bar{height:5px;border-radius:999px;background:var(--ds-fill-3);overflow:hidden;width:64px;flex:0 0 auto}",
			".dshs-bar>i{display:block;height:100%;border-radius:999px;background:var(--ds-a)}",
			".dshs-pager{display:flex;align-items:center;justify-content:center;gap:8px;padding-top:4px;font-size:12px}",
			".dshs-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}",
			".dshs-sep{width:1px;height:15px;background:var(--ds-line-2);margin:0 4px;flex:0 0 auto}",
			".dshs-link{cursor:pointer;opacity:.65;user-select:none;white-space:nowrap;flex:0 0 auto}.dshs-link:hover{opacity:1;color:var(--ds-a-text)}",
			".dshs-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}",
			"@media (prefers-reduced-motion:reduce){.dshs-root *{transition:none!important}}"
		].join("");

		function ensureStudioStyles() {
			if (typeof document === "undefined" || !document.head) return;
			const prev = document.getElementById("dsh-studio-css");
			if (prev && prev.textContent === STUDIO_CSS) return;
			const el = prev || document.createElement("style");
			el.id = "dsh-studio-css";
			el.textContent = STUDIO_CSS;
			if (!prev) document.head.appendChild(el);
		}
		ensureStudioStyles();

		/** 标题旁的内联 SVG 标记（无外链图标），放在强调色小方块里。 */
		function StudioMark({ kind }) {
			const paths = {
				skill: "M4.5 5.2h7M4.5 8h7M4.5 10.8h4.5",
				mcp: "M5.5 3.5v3M10.5 3.5v3M4 6.5h8v2.2a4 4 0 0 1-8 0zM8 12.7v1.6",
				snapshot: "M3 5.5h2.2l1-1.6h3.6l1 1.6H13v6.8H3zM8 10.8a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8z",
				evolve: "M8 2.4l1.4 3.2 3.4.4-2.5 2.3.7 3.4L8 9.9l-3 1.8.7-3.4-2.5-2.3 3.4-.4z"
			};
			return h(
				"span",
				{ className: "dshs-mark", "aria-hidden": "true" },
				h(
					"svg",
					{ width: 16, height: 16, viewBox: "0 0 16 16" },
					h("path", { d: paths[kind] || paths.skill, fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" })
				)
			);
		}

		/** 面板标题：图标 + 名字 + 一句说明，右侧可放页签等。 */
		function PanelHeader({ kind, title, sub, children }) {
			return h(
				"div",
				{ className: "dshs-head" },
				h(StudioMark, { kind }),
				h(
					"div",
					{ className: "dshs-grow" },
					h("div", { className: "dshs-title" }, title),
					sub ? h("div", { className: "dshs-sub" }, sub) : null
				),
				children
			);
		}

		/** 统计卡：数字 + 标签。tone = accent / warn / ok / bad。 */
		function StatCard({ value, label, tone }) {
			return h("div", { className: tone ? "dshs-stat is-" + tone : "dshs-stat" }, h("b", {}, String(value)), h("span", {}, label));
		}

		/** 一组互斥选项（分段控件）。options = [[value, label, title?]]；busy 时不响应点击。 */
		function Seg({ value, options, onChange, small, busy }) {
			return h(
				"div",
				{ className: "dshs-seg" + (small ? " is-sm" : "") + (busy ? " is-busy" : ""), role: "radiogroup" },
				options.map(([key, label, title]) =>
					h(
						"span",
						{
							key,
							role: "radio",
							tabIndex: 0,
							title,
							"aria-checked": value === key,
							className: value === key ? "is-on" : "",
							onClick: busy ? undefined : () => onChange(key),
							onKeyDown: (event) => {
								if (busy || (event.key !== "Enter" && event.key !== " ")) return;
								event.preventDefault();
								onChange(key);
							}
						},
						label
					)
				)
			);
		}

		/** 状态 / 错误提示条。 */
		function Note({ tone, children }) {
			return h("div", { className: tone ? "dshs-note is-" + tone : "dshs-note", role: tone === "err" ? "alert" : "status" }, children);
		}

		/** 置顶轻量反馈横幅：带状态图标与一键关闭，避免提示沉底或列表剧烈跳动。 */
		function ToastBar({ msg, err, onDismiss }) {
			const isErr = Boolean(err && String(err).trim() !== "");
			const content = isErr ? err : msg;
			if (!content || String(content).trim() === "") return null;
			return h(
				"div",
				{ className: isErr ? "dshs-toast is-err" : "dshs-toast", role: isErr ? "alert" : "status" },
				h(
					"span",
					{ className: "dshs-toast-ico", "aria-hidden": "true" },
					h(
						"svg",
						{ width: 14, height: 14, viewBox: "0 0 16 16" },
						h("path", {
							d: isErr ? "M8 2.4 14 13H2zM8 6.5v3.2M8 11.6h.01" : "M8 2.2a5.8 5.8 0 1 0 0 11.6A5.8 5.8 0 0 0 8 2.2zM5.6 8.2l1.6 1.6 3.3-3.4",
							fill: "none",
							stroke: "currentColor",
							strokeWidth: 1.5,
							strokeLinecap: "round",
							strokeLinejoin: "round"
						})
					)
				),
				h("span", { className: "dshs-grow", style: { wordBreak: "break-all" } }, content),
				typeof onDismiss === "function"
					? h(
							"button",
							{ type: "button", className: "dshs-micro-btn", onClick: onDismiss, title: "关闭提示", "aria-label": "关闭提示" },
							"✕"
						)
					: null
			);
		}

		/** 带线性内联图标的图形化空状态。 */
		function EmptyState({ icon, title, sub, action }) {
			const paths = {
				search: "M7 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM10 10l3 3",
				box: "M2.5 5.2 8 2.6l5.5 2.6v5.6L8 13.4l-5.5-2.6zM2.5 5.2 8 7.8l5.5-2.6M8 7.8v5.6",
				trash: "M3.5 4.5h9M6 4.5V3.2h4v1.3M4.8 4.5l.6 8.2h5.2l.6-8.2",
				check: "M8 2.4a5.6 5.6 0 1 0 0 11.2A5.6 5.6 0 0 0 8 2.4zM5.6 8.1l1.6 1.6 3.3-3.4"
			};
			return h(
				"div",
				{ className: "dshs-empty" },
				h(
					"span",
					{ className: "dshs-empty-ico", "aria-hidden": "true" },
					h(
						"svg",
						{ width: 17, height: 17, viewBox: "0 0 16 16" },
						h("path", { d: paths[icon] || paths.box, fill: "none", stroke: "currentColor", strokeWidth: 1.35, strokeLinecap: "round", strokeLinejoin: "round" })
					)
				),
				title ? h("div", { className: "dshs-empty-title" }, title) : null,
				sub ? h("div", { className: "dshs-empty-sub" }, sub) : null,
				action || null
			);
		}

		/** 把时间戳格式化为友好的相对时间串（仅按时间差计算，不依赖系统区域设置）。 */
		function relTime(value) {
			if (!value) return "—";
			const ms = typeof value === "number" ? value : Date.parse(String(value));
			if (!Number.isFinite(ms)) return String(value);
			const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
			if (diffSec < 60) return "刚刚";
			const min = Math.floor(diffSec / 60);
			if (min < 60) return min + " 分钟前";
			const hr = Math.floor(min / 60);
			if (hr < 24) return hr + " 小时前";
			const day = Math.floor(hr / 24);
			if (day < 30) return day + " 天前";
			return new Date(ms).toISOString().slice(0, 10);
		}

		/** 行内 Markdown 片段渲染（只转 React 节点，不用 innerHTML，彻底防 XSS）。 */
		function renderInlineMd(line) {
			const parts = String(line ?? "").split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
			return parts.filter((p) => p !== "").map((part, idx) => {
				if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
					return h("code", { key: idx }, part.slice(1, -1));
				}
				if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
					return h("b", { key: idx }, part.slice(2, -2));
				}
				return part;
			});
		}

		/** 轻量安全的 Markdown + Frontmatter 排版预览组件（用于只读/编辑预览及轮次报告）。 */
		function MarkdownPreview({ text }) {
			const raw = String(text ?? "");
			const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
			const fmPairs = [];
			if (fmMatch) {
				for (const line of fmMatch[1].split(/\r?\n/)) {
					const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.+)$/.exec(line.trim());
					if (kv) fmPairs.push([kv[1], kv[2].replace(/^["']|["']$/g, "")]);
				}
			}
			const body = fmMatch ? raw.slice(fmMatch[0].length) : raw;
			const lines = body.split(/\r?\n/);
			const blocks = [];
			let i = 0;
			while (i < lines.length) {
				const line = lines[i];
				if (line.trim() === "") {
					i += 1;
					continue;
				}
				if (line.trimStart().startsWith("```")) {
					const codeLines = [];
					i += 1;
					while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
						codeLines.push(lines[i]);
						i += 1;
					}
					i += 1;
					blocks.push(h("pre", { key: "pre:" + i }, codeLines.join("\n")));
					continue;
				}
				const hMatch = /^(#{1,3})\s+(.+)$/.exec(line);
				if (hMatch) {
					const tag = "h" + hMatch[1].length;
					blocks.push(h(tag, { key: "h:" + i }, ...renderInlineMd(hMatch[2])));
					i += 1;
					continue;
				}
				if (/^\s*[-*]\s+/.test(line)) {
					const items = [];
					while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
						items.push(h("li", { key: "li:" + i }, ...renderInlineMd(lines[i].replace(/^\s*[-*]\s+/, ""))));
						i += 1;
					}
					blocks.push(h("ul", { key: "ul:" + i }, ...items));
					continue;
				}
				if (line.trimStart().startsWith(">")) {
					blocks.push(h("blockquote", { key: "q:" + i }, ...renderInlineMd(line.replace(/^\s*>\s?/, ""))));
					i += 1;
					continue;
				}
				blocks.push(h("p", { key: "p:" + i }, ...renderInlineMd(line)));
				i += 1;
			}
			return h(
				"div",
				{ className: "dshs-md" },
				fmPairs.length > 0
					? h(
							"div",
							{ className: "dshs-fm-grid" },
							...fmPairs.map(([k, v]) => h("span", { key: k, className: k === "name" ? "dshs-tag is-accent dshs-mono" : "dshs-tag is-muted", title: k + ": " + v }, k + ": " + (v.length > 52 ? v.slice(0, 52) + "…" : v)))
						)
					: null,
				...(blocks.length > 0 ? blocks : [h("span", { key: "empty", className: "dshs-sub" }, "（暂无正文内容）")])
			);
		}

		/** 分组标题行仍在用的几条内联样式（其余元素都改用上面的类名）。 */
		const s = {
			badge: { fontSize: "10.5px", padding: "0 7px", borderRadius: "999px", background: "var(--ds-fill-2)", whiteSpace: "nowrap" },
			groupRow: {
				display: "flex",
				alignItems: "center",
				gap: "6px",
				padding: "5px 9px",
				marginTop: "4px",
				borderRadius: "7px",
				background: "var(--ds-fill-2)",
				borderLeft: "3px solid var(--ds-a-line)",
				cursor: "pointer",
				userSelect: "none"
			},
			groupName: { fontWeight: 600, fontSize: "12.5px", opacity: 0.95 },
			groupCount: { fontSize: "10.5px", opacity: 0.55, marginLeft: "2px" }
		};
		//#endregion
		//#region src/client/skill-widgets.js
		/** Source label map (fall back to the raw source). */
		function sourceLabel(source) {
			const map = {
				"user-agents": "我的技能",
				"user-dsh": "DSH 技能",
				"project-dsh": "本项目 DSH 技能",
				"project-agents": "本项目技能",
				custom: "自定义目录",
				runtime: "运行时提供",
				bundled: "内置"
			};
			return map[source] ?? source;
		}
		/** Invocation badge. */
		function InvBadge({ ok, children }) {
			return h("span", { className: ok ? "dshs-tag is-ok" : "dshs-tag is-bad" }, children);
		}
		/** Monochrome chevron (inline SVG, no emoji) used by the group fold rows. */
		function Chevron({ open }) {
			return h(
				"svg",
				{
					width: 10,
					height: 10,
					viewBox: "0 0 10 10",
					"aria-hidden": "true",
					style: { flex: "0 0 auto", transform: open ? "rotate(90deg)" : "none", transition: "transform 120ms ease" }
				},
				h("path", {
					d: "M3 1.5 L7 5 L3 8.5",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: 1.4,
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})
			);
		}
		/** One collapsible group header row (group view). */
		function GroupHeader({ label, count, open, hint, onToggle }) {
			return h(
				"div",
				{ style: s.groupRow, onClick: onToggle },
				h(Chevron, { key: "c", open }),
				h("span", { style: s.groupName, key: "n" }, label),
				h("span", { style: s.groupCount, key: "k" }, String(count)),
				hint ? h("span", { style: s.badge, key: "h" }, hint) : null
			);
		}
		/** Master + per-interface switches for one skill. */
		function PolicyRow({ skill, disabled, onToggle }) {
			const item = (label, checked, patchKey, hint) =>
				h(
					"label",
					{ className: "dshs-toggle", title: hint, key: patchKey },
					h("input", {
						type: "checkbox",
						className: "dshs-switch",
						checked,
						disabled,
						onChange: (event) => onToggle({ [patchKey]: event.target.checked })
					}),
					label
				);
			return h(
				"div",
				{ className: "dshs-row", style: { gap: "18px" } },
				item("启用", skill.modelInvocable && skill.userInvocable, "enabled", "模型和你都可以用"),
				item("模型可用", skill.modelInvocable, "modelInvocable", "模型能自动选用"),
				item("自己可用", skill.userInvocable, "userInvocable", "你能用斜杠命令调用")
			);
		}
		/** One skill row in the list view——和 MCP 面板同一套行卡语言，带 7 日触发热度微徽标。 */
		function SkillRow({ skill, selected, onSelect, onToggle, onDelete, showGroup, usage }) {
			const editable = skill.editable === true;
			const active = skill.modelInvocable === true && skill.userInvocable === true;
			const badges = [];
			if (showGroup && typeof skill.group === "string" && skill.group !== "") {
				badges.push(h("span", { className: "dshs-tag is-accent", key: "grp" }, skill.group));
			}
			badges.push(h("span", { className: "dshs-tag is-muted", key: "src" }, sourceLabel(skill.source)));
			if (usage && usage.triggers > 0) {
				badges.push(
					h(
						"span",
						{
							className: usage.failureRate > 0.2 ? "dshs-tag is-warn" : "dshs-tag is-ok",
							key: "use",
							title: "近 7 天触发 " + usage.triggers + " 次 · 注入 " + (usage.injections ?? 0) + " 次"
						},
						"7日 ×" + usage.triggers
					)
				);
			}
			if (skill.nested) badges.push(h("span", { className: "dshs-tag is-warn", key: "nest" }, "嵌套"));
			if (!editable) badges.push(h("span", { className: "dshs-tag is-line", key: "ro" }, "只读"));
			if (skill.nameValid === false) {
				badges.push(
					h(
						"span",
						{ className: "dshs-tag is-bad", key: "nv", title: "frontmatter name 是「" + (skill.declaredName || "") + "」，名称要用小写字母、数字和连字符（例如 my-skill）" },
						"名称不规范"
					)
				);
			}
			if (typeof skill.shadowedBy === "string" && skill.shadowedBy !== "") {
				badges.push(
					h("span", { className: "dshs-tag is-warn", key: "sb", title: "同名时实际使用的是 " + skill.shadowedBy }, "被 " + skill.shadowedBy + " 盖住")
				);
			}
			if (Array.isArray(skill.shadows) && skill.shadows.length > 0) {
				badges.push(h("span", { className: "dshs-tag is-muted", key: "sw", title: "盖住了 " + skill.shadows.join(", ") }, "盖住 " + skill.shadows.length + " 个"));
			}
			return h(
				"div",
				{
					className: selected ? "dshs-item is-sel" : "dshs-item",
					role: "button",
					tabIndex: 0,
					onClick: onSelect,
					onKeyDown: (event) => {
						if (event.target !== event.currentTarget || event.key !== "Enter") return;
						event.preventDefault();
						onSelect();
					}
				},
				h("span", { className: active ? "dshs-dot is-on" : "dshs-dot is-off", title: active ? "已启用" : "未完全启用" }),
				h(
					"div",
					{ className: "dshs-main" },
					h("div", { className: "dshs-name" }, h("b", {}, skill.name), ...badges),
					h("div", { className: "dshs-desc", title: skill.description || "" }, skill.description || "（暂无说明）")
				),
				h(
					"div",
					{ className: "dshs-actions", onClick: (event) => event.stopPropagation() },
					typeof onDelete === "function" && typeof skill.dir === "string" && skill.dir !== ""
						? h(
								"button",
								{
									className: "dshs-btn dshs-btn-ghost dshs-btn-sm dshs-btn-danger dshs-reveal",
									title: "移到回收站",
									onClick: (event) => {
										event.stopPropagation();
										onDelete(skill);
									}
								},
								"删除"
							)
						: null,
					h(
						"label",
						{ className: "dshs-toggle", style: { opacity: editable ? 1 : 0.45 }, title: editable ? "启用 / 停用" : "只读，不能切换" },
						h("input", {
							type: "checkbox",
							className: "dshs-switch",
							"aria-label": "启用 " + skill.name,
							checked: active,
							disabled: !editable,
							onChange: (event) => onToggle({ enabled: event.target.checked })
						})
					),
					h(
						"svg",
						{ className: "dshs-row-chev", width: 13, height: 13, viewBox: "0 0 14 14", "aria-hidden": "true" },
						h("path", { d: "M5.2 3.2 L9 7 L5.2 10.8", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" })
					)
				)
			);
		}
		//#endregion
		//#region src/client/McpPanel.js
		/**
		 * MCP 服务器面板（独立设置页）。
		 * 涵盖按需加载三档治理、验证/试运行/熔断可视、凭据按需展开、注册表损坏一键回滚及目录准确率巡检。
		 */
		function McpPanel() {
			const [data, setData] = React.useState(null);
			const [busyKey, setBusyKey] = React.useState(null);
			const busy = busyKey !== null;
			const [msg, setMsg] = React.useState("");
			const [err, setErr] = React.useState("");
			const [openTools, setOpenTools] = React.useState(null);
			const [serverQuery, setServerQuery] = React.useState("");
			const [tierFilter, setTierFilter] = React.useState("all");
			const [connFilter, setConnFilter] = React.useState("all");
			const [revealedCreds, setRevealedCreds] = React.useState({});
			const [revealedValues, setRevealedValues] = React.useState({});
			const [openCredServers, setOpenCredServers] = React.useState({});
			const [copiedKey, setCopiedKey] = React.useState("");
			const [toolQuery, setToolQuery] = React.useState("");
			const [confirmRemove, setConfirmRemove] = React.useState(null);
			const [idle, setIdle] = React.useState("5");
			const [trunc, setTrunc] = React.useState("150");
			const [updates, setUpdates] = React.useState({});
			const [checking, setChecking] = React.useState(false);
			const [catEval, setCatEval] = React.useState(null);

			// 设置输入框只在首次加载与保存之后回填：其他操作触发的刷新不能冲掉正在输入的值
			const settingsFilled = React.useRef(false);
			const refresh = React.useCallback(async () => {
				try {
					const result = await api.mcpList();
					setData(result);
					if (!settingsFilled.current) {
						settingsFilled.current = true;
						setIdle(String(result.idleTimeoutMinutes ?? 5));
						setTrunc(String(result.toolDescriptionMaxLength ?? 150));
					}
					setErr("");
				} catch (error) {
					setErr("读取失败：" + String(error instanceof Error ? error.message : error));
				}
			}, []);

			const loadCatalogEval = React.useCallback(async () => {
				try {
					const res = await api.mcpCatalogEval();
					setCatEval(res);
				} catch {
					/* 目录巡检状态静默可选 */
				}
			}, []);

			React.useEffect(() => {
				refresh();
				loadCatalogEval();
			}, [refresh, loadCatalogEval]);

			const run = async (action, key = "*") => {
				setBusyKey(key);
				setMsg("");
				setErr("");
				try {
					return await action();
				} catch (error) {
					setErr("操作失败：" + String(error instanceof Error ? error.message : error));
					return null;
				} finally {
					setBusyKey(null);
				}
			};

			const setTier = (server, tier) =>
				run(async () => {
					await api.mcpUpsert({ name: server.name, tier });
					setMsg(server.name + " 已设为「" + TIER_LABEL[tier] + "」");
					await refresh();
				}, server.name);

			const reload = (server) =>
				run(async () => {
					await api.mcpReload(server.name);
					setMsg(server.name + " 已重连");
					await refresh();
				}, server.name);

			const verifyOne = (server) =>
				run(async () => {
					const r = await api.mcpVerify(server.name, { reset: true, promote: true });
					const ok = r && r.verify && r.verify.status === "verified";
					setMsg(ok ? server.name + (r.promoted ? " 握手验证通过，已解除试运行限制" : " 握手验证通过") : server.name + " 验证未通过：" + ((r && r.verify && r.verify.error) || "请检查上游服务"));
					await refresh();
				}, server.name);

			const rollbackCorruptRegistry = () =>
				run(async () => {
					const hist = await api.historyList({ name: "mcp-registry", limit: 20 });
					const target = (hist.records || []).find((r) => r && r.state && r.state.exists === true && r.action !== "registry-corrupt" && r.action !== "registry-missing");
					if (!target) throw new Error("未找到损坏前的有效历史版本记录，若确认放弃旧配置请点「确认并重新开始」。");
					await api.historyRollback("mcp-registry", target.id, "面板从损坏保护态恢复至 " + target.id);
					await api.mcpCorruptAck().catch(() => null);
					setMsg("已回滚注册表至历史版本 " + target.id);
					await refresh();
				});

			const runCatalogEvalNow = () =>
				run(async () => {
					const res = await api.mcpCatalogEvalRun();
					await loadCatalogEval();
					const hitStr = res && res.hits != null ? res.hits + "/" + res.total + " (" + ((res.hitRate || 0) * 100).toFixed(1) + "%)" : "完成";
					setMsg("目录选工具准确率抽测完成：" + hitStr);
				});

			const remove = (server) =>
				run(async () => {
					if (confirmRemove !== server.name) {
						setConfirmRemove(server.name);
						setMsg("再点一次「确认删除」，会同时清掉 " + server.name + " 的备注、可见工具和空闲时间设置");
						setTimeout(() => setConfirmRemove((cur) => (cur === server.name ? null : cur)), 4000);
						return;
					}
					setConfirmRemove(null);
					await api.mcpRemove(server.name);
					setMsg("已删除 " + server.name);
					await refresh();
				}, server.name);

			const saveTools = (server, mode, names) =>
				run(async () => {
					const result = await api.mcpTools(server.name, mode, names);
					setMsg(server.name + " 工具过滤已保存：" + result.server.toolCount + " / " + result.server.rawToolCount + " 个对外可见");
					await refresh();
				}, server.name);

			const takeover = (server) =>
				run(async () => {
					const result = await api.mcpTakeover(server.name);
					setMsg(
						server.name +
							" 已接管（原生行 " +
							(result.rowId || "?") +
							(result.changed ? " 已禁用" : " 本来就是禁用") +
							"），重启 DSH 后由本插件按需连接"
					);
					await refresh();
				}, server.name);

			const saveSettings = () =>
				run(async () => {
					const result = await api.mcpSettings({
						idleTimeoutMinutes: Number(idle),
						toolDescriptionMaxLength: Number(trunc)
					});
					setMsg("空闲 " + result.idleTimeoutMinutes + " 分钟后断开 · 说明最长 " + result.toolDescriptionMaxLength + " 字");
					settingsFilled.current = false;
					await refresh();
				});

			const checkUpdates = async () => {
				setChecking(true);
				setMsg("");
				setErr("");
				try {
					const result = await api.mcpUpdateCheck();
					const map = {};
					for (const item of result.servers ?? []) map[item.name] = item;
					setUpdates(map);
					const t = result.totals ?? {};
					setMsg(
						"已查 " + (t.total ?? 0) + " 个 · 有新版 " + (t.behind ?? 0) + " · 最新 " + (t.latest ?? 0) +
							" · 无法判定 " + (t.unknownSource ?? 0) + " · 失败 " + (t.failed ?? 0) + "（只检查，不更新）"
					);
				} catch (error) {
					setErr("检查更新失败：" + String(error instanceof Error ? error.message : error));
				} finally {
					setChecking(false);
				}
			};

			const updateBadge = (up) => {
				if (up === undefined) return null;
				const palette = {
					behind: ["有新版", "is-warn"],
					latest: ["最新", "is-ok"],
					"unknown-source": ["无上游", "is-line"],
					failed: ["检查失败", "is-bad"]
				};
				const entry = palette[up.status];
				if (entry === undefined) return null;
				const [label, tone] = entry;
				const detail = up.status === "behind" ? " " + (up.localVersion || "?") + " → " + (up.remoteVersion || "?") : "";
				const title = [up.via ? up.via + " " + (up.source || "") : "", up.note || ""].filter((x) => x !== "").join("\n");
				return h("span", { title, className: "dshs-tag " + tone }, label + detail);
			};

			const TIER_LABEL = { eager: "启用", "on-demand": "按需启用", disabled: "停用" };
			const TIER_HINT = {
				eager: "一连接就把全部工具交给模型，省事，但每轮都会多占一些字数。",
				"on-demand": "只显示名字和一句说明，模型要用时再加载完整参数。",
				disabled: "不连接，也不告诉模型有这些工具。"
			};

			const servers = data === null ? [] : data.servers ?? [];
			const connected = servers.filter((x) => x.status === "connected").length;
			const idleCount = servers.filter((x) => x.status === "idle").length;
			const errorCount = servers.filter((x) => x.status === "error").length;
			const verifiedCount = servers.filter((x) => x.verify && x.verify.status === "verified" && !x.trial).length;
			const toolTotal = servers.reduce((sum, x) => sum + (x.toolCount ?? 0), 0);
			const checkedCount = Object.keys(updates).length;
			const behindCount = Object.values(updates).filter((u) => u.status === "behind").length;
			const tierCount = (tier) => servers.filter((x) => x.tier === tier).length;

			const visibleServers = servers.filter((server) => {
				if (tierFilter !== "all" && server.tier !== tierFilter) return false;
				if (connFilter !== "all" && server.status !== connFilter) return false;
				const needle = serverQuery.trim().toLowerCase();
				if (needle === "") return true;
				return (server.name + " " + (server.notes ?? "") + " " + (server.endpoint ?? "")).toLowerCase().includes(needle);
			});

			const copyValue = async (key, value) => {
				try {
					await navigator.clipboard.writeText(String(value ?? ""));
					setCopiedKey(key);
					setTimeout(() => setCopiedKey(""), 1200);
				} catch {
					setErr("复制失败：浏览器不允许写入剪贴板。");
				}
			};

			const fetchCredential = async (serverName, cred, id) => {
				// 每次都取现值：缓存到面板关闭的话，凭据轮换后显示 / 复制的还是旧值
				const result = await api.mcpCredential(serverName, cred.kind, cred.key);
				const value = typeof result?.value === "string" ? result.value : "";
				setRevealedValues((prev) => Object.assign({}, prev, { [id]: value }));
				return value;
			};

			const toggleReveal = async (serverName, cred, id) => {
				try {
					if (revealedCreds[id] === true) {
						setRevealedCreds((prev) => Object.assign({}, prev, { [id]: false }));
						return;
					}
					await fetchCredential(serverName, cred, id);
					setRevealedCreds((prev) => Object.assign({}, prev, { [id]: true }));
				} catch (error) {
					setErr(String(error instanceof Error ? error.message : error));
				}
			};

			const copyCredential = async (serverName, cred, id) => {
				try {
					const value = await fetchCredential(serverName, cred, id);
					await copyValue(id, value);
				} catch (error) {
					setErr(String(error instanceof Error ? error.message : error));
				}
			};

			const drifted = (server) => server.sourceRowId != null && server.desiredNative === "disabled" && server.nativeState === "active";
			const breakerTripped = (server) => Boolean(server.health && server.health.breaker && server.health.breaker.state === "open");
			const statusLabel = (status) =>
				status === "connected"
					? "已连接"
					: status === "error"
						? "连接错误"
						: status === "disabled"
							? "已停用"
							: "空闲待命";

			const dotClass = (server) =>
				drifted(server) || breakerTripped(server) || server.status === "error"
					? "dshs-dot is-bad"
					: server.status === "connected"
						? "dshs-dot is-on"
						: server.status === "idle"
							? "dshs-dot is-idle"
							: "dshs-dot is-off";

			const builtin = data && data.builtin ? data.builtin : null;
			const guardBadge = (() => {
				if (builtin === null) return null;
				const g = builtin.guard;
				const tone = g === "armed" ? "is-ok" : g === "off" ? "" : "is-bad";
				const label = g === "armed" ? "内建 MCP 守卫 · 已布防" : g === "off" ? "内建 MCP 守卫 · 已关闭" : "内建 MCP 守卫 · 不可用";
				const rejected = Number(builtin.rejected) || 0;
				const tail = [
					"已拦截原生侧越权修改 " + rejected + " 次",
					builtin.lastRejected ? "最近拦截：" + (builtin.lastRejected.names || []).join("、") : null
				].filter(Boolean).join(" · ");
				return h(
					"div",
					{ style: { display: "flex", flexDirection: "column", gap: "6px" } },
					h(
						"div",
						{ className: tone ? "dshs-status-strip " + tone : "dshs-status-strip", title: "DSH 自带的 Settings → MCP 写路径：新增 / 修改 / 启用被拦，删除 / 停用放行" },
						h(
							"span",
							{ className: "dshs-strip-title" },
							h(
								"svg",
								{ width: 13, height: 13, viewBox: "0 0 16 16", "aria-hidden": "true" },
								h("path", { d: "M8 2.2 13 4.2v3.6c0 3.1-2.1 5.1-5 6-2.9-.9-5-2.9-5-6V4.2zM6 8.1l1.4 1.4L10.3 6.6", fill: "none", stroke: "currentColor", strokeWidth: 1.45, strokeLinecap: "round", strokeLinejoin: "round" })
							),
							label
						),
						h("span", { className: "dshs-strip-meta" }, tail)
					),
					g === "unavailable"
						? h(
								Note,
								{ tone: "err" },
								"守卫没挂上：在 DSH 的 Settings → MCP 里新增的 server 不会被拦，会和 dsh-studio 注册表分叉。请只用本页增删 MCP。"
							)
						: null
				);
			})();

			const corrupt = data && data.registryCorrupt ? data.registryCorrupt : null;
			const corruptBanner =
				corrupt === null
					? null
					: h(
							Note,
							{ tone: "err" },
							"注册表 mcp.json 损坏保护中（" + (corrupt.at || "?") + "，坏文件留档 " + (corrupt.archivedTo || "无") + "）：所有写入已暂停。",
							h(
								"div",
								{ className: "dshs-row", style: { marginTop: "6px" } },
								h(
									"button",
									{
										type: "button",
										className: "dshs-btn dshs-btn-sm dshs-btn-pri",
										disabled: busy,
										onClick: rollbackCorruptRegistry
									},
									"一键回滚到上一正常版"
								),
								h(
									"button",
									{
										type: "button",
										className: "dshs-btn dshs-btn-sm",
										disabled: busy,
										onClick: () =>
											run(async () => {
												await api.mcpCorruptAck();
												setMsg("已确认，写入闸解除（坏文件仍留档）");
												refresh();
											})
									},
									"确认并重新开始"
								)
							)
						);

			const chip = (key, label, n, active, onPick) =>
				h(
					"span",
					{
						key,
						role: "button",
						tabIndex: 0,
						className: "dshs-chip" + (active ? " is-on" : n === 0 ? " is-empty" : ""),
						onClick: onPick,
						onKeyDown: (event) => {
							if (event.key === "Enter" || event.key === " ") {
								event.preventDefault();
								onPick();
							}
						}
					},
					label,
					h("i", {}, String(n))
				);

			const credentialSection = (server) => {
				const expanded = openCredServers[server.name] === true;
				return h(
					"div",
					{ style: { marginTop: "5px" } },
					h(
						"button",
						{
							type: "button",
							className: "dshs-micro-btn",
							onClick: () => setOpenCredServers((prev) => Object.assign({}, prev, { [server.name]: !expanded }))
						},
						"凭据 " + server.credentials.length + " 项 " + (expanded ? "▴" : "▾")
					),
					expanded
						? h(
								"div",
								{ className: "dshs-cred-box dshs-mono" },
								...server.credentials.map((cred) => {
									const id = server.name + "|" + cred.kind + "|" + cred.key;
									const shown = revealedCreds[id] === true;
									const text = shown && revealedValues[id] !== undefined ? revealedValues[id] : cred.value;
									return h(
										"div",
										{ key: id, style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "nowrap" } },
										h("span", { title: cred.kind + " · " + cred.key, style: { opacity: 0.55, minWidth: "96px", whiteSpace: "nowrap", flexShrink: 0, overflow: "hidden", textOverflow: "ellipsis" } }, cred.key),
										h("span", { style: { opacity: 0.88, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: "1 1 auto", minWidth: 0 } }, text),
										cred.sensitive === true
											? h("button", { type: "button", className: "dshs-micro-btn", title: shown ? "隐藏" : "显示原文", onClick: () => toggleReveal(server.name, cred, id) }, shown ? "隐藏" : "显示")
											: null,
										h("button", { type: "button", className: "dshs-micro-btn", title: "复制全部内容", onClick: () => copyCredential(server.name, cred, id) }, copiedKey === id ? "已复制" : "复制")
									);
								})
							)
						: null
				);
			};

			const toolsPanel = (cur) => {
				const names = new Set((cur.toolFilter && cur.toolFilter.names) || []);
				const mode = (cur.toolFilter && cur.toolFilter.mode) || "all";
				const writeSet = new Set((cur.access && cur.access.writeTools) || []);
				const q = toolQuery.trim().toLowerCase();
				const allList = cur.allTools || [];
				const list = allList.filter((t) => q === "" || (t.name + " " + t.description).toLowerCase().includes(q));
				return h(
					"div",
					{
						key: cur.name + ":tools",
						className: "dshs-drawer"
					},
					h(
						"div",
						{ className: "dshs-card-h" },
						h("b", { style: { fontSize: "12.5px" } }, cur.name + " 的工具"),
						h("span", { className: "dshs-tag is-accent" }, "对外 " + cur.toolCount + " / 共 " + (cur.rawToolCount || cur.toolCount)),
						cur.access
							? h("span", { className: "dshs-tag is-muted" }, "只读 " + (cur.access.read ?? 0) + " · 写入 " + (cur.access.write ?? 0))
							: null,
						h("div", { className: "dshs-grow" }),
						mode !== "all" && allList.length > 0
							? h(
									"div",
									{ className: "dshs-row", style: { gap: "4px" } },
									h("button", { type: "button", className: "dshs-micro-btn", disabled: busyKey === cur.name, onClick: () => saveTools(cur, mode, allList.map((t) => t.name)) }, "全勾"),
									h("button", { type: "button", className: "dshs-micro-btn", disabled: busyKey === cur.name, onClick: () => saveTools(cur, mode, []) }, "清空")
								)
							: null,
						h(Seg, {
							small: true,
							busy: busyKey === cur.name,
							value: mode,
							options: [
								["all", "全部", "全部工具都对模型可见"],
								["allow", "只留勾选", "只有打勾的工具对模型可见"],
								["deny", "去掉勾选", "打勾的工具对模型隐藏"]
							],
							onChange: (m) => saveTools(cur, m, Array.from(names))
						})
					),
					h("input", {
						type: "search",
						className: "dshs-search",
						placeholder: "搜索工具名或说明",
						value: toolQuery,
						onChange: (e) => setToolQuery(e.target.value)
					}),
					h(
						"div",
						{ style: { maxHeight: "260px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "2px" } },
						list.length === 0 ? h("div", { className: "dshs-sub", style: { padding: "4px" } }, "没有匹配的工具。") : null,
						...list.map((t) => {
							const denied = mode === "deny" && names.has(t.name);
							const isWrite = writeSet.has(t.name);
							return h(
								"label",
								{ key: t.name, className: denied ? "dshs-tool-row is-denied" : "dshs-tool-row", style: { cursor: mode === "all" ? "default" : "pointer" } },
								h("input", {
									type: "checkbox",
									className: "dshs-check",
									checked: mode === "all" ? true : names.has(t.name),
									disabled: busyKey === cur.name || mode === "all",
									onChange: (e) => {
										const next = new Set(names);
										if (e.target.checked) next.add(t.name);
										else next.delete(t.name);
										saveTools(cur, mode === "all" ? "allow" : mode, Array.from(next));
									}
								}),
								h("span", { className: "dshs-mono dshs-tool-name", style: { fontWeight: 600, flex: "0 0 auto" } }, t.name),
								isWrite ? h("span", { className: "dshs-tag is-warn", title: "写入型工具（试运行态下拦截）" }, "写") : null,
								h("span", { title: t.description || "", style: { opacity: 0.62, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: "1 1 auto" } }, t.description || ""),
								denied ? h("span", { className: "dshs-tag is-bad" }, "已隐藏") : null
							);
						})
					)
				);
			};

			const serverRow = (server) => {
				const isDrifted = drifted(server);
				const isTripped = breakerTripped(server);
				const vStatus = server.verify && server.verify.status;
				const needsVerify = server.trial === true || vStatus === "failed" || isTripped;
				const badges = [];
				if (server.status === "connected") badges.push(h("span", { key: "conn", className: "dshs-tag is-ok" }, "已连接"));
				else if (server.status === "error") badges.push(h("span", { key: "err", className: "dshs-tag is-bad" }, "连接错误"));
				if (isDrifted) badges.push(h("span", { key: "drift", className: "dshs-tag is-bad" }, "接管漂移"));
				if (isTripped) badges.push(h("span", { key: "brk", className: "dshs-tag is-bad" }, "已熔断"));
				if (server.trial === true) {
					badges.push(h("span", { key: "trl", className: "dshs-tag is-warn", title: "试运行模式：写入型工具暂被拦截，点击右侧「重验」通过后转正" }, "试运行"));
				} else if (vStatus === "verified") {
					badges.push(h("span", { key: "ver", className: "dshs-tag is-muted", title: server.verify.checkedAt ? "验证于 " + server.verify.checkedAt : "握手验证通过" }, "已验证"));
				}
				const upTag = updateBadge(updates[server.name]);
				if (upTag) badges.push(React.cloneElement(upTag, { key: "up" }));

				return h(
					"div",
					{ key: server.name, className: openTools === server.name ? "dshs-item is-static has-drawer" : "dshs-item is-static", style: { alignItems: "flex-start" } },
					h("span", {
						className: dotClass(server),
						style: { marginTop: "6px" },
						title: isDrifted
							? "接管漂移：原生条目又启用了，点「重新接管」写回并重启"
							: statusLabel(server.status) + " · " + (server.sourceRowId == null ? "由本插件管理" : server.nativeDisabled === true ? "已接管" : "未接管")
					}),
					h(
						"div",
						{ className: "dshs-main" },
						h("div", { className: "dshs-name" }, h("b", {}, server.name), ...badges),
						h(
							"div",
							{ className: "dshs-meta" },
							server.toolCount +
								" 个可见工具 · " +
								server.transport +
								(server.sourceRowId
									? isDrifted
										? " · 原生条目已复活"
										: server.nativeDisabled === true
											? " · 已接管原生行"
											: " · 未接管"
									: " · 插件托管") +
								(server.toolsCheckedAt ? " · 清单同步于 " + relTime(server.toolsCheckedAt) : "")
						),
						server.error ? h("div", { className: "dshs-meta", style: { color: "var(--ds-bad-text)", opacity: 0.95 } }, server.error) : null,
						server.notes ? h("div", { className: "dshs-meta" }, server.notes) : null,
						Array.isArray(server.credentials) && server.credentials.length > 0 ? credentialSection(server) : null
					),
					h(
						"div",
						{ className: "dshs-actions", style: { flexDirection: "column", alignItems: "flex-end", gap: "6px" } },
						h(Seg, {
							small: true,
							busy: busyKey === server.name,
							value: server.tier,
							options: ["eager", "on-demand", "disabled"].map((tier) => [tier, TIER_LABEL[tier], TIER_HINT[tier]]),
							onChange: (tier) => {
								if (server.tier === tier) {
									setMsg(server.name + " 已经是「" + TIER_LABEL[tier] + "」");
									return;
								}
								setTier(server, tier);
							}
						}),
						h(
							"div",
							{ className: "dshs-actions" },
							h(
								"button",
								{
									className: openTools === server.name ? "dshs-btn dshs-btn-sm is-active" : "dshs-btn dshs-btn-sm",
									disabled: busyKey === server.name,
									onClick: () => {
										if (openTools === server.name) {
											setOpenTools(null);
											return;
										}
										setOpenTools(server.name);
										setToolQuery("");
										if ((server.rawToolCount || 0) === 0) {
											run(async () => {
												const result = await api.mcpPrefetch(server.name);
												setMsg(server.name + " 拉到 " + result.toolCount + " 个工具（试连后已断开）");
												await refresh();
											}, server.name);
										}
									}
								},
								"工具 " + server.toolCount + "/" + (server.rawToolCount || server.toolCount)
							),
							server.sourceRowId && server.nativeDisabled !== true
								? h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busyKey === server.name, onClick: () => takeover(server) }, isDrifted ? "重新接管" : "接管")
								: null,
							needsVerify
								? h("button", { className: "dshs-btn dshs-btn-sm", disabled: busyKey === server.name, title: "握手验证并复位熔断器", onClick: () => verifyOne(server) }, "重验")
								: null,
							h("button", { className: "dshs-btn dshs-btn-sm", disabled: busyKey === server.name, onClick: () => reload(server) }, "重载"),
							h(
								"button",
								{
									className: confirmRemove === server.name ? "dshs-btn dshs-btn-sm is-danger" : "dshs-btn dshs-btn-sm dshs-btn-ghost dshs-btn-danger",
									disabled: busyKey === server.name,
									onClick: () => remove(server)
								},
								confirmRemove === server.name ? "确认删除" : "删除"
							)
						)
					)
				);
			};

			const latestEval = catEval && Array.isArray(catEval.runs) && catEval.runs.length > 0 ? catEval.runs[0] : null;
			const pendingVerifyServers = servers.filter((s) => s.tier !== "disabled" && (s.trial === true || (s.verify && s.verify.status === "failed") || breakerTripped(s)));
			const pendingTakeoverServers = servers.filter((s) => s.sourceRowId && s.nativeDisabled !== true);

			const verifyAllPending = () =>
				run(async () => {
					if (pendingVerifyServers.length === 0) return;
					let okCount = 0;
					for (const s of pendingVerifyServers) {
						const r = await api.mcpVerify(s.name, { reset: true, promote: true }).catch(() => null);
						if (r && r.verify && r.verify.status === "verified") okCount += 1;
					}
					setMsg("批量验证转正完成：通过 " + okCount + " / " + pendingVerifyServers.length + " 个");
					await refresh();
				});

			const takeoverAllPending = () =>
				run(async () => {
					if (pendingTakeoverServers.length === 0) return;
					let doneCount = 0;
					for (const s of pendingTakeoverServers) {
						const r = await api.mcpTakeover(s.name).catch(() => null);
						if (r && r.ok !== false) doneCount += 1;
					}
					setMsg("已一键接管 " + doneCount + " 个原生 MCP 条目（重启 DSH 后全部按需加载）");
					await refresh();
				});

			return h(
				"div",
				{ className: "dshs-root" },
				h(
					PanelHeader,
					{ kind: "mcp", title: "MCP 服务器", sub: "唯一注册表与按需加载中心：先向模型注入目录摘要，命中场景时再建立连接。" },
					h(
						"div",
						{ className: "dshs-row" },
						pendingTakeoverServers.length > 1
							? h("button", { className: "dshs-btn dshs-btn-pri", disabled: busy, onClick: takeoverAllPending }, "一键接管（" + pendingTakeoverServers.length + "）")
							: null,
						pendingVerifyServers.length > 1
							? h("button", { className: "dshs-btn", disabled: busy, onClick: verifyAllPending }, "一键重验转正（" + pendingVerifyServers.length + "）")
							: null,
						h("button", { className: "dshs-btn", disabled: busy || checking, onClick: checking ? undefined : checkUpdates, title: "会联网查 npm / git 上游，只检查不更新" }, checking ? "检查中…" : "检查更新"),
						h("button", { className: "dshs-btn", disabled: busy, onClick: refresh }, "刷新")
					)
				),
				err || msg
					? h(ToastBar, {
							msg,
							err,
							onDismiss: () => {
								setMsg("");
								setErr("");
							}
						})
					: null,
				guardBadge,
				corruptBanner,
				h(
					"div",
					{ className: "dshs-stats" },
					h(StatCard, { value: servers.length, label: "已登记服务", tone: "accent" }),
					h(StatCard, { value: connected, label: "当前活跃连接", tone: connected > 0 ? "ok" : undefined }),
					h(StatCard, { value: verifiedCount + "/" + servers.length, label: "已验证转正" }),
					checkedCount > 0
						? h(StatCard, { value: behindCount, label: "可更新上游", tone: behindCount > 0 ? "warn" : undefined })
						: h(StatCard, { value: toolTotal, label: "对外工具总数" })
				),
				h(
					"div",
					{ className: "dshs-card is-toolbar" },
					h("input", {
						type: "search",
						className: "dshs-search",
						placeholder: "搜索服务器名、连接命令或备注",
						value: serverQuery,
						onChange: (event) => setServerQuery(event.target.value)
					}),
					h(
						"div",
						{ className: "dshs-track" },
						h("span", { className: "dshs-label" }, "档位"),
						...[
							["all", "全部", servers.length],
							["eager", "启用", tierCount("eager")],
							["on-demand", "按需", tierCount("on-demand")],
							["disabled", "停用", tierCount("disabled")]
						].map(([key, label, n]) => chip(key, label, n, tierFilter === key, () => setTierFilter(key))),
						h("span", { className: "dshs-sep" }),
						h("span", { className: "dshs-label" }, "状态"),
						...[
							["connected", "已连接", connected],
							["idle", "空闲待命", idleCount],
							["error", "错误", errorCount]
						]
							.filter(([key, , n]) => key !== "error" || n > 0)
							.map(([key, label, n]) => chip(key, label, n, connFilter === key, () => setConnFilter(connFilter === key ? "all" : key)))
					)
				),
				h(
					"details",
					{ className: "dshs-fold" },
					h(
						"summary",
						{},
						h("svg", { className: "dshs-chev", width: 10, height: 10, viewBox: "0 0 10 10", "aria-hidden": "true" }, h("path", { d: "M3 1.5 L7 5 L3 8.5", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" })),
						"全局连接策略与目录准确率巡检",
						latestEval
							? h("span", { className: latestEval.comparison?.status === "regressed" ? "dshs-tag is-bad" : "dshs-tag is-ok" }, "目录命中 " + latestEval.hits + "/" + latestEval.total + " (" + ((latestEval.hitRate || 0) * 100).toFixed(0) + "%)")
							: h("span", { className: "dshs-sub", style: { fontWeight: 400 } }, "空闲断开 " + idle + " 分钟 · 摘要截断 " + trunc + " 字")
					),
					h(
						"div",
						{ style: { display: "flex", flexDirection: "column", gap: "10px", marginTop: "10px" } },
						h(
							"div",
							{ className: "dshs-row", style: { fontSize: "12px" } },
							h("span", { className: "dshs-label" }, "连接回收"),
							h("span", { style: { opacity: 0.72 } }, "空闲"),
							h("input", { className: "dshs-input dshs-num", style: { width: "52px" }, value: idle, disabled: busy, onChange: (event) => setIdle(event.target.value) }),
							h("span", { style: { opacity: 0.72, marginRight: "8px" } }, "分钟后自动断开"),
							h("span", { style: { opacity: 0.72 } }, "单条工具说明最长"),
							h("input", { className: "dshs-input dshs-num", style: { width: "60px" }, value: trunc, disabled: busy, onChange: (event) => setTrunc(event.target.value) }),
							h("span", { style: { opacity: 0.72 } }, "字"),
							h("div", { className: "dshs-grow" }),
							h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: saveSettings }, "保存")
						),
						h(
							"div",
							{ className: "dshs-row", style: { fontSize: "12px", paddingTop: "8px", borderTop: "1px solid var(--ds-line)" } },
							h("span", { className: "dshs-label" }, "目录评测"),
							h(
								"span",
								{ className: "dshs-sub" },
								latestEval
									? "最近一次 " + relTime(latestEval.at) + "：场景命中 " + latestEval.hits + "/" + latestEval.total + (latestEval.failed && latestEval.failed.length > 0 ? "（未命中：" + latestEval.failed.join("、") + "）" : "")
									: "用真实注册表跑标准场景集，验证模型根据目录描述选对 MCP 的准确率（不耗模型额度）。"
							),
							h("div", { className: "dshs-grow" }),
							h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: runCatalogEvalNow }, "立即评测目录")
						)
					)
				),
				servers.length === 0
					? h(EmptyState, { icon: "box", title: data === null ? "正在读取 MCP 注册表…" : "还没有登记任何 MCP 服务器", sub: data === null ? "" : "在对话中通过 mcp_register 登记后即可在此统一按需管理。" })
					: visibleServers.length === 0
						? h(EmptyState, { icon: "search", title: "没有匹配的服务器", sub: "请尝试调整关键词或上方的档位 / 状态筛选。" })
						: h(
								"div",
								{ className: "dshs-list" },
								...visibleServers.map((server) =>
									h(
										"div",
										{ key: server.name, style: { display: "flex", flexDirection: "column" } },
										serverRow(server),
										openTools === server.name ? toolsPanel(server) : null
									)
								)
							)
			);
		}
		//#endregion
		//#region src/client/ExtractorPanel.js
		/**
		 * 模型下拉的取值 = provider + MODEL_SEP + model。分隔符必须到处是同一个：
		 * 写成转义而不是字面控制字符，源码里看得见且通过控制字符静态检查。
		 */
		const MODEL_SEP = "\u0000";

		/** Skill extraction & distillation panel. */
		function ExtractorPanel() {
			const [view, setView] = React.useState(null);
			const [enabled, setEnabled] = React.useState(true);
			const [intervalMinutes, setIntervalMinutes] = React.useState("1440");
			const [windowDays, setWindowDays] = React.useState("7");
			const [maxCandidatesPerRun, setMaxCandidatesPerRun] = React.useState("3");
			const [skillLanguage, setSkillLanguage] = React.useState("zh");
			const [llmBaseUrl, setLlmBaseUrl] = React.useState("");
			const [llmApiKey, setLlmApiKey] = React.useState("");
			const [modelChoice, setModelChoice] = React.useState("");
			const [mirrorDir, setMirrorDir] = React.useState("");
			const [agentSkillDir, setAgentSkillDir] = React.useState("");
			const [candidates, setCandidates] = React.useState([]);
			const [recent, setRecent] = React.useState([]);
			const [editingId, setEditingId] = React.useState(null);
			const [draft, setDraft] = React.useState("");
			const [busy, setBusy] = React.useState(false);
			const [msg, setMsg] = React.useState("");
			const [err, setErr] = React.useState("");
			const [loadErr, setLoadErr] = React.useState("");
			const [distillErr, setDistillErr] = React.useState("");
			const [distillView, setDistillView] = React.useState(null);
			const [draftSource, setDraftSource] = React.useState(null);
			const [batchReport, setBatchReport] = React.useState("");
			const [decisionReason, setDecisionReason] = React.useState("");
			const [reasonDraftId, setReasonDraftId] = React.useState(null);

			const assemble = (c) => {
				const front = "---\nname: " + c.name + "\ndescription: " + (c.description || "") + (c.group ? "\nmetadata:\n  group: " + c.group : "") + "\n---\n";
				const body = (c.body || "").startsWith("#") ? c.body : "# " + c.name + "\n\n" + (c.body || "");
				return front + "\n" + body + "\n";
			};

			// 配置表单只在首次加载与保存之后回填：接受 / 忽略候选等操作也会走 load，不能冲掉没保存的输入
			const formFilled = React.useRef(false);
			const load = React.useCallback(async () => {
				try {
					const v = await api.extractStatus();
					setView(v);
					if (!formFilled.current) {
						formFilled.current = true;
						setEnabled(v.enabled !== false);
						setIntervalMinutes(String(v.intervalMinutes ?? "1440"));
						setWindowDays(String(v.windowDays ?? "7"));
						setMaxCandidatesPerRun(String(v.maxCandidatesPerRun ?? "3"));
						setSkillLanguage(v.skillLanguage || "zh");
						setLlmBaseUrl(v.llmBaseUrl || "");
						setModelChoice(v.provider && v.model ? v.provider + MODEL_SEP + v.model : "");
						setMirrorDir(v.mirrorDir || "");
						setAgentSkillDir(v.agentSkillDir || "");
					}
					const c = await api.extractCandidates();
					setCandidates((c && c.candidates) || []);
					const rec = await api.extractRecent().catch(() => null);
					setRecent((rec && rec.skills) || []);
					try {
						setDistillView(await api.distillStatus());
						setDistillErr("");
					} catch (error) {
						setDistillErr("没法读取蒸馏草稿：" + String(error instanceof Error ? error.message : error));
					}
					setLoadErr("");
				} catch (error) {
					setLoadErr("没法读取提取状态：" + String(error instanceof Error ? error.message : error));
				}
			}, []);

			React.useEffect(() => {
				load();
			}, [load]);

			const run = async (action) => {
				setBusy(true);
				setMsg("");
				setErr("");
				try {
					return await action();
				} catch (error) {
					setErr("操作失败：" + String(error instanceof Error ? error.message : error));
					return null;
				} finally {
					setBusy(false);
				}
			};

			const saveConfig = () =>
				run(async () => {
					const patch = {
						enabled,
						intervalMinutes: Number(intervalMinutes) || 0,
						windowDays: Number(windowDays) || 7,
						maxCandidatesPerRun: Number(maxCandidatesPerRun) || 3,
						skillLanguage,
						llmBaseUrl: llmBaseUrl.trim(),
						provider: (modelChoice ? modelChoice.split(MODEL_SEP)[0] : "").trim(),
						model: (modelChoice ? modelChoice.split(MODEL_SEP)[1] || "" : "").trim(),
						mirrorDir: mirrorDir.trim()
					};
					if (llmApiKey.trim() !== "") patch.llmApiKey = llmApiKey.trim();
					await api.extractConfig(patch);
					setLlmApiKey("");
					formFilled.current = false;
					setMsg("配置已保存。");
					await load();
				});

			const runExtract = () =>
				run(async () => {
					const r = await api.extractRun();
					if (r.ok) setMsg(r.message ?? "提取完成。");
					else setErr(r.message && String(r.message).startsWith("正在提取") ? r.message : "提取失败：" + (r.message ?? "请稍后再试。"));
					await load();
				});

			const openEdit = (c) => {
				setEditingId(c.id);
				setDraft(assemble(c));
				setMsg("编辑候选 " + c.name);
			};

			const saveDraft = () =>
				run(async () => {
					// 整份草稿交给服务端解析（与技能文件同一个解析器），引号、分组都不会丢
					const r = await api.extractCandidate(editingId, { raw: draft });
					setMsg(r.ok ? "草稿已保存。" : "草稿没有保存成功。");
					setEditingId(null);
					await load();
				});

			const acceptCand = (c) =>
				run(async () => {
					const r = await api.extractAccept([c.id]);
					setMsg("已接受: " + ((r && r.written && r.written.length) ? r.written.join(", ") : "（无写入）"));
					await load();
				});

			const rejectCand = (c) =>
				run(async () => {
					await api.extractReject([c.id]);
					setMsg("已忽略这条候选。");
					await load();
				});

			const acceptAllCands = () =>
				run(async () => {
					if (candidates.length === 0) return;
					const r = await api.extractAccept(candidates.map((c) => c.id));
					setMsg("已一键接受全部候选：" + ((r && r.written && r.written.length) ? r.written.length + " 条写入" : "完成"));
					await load();
				});

			const rejectAllCands = () =>
				run(async () => {
					if (candidates.length === 0) return;
					await api.extractReject(candidates.map((c) => c.id));
					setMsg("已一键忽略全部 " + candidates.length + " 条旧版候选。");
					await load();
				});

			const toggleDistillAuto = (nextEnabled) =>
				run(async () => {
					await api.distillConfig({ enabled: Boolean(nextEnabled) });
					setMsg(nextEnabled ? "已开启闲时自动处理蒸馏草稿队列" : "已关闭闲时自动处理蒸馏草稿队列");
					await load();
				});

			const discardFailedDrafts = () =>
				run(async () => {
					const failedList = distillDrafts.filter((d) => ["failed", "merge-rejected"].includes(d.status));
					if (failedList.length === 0) return;
					await api.distillBatchDecide(failedList.map((d) => ({ id: d.id, decision: "discard", reason: "面板一键清理未过门草稿" })));
					setMsg("已一键清理 " + failedList.length + " 条未过门草稿。");
					await load();
				});

			const runDistill = () =>
				run(async () => {
					const report = await api.distillRun();
					setBatchReport(report.markdown || "本批未返回详细报告。");
					await load();
					if (["error", "extract-failed", "budget-stop"].includes(report.status)) setErr("本批未全部完成，请查看批次报告。");
					else setMsg("批次完成：入库 " + (report.counts?.published ?? 0) + "，转合并提案 " + (report.counts?.mergeProposed ?? 0) + "。");
				});

			const decideDraft = (d, decision) =>
				run(async () => {
					const note = reasonDraftId === d.id ? decisionReason : "";
					await api.distillDecide(d.id, decision, note);
					setDecisionReason("");
					setReasonDraftId(null);
					setMsg(d.name + (decision === "requeue" ? " 已重新排队，仍须过评估门。" : " 已淘汰，记录保留。"));
					await load();
				});

			const showDraftSource = (id) => run(async () => setDraftSource(await api.distillSource(id)));
			const draftLabels = { queued: "排队待审", published: "已入库", failed: "未过评估门", "merge-proposed": "已转合并提案", merged: "已并入", "merge-rejected": "合并已拒", discarded: "已淘汰" };
			const draftTones = { queued: "is-accent", published: "is-ok", failed: "is-bad", "merge-proposed": "is-warn", merged: "is-ok", "merge-rejected": "is-bad", discarded: "is-muted" };
			const distillDrafts = [...(distillView?.queue ?? []), ...(distillView?.drafts ?? [])];

			const statusSummary = view
				? [
						view.intervalMinutes === 0 ? "仅轮末判断" : "每 " + view.intervalMinutes + " 分钟巡检",
						"窗口 " + (view.windowDays ?? 7) + " 天",
						view.dshModel ? "模型走 DSH" + (view.resolvedModel ? " (" + view.resolvedModel + ")" : "") : view.configured ? "独立模型已配置" : "跟随会话模型",
						view.lastRunAt ? "上次运行 " + new Date(view.lastRunAt).toLocaleString() : "尚未运行"
					].join(" · ")
				: "";

			const group = (title, children) =>
				h(
					"div",
					{ className: "dshs-card is-inset", style: { gap: "9px" } },
					h("span", { className: "dshs-label" }, title),
					...children.filter(Boolean)
				);
			const field = (label, control, hint) =>
				h(
					"div",
					{ className: "dshs-row", style: { gap: "8px" } },
					h("span", { style: { fontSize: "12px", opacity: 0.72, minWidth: "62px" } }, label),
					control,
					hint ? h("span", { style: { fontSize: "11px", opacity: 0.54 } }, hint) : null
				);
			const rowCard = {
				display: "flex",
				alignItems: "center",
				gap: "12px",
				padding: "10px 13px",
				borderRadius: "10px",
				border: "1px solid var(--ds-line)",
				background: "var(--ds-fill)",
				minWidth: 0
			};
			const sectionTitle = (text, n) =>
				h(
					"div",
					{ className: "dshs-row", style: { marginTop: "4px" } },
					h("b", { style: { fontSize: "12.5px" } }, text),
					h("span", { className: "dshs-tag" }, String(n))
				);

			return h(
				"div",
				{ style: { display: "flex", flexDirection: "column", gap: "11px" } },
				view === null
					? h("div", { className: "dshs-status-strip" }, h("span", { className: "dshs-sub" }, "正在读取提取器状态…"))
					: h(
							"div",
							{ className: view.enabled ? "dshs-status-strip is-ok" : "dshs-status-strip" },
							h("span", { className: "dshs-strip-title" }, view.enabled ? "自动提取 · 已启用" : "自动提取 · 已暂停"),
							h("span", { className: "dshs-strip-meta" }, statusSummary),
							(view.queued ?? 0) > 0 ? h("span", { className: "dshs-tag is-warn" }, "旧版待确认 " + view.queued) : null
						),
				h(
					"div",
					{ style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "9px" } },
					group("提取开关与模型", [
						h(
							"div",
							{ className: "dshs-row", style: { justifyContent: "space-between" } },
							h(
								"label",
								{ className: "dshs-toggle", style: { fontSize: "12.5px", fontWeight: 500 } },
								h("input", {
									type: "checkbox",
									className: "dshs-switch",
									checked: enabled,
									onChange: (e) => setEnabled(e.target.checked)
								}),
								"每轮对话后自动判定与提取"
							),
							h(
								"select",
								{ className: "dshs-input", style: { width: "108px" }, title: "生成技能的正文语言", value: skillLanguage, onChange: (e) => setSkillLanguage(e.target.value) },
								...[
									h("option", { value: "auto", key: "auto" }, "语言：跟随"),
									h("option", { value: "zh", key: "zh" }, "语言：中文"),
									h("option", { value: "en", key: "en" }, "语言：英文")
								]
							)
						),
						field(
							"提取模型",
							h(
								"select",
								{ className: "dshs-input", style: { flex: "1 1 180px" }, value: modelChoice, onChange: (e) => setModelChoice(e.target.value) },
								...[
									h("option", { value: "", key: "auto" }, "自动（跟随当前会话）"),
									...((view && view.availableModels) || []).map((m) =>
										h("option", { value: m.provider + MODEL_SEP + m.model, key: m.label }, m.label)
									),
									modelChoice && !((view && view.availableModels) || []).some((m) => m.provider + MODEL_SEP + m.model === modelChoice)
										? h("option", { value: modelChoice, key: "custom" }, "自定义 " + modelChoice.split(MODEL_SEP).join(" / "))
										: null
								].filter(Boolean)
							)
						),
						h("div", { style: { fontSize: "11px", opacity: 0.54 } }, "提取与评估在后台独立调用，不会切换你正在使用的前台会话模型。")
					]),
					group("调度节奏与存储目录", [
						h(
							"div",
							{ className: "dshs-row", style: { gap: "10px" } },
							h("span", { style: { fontSize: "12px", opacity: 0.72 } }, "间隔"),
							h("input", { className: "dshs-input dshs-num", style: { width: "62px" }, placeholder: "1440", value: intervalMinutes, onChange: (e) => setIntervalMinutes(e.target.value) }),
							h("span", { style: { fontSize: "11px", opacity: 0.54 } }, "分"),
							h("span", { style: { fontSize: "12px", opacity: 0.72 } }, "窗口"),
							h("input", { className: "dshs-input dshs-num", style: { width: "46px" }, value: windowDays, onChange: (e) => setWindowDays(e.target.value) }),
							h("span", { style: { fontSize: "11px", opacity: 0.54 } }, "天"),
							h("span", { style: { fontSize: "12px", opacity: 0.72 } }, "上限"),
							h("input", { className: "dshs-input dshs-num", style: { width: "46px" }, value: maxCandidatesPerRun, onChange: (e) => setMaxCandidatesPerRun(e.target.value) }),
							h("span", { style: { fontSize: "11px", opacity: 0.54 } }, "条/轮")
						),
						field("主存储根", h("span", { className: "dshs-mono", style: { fontSize: "11.5px", opacity: 0.82, wordBreak: "break-all" } }, agentSkillDir || "~/.agents/skills")),
						field(
							"额外镜像",
							h("input", {
								className: "dshs-input",
								style: { flex: "1 1 160px" },
								placeholder: "可选镜像目录，留空则只写主存储根",
								value: mirrorDir,
								onChange: (e) => setMirrorDir(e.target.value)
							})
						)
					])
				),
				h(
					"div",
					{ className: "dshs-row" },
					h("button", { className: "dshs-btn dshs-btn-pri", onClick: () => void saveConfig(), disabled: busy }, "保存配置"),
					h("button", { className: "dshs-btn", onClick: () => void runExtract(), disabled: busy }, "立即提取草稿"),
					h("button", { className: "dshs-btn dshs-btn-ghost", onClick: () => void load(), disabled: busy }, "刷新")
				),
				err !== "" && h(Note, { tone: "err" }, err),
				loadErr !== "" && h(Note, { tone: "err" }, loadErr),
				distillErr !== "" && h(Note, { tone: "err" }, distillErr),
				msg !== "" && h(Note, { tone: "info" }, msg),
				h(
					"div",
					{ className: "dshs-list" },
					sectionTitle("蒸馏草稿队列", distillDrafts.length),
					h(
						"div",
						{ className: "dshs-row" },
						h(
							"label",
							{ className: "dshs-toggle", style: { fontSize: "12px", fontWeight: 600 } },
							h("input", {
								type: "checkbox",
								className: "dshs-switch",
								disabled: busy,
								checked: Boolean(distillView?.config?.enabled),
								onChange: (e) => void toggleDistillAuto(e.target.checked)
							}),
							"闲时自动过门入库"
						),
						h(
							"button",
							{
								className: "dshs-btn dshs-btn-sm dshs-btn-pri",
								onClick: () => void runDistill(),
								disabled: busy || !distillView || distillView.schedule?.running || !(distillView.queue?.length > 0)
							},
							"处理一批草稿（会调用模型）"
						),
						distillDrafts.some((d) => ["failed", "merge-rejected"].includes(d.status))
							? h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", disabled: busy, onClick: () => void discardFailedDrafts() }, "一键清理未过门项")
							: null,
						h("span", { className: "dshs-sub" }, "草稿自动过评估门入库，相似技能自动转入「进化与治理」合并提案")
					),
					distillDrafts.length === 0
						? h("div", { className: "dshs-empty", style: { padding: "14px" } }, "暂无排队或最近处理的蒸馏草稿。")
						: null,
					...distillDrafts.map((d) =>
						h(
							"div",
							{ key: d.id, className: "dshs-draft-card" },
							h(
								"div",
								{ className: "dshs-card-h" },
								h("b", { style: { fontSize: "13px" } }, d.name),
								h("span", { className: "dshs-tag " + (draftTones[d.status] ?? ""), title: "草稿标识：" + d.id }, draftLabels[d.status] ?? d.status),
								d.eval
									? h("span", { className: "dshs-tag " + (d.eval.verdict === "pass" ? "is-ok" : "is-bad") }, "评估 " + d.eval.mean + " · " + String(d.eval.verdict ?? "").toUpperCase())
									: null,
								h("span", { className: "dshs-grow" })
							),
							d.description ? h("div", { className: "dshs-desc", style: { whiteSpace: "normal", marginTop: 0 } }, d.description) : null,
							d.failure ? h(Note, { tone: "err" }, (d.failure.reasons ?? []).join("；")) : null,
							d.merge
								? h(
										"div",
										{ className: "dshs-row", style: { gap: "6px", fontSize: "11.5px", opacity: 0.88 } },
										h("span", { className: "dshs-tag is-warn" }, "合并提案"),
										h("span", {}, "建议并入 ", h("b", { className: "dshs-mono" }, d.merge.into), "（可在顶部「进化与治理」页签直接审批）")
									)
								: null,
							reasonDraftId === d.id
								? h(
										"div",
										{ className: "dshs-row" },
										h("input", {
											className: "dshs-input",
											style: { flex: "1 1 200px", height: "26px" },
											placeholder: "填写淘汰或重排备注（可选）",
											value: decisionReason,
											onChange: (e) => setDecisionReason(e.target.value)
										}),
										h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", onClick: () => { setReasonDraftId(null); setDecisionReason(""); } }, "收起备注")
									)
								: null,
							h(
								"div",
								{ className: "dshs-row", style: { paddingTop: "2px" } },
								h("button", { className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => void showDraftSource(d.id) }, "查看来源", h("span", { className: "dshs-sr" }, "· " + d.name)),
								["failed", "merge-rejected", "discarded"].includes(d.status)
									? h("button", { className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => void decideDraft(d, "requeue") }, "重新排队", h("span", { className: "dshs-sr" }, "· " + d.name))
									: null,
								["queued", "failed", "merge-rejected"].includes(d.status)
									? h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-ghost dshs-btn-danger", disabled: busy, onClick: () => void decideDraft(d, "discard") }, "淘汰", h("span", { className: "dshs-sr" }, "· " + d.name))
									: null,
								reasonDraftId !== d.id && ["queued", "failed", "merge-rejected", "discarded"].includes(d.status)
									? h("button", { type: "button", className: "dshs-micro-btn", onClick: () => { setReasonDraftId(d.id); setDecisionReason(""); } }, "+ 附备注")
									: null
							)
						)
					),
					draftSource
						? h(
								"div",
								{ className: "dshs-preview-box" },
								h(
									"div",
									{ className: "dshs-card-h" },
									h("b", { style: { fontSize: "12.5px" } }, "对话来源摘录 · " + draftSource.name),
									h("span", { className: "dshs-grow" }),
									h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-ghost", onClick: () => setDraftSource(null) }, "关闭 ✕")
								),
								...(draftSource.sessions ?? []).map((session) =>
									h(
										"div",
										{ key: session.id, className: "dshs-list", style: { gap: "5px" } },
										h("div", { className: "dshs-meta dshs-mono" }, "会话 " + session.id + (session.readable ? "" : " · 原日志不可读，展示关键摘录")),
										...((session.readable ? session.context : session.turns) ?? []).map((t, idx) =>
											h(
												"div",
												{ key: idx, className: "dshs-quote-box" },
												h("span", { className: t.role === "user" ? "dshs-tag is-accent" : "dshs-tag is-muted", style: { marginRight: "6px" } }, "#" + t.turn + " " + t.role),
												h("span", {}, t.text ?? t.excerpt ?? "")
											)
										)
									)
								)
							)
						: null,
					batchReport
						? h(
								"details",
								{ className: "dshs-fold", open: true },
								h(
									"summary",
									{},
									h("svg", { className: "dshs-chev", width: 10, height: 10, viewBox: "0 0 10 10", "aria-hidden": "true" }, h("path", { d: "M3 1.5 L7 5 L3 8.5", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" })),
									"最近一次手动批次报告"
								),
								h("pre", { className: "dshs-source-pre", style: { marginTop: "10px" } }, batchReport)
							)
						: null
				),
				recent.length > 0
					? h(
							"div",
							{ className: "dshs-list" },
							sectionTitle("最近提取入库", recent.length),
							...recent.map((r) =>
								h("div", { key: r.path, style: rowCard }, ...[
									h(
										"div",
										{ className: "dshs-main" },
										h("div", { className: "dshs-name" }, h("b", {}, r.name), r.mtime ? h("span", { className: "dshs-tag is-muted" }, new Date(r.mtime).toLocaleString()) : null),
										h("div", { className: "dshs-desc" }, r.description || "")
									)
								])
							)
						)
					: null,
				candidates.length > 0
					? h(
							"div",
							{ className: "dshs-list" },
							h(
								"div",
								{ className: "dshs-row", style: { marginTop: "4px" } },
								h("b", { style: { fontSize: "12.5px" } }, "旧版待确认候选"),
								h("span", { className: "dshs-tag" }, String(candidates.length)),
								h("span", { className: "dshs-grow" }),
								candidates.length > 1
									? h(
											"div",
											{ className: "dshs-row", style: { gap: "6px" } },
											h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => void acceptAllCands() }, "一键全部接受"),
											h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => void rejectAllCands() }, "一键全部忽略")
										)
									: null
							),
							...candidates.map((c) =>
								editingId === c.id
									? h("div", { key: c.id, className: "dshs-card", style: { gap: "8px" } }, ...[
											h("div", { className: "dshs-name" }, h("b", {}, c.name), c.group ? h("span", { className: "dshs-tag is-accent" }, c.group) : null),
											h("textarea", { className: "dshs-code", value: draft, spellCheck: false, onChange: (e) => setDraft(e.target.value) }),
											h("div", { className: "dshs-row" }, ...[
												h("button", { className: "dshs-btn dshs-btn-pri", onClick: () => void saveDraft(), disabled: busy }, "保存草稿"),
												h("button", { className: "dshs-btn", onClick: () => setEditingId(null), disabled: busy }, "取消")
											])
										])
									: h(
											"div",
											{ key: c.id, className: "dshs-item is-static", style: { alignItems: "flex-start" } },
											h(
												"div",
												{ className: "dshs-main" },
												h("div", { className: "dshs-name" }, h("b", {}, c.name), c.group ? h("span", { className: "dshs-tag is-accent" }, c.group) : null),
												h("div", { className: "dshs-desc", style: { whiteSpace: "normal" } }, c.description || ""),
												c.rationale ? h("div", { className: "dshs-meta" }, "可复用：" + c.rationale) : null
											),
											h(
												"div",
												{ className: "dshs-actions" },
												h("button", { className: "dshs-btn dshs-btn-sm", onClick: () => openEdit(c), disabled: busy }, "编辑"),
												h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-pri", onClick: () => void acceptCand(c), disabled: busy }, "接受"),
												h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-ghost dshs-btn-danger", onClick: () => void rejectCand(c), disabled: busy }, "拒绝")
											)
										)
							)
						)
					: null
			);
		}
		//#endregion
		//#region src/client/SnapshotPanel.js
		const SYNC_FIELDS = {
			git: [
				{ key: "remote", label: "仓库地址", placeholder: "https://github.com/you/dsh-config.git" },
				{ key: "workDir", label: "工作副本", placeholder: "留空 = ~/.dsh/dsh-studio/sync-work" }
			],
			webdav: [
				{ key: "url", label: "地址", placeholder: "https://dav.example.com/dsh" },
				{ key: "username", label: "用户名", placeholder: "" },
				{ key: "password", label: "密码", placeholder: "", secret: true }
			],
			gist: [
				{ key: "token", label: "GitHub token", placeholder: "ghp_…", secret: true },
				{ key: "gistId", label: "Gist id", placeholder: "可不填，第一次推送时会自动创建。" }
			],
			s3: [
				{ key: "endpoint", label: "Endpoint", placeholder: "https://s3.us-east-1.amazonaws.com" },
				{ key: "bucket", label: "Bucket", placeholder: "" },
				{ key: "region", label: "Region", placeholder: "us-east-1" },
				{ key: "accessKey", label: "AccessKey", placeholder: "" },
				{ key: "secretKey", label: "SecretKey", placeholder: "", secret: true }
			]
		};

		function SyncFields({ channel, config, busy, onChange }) {
			const fields = SYNC_FIELDS[channel] ?? [];
			return h(
				"div",
				{ className: "dshs-field" },
				...fields.flatMap((f) => [
					h("span", { key: f.key + ":l" }, f.label),
					h("input", {
						key: f.key,
						className: "dshs-input",
						type: f.secret === true ? "password" : "text",
						placeholder: f.placeholder,
						value: String(config[f.key] ?? ""),
						disabled: busy,
						onChange: (event) => onChange(f.key, event.target.value)
					})
				])
			);
		}

		/** 从快照 ID 或 label 提取友好标签名。 */
		function parseSnapshotBadge(item) {
			const raw = String(item.label || "").trim();
			const idStr = String(item.id || "");
			const inferred = raw || (idStr.includes("-pulled") ? "pulled" : idStr.includes("-pre-") ? "pre-restore" : idStr.includes("-auto") ? "auto" : "manual");
			if (inferred === "manual") return ["手动快照", "is-accent"];
			if (inferred === "pulled") return ["远端拉取", "is-ok"];
			if (inferred === "pre-restore") return ["恢复前保护", "is-warn"];
			if (inferred === "auto" || inferred === "scheduled") return ["定时备份", "is-muted"];
			return [inferred, "is-accent"];
		}

		function SnapshotRow({ item, busy, onPreview, onRestore, onDelete }) {
			const sizeKb = Math.max(1, Math.round((item.archiveBytes || 0) / 1024));
			const [badgeText, badgeTone] = parseSnapshotBadge(item);
			return h(
				"div",
				{ className: "dshs-item is-static" },
				h(
					"span",
					{ className: "dshs-mark", style: { width: "30px", height: "30px", background: "var(--ds-fill-2)", borderColor: "var(--ds-line)", color: "inherit", opacity: 0.78 }, "aria-hidden": "true" },
					h(
						"svg",
						{ width: 15, height: 15, viewBox: "0 0 16 16" },
						h("path", { d: "M2.5 4.5h11v8.5h-11zM2.5 4.5 4 2.5h8l1.5 2M6.2 7.5h3.6", fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" })
					)
				),
				h(
					"div",
					{ className: "dshs-main" },
					h(
						"div",
						{ className: "dshs-name" },
						h("span", { className: "dshs-tag " + badgeTone }, badgeText),
						h("b", { style: { fontSize: "12.5px" }, title: new Date(item.at).toLocaleString() }, relTime(item.at)),
						h("span", { className: "dshs-mono", style: { fontSize: "11px", opacity: 0.52 } }, item.id)
					),
					h("div", { className: "dshs-meta" }, new Date(item.at).toLocaleString() + " · " + item.fileCount + " 个文件 · " + sizeKb + " KB")
				),
				h(
					"div",
					{ className: "dshs-actions" },
					h("button", { className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => onPreview(item.id) }, "预览"),
					h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => onRestore(item.id) }, "恢复"),
					h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-ghost dshs-btn-danger", disabled: busy, onClick: () => onDelete(item.id) }, "删除")
				)
			);
		}

		/** 恢复预览：只列会变的文件。 */
		function SnapshotPreview({ preview, onClose }) {
			const changed = (preview.plan ?? []).filter((p) => p.action !== "same");
			const rows = changed.slice(0, 60);
			const created = typeof preview.create === "number" ? preview.create : changed.filter((p) => p.action === "create").length;
			const overwritten = typeof preview.overwrite === "number" ? preview.overwrite : changed.filter((p) => p.action !== "create").length;
			const same = typeof preview.same === "number" ? preview.same : Math.max(0, (preview.total ?? 0) - created - overwritten);
			return h(
				"div",
				{ className: "dshs-preview-box" },
				h(
					"div",
					{ className: "dshs-card-h" },
					h("b", { style: { fontSize: "12.5px" } }, "恢复差异预览"),
					h("span", { className: "dshs-tag is-ok" }, "新建 " + created),
					h("span", { className: "dshs-tag is-warn" }, "覆盖 " + overwritten),
					h("span", { className: "dshs-tag is-muted" }, "未变 " + same),
					h("span", { className: "dshs-grow" }),
					typeof onClose === "function"
						? h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", onClick: onClose }, "关闭 ✕")
						: null
				),
				preview.integrity === "legacy-unverified" ? h(Note, { tone: "info" }, "旧包没有文件校验清单，本次未验证内容完整性。") : null,
				rows.length === 0 ? h("div", { className: "dshs-sub" }, "所有文件均与当前磁盘一致，无需变更。") : null,
				...rows.map((p) =>
					h(
						"div",
						{ key: p.rel, style: { display: "flex", gap: "8px", alignItems: "center" } },
						h("span", { className: p.action === "create" ? "dshs-tag is-ok" : "dshs-tag is-warn" }, p.action === "create" ? "新建" : "覆盖"),
						h("span", { className: "dshs-mono", style: { fontSize: "11.5px", opacity: 0.88, wordBreak: "break-all" } }, p.rel)
					)
				)
			);
		}

		/** Studio 级跨机全量包面板（对接 /api/dsh-studio/studio-backup/*）。 */
		function StudioBundleSection({ busy, run, setMsg, refreshRef }) {
			const [status, setStatus] = React.useState(null);
			const [pkgLabel, setPkgLabel] = React.useState("");
			const [copyTo, setCopyTo] = React.useState("");
			const [extFile, setExtFile] = React.useState("");
			const [report, setReport] = React.useState(null);
			const [resolutions, setResolutions] = React.useState({});

			const loadBundleStatus = React.useCallback(async () => {
				try {
					setStatus(await api.studioBackupStatus());
				} catch {
					setStatus(null);
				}
			}, []);

			React.useEffect(() => {
				if (refreshRef) refreshRef.current = loadBundleStatus;
				loadBundleStatus();
				return () => {
					if (refreshRef) refreshRef.current = null;
				};
			}, [loadBundleStatus, refreshRef]);

			const pkgs = (status && status.packages) || [];
			const remoteReady = Boolean(status && status.remote && status.remote.configured);
			const formatSize = (n) => (n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB");

			const doExportPkg = () =>
				run(async () => {
					const r = await api.studioBackupExport(pkgLabel.trim() || undefined, copyTo.trim() || undefined);
					setPkgLabel("");
					setMsg("已生成 Studio 全量包 " + r.id + "（" + formatSize(r.bytes) + "，凭据已脱敏）");
					await loadBundleStatus();
				});

			const doVerifyPkg = (payload) =>
				run(async () => {
					const r = await api.studioBackupVerify(payload);
					setMsg(r.ok ? "SHA256 校验全部通过：" + r.id + "（" + (r.stats?.entries ?? 0) + " 项）" : "校验发现异常：" + (r.errors || []).join("；"));
				});

			const doRestorePkg = (payload, dryRun, chosenResolutions) =>
				run(async () => {
					const activeRes = chosenResolutions && Object.keys(chosenResolutions).length > 0 ? chosenResolutions : undefined;
					const r = await api.studioBackupRestore(Object.assign({}, payload, { dryRun }, activeRes ? { resolutions: activeRes } : {}));
					const pendingList = Array.isArray(r.pending) ? r.pending : [];
					if (dryRun) {
						const nextRes = {};
						for (const p of pendingList) nextRes[p.id] = resolutions[p.id] || "local";
						setResolutions(nextRes);
					}
					const failedCount = (r.counts && r.counts.failed) || 0;
					const missingCreds = Array.isArray(r.needsCredentials) ? r.needsCredentials.length : 0;
					setReport({
						title: (dryRun ? "跨机恢复预演 · " : "跨机恢复报告 · ") + (r.id || ""),
						markdown: r.markdown || JSON.stringify(r.counts || {}, null, 2),
						pendingCount: pendingList.length,
						pending: pendingList,
						payload: dryRun || pendingList.length > 0 ? payload : null
					});
					const notes = [];
					if (pendingList.length > 0) notes.push("待裁冲突 " + pendingList.length + " 项");
					if (missingCreds > 0) notes.push("需补凭据 " + missingCreds + " 处");
					if (failedCount > 0) notes.push("失败 " + failedCount + " 项");
					const suffix = notes.length > 0 ? "（" + notes.join("，") + "）" : "";
					setMsg((dryRun ? "已完成无损恢复预演，请查看下方报告" : "已完成 Studio 合并恢复（写前已自动生成保护包）") + suffix + "。");
					await loadBundleStatus();
				});

			const doRemote = (action) =>
				run(async () => {
					const r = await api.studioBackupRemote(action);
					setMsg(action === "push" ? "已推送全量包至 WebDAV：" + r.id : "已从 WebDAV 取回并校验通过：" + r.id);
					await loadBundleStatus();
				});

			return h(
				"div",
				{ className: "dshs-list", style: { gap: "11px" } },
				h(
					"div",
					{ className: "dshs-stats" },
					h(StatCard, { value: pkgs.length, label: "Studio 全量包", tone: "accent" }),
					h(StatCard, { value: remoteReady ? "已就绪" : "未配置", label: "WebDAV 远端", tone: remoteReady ? "ok" : undefined }),
					h(StatCard, { value: ((status && status.restores) || []).length, label: "恢复报告" })
				),
				h(
					"div",
					{ className: "dshs-status-strip" },
					h("span", { className: "dshs-strip-title" }, "跨机迁移与按对象合并恢复"),
					h("span", { className: "dshs-strip-meta" }, "包含 MCP 注册表 + 两个技能库 + 版本史 + 进化配置（凭据全脱敏，恢复时同名冲突显式列出不盲目覆盖）"),
					h("span", { className: "dshs-grow" }),
					remoteReady
						? h(
								"div",
								{ className: "dshs-row", style: { gap: "6px" } },
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => doRemote("push") }, "推送最新至 WebDAV"),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => doRemote("pull") }, "从 WebDAV 取回")
							)
						: null
				),
				h(
					"div",
					{ className: "dshs-card" },
					h("span", { className: "dshs-label" }, "生成或校验外部全量包"),
					h(
						"div",
						{ className: "dshs-row" },
						h("input", { className: "dshs-input", style: { width: "160px" }, placeholder: "包标签（默认 manual）", value: pkgLabel, onChange: (e) => setPkgLabel(e.target.value) }),
						h("input", { className: "dshs-input", style: { flex: "1 1 200px" }, placeholder: "顺手另存一份到路径（可选）", value: copyTo, onChange: (e) => setCopyTo(e.target.value) }),
						h("button", { type: "button", className: "dshs-btn dshs-btn-pri", disabled: busy, onClick: doExportPkg }, "打包 Studio 全量包")
					),
					h(
						"div",
						{ className: "dshs-row" },
						h("input", { className: "dshs-input", style: { flex: "1 1 240px" }, placeholder: "外部拷入的 .tar.gz 全量包路径（校验或预演恢复）", value: extFile, onChange: (e) => setExtFile(e.target.value) }),
						h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy || !extFile.trim(), onClick: () => doVerifyPkg({ file: extFile.trim() }) }, "SHA256 校验"),
						h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy || !extFile.trim(), onClick: () => doRestorePkg({ file: extFile.trim() }, true) }, "恢复预演")
					)
				),
				report
					? h(
							"div",
							{ className: "dshs-preview-box", style: { maxHeight: "340px" } },
							h(
								"div",
								{ className: "dshs-card-h" },
								h("b", { style: { fontSize: "12.5px" } }, report.title),
								report.pendingCount > 0 ? h("span", { className: "dshs-tag is-warn" }, "待裁冲突 " + report.pendingCount) : h("span", { className: "dshs-tag is-ok" }, "无冲突"),
								h("span", { className: "dshs-grow" }),
								report.payload
									? h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => doRestorePkg(report.payload, false, resolutions) }, "确认执行合并恢复")
									: null,
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", onClick: () => setReport(null) }, "关闭 ✕")
							),
							report.pending && report.pending.length > 0
								? h(
										"div",
										{ className: "dshs-list", style: { gap: "6px", marginBottom: "8px" } },
										...report.pending.map((p) =>
											h(
												"div",
												{ key: p.id, className: "dshs-row", style: { justifyContent: "space-between", fontSize: "12px" } },
												h("span", { className: "dshs-mono", style: { wordBreak: "break-all" } }, p.id + " — " + (p.reason || "同名内容不一致")),
												h(Seg, {
													value: resolutions[p.id] || "local",
													options: [
														["local", "保留本机"],
														["package", "采用包内"]
													],
													onChange: (val) => setResolutions((prev) => Object.assign({}, prev, { [p.id]: val }))
												})
											)
										)
									)
								: null,
							h(MarkdownPreview, { text: report.markdown })
						)
					: null,
				pkgs.length === 0
					? h(EmptyState, { icon: "box", title: "本地还没有 Studio 全量包", sub: "点击上方「打包 Studio 全量包」即可生成一份可跨机器直接合并恢复的归档。" })
					: h(
							"div",
							{ className: "dshs-list" },
							...pkgs.map((pkg) => {
								const m = pkg.summary;
								return h(
									"div",
									{ key: pkg.id, className: "dshs-item is-static" },
									h(
										"div",
										{ className: "dshs-main" },
										h(
											"div",
											{ className: "dshs-name" },
											h("b", { className: "dshs-mono", style: { fontSize: "12px" } }, pkg.id),
											h("span", { className: "dshs-tag is-accent" }, formatSize(pkg.bytes)),
											pkg.imported ? h("span", { className: "dshs-tag is-warn" }, "外部导入") : null
										),
										m
											? h("div", { className: "dshs-meta" }, "注册表 " + (m.registry ?? "—") + " 台 · 技能 " + m.skills + " 个 · 版本记录 " + m.historyRecords + " 条 · 配置文件 " + (m.config?.length ?? 0) + " 份")
											: null
									),
									h(
										"div",
										{ className: "dshs-actions" },
										h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => doVerifyPkg({ id: pkg.id }) }, "校验"),
										h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => doRestorePkg({ id: pkg.id }, true) }, "预演恢复")
									)
								);
							})
						)
			);
		}

		/** 配置快照与跨机全量备份页。 */
		function SnapshotPanel() {
			const [data, setData] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [msg, setMsg] = React.useState("");
			const [err, setErr] = React.useState("");
			const [label, setLabel] = React.useState("");
			const [transferPath, setTransferPath] = React.useState("");
			const [importSrc, setImportSrc] = React.useState("");
			const [preview, setPreview] = React.useState(null);
			const [schedule, setSchedule] = React.useState(null);
			const [sync, setSync] = React.useState(null);
			const [mode, setMode] = React.useState("snapshot");
			const [syncOpen, setSyncOpen] = React.useState(false);

			React.useEffect(() => {
				api.syncConfig().then((r) => setSync(r.sync)).catch(() => setSync(null));
			}, []);
			React.useEffect(() => {
				api.snapshotSchedule().then((r) => setSchedule(r.schedule)).catch(() => setSchedule(null));
			}, []);

			const refresh = React.useCallback(async () => {
				try {
					const r = await api.snapshotList();
					setData(r);
					setErr("");
				} catch (error) {
					setErr("读取失败：" + String(error instanceof Error ? error.message : error));
				}
			}, []);

			React.useEffect(() => {
				refresh();
			}, [refresh]);

			const run = async (fn) => {
				setBusy(true);
				setMsg("");
				setErr("");
				try {
					await fn();
				} catch (error) {
					setErr(String(error instanceof Error ? error.message : error));
				} finally {
					setBusy(false);
				}
			};

			const doBackup = () =>
				run(async () => {
					const r = await api.snapshotCreate(label.trim() === "" ? "manual" : label.trim());
					setMsg("已建快照 " + r.snapshot.id + "：" + (r.snapshot.fileCount ?? r.snapshot.files?.length ?? 0) + " 个文件");
					setLabel("");
					await refresh();
				});

			const doRestore = (id) =>
				run(async () => {
					const r = await api.snapshotRestore(id, false);
					setPreview(null);
					const failed = r.failed ?? [];
					const missing = r.missingCredentials ?? [];
					const problems = [
						failed.length > 0 && failed.length + " 个文件没恢复成功：" + failed.slice(0, 3).map((f) => f.rel + "（" + f.error + "）").join("、") + (failed.length > 3 ? " 等" : ""),
						missing.length > 0 && missing.length + " 处凭据本机没有现值，要手动补上：" + missing.slice(0, 5).map((m) => m.file + " · " + m.field).join("、") + (missing.length > 5 ? " 等" : "")
					].filter(Boolean);
					setMsg("已恢复 " + r.written + " 个文件" + (r.preSnapshot !== null ? "（恢复前快照 " + r.preSnapshot + "）" : "") + (r.integrity === "legacy-unverified" ? "；旧包无文件校验清单，未验证内容完整性。" : ""));
					await refresh(); // 刷新会清掉错误提示，所以放在后面报
					if (problems.length > 0) setErr(problems.join("；"));
				});

			const doPreview = (id) =>
				run(async () => {
					const r = await api.snapshotRestore(id, true);
					setPreview(r);
				});

			const doDelete = (id) => {
				if (typeof window !== "undefined" && typeof window.confirm === "function" && !window.confirm("要删除备份「" + id + "」吗？删了就找不回来了。")) return;
				return run(async () => {
					await api.snapshotDelete(id);
					setMsg("已删除备份 " + id);
					await refresh();
				});
			};

			const doPrune = () =>
				run(async () => {
					const r = await api.snapshotPrune(10);
					setMsg("保留 " + r.kept + " 份，删掉 " + r.removed.length + " 份");
					await refresh();
				});

			const doTransfer = (action) =>
				run(async () => {
					const path = transferPath.trim();
					if (path === "") throw new Error("请先填写文件路径。");
					const latest = (data === null ? [] : data.snapshots ?? [])[0];
					if (action === "export") {
						if (latest === undefined) throw new Error("还没有可以导出的备份。");
						const r = await api.snapshotTransfer({ action: "export", path, id: latest.id });
						setMsg("已导出到 " + r.path);
						return;
					}
					const r = await api.snapshotTransfer({ action: "import", path });
					setMsg("已导入为快照 " + r.snapshot.id);
					await refresh();
				});

			const doImport = () =>
				run(async () => {
					const source = importSrc.trim();
					if (source === "") throw new Error("请先填写 GitHub 地址或本地 .tar.gz 路径。");
					const r = await api.skillImport(source);
					if (r.ok === false) throw new Error(r.message ?? "导入失败");
					setMsg(r.changed ? "已导入 skill：" + r.name : "同 ref 内容没有变化：" + r.name);
					await refresh();
				});

			const snapshots = data === null ? [] : data.snapshots ?? [];
			const totalBytes = snapshots.reduce((n, x) => n + (x.archiveBytes ?? 0), 0);

			const toolbar = h(
				"div",
				{ className: "dshs-row", style: { fontSize: "12px" } },
				h("input", {
					className: "dshs-input",
					style: { flex: "1 1 200px" },
					placeholder: "快照备注标签（例如：升级前备份，可不填）",
					value: label,
					onChange: (event) => setLabel(event.target.value)
				}),
				h("button", { className: "dshs-btn dshs-btn-pri", disabled: busy, onClick: doBackup }, "立即备份"),
				h("button", { className: "dshs-btn", disabled: busy, onClick: doPrune, title: "删掉更早的，只留最近 10 份" }, "只留最近 10 份")
			);

			const transferBar = h(
				"div",
				{ className: "dshs-row", style: { fontSize: "12px" } },
				h("input", {
					className: "dshs-input",
					style: { flex: "1 1 220px" },
					placeholder: "导出或导入的文件路径（.tar.gz）",
					value: transferPath,
					onChange: (event) => setTransferPath(event.target.value)
				}),
				h("button", { className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => doTransfer("export") }, "导出最新"),
				h("button", { className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => doTransfer("import") }, "导入")
			);

			const importBar = h(
				"div",
				{ className: "dshs-row", style: { fontSize: "12px" } },
				h("input", {
					className: "dshs-input",
					style: { flex: "1 1 220px" },
					placeholder: "GitHub 地址或本地 .tar.gz 文件",
					value: importSrc,
					onChange: (event) => setImportSrc(event.target.value)
				}),
				h("button", { className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: doImport }, "导入 skill")
			);

			const syncCfg = sync === null ? { channel: "git", git: {}, webdav: {}, gist: {}, s3: {} } : sync;
			const syncChannel = syncCfg.channel;
			const syncFields = syncCfg[syncChannel] ?? {};
			const channelTitle = { git: "Git", webdav: "WebDAV", gist: "Gist", s3: "S3" }[syncChannel] || syncChannel;

			const saveSyncConfig = () =>
				run(async () => {
					const r = await api.syncConfig({ channel: syncChannel, [syncChannel]: syncFields });
					setSync(r.sync);
					setMsg("同步配置已保存（通道：" + r.sync.channel + "）");
				});

			const doSyncPush = () =>
				run(async () => {
					const latest = (data === null ? [] : data.snapshots ?? [])[0];
					if (latest === undefined) throw new Error("还没有可以推送的备份。");
					await api.syncConfig({ channel: syncChannel, [syncChannel]: syncFields });
					const r = await api.syncPush(latest.id, syncChannel);
					setMsg(r.pushed === true ? "已推送 " + latest.id + " 到 " + r.channel : "远端已经是最新的");
				});

			const doSyncPull = () =>
				run(async () => {
					await api.syncConfig({ channel: syncChannel, [syncChannel]: syncFields });
					const r = await api.syncPull(syncChannel, "pulled");
					setMsg("已从 " + r.channel + " 拉取为快照 " + r.id + "（" + r.files + " 个文件）");
					await refresh();
				});

			const syncBar = h(
				"div",
				{ className: "dshs-card", style: { padding: "10px 14px", gap: "9px" } },
				h(
					"div",
					{ className: "dshs-card-h" },
					h("span", { className: "dshs-label" }, "远端同步"),
					h("span", { className: "dshs-tag is-accent" }, channelTitle),
					h("div", { className: "dshs-grow" }),
					h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: doSyncPush }, "推送最新"),
					h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: doSyncPull }, "从远端拉取"),
					h("button", { type: "button", className: syncOpen ? "dshs-btn dshs-btn-sm is-active" : "dshs-btn dshs-btn-sm dshs-btn-ghost", onClick: () => setSyncOpen(!syncOpen) }, syncOpen ? "收起通道 ▴" : "通道配置 ▾")
				),
				syncOpen
					? h(
							"div",
							{ style: { display: "flex", flexDirection: "column", gap: "9px", paddingTop: "6px", borderTop: "1px solid var(--ds-line)" } },
							h(
								"div",
								{ className: "dshs-row" },
								h("span", { className: "dshs-sub" }, "选择同步后端："),
								h(Seg, {
									small: true,
									value: syncChannel,
									options: [["git", "Git"], ["webdav", "WebDAV"], ["gist", "Gist"], ["s3", "S3"]],
									onChange: (name) => setSync((prev) => ({ ...(prev ?? { git: {}, webdav: {}, gist: {}, s3: {} }), channel: name }))
								}),
								h("div", { className: "dshs-grow" }),
								h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: saveSyncConfig }, "保存通道配置")
							),
							h(SyncFields, {
								channel: syncChannel,
								config: syncFields,
								busy,
								onChange: (key, value) =>
									setSync((prev) => {
										const base = prev === null ? { channel: "git", git: {}, webdav: {}, gist: {}, s3: {} } : prev;
										return { ...base, [base.channel]: { ...(base[base.channel] ?? {}), [key]: value } };
									})
							})
						)
					: null
			);

			const sched = schedule === null ? { enabled: false, intervalHours: 24, keep: 10 } : schedule;
			const [schedDraft, setSchedDraft] = React.useState({});
			const bundleRefreshRef = React.useRef(null);
			const changeSchedule = async (patch) => {
				setErr("");
				try {
					const r = await api.snapshotSchedule(patch);
					setSchedule(r.schedule);
				} catch (error) {
					setErr("定时备份设置没保存上：" + String(error instanceof Error ? error.message : error));
				} finally {
					setSchedDraft({});
				}
			};
			const scheduleNumber = (key, width, min) => {
				const commit = () => {
					if (!(key in schedDraft)) return;
					const value = Number(schedDraft[key]);
					if (Number.isFinite(value) && value >= min && value !== sched[key]) changeSchedule({ [key]: value });
					else setSchedDraft({});
				};
				return h("input", {
					className: "dshs-input dshs-num",
					style: { width },
					value: key in schedDraft ? schedDraft[key] : String(sched[key]),
					disabled: busy || sched.enabled !== true,
					onChange: (event) => setSchedDraft((prev) => ({ ...prev, [key]: event.target.value })),
					onBlur: commit,
					onKeyDown: (event) => {
						if (event.key === "Enter") event.target.blur();
					}
				});
			};
			const scheduleBar = h(
				"div",
				{ className: "dshs-row", style: { fontSize: "12px", paddingTop: "6px", borderTop: "1px solid var(--ds-line)" } },
				h(
					"label",
					{ className: "dshs-toggle", style: { marginRight: "6px" } },
					h("input", {
						type: "checkbox",
						className: "dshs-switch",
						checked: sched.enabled === true,
						disabled: busy,
						onChange: (event) => changeSchedule({ enabled: event.target.checked })
					}),
					"定时备份"
				),
				h("span", { style: { opacity: 0.7 } }, "每"),
				scheduleNumber("intervalHours", "52px", 0.1),
				h("span", { style: { opacity: 0.7 } }, "小时，保留"),
				scheduleNumber("keep", "46px", 1),
				h("span", { style: { opacity: 0.7 } }, "份"),
				sched.lastError
					? h("span", { className: "dshs-tag is-bad", title: sched.lastError }, "上次定时备份失败：" + sched.lastError)
					: null
			);

			const listPart =
				snapshots.length === 0
					? h(EmptyState, { icon: "box", title: data === null ? "正在读取备份列表…" : "还没有本地配置快照", sub: data === null ? "" : "点上方「立即备份」即可为当前配置建立安全还原点。" })
					: h(
							"div",
							{ className: "dshs-list" },
							...snapshots.map((item) => h(SnapshotRow, { key: item.id, item, busy, onPreview: doPreview, onRestore: doRestore, onDelete: doDelete }))
						);

			return h(
				"div",
				{ className: "dshs-root" },
				h(
					PanelHeader,
					{ kind: "snapshot", title: "配置快照", sub: "本机快照灾备与 Studio 跨机全量包迁移（凭据与对话隐私自动脱敏）。" },
					h(
						"div",
						{ className: "dshs-row" },
						h(
							"div",
							{ className: "dshs-tabs", role: "tablist" },
							h("span", { role: "tab", tabIndex: 0, "aria-selected": mode === "snapshot", className: mode === "snapshot" ? "dshs-chip is-on" : "dshs-chip", onClick: () => setMode("snapshot") }, "本机快照"),
							h("span", { role: "tab", tabIndex: 0, "aria-selected": mode === "bundle", className: mode === "bundle" ? "dshs-chip is-on" : "dshs-chip", onClick: () => setMode("bundle") }, "跨机全量包")
						),
						h("button", { className: "dshs-btn", disabled: busy, onClick: () => (mode === "bundle" && bundleRefreshRef.current ? bundleRefreshRef.current() : refresh()) }, "刷新")
					)
				),
				err !== "" || msg !== ""
					? h(ToastBar, {
							msg,
							err,
							onDismiss: () => {
								setMsg("");
								setErr("");
							}
						})
					: null,
				mode === "bundle"
					? h(StudioBundleSection, { busy, run, setMsg, refreshRef: bundleRefreshRef })
					: h(
							"div",
							{ className: "dshs-list", style: { gap: "11px" } },
							h(
								"div",
								{ className: "dshs-stats" },
								h(StatCard, { value: snapshots.length, label: "本地快照", tone: "accent" }),
								h(StatCard, { value: data === null ? "…" : data.collected, label: "纳入备份文件" }),
								h(StatCard, { value: (totalBytes / 1024 / 1024).toFixed(1) + " MB", label: "归档总占用" })
							),
							h("div", { className: "dshs-card" }, toolbar, scheduleBar),
							syncBar,
							h(
								"div",
								{ className: "dshs-card is-inset" },
								h(
									"div",
									{ className: "dshs-field" },
									h("span", {}, "快照归档"),
									transferBar,
									h("span", {}, "导入技能"),
									importBar
								)
							),
							preview !== null ? h(SnapshotPreview, { preview, onClose: () => setPreview(null) }) : null,
							h(
								"div",
								{ className: "dshs-row", style: { marginTop: "2px" } },
								h("b", { style: { fontSize: "13px" } }, "快照时间轴"),
								h("span", { className: "dshs-tag" }, String(snapshots.length))
							),
							listPart
						)
			);
		}
		//#endregion
		//#region src/client/skill-dialogs.js
		/** 从回收站批次 ID 解析出人类易读时间标签（批次常见格式 YYYYMMDD-HHMMSS-...）。 */
		function formatBatchLabel(batch) {
			if (batch && batch.createdAt) return relTime(batch.createdAt);
			const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(String((batch && batch.id) || ""));
			if (!m) return "删除批次";
			return m[1] + "-" + m[2] + "-" + m[3] + " " + m[4] + ":" + m[5];
		}

		/** 回收站视图：按批次时间轴列示，弱化原始内部批次号，可整批或单项恢复 / 永久删除。 */
		function SkillTrashPanel({ trash, busy, onRestore, onPurge }) {
			if (trash === null) return h(EmptyState, { icon: "trash", title: "正在读取回收站…" });
			if (trash.length === 0) {
				return h(EmptyState, {
					icon: "trash",
					title: "回收站是空的",
					sub: "删除或合并替换的技能会先暂存在这里，随时可以一键恢复。"
				});
			}
			return h(
				"div",
				{ className: "dshs-list", style: { gap: "11px" } },
				...trash.map((batch) =>
					h(
						"div",
						{ key: batch.id, className: "dshs-card", style: { gap: "8px", padding: "11px 13px" } },
						h(
							"div",
							{ className: "dshs-card-h" },
							h("b", { style: { fontSize: "12.5px" } }, formatBatchLabel(batch)),
							h("span", { className: "dshs-tag is-accent" }, batch.entries.length + " 项"),
							h("span", { className: "dshs-tag is-muted dshs-mono", title: "批次标识" }, batch.id),
							h("div", { className: "dshs-grow" }),
							h("button", { className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => onRestore(batch.id) }, "整批恢复"),
							h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-danger", disabled: busy, onClick: () => onPurge(batch.id) }, "清空此批")
						),
						...batch.entries.map((entry) =>
							h(
								"div",
								{ key: entry.name, className: "dshs-item is-static", style: { padding: "8px 11px" } },
								h(
									"div",
									{ className: "dshs-main" },
									h("div", { className: "dshs-name" }, h("b", {}, entry.name), entry.present === false ? h("span", { className: "dshs-tag is-bad" }, "文件缺失") : null),
									h("div", { className: "dshs-desc dshs-mono", style: { fontSize: "11px" } }, entry.present === true ? entry.from : "（原备份文件已不在）")
								),
								h(
									"div",
									{ className: "dshs-actions" },
									h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy || entry.present === false, onClick: () => onRestore(batch.id, entry.name) }, "恢复"),
									h("button", { className: "dshs-btn dshs-btn-sm dshs-btn-ghost dshs-btn-danger", disabled: busy, onClick: () => onPurge(batch.id, entry.name) }, "彻底删除")
								)
							)
						)
					)
				)
			);
		}

		/** 冲突时展示磁盘正文和本次要写入内容的行差（带行号与暗色自适应红绿语义色槽）。 */
		function ConflictDiff({ rows }) {
			const lines = Array.isArray(rows) ? rows : [];
			if (lines.length === 0) return null;
			return h(
				"div",
				{ className: "dshs-diff" },
				...lines.map((row, index) => {
					const kind = row && row.type;
					const cls = kind === "del" ? "dshs-diff-row is-del" : kind === "add" ? "dshs-diff-row is-add" : "dshs-diff-row";
					const mark = kind === "del" ? "−" : kind === "add" ? "+" : " ";
					return h(
						"div",
						{ key: index, className: cls },
						h("span", { className: "dshs-diff-ln" }, String(index + 1)),
						h("span", { className: "dshs-diff-mk" }, mark),
						h("span", {}, String(row && row.text != null ? row.text : ""))
					);
				})
			);
		}

		const HISTORY_ACTION_LABELS = {
			baseline: "外部基线",
			create: "新建入库",
			merge: "语义合并",
			rewrite: "重写更新",
			edit: "手动编辑",
			policy: "开关变更",
			"group-change": "分组调整",
			delete: "移入回收站",
			restore: "回收站恢复",
			recycle: "闲置回收",
			import: "外部导入",
			update: "上游更新",
			rollback: "版本回滚",
			"studio-restore": "全量包恢复",
			optimize: "优化自动应用",
			"optimize-approved": "批准优化提案",
			"optimize-override": "点名特批放行",
			"governance-merge": "批准合并提案",
			"merge-archive": "合并后归档",
			"lesson-patch": "写入反思教训",
			"lesson-withdraw": "撤回反思教训",
			"skill-save": "手动保存",
			"skill-policy": "开关变更",
			"skill-import": "外部导入",
			"skill-trash": "移入回收站",
			"skill-restore": "回收站恢复",
			"distill-publish": "蒸馏入库",
			"extract-accept": "提取入库",
			"extract-merge": "语义合并",
			"optimize-auto": "优化自动应用",
			"optimize-regression-rollback": "退化自动回滚",
			"governance-lesson": "写入反思教训"
		};

		/** 单个技能的版本溯源时间轴与一键回滚抽屉（对接 /api/dsh-studio/history & /history/rollback）。 */
		function SkillHistoryDrawer({ skillName, disabled, onRolledBack, onClose }) {
			const [records, setRecords] = React.useState(null);
			const [total, setTotal] = React.useState(0);
			const [loading, setLoading] = React.useState(false);
			const [localErr, setLocalErr] = React.useState("");
			const [confirmId, setConfirmId] = React.useState(null);

			const loadHistory = React.useCallback(async () => {
				if (!skillName) return;
				setLoading(true);
				setLocalErr("");
				try {
					const res = await api.historyList({ name: skillName, kind: "skill", limit: 25 });
					setRecords(res.records || []);
					setTotal(res.total || 0);
				} catch (e) {
					setLocalErr("读取版本历史失败：" + String(e instanceof Error ? e.message : e));
					setRecords([]);
				} finally {
					setLoading(false);
				}
			}, [skillName]);

			React.useEffect(() => {
				loadHistory();
			}, [loadHistory]);

			const triggerRollback = async (ver) => {
				if (confirmId !== ver.id) {
					setConfirmId(ver.id);
					return;
				}
				setLoading(true);
				setLocalErr("");
				try {
					await api.historyRollback(skillName, ver.id, "面板手动回滚至 " + ver.id);
					setConfirmId(null);
					await loadHistory();
					if (typeof onRolledBack === "function") onRolledBack(ver.id);
				} catch (e) {
					setLocalErr("回滚失败：" + String(e instanceof Error ? e.message : e));
				} finally {
					setLoading(false);
				}
			};

			return h(
				"div",
				{ className: "dshs-preview-box", style: { maxHeight: "310px" } },
				h(
					"div",
					{ className: "dshs-card-h" },
					h("b", { style: { fontSize: "12.5px" } }, "版本时间轴"),
					records !== null ? h("span", { className: "dshs-tag is-accent" }, records.length + (total > records.length ? " / " + total : "") + " 版") : null,
					h("span", { className: "dshs-sub" }, "每次保存、优化与合并均自动留档，可随时回退"),
					h("span", { className: "dshs-grow" }),
					h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", onClick: loadHistory, disabled: loading }, "刷新"),
					typeof onClose === "function"
						? h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", onClick: onClose }, "收起 ✕")
						: null
				),
				localErr ? h(Note, { tone: "err" }, localErr) : null,
				records === null
					? h("div", { className: "dshs-sub" }, "正在加载版本记录…")
					: records.length === 0
						? h("div", { className: "dshs-sub" }, "该技能暂无历史版本记录（首次修改保存后自动建立基线）。")
						: h(
								"div",
								{ className: "dshs-timeline" },
								...records.map((rec, idx) => {
									const actLabel = HISTORY_ACTION_LABELS[rec.action] || rec.action || "变更";
									const isConfirming = confirmId === rec.id;
									return h(
										"div",
										{ key: rec.id, className: "dshs-tl-item" },
										h("span", { className: "dshs-tl-dot" }),
										h(
											"div",
											{ className: "dshs-row", style: { gap: "6px" } },
											h("b", { style: { fontSize: "12px" } }, actLabel),
											idx === 0 ? h("span", { className: "dshs-tag is-ok" }, "最新记录") : null,
											rec.eval && rec.eval.after != null
												? h("span", { className: "dshs-tag is-accent" }, "评测 " + rec.eval.after)
												: null,
											rec.diff && rec.diff.summary
												? h("span", { className: "dshs-tag is-muted dshs-mono" }, rec.diff.summary)
												: null,
											h("span", { className: "dshs-sub", title: rec.at || "" }, relTime(rec.at)),
											h("span", { className: "dshs-mono", style: { fontSize: "10.5px", opacity: 0.45 } }, rec.id),
											h("span", { className: "dshs-grow" }),
											isConfirming
												? h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", onClick: () => setConfirmId(null) }, "取消")
												: null,
											h(
												"button",
												{
													type: "button",
													className: isConfirming ? "dshs-btn dshs-btn-sm dshs-btn-pri" : "dshs-btn dshs-btn-sm",
													disabled: disabled || loading,
													onClick: () => void triggerRollback(rec)
												},
												isConfirming ? "确认回滚" : "回滚到此版"
											)
										),
										rec.reason ? h("div", { className: "dshs-meta", style: { marginTop: "2px" } }, rec.reason) : null
									);
								})
							)
			);
		}
		//#endregion
		//#region src/client/EvolutionPanel.js
		const CONFLICT_TYPE_LABEL = {
			"duplicate-name": "同名多根",
			"trigger-overlap": "触发重叠",
			contradiction: "指令矛盾",
			"tool-conflict": "工具调用冲突"
		};

		/**
		 * 自进化与库治理工作台页签：
		 * 整合库治理（合并提案审批 / 指令冲突裁决 / 经验教训沉淀）、
		 * 自动优化回路（Darwin 评估门提案 / 回归监测 / 面板专属未过门放行）与 7 日遥测热度榜。
		 */
		function EvolutionPanel({ onSkillsChanged }) {
			const [tab, setTab] = React.useState("governance");
			const [gov, setGov] = React.useState(null);
			const [opt, setOpt] = React.useState(null);
			const [tele, setTele] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [msg, setMsg] = React.useState("");
			const [err, setErr] = React.useState("");
			const [noteMap, setNoteMap] = React.useState({});
			const [optSkillInput, setOptSkillInput] = React.useState("");
			const [overrideId, setOverrideId] = React.useState("");
			const [overrideWhy, setOverrideWhy] = React.useState("");
			const [reportView, setReportView] = React.useState(null);
			const [conflictPage, setConflictPage] = React.useState(0);
			const [advising, setAdvising] = React.useState(false);
			const [editingConfId, setEditingConfId] = React.useState(null);
			const askedAdviceRef = React.useRef(new Set());

			const loadAll = React.useCallback(async () => {
				setErr("");
				const [g, o, t] = await Promise.all([
					api.governanceStatus().catch((e) => ({ __err: String(e instanceof Error ? e.message : e) })),
					api.optimizerStatus().catch((e) => ({ __err: String(e instanceof Error ? e.message : e) })),
					api.telemetryStats(1).catch(() => null)
				]);
				if (g && !g.__err) setGov(g);
				if (o && !o.__err) setOpt(o);
				if (t) setTele(t);
				const errs = [g && g.__err, o && o.__err].filter(Boolean);
				if (errs.length > 0) setErr("读取进化与治理状态失败：" + errs.join("；"));
			}, []);

			React.useEffect(() => {
				loadAll();
			}, [loadAll]);

			const run = async (fn) => {
				setBusy(true);
				setMsg("");
				setErr("");
				try {
					await fn();
				} catch (e) {
					setErr(String(e instanceof Error ? e.message : e));
				} finally {
					setBusy(false);
				}
			};

			const noteOf = (id) => String(noteMap[id] ?? "");
			const setNoteFor = (id, val) => setNoteMap((prev) => Object.assign({}, prev, { [id]: val }));

			const govProposals = (gov && gov.proposals) || [];
			const govConflicts = (gov && gov.conflicts) || [];
			const govLessons = (gov && gov.lessons) || [];
			const optProposals = (opt && opt.proposals) || [];
			const overridableDiscards = (opt && opt.overridableDiscards) || [];
			const watching = (opt && opt.regression && opt.regression.watching) || [];
			const regressed = (opt && opt.regression && opt.regression.recent) || [];
			const week = tele && Array.isArray(tele.weeks) ? tele.weeks[0] : null;
			const skillTelemetry = (week && week.skills) || [];
			const totalTriggers = skillTelemetry.reduce((sum, item) => sum + (item.triggers || 0), 0);
			const CONFLICT_PAGE_SIZE = 8;
			const maxConfPage = Math.max(0, Math.ceil(govConflicts.length / CONFLICT_PAGE_SIZE) - 1);
			const safeConfPage = Math.min(conflictPage, maxConfPage);
			const visibleConflicts = govConflicts.slice(safeConfPage * CONFLICT_PAGE_SIZE, (safeConfPage + 1) * CONFLICT_PAGE_SIZE);
			const visibleMissingIds = visibleConflicts.filter((c) => !c.advisedByModel && !askedAdviceRef.current.has(c.id)).map((c) => c.id);

			React.useEffect(() => {
				if (tab !== "governance" || advising || visibleMissingIds.length === 0) return;
				for (const cid of visibleMissingIds) askedAdviceRef.current.add(cid);
				// 不能在 cleanup 里作废本次请求：advising 在依赖里，setAdvising(true) 会立刻触发 cleanup，结果与复位都会丢
				setAdvising(true);
				api
					.governanceAdvise(visibleMissingIds, { limit: CONFLICT_PAGE_SIZE })
					.then(() => api.governanceStatus())
					.then((freshGov) => {
						if (freshGov) setGov(freshGov);
					})
					.catch(() => {})
					.finally(() => setAdvising(false));
			}, [tab, advising, visibleMissingIds.join(",")]);

			const requestPageAdvice = () =>
				run(async () => {
					const ids = visibleConflicts.map((c) => c.id);
					if (ids.length === 0) return;
					setAdvising(true);
					try {
						const r = await api.governanceAdvise(ids, { limit: CONFLICT_PAGE_SIZE, force: true });
						await loadAll();
						setMsg(r && r.modelUsed ? "已由模型重新拟定本页 " + ids.length + " 条裁决建议" : "已刷新本页裁决建议（当前宿主模型未就绪，已给默认建议）");
					} finally {
						setAdvising(false);
					}
				});

			const doConflictExecute = (c, customNote) =>
				run(async () => {
					const trimmed = typeof customNote === "string" ? customNote.trim() : "";
					if (trimmed !== "") {
						await api.governanceDecide(c.id, "rule", trimmed, { harvest: true });
					} else {
						await api.governanceDecide(c.id, "accept", undefined, { harvest: true });
					}
					setEditingConfId(null);
					setNoteFor(c.id, "");
					const adv = c.advice || {};
					setMsg(trimmed !== "" || adv.decision !== "dismiss" ? "已执行裁决并沉淀为教训来源（" + c.id + "）" : "已按建议忽略误报（" + c.id + "）");
					await loadAll();
					if (typeof onSkillsChanged === "function") onSkillsChanged();
				});

			const doConflictSkip = (c) =>
				run(async () => {
					await api.governanceDecide(c.id, "dismiss", "所有者选择不执行，忽略该告警");
					setEditingConfId(null);
					setNoteFor(c.id, "");
					setMsg("已跳过并忽略冲突告警（" + c.id + "）");
					await loadAll();
				});

			const doAcceptPage = () =>
				run(async () => {
					if (visibleConflicts.length === 0) return;
					const items = visibleConflicts.map((c) => ({ id: c.id, decision: "accept", harvest: true }));
					const r = await api.governanceBatchDecide(items);
					setEditingConfId(null);
					setMsg("已一键执行本页 " + ((r && r.count) || items.length) + " 条模型建议");
					await loadAll();
					if (typeof onSkillsChanged === "function") onSkillsChanged();
				});

			const doGovDecide = (id, decision, requireReason, fallbackReason) =>
				run(async () => {
					const reason = noteOf(id).trim() || (typeof fallbackReason === "string" ? fallbackReason : "");
					if (requireReason && reason === "") throw new Error("该操作必须填写裁决或撤回说明。");
					await api.governanceDecide(id, decision, reason || undefined);
					setNoteFor(id, "");
					setMsg("治理处理已完成（" + id + "）");
					await loadAll();
					if (typeof onSkillsChanged === "function") onSkillsChanged();
				});

			const extractOverridableDiscards = (res) => {
				const skills = Array.isArray(res && res.skills) ? res.skills : Array.isArray(res && res.report && res.report.skills) ? res.report.skills : [];
				const out = [];
				for (const s of skills) {
					if (!s) continue;
					if (Array.isArray(s.discards)) {
						for (const d of s.discards) {
							if (d && d.id && d.overridable !== false && d.kind !== "redline") out.push({ discardId: d.id, skill: s.skill });
						}
					} else if (s.discardId) {
						out.push({ discardId: s.discardId, skill: s.skill });
					}
				}
				return out;
			};

			const doGovRun = () =>
				run(async () => {
					const r = await api.governanceRun();
					if (r && r.markdown) setReportView({ title: "治理巡检报告 · " + (r.roundId || "最新"), markdown: r.markdown });
					setMsg("治理巡检已完成：" + (r.status || "ok"));
					await loadAll();
					if (typeof onSkillsChanged === "function") onSkillsChanged();
				});

			const toggleGovAuto = (enabled) =>
				run(async () => {
					await api.governanceConfig({ enabled: Boolean(enabled) });
					setMsg(enabled ? "已开启闲时自动库治理巡检" : "已切换库治理为手动模式");
					await loadAll();
				});

			const doApproveAllGovProposals = () =>
				run(async () => {
					if (govProposals.length === 0) return;
					const items = govProposals.map((p) => ({ id: p.id, decision: "approve" }));
					const r = await api.governanceBatchDecide(items);
					setMsg("已一键批准并写入全部 " + ((r && r.count) || items.length) + " 份治理提案");
					await loadAll();
					if (typeof onSkillsChanged === "function") onSkillsChanged();
				});

			const toggleOptAuto = (patch, tip) =>
				run(async () => {
					await api.optimizerConfig(patch);
					setMsg(tip);
					await loadAll();
				});

			const doApproveAllOptProposals = () =>
				run(async () => {
					if (optProposals.length === 0) return;
					const items = optProposals.map((p) => ({ id: p.id, decision: "approve" }));
					const r = await api.optimizerBatchDecide(items);
					setMsg("已一键批准并应用全部 " + ((r && r.count) || items.length) + " 份优化提案");
					await loadAll();
					if (typeof onSkillsChanged === "function") onSkillsChanged();
				});

			const doOptDecide = (id, decision) =>
				run(async () => {
					const reason = noteOf(id).trim();
					await api.optimizerDecide(id, decision, reason || undefined);
					setNoteFor(id, "");
					setMsg("优化提案已" + (decision === "approve" ? "批准并写入" : "拒绝") + "（" + id + "）");
					await loadAll();
					if (typeof onSkillsChanged === "function") onSkillsChanged();
				});

			const doOptRun = () =>
				run(async () => {
					const target = optSkillInput.trim();
					const r = await api.optimizerRun(target || undefined);
					if (r && r.markdown) setReportView({ title: "优化轮次报告 · " + (r.roundId || "最新"), markdown: r.markdown, discards: extractOverridableDiscards(r) });
					setMsg("优化轮次结束：" + (r.status || "completed"));
					await loadAll();
					if (typeof onSkillsChanged === "function") onSkillsChanged();
				});

			const doQuickOverride = (d) =>
				run(async () => {
					const reason = "面板一键确认放行（原原因：" + ((d.reasons || [])[0] || "门限细微差异") + "）";
					const r = await api.optimizerOverride(d.id, reason);
					setMsg("已放行并写入技能 " + ((r.override && r.override.skill) || d.skill || d.id));
					await loadAll();
					if (typeof onSkillsChanged === "function") onSkillsChanged();
				});

			const doOverride = () =>
				run(async () => {
					const id = overrideId.trim();
					const why = overrideWhy.trim() || "面板确认特批放行";
					if (!id) throw new Error("请填写未过门候选的丢弃记录 ID（如 disc-…）。");
					const r = await api.optimizerOverride(id, why);
					setOverrideId("");
					setOverrideWhy("");
					setMsg("已特批放行并写入技能 " + ((r.override && r.override.skill) || id));
					await loadAll();
					if (typeof onSkillsChanged === "function") onSkillsChanged();
				});

			const openGovReport = (id) =>
				run(async () => {
					const r = await api.governanceReport(id);
					setReportView({ title: "治理报告 · " + id, markdown: (r && r.markdown) || JSON.stringify(r, null, 2) });
				});

			const openOptReport = (id) =>
				run(async () => {
					const r = await api.optimizerReport(id);
					setReportView({
						title: "优化报告 · " + id,
						markdown: (r && r.markdown) || JSON.stringify(r, null, 2),
						discards: extractOverridableDiscards(r)
					});
				});

			const evoQueue = (opt && opt.evolutionQueue) || (gov && gov.evolutionQueue) || null;
			const evoCounts = (evoQueue && evoQueue.counts) || { running: 0, paused: 0, pending: 0, total: 0 };

			return h(
				"div",
				{ className: "dshs-list", style: { gap: "12px" } },
				h(
					"div",
					{ className: "dshs-stats" },
					h(StatCard, { value: govProposals.length + optProposals.length, label: "待批提案", tone: govProposals.length + optProposals.length > 0 ? "warn" : "accent" }),
					h(StatCard, { value: govConflicts.length, label: "待裁冲突", tone: govConflicts.length > 0 ? "bad" : undefined }),
					h(StatCard, { value: evoCounts.total, label: "进化队列", tone: evoCounts.paused > 0 ? "warn" : evoCounts.running > 0 ? "ok" : undefined }),
					h(StatCard, { value: watching.length, label: "回归监测中", tone: watching.length > 0 ? "ok" : undefined }),
					h(StatCard, { value: totalTriggers, label: "7日技能触发" })
				),
				evoQueue
					? h(
							"div",
							{ className: "dshs-card", style: { padding: "10px 12px" } },
							h(
								"div",
								{ className: "dshs-row", style: { gap: "8px", flexWrap: "wrap" } },
								h("b", { style: { fontSize: "12.5px" } }, "进化调度队列"),
								h(
									"span",
									{ className: "dshs-tag " + (evoQueue.userBusy ? "is-warn" : evoQueue.running ? "is-ok" : evoCounts.paused > 0 ? "is-warn" : "") },
									evoQueue.userBusy
										? "用户任务进行中 · 进化让路"
										: evoQueue.running
											? "后台执行中"
											: evoCounts.paused > 0
												? "有断点待续跑"
												: evoCounts.pending > 0
													? "等待空闲执行"
													: "队列空闲"
								),
								h(
									"span",
									{ className: "dshs-sub" },
									"运行 " + evoCounts.running + " · 暂停断点 " + evoCounts.paused + " · 排队 " + evoCounts.pending + (evoCounts.total > 0 && evoQueue.etaLabel ? " · 预计 " + evoQueue.etaLabel : "")
								)
							),
							evoQueue.running || (evoQueue.paused && evoQueue.paused.length > 0) || (evoQueue.pending && evoQueue.pending.length > 0)
								? h(
										"div",
										{ className: "dshs-list", style: { gap: "4px", marginTop: "8px" } },
										evoQueue.running
											? h(
													"div",
													{ className: "dshs-row", style: { gap: "6px", fontSize: "12px" } },
													h("span", { className: "dshs-tag is-ok" }, "执行中"),
													h("span", null, evoQueue.running.label),
													evoQueue.running.progress ? h("span", { className: "dshs-sub" }, "· " + evoQueue.running.progress) : null
												)
											: null,
										...(evoQueue.paused || []).slice(0, 4).map((p) =>
											h(
												"div",
												{ key: p.id, className: "dshs-row", style: { gap: "6px", fontSize: "12px" } },
												h("span", { className: "dshs-tag is-warn" }, "断点暂停"),
												h("span", null, p.label),
												h("span", { className: "dshs-sub" }, "已让路 " + (p.yieldCount || 1) + " 次" + (p.progress ? " · " + p.progress : ""))
											)
										),
										...(evoQueue.pending || []).slice(0, 4).map((p) =>
											h(
												"div",
												{ key: p.id, className: "dshs-row", style: { gap: "6px", fontSize: "12px" } },
												h("span", { className: "dshs-tag" }, "排队"),
												h("span", null, p.label + (p.slice && p.slice.total > 1 ? " [" + p.slice.index + "/" + p.slice.total + "]" : "")),
												h("span", { className: "dshs-sub" }, p.kindLabel || p.kind)
											)
										)
									)
								: null
						)
					: null,
				err ? h(Note, { tone: "err" }, err) : null,
				msg ? h(Note, { tone: "info" }, msg) : null,
				h(
					"div",
					{ className: "dshs-card is-toolbar" },
					h(
						"div",
						{ className: "dshs-row" },
						h(Seg, {
							value: tab,
							options: [
								["governance", "库治理（" + (govProposals.length + govConflicts.length) + "）", "合并提案、指令冲突与反思教训"],
								["optimizer", "自动优化（" + optProposals.length + "）", "Darwin 评估门、回归监测与特批放行"],
								["telemetry", "7日热度（" + skillTelemetry.length + "）", "技能触发与注入统计"]
							],
							onChange: setTab
						}),
						h("span", { className: "dshs-grow" }),
						h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: loadAll }, "刷新状态")
					)
				),
				reportView
					? h(
							"div",
							{ className: "dshs-preview-box", style: { maxHeight: "360px" } },
							h(
								"div",
								{ className: "dshs-card-h" },
								h("b", { style: { fontSize: "12.5px" } }, reportView.title),
								h("span", { className: "dshs-grow" }),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", onClick: () => setReportView(null) }, "关闭报告 ✕")
							),
							Array.isArray(reportView.discards) && reportView.discards.length > 0
								? h(
										"div",
										{ className: "dshs-row", style: { gap: "6px" } },
										h("span", { className: "dshs-sub" }, "未过门可点名候选："),
										...reportView.discards.map((d) =>
											h(
												"button",
												{
													key: d.discardId,
													type: "button",
													className: "dshs-micro-btn",
													onClick: () => {
														setTab("optimizer");
														setOverrideId(d.discardId);
													}
												},
												"填入 " + d.skill + " (" + d.discardId + ")"
											)
										)
									)
								: null,
							h(MarkdownPreview, { text: reportView.markdown })
						)
					: null,
				tab === "governance"
					? h(
							"div",
							{ className: "dshs-list", style: { gap: "11px" } },
							h(
								"div",
								{ className: "dshs-status-strip " + (gov && gov.config && gov.config.enabled ? "is-ok" : "") },
								h(
									"label",
									{ className: "dshs-toggle", style: { fontSize: "12.5px", fontWeight: 600 } },
									h("input", {
										type: "checkbox",
										className: "dshs-switch",
										disabled: busy,
										checked: Boolean(gov && gov.config && gov.config.enabled),
										onChange: (e) => toggleGovAuto(e.target.checked)
									}),
									"闲时自动治理巡检"
								),
								gov && gov.config && gov.config.idleWindow
									? h("span", { className: "dshs-strip-meta" }, "窗口 " + gov.config.idleWindow.start + "–" + gov.config.idleWindow.end + (gov.schedule && gov.schedule.lastRoundId ? " · 上轮 " + gov.schedule.lastRoundId : ""))
									: null,
								h("span", { className: "dshs-grow" }),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: doGovRun }, "立即跑一轮治理")
							),
							h(
								"div",
								{ className: "dshs-row" },
								h("b", { style: { fontSize: "12.5px" } }, "待批合并与教训提案"),
								h("span", { className: "dshs-tag" }, String(govProposals.length)),
								h("span", { className: "dshs-grow" }),
								govProposals.length > 1
									? h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: doApproveAllGovProposals }, "一键全部批准（" + govProposals.length + "）")
									: null
							),
							govProposals.length === 0
								? h(EmptyState, { icon: "check", title: "当前没有待审批的治理提案", sub: "相似技能合并稿与反思教训补丁通过评估门后会呈现在此处供你一键执行。" })
								: null,
							...govProposals.map((p) =>
								h(
									"div",
									{ key: p.id, className: "dshs-draft-card" },
									h(
										"div",
										{ className: "dshs-card-h" },
										h("span", { className: p.type === "merge" ? "dshs-tag is-warn" : "dshs-tag is-accent" }, p.type === "merge" ? "合并提案" : "教训补丁"),
										h("b", { style: { fontSize: "13px" } }, p.type === "merge" ? (p.keep?.name || p.skill) + " ← " + (p.drop?.name || p.drop) : p.skill || p.id),
										p.eval && p.eval.keep
											? h("span", { className: "dshs-tag is-ok" }, "预演 " + p.eval.keep.join(" → "))
											: null,
										h("span", { className: "dshs-grow" }),
										h("span", { className: "dshs-mono", style: { fontSize: "11px", opacity: 0.48 } }, p.id)
									),
									p.summary ? h("div", { className: "dshs-desc", style: { whiteSpace: "normal" } }, p.summary) : null,
									h(
										"div",
										{ className: "dshs-row" },
										h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => doGovDecide(p.id, "approve", false) }, "执行（批准写入）"),
										h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => doGovDecide(p.id, "reject", false) }, "不执行")
									)
								)
							),
							h(
								"div",
								{ className: "dshs-row", style: { marginTop: "4px" } },
								h("b", { style: { fontSize: "12.5px" } }, "指令冲突与重叠告警"),
								h("span", { className: "dshs-tag" }, String(govConflicts.length)),
								advising ? h("span", { className: "dshs-sub" }, "模型正在拟定本页建议…") : null,
								h("span", { className: "dshs-grow" }),
								visibleConflicts.length > 0
									? h(
											"div",
											{ className: "dshs-row", style: { gap: "6px" } },
											h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", disabled: busy || advising, onClick: requestPageAdvice }, "模型重拟本页"),
											h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy || advising, onClick: doAcceptPage }, "一键执行本页建议（" + visibleConflicts.length + "）"),
											govConflicts.length > CONFLICT_PAGE_SIZE
												? h(
														"div",
														{ className: "dshs-row", style: { gap: "4px" } },
														h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: safeConfPage <= 0, onClick: () => setConflictPage(Math.max(0, safeConfPage - 1)) }, "上一页"),
														h("span", { className: "dshs-sub dshs-mono" }, String(safeConfPage + 1) + "/" + String(maxConfPage + 1)),
														h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: safeConfPage >= maxConfPage, onClick: () => setConflictPage(Math.min(maxConfPage, safeConfPage + 1)) }, "下一页")
													)
												: null
										)
									: null
							),
							govConflicts.length === 0
								? h("div", { className: "dshs-sub", style: { padding: "4px 2px" } }, "未检出待裁决的技能冲突。")
								: null,
							...visibleConflicts.map((c) => {
								const adv = c.advice || { decision: "rule", ruling: (c.suggestion && c.suggestion.note) || "", source: "heuristic" };
								const isDismissAdv = adv.decision === "dismiss";
								const isEditing = editingConfId === c.id;
								return h(
									"div",
									{ key: c.id, className: "dshs-draft-card" },
									h(
										"div",
										{ className: "dshs-card-h" },
										h("span", { className: "dshs-tag is-bad" }, CONFLICT_TYPE_LABEL[c.type] || c.type),
										h("b", { style: { fontSize: "13px" } }, (c.pair || []).join("  ↔  ")),
										h("span", { className: "dshs-grow" }),
										h("span", { className: "dshs-mono", style: { fontSize: "11px", opacity: 0.48 } }, c.id)
									),
									Array.isArray(c.evidence) && c.evidence.length > 0
										? h(
												"div",
												{ className: "dshs-quote-grid" },
												...c.evidence.slice(0, 2).map((ev, i) =>
													h(
														"div",
														{ key: i, className: "dshs-quote-box" },
														ev.skill ? h("div", { className: "dshs-label", style: { marginBottom: "3px" } }, ev.skill) : null,
														h("div", {}, "「" + (ev.quote || "") + "」")
													)
												)
											)
										: null,
									h(
										"div",
										{ className: "dshs-quote-box", style: { display: "flex", flexDirection: "column", gap: "5px" } },
										h(
											"div",
											{ className: "dshs-row", style: { gap: "6px" } },
											h(
												"span",
												{ className: isDismissAdv ? "dshs-tag is-ok" : "dshs-tag is-accent" },
												(c.advisedByModel ? "模型建议：" : advising ? "初步建议（模型分析中）：" : "建议：") + (isDismissAdv ? "误报忽略（职责不冲突）" : "下达边界裁决")
											)
										),
										h("div", { style: { fontSize: "12.5px", lineHeight: "1.55" } }, adv.ruling || (c.suggestion && c.suggestion.note) || "按各自适用场景隔离调用。")
									),
									isEditing
										? h(
												"div",
												{ className: "dshs-row" },
												h("input", {
													className: "dshs-input",
													style: { flex: "1 1 200px", height: "26px" },
													placeholder: "微调裁决口径",
													value: noteOf(c.id),
													onChange: (e) => setNoteFor(c.id, e.target.value)
												}),
												h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => doConflictExecute(c, noteOf(c.id)) }, "按此口径执行"),
												h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", disabled: busy, onClick: () => setEditingConfId(null) }, "取消")
											)
										: h(
												"div",
												{ className: "dshs-row" },
												h(
													"button",
													{ type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => doConflictExecute(c) },
													isDismissAdv ? "执行（按误报忽略）" : "执行（采纳裁决）"
												),
												h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => doConflictSkip(c) }, "不执行"),
												h("span", { className: "dshs-grow" }),
												h(
													"button",
													{
														type: "button",
														className: "dshs-btn dshs-btn-sm dshs-btn-ghost",
														disabled: busy,
														onClick: () => {
															if (!noteOf(c.id)) setNoteFor(c.id, adv.ruling || "");
															setEditingConfId(c.id);
														}
													},
													"微调口径"
												)
											)
								);
							}),
							govLessons.length > 0
								? h(
										"div",
										{ className: "dshs-list" },
										h("div", { className: "dshs-row", style: { marginTop: "4px" } }, h("b", { style: { fontSize: "12.5px" } }, "已沉淀反思教训"), h("span", { className: "dshs-tag" }, String(govLessons.length))),
										...govLessons.slice(0, 12).map((lsn) =>
											h(
												"div",
												{ key: lsn.id, className: "dshs-item is-static", style: { alignItems: "flex-start" } },
												h(
													"div",
													{ className: "dshs-main" },
													h(
														"div",
														{ className: "dshs-name" },
														h("b", {}, lsn.skill),
														h("span", { className: "dshs-tag is-accent" }, "×" + (lsn.count ?? 1)),
														h("span", { className: "dshs-tag is-muted" }, lsn.status || "active")
													),
													(lsn.text || lsn.summary) ? h("div", { className: "dshs-desc", style: { whiteSpace: "normal" } }, lsn.text || lsn.summary) : null
												),
												lsn.status !== "withdrawn"
													? h(
															"div",
															{ className: "dshs-actions" },
															h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost dshs-btn-danger", disabled: busy, onClick: () => doGovDecide(lsn.id, "withdraw", true, "所有者在面板撤回") }, "撤回")
														)
													: null
											)
										)
									)
								: null,
							gov && Array.isArray(gov.reports) && gov.reports.length > 0
								? h(
										"div",
										{ className: "dshs-row", style: { gap: "6px", marginTop: "2px" } },
										h("span", { className: "dshs-label" }, "历史治理报告"),
										...gov.reports.slice(0, 5).map((rep) => {
											const rid = typeof rep === "string" ? rep : rep.roundId || rep.id;
											return h("button", { key: rid, type: "button", className: "dshs-micro-btn dshs-mono", onClick: () => openGovReport(rid) }, rid);
										})
									)
								: null
						)
					: null,
				tab === "optimizer"
					? h(
							"div",
							{ className: "dshs-list", style: { gap: "11px" } },
							h(
								"div",
								{ className: "dshs-status-strip " + (opt && opt.config && opt.config.enabled ? "is-ok" : "") },
								h(
									"label",
									{ className: "dshs-toggle", style: { fontSize: "12.5px", fontWeight: 600 } },
									h("input", {
										type: "checkbox",
										className: "dshs-switch",
										disabled: busy,
										checked: Boolean(opt && opt.config && opt.config.enabled),
										onChange: (e) => toggleOptAuto({ enabled: e.target.checked }, e.target.checked ? "已开启闲时自动优化回路" : "已切换自动优化为手动模式")
									}),
									"闲时自动优化"
								),
								h(
									"label",
									{ className: "dshs-toggle", style: { fontSize: "12px", opacity: 0.88 } },
									h("input", {
										type: "checkbox",
										className: "dshs-switch",
										disabled: busy,
										checked: Boolean(!opt || !opt.config || opt.config.autonomy?.autoApplyLowRisk !== false),
										onChange: (e) => toggleOptAuto({ autoApplyLowRisk: e.target.checked }, e.target.checked ? "低风险润色过门将自动应用并进回归监测" : "全部优化均转为人工提案")
									}),
									"低风险过门自动应用"
								),
								h("span", { className: "dshs-grow" }),
								h("input", {
									className: "dshs-input",
									style: { width: "150px", height: "26px" },
									placeholder: "指定技能（留空自动挑）",
									value: optSkillInput,
									onChange: (e) => setOptSkillInput(e.target.value)
								}),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy || Boolean(opt && opt.schedule && opt.schedule.running), onClick: doOptRun }, "立即跑一轮优化")
							),
							h(
								"div",
								{ className: "dshs-row" },
								h("b", { style: { fontSize: "12.5px" } }, "结构性优化待批提案"),
								h("span", { className: "dshs-tag" }, String(optProposals.length)),
								h("span", { className: "dshs-grow" }),
								optProposals.length > 1
									? h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: doApproveAllOptProposals }, "一键全部批准（" + optProposals.length + "）")
									: null
							),
							optProposals.length === 0
								? h(EmptyState, { icon: "check", title: "暂无待审批的结构性优化提案", sub: "低风险润色过评估门后自动版本化应用并进入回归监测；结构性调整在此一键拍板。" })
								: null,
							...optProposals.map((p) =>
								h(
									"div",
									{ key: p.id, className: "dshs-draft-card" },
									h(
										"div",
										{ className: "dshs-card-h" },
										h("b", { style: { fontSize: "13px" } }, p.skill),
										p.before != null && p.after != null
											? h("span", { className: "dshs-tag is-ok" }, "评测 " + p.before + " → " + p.after)
											: null,
										...(p.kinds || []).map((k) => h("span", { key: k, className: "dshs-tag is-accent" }, k)),
										p.source ? h("span", { className: "dshs-tag is-muted" }, p.source) : null,
										h("span", { className: "dshs-grow" }),
										h("span", { className: "dshs-sub" }, relTime(p.createdAt))
									),
									p.summary ? h("div", { className: "dshs-desc", style: { whiteSpace: "normal" } }, p.summary) : null,
									h(
										"div",
										{ className: "dshs-row" },
										h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => doOptDecide(p.id, "approve") }, "执行（批准应用）"),
										h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => doOptDecide(p.id, "reject") }, "不执行")
									)
								)
							),
							watching.length > 0 || regressed.length > 0
								? h(
										"div",
										{ className: "dshs-card is-inset" },
										h("span", { className: "dshs-label" }, "应用后回归监测与自动回退"),
										...watching.map((w) =>
											h(
												"div",
												{ key: w.skill, className: "dshs-row", style: { fontSize: "12px" } },
												h("span", { className: "dshs-tag is-ok" }, "观察中"),
												h("b", {}, w.skill),
												h("span", { className: "dshs-sub" }, "已复评 " + w.checks + " 轮 · 退化将回退至 " + w.rollbackTo)
											)
										),
										...regressed.map((g, idx) =>
											h(
												"div",
												{ key: g.skill + ":" + idx, className: "dshs-row", style: { fontSize: "12px" } },
												h("span", { className: "dshs-tag is-warn" }, "已自动回滚"),
												h("b", {}, g.skill),
												h("span", { className: "dshs-sub" }, "复评退化，已回滚至 " + g.rolledBackTo + " · " + relTime(g.at))
											)
										)
									)
								: null,
							overridableDiscards.length > 0
								? h(
										"div",
										{ className: "dshs-card is-inset" },
										h(
											"div",
											{ className: "dshs-card-h" },
											h("span", { className: "dshs-label" }, "近期未过评估门但可一键放行的候选（红线项已自动排除）"),
											h("span", { className: "dshs-tag" }, String(overridableDiscards.length))
										),
										...overridableDiscards.map((d) =>
											h(
												"div",
												{ key: d.id, className: "dshs-row", style: { justifyContent: "space-between", fontSize: "12px", gap: "8px" } },
												h(
													"div",
													{ style: { flex: "1 1 auto", minWidth: 0 } },
													h("b", {}, d.skill),
													d.before != null || d.score != null ? h("span", { className: "dshs-tag is-muted", style: { marginLeft: "6px" } }, (d.before ?? "—") + " → " + (d.score ?? "—")) : null,
													h("div", { className: "dshs-sub" }, (d.reasons || []).join("；") || d.id)
												),
												h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => doQuickOverride(d) }, "放行应用")
											)
										)
									)
								: null,
							h(
								"details",
								{ className: "dshs-fold" },
								h("summary", {}, "按 ID 手动放行历史候选（高级可选）"),
								h(
									"div",
									{ className: "dshs-row", style: { marginTop: "8px" } },
									h("input", {
										className: "dshs-input dshs-mono",
										style: { width: "175px" },
										placeholder: "丢弃记录 ID（disc-…）",
										value: overrideId,
										onChange: (e) => setOverrideId(e.target.value)
									}),
									h("input", {
										className: "dshs-input",
										style: { flex: "1 1 220px" },
										placeholder: "放行备注（留空自动填默认理由）",
										value: overrideWhy,
										onChange: (e) => setOverrideWhy(e.target.value)
									}),
									h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: doOverride }, "特批放行")
								)
							),
							opt && Array.isArray(opt.reports) && opt.reports.length > 0
								? h(
										"div",
										{ className: "dshs-row", style: { gap: "6px" } },
										h("span", { className: "dshs-label" }, "最近优化报告"),
										...opt.reports.slice(0, 5).map((rep) => {
											const rid = typeof rep === "string" ? rep : rep.roundId || rep.id;
											return h("button", { key: rid, type: "button", className: "dshs-micro-btn dshs-mono", onClick: () => openOptReport(rid) }, rid);
										})
									)
								: null
						)
					: null,
				tab === "telemetry"
					? h(
							"div",
							{ className: "dshs-list", style: { gap: "8px" } },
							week
								? h(
										"div",
										{ className: "dshs-status-strip" },
										h("span", { className: "dshs-strip-title" }, "滚动 7 天使用统计"),
										h("span", { className: "dshs-strip-meta" }, week.from.slice(0, 10) + " 至 " + week.to.slice(0, 10) + " · 事件总数 " + (tele.events ?? 0))
									)
								: null,
							skillTelemetry.length === 0
								? h(EmptyState, { icon: "box", title: "最近 7 天暂无技能触发记录", sub: "对话中命中并加载的技能会自动统计调用频次与成功率。" })
								: null,
							...skillTelemetry.slice(0, 25).map((row) => {
								const maxTrig = Math.max(1, skillTelemetry[0]?.triggers || 1);
								const pct = Math.min(100, Math.round(((row.triggers || 0) / maxTrig) * 100));
								return h(
									"div",
									{ key: row.skill, className: "dshs-item is-static", style: { padding: "8px 12px" } },
									h(
										"div",
										{ className: "dshs-main" },
										h(
											"div",
											{ className: "dshs-name" },
											h("b", {}, row.skill),
											row.failureRate > 0 ? h("span", { className: "dshs-tag is-warn" }, "失败率 " + (row.failureRate * 100).toFixed(0) + "%") : null
										),
										h("div", { className: "dshs-meta" }, "触发 " + row.triggers + " 次 · 注入 " + (row.injections ?? 0) + " 次 · 最近 " + relTime(row.lastTriggeredAt))
									),
									h(
										"div",
										{ className: "dshs-actions", style: { gap: "10px" } },
										h("span", { className: "dshs-bar", "aria-hidden": "true" }, h("i", { style: { width: pct + "%" } })),
										h("b", { className: "dshs-mono", style: { fontSize: "12px", minWidth: "34px", textAlign: "right" } }, "×" + row.triggers)
									)
								);
							})
						)
					: null
			);
		}
		//#endregion
		//#region src/client/SkillManagerPanel.js
		function SkillManagerPanel() {
			const [skills, setSkills] = React.useState(null);
			const [cwd, setCwd] = React.useState("");
			const [selected, setSelected] = React.useState(null);
			const [draft, setDraft] = React.useState("");
			const [busy, setBusy] = React.useState(false);
			const [msg, setMsg] = React.useState("");
			const [err, setErr] = React.useState("");
			// Grouping view: filter text, grouped vs flat layout, collapsed groups.
			const [page, setPage] = React.useState(0);
			const [pageInput, setPageInput] = React.useState("1");
			const [view, setView] = React.useState("skills");
			// 来源筛选：全部 / 用户自己装的 / 插件自带（只读）
			const [sourceFilter, setSourceFilter] = React.useState("all");
			// 启用状态筛选：全部 / 已启用 / 已停用（与行里那个勾选框同义）
			const [activeFilter, setActiveFilter] = React.useState("all");
			const [trash, setTrash] = React.useState(null);
			const [query, setQuery] = React.useState("");
			// 分类改成筛选维度后，列表固定平铺，不再有分组标题
			const groupView = false;
			const [groupFilter, setGroupFilter] = React.useState("all");
			const [collapsed, setCollapsed] = React.useState({});
			const [conflict, setConflict] = React.useState(null);
			// B7：提取面板第一次展开才挂（放在既有状态之后，不改动前面各个 hook 的顺序）
			const [extractOpened, setExtractOpened] = React.useState(false);
			// 视觉与进化工作台扩展状态（严格排在前 18 个 useState 之后，保持 tests/boot.test.mjs 位置对齐）
			const [editorMode, setEditorMode] = React.useState("edit");
			const [historyOpen, setHistoryOpen] = React.useState(false);
			const [importOpen, setImportOpen] = React.useState(false);
			const [importSource, setImportSource] = React.useState("");
			const [usageMap, setUsageMap] = React.useState({});
			const [evoPending, setEvoPending] = React.useState(0);
			const refresh = React.useCallback(async () => {
				try {
					const result = await api.list();
					setSkills(result.skills ?? []);
					setCwd(result.cwd ?? "");
					setErr("");
				} catch (error) {
					setErr("没法读取技能列表：" + String(error instanceof Error ? error.message : error));
					setSkills((prev) => prev ?? []);
				}
			}, []);
			const refreshSideBadges = React.useCallback(async () => {
				try {
					const [tele, gov, opt] = await Promise.all([
						api.telemetryStats(1).catch(() => null),
						api.governanceStatus().catch(() => null),
						api.optimizerStatus().catch(() => null)
					]);
					if (tele && Array.isArray(tele.weeks) && tele.weeks[0]) {
						const map = {};
						for (const item of tele.weeks[0].skills ?? []) map[item.skill] = item;
						setUsageMap(map);
					}
					const gCount = ((gov && gov.proposals) || []).length + ((gov && gov.conflicts) || []).length;
					const oCount = ((opt && opt.proposals) || []).length;
					setEvoPending(gCount + oCount);
				} catch {
					/* 徽标静默降级 */
				}
			}, []);
			const refreshTrash = React.useCallback(async () => {
				try {
					const result = await api.trashList();
					setTrash(result.batches ?? []);
				} catch (error) {
					setErr("没法读取回收站：" + String(error instanceof Error ? error.message : error));
				}
			}, []);
			React.useEffect(() => {
				refresh();
				refreshSideBadges();
			}, [refresh, refreshSideBadges]);
			React.useEffect(() => {
				if (view === "trash") refreshTrash();
			}, [view, refreshTrash]);
			/** Run one async action with busy/message bookkeeping. */
			const run = async (action) => {
				setBusy(true);
				setMsg("");
				setErr("");
				try {
					return await action();
				} catch (error) {
					setErr("操作失败：" + String(error instanceof Error ? error.message : error));
					return null;
				} finally {
					setBusy(false);
				}
			};
			// 导航序号：离开 / 换技能后，还在路上的旧响应不能再改编辑器
			const navRef = React.useRef(0);
			const open = (skill) => {
				const nav = ++navRef.current;
				run(async () => {
					setConflict(null);
					setHistoryOpen(false);
					const result = await api.get(skill.name);
					if (nav !== navRef.current) return;
					let text = result.skill ? result.skill.content : "";
					const pending = draftToRestore(browserStorage(), skill.name, text, result.skill && result.skill.mtimeMs);
					let restored = false;
					if (pending) {
						if (confirmDiscard(true, pending.stale ? DRAFT_RESTORE_STALE : DRAFT_RESTORE)) {
							text = pending.content;
							restored = true;
						} else clearUnsavedDraft(browserStorage(), skill.name);
					}
					const nextSel = restored && pending.stale && result.skill ? Object.assign({}, result.skill, { mtimeMs: restoredExpectedMtime(pending, result.skill.mtimeMs) }) : result.skill;
					setSelected(nextSel);
					setDraft(text);
					setEditorMode(nextSel && nextSel.editable ? "edit" : "preview");
					setMsg(restored ? (pending.stale ? "已恢复未保存的草稿（磁盘上的文件在那之后改过，保存时会先比对）" : "已恢复未保存的草稿") : "");
				});
			};
			const back = (opts) => {
				const dirtyNow = isDirty(selected, draft, selected && selected.content);
				if (!(opts && opts.skipConfirm) && !confirmDiscard(dirtyNow, UNSAVED_LEAVE)) return;
				if (selected && selected.name) clearUnsavedDraft(browserStorage(), selected.name);
				navRef.current += 1;
				setSelected(null);
				setDraft("");
				setConflict(null);
				setHistoryOpen(false);
				setMsg("");
			};
			const reload = () => {
				if (!selected) return;
				if (!confirmDiscard(isDirty(selected, draft, selected.content), UNSAVED_RELOAD)) return;
				clearUnsavedDraft(browserStorage(), selected.name);
				const nav = navRef.current;
				run(async () => {
					const result = await api.get(selected.name);
					if (nav !== navRef.current) return;
					setSelected(result.skill);
					setDraft(result.skill ? result.skill.content : "");
					setConflict(null);
					setMsg("已从磁盘重新加载");
				});
			};
			const exportOne = () => {
				if (!selected) return;
				run(async () => {
					const result = await api.skillExport(selected.name);
					setMsg("已导出到 " + (result.path ?? ""));
				});
			};
			const doQuickImport = () =>
				run(async () => {
					const src = importSource.trim();
					if (!src) throw new Error("请填写 GitHub 仓库地址或本地 .tar.gz 路径。");
					const r = await api.skillImport(src);
					if (r && r.ok === false) throw new Error(r.message ?? "导入失败");
					setImportSource("");
					setImportOpen(false);
					setMsg(r.changed ? "已导入技能：" + r.name : "技能内容无变化：" + r.name);
					await refresh();
				});
			const save = (overwrite) => {
				if (!selected) return;
				const nav = navRef.current;
				run(async () => {
					try {
						const result = await api.save(selected.name, draft, {
							expectedMtime: selected.mtimeMs,
							overwrite: overwrite === true
						});
						if (nav !== navRef.current) {
							refresh();
							return;
						}
						setConflict(null);
						if (result && result.ok) {
							const next = Object.assign({}, selected, { content: draft });
							if (result.mtimeMs) next.mtimeMs = result.mtimeMs;
							setSelected(next);
							clearUnsavedDraft(browserStorage(), selected.name);
						} else if (result && result.mtimeMs) {
							setSelected(Object.assign({}, selected, { mtimeMs: result.mtimeMs }));
						}
						setMsg(result.ok ? (result.message ?? "已保存。") : ("保存失败：" + (result.message ?? "")));
						refresh();
					} catch (error) {
						if (error && error.code === "SKILL_CHANGED" && nav === navRef.current) {
							setConflict({
								message: error.message,
								current: error.body && typeof error.body.current === "string" ? error.body.current : "",
								mtimeMs: error.body && error.body.mtimeMs,
								diff: Array.isArray(error.body && error.body.diff) ? error.body.diff : []
							});
							return;
						}
						throw error;
					}
				});
			};
			const toggle = (patch) => {
				if (!selected) return;
				// 开关改写的是文件里的 frontmatter。草稿有改动时不许切：草稿还带着旧 frontmatter，
				// 切完再保存就把开关原样写回去了（mtime 是新的，不会报冲突，用户看不出来）。
				if (isDirty(selected, draft, selected.content)) {
					setMsg("有未保存的改动：先保存或放弃，再切换启用状态");
					return;
				}
				const nav = navRef.current;
				run(async () => {
					const result = await api.setPolicy(selected.name, Object.assign({ expectedMtime: selected.mtimeMs }, patch));
					if (!result.ok) return;
					// 把磁盘上的新内容拿回来，基线与草稿一起换；只更新 mtime 的话，下一次保存会用旧正文把开关冲掉
					const fresh = await api.get(selected.name).catch(() => null);
					if (nav !== navRef.current) {
						refresh();
						return;
					}
					if (fresh && fresh.skill) {
						setSelected(fresh.skill);
						setDraft(fresh.skill.content);
					} else {
						const next = Object.assign({}, selected, {
							modelInvocable: result.modelInvocable,
							userInvocable: result.userInvocable
						});
						if (result.mtimeMs) next.mtimeMs = result.mtimeMs;
						setSelected(next);
					}
					setMsg(result.message ?? "已保存。");
					refresh();
				});
			};
			/** 顶部页签切换：正在编辑时先过未保存确认（保留 panel-fixes-audit.test.mjs [7] 结构）。 */
			const switchView = (key) => {
				if (selected) {
					if (!confirmDiscard(isDirty(selected, draft, selected.content), UNSAVED_LEAVE)) return;
					if (selected.name) clearUnsavedDraft(browserStorage(), selected.name);
					setDraft("");
					setConflict(null);
				}
				navRef.current += 1;
				setView(key);
				setSelected(null);
			};
			// 每页条数：419 条一次渲染会把面板拉得很长，分页后滚动条短很多
			const PAGE_SIZE = 7;
			const isBuiltin = (skill) => skill.source === "bundled" || skill.source === "runtime";
			const isEnabled = (skill) => skill.modelInvocable === true && skill.userInvocable === true;
			const counts = React.useMemo(() => {
				const list = skills ?? [];
				const builtin = list.filter(isBuiltin).length;
				const enabled = list.filter(isEnabled).length;
				const byGroup = new Map();
				for (const skill of list) {
					const g = typeof skill.group === "string" && skill.group !== "" ? skill.group : "其他";
					byGroup.set(g, (byGroup.get(g) ?? 0) + 1);
				}
				return { all: list.length, builtin, user: list.length - builtin, enabled, disabled: list.length - enabled, byGroup };
			}, [skills]);
			const filteredSkills = React.useMemo(() => {
				const list = skills ?? [];
				const bySource =
					sourceFilter === "all"
						? list
						: sourceFilter === "builtin"
							? list.filter(isBuiltin)
							: list.filter((skill) => !isBuiltin(skill));
				const byActive =
					activeFilter === "all"
						? bySource
						: activeFilter === "on"
							? bySource.filter(isEnabled)
							: bySource.filter((skill) => !isEnabled(skill));
				const byGroup =
					groupFilter === "all"
						? byActive
						: byActive.filter((skill) =>
								groupFilter === "其他"
									? !(typeof skill.group === "string" && skill.group !== "")
									: skill.group === groupFilter
							);
				const needle = query.trim().toLowerCase();
				if (needle === "") return byGroup;
				return byGroup.filter((skill) =>
					(skill.name + " " + (skill.description || "") + " " + (skill.group || "") + " " + (Array.isArray(skill.tags) ? skill.tags.join(" ") : "") + " " + (skill.whenToUse || "")).toLowerCase().includes(needle)
				);
			}, [skills, query, sourceFilter, activeFilter, groupFilter]);
			const pageCount = Math.max(1, Math.ceil(filteredSkills.length / PAGE_SIZE));
			const currentPage = Math.min(page, pageCount - 1);
			React.useEffect(() => {
				setPageInput(String(currentPage + 1));
			}, [currentPage]);
			const pageSkills = React.useMemo(
				() => filteredSkills.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE),
				[filteredSkills, currentPage]
			);
			const groups = React.useMemo(() => {
				if (!groupView) return [{ key: "__all__", label: "", items: pageSkills }];
				const buckets = new Map();
				for (const skill of pageSkills) {
					const key = typeof skill.group === "string" && skill.group !== "" ? skill.group : "未分组";
					if (!buckets.has(key)) buckets.set(key, []);
					buckets.get(key).push(skill);
				}
				const named = Array.from(buckets.keys())
					.filter((key) => key !== "未分组")
					.sort((a, b) => a.localeCompare(b));
				const order = buckets.has("未分组") ? named.concat(["未分组"]) : named;
				return order.map((key) => ({ key, label: key, items: buckets.get(key) }));
			}, [pageSkills, groupView]);
			const trashOne = (name) =>
				run(async () => {
					await api.trashSkill(name);
					setMsg(name + " 已移入回收站");
					refresh();
					refreshTrash();
				});
			const restoreOne = (batchId, name) =>
				run(async () => {
					await api.restoreTrash(batchId, name);
					setMsg((name ?? "整批") + " 已恢复");
					refreshTrash();
					refresh();
				});
			const purgeOne = (batchId, name) =>
				run(async () => {
					if (typeof window !== "undefined" && typeof window.confirm === "function" && !window.confirm("要彻底删除「" + (name ?? "整批") + "」吗？删了就找不回来了。")) return;
					await api.purgeTrash(batchId, name);
					setMsg((name ?? "整批") + " 已永久删除");
					refreshTrash();
				});
			const editable = Boolean(selected && selected.editable);
			const UNSAVED_LEAVE = "还有没保存的修改，确定离开吗？";
			const UNSAVED_RELOAD = "重新加载会丢掉没保存的修改，继续吗？";
			const isDirty = (skill, text, baseline) => Boolean(skill && skill.editable) && String(text ?? "") !== String(baseline ?? "");
			const confirmDiscard = (dirty, message) => {
				if (!dirty) return true;
				if (typeof window === "undefined" || typeof window.confirm !== "function") return true;
				return window.confirm(message) === true;
			};
			const DRAFT_RESTORE = "有一份未保存的草稿，要恢复吗？";
			const DRAFT_RESTORE_STALE = "有一份未保存的草稿，但磁盘上的文件在那之后被改过。恢复后保存会先和磁盘上的新版本比对（出现冲突提示），不会直接覆盖。要恢复吗？";
			const draftKey = (n) => "dsh-studio.unsaved-draft." + encodeURIComponent(String(n ?? ""));
			const browserStorage = () => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } };
			// · A9：草稿记下基线 mtime（打开时磁盘上的版本），恢复时据此判断磁盘是否在那之后被改过
			const writeUnsavedDraft = (s, n, c, base) => {
				if (!s || !n || typeof s.setItem !== "function") return false;
				const data = { name: n, content: String(c ?? ""), savedAt: Date.now() };
				if (Number.isFinite(base)) data.baseMtimeMs = base;
				try { s.setItem(draftKey(n), JSON.stringify(data)); return true; } catch { return false; }
			};
			const readUnsavedDraft = (s, n) => {
				if (!s || !n || typeof s.getItem !== "function") return null;
				try { const d = JSON.parse(s.getItem(draftKey(n)) || "null"); return d && typeof d.content === "string" ? d : null; } catch { return null; }
			};
			const clearUnsavedDraft = (s, n) => { try { if (s && n && s.removeItem) s.removeItem(draftKey(n)); } catch {} };
			const draftToRestore = (s, n, base, mtime) => {
				const d = readUnsavedDraft(s, n);
				if (!d) return null;
				if (String(d.content) === String(base ?? "")) { clearUnsavedDraft(s, n); return null; }
				if (Number.isFinite(mtime)) d.stale = !Number.isFinite(d.baseMtimeMs) || d.baseMtimeMs !== mtime;
				return d;
			};
			const restoredExpectedMtime = (d, mtime) => (!d || d.stale !== true ? mtime : Number.isFinite(d.baseMtimeMs) ? d.baseMtimeMs : 0);
			const listEmptyKind = (state) => {
				const list = state && state.skills;
				const error = String((state && state.err) || "").trim();
				const q = String((state && state.query) || "").trim();
				const source = (state && state.sourceFilter) || "all";
				const active = (state && state.activeFilter) || "all";
				const group = (state && state.groupFilter) || "all";
				const visible = Number((state && state.visibleCount) || 0);
				const loading = list === null;
				const emptyLib = Array.isArray(list) && list.length === 0;
				const filtered = q !== "" || source !== "all" || active !== "all" || group !== "all";
				if (error !== "" && emptyLib && !filtered) return "load-error";
				if (loading && !filtered) return "loading";
				if (emptyLib && error === "" && !filtered) return "empty";
				if (visible === 0 && filtered) return "filtered";
				return null;
			};
			const listEmptyText = (kind) => {
				if (kind === "loading") return "正在读取技能列表…";
				if (kind === "empty") return "这里还没有技能。";
				if (kind === "filtered") return "没有符合条件的技能。";
				return "";
			};
			const shortcutAction = (event) => {
				if (!event || event.altKey || busy || view !== "skills") return null;
				const key = String(event.key ?? "");
				const meta = event.metaKey === true || event.ctrlKey === true;
				const target = event.target;
				const tag = target && target.tagName;
				const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target && target.isContentEditable);
				const editing = Boolean(selected);
				const canSave = Boolean(selected && selected.editable && draft.trim() !== "");
				if (meta && (key === "s" || key === "S")) return editing ? (canSave ? "save" : "block-save") : null;
				if (key === "Escape") {
					if (editing) return "back";
					if (query.trim() !== "") return "clear-search";
					return null;
				}
				if (key === "/" && !meta && !editing && !inField) return "focus-search";
				return null;
			};
			React.useEffect(() => {
				const onKey = (event) => {
					const action = shortcutAction(event);
					if (!action) return;
					if (action === "back" || action === "clear-search") {
						if (typeof event.stopPropagation === "function") event.stopPropagation();
					}
					if (typeof event.preventDefault === "function") event.preventDefault();
					if (action === "back") {
						if (isDirty(selected, draft, selected && selected.content) && !confirmDiscard(true, UNSAVED_LEAVE)) return;
						back({ skipConfirm: true });
					} else if (action === "save") save(false);
					else if (action === "clear-search") {
						setQuery("");
						setPage(0);
					} else if (action === "focus-search") {
						const el = typeof document !== "undefined" ? document.querySelector(".dshs-search") : null;
						if (el && typeof el.focus === "function") el.focus();
					}
				};
				if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
				window.addEventListener("keydown", onKey, true);
				return () => window.removeEventListener("keydown", onKey, true);
			}, [selected, draft, query, busy, view]);
			const dirtyRef = React.useRef({ dirty: false, name: "", content: "" });
			dirtyRef.current = {
				dirty: isDirty(selected, draft, selected && selected.content),
				name: selected && selected.name,
				content: draft,
				baseMtimeMs: selected && selected.mtimeMs
			};
			React.useEffect(() => {
				if (typeof window === "undefined") return;
				const onUnload = (event) => {
					if (!dirtyRef.current.dirty) return;
					if (typeof event.preventDefault === "function") event.preventDefault();
					event.returnValue = "";
				};
				const flushDraft = () => {
					const snap = dirtyRef.current;
					if (snap && snap.dirty && snap.name) writeUnsavedDraft(browserStorage(), snap.name, snap.content, snap.baseMtimeMs);
				};
				const onHidden = () => {
					if (typeof document !== "undefined" && document.visibilityState === "hidden") flushDraft();
				};
				window.addEventListener("beforeunload", onUnload);
				window.addEventListener("pagehide", flushDraft);
				if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("visibilitychange", onHidden);
				return () => {
					flushDraft();
					window.removeEventListener("beforeunload", onUnload);
					window.removeEventListener("pagehide", flushDraft);
					if (typeof document !== "undefined" && document.removeEventListener) document.removeEventListener("visibilitychange", onHidden);
				};
			}, []);
			const count = skills === null ? "…" : skills.length;
			const invocable = (skills ?? []).filter((x) => x.modelInvocable === true).length;
			const gcount = new Set(
				(skills ?? []).map((x) => x.group).filter((g) => typeof g === "string" && g !== "")
			).size;
			const visibleCount = groups.reduce((n, group) => n + group.items.length, 0);
			const emptyKind = listEmptyKind({
				skills,
				err,
				query,
				sourceFilter,
				activeFilter,
				groupFilter,
				visibleCount
			});
			const clearFilters = () => {
				setQuery("");
				setSourceFilter("all");
				setActiveFilter("all");
				setGroupFilter("all");
				setPage(0);
			};
			const chip = (key, label, n, active, onPick, title) =>
				h(
					"span",
					{
						key,
						role: "button",
						tabIndex: 0,
						title,
						className: "dshs-chip" + (active ? " is-on" : n === 0 ? " is-empty" : ""),
						onClick: onPick,
						onKeyDown: (event) => {
							if (event.key === "Enter" || event.key === " ") {
								event.preventDefault();
								onPick();
							}
						}
					},
					label,
					h("i", {}, String(n))
				);
			const trashCount = trash === null ? null : trash.reduce((n, b) => n + b.entries.length, 0);
			return h(
				"div",
				{ className: "dshs-root" },
				h(
					PanelHeader,
					{
						kind: view === "evolution" ? "evolve" : "skill",
						title: "Skill 工作台",
						sub: cwd ? h("span", { className: "dshs-path", title: cwd, style: { display: "block" } }, cwd) : "对话蒸馏、持续优化与合并治理工作台"
					},
					h(
						"div",
						{ className: "dshs-row", style: { gap: "8px" } },
						selected === null && view === "skills"
							? h(
									"button",
									{
										type: "button",
										className: importOpen ? "dshs-btn dshs-btn-sm is-active" : "dshs-btn dshs-btn-sm",
										onClick: () => setImportOpen(!importOpen)
									},
									"+ 导入技能"
								)
							: null,
						h(
							"div",
							{ className: "dshs-tabs", role: "tablist" },
							...["skills", "trash"].map((key) =>
								h(
									"span",
									{
										key,
										role: "tab",
										tabIndex: 0,
										"aria-selected": view === key,
										className: view === key ? "dshs-chip is-on" : "dshs-chip",
										onClick: () => switchView(key),
										onKeyDown: (event) => {
											if (event.key === "Enter" || event.key === " ") {
												event.preventDefault();
												switchView(key);
											}
										}
									},
									key === "skills" ? "技能" : "回收站" + (trashCount ? " " + trashCount : "")
								)
							),
							h(
								"span",
								{
									key: "evolution",
									role: "tab",
									tabIndex: 0,
									"aria-selected": view === "evolution",
									className: view === "evolution" ? "dshs-chip is-on" : "dshs-chip",
									onClick: () => switchView("evolution"),
									onKeyDown: (event) => {
										if (event.key === "Enter" || event.key === " ") {
											event.preventDefault();
											switchView("evolution");
										}
									}
								},
								"进化与治理",
								evoPending > 0 ? h("i", {}, String(evoPending)) : null
							)
						)
					)
				),
				(err !== "" && emptyKind !== "load-error") || msg !== ""
					? h(ToastBar, {
							msg,
							err: emptyKind !== "load-error" ? err : "",
							onDismiss: () => {
								setMsg("");
								setErr("");
							}
						})
					: null,
				importOpen && selected === null && view === "skills"
					? h(
							"div",
							{ className: "dshs-card is-inset" },
							h(
								"div",
								{ className: "dshs-row" },
								h("span", { className: "dshs-label" }, "导入技能"),
								h("input", {
									className: "dshs-input",
									style: { flex: "1 1 240px" },
									placeholder: "输入 GitHub 仓库地址或本地 .tar.gz 技能包路径",
									value: importSource,
									onChange: (e) => setImportSource(e.target.value),
									onKeyDown: (e) => {
										if (e.key === "Enter") void doQuickImport();
									}
								}),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => void doQuickImport() }, "确认导入"),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost", onClick: () => setImportOpen(false) }, "收起")
							)
						)
					: null,
				selected !== null || view === "evolution"
					? null
					: h(
							"div",
							{ className: "dshs-stats" },
							h(StatCard, { value: count, label: "技能总数", tone: "accent" }),
							h(StatCard, { value: invocable, label: "模型可用", tone: invocable > 0 ? "ok" : undefined }),
							h(StatCard, { value: skills === null ? "…" : counts.disabled, label: "已停用", tone: counts.disabled > 0 ? "warn" : undefined }),
							h(StatCard, { value: gcount, label: "用途分组" })
						),
				selected !== null || view !== "skills"
					? null
					: h(
							"details",
							{
								key: "extract",
								className: "dshs-fold",
								onToggle: (event) => {
									if (event.currentTarget.open) setExtractOpened(true);
								}
							},
							h(
								"summary",
								{ className: "dshs-sum" },
								h(
									"svg",
									{ className: "dshs-chev", width: 10, height: 10, viewBox: "0 0 10 10", "aria-hidden": "true" },
									h("path", { d: "M3 1.5 L7 5 L3 8.5", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" })
								),
								"从对话里提取技能",
								h("span", { className: "dshs-sub", style: { fontWeight: 400 } }, "自动判断、蒸馏过门与合并提案设置")
							),
							extractOpened ? h("div", { style: { marginTop: "10px" } }, h(ExtractorPanel, {})) : null
						),
				view === "trash" || view === "evolution" || selected !== null
					? null
					: h(
							"div",
							{ className: "dshs-card is-toolbar" },
							h(
								"div",
								{ className: "dshs-row", style: { flexWrap: "nowrap" } },
								h("input", {
									key: "q",
									type: "search",
									className: "dshs-search",
									style: { flex: "1 1 auto" },
									placeholder: "搜索名称、说明或标签（按 / 聚焦）",
									value: query,
									onChange: (event) => {
										setQuery(event.target.value);
										setPage(0);
									}
								}),
								query.trim() !== "" || sourceFilter !== "all" || activeFilter !== "all" || groupFilter !== "all"
									? h("button", { key: "clr", type: "button", className: "dshs-btn dshs-btn-ghost", onClick: clearFilters }, "重置筛选")
									: null,
								h("button", { key: "r", className: "dshs-btn", onClick: () => { refresh(); refreshSideBadges(); }, disabled: busy }, "刷新")
							),
							h(
								"div",
								{ className: "dshs-track" },
								h("span", { className: "dshs-label" }, "来源"),
								...[
									["all", "全部", counts.all, "全部技能"],
									["user", "用户", counts.user, "我安装的"],
									["builtin", "内置", counts.builtin, "插件自带，只能看"]
								].map(([key, label, n, title]) =>
									chip(key, label, n, sourceFilter === key, () => {
										setSourceFilter(key);
										setPage(0);
									}, title)
								),
								h("span", { className: "dshs-sep" }),
								h("span", { className: "dshs-label" }, "状态"),
								...[
									["on", "已启用", counts.enabled, "模型和你都可以用（再点一次取消）"],
									["off", "已停用", counts.disabled, "目前不能完整使用（再点一次取消）"]
								].map(([key, label, n, title]) =>
									chip(key, label, n, activeFilter === key, () => {
										setActiveFilter(activeFilter === key ? "all" : key);
										setPage(0);
									}, title)
								)
							),
							h(
								"div",
								{ className: "dshs-track" },
								h("span", { className: "dshs-label" }, "分类"),
								...[
									["逆向分析", "逆向"],
									["安全测试", "安全"],
									["代码工程", "代码"],
									["文档写作", "文档"],
									["环境运维", "运维"],
									["数据检索", "数据"],
									["流程协作", "流程"],
									["其他", "其他"]
								].map(([key, label]) =>
									chip(key, label, counts.byGroup.get(key) ?? 0, groupFilter === key, () => {
										setGroupFilter(groupFilter === key ? "all" : key);
										setPage(0);
									}, key)
								)
							)
						),
				selected === null && view === "evolution"
					? h(EvolutionPanel, {
							onSkillsChanged: () => {
								refresh();
								refreshSideBadges();
							}
						})
					: selected === null && view === "trash"
						? h(SkillTrashPanel, { trash, busy, onRestore: restoreOne, onPurge: purgeOne })
						: selected === null
							? h(
									"div",
									{ className: "dshs-list" },
									emptyKind === "load-error"
										? h(Note, { tone: "err", key: "load-err" }, err + " 点上面的「刷新」再试一次。")
										: emptyKind === "filtered"
											? h(EmptyState, {
													key: "none",
													icon: "search",
													title: "没有符合条件的技能。",
													sub: "可以尝试缩短搜索关键词或清除上方的筛选胶囊。",
													action: h("button", { type: "button", className: "dshs-btn dshs-btn-sm", onClick: clearFilters }, "清除筛选")
												})
											: emptyKind === "loading" || emptyKind === "empty"
												? h(EmptyState, { key: "empty", icon: "box", title: listEmptyText(emptyKind) })
												: null,
									...groups.map((group) =>
										h(
											"div",
											{ key: group.key, className: "dshs-list" },
											groupView && group.key !== "未分组"
												? h(GroupHeader, {
														key: "header",
														label: group.label,
														count: group.items.length,
														open: collapsed[group.key] !== true,
														hint: group.key === "未分组" ? "未分类" : null,
														onToggle: () =>
															setCollapsed((prev) =>
																Object.assign({}, prev, { [group.key]: prev[group.key] !== true })
															)
													})
												: null,
											!groupView || collapsed[group.key] !== true
												? group.items.map((skill) =>
														h(SkillRow, {
															key: skill.name,
															skill,
															usage: usageMap[skill.name],
															showGroup: !groupView,
															selected: false,
															onDelete: (row) => trashOne(row.name),
															onSelect: () => open(skill),
															onToggle: (patch) => {
																run(async () => {
																	const result = await api.setPolicy(skill.name, patch);
																	if (!result.ok) return;
																	setMsg(result.message ?? "已保存。");
																	refresh();
																});
															}
														})
													)
												: null
										)
									),
									filteredSkills.length > PAGE_SIZE
										? h(
												"div",
												{ className: "dshs-pager" },
												h("button", { className: "dshs-btn dshs-btn-sm", disabled: currentPage === 0, onClick: () => setPage(currentPage - 1) }, "‹ 上一页"),
												h("input", {
													type: "text",
													title: "输入页码后按回车",
													className: "dshs-input dshs-num",
													style: { width: "44px", height: "26px" },
													value: pageInput,
													onChange: (event) => setPageInput(event.target.value.replace(/[^0-9]/g, "")),
													onKeyDown: (event) => {
														if (event.key !== "Enter") return;
														const n = Number(pageInput);
														if (Number.isFinite(n) && n >= 1) setPage(Math.min(n - 1, pageCount - 1));
													},
													onBlur: () => setPageInput(String(currentPage + 1))
												}),
												h("span", { style: { opacity: 0.62 } }, "/ " + pageCount + " 页 · 共 " + filteredSkills.length + " 个"),
												h("button", { className: "dshs-btn dshs-btn-sm", disabled: currentPage >= pageCount - 1, onClick: () => setPage(currentPage + 1) }, "下一页 ›")
											)
										: null
								)
							: h(
									"div",
									{ className: "dshs-editor-frame" },
									h(
										"div",
										{ className: "dshs-editor-top" },
										h(
											"button",
											{ className: "dshs-btn dshs-btn-sm", onClick: back, disabled: busy, title: "Esc" },
											"← 返回列表"
										),
										h("b", { style: { fontSize: "14px", wordBreak: "break-all" } }, selected.name),
										h(InvBadge, { ok: editable, key: "e" }, editable ? "可编辑" : "只读"),
										h("span", { className: "dshs-tag is-muted" }, sourceLabel(selected.source) + " · " + selected.provider),
										isDirty(selected, draft, selected.content) ? h("span", { className: "dshs-tag is-warn" }, "● 未保存") : null,
										h("span", { className: "dshs-grow" }),
										h(Seg, {
											small: true,
											value: editorMode,
											options: editable
												? [
														["edit", "源码编辑", "直接编辑 SKILL.md"],
														["preview", "排版预览", "预览渲染后的文档结构"]
													]
												: [
														["preview", "排版预览", "结构化阅读技能内容"],
														["edit", "查看源码", "查看原始 SKILL.md"]
													],
											onChange: setEditorMode
										}),
										editable
											? h(
													"button",
													{
														type: "button",
														className: historyOpen ? "dshs-btn dshs-btn-sm is-active" : "dshs-btn dshs-btn-sm",
														onClick: () => setHistoryOpen(!historyOpen)
													},
													"版本历史"
												)
											: null,
										selected.path
											? h(
													"button",
													{ className: "dshs-btn dshs-btn-sm", title: "打包到 ~/.dsh/dsh-studio/exports/", onClick: () => exportOne(), disabled: busy },
													"导出"
												)
											: null
									),
									h(
										"div",
										{ className: "dshs-editor-sub" },
										h(PolicyRow, { skill: selected, disabled: !editable || busy, onToggle: toggle }),
										h("span", { className: "dshs-grow" }),
										h("span", { className: "dshs-path", title: selected.path || "" }, selected.path || "（运行时虚拟提供，无本地文件）")
									),
									h(
										"div",
										{ className: "dshs-editor-body" },
										selected.nested
											? h(Note, { tone: "warn" }, "这是套在「" + (selected.parent ?? "子目录") + "」里的技能。默认不会自动加载，需要的话请把它移到技能目录的顶层。")
											: null,
										historyOpen
											? h(SkillHistoryDrawer, {
													skillName: selected.name,
													disabled: busy,
													onClose: () => setHistoryOpen(false),
													onRolledBack: async (verId) => {
														clearUnsavedDraft(browserStorage(), selected.name);
														const fresh = await api.get(selected.name).catch(() => null);
														if (fresh && fresh.skill) {
															setSelected(fresh.skill);
															setDraft(fresh.skill.content);
														} else {
															setSelected(null);
															setDraft("");
															setHistoryOpen(false);
														}
														setMsg("已回滚到版本 " + verId);
														refresh();
													}
												})
											: null,
										editable
											? h(
													"div",
													{ style: { display: "flex", flexDirection: "column", gap: "9px" } },
													editorMode === "preview"
														? h(MarkdownPreview, { text: draft })
														: h("textarea", {
																className: "dshs-code",
																value: draft,
																// 保存 / 切开关途中输入的字会被随后的回填冲掉，所以这段时间不收输入
																readOnly: busy,
																spellCheck: false,
																onChange: (event) => setDraft(event.target.value)
															}),
													conflict
														? h(
																"div",
																{ style: { display: "flex", flexDirection: "column", gap: "8px" } },
																h(Note, { tone: "err" }, conflict.message),
																h(ConflictDiff, { rows: conflict.diff }),
																h(
																	"div",
																	{ className: "dshs-row" },
																	h("button", { className: "dshs-btn", onClick: reload, disabled: busy }, "重新加载"),
																	h("button", { className: "dshs-btn dshs-btn-pri", onClick: () => save(true), disabled: busy || draft.trim() === "" }, "覆盖保存")
																)
															)
														: null,
													h(
														"div",
														{ className: "dshs-row" },
														h(
															"button",
															{ className: "dshs-btn dshs-btn-pri", onClick: () => save(false), disabled: busy || draft.trim() === "", title: "Ctrl/Cmd+S" },
															"保存"
														),
														h("button", { className: "dshs-btn", onClick: reload, disabled: busy }, "重新加载"),
														h("span", { className: "dshs-sub" }, "保存后即时生效 · 支持 Ctrl/Cmd+S 快捷键；frontmatter 里的 name 须与目录名一致。")
													)
												)
											: h(
													"div",
													{ style: { display: "flex", flexDirection: "column", gap: "8px" } },
													h(Note, { tone: "info" }, "内置只读技能，可在此结构化阅读或切换右上角「查看源码」复制正文。"),
													editorMode === "preview"
														? h(MarkdownPreview, { text: draft })
														: h("textarea", { className: "dshs-code", value: draft, readOnly: true, spellCheck: false })
												)
									)
								)
			);
		}
		//#endregion
		//#region src/client/index.js
		/** Required services. */
		const inject = ["slots"];
		/**
		 * Register the Skill 管理器 settings page.
		 * @param ctx - client root context.
		 */
		function apply(ctx) {
			try {
				ctx.slots.inject("settings.section", () =>
					ctx.slots.register(
						{
							name: "settings.section",
							id: "skill-manager",
							order: 300,
							label: () => "Skill 工作台"
						},
						SkillManagerPanel
					)
				);
			} catch (error) {
				console.warn("[dsh-studio] settings panel registration failed:", error);
			}
			try {
				ctx.slots.inject("settings.section", () =>
					ctx.slots.register(
						{
							name: "settings.section",
							id: "skill-mcp",
							order: 301,
							label: () => "MCP 服务器"
						},
						McpPanel
					)
				);
			} catch (error) {
				console.warn("[dsh-studio] MCP panel registration failed:", error);
			}
			try {
				ctx.slots.inject("settings.section", () =>
					ctx.slots.register(
						{
							name: "settings.section",
							id: "skill-snapshot",
							order: 302,
							label: () => "配置快照"
						},
						SnapshotPanel
					)
				);
			} catch (error) {
				console.warn("[dsh-studio] snapshot panel registration failed:", error);
			}
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
