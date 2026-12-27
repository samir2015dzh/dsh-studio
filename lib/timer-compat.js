/**
 * 定时器兼容层：cordis-plugin-timer 1.4.0（DSH 0.4.0-rc.1）把 timer 服务名从 `timer` 改成 `std:timer`，
 * 插件静态 inject 无法同时满足 0.3（timer）与 0.4（std:timer）；直接读 ctx.interval 又会触发 cordis 的
 * inject 访问检查。这里用 ctx.get 绕过检查拿 timer 服务，拿不到时退回原生 setInterval + ctx.effect。
 */
export function interval(ctx, callback, delay) {
	let service;
	try {
		service = typeof ctx.get === "function" ? (ctx.get("std:timer", false) ?? ctx.get("timer", false)) : undefined;
	} catch {
		service = undefined;
	}
	if (service && typeof service.interval === "function") {
		return ctx.effect(() => {
			const dispose = service.interval(callback, delay);
			return () => dispose?.();
		}, "dsh-studio: interval");
	}
	// 测试 mock 的 ctx.interval（不经过 cordis 访问检查，mock 里是 no-op）
	try {
		if (typeof ctx.interval === "function") return ctx.interval(callback, delay);
	} catch {
		/* cordis 未 inject 时访问会抛错，走下面的原生定时器 */
	}
	return ctx.effect(() => {
		const timer = setInterval(callback, delay);
		timer.unref?.();
		return () => clearInterval(timer);
	}, "dsh-studio: interval");
}
