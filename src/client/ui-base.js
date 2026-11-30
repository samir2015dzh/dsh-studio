import * as React from "react";
import { Api } from "./api.js";

/**
 * Skill 工作台与自进化面板公共设计基座。
 * 只用 currentColor + color-mix() 适配宿主亮暗双主题；无外链字体/CDN、无动画库、无模糊阴影，
 * 利用零模糊顶边内高光与底边微深描边营造干净利落的实体层次，过渡遵循 prefers-reduced-motion。
 */
const api = new Api();
const h = React.createElement;

const STUDIO_CSS = [
	".dshs-root{--ds-a:#3b82f6;--ds-a-text:color-mix(in srgb,#3b82f6 68%,currentColor);--ds-a-soft:color-mix(in srgb,#3b82f6 12%,transparent);--ds-a-line:color-mix(in srgb,#3b82f6 38%,var(--ds-line));--ds-line:color-mix(in srgb,currentColor 10%,transparent);--ds-line-2:color-mix(in srgb,currentColor 17.5%,transparent);--ds-line-hover:color-mix(in srgb,currentColor 28%,transparent);--ds-fill:color-mix(in srgb,currentColor 2.3%,transparent);--ds-fill-2:color-mix(in srgb,currentColor 5%,transparent);--ds-fill-3:color-mix(in srgb,currentColor 8.5%,transparent);--ds-input-bg:color-mix(in srgb,currentColor 1.2%,transparent);--ds-edge-hi:inset 0 1px 0 color-mix(in srgb,#fff 7%,transparent);--ds-ok:#2ea043;--ds-ok-text:color-mix(in srgb,#2ea043 74%,currentColor);--ds-warn:#d4892a;--ds-warn-text:color-mix(in srgb,#d4892a 76%,currentColor);--ds-bad:#d9534f;--ds-bad-text:color-mix(in srgb,#d9534f 75%,currentColor);",
	"font-family:system-ui,-apple-system,\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei\",sans-serif;max-width:880px;font-size:13px;line-height:1.5;display:flex;flex-direction:column;gap:12px;color:inherit}",
	".dshs-root *{box-sizing:border-box}",
	".dshs-head{display:flex;align-items:center;gap:11px;flex-wrap:wrap;padding-bottom:2px}",
	".dshs-title{font-weight:650;font-size:16px;margin:0;display:inline-flex;align-items:center;gap:8px;letter-spacing:-.015em}",
	".dshs-mark{display:inline-grid;place-items:center;width:32px;height:32px;border-radius:9px;background:var(--ds-a-soft);border:1px solid color-mix(in srgb,var(--ds-a) 26%,transparent);box-shadow:var(--ds-edge-hi);color:var(--ds-a-text);flex:0 0 auto}",
	".dshs-sub{font-size:12px;opacity:.6;margin:0}",
	".dshs-path{font-size:11.5px;opacity:.54;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}",
	".dshs-grow{flex:1 1 auto;min-width:0}",
	".dshs-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));border-radius:11px;border:1px solid var(--ds-line);border-bottom-color:var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi);overflow:hidden}",
	".dshs-stat{display:flex;align-items:baseline;justify-content:flex-start;gap:8px;padding:10px 15px;position:relative;min-width:0}",
	".dshs-stat+.dshs-stat::before{content:\"\";position:absolute;left:0;top:22%;bottom:22%;width:1px;background:var(--ds-line)}",
	".dshs-stat b{font-size:18.5px;font-weight:650;line-height:1.1;font-variant-numeric:tabular-nums;letter-spacing:-.025em}",
	".dshs-stat span{font-size:11.5px;opacity:.6;white-space:nowrap}",
	".dshs-stat.is-accent b{color:var(--ds-a-text)}.dshs-stat.is-warn b{color:var(--ds-warn-text)}.dshs-stat.is-ok b{color:var(--ds-ok-text)}.dshs-stat.is-bad b{color:var(--ds-bad-text)}",
	".dshs-status-strip{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 12px;border-radius:9px;border:1px solid var(--ds-line);background:var(--ds-fill);box-shadow:var(--ds-edge-hi);font-size:12px}",
	".dshs-status-strip.is-ok{border-color:color-mix(in srgb,var(--ds-ok) 26%,var(--ds-line));background:color-mix(in srgb,var(--ds-ok) 6.5%,transparent)}",
	".dshs-status-strip.is-warn{border-color:color-mix(in srgb,var(--ds-warn) 28%,var(--ds-line));background:color-mix(in srgb,var(--ds-warn) 7%,transparent)}",
	".dshs-status-strip.is-bad{border-color:color-mix(in srgb,var(--ds-bad) 30%,var(--ds-line));background:color-mix(in srgb,var(--ds-bad) 7.5%,transparent)}",
	".dshs-strip-title{display:inline-flex;align-items:center;gap:6px;font-weight:600}",
	".dshs-status-strip.is-ok .dshs-strip-title{color:var(--ds-ok-text)}",
	".dshs-status-strip.is-warn .dshs-strip-title{color:var(--ds-warn-text)}",
	".dshs-status-strip.is-bad .dshs-strip-title{color:var(--ds-bad-text)}",
	".dshs-strip-meta{opacity:.64;font-size:11.5px}",
	".dshs-toast{display:flex;align-items:center;gap:8px;padding:7px 11px;border-radius:9px;border:1px solid var(--ds-a-line);background:color-mix(in srgb,var(--ds-a) 8%,var(--ds-fill));font-size:12px;line-height:1.45}",
	".dshs-toast.is-err{border-color:color-mix(in srgb,var(--ds-bad) 38%,var(--ds-line));background:color-mix(in srgb,var(--ds-bad) 9%,var(--ds-fill));color:var(--ds-bad-text)}",
	".dshs-toast-ico{flex:0 0 auto;display:inline-grid;place-items:center;color:var(--ds-a-text)}",
	".dshs-toast.is-err .dshs-toast-ico{color:var(--ds-bad-text)}",
	".dshs-card{display:flex;flex-direction:column;gap:10px;padding:13px 15px;border-radius:12px;border:1px solid var(--ds-line);border-bottom-color:var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi)}",
	".dshs-card.is-toolbar{background:var(--ds-fill-2);border-color:var(--ds-line);padding:11px 13px;gap:8px}",
	".dshs-card.is-inset{padding:11px 13px;border-radius:10px;background:var(--ds-fill-2);box-shadow:none}",
	".dshs-card-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:24px}",
	".dshs-label{font-size:11px;font-weight:600;letter-spacing:.04em;opacity:.54;white-space:nowrap}",
	".dshs-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
	".dshs-field{display:grid;grid-template-columns:76px 1fr;align-items:center;gap:8px 10px;font-size:12px}",
	".dshs-field>span{opacity:.66}",
	".dshs-track{display:flex;align-items:center;gap:5px;flex-wrap:wrap}",
	".dshs-track>.dshs-label{min-width:32px}",
	".dshs-chip{display:inline-flex;align-items:center;gap:5px;font-size:12px;padding:2px 10px;border-radius:999px;cursor:pointer;user-select:none;border:1px solid var(--ds-line);background:var(--ds-fill);opacity:.84;line-height:1.55;white-space:nowrap;transition:background-color .12s ease,border-color .12s ease,color .12s ease,opacity .12s ease}",
	".dshs-chip:hover{opacity:1;background:var(--ds-fill-2);border-color:var(--ds-line-2)}",
	".dshs-chip.is-on{opacity:1;border-color:var(--ds-a-line);background:var(--ds-a-soft);color:var(--ds-a-text);font-weight:600}",
	".dshs-chip.is-empty{opacity:.36}",
	".dshs-chip i{font-style:normal;font-size:11px;opacity:.6;font-weight:500;font-variant-numeric:tabular-nums}",
	".dshs-tabs{display:inline-flex;align-items:center;padding:3px;gap:2px;border-radius:10px;background:var(--ds-fill-2);border:1px solid var(--ds-line)}",
	".dshs-tabs>.dshs-chip{border:1px solid transparent;background:transparent;border-radius:7px;padding:3px 12px;opacity:.68}",
	".dshs-tabs>.dshs-chip:hover{opacity:1;background:var(--ds-fill)}",
	".dshs-tabs>.dshs-chip.is-on{opacity:1;background:var(--ds-a-soft);border-color:color-mix(in srgb,var(--ds-a) 22%,transparent);color:var(--ds-a-text)}",
	".dshs-seg{display:inline-flex;align-items:center;padding:2px;gap:2px;border-radius:8px;background:var(--ds-fill-2);border:1px solid var(--ds-line);flex:0 0 auto}",
	".dshs-seg>span{font-size:12px;padding:2px 10px;border-radius:6px;cursor:pointer;user-select:none;opacity:.66;white-space:nowrap;line-height:1.55;transition:background-color .12s ease,color .12s ease,opacity .12s ease}",
	".dshs-seg>span:hover{opacity:1}",
	".dshs-seg>span.is-on{opacity:1;background:var(--ds-a-soft);color:var(--ds-a-text);font-weight:600}",
	".dshs-seg.is-sm>span{font-size:11px;padding:1px 8px}",
	".dshs-seg.is-busy>span{cursor:default}",
	".dshs-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:30px;padding:0 12px;border-radius:8px;cursor:pointer;border:1px solid var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi);color:inherit;font-size:12px;font-family:inherit;white-space:nowrap;line-height:1;transition:background-color .12s ease,border-color .12s ease,color .12s ease,transform .08s ease}",
	".dshs-btn:hover:not(:disabled){background:var(--ds-fill-2);border-color:var(--ds-line-hover)}",
	".dshs-btn:active:not(:disabled){transform:translateY(.5px)}",
	".dshs-btn:disabled{opacity:.38;cursor:not-allowed}",
	".dshs-btn-pri{background:var(--ds-a);border-color:color-mix(in srgb,var(--ds-a) 82%,#000);box-shadow:inset 0 1px 0 rgba(255,255,255,.22);color:#fff;font-weight:600}",
	".dshs-btn-pri:hover:not(:disabled){background:color-mix(in srgb,var(--ds-a) 88%,#000);border-color:color-mix(in srgb,var(--ds-a) 78%,#000)}",
	".dshs-btn-ghost{background:transparent;border-color:transparent;box-shadow:none}",
	".dshs-btn-ghost:hover:not(:disabled){background:var(--ds-fill-2);border-color:transparent}",
	".dshs-btn-sm{height:26px;padding:0 9px;font-size:11.5px;border-radius:7px}",
	".dshs-btn-danger:hover:not(:disabled),.dshs-btn.is-danger{border-color:color-mix(in srgb,var(--ds-bad) 45%,transparent);color:var(--ds-bad-text);background:color-mix(in srgb,var(--ds-bad) 10%,transparent)}",
	".dshs-btn.is-active{border-color:var(--ds-a-line);background:var(--ds-a-soft);color:var(--ds-a-text)}",
	".dshs-search,.dshs-input{height:30px;padding:0 10px;border-radius:8px;border:1px solid var(--ds-line-2);background:var(--ds-input-bg);color:inherit;font-size:12px;font-family:inherit;min-width:0;transition:border-color .12s ease,box-shadow .12s ease}",
	".dshs-search{padding-left:30px;background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' fill='none' stroke='%23888' stroke-width='1.6' stroke-linecap='round'%3E%3Ccircle cx='6' cy='6' r='4.3'/%3E%3Cpath d='M9.3 9.3 12.6 12.6'/%3E%3C/svg%3E\");background-repeat:no-repeat;background-position:9px 50%}",
	"select.dshs-input{appearance:none;-webkit-appearance:none;padding-right:26px;cursor:pointer;background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none' stroke='%23888' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3 4.6 6 7.6l3-3'/%3E%3C/svg%3E\");background-repeat:no-repeat;background-position:right 8px center}",
	".dshs-search:hover,.dshs-input:hover{border-color:var(--ds-line-hover)}",
	".dshs-search:focus,.dshs-input:focus{outline:none;border-color:var(--ds-a);box-shadow:0 0 0 2.5px var(--ds-a-soft)}",
	".dshs-input:disabled{opacity:.48;cursor:not-allowed}",
	".dshs-num{width:58px;text-align:center;font-variant-numeric:tabular-nums}",
	".dshs-chip:focus-visible,.dshs-seg>span:focus-visible,.dshs-btn:focus-visible,.dshs-micro-btn:focus-visible,.dshs-search:focus-visible,.dshs-input:focus-visible,.dshs-switch:focus-visible,.dshs-check:focus-visible,.dshs-item:focus-visible,.dshs-fold>summary:focus-visible{outline:2px solid var(--ds-a-line);outline-offset:1px}",
	".dshs-editor-frame{display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi);overflow:hidden}",
	".dshs-editor-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;background:var(--ds-fill-2);border-bottom:1px solid var(--ds-line)}",
	".dshs-editor-sub{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:8px 14px;border-bottom:1px solid var(--ds-line);font-size:12px}",
	".dshs-editor-body{padding:12px 14px;display:flex;flex-direction:column;gap:10px}",
	".dshs-code{width:100%;min-height:320px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.65;padding:12px 14px;border-radius:10px;border:1px solid var(--ds-line-2);background:var(--ds-input-bg);color:inherit;tab-size:2;transition:border-color .12s ease,box-shadow .12s ease}",
	".dshs-code:focus{outline:none;border-color:var(--ds-a);box-shadow:0 0 0 2.5px var(--ds-a-soft)}",
	".dshs-md{display:flex;flex-direction:column;gap:8px;padding:14px 16px;border-radius:10px;border:1px solid var(--ds-line);background:var(--ds-input-bg);font-size:12.5px;line-height:1.68;max-height:460px;overflow:auto}",
	".dshs-md h1,.dshs-md h2,.dshs-md h3{margin:6px 0 2px;line-height:1.35;letter-spacing:-.01em}",
	".dshs-md h1{font-size:15px;padding-bottom:5px;border-bottom:1px solid var(--ds-line)}.dshs-md h2{font-size:13.5px}.dshs-md h3{font-size:12.5px;opacity:.88}",
	".dshs-md p{margin:0}.dshs-md ul{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:3px}",
	".dshs-md blockquote{margin:0;padding:5px 10px;border-left:3px solid var(--ds-a-line);background:var(--ds-fill-2);border-radius:0 6px 6px 0;opacity:.88}",
	".dshs-md code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;padding:1px 5px;border-radius:5px;background:var(--ds-fill-2);border:1px solid var(--ds-line)}",
	".dshs-md pre{margin:0;padding:9px 11px;border-radius:8px;border:1px solid var(--ds-line);background:var(--ds-fill);overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:1.55}",
	".dshs-fm-grid{display:flex;flex-wrap:wrap;gap:6px;padding-bottom:8px;margin-bottom:4px;border-bottom:1px dashed var(--ds-line-2)}",
	".dshs-list{display:flex;flex-direction:column;gap:7px}",
	".dshs-item{display:flex;align-items:center;gap:12px;padding:10px 13px;border-radius:10px;border:1px solid var(--ds-line);border-bottom-color:var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi);cursor:pointer;min-width:0;transition:background-color .12s ease,border-color .12s ease}",
	".dshs-item:hover{border-color:var(--ds-line-hover);background:var(--ds-fill-2)}",
	".dshs-item.is-static{cursor:default}",
	".dshs-item.is-static:hover{background:var(--ds-fill);border-color:var(--ds-line-2)}",
	".dshs-item.is-sel{border-color:var(--ds-a-line);background:var(--ds-a-soft)}",
	".dshs-item.has-drawer{border-radius:10px 10px 0 0;border-bottom-color:var(--ds-line);background:var(--ds-fill-2)}",
	".dshs-drawer{display:flex;flex-direction:column;gap:9px;padding:12px 14px 12px 16px;border-radius:0 0 10px 10px;border:1px solid var(--ds-line-2);border-top:0;background:color-mix(in srgb,var(--ds-a) 3.5%,var(--ds-fill));box-shadow:inset 3px 0 0 var(--ds-a)}",
	".dshs-preview-box{display:flex;flex-direction:column;gap:7px;padding:12px 14px 12px 16px;border-radius:10px;border:1px solid var(--ds-line-2);background:color-mix(in srgb,var(--ds-a) 3.5%,var(--ds-fill));box-shadow:inset 3px 0 0 var(--ds-a);font-size:12px;max-height:280px;overflow:auto}",
	".dshs-draft-card{display:flex;flex-direction:column;gap:8px;padding:11px 13px;border-radius:10px;border:1px solid var(--ds-line);border-bottom-color:var(--ds-line-2);background:var(--ds-fill);box-shadow:var(--ds-edge-hi)}",
	".dshs-source-pre{margin:0;padding:10px 12px;border-radius:8px;border:1px solid var(--ds-line);background:var(--ds-input-bg);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:1.55;white-space:pre-wrap;word-break:break-all;max-height:220px;overflow:auto}",
	".dshs-diff{border:1px solid var(--ds-line-2);border-radius:9px;background:var(--ds-input-bg);max-height:240px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:1.5}",
	".dshs-diff-row{display:grid;grid-template-columns:36px 18px 1fr;padding:1px 10px 1px 0;white-space:pre-wrap;word-break:break-all}",
	".dshs-diff-ln{text-align:right;padding-right:8px;opacity:.38;user-select:none;font-variant-numeric:tabular-nums}",
	".dshs-diff-mk{user-select:none;font-weight:600}",
	".dshs-diff-row.is-add{background:color-mix(in srgb,var(--ds-ok) 11%,transparent);color:var(--ds-ok-text)}",
	".dshs-diff-row.is-del{background:color-mix(in srgb,var(--ds-bad) 10%,transparent);color:var(--ds-bad-text)}",
	".dshs-timeline{display:flex;flex-direction:column;gap:0;position:relative;padding-left:18px}",
	".dshs-timeline::before{content:\"\";position:absolute;left:5px;top:10px;bottom:10px;width:1.5px;background:var(--ds-line-2)}",
	".dshs-tl-item{position:relative;padding:7px 0}",
	".dshs-tl-dot{position:absolute;left:-16.5px;top:14px;width:8px;height:8px;border-radius:50%;background:var(--ds-fill-3);border:1.8px solid var(--ds-a)}",
	".dshs-main{flex:1 1 auto;min-width:0}",
	".dshs-name{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}",
	".dshs-name>b{font-weight:600;font-size:13px;word-break:break-all}",
	".dshs-desc{font-size:12px;opacity:.62;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".dshs-meta{font-size:11.5px;opacity:.56;margin-top:2px;word-break:break-all}",
	".dshs-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto}",
	".dshs-row-chev{opacity:.28;flex:0 0 auto;transition:opacity .12s ease,transform .12s ease}",
	".dshs-item:hover .dshs-row-chev{opacity:.78;transform:translateX(2px)}",
	"@media (hover:hover){.dshs-item .dshs-reveal{opacity:0;transition:opacity .12s ease}.dshs-item:hover .dshs-reveal,.dshs-item:focus-within .dshs-reveal{opacity:1}}",
	".dshs-dot{width:8px;height:8px;border-radius:50%;flex:0 0 auto;background:color-mix(in srgb,currentColor 24%,transparent)}",
	".dshs-dot.is-on{background:var(--ds-ok);box-shadow:0 0 0 3px color-mix(in srgb,var(--ds-ok) 18%,transparent)}",
	".dshs-dot.is-idle{background:transparent;border:1.8px solid color-mix(in srgb,currentColor 42%,transparent)}",
	".dshs-dot.is-bad{background:var(--ds-bad);box-shadow:0 0 0 3px color-mix(in srgb,var(--ds-bad) 20%,transparent)}",
	".dshs-dot.is-off{background:color-mix(in srgb,currentColor 18%,transparent)}",
	".dshs-tag{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;line-height:1.65;padding:0 7px;border-radius:999px;background:var(--ds-fill-2);white-space:nowrap;font-weight:500;font-variant-numeric:tabular-nums}",
	".dshs-tag.is-muted{background:transparent;border:1px solid var(--ds-line);opacity:.68;font-weight:400}",
	".dshs-tag.is-ok{background:color-mix(in srgb,var(--ds-ok) 15%,transparent);color:var(--ds-ok-text)}",
	".dshs-tag.is-warn{background:color-mix(in srgb,var(--ds-warn) 16%,transparent);color:var(--ds-warn-text)}",
	".dshs-tag.is-bad{background:color-mix(in srgb,var(--ds-bad) 15%,transparent);color:var(--ds-bad-text)}",
	".dshs-tag.is-accent{background:var(--ds-a-soft);color:var(--ds-a-text)}",
	".dshs-tag.is-line{background:transparent;border:1px solid var(--ds-line-2);opacity:.78}",
	".dshs-tool-row{display:flex;align-items:center;gap:9px;font-size:12px;padding:5px 8px;border-radius:7px;transition:background-color .11s ease,opacity .12s ease}",
	".dshs-tool-row:hover{background:var(--ds-fill-2)}",
	".dshs-tool-row.is-denied{opacity:.48}",
	".dshs-tool-row.is-denied .dshs-tool-name{text-decoration:line-through}",
	".dshs-cred-box{display:flex;flex-direction:column;gap:4px;margin-top:7px;padding:7px 10px;border-radius:8px;background:var(--ds-fill-2);border:1px solid var(--ds-line);font-size:11px}",
	".dshs-micro-btn{font-size:10.5px;padding:1px 7px;border-radius:5px;border:1px solid var(--ds-line);background:var(--ds-fill);color:inherit;opacity:.76;cursor:pointer;font-family:inherit;white-space:nowrap;flex:0 0 auto;transition:background-color .11s ease,border-color .11s ease,opacity .11s ease,color .11s ease}",
	".dshs-micro-btn:hover:not(:disabled){opacity:1;background:var(--ds-fill-3);border-color:var(--ds-line-2);color:var(--ds-a-text)}",
	".dshs-micro-btn:disabled{opacity:.38;cursor:not-allowed}",
	".dshs-switch{appearance:none;-webkit-appearance:none;margin:0;position:relative;width:32px;height:18px;border-radius:999px;background:color-mix(in srgb,currentColor 22%,transparent);cursor:pointer;flex:0 0 auto;transition:background-color .12s ease}",
	".dshs-switch::before{content:\"\";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.22);transition:transform .12s ease}",
	".dshs-switch:checked{background:var(--ds-a)}.dshs-switch:checked::before{transform:translateX(14px)}",
	".dshs-switch:disabled{opacity:.38;cursor:not-allowed}",
	".dshs-toggle{display:inline-flex;align-items:center;gap:7px;font-size:12px;cursor:pointer;user-select:none;white-space:nowrap}",
	".dshs-check{appearance:none;-webkit-appearance:none;margin:0;width:15px;height:15px;border-radius:4px;border:1.4px solid var(--ds-line-hover);background:var(--ds-input-bg);cursor:pointer;flex:0 0 auto;display:inline-grid;place-items:center;transition:background-color .11s ease,border-color .11s ease}",
	".dshs-check:checked{background:var(--ds-a);border-color:var(--ds-a)}",
	".dshs-check:checked::after{content:\"\";width:8px;height:4.5px;border-left:1.8px solid #fff;border-bottom:1.8px solid #fff;transform:rotate(-45deg) translateY(-.5px)}",
	".dshs-check:disabled{opacity:.42;cursor:not-allowed}",
	".dshs-note{font-size:12px;padding:8px 12px;border-radius:9px;background:var(--ds-fill-2);white-space:pre-wrap;word-break:break-all;border-left:3px solid var(--ds-line-2)}",
	".dshs-note.is-err{background:color-mix(in srgb,var(--ds-bad) 9%,transparent);border-left-color:var(--ds-bad);color:var(--ds-bad-text)}",
	".dshs-note.is-warn{background:color-mix(in srgb,var(--ds-warn) 10%,transparent);border-left-color:var(--ds-warn)}",
	".dshs-note.is-info{border-left-color:var(--ds-a)}",
	".dshs-empty{padding:24px 18px;border-radius:11px;border:1px dashed var(--ds-line-2);background:color-mix(in srgb,currentColor 1.2%,transparent);text-align:center;font-size:12px;display:flex;flex-direction:column;align-items:center;gap:7px}",
	".dshs-empty-ico{width:34px;height:34px;border-radius:10px;background:var(--ds-fill-2);border:1px solid var(--ds-line);display:inline-grid;place-items:center;opacity:.68;margin-bottom:2px}",
	".dshs-empty-title{font-weight:600;font-size:12.5px;opacity:.86}",
	".dshs-empty-sub{font-size:11.5px;opacity:.56;max-width:420px}",
	".dshs-fold{border:1px solid var(--ds-line);border-bottom-color:var(--ds-line-2);border-radius:12px;background:var(--ds-fill);box-shadow:var(--ds-edge-hi);padding:0 14px}",
	".dshs-fold[open]{padding-bottom:14px}",
	".dshs-fold>summary{list-style:none;display:flex;align-items:center;gap:9px;margin:0 -14px;padding:10px 14px;cursor:pointer;user-select:none;font-size:12.5px;font-weight:600;border-radius:12px;transition:background-color .12s ease}",
	".dshs-fold[open]>summary{border-bottom:1px solid var(--ds-line);border-radius:12px 12px 0 0}",
	".dshs-fold>summary::-webkit-details-marker{display:none}",
	".dshs-fold>summary:hover{background:var(--ds-fill-2)}",
	".dshs-fold .dshs-chev{transition:transform .12s ease;opacity:.58}",
	".dshs-fold[open]>summary .dshs-chev{transform:rotate(90deg)}",
	".dshs-quote-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px}",
	".dshs-quote-box{padding:8px 10px;border-radius:8px;border:1px solid var(--ds-line);background:var(--ds-input-bg);font-size:11.5px;line-height:1.5}",
	".dshs-bar{height:5px;border-radius:999px;background:var(--ds-fill-3);overflow:hidden;width:64px;flex:0 0 auto}",
	".dshs-bar>i{display:block;height:100%;border-radius:999px;background:var(--ds-a)}",
	".dshs-pager{display:flex;align-items:center;justify-content:center;gap:8px;padding-top:4px;font-size:12px}",
	".dshs-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}",
	".dshs-sep{width:1px;height:15px;background:var(--ds-line-2);margin:0 4px;flex:0 0 auto}",
	".dshs-link{cursor:pointer;opacity:.65;user-select:none;white-space:nowrap;flex:0 0 auto}.dshs-link:hover{opacity:1;color:var(--ds-a-text)}",
	".dshs-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}",
	"@media (prefers-reduced-motion:reduce){.dshs-root *{transition:none!important}}"
].join("");

