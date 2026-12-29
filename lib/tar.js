/**
 * 最小 tar.gz 读写（ustar + GNU longname，只处理普通文件）：快照、studio 备份包、技能导入导出共用。
 * 不引第三方包：手写一个 512 字节的头比多一个运行时依赖简单，解压也不靠外部命令。
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { open } from "node:fs/promises";
import { createGunzip, createGzip, gunzipSync, gzipSync } from "node:zlib";
import { UserError } from "./errors.js";

/** 流式读写分块大小：打包 / 哈希的常驻内存只与它挂钩，不随文件数或总体积叠加。 */
export const STREAM_CHUNK_BYTES = 1024 * 1024;

export const isUnreadableFsError = (error) => error?.code === "EPERM" || error?.code === "EACCES";

/** GNU tar 的 longname 扩展头在 name 字段里的固定占位。 */
const GNU_LONGNAME = "././@LongLink";
/** 路径硬上限：超过就没法在 tar 里可靠表达，直接报错而不是写坏文件名。 */
const TAR_PATH_LIMIT = 4096;

/** 填 ustar 头的公共字段并算 checksum。 */
function sealHeader(header, size, mtimeSeconds, typeflag, mode = 0o644) {
	const octal = (value, width) => value.toString(8).padStart(width - 1, "0") + "\0";
	Buffer.from(octal(mode, 8), "ascii").copy(header, 100); // mode
	Buffer.from(octal(0, 8), "ascii").copy(header, 108); // uid
	Buffer.from(octal(0, 8), "ascii").copy(header, 116); // gid
	Buffer.from(octal(size, 12), "ascii").copy(header, 124); // size
	Buffer.from(octal(mtimeSeconds, 12), "ascii").copy(header, 136); // mtime
	header.fill(32, 148, 156); // checksum 先填空格
	header[156] = typeflag;
	Buffer.from("ustar\0", "ascii").copy(header, 257);
	Buffer.from("00", "ascii").copy(header, 263);
	let sum = 0;
	for (let i = 0; i < 512; i += 1) sum += header[i];
	Buffer.from(sum.toString(8).padStart(6, "0") + "\0 ", "ascii").copy(header, 148);
	return header;
}

/**
 * ustar 头。装得下就返回头，装不下返回 null，由调用方补 GNU longname 扩展头。
 *
 * prefix(155) + name(100) 必须**双向**满足：从右往左找第一个既能塞进 prefix、
 * 又能让剩余段塞进 name 的斜杠。旧实现只取 lastIndexOf(47, 155)，剩余段超过
 * 100 字节时 copy() 会静默截断，还可能截在 UTF-8 多字节中间（BUG-08）。
 */
function tarHeader(name, size, mtimeSeconds, mode) {
	const header = Buffer.alloc(512, 0);
	const nameBuf = Buffer.from(name, "utf8");
	if (nameBuf.length <= 100) {
		nameBuf.copy(header, 0);
	} else {
		let split = -1;
		for (let i = Math.min(nameBuf.length - 1, 155); i > 0; i -= 1) {
			if (nameBuf[i] !== 47) continue; // '/'
			if (nameBuf.length - i - 1 <= 100) {
				split = i;
				break;
			}
		}
		if (split <= 0) return null;
		nameBuf.subarray(0, split).copy(header, 345);
		nameBuf.subarray(split + 1).copy(header, 0);
	}
	return sealHeader(header, size, mtimeSeconds, 0x30, mode);
}

/** 路径硬上限预检：超限直接抛，不写坏文件名。 */
export function assertTarPath(rel) {
	if (Buffer.byteLength(rel, "utf8") > TAR_PATH_LIMIT) {
		throw new UserError(`路径超过 ${TAR_PATH_LIMIT} 字节，拒绝打包（写坏文件名比失败更糟）：${rel.slice(0, 80)}…`);
	}
}

