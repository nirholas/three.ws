#!/usr/bin/env node
// Turns a transcript from demo/record-agent.mjs (a real Grok Build session) into the demo video and
// the four listing screenshots. The player replays the session: the user's prompts, the agent's
// messages, every tool call it made (the toolkit's calls with their real text and images; Grok's
// own file tools in one line each), and the agent's own edits as diffs. Waiting is shortened for
// the video; each toolkit call shows how long it really took.
//
// Usage: node demo/make-video.mjs --in <dir with transcript.json> --video <out.mp4> --shots <dir>
// Needs Playwright's Chromium (npx playwright-core install chromium-headless-shell) and ffmpeg.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const dir = path.resolve(arg('--in', 'demo/out'));
const video = path.resolve(arg('--video', path.join(dir, 'demo.mp4')));
const shots = path.resolve(arg('--shots', path.join(dir, 'shots')));
const T = JSON.parse(fs.readFileSync(path.join(dir, 'transcript.json'), 'utf8'));
fs.mkdirSync(shots, { recursive: true });

const dataUrl = (file) => `data:image/${path.extname(file).slice(1)};base64,${fs.readFileSync(path.join(dir, file)).toString('base64')}`;
const steps = T.steps.map((s) => (s.kind === 'call' ? { ...s, srcs: s.images.map(dataUrl) } : s));
const date = T.recordedAt.slice(0, 10);
const cost = `$${T.usage.costUsd.toFixed(2)}`;