function ensureStudioStyles() {
	if (typeof document === "undefined" || !document.head) return;
	const prev = document.getElementById("dsh-studio-css");
	if (prev && prev.textContent === STUDIO_CSS) return;
	const el = prev || document.createElement("style");
	el.id = "dsh-studio-css";
	el.textContent = STUDIO_CSS;
	if (!prev) document.head.appendChild(el);
}
ensureStudioStyles();

/** 标题旁的内联 SVG 标记（无外链图标），放在强调色小方块里。 */
function StudioMark({ kind }) {
	const paths = {
		skill: "M4.5 5.2h7M4.5 8h7M4.5 10.8h4.5",
		mcp: "M5.5 3.5v3M10.5 3.5v3M4 6.5h8v2.2a4 4 0 0 1-8 0zM8 12.7v1.6",
		snapshot: "M3 5.5h2.2l1-1.6h3.6l1 1.6H13v6.8H3zM8 10.8a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8z",
		evolve: "M8 2.4l1.4 3.2 3.4.4-2.5 2.3.7 3.4L8 9.9l-3 1.8.7-3.4-2.5-2.3 3.4-.4z"
	};
	return h(
		"span",
		{ className: "dshs-mark", "aria-hidden": "true" },
		h(
			"svg",
			{ width: 16, height: 16, viewBox: "0 0 16 16" },
			h("path", { d: paths[kind] || paths.skill, fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" })
		)
	);
}

/** 面板标题：图标 + 名字 + 一句说明，右侧可放页签等。 */
function PanelHeader({ kind, title, sub, children }) {
	return h(
		"div",
		{ className: "dshs-head" },
		h(StudioMark, { kind }),
		h(
			"div",
			{ className: "dshs-grow" },
			h("div", { className: "dshs-title" }, title),
			sub ? h("div", { className: "dshs-sub" }, sub) : null
		),
		children
	);
}

/** 统计卡：数字 + 标签。tone = accent / warn / ok / bad。 */
function StatCard({ value, label, tone }) {
	return h("div", { className: tone ? "dshs-stat is-" + tone : "dshs-stat" }, h("b", {}, String(value)), h("span", {}, label));
}

/** 一组互斥选项（分段控件）。options = [[value, label, title?]]；busy 时不响应点击。 */
function Seg({ value, options, onChange, small, busy }) {
	return h(
		"div",
		{ className: "dshs-seg" + (small ? " is-sm" : "") + (busy ? " is-busy" : ""), role: "radiogroup" },
		options.map(([key, label, title]) =>
			h(
				"span",
				{
					key,
					role: "radio",
					tabIndex: 0,
					title,
					"aria-checked": value === key,
					className: value === key ? "is-on" : "",
					onClick: busy ? undefined : () => onChange(key),
					onKeyDown: (event) => {
						if (busy || (event.key !== "Enter" && event.key !== " ")) return;
						event.preventDefault();
						onChange(key);
					}
				},
				label
			)
		)
	);
}

/** 状态 / 错误提示条。 */
function Note({ tone, children }) {
	return h("div", { className: tone ? "dshs-note is-" + tone : "dshs-note", role: tone === "err" ? "alert" : "status" }, children);
}

/** 置顶轻量反馈横幅：带状态图标与一键关闭，避免提示沉底或列表剧烈跳动。 */
function ToastBar({ msg, err, onDismiss }) {
	const isErr = Boolean(err && String(err).trim() !== "");
	const content = isErr ? err : msg;
	if (!content || String(content).trim() === "") return null;
	return h(
		"div",
		{ className: isErr ? "dshs-toast is-err" : "dshs-toast", role: isErr ? "alert" : "status" },
		h(
			"span",
			{ className: "dshs-toast-ico", "aria-hidden": "true" },
			h(
				"svg",
				{ width: 14, height: 14, viewBox: "0 0 16 16" },
				h("path", {
					d: isErr ? "M8 2.4 14 13H2zM8 6.5v3.2M8 11.6h.01" : "M8 2.2a5.8 5.8 0 1 0 0 11.6A5.8 5.8 0 0 0 8 2.2zM5.6 8.2l1.6 1.6 3.3-3.4",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: 1.5,
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})
			)
		),
		h("span", { className: "dshs-grow", style: { wordBreak: "break-all" } }, content),
		typeof onDismiss === "function"
			? h(
					"button",
					{ type: "button", className: "dshs-micro-btn", onClick: onDismiss, title: "关闭提示", "aria-label": "关闭提示" },
					"✕"
				)
			: null
	);
}

/** 带线性内联图标的图形化空状态。 */
function EmptyState({ icon, title, sub, action }) {
	const paths = {
		search: "M7 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM10 10l3 3",
		box: "M2.5 5.2 8 2.6l5.5 2.6v5.6L8 13.4l-5.5-2.6zM2.5 5.2 8 7.8l5.5-2.6M8 7.8v5.6",
		trash: "M3.5 4.5h9M6 4.5V3.2h4v1.3M4.8 4.5l.6 8.2h5.2l.6-8.2",
		check: "M8 2.4a5.6 5.6 0 1 0 0 11.2A5.6 5.6 0 0 0 8 2.4zM5.6 8.1l1.6 1.6 3.3-3.4"
	};
	return h(
		"div",
		{ className: "dshs-empty" },
		h(
			"span",
			{ className: "dshs-empty-ico", "aria-hidden": "true" },
			h(
				"svg",
				{ width: 17, height: 17, viewBox: "0 0 16 16" },
				h("path", { d: paths[icon] || paths.box, fill: "none", stroke: "currentColor", strokeWidth: 1.35, strokeLinecap: "round", strokeLinejoin: "round" })
			)
		),
		title ? h("div", { className: "dshs-empty-title" }, title) : null,
		sub ? h("div", { className: "dshs-empty-sub" }, sub) : null,
		action || null
	);
}

/** 把时间戳格式化为友好的相对时间串（仅按时间差计算，不依赖系统区域设置）。 */
function relTime(value) {
	if (!value) return "—";
	const ms = typeof value === "number" ? value : Date.parse(String(value));
	if (!Number.isFinite(ms)) return String(value);
	const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
	if (diffSec < 60) return "刚刚";
	const min = Math.floor(diffSec / 60);
	if (min < 60) return min + " 分钟前";
	const hr = Math.floor(min / 60);
	if (hr < 24) return hr + " 小时前";
	const day = Math.floor(hr / 24);
	if (day < 30) return day + " 天前";
	return new Date(ms).toISOString().slice(0, 10);
}

/** 行内 Markdown 片段渲染（只转 React 节点，不用 innerHTML，彻底防 XSS）。 */
function renderInlineMd(line) {
	const parts = String(line ?? "").split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
	return parts.filter((p) => p !== "").map((part, idx) => {
		if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
			return h("code", { key: idx }, part.slice(1, -1));
		}
		if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
			return h("b", { key: idx }, part.slice(2, -2));
		}
		return part;
	});
}