/**
 * 一个条目的 tar 前导块：装得下就是 ustar 头，装不下补一条 GNU longname（'L'）扩展头。
 * 同步打包（packTarGz）与流式写盘（writeTarGzStream）共用这一份，格式不会两边漂移。
 * @returns {Buffer[]} 依次要写出的头块（长名时含扩展头、长名正文、填充、占位真头）
 */
function tarEntryPrelude(rel, size, nowSeconds, mode = 0o644) {
	assertTarPath(rel);
	const header = tarHeader(rel, size, nowSeconds, mode);
	if (header !== null) return [header];
	// 先发一条 'L' 扩展头，正文是完整路径 + NUL；紧接着的真头里 name 只是占位
	const longName = Buffer.from(rel + "\0", "utf8");
	const ext = Buffer.alloc(512, 0);
	Buffer.from(GNU_LONGNAME, "ascii").copy(ext, 0);
	const placeholder = Buffer.alloc(512, 0);
	Buffer.from(rel.split("/").pop() ?? "", "utf8").subarray(0, 100).copy(placeholder, 0);
	const extPad = (512 - (longName.length % 512)) % 512;
	return [
		sealHeader(ext, longName.length, nowSeconds, 0x4c), // 'L'
		longName,
		...(extPad > 0 ? [Buffer.alloc(extPad, 0)] : []),
		sealHeader(placeholder, size, nowSeconds, 0x30, mode)
	];
}

/** 条目正文之后的 512 对齐填充；不用补时返回 null。 */
function tarPad(size) {
	const pad = (512 - (size % 512)) % 512;
	return pad > 0 ? Buffer.alloc(pad, 0) : null;
}

/** 把 {rel, data} 列表打成 tar.gz（整包在内存里成形；只给小块调用方与对拍用）。 */
export function packTarGz(entries) {
	const chunks = [];
	const now = Math.floor(Date.now() / 1000);
	for (const entry of entries) {
		const data = entry.data;
		chunks.push(...tarEntryPrelude(entry.rel, data.length, now));
		chunks.push(data);
		const pad = tarPad(data.length);
		if (pad !== null) chunks.push(pad);
	}
	chunks.push(Buffer.alloc(1024, 0)); // 两个空块结束
	return gzipSync(Buffer.concat(chunks), { level: GZIP_LEVEL });
}

/**
 * gzip 级别 9 → 6。包里大头是已压缩的素材与版本史对象（本身就是 .gz），9 级几乎压不动它们，
 * 却要多花一倍以上的 CPU；文本部分 6 级与 9 级的大小差在几个百分点内。
 */
export const GZIP_LEVEL = 6;

/**
 * 把条目逐条流式写进 target（gzip level GZIP_LEVEL）。条目两种形态：
 *   {rel, data: Buffer} —— 内容已在内存（三份说明文件、脱敏后的凭据文件）
 *   {rel, abs: string}  —— 源文件：打开一次、读一遍，内容边读边写、sha 边读边算
 *   {rel, build: (written) => Buffer} —— 写到这条时才生成（参数是此前已写条目的 rel/bytes/sha，清单用）
 * 整包 tar 与整包 gzip 都不在内存里成形。
 * @returns {Promise<Array<{rel: string, bytes: number, sha: string}>>} 按写出顺序
 */
