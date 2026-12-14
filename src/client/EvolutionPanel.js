import * as React from "react";
import { api, EmptyState, h, MarkdownPreview, Note, relTime, Seg, StatCard } from "./ui-base.js";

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
		let cancelled = false;
		setAdvising(true);
		api
			.governanceAdvise(visibleMissingIds, { limit: CONFLICT_PAGE_SIZE })
			.then(() => api.governanceStatus())
			.then((freshGov) => {
				if (!cancelled && freshGov && !freshGov.__err) setGov(freshGov);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setAdvising(false);
			});
		return () => {
			cancelled = true;
		};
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

export { EvolutionPanel };
