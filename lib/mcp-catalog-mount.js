/**
 * MCP 目录段挂载守卫（N-08），从 index.js 拆出：完整插件与 ACP 伴随插件（mcp-surface.js）共用。
 * 逻辑未改。
 */

/**
 * MCP 目录段的挂载守卫（N-08）。
 *
 * 目录构建是异步的，而挂载可能被连续触发两次（注册表短时间内变两次）。以前目录段分支
 * 直接在 then 里赋值 disposer：第一次的迟到构建会覆盖第二次已登记的 disposer，
 * 留下一份没人能卸的旧目录段。这里按「代次」判定：
 *   - 每次 mount 领一个新代次并释放上一代；
 *   - 构建回来时代次已过期（被新一代取代 / 被 dispose）就直接丢弃，连 section 都不建；
 *   - 构建返回 null 表示这一代没有目录段；构建失败也不许影响挂载方。
 * @param {{systemPrompt:{section:(spec:object)=>()=>void}}} ctx
 * @param {{name:string, order:number, build:()=>Promise<string|null>}} spec
 */
export function createMcpCatalogMount(ctx, { name, order, build }) {
	let generation = 0;
	let disposeCurrent;
	let active = false;
	const drop = () => {
		const old = disposeCurrent;
		disposeCurrent = void 0;
		old?.();
	};
	const dispose = () => {
		active = false;
		generation += 1;
		drop();
	};
	const build1 = () => {
		const mine = generation;
		build()
			.then((text) => {
				if (mine !== generation) return; // 过期：不登记，也就不会留下无主的段
				drop();
				// interpolate:false —— 目录里是别人写的文字（备注、摘要、上游工具名、验证失败原因），其中出现 `{{ … }}`
				// 会被宿主当成提示词变量去解析，解析不了就整个系统提示渲染抛错
				disposeCurrent = text === null ? void 0 : ctx.systemPrompt.section({ name, order, text, interpolate: false });
			})
			.catch(() => {});
	};
	const mount = () => {
		dispose();
		active = true;
		build1();
	};
	/**
	 * 只在当前挂着的时候重建（熔断 / 验证状态变了）；没挂（已卸载 / 没开公告）就什么都不做。
	 * 旧的一段留到新的建好：构建失败时模型至少还有上一版目录。
	 */
	const refresh = () => {
		if (!active) return;
		generation += 1;
		build1();
	};
	return { mount, refresh, dispose, generation: () => generation };
}
