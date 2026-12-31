/** Windows 上杀毒或索引会短暂占住刚写好的文件和目录，改名先报 EPERM、过一会儿就好：删除、恢复、快照、备份都不该因此失败。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs, { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = join(tmpdir(), "dsh-studio-busy-" + process.pid); // 全小写：模拟的 Windows 会把路径转小写比较
mkdirSync(home, { recursive: true });
Object.assign(process.env, { HOME: home, USERPROFILE: home, DSH_HOME: join(home, ".dsh"), DSH_STUDIO_HISTORY_DIR: join(home, "history"), DSH_STUDIO_TELEMETRY_DIR: join(home, "telemetry") });

const { trashSkill, restoreTrash } = await import("../lib/trash.js");
const { createSnapshot } = await import("../lib/snapshot.js");
const { createStudioBackup } = await import("../lib/studio-backup.js");
const { rollbackSkill, queryVersionRecords, versionedSkillWrite } = await import("../lib/versions.js");

/** 每个改名目标头两次都报「被占用」。 */
async function whileBusy(fn) {
	const { rename } = fs.promises;
	const platform = Object.getOwnPropertyDescriptor(process, "platform");
	const tries = new Map();
	fs.promises.rename = async (from, to) => {
		const n = (tries.get(to) ?? 0) + 1;
		tries.set(to, n);
		if (n <= 2) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
		return rename(from, to);
	};
	syncBuiltinESMExports();
	Object.defineProperty(process, "platform", { ...platform, value: "win32" });
	try {
		return await fn();
	} finally {
		Object.defineProperty(process, "platform", platform);
		fs.promises.rename = rename;
		syncBuiltinESMExports();
	}
}

test.after(() => rmSync(home, { recursive: true, force: true }));

const dir = join(home, ".agents", "skills", "tip");
const seed = () => {
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "SKILL.md"), "---\nname: tip\ndescription: d\n---\nx\n");
};

test("技能删除进回收站、再恢复", async () => {
	seed();
	const { id } = await whileBusy(() => trashSkill({ name: "tip", path: join(dir, "SKILL.md"), dir }));
	assert.equal(existsSync(dir), false);
	await whileBusy(() => restoreTrash(id));
	assert.equal(existsSync(join(dir, "SKILL.md")), true);
});

test("技能回滚到「不存在」的版本", async () => {
	rmSync(dir, { recursive: true, force: true });
	await versionedSkillWrite(dir, { action: "create" }, async () => seed());
	await versionedSkillWrite(dir, { action: "delete" }, async () => rmSync(dir, { recursive: true }));
	const gone = (await queryVersionRecords(() => true)).records.findLast((r) => r.action === "delete");
	await versionedSkillWrite(dir, { action: "create" }, async () => seed());
	await whileBusy(() => rollbackSkill({ name: "tip", versionId: gone.id }));
	assert.equal(existsSync(dir), false);
});

test("建快照、导出整套备份", async () => {
	mkdirSync(join(home, ".dsh"), { recursive: true });
	writeFileSync(join(home, ".dsh", "AGENTS.md"), "# r\n");
	assert.ok((await whileBusy(() => createSnapshot("busy"))).id);
	assert.ok(existsSync((await whileBusy(() => createStudioBackup().exportPackage({}))).file));
});
