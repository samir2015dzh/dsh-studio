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
		if (g && g.__err && o && o.__err) setErr("读取进化与治理状态失败：" + g.__err);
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
	const watching = (opt && opt.regression && opt.regression.watching) || [];
	const regressed = (opt && opt.regression && opt.regression.recent) || [];
	const week = tele && Array.isArray(tele.weeks) ? tele.weeks[0] : null;
	const skillTelemetry = (week && week.skills) || [];
	const totalTriggers = skillTelemetry.reduce((sum, item) => sum + (item.triggers || 0), 0);

	const doGovDecide = (id, decision, requireReason) =>
		run(async () => {
			const reason = noteOf(id).trim();
			if (requireReason && reason === "") throw new Error("该操作必须填写裁决或撤回说明。");
			await api.governanceDecide(id, decision, reason || undefined);
			setNoteFor(id, "");
			setMsg("治理处理已完成（" + id + "）");
			await loadAll();
			if (typeof onSkillsChanged === "function") onSkillsChanged();
		});

	const doGovRun = () =>
		run(async () => {
			const r = await api.governanceRun();
			if (r && r.markdown) setReportView({ title: "治理巡检报告 · " + (r.roundId || "最新"), markdown: r.markdown });
			setMsg("治理巡检已完成：" + (r.status || "ok"));
			await loadAll();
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
			if (r && r.markdown) setReportView({ title: "优化轮次报告 · " + (r.roundId || "最新"), markdown: r.markdown, discards: r.discards });
			setMsg("优化轮次结束：" + (r.status || "completed"));
			await loadAll();
			if (typeof onSkillsChanged === "function") onSkillsChanged();
		});

	const doOverride = () =>
		run(async () => {
			const id = overrideId.trim();
			const why = overrideWhy.trim();
			if (!id) throw new Error("请填写未过门候选的丢弃记录 ID（如 disc-…）。");
			if (!why) throw new Error("点名特批放行必须填写放行理由。");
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
				discards: r && Array.isArray(r.skills) ? r.skills.filter((s) => s.discardId) : []
			});
		});

	return h(
		"div",
		{ className: "dshs-list", style: { gap: "12px" } },
		h(
			"div",
			{ className: "dshs-stats" },
			h(StatCard, { value: govProposals.length + optProposals.length, label: "待批提案", tone: govProposals.length + optProposals.length > 0 ? "warn" : "accent" }),
			h(StatCard, { value: govConflicts.length, label: "待裁冲突", tone: govConflicts.length > 0 ? "bad" : undefined }),
			h(StatCard, { value: watching.length, label: "回归监测中", tone: watching.length > 0 ? "ok" : undefined }),
			h(StatCard, { value: totalTriggers, label: "7日技能触发" })
		),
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
						h("span", { className: "dshs-strip-title" }, "技能库治理 · " + (gov && gov.config && gov.config.enabled ? "闲时自动已开启" : "手动模式（默认关）")),
						gov && gov.config && gov.config.idleWindow
							? h("span", { className: "dshs-strip-meta" }, "窗口 " + gov.config.idleWindow.start + "–" + gov.config.idleWindow.end + (gov.schedule && gov.schedule.lastRoundId ? " · 上轮 " + gov.schedule.lastRoundId : ""))
							: null,
						h("span", { className: "dshs-grow" }),
						h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: doGovRun }, "运行一轮治理巡检")
					),
					h("div", { className: "dshs-row" }, h("b", { style: { fontSize: "12.5px" } }, "待批合并与教训提案"), h("span", { className: "dshs-tag" }, String(govProposals.length))),
					govProposals.length === 0
						? h(EmptyState, { icon: "check", title: "当前没有待审批的治理提案", sub: "相似技能合并稿与反思教训补丁通过评估门后会呈现在此处供你拍板。" })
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
								h("input", {
									className: "dshs-input",
									style: { flex: "1 1 200px", height: "26px" },
									placeholder: "审批备注（可选，写入版本记录）",
									value: noteOf(p.id),
									onChange: (e) => setNoteFor(p.id, e.target.value)
								}),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => doGovDecide(p.id, "approve", false) }, "批准写入"),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost dshs-btn-danger", disabled: busy, onClick: () => doGovDecide(p.id, "reject", false) }, "拒绝")
							)
						)
					),
					h("div", { className: "dshs-row", style: { marginTop: "4px" } }, h("b", { style: { fontSize: "12.5px" } }, "指令冲突与重叠告警"), h("span", { className: "dshs-tag" }, String(govConflicts.length))),
					govConflicts.length === 0
						? h("div", { className: "dshs-sub", style: { padding: "4px 2px" } }, "未检出待裁决的技能冲突。")
						: null,
					...govConflicts.map((c) =>
						h(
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
							c.suggestion && c.suggestion.note ? h("div", { className: "dshs-meta" }, "建议：" + c.suggestion.note) : null,
							h(
								"div",
								{ className: "dshs-row" },
								h("input", {
									className: "dshs-input",
									style: { flex: "1 1 200px", height: "26px" },
									placeholder: "裁决口径（点「下达裁决」时必填，将沉淀为教训来源）",
									value: noteOf(c.id),
									onChange: (e) => setNoteFor(c.id, e.target.value)
								}),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => doGovDecide(c.id, "rule", true) }, "下达裁决"),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm", disabled: busy, onClick: () => doGovDecide(c.id, "dismiss", false) }, "标为误报")
							)
						)
					),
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
											lsn.summary ? h("div", { className: "dshs-desc", style: { whiteSpace: "normal" } }, lsn.summary) : null
										),
										lsn.status !== "withdrawn"
											? h(
													"div",
													{ className: "dshs-actions" },
													h("input", {
														className: "dshs-input",
														style: { width: "130px", height: "26px" },
														placeholder: "撤回原因（必填）",
														value: noteOf(lsn.id),
														onChange: (e) => setNoteFor(lsn.id, e.target.value)
													}),
													h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost dshs-btn-danger", disabled: busy, onClick: () => doGovDecide(lsn.id, "withdraw", true) }, "撤回")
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
						h("span", { className: "dshs-strip-title" }, "Darwin 自动优化回路 · " + (opt && opt.config && opt.config.enabled ? "闲时自动已开启" : "手动模式（默认关）")),
						opt && opt.config
							? h(
									"span",
									{ className: "dshs-strip-meta" },
									"评估门 Δ≥" + (opt.config.gate?.minDelta ?? 0) + " · 低风险自动应用：" + (opt.config.autonomy?.autoApplyLowRisk ? "开" : "关")
								)
							: null,
						h("span", { className: "dshs-grow" }),
						h("input", {
							className: "dshs-input",
							style: { width: "160px", height: "26px" },
							placeholder: "指定技能名（留空按遥测挑）",
							value: optSkillInput,
							onChange: (e) => setOptSkillInput(e.target.value)
						}),
						h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy || Boolean(opt && opt.schedule && opt.schedule.running), onClick: doOptRun }, "手动跑一轮优化")
					),
					h("div", { className: "dshs-row" }, h("b", { style: { fontSize: "12.5px" } }, "结构性优化待批提案"), h("span", { className: "dshs-tag" }, String(optProposals.length))),
					optProposals.length === 0
						? h(EmptyState, { icon: "check", title: "暂无待审批的结构性优化提案", sub: "低风险润色过评估门后自动版本化应用并进入回归监测；结构性调整在此等候你审批。" })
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
								h("input", {
									className: "dshs-input",
									style: { flex: "1 1 200px", height: "26px" },
									placeholder: "审批备注（可选）",
									value: noteOf(p.id),
									onChange: (e) => setNoteFor(p.id, e.target.value)
								}),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-pri", disabled: busy, onClick: () => doOptDecide(p.id, "approve") }, "批准应用"),
								h("button", { type: "button", className: "dshs-btn dshs-btn-sm dshs-btn-ghost dshs-btn-danger", disabled: busy, onClick: () => doOptDecide(p.id, "reject") }, "拒绝")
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
					h(
						"div",
						{ className: "dshs-card is-inset" },
						h(
							"div",
							{ className: "dshs-card-h" },
							h("span", { className: "dshs-label" }, "所有者点名放行未过门候选（仅面板开放 · 红线项不可放行）")
						),
						h(
							"div",
							{ className: "dshs-row" },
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
								placeholder: "放行理由（必填，记入版本史与 overrides 账本）",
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
