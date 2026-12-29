// Shared by every page: the invite code, API calls, status line and tabs.
export const $ = (id) => document.getElementById(id);
export const invite = decodeURIComponent(location.hash.slice(1));
export const say = (text, bad) => { $('status').textContent = text; $('status').classList.toggle('bad', !!bad); };
export const play = (agent, clip) => { try { Promise.resolve(agent?.play?.(clip)).catch(() => {}); } catch { /* the body has not loaded */ } };
export const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
export async function api(path, body) {
  const options = body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-invite': invite }, body: JSON.stringify(body) } : {};
  const r = await fetch('/api/' + path, options).catch(() => { throw new Error('No connection. Try again.'); });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { code: data.code });
  return data;
}
export const basescan = (tx) => 'https://basescan.org/tx/' + tx;
export function needInvite(button) { if (!invite) { say('This demo needs its invite link.', true); button.disabled = true; } }
export async function copy(text, button) {
  const label = button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; } catch { button.textContent = 'Press and hold to copy'; }
  setTimeout(() => { button.textContent = label; }, 1800);
}
/** The work so far, as a short list with every payment linked to Base. */
export function steps(list, job) {
  const at = ['drawing', 'hiring', 'modeling'].indexOf(job.stage);
  const done = job.status === 'delivered';
  const rows = [
    ['ok', 'You paid the maker', job.display, job.transaction],
    [job.art ? 'ok' : 'now', job.art ? 'Drew the idea' : 'Drawing the idea…', ''],
    [job.purchase ? 'ok' : at > 0 ? 'now' : '', job.purchase ? `Hired ${job.purchase.seller} for the 3D work` : 'Hire a 3D agent', job.purchase?.display ?? '', job.purchase?.transaction],
    [job.model ? 'ok' : job.purchase && !done ? 'now' : '', job.model ? 'Delivered the model' : 'Deliver the model', job.model && job.purchase ? `Keeps $${((job.amount - job.purchase.amount) / 1e6).toFixed(2)}` : ''],
  ];
  list.replaceChildren(...rows.map(([state, text, value, tx]) => {
    const li = document.createElement('li'); li.className = state;
    const a = document.createElement('span'); a.textContent = text;
    const b = document.createElement('span');
    if (tx) { const link = document.createElement('a'); link.href = basescan(tx); link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = value; b.append(link); } else b.textContent = value;
    li.append(a, b); return li;
  }));
}
/** Puts the finished piece in `el`, and returns what its download button should do. */
export async function reveal(el, job) {
  const { showModel, showTrophy, downloadTrophy } = await import('/trophy.js');
  if (job.model) { await showModel(el, job.model, job.idea.title); return () => { const a = document.createElement('a'); a.href = job.model; a.download = `${job.idea.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.glb`; a.click(); }; }
  showTrophy(el, job.design); return () => downloadTrophy(job.design);
}
const here = location.pathname.replace(/\/$/, '') || '/';
document.body.insertAdjacentHTML('afterbegin', '<nav class="tabs" aria-label="Demos">' + [['/', 'Get paid'], ['/hire', 'Hire'], ['/company', 'Company']]
  .map(([href, name]) => `<a href="${href}"${href === here ? ' aria-current="page"' : ''}>${name}</a>`).join('') + '</nav>');
for (const a of document.querySelectorAll('.tabs a')) a.hash = location.hash;
