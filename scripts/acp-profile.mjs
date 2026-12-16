#!/usr/bin/env node
/**
 * 让 ACP profile（`dsh --profile acp` 会话）也加载 dsh-studio，从而能用 studio 注册表里的 MCP。
 *
 *   node scripts/acp-profile.mjs             # 只检查（默认，不写任何文件）
 *   node scripts/acp-profile.mjs --apply     # 照 Desktop 的装法装进 ACP profile
 *   node scripts/acp-profile.mjs --remove    # 撤销：只拿掉本脚本加的 bundles / dependencies / node_modules 链接
 *
 * 可选：
 *   --profile <name>          目标 profile，默认 acp（用 acp 模板自建的 profile 也可以指名）
 *   --source <dir>            dsh-studio 代码目录；默认取 Desktop profile 的 node_modules/dsh-studio 实际指向
 *   --dependency <spec>       写进 package.json 的依赖串；默认抄 Desktop profile 里 dsh-studio 那一项
 *   --json                    输出 JSON
 * 环境变量 DSH_HOME 指定 Harness 家目录（默认 ~/.dsh）。
 *
 * --apply 只做四件事，改之前把要改的文件备份成 <文件>.dsh-studio-bak-<时间>：
 *   1. package.json 的 dependencies 里加 dsh-studio（与 Desktop 同一个依赖串）；
 *   2. package.json 的 dsh.profile.bundles 末尾追加 dsh-studio；
 *   3. node_modules/dsh-studio 建链接（Windows 用目录联接 junction）指向同一份代码；
 *   4. profile 的 cordis.patch.yml 末尾追加一个带标记注释的覆盖块，关掉完整插件那一行（skill-manager）——
 *      ACP 没有 webServer，它只会 PENDING，每次启动在 stderr 报一条「did not activate」。
 * 不跑 pnpm、不碰 Desktop profile。改完对新起的 ACP 会话生效（已在跑的不变）。
 *
 * 退出码：0 已就绪 / 已完成；1 未就绪（检查模式）或执行失败；2 参数错误。
 */
