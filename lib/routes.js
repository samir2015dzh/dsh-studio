/**
 * 设置面板用的基础路由（/api/dsh-studio/*）：技能、回收站、快照、同步、生命周期、导入导出。
 * （从 index.js 拆出，逻辑未改。）
 */
import { ExtractorStore } from "./extractor.js";
import { markSkillUsed } from "./lifecycle.js";
import { findSkillByName } from "./scanner.js";
import { exportSkill } from "./skill-export.js";
import { importSkill } from "./skillsrc.js";
import {
	countFiles,
	createSnapshot,
	deleteSnapshot,
	exportSnapshot,
	importSnapshot,
	listSnapshots,
	loadSchedule,
	pruneSnapshots,
	restoreSnapshot,
	saveSchedule
} from "./snapshot.js";
import { loadSync, pullSnapshot, pushSnapshot, redactSyncConfig, saveSync } from "./sync.js";
import { listTrash, purgeTrash, restoreTrash, trashSkill } from "./trash.js";
import { API } from "./plugin-meta.js";
import { ErrorMsg, need, queryValue, route } from "./route-util.js";
import { getSkillDetail, listSkills, resolveCwd, savePolicy, saveSkill } from "./skill-core.js";

/** POST /snapshot 的回包：manifest 摘要（面板只要 id 与文件数，不回整份文件清单）。 */
export function snapshotSummary(manifest) {
	const count = (list) => (Array.isArray(list) ? list.length : 0);
	return {
		id: manifest.id,
		label: manifest.label,
		at: manifest.at,
		archiveBytes: manifest.archiveBytes,
		fileCount: count(manifest.files),
		redacted: count(manifest.redacted),
		excluded: count(manifest.excluded),
		skipped: count(manifest.skipped)
	};
}

const str = (value) => (typeof value === "string" ? value : undefined);
const bool = (value) => (typeof value === "boolean" ? value : undefined);
const cwdOf = (body) => resolveCwd(str(body?.cwd));
const needText = (value, message) => need(typeof value === "string" && value.trim() !== "", message);

/**
 * 全部 /api/dsh-studio 基础路由。
 * @param ctx - 宿主插件 ctx
 * @param store - 提取器配置（技能导入要读 agentSkillDir）
 */
