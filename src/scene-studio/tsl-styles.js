// Styles for the Scene Studio Nodes tab (tsl-editor.js, tsl-canvas.js,
// tsl-list-view.js, tsl-library.js), injected once. Site tokens
// (public/tokens.css) with fallbacks; one colour per port type so a wire says
// what it carries.

const STYLE_ID = 'tws-tsl-editor-styles';

export function ensureTslStyles() {
	if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
	const el = document.createElement('style');
	el.id = STYLE_ID;
	el.textContent = CSS;
	document.head.appendChild(el);
}

const CSS = `
.tws-tsl-panel {
	--tsl-ink: var(--ink, #e8e8ec); --tsl-dim: var(--ink-dim, #9a9aa8); --tsl-line: rgba(255,255,255,0.12); --tsl-line-strong: rgba(255,255,255,0.22);
	--tsl-bg: var(--bg-0, #0a0a0f); --tsl-card: #15151c; --tsl-focus: #6ee7b7; --tsl-danger: #ff7a8a;
	--t-float: #a1a1aa; --t-vec2: #fbbf24; --t-vec3: #60a5fa; --t-color: #f472b6; --t-texture: #34d399; --t-any: #71717a;
	display: flex; flex-direction: column; gap: 12px; padding: 10px; color: var(--tsl-ink);
	font: 400 12.5px/1.45 var(--font-body, system-ui, -apple-system, sans-serif);
}
.tws-tsl-panel * { box-sizing: border-box; }
.tsl-intro, .tsl-hint, .tsl-help { margin: 0; color: var(--tsl-dim); font-size: 11.5px; }
.tsl-visually-hidden { position: absolute !important; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.tsl-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.tsl-field { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: var(--tsl-dim); }
.tws-tsl-panel input:not([type=checkbox]):not([type=color]):not([type=file]), .tws-tsl-panel select, .tws-tsl-panel textarea {
	width: 100%; border: 1px solid var(--tsl-line-strong); border-radius: 6px; background: rgba(10,10,14,0.85); color: var(--tsl-ink);
	padding: 6px 7px; font: inherit; font-size: 12px; transition: border-color .15s;
}
.tws-tsl-panel textarea { resize: vertical; min-height: 44px; }
.tws-tsl-panel input:hover, .tws-tsl-panel select:hover, .tws-tsl-panel textarea:hover { border-color: rgba(255,255,255,0.34); }
.tws-tsl-panel :is(input, select, textarea, button, a, .tsl-node, .tsl-canvas):focus-visible { outline: 2px solid var(--tsl-focus); outline-offset: 2px; }
.tws-tsl-panel input[type=color] { width: 100%; height: 26px; padding: 1px; border: 1px solid var(--tsl-line-strong); border-radius: 6px; background: transparent; cursor: pointer; }
.tsl-check { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--tsl-dim); cursor: pointer; }
.tsl-check:has(input:disabled) { opacity: .5; cursor: default; }

.tsl-btn {
	appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-height: 28px; cursor: pointer;
	border: 1px solid var(--tsl-line-strong); border-radius: 6px; background: transparent; color: var(--tsl-ink);
	font: 600 11.5px/1 var(--font-body, system-ui, sans-serif); padding: 6px 9px; text-decoration: none; white-space: nowrap;
	transition: background .15s, border-color .15s, transform .05s;
}
.tsl-btn:hover:not(:disabled) { background: rgba(255,255,255,0.08); border-color: rgba(255,255,255,0.34); }
.tsl-btn:active:not(:disabled) { transform: translateY(1px); background: rgba(255,255,255,0.12); }
.tsl-btn:disabled { opacity: .45; cursor: default; }
.tsl-btn-primary { background: #e8e8ec; color: #0a0a0f; border-color: #e8e8ec; }
.tsl-btn-primary:hover:not(:disabled) { background: #fff; border-color: #fff; }
.tsl-btn-primary:active:not(:disabled) { background: #d4d4d8; }
.tsl-btn-danger { border-color: rgba(255,122,138,0.6); color: var(--tsl-danger); }
.tsl-btn-danger:hover:not(:disabled) { background: rgba(255,122,138,0.12); }
.tsl-btn-icon { min-width: 28px; padding: 4px 6px; font-size: 14px; }
.tsl-btn[aria-pressed="true"] { background: rgba(110,231,183,0.14); border-color: rgba(110,231,183,0.6); }

.tsl-describe { display: flex; flex-direction: column; gap: 6px; padding: 10px; border: 1px solid var(--tsl-line); border-radius: 10px; background: rgba(255,255,255,0.02); }
.tsl-describe-status { margin: 0; font-size: 11.5px; color: var(--tsl-dim); }
.tsl-describe-status:empty { display: none; }
.tsl-describe-status.is-error { color: var(--tsl-danger); }
.tsl-describe-status a { color: var(--tsl-ink); }

.tsl-stage { display: flex; flex-direction: column; gap: 6px; }
.tsl-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.tsl-toolbar .tsl-kind { width: auto; min-width: 0; flex: 1 1 110px; max-width: 160px; padding: 5px 6px; }
.tsl-toolbar-gap { flex: 1 1 0; }
.tsl-canvas-only { display: contents; }
.tsl-stage[data-view="list"] .tsl-canvas-only { display: none; }
.tsl-seg { display: inline-flex; }
.tsl-seg .tsl-btn:first-child { border-radius: 6px 0 0 6px; }
.tsl-seg .tsl-btn:last-child { border-radius: 0 6px 6px 0; margin-left: -1px; }
.tsl-views { position: relative; }
.tsl-help { font-size: 10.5px; }

.tsl-canvas {
	position: relative; height: 360px; overflow: hidden; border: 1px solid var(--tsl-line); border-radius: 10px; touch-action: none; cursor: grab;
	background-color: var(--tsl-bg);
	background-image: radial-gradient(circle, rgba(255,255,255,0.09) 1px, transparent 1.2px);
	background-size: var(--tsl-grid, 16px) var(--tsl-grid, 16px);
}
.tsl-canvas.is-panning { cursor: grabbing; }
.tsl-world { position: absolute; left: 0; top: 0; transform-origin: 0 0; will-change: transform; }
.tsl-wires { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
.tsl-wire { fill: none; stroke: var(--t-any); stroke-width: 2; opacity: .85; }
.tsl-wire.type-float { stroke: var(--t-float); } .tsl-wire.type-vec2 { stroke: var(--t-vec2); } .tsl-wire.type-vec3 { stroke: var(--t-vec3); }
.tsl-wire.type-color { stroke: var(--t-color); } .tsl-wire.type-texture { stroke: var(--t-texture); }
.tsl-wire.is-selected { stroke-width: 3; opacity: 1; }
.tsl-wire.is-temp { stroke-dasharray: 5 4; opacity: 1; }
.tsl-nodes { position: absolute; left: 0; top: 0; }
.tsl-node {
	position: absolute; left: 0; top: 0; width: 168px; border: 1px solid var(--tsl-line-strong); border-radius: 9px; background: var(--tsl-card);
	box-shadow: 0 6px 18px rgba(0,0,0,0.35); cursor: default; user-select: none; transition: border-color .15s, box-shadow .15s;
}
.tsl-node:hover { border-color: rgba(255,255,255,0.36); }
.tsl-node.is-selected { border-color: var(--tsl-focus); box-shadow: 0 0 0 1px var(--tsl-focus), 0 6px 18px rgba(0,0,0,0.4); }
.tsl-node.has-error { border-color: var(--tsl-danger); }
.tsl-node.is-output { width: 156px; background: #1b1b24; }
.tsl-node.is-unknown { border-style: dashed; border-color: var(--tsl-danger); }
.tsl-node.is-unknown .tsl-node-title { color: var(--tsl-danger); }
.tsl-node-head { display: flex; align-items: center; gap: 5px; padding: 6px 6px 5px 9px; border-bottom: 1px solid var(--tsl-line); cursor: grab; }
.tsl-node-title { font-weight: 650; font-size: 11.5px; }
.tsl-node-id { color: var(--tsl-dim); font-size: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.tsl-node-del { appearance: none; border: 0; background: transparent; color: var(--tsl-dim); width: 20px; height: 20px; border-radius: 5px; cursor: pointer; font-size: 14px; line-height: 1; }
.tsl-node-del:hover { background: rgba(255,122,138,0.15); color: var(--tsl-danger); }
.tsl-node-ports { display: flex; justify-content: space-between; padding: 4px 0; }
.tsl-node-ins, .tsl-node-outs { display: flex; flex-direction: column; }
.tsl-port { position: relative; display: flex; align-items: center; gap: 6px; height: 22px; font-size: 10.5px; color: var(--tsl-dim); }
.tsl-port.is-in { padding-left: 10px; }
.tsl-port.is-out { padding-right: 10px; flex-direction: row-reverse; }
.tsl-port-dot {
	width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--t-any); background: var(--tsl-card); cursor: crosshair; flex: none;
	margin-left: -16px; transition: transform .12s, background .12s;
}
.tsl-port.is-out .tsl-port-dot { margin-left: 0; margin-right: -16px; }
.tsl-port-dot:hover { transform: scale(1.3); }
.tsl-port.is-wired .tsl-port-dot, .tsl-port.is-out .tsl-port-dot { background: currentColor; }
.tsl-port-dot.type-float { border-color: var(--t-float); color: var(--t-float); } .tsl-port-dot.type-vec2 { border-color: var(--t-vec2); color: var(--t-vec2); }
.tsl-port-dot.type-vec3 { border-color: var(--t-vec3); color: var(--t-vec3); } .tsl-port-dot.type-color { border-color: var(--t-color); color: var(--t-color); }
.tsl-port-dot.type-texture { border-color: var(--t-texture); color: var(--t-texture); } .tsl-port-dot.type-any { border-color: var(--t-any); color: var(--t-any); }
.tsl-canvas.is-connecting .tsl-port.is-target-ok .tsl-port-dot { box-shadow: 0 0 0 3px rgba(110,231,183,0.45); }
.tsl-canvas.is-connecting .tsl-port.is-target-bad { opacity: .35; }
.tsl-canvas.is-connecting .tsl-port.is-target-ok.is-hover .tsl-port-dot { transform: scale(1.45); }
.tsl-node-params { display: flex; flex-direction: column; gap: 4px; padding: 4px 8px 8px; border-top: 1px solid var(--tsl-line); }
.tsl-param { display: grid; grid-template-columns: 58px 1fr; align-items: center; gap: 6px; font-size: 10.5px; color: var(--tsl-dim); }
.tsl-param.is-texture { grid-template-columns: 1fr; }
.tsl-param input, .tsl-param select { padding: 3px 5px !important; font-size: 11px !important; }
.tsl-param-note { font-size: 10px; color: var(--tsl-dim); }
.tsl-marquee { position: absolute; border: 1px dashed var(--tsl-focus); background: rgba(110,231,183,0.08); pointer-events: none; }

.tsl-empty {
	position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; gap: 8px; padding: 16px; border-radius: 10px;
	background: rgba(10,10,15,0.88); animation: tsl-fade .2s ease-out;
}
.tsl-stage[data-view="list"] .tsl-empty { position: static; background: rgba(255,255,255,0.02); border: 1px solid var(--tsl-line); }
.tsl-empty[hidden] { display: none; }
.tsl-empty h4 { margin: 0; font-size: 13px; }
.tsl-presets { display: flex; flex-direction: column; gap: 6px; }
.tsl-preset {
	appearance: none; display: flex; align-items: center; gap: 10px; text-align: left; padding: 8px; border-radius: 8px; cursor: pointer;
	border: 1px solid var(--tsl-line-strong); background: var(--tsl-card); color: var(--tsl-ink); font: inherit; transition: border-color .15s, transform .1s;
}
.tsl-preset:hover { border-color: var(--tsl-focus); }
.tsl-preset:active { transform: scale(0.99); }
.tsl-swatch { width: 38px; height: 38px; border-radius: 50%; flex: none; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.15); }
.tsl-preset-text { display: flex; flex-direction: column; gap: 1px; }
.tsl-preset-text span { color: var(--tsl-dim); font-size: 11px; }
.tsl-building { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 10px; border-radius: 10px; background: rgba(10,10,15,0.72); }
.tsl-building[hidden] { display: none; }
.tsl-building span { width: 42px; height: 54px; border-radius: 8px; background: linear-gradient(90deg, #1d1d26 0%, #2a2a36 50%, #1d1d26 100%); background-size: 200% 100%; animation: tsl-shimmer 1.1s linear infinite; }

.tsl-stage.is-expanded {
	position: fixed; z-index: 60; inset: calc(var(--nav-h, 69px) + 12px) 12px 12px 12px; padding: 12px; border-radius: 12px;
	background: #0d0d13; border: 1px solid var(--tsl-line-strong); box-shadow: 0 24px 80px rgba(0,0,0,0.6);
}
.tsl-stage.is-expanded .tsl-views { flex: 1; min-height: 0; }
.tsl-stage.is-expanded .tsl-canvas { height: 100%; }

.tsl-list { display: flex; flex-direction: column; gap: 8px; }
.tsl-list-nodes { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 360px; overflow-y: auto; }
.tsl-list-node { border: 1px solid var(--tsl-line); border-radius: 8px; padding: 8px; background: rgba(255,255,255,0.03); }
.tsl-list-head { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.tsl-list-head code { color: var(--tsl-dim); font-size: 10.5px; }
.tsl-list-type { margin-left: auto; font-size: 10.5px; color: var(--tsl-dim); }
.tsl-list-body { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; }
.tsl-list-field { display: flex; flex-direction: column; gap: 3px; font-size: 10.5px; color: var(--tsl-dim); }
.tsl-list-field em { font-style: normal; opacity: .75; }
.tsl-list-empty { color: var(--tsl-dim); padding: 8px 0; }
.tsl-list-outputs { border: 1px solid var(--tsl-line); border-radius: 8px; padding: 8px; display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; margin: 0; }
.tsl-list-outputs legend { padding: 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--tsl-dim); }

.tsl-issue { margin: 0; padding: 7px 9px; border-radius: 7px; font-size: 11.5px; color: var(--tsl-danger); background: rgba(255,122,138,0.08); border: 1px solid rgba(255,122,138,0.3); }
.tsl-issue[hidden] { display: none; }
.tsl-apply-row { display: flex; gap: 12px; align-items: flex-start; }
.tsl-apply-side { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 0; align-items: flex-start; }
.tsl-target { margin: 0; font-size: 11.5px; color: var(--tsl-dim); }
.tsl-preview { position: relative; width: 112px; height: 112px; flex: none; border-radius: 10px; overflow: hidden; background: #0d0d12; border: 1px solid var(--tsl-line); }
.tsl-preview canvas { width: 100%; height: 100%; display: block; }
.tsl-preview-msg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; margin: 0; padding: 8px; font-size: 10.5px; color: var(--tsl-dim); background: rgba(13,13,18,0.92); }
.tsl-preview-msg[hidden] { display: none; }

.tsl-library { display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--tsl-line); padding-top: 10px; }
.tsl-section-head { display: flex; align-items: baseline; justify-content: space-between; }
.tsl-section-head h4 { margin: 0; font-size: 11.5px; text-transform: uppercase; letter-spacing: .05em; color: var(--tsl-dim); }
.tsl-lib-count { font-size: 11px; color: var(--tsl-dim); }
.tsl-lib-save { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.tsl-lib-save .tsl-row, .tsl-lib-save .tsl-hint { grid-column: 1 / -1; }
.tsl-lib-save .tsl-hint:empty { display: none; }
.tsl-lib-paste[hidden] { display: none; }
.tsl-lib-paste { display: flex; flex-direction: column; gap: 6px; }
.tsl-lib-paste textarea { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
.tsl-lib-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.tsl-lib-item { display: flex; gap: 8px; padding: 7px; border: 1px solid var(--tsl-line); border-radius: 8px; background: rgba(255,255,255,0.02); transition: border-color .15s; }
.tsl-lib-item:hover { border-color: rgba(255,255,255,0.26); }
.tsl-lib-thumb { width: 44px; height: 44px; flex: none; border-radius: 50%; overflow: hidden; background: #1d1d26; }
.tsl-lib-thumb img { width: 100%; height: 100%; display: block; }
.tsl-lib-meta { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1; }
.tsl-lib-name { appearance: none; border: 0; padding: 0; background: none; color: var(--tsl-ink); font: 650 12.5px/1.3 inherit; text-align: left; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tsl-lib-name:hover { text-decoration: underline; }
.tsl-lib-tags { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.tsl-tag { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: rgba(255,255,255,0.08); color: var(--tsl-dim); }
.tsl-lib-nodes { font-size: 10px; color: var(--tsl-dim); }
.tsl-lib-actions { display: flex; flex-wrap: wrap; gap: 4px; }
.tsl-lib-actions .tsl-btn { min-height: 24px; padding: 4px 7px; font-size: 11px; }
.tsl-lib-item.is-skeleton .tsl-lib-thumb, .tsl-lib-item.is-skeleton .tsl-lib-meta span {
	background: linear-gradient(90deg, #1d1d26 0%, #2a2a36 50%, #1d1d26 100%); background-size: 200% 100%; animation: tsl-shimmer 1.1s linear infinite;
}
.tsl-lib-item.is-skeleton .tsl-lib-meta span { display: block; height: 10px; border-radius: 4px; width: 70%; }
.tsl-lib-item.is-skeleton .tsl-lib-meta span + span { width: 40%; }
.tsl-state { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 10px; border: 1px dashed var(--tsl-line-strong); border-radius: 8px; color: var(--tsl-dim); }
.tsl-state p { margin: 0; }
.tsl-state.is-error { border-color: rgba(255,122,138,0.4); color: var(--tsl-danger); }

@keyframes tsl-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
@keyframes tsl-fade { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
	.tsl-building span, .tsl-lib-item.is-skeleton .tsl-lib-thumb, .tsl-lib-item.is-skeleton .tsl-lib-meta span, .tsl-empty { animation: none; }
}
@media (max-width: 600px) {
	.tsl-canvas { height: 320px; }
	.tsl-lib-save { grid-template-columns: 1fr; }
	.tsl-apply-row { flex-direction: column; align-items: stretch; }
	.tsl-preview { align-self: center; }
	.tsl-stage.is-expanded { inset: calc(var(--nav-h, 69px) + 4px) 4px 4px 4px; }
}
`;
