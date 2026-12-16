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
const here = location.pathname.replace(/\/$/, '') || '/';
document.body.insertAdjacentHTML('afterbegin', '<nav class="tabs" aria-label="Demos">' + [['/', 'Get paid'], ['/hire', 'Hire'], ['/company', 'Company']]
  .map(([href, name]) => `<a href="${href}"${href === here ? ' aria-current="page"' : ''}>${name}</a>`).join('') + '</nav>');
for (const a of document.querySelectorAll('.tabs a')) a.hash = location.hash;