import { copyFile, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import {
	ACP_PROFILE,
	DESKTOP_PROFILE,
	STUDIO_PACKAGE,
	acpStudioReport,
	dshHomeOf,
	profileDirOf,
	profileStudioStatus,
	withFullRowDisabled,
	withFullRowRestored,
	withStudioInstalled,
	withStudioRemoved
} from "../lib/acp-profile.js";

function parseArgs(argv) {
	const out = { mode: "check", profile: ACP_PROFILE, source: null, dependency: null, json: false };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		const value = () => {
			const v = argv[i + 1];
			if (v === undefined || v.startsWith("--")) throw new Error(`${arg} 需要一个值`);
			i += 1;
			return v;
		};
		if (arg === "--apply") out.mode = "apply";
		else if (arg === "--remove") out.mode = "remove";
		else if (arg === "--check") out.mode = "check";
		else if (arg === "--json") out.json = true;
		else if (arg === "--profile") out.profile = value();
		else if (arg === "--source") out.source = resolve(value());
		else if (arg === "--dependency") out.dependency = value();
		else if (arg === "-h" || arg === "--help") out.mode = "help";
		else throw new Error(`不认识的参数：${arg}`);
	}
	if (out.profile.toLowerCase() === DESKTOP_PROFILE) throw new Error("desktop profile 由 Electron 管理，本脚本不改它");
	return out;
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");

async function readManifest(dir) {
	return JSON.parse((await readFile(join(dir, "package.json"), "utf8")).replace(/^﻿/, ""));
}

async function writeManifest(dir, manifest) {
	return writeWithBackup(join(dir, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
}

/** 先备份再写；文件原本不存在就不备份（返回 null）。 */
async function writeWithBackup(file, text) {
	let backup = `${file}.dsh-studio-bak-${stamp()}`;
	try {
		await copyFile(file, backup);
	} catch (error) {
		if (error?.code !== "ENOENT") throw error;
		backup = null;
	}
	await writeFile(file, text, "utf8");
	return backup;
}

async function readText(file) {
	try {
		return await readFile(file, "utf8");
	} catch (error) {
		if (error?.code === "ENOENT") return "";
		throw error;
	}
}

function printReport(report, profile) {
	const { acp, desktop } = report;
	const mark = (ok) => (ok ? "✓" : "✗");
	console.log(`DSH_HOME 下的 profile「${profile}」：${acp.dir}`);
	console.log(`  ${mark(acp.exists)} profile 已初始化`);
	console.log(`  ${mark(acp.inBundles)} dsh.profile.bundles 含 ${STUDIO_PACKAGE}（现为：${acp.bundles.join(", ") || "空"}）`);
	console.log(`  ${mark(acp.resolved !== null)} node_modules/${STUDIO_PACKAGE} 可解析${acp.resolved ? `（→ ${acp.resolved}）` : ""}`);
	console.log(`  ${mark(!acp.surfaceDisabled)} MCP 面（skill-manager-mcp）未被 profile 层禁用`);
	console.log(`  ${acp.fullRowDisabled ? "✓" : "·"} 完整插件（skill-manager，需要 webServer）已在 profile 层关掉${acp.fullRowDisabled ? "" : "（没关也能用，只是每次启动 stderr 多一条 pending 提示）"}`);
	console.log(`Desktop profile：${desktop.resolved ? `${STUDIO_PACKAGE} → ${desktop.resolved}` : `没找到 ${STUDIO_PACKAGE}`}${desktop.dependency ? `（依赖串 ${desktop.dependency}）` : ""}`);
	if (report.sameCode === true) console.log("  ✓ 与 ACP 解析到同一份代码");
	for (const p of report.problems) console.log(`问题：${p}`);
	for (const n of report.next) console.log(`下一步：${n}`);
	console.log(acp.ready ? "结论：已就绪——新派的 ACP 会话会挂出 mcp_list / mcp_load / mcp_call / mcp_verify。" : "结论：未就绪。");
}

async function apply(dshHome, opts) {
	const dir = profileDirOf(dshHome, opts.profile);
	const report = await acpStudioReport(dshHome, { acpProfile: opts.profile });
	if (!report.acp.exists) throw new Error(`${report.problems[0]}；${report.next[0]}`);
	const source = opts.source !== null ? await realpath(opts.source).catch(() => opts.source) : report.desktop.resolved;
	if (source === null) throw new Error(`Desktop profile 里找不到 ${STUDIO_PACKAGE}，请用 --source <dsh-studio 代码目录> 指定`);
	const pkg = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
	if (pkg?.name !== STUDIO_PACKAGE) throw new Error(`${source} 不是 ${STUDIO_PACKAGE} 的代码目录（package.json name=${pkg?.name}）`);
	const dependency = opts.dependency ?? report.desktop.dependency ?? `link:${source.replace(/\\/g, "/")}`;
	const actions = [];

	const { manifest, changed } = withStudioInstalled(await readManifest(dir), dependency);
	if (changed) actions.push(`package.json 已更新（备份 ${await writeManifest(dir, manifest)}）`);

	const linkPath = join(dir, "node_modules", STUDIO_PACKAGE);
	if (report.acp.resolved !== null && report.acp.resolved !== source) {
		if (!report.acp.linked) throw new Error(`${linkPath} 已是一份独立安装（不是链接），指向 ${report.acp.resolved}；请先手动处理再重试`);
		await rm(linkPath, { force: true, recursive: false });
		actions.push(`旧链接 ${linkPath} → ${report.acp.resolved} 已移除`);
	}
	if (report.acp.resolved !== source) {
		await mkdir(join(dir, "node_modules"), { recursive: true });
		await symlink(source, linkPath, process.platform === "win32" ? "junction" : "dir");
		actions.push(`已建链接 ${linkPath} → ${source}`);
	}

	const patchFile = join(dir, "cordis.patch.yml");
	const override = withFullRowDisabled(await readText(patchFile));
	if (override.changed) {
		const backup = await writeWithBackup(patchFile, override.text);
		actions.push(`cordis.patch.yml 已追加覆盖块，关掉完整插件那一行${backup ? `（备份 ${backup}）` : ""}`);
	} else if (override.conflict) {
		actions.push("cordis.patch.yml 里已有你自己写的 `- id: skill-manager` 块，未改动；MCP 面照常可用，只是启动时 stderr 可能多一条 pending 提示");
	}
	return { actions, status: await profileStudioStatus(dshHome, opts.profile) };
}

async function remove(dshHome, opts) {
	const dir = profileDirOf(dshHome, opts.profile);
	const status = await profileStudioStatus(dshHome, opts.profile);
	const actions = [];
	if (!status.exists) return { actions, status };
	const { manifest, changed } = withStudioRemoved(await readManifest(dir));
	if (changed) actions.push(`package.json 已更新（备份 ${await writeManifest(dir, manifest)}）`);
	const patchFile = join(dir, "cordis.patch.yml");
	const restored = withFullRowRestored(await readText(patchFile));
	if (restored.changed) actions.push(`cordis.patch.yml 已删掉本脚本加的覆盖块（备份 ${await writeWithBackup(patchFile, restored.text)}）`);
	if (status.linked) {
		// 只删链接本身（recursive:false），绝不顺着链接删到 dsh-studio 代码目录
		await rm(join(dir, "node_modules", STUDIO_PACKAGE), { force: true, recursive: false });
		actions.push(`已移除链接 node_modules/${STUDIO_PACKAGE}`);
	} else if (status.resolved !== null) {
		actions.push(`node_modules/${STUDIO_PACKAGE} 不是链接，未删除（bundles 已拿掉，不再加载）`);
	}
	return { actions, status: await profileStudioStatus(dshHome, opts.profile) };
}

async function main() {
	let opts;
	try {
		opts = parseArgs(process.argv.slice(2));
	} catch (error) {
		console.error(String(error instanceof Error ? error.message : error));
		return 2;
	}
	if (opts.mode === "help") {
		console.log("用法：node scripts/acp-profile.mjs [--apply | --remove] [--profile acp] [--source <dir>] [--dependency <spec>] [--json]");
		return 0;
	}
	const dshHome = dshHomeOf();
	if (opts.mode === "check") {
		const report = await acpStudioReport(dshHome, { acpProfile: opts.profile });
		if (opts.json) console.log(JSON.stringify(report, null, 2));
		else printReport(report, opts.profile);
		return report.acp.ready ? 0 : 1;
	}
	try {
		const result = opts.mode === "apply" ? await apply(dshHome, opts) : await remove(dshHome, opts);
		if (opts.json) console.log(JSON.stringify(result, null, 2));
		else {
			for (const a of result.actions) console.log(`- ${a}`);
			if (result.actions.length === 0) console.log("- 无需改动");
			if (opts.mode === "apply") {
				console.log(result.status.ready ? "已就绪：新派的 ACP 会话生效（已在跑的会话不变）。" : "仍未就绪，请跑一次不带参数的检查看原因。");
			} else {
				console.log(`已撤销：新派的「${opts.profile}」会话不再加载 ${STUDIO_PACKAGE}。`);
			}
		}
		return opts.mode === "apply" && !result.status.ready ? 1 : 0;
	} catch (error) {
		console.error(`失败：${error instanceof Error ? error.message : String(error)}`);
		return 1;
	}
}

process.exitCode = await main();
