import * as React from "react";
import { api, EmptyState, h, Note, PanelHeader, relTime, Seg, StatCard, ToastBar } from "./ui-base.js";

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

export { McpPanel };
