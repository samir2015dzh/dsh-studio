/**
 * studio 级备份包的配置（插件配置行 `studioBackup: {...}`；合并规则见 round-config.js）。
 * 数据目录 `~/.dsh-studio/studio-backup/`，环境变量 DSH_STUDIO_BACKUP_DIR 可改（例如 D 盘）。
 * 目录结构：packages/（备份包）· restores/（恢复报告）· state.json（自动打包节奏）· config.json。
 */
import { roundConfig, wholeAtLeast } from "./round-config.js";

export const STUDIO_BACKUP_DEFAULTS = Object.freeze({
	/** 闲时自动打包总开关（默认关：只有手动 skillmgr_studio_backup {action:"export"} / 面板） */
	enabled: false,
	idleWindow: Object.freeze({ start: "02:00", end: "06:00" }),
	/** 距最近一次会话活动至少多少分钟才算「闲」 */
	idleMinutes: 30,
	/** 两次自动打包至少隔多少小时 */
	minIntervalHours: 24,
	checkEveryMinutes: 10,
	/** 自动打包（label=scheduled）保留几份；手动包不受它影响，只能手动删 */
	keep: 7,
	/** 恢复前自动打的保护包（label=pre-restore）保留几份 */
	keepPreRestore: 3,
	/** 自动打包后顺手推到 WebDAV（复用 sync.json 里 webdav 段的地址与凭据；没配就跳过并记原因） */
	autoPush: false,
	/** WebDAV 远端保留几份（按推送顺序，超出的删掉；0 = 不清理远端） */
	remoteKeep: 7,
	/** WebDAV 远端子目录（挂在 sync.json 的 webdav.url 之下，与快照的 config.tar.gz / LATEST 分开） */
	remoteDir: "studio-backup",
	/** 技能文件单文件上限（字节）：超过只记 sha 不打包，恢复报告里列出（0 = 不限） */
	maxSkillFileBytes: 5 * 1024 * 1024,
	/** 备份对象开关（默认全开） */
	include: Object.freeze({ registry: true, config: true, skills: true, history: true, data: true })
});

export const { root: studioBackupRoot, file: studioBackupConfigFile, resolve: resolveStudioBackupConfig, read: readStudioBackupConfigFile } = roundConfig({
	dir: "studio-backup",
	env: "DSH_STUDIO_BACKUP_DIR",
	defaults: STUDIO_BACKUP_DEFAULTS,
	normalize(config) {
		config.keep = wholeAtLeast(1, config.keep);
		config.keepPreRestore = wholeAtLeast(1, config.keepPreRestore);
		config.remoteKeep = wholeAtLeast(0, config.remoteKeep);
		// 远端子目录只许单段安全名：它要拼进 URL
		if (!/^(?!\.)[\w.-]{1,64}$/.test(config.remoteDir)) config.remoteDir = STUDIO_BACKUP_DEFAULTS.remoteDir;
	}
});