export async function writeTarGzStream(target, entries, options = {}) {
	const now = Math.floor(Date.now() / 1000);
	const gz = createGzip({ level: GZIP_LEVEL });
	const out = createWriteStream(target);
	// 流的 error 一律变成 await 上的异常：宁可整次失败，也不留半截包；
	// 用持续监听 .on("error") + 提前挂空 catch，避免异步 open/read 期间或 destroy 阶段触发未捕获异常拖垮宿主
	let streamErr = null;
	const closed = new Promise((resolvePromise, rejectPromise) => {
		const fail = (err) => {
			if (streamErr === null) streamErr = err;
			rejectPromise(err);
		};
		out.on("error", fail);
		gz.on("error", fail);
		out.once("close", () => (streamErr !== null ? rejectPromise(streamErr) : resolvePromise()));
	});
	closed.catch(() => {});
	gz.pipe(out);
	// 回调在 chunk 被 zlib 完全接手后才触发：等它，就不必为每块留一份新拷贝
	const write = (chunk) =>
		new Promise((resolvePromise, rejectPromise) => {
			if (streamErr !== null) {
				rejectPromise(streamErr);
				return;
			}
			gz.write(chunk, (error) => (error || streamErr ? rejectPromise(error ?? streamErr) : resolvePromise()));
		});
	const written = [];
	// 整趟打包只有这一块读缓冲：上面每块都等到了消费完成，才能原地复用
	const scratch = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
	try {
		for (const entry of entries) {
			// {rel, build(written)} —— 走到这条时才生成内容（备份包的清单要带前面各条写出时算的 sha）
			const data = entry.data !== undefined ? entry.data : typeof entry.build === "function" ? await entry.build(written) : undefined;
			if (data !== undefined) {
				for (const head of tarEntryPrelude(entry.rel, data.length, now)) await write(head);
				await write(data);
				const pad = tarPad(data.length);
				if (pad !== null) await write(pad);
				written.push({ rel: entry.rel, bytes: data.length, sha: createHash("sha256").update(data).digest("hex") });
				continue;
			}
			let handle;
			try {
				handle = await open(entry.abs, "r");
			} catch (error) {
				if (entry.optional === true && isUnreadableFsError(error)) {
					options?.onUnreadable?.(entry, error);
					continue;
				}
				throw error;
			}
			try {
				const { size, mode } = await handle.stat();
				// 可执行位要跟着走：技能里的脚本恢复到新机器上丢了 +x 就跑不起来
				for (const head of tarEntryPrelude(entry.rel, size, now, (mode & 0o111) !== 0 ? 0o755 : 0o644)) await write(head);
				const hash = createHash("sha256");
				let offset = 0;
				while (offset < size) {
					const want = Math.min(STREAM_CHUNK_BYTES, size - offset);
					const { bytesRead } = await handle.read(scratch, 0, want, offset);
					if (bytesRead === 0) break;
					hash.update(scratch.subarray(0, bytesRead));
					await write(scratch.subarray(0, bytesRead));
					offset += bytesRead;
				}
				// 头里已经写死 size：读不够就是包要坏，宁可失败也不出坏包
				if (offset !== size) throw new Error(`源文件在打包过程中变短（头写 ${size} 字节，实读 ${offset}）：${entry.rel}`);
				const pad = tarPad(size);
				if (pad !== null) await write(pad);
				written.push({ rel: entry.rel, bytes: size, sha: hash.digest("hex") });
			} finally {
				await handle.close();
			}
		}
		await write(Buffer.alloc(1024, 0)); // 两个空块结束
		gz.end();
		await closed;
	} catch (error) {
		gz.destroy();
		out.destroy();
		await closed.catch(() => {});
		throw error;
	}
	return written;
}

/** PAX 扩展头正文（`长度 键=值\n` 逐条）里的 path；没有就返回 null。GNU tar --format=pax、bsdtar、Python tarfile 的长路径都写在这里。 */
function paxPath(body) {
	let path = null;
	for (let i = 0; i < body.length; ) {
		const sp = body.indexOf(32, i);
		const len = sp === -1 ? 0 : Number(body.subarray(i, sp).toString("ascii"));
		if (!Number.isInteger(len) || len <= sp - i || i + len > body.length) break;
		const rec = body.subarray(sp + 1, i + len - 1).toString("utf8");
		if (rec.startsWith("path=")) path = rec.slice(5);
		i += len;
	}
	return path;
}

/**
 * 解析一条 tar 流（只交出普通文件；认 ustar prefix、GNU longname、PAX path）。
 * 写成生成器是为了同步、流式两种读法共用这一份：它 `yield 字节数` 要数据，驱动方喂回 Buffer（不够就喂 null）；
 * 遇到一个文件时 `yield {rel, data, mode}`。
 */
