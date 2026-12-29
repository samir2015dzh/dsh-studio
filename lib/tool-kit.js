/** 模型工具的公共外壳：输出 schema 简写、默认渲染、统一的失败返回。 */
import { defineTool } from "@deepseek-ai/dsh-tools";
import { ErrorMsg, text } from "./route-util.js";

const typed = (type) => (type === "object" ? { type, additionalProperties: true } : { type });

/** "string" / "number" / "boolean" / "json" / "object"（键不限）/ "string[]" / "object[]"，末尾 "!" = 必有。对象原样当完整 schema。 */
function property(spec) {
	if (typeof spec !== "string") return spec;
	const [, type, list, required] = /^(\w+)(\[\])?(!)?$/.exec(spec);
	const schema = list ? { type: "array", items: typed(type) } : typed(type);
	return required ? { ...schema, required: true } : schema;
}

/** 一组字段 → 对象 schema；没列出的键不许出现（宿主会整包打回），除非 loose。 */
export function fields(shape, { loose = false, required = false } = {}) {
	return {
		type: "object",
		...(required ? { required } : {}),
		additionalProperties: loose,
		properties: Object.fromEntries(Object.entries(shape).map(([key, spec]) => [key, property(spec)]))
	};
}

/**
 * 定义一个工具。returns 是输出字段（ok 恒有，不用写）；render 省略 = 显示 message；
 * 给了 failure 前缀的，execute 抛错时返回 {ok: false, message: failure + 原因, ...failed}。
 */
export function tool({ returns, render, failure, failed, execute, ...spec }) {
	return defineTool({
		...spec,
		output: {
			schema: fields({ ok: "boolean!", ...returns }),
			render: render ?? ((_args, value) => text(String(value.message ?? "")))
		},
		execute:
			failure === undefined
				? execute
				: async (...args) => {
						try {
							return await execute(...args);
						} catch (error) {
							return { ok: false, message: failure + ErrorMsg(error), ...failed };
						}
					}
	});
}