function makeRoutes(ctx, store = new ExtractorStore()) {
	const get = (path, GET) => route(ctx, path, { GET });
	const post = (path, POST) => route(ctx, path, { POST });
	const syncChannel = async (body) => {
		const config = await loadSync();
		const channel = str(body?.channel) ?? config.channel;
		return [channel, config[channel] ?? {}];
	};
	return [
		get(API.list, async (req) => {
			const cwd = resolveCwd(queryValue(req, "cwd"));
			return { ok: true, cwd: cwd ?? process.cwd(), skills: await listSkills(ctx, cwd) };
		}),
		route(ctx, API.trash, {
			GET: async () => ({ ok: true, batches: await listTrash() }),
			POST: async (body) => {
				need(typeof body?.name === "string", "invalid JSON body (name required)");
				const cwd = cwdOf(body);
				const skill = await findSkillByName(body.name, cwd);
				need(skill !== null, "skill not found: " + body.name, 404);
				need(typeof skill.dir === "string" && skill.dir !== "", "内置技能不能删除。");
				return { ok: true, moved: await trashSkill({ name: skill.name, dir: skill.dir, path: skill.path }, { cwd }) };
			}
		}),
		post(API.restore, async (body) => {
			need(typeof body?.id === "string", "invalid JSON body (id required)");
			return { ok: true, ...(await restoreTrash(body.id, str(body.name), { cwd: cwdOf(body) })) };
		}),
		post(API.purge, async (body) => {
			need(typeof body?.id === "string", "invalid JSON body (id required)");
			return { ok: true, ...(await purgeTrash(body.id, str(body.name))) };
		}),
		route(ctx, API.snapshotList, {
			GET: async () => ({ ok: true, snapshots: await listSnapshots(), collected: await countFiles({ maxSkillFileBytes: (await loadSchedule()).maxSkillFileBytes }) }),
			POST: async (body) => ({ ok: true, snapshot: snapshotSummary(await createSnapshot(str(body?.label) || "manual")) })
		}),
		post(API.snapshotRestore, async (body) => {
			needText(body?.id, "需要 id");
			return { ok: true, ...(await restoreSnapshot(body.id, { dryRun: body.dryRun === true, force: body.force === true, pathMap: Array.isArray(body.pathMap) ? body.pathMap : undefined })) };
		}),
		post(API.snapshotPrune, async (body) => {
			const keep = Number(body?.keep);
			return { ok: true, ...(await pruneSnapshots(keep >= 1 && Number.isFinite(keep) ? Math.floor(keep) : 10)) };
		}),
		post(API.snapshotDelete, async (body) => {
			needText(body?.id, "需要 id");
			return { ok: true, ...(await deleteSnapshot(body.id)) };
		}),
		post(API.snapshotTransfer, async (body) => {
			needText(body?.path, "需要 path");
			if (body.action === "import") return { ok: true, snapshot: await importSnapshot(body.path, str(body.label) ?? "imported") };
			needText(body.id, "导出需要 id");
			return { ok: true, ...(await exportSnapshot(body.id, body.path)) };
		}),
		route(ctx, API.snapshotSchedule, {
			GET: async () => ({ ok: true, schedule: await loadSchedule() }),
			POST: async (body) => {
				need(body !== undefined, "invalid JSON body");
				return { ok: true, schedule: await saveSchedule(body) };
			}
		}),
		// 同步配置只回脱敏视图：gist token / WebDAV 口令 / S3 secretKey 不进面板；保存时原样回传的掩码按「没改」处理（见 saveSync）
		route(ctx, API.syncConfig, {
			GET: async () => ({ ok: true, sync: redactSyncConfig(await loadSync()) }),
			POST: async (body) => {
				need(body !== undefined, "invalid JSON body");
				return { ok: true, sync: redactSyncConfig(await saveSync(body)) };
			}
		}),
		post(API.syncPush, async (body) => {
			needText(body?.snapshotId, "需要 snapshotId");
			return { ok: true, ...(await pushSnapshot(...(await syncChannel(body)), body.snapshotId)) };
		}),
		post(API.syncPull, async (body) => ({ ok: true, ...(await pullSnapshot(...(await syncChannel(body)), str(body?.label) || "pulled")) })),
		post(API.skillImport, async (body) => {
			needText(body?.source, "invalid JSON body (source required)");
			try {
				const result = await importSkill({ source: body.source.trim(), targetDir: (await store.load()).agentSkillDir });
				// 技能已经装好了，使用记录写不进去不能报成「导入失败」
				if (result.changed) await markSkillUsed(result.name).catch(() => {});
				return result;
			} catch (error) {
				return { ok: false, message: "导入失败：" + ErrorMsg(error) };
			}
		}),
		post(API.skillExport, (body) => {
			needText(body?.name, "invalid JSON body (name required)");
			return exportSkill({ name: body.name, path: str(body.path) ?? "", cwd: cwdOf(body) });
		}),
		route(ctx, API.skill, {
			GET: async (req) => {
				const name = queryValue(req, "name");
				need(name, "name query is required");
				const skill = await getSkillDetail(ctx, name, resolveCwd(queryValue(req, "cwd")));
				need(skill, "skill not found: " + name, 404);
				return { ok: true, skill };
			},
			POST: (body) => {
				need(typeof body?.name === "string", "invalid JSON body (name required)");
				return saveSkill(ctx, { name: body.name, content: body.content, expectedMtime: body.expectedMtime, overwrite: body.overwrite === true }, cwdOf(body));
			}
		}),
		post(API.policy, (body) => {
			need(typeof body?.name === "string", "invalid JSON body (name required)");
			return savePolicy(
				ctx,
				{
					name: body.name,
					enabled: bool(body.enabled),
					modelInvocable: bool(body.modelInvocable),
					userInvocable: bool(body.userInvocable),
					expectedMtime: body.expectedMtime,
					overwrite: body.overwrite === true
				},
				cwdOf(body)
			);
		})
	];
}

export { makeRoutes };