function* tarEntries() {
	let longName = null;
	for (;;) {
		const header = yield 512;
		if (header === null || header.every((b) => b === 0)) return;
		const str = (start, len) => {
			const slice = header.subarray(start, start + len);
			const end = slice.indexOf(0);
			return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
		};
		const name = str(0, 100);
		const prefix = str(345, 155);
		const mode = parseInt(str(100, 8).trim() || "0", 8) || 0;
		const size = parseInt(str(124, 12).trim() || "0", 8);
		const type = String.fromCharCode(header[156] || 0x30);
		if (!Number.isSafeInteger(size) || size < 0) throw new Error("tar 条目长度不合法");
		const data = size === 0 ? Buffer.alloc(0) : yield size;
		if (data === null) return; // 截断在内容中间：不交出半截条目
		if (type === "L") longName = data.toString("utf8").replace(/\0+$/, "");
		else if (type === "x") longName = paxPath(data) ?? longName;
		else {
			if (type === "0") yield { rel: longName ?? (prefix === "" ? name : `${prefix}/${name}`), data, mode };
			longName = null;
		}
		const pad = (512 - (size % 512)) % 512;
		if (pad > 0 && (yield pad) === null) return;
	}
}

/** 解开 tar.gz，返回 {rel, data, mode} 列表（data 是整包缓冲上的视图，不另拷一份）。 */
export function unpackTarGz(buffer) {
	const raw = gunzipSync(buffer);
	const out = [];
	const it = tarEntries();
	let offset = 0;
	for (let step = it.next(); !step.done; ) {
		if (typeof step.value !== "number") {
			out.push(step.value);
			step = it.next();
			continue;
		}
		const end = offset + step.value;
		step = it.next(end <= raw.length ? raw.subarray(offset, end) : null);
		offset = end;
	}
	return out;
}

/** 从一串 chunk 的异步迭代器里按字节数取数据（流式解包用；只缓存当前要的那一段）。 */
class ByteReader {
	constructor(iterable) {
		this.it = iterable[Symbol.asyncIterator]();
		this.chunks = [];
		this.have = 0;
		this.done = false;
	}
	async fill(n) {
		while (this.have < n && !this.done) {
			const { value, done } = await this.it.next();
			if (done) this.done = true;
			else if (value.length > 0) {
				this.chunks.push(value);
				this.have += value.length;
			}
		}
	}
	/** 读满 n 字节；不够（流提前结束）返回 null。 */
	async read(n) {
		if (n === 0) return Buffer.alloc(0);
		await this.fill(n);
		if (this.have < n) return null;
		const out = Buffer.allocUnsafe(n);
		let off = 0;
		while (off < n) {
			const head = this.chunks[0];
			const take = Math.min(head.length, n - off);
			head.copy(out, off, 0, take);
			off += take;
			if (take === head.length) this.chunks.shift();
			else this.chunks[0] = head.subarray(take);
		}
		this.have -= n;
		return out;
	}
}

/**
 * 流式解开 tar.gz：边解压边逐条回调，同一时刻内存里只有当前这一条的内容。条目口径与 unpackTarGz 同一份解析器。
 * onEntry 可返回 Promise（逐条落盘），返回 false 提前停止。
 * @param {string} file tar.gz 路径
 * @param {(entry: {rel: string, data: Buffer, mode: number}) => unknown} onEntry
 * @returns {Promise<number>} 回调过的条目数
 */
export async function forEachTarGzEntry(file, onEntry) {
	const source = createReadStream(file);
	const gunzip = createGunzip();
	source.on("error", (error) => gunzip.destroy(error));
	const reader = new ByteReader(source.pipe(gunzip));
	const it = tarEntries();
	let count = 0;
	try {
		for (let step = it.next(); !step.done; ) {
			if (typeof step.value === "number") {
				step = it.next(await reader.read(step.value));
				continue;
			}
			count += 1;
			if ((await onEntry(step.value)) === false) break;
			step = it.next();
		}
	} finally {
		source.destroy();
		gunzip.destroy();
	}
	return count;
}
