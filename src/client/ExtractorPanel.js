import * as React from "react";
import { api, h, Note } from "./ui-base.js";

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

	const load = React.useCallback(async () => {
		try {
			const v = await api.extractStatus();
			setView(v);
			setEnabled(v.enabled !== false);
			setIntervalMinutes(String(v.intervalMinutes ?? "1440"));
			setWindowDays(String(v.windowDays ?? "7"));
			setMaxCandidatesPerRun(String(v.maxCandidatesPerRun ?? "3"));
			setSkillLanguage(v.skillLanguage || "zh");
			setLlmBaseUrl(v.llmBaseUrl || "");
			setModelChoice(v.provider && v.model ? v.provider + MODEL_SEP + v.model : "");
			setMirrorDir(v.mirrorDir || "");
			setAgentSkillDir(v.agentSkillDir || "");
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
			const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(draft);
			let name = "";
			let description = "";
			if (m) {
				const n = /^name\s*:\s*(.+)$/m.exec(m[1]);
				const d = /^description\s*:\s*(.+)$/m.exec(m[1]);
				if (n) name = n[1].trim();
				if (d) description = d[1].trim();
			}
			const body = m ? draft.slice(m[0].length).trim() : draft.trim();
			if (!name) {
				setErr("草稿里没有名称，没法保存。");
				return null;
			}
			const r = await api.extractCandidate(editingId, {
				name: name.replace(/\s+/g, "-").toLowerCase(),
				description,
				body
			});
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

export { ExtractorPanel };