/** 轻量安全的 Markdown + Frontmatter 排版预览组件（用于只读/编辑预览及轮次报告）。 */
function MarkdownPreview({ text }) {
	const raw = String(text ?? "");
	const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
	const fmPairs = [];
	if (fmMatch) {
		for (const line of fmMatch[1].split(/\r?\n/)) {
			const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.+)$/.exec(line.trim());
			if (kv) fmPairs.push([kv[1], kv[2].replace(/^["']|["']$/g, "")]);
		}
	}
	const body = fmMatch ? raw.slice(fmMatch[0].length) : raw;
	const lines = body.split(/\r?\n/);
	const blocks = [];
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		if (line.trim() === "") {
			i += 1;
			continue;
		}
		if (line.trimStart().startsWith("```")) {
			const codeLines = [];
			i += 1;
			while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
				codeLines.push(lines[i]);
				i += 1;
			}
			i += 1;
			blocks.push(h("pre", { key: "pre:" + i }, codeLines.join("\n")));
			continue;
		}
		const hMatch = /^(#{1,3})\s+(.+)$/.exec(line);
		if (hMatch) {
			const tag = "h" + hMatch[1].length;
			blocks.push(h(tag, { key: "h:" + i }, ...renderInlineMd(hMatch[2])));
			i += 1;
			continue;
		}
		if (/^\s*[-*]\s+/.test(line)) {
			const items = [];
			while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
				items.push(h("li", { key: "li:" + i }, ...renderInlineMd(lines[i].replace(/^\s*[-*]\s+/, ""))));
				i += 1;
			}
			blocks.push(h("ul", { key: "ul:" + i }, ...items));
			continue;
		}
		if (line.trimStart().startsWith(">")) {
			blocks.push(h("blockquote", { key: "q:" + i }, ...renderInlineMd(line.replace(/^\s*>\s?/, ""))));
			i += 1;
			continue;
		}
		blocks.push(h("p", { key: "p:" + i }, ...renderInlineMd(line)));
		i += 1;
	}
	return h(
		"div",
		{ className: "dshs-md" },
		fmPairs.length > 0
			? h(
					"div",
					{ className: "dshs-fm-grid" },
					...fmPairs.map(([k, v]) => h("span", { key: k, className: k === "name" ? "dshs-tag is-accent dshs-mono" : "dshs-tag is-muted", title: k + ": " + v }, k + ": " + (v.length > 52 ? v.slice(0, 52) + "…" : v)))
				)
			: null,
		...(blocks.length > 0 ? blocks : [h("span", { key: "empty", className: "dshs-sub" }, "（暂无正文内容）")])
	);
}

/** 分组标题行仍在用的几条内联样式（其余元素都改用上面的类名）。 */
const s = {
	badge: { fontSize: "10.5px", padding: "0 7px", borderRadius: "999px", background: "var(--ds-fill-2)", whiteSpace: "nowrap" },
	groupRow: {
		display: "flex",
		alignItems: "center",
		gap: "6px",
		padding: "5px 9px",
		marginTop: "4px",
		borderRadius: "7px",
		background: "var(--ds-fill-2)",
		borderLeft: "3px solid var(--ds-a-line)",
		cursor: "pointer",
		userSelect: "none"
	},
	groupName: { fontWeight: 600, fontSize: "12.5px", opacity: 0.95 },
	groupCount: { fontSize: "10.5px", opacity: 0.55, marginLeft: "2px" }
};

export { api, EmptyState, h, MarkdownPreview, Note, PanelHeader, relTime, s, Seg, StatCard, StudioMark, ToastBar };