/** search_replace / edit_file arguments → the lines it removed and added. */
function editLines(s) {
  const a = s.args ?? {};
  const before = String(a.old_string ?? a.old_str ?? '').split('\n');
  const after = String(a.new_string ?? a.new_str ?? a.content ?? '').split('\n');
  return [...before.filter((l) => l.trim() && !after.includes(l)).map((l) => '- ' + l), ...after.filter((l) => l.trim() && !before.includes(l)).map((l) => '+ ' + l)];
}
const isEdit = (s) => s.kind === 'call' && /search_replace|edit|write/.test(s.tool);
const brief = (s) => {
  const a = s.args ?? {};
  const target = a.target_file ?? a.file_path ?? a.path ?? a.target_directory ?? a.pattern ?? a.query ?? a.command ?? '';
  return `${s.tool} ${String(target).slice(0, 60)}`.trim();
};

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#0f1115;color:#e6e8eb;font:15px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,"DejaVu Sans Mono",monospace;overflow:hidden}
#app{display:grid;grid-template-columns:47% 53%;grid-template-rows:minmax(0,1fr);height:calc(100% - 44px);overflow:hidden}
#log{padding:16px 16px 0 18px;overflow:hidden;min-height:0;display:flex;flex-direction:column;justify-content:flex-end;gap:9px;border-right:1px solid #252a33}
#view{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:10px 14px 14px;background:#0b0d10;min-height:0;overflow:hidden}
#view img{max-width:100%;max-height:calc(100% - 30px);min-width:min(60%,100%);object-fit:contain;border-radius:6px;box-shadow:0 0 0 1px #252a33}
#view .tag{flex-shrink:0;font:13px system-ui,sans-serif;color:#9aa3b2;background:#151922;padding:3px 9px;border-radius:5px}
.m{border-radius:8px;padding:9px 11px;white-space:pre-wrap;word-break:break-word;flex-shrink:0}
.user{background:#1d2a3d;color:#dbe7ff}.user:before{content:"you  ";color:#7aa2f7;font-weight:700}
.agent{background:#1b1f2a;color:#e6e8eb;font:14px/1.45 system-ui,sans-serif}.agent:before{content:"grok  ";color:#bb9af7;font:700 14px ui-monospace,monospace}
.call{background:#1a1f27;color:#9ece6a}.call b{color:#e0af68}.call i{color:#7f8794;font-style:normal;float:right}
.res{background:#141820;color:#c0caf5;font-size:12.5px;max-height:260px;overflow:hidden}
.res .hit{color:#ff9e64;font-weight:700}
.own{background:transparent;color:#7f8794;font-size:12.5px;padding:2px 11px}
.edit{background:#141820;font-size:12px}.edit .add{color:#9ece6a}.edit .del{color:#f7768e}.edit .hdr{color:#7f8794}
.title{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0f1115;z-index:5;gap:14px;text-align:center}
.title h1{font:700 44px system-ui,sans-serif;margin:0}.title p{font:20px system-ui,sans-serif;color:#9aa3b2;margin:0;max-width:960px;line-height:1.5}
#cap{position:fixed;left:0;right:0;bottom:0;height:44px;display:flex;align-items:center;padding:0 18px;background:#151922;color:#9aa3b2;font:12.5px system-ui,sans-serif;border-top:1px solid #252a33}
.spin{color:#7f8794}
</style></head><body><div id="app"><div id="log"></div><div id="view"></div></div><div id="cap"></div><div id="title" class="title"></div>
<script>
const STEPS = ${JSON.stringify(steps).replace(/</g, '\\u003c')};
const log = document.getElementById('log'), view = document.getElementById('view'), cap = document.getElementById('cap'), title = document.getElementById('title');
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
function add(cls, html) { const d = document.createElement('div'); d.className = 'm ' + cls; d.innerHTML = html; log.appendChild(d); while (log.children.length > 5) log.removeChild(log.firstChild); return d; }
window.titleCard = (h, p) => { title.style.display = 'flex'; title.innerHTML = '<h1>' + h + '</h1><p>' + p + '</p>'; };
window.hideTitle = () => { title.style.display = 'none'; };
window.caption = (t) => { cap.textContent = t; };
window.user = (t) => add('user', esc(t));
window.agent = (t) => add('agent', esc(t));
window.own = (t) => add('own', esc(t));
window.callStart = (i) => { const s = STEPS[i]; const a = JSON.stringify(s.args); return add('call', '<b>' + s.tool + '</b> ' + esc(a.length > 110 ? a.slice(0, 110) + '…' : a) + '\\n<span class="spin">running…</span>'); };
window.callEnd = (i, lines, hits, tag) => {
  const s = STEPS[i];
  log.lastChild.querySelector('.spin').outerHTML = '<i>took ' + (s.ms / 1000).toFixed(1) + ' s</i>';
  const shown = s.result.split('\\n').filter((l) => l.trim() && !l.startsWith('{') && !l.startsWith('[image')).slice(0, lines);
  const re = hits ? new RegExp(hits, 'i') : null;
  add('res', shown.map((l) => re && re.test(l) ? '<span class="hit">' + esc(l) + '</span>' : esc(l)).join('\\n'));
  if (s.srcs.length) view.innerHTML = (tag ? '<span class="tag">' + esc(tag) + '</span>' : '') + '<img src="' + s.srcs[0] + '">';
};
window.edit = (file, lines, note) => add('edit', '<span class="hdr">edit ' + esc(file) + (note ? '  · ' + esc(note) : '') + '</span>\\n' + lines.map((l) => '<span class="' + (l[0] === '+' ? 'add' : 'del') + '">' + esc(l) + '</span>').join('\\n'));
</script></body></html>`;
fs.writeFileSync(path.join(dir, 'player.html'), html);

const W = 1280, H = 720;
const browser = await chromium.launch({ headless: true });
// Deterministic video: each state of the player is captured once and held for an exact duration
// (ffmpeg concat), so a slow or loaded machine changes how long rendering takes, not the video.
const fdir = path.join(dir, 'frames-seq');
fs.rmSync(fdir, { recursive: true, force: true });
fs.mkdirSync(fdir, { recursive: true });
const seq = [];
const context = await browser.newContext({ viewport: { width: W, height: H } });
const page = await context.newPage();
await page.goto('file://' + path.join(dir, 'player.html'));
const wait = async (ms) => {
  const f = path.join(fdir, `f${String(seq.length + 1).padStart(4, '0')}.png`);
  await page.screenshot({ path: f });
  seq.push([f, ms]);
};
const ev = (fn, ...a) => page.evaluate(([f, args]) => window[f](...args), [fn, a]);

const HITS = {
  screenshot_scene: 'no_lights|default_canvas_size|\\[error\\]|\\[warning\\]|Probe: no problems',
  optimize_model: 'MB →|SSIM|worst',
  render_model: 'Rendered',
  check_budget: 'PASS|OVER',
  inspect_model: 'triangles|MB',
  generate_embed: 'embed',
};
const firstSentence = (t) => {
  const l = t.replace(/\*\*/g, '').replace(/#+ /g, '').split('\n').filter((x) => x.trim())[0];
  return l.length <= 240 ? l : l.slice(0, l.lastIndexOf(' ', 240)) + ' …';
};

await ev('caption', `Real Grok Build session · ${T.agent.cli.replace(/ \(.*\)/, '')} · ${T.agent.model} · plugin installed from GitHub · the agent chose every call and edit · waits shortened, real durations shown · ${date} · ${cost} total`);
await ev('titleCard', 'three.ws 3D Toolkit in Grok Build', 'A real agent session, three prompts.<br>Black three.js canvas → probe → the agent fixes it → optimize the 17 MB GLB with visual proof → look at the result.');
await wait(2300);
await ev('hideTitle');

let screenshotN = 0;
let pendingOwn = [];
const flushOwn = async () => {
  if (!pendingOwn.length) return;
  await ev('own', `grok's own tools: ${pendingOwn.join(' · ')}`);
  pendingOwn = [];
  await wait(600);
};
// Consecutive edits by the agent are shown as one block.
let pendingEdit = null;
const flushEdit = async () => {
  if (!pendingEdit) return;
  const lines = pendingEdit.lines;
  await ev('edit', pendingEdit.file, lines.slice(0, 10).concat(lines.length > 10 ? [`+ … ${lines.length - 10} more lines`] : []), pendingEdit.n > 1 ? `the agent's ${pendingEdit.n} edits` : "the agent's edit");
  pendingEdit = null;
  await wait(1800);
};
const flush = async () => {
  await flushEdit();
  await flushOwn();
};
for (const [i, s] of steps.entries()) {
  if (s.kind === 'user') {
    await flush();
    await ev('user', s.text);
    await wait(1900);
  } else if (s.kind === 'assistant') {
    await flush();
    const final = !steps.slice(i + 1).some((x) => x.turn === s.turn && x.kind === 'call');
    await ev('agent', firstSentence(s.text));
    await wait(final ? 2400 : 2000);
  } else if (isEdit(s)) {
    await flushOwn();
    const file = s.args.file_path ?? s.args.target_file ?? 'file';
    if (pendingEdit && pendingEdit.file === file) {
      pendingEdit.lines.push(...editLines(s));
      pendingEdit.n++;
    } else {
      await flushEdit();
      pendingEdit = { file, lines: editLines(s), n: 1 };
    }
  } else if (s.mcp) {
    await flush();
    let tag = '';
    if (s.tool === 'screenshot_scene') tag = ['the page as the agent saw it first', 'after the agent\'s first edit: the probe catches a new problem', 'after the agent\'s fix', 'with the optimized model'][screenshotN++] ?? '';
    if (s.tool === 'optimize_model') tag = 'proof: same cameras before / after';
    if (s.tool === 'render_model') tag = '/3d-see: six views of the optimized model';
    await ev('callStart', i);
    await wait(700);
    const lines = { screenshot_scene: 7, optimize_model: 9, render_model: 3, check_budget: 4, inspect_model: 5, generate_embed: 2 }[s.tool] ?? 4;
    await ev('callEnd', i, lines, HITS[s.tool] ?? '', tag);
    await wait(s.images.length ? (s.tool === 'optimize_model' ? 3800 : s.tool === 'render_model' ? 2600 : 2100) : 900);
  } else if (s.kind === 'call' && s.tool !== 'search_tool') {
    await flushEdit();
    pendingOwn.push(brief(s));
  }
}
await flush();
await ev('titleCard', 'three.ws 3D Toolkit', `Render · inspect · validate · optimize · embed · debug blank canvases<br>Grok Build, Cursor, Claude Code and any MCP client · Apache-2.0<br><span style="font-size:16px">This session: ${steps.filter((s) => s.kind === 'call' && s.mcp).length} toolkit calls, ${T.usage.modelCalls} model calls, ${cost}</span>`);
await wait(2800);
await context.close();
await browser.close();

// Listing screenshots, 1600x1000: one headline and the session's real output per card.
const cardCss = `*{box-sizing:border-box}body{margin:0;width:1600px;height:1000px;background:#0f1115;color:#e6e8eb;font-family:system-ui,"DejaVu Sans",sans-serif;display:flex;flex-direction:column;padding:48px 64px;gap:28px}
h1{margin:0;font-size:46px;font-weight:700}h1 span{color:#7aa2f7}p.sub{margin:-12px 0 0;color:#9aa3b2;font-size:22px}
.row{flex:1;display:flex;gap:32px;min-height:0}.img{flex:1.4;display:flex;align-items:center;justify-content:center;background:#0b0d10;border-radius:14px;padding:18px;min-width:0}
.img img{max-width:100%;max-height:100%;border-radius:8px}pre{flex:1;margin:0;background:#141820;border-radius:14px;padding:22px;font:15px/1.5 ui-monospace,"DejaVu Sans Mono",monospace;color:#c0caf5;white-space:pre-wrap;overflow:hidden}
.hit{color:#ff9e64;font-weight:700}footer{color:#6b7380;font-size:15px}`;
const escH = (x) => x.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const pre = (text, n, hits) => escH(text.split('\n').filter((l) => l.trim() && !l.startsWith('{') && !l.startsWith('[image')).slice(0, n).join('\n')).split('\n').map((l) => (hits && new RegExp(hits, 'i').test(l) ? `<span class="hit">${l}</span>` : l)).join('\n');
const calls = (tool) => steps.filter((s) => s.kind === 'call' && s.mcp && s.tool === tool);
const foot = `<footer>three.ws 3D Toolkit · MCP server and plugin for Grok Build, Cursor, Claude Code and any MCP client · real output from a Grok Build session, ${date}</footer>`;
const shotsList = calls('screenshot_scene');
const embed = calls('generate_embed')[0];
const cards = [
  ['01-see-any-model.png', 'Let your agent <span>see</span> the model', '/3d-see → render_model: six auto-framed views, rendered with three.js in headless Chromium', calls('render_model')[0]?.srcs[0], pre(calls('render_model')[0]?.result ?? '', 10, 'Rendered|triangles')],
  ['02-why-blank-probe.png', 'Why is my canvas <span>black</span>?', '/3d-why-blank → screenshot_scene with probe: the screenshot plus checks that name the cause', shotsList[0]?.srcs[0], pre(shotsList[0]?.result ?? '', 16, 'no_lights')],
  ['03-optimize-proof.png', 'Optimize, with <span>proof</span>', 'optimize_model: same cameras before and after, SSIM per view, refuses a visible regression', calls('optimize_model')[0]?.srcs[0], pre(calls('optimize_model')[0]?.result ?? '', 18, 'MB →|SSIM')],
  ['04-embed-code.png', 'Embed code, <span>framed</span> to the model', `Right: generate_embed (three.js). Left: the page after the agent's fix, re-checked with screenshot_scene`, shotsList.at(-1)?.srcs[0], pre((embed?.result ?? '').replace(/^[\s\S]*?(?=<script type="module">)/, ''), 30, 'setMeshoptDecoder|camera.position|fitTo|AnimationMixer|scene.environment')],
];
const b2 = await chromium.launch({ headless: true });
const p2 = await b2.newPage({ viewport: { width: 1600, height: 1000 } });
for (const [file, h, sub, img, text] of cards) {
  if (!img) throw new Error(`no image for ${file}: the session did not make that call`);
  await p2.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${cardCss}</style></head><body><h1>${h}</h1><p class="sub">${sub}</p><div class="row"><div class="img"><img src="${img}"></div><pre>${text}</pre></div>${foot}</body></html>`);
  await p2.waitForTimeout(300);
  await p2.screenshot({ path: path.join(shots, file) });
}
await b2.close();

// The concat demuxer needs the last file listed twice (its duration is otherwise ignored).
const list = seq.map(([f, ms]) => `file '${f}'\nduration ${(ms / 1000).toFixed(3)}`).join('\n') + `\nfile '${seq.at(-1)[0]}'\n`;
fs.writeFileSync(path.join(fdir, 'list.txt'), list);
fs.mkdirSync(path.dirname(video), { recursive: true });
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(fdir, 'list.txt'), '-vf', 'fps=25,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-tune', 'stillimage', '-movflags', '+faststart', video]);
fs.rmSync(fdir, { recursive: true, force: true });
const dur = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', video]).toString().trim();
console.log(`wrote ${video} (${(+dur).toFixed(1)} s, ${(fs.statSync(video).size / 1e6).toFixed(1)} MB) and screenshots in ${shots}`);
