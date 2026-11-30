import * as React from "react";
import { api, EmptyState, h, Note, relTime } from "./ui-base.js";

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

export { ConflictDiff, SkillHistoryDrawer, SkillTrashPanel };
