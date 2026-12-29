import * as React from "react";
import { api, EmptyState, h, MarkdownPreview, Note, PanelHeader, relTime, Seg, StatCard, ToastBar } from "./ui-base.js";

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

export { SnapshotPanel };
