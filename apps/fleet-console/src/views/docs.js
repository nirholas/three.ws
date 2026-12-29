/** The help page: how a score is made, the probe states, badges and the API. */

import { esc, attr, page } from './html.js';
import { CHECKS, GRADES } from '../score.js';
import { PROBE_STATES } from '../probe.js';

/** Markdown for one badge. The script below puts this console's own address in. */
function badgeRow(alt, path) {
	return `<tr><td><img src="${attr(path)}" alt="${attr(alt)} badge"></td><td class="mono" data-badge="${attr(path)}" data-alt="${attr(alt)}">![${esc(alt)}](https://YOUR-CONSOLE${esc(path)})</td></tr>`;
}

export function docsPage({ owner, snapshot }) {
	const example = snapshot?.repos?.[0]?.name || 'your-repo';
	const examplePath = `/badge/${encodeURIComponent(example)}`;
	const body = `<section class="hero">
  <h1>How Fleet Console works</h1>
  <p class="lede">Fleet Console takes a GitHub owner, reads what every repository claims about itself, and then checks those
  claims by requesting the URLs and looking up the packages.</p>
</section>

<section class="panel"><h2>The measurement loop</h2><div class="pad">
<ol style="margin:0;padding-left:20px;color:var(--muted);line-height:1.75">
  <li><strong style="color:var(--text)">Enumerate.</strong> The public repositories owned by <code>${esc(owner)}</code>, most stars first. Forks and archived repositories are left out unless the settings include them.</li>
  <li><strong style="color:var(--text)">Read the claims.</strong> The README, the root <code>package.json</code>, the repository homepage field, and the published GitHub Pages URL.</li>
  <li><strong style="color:var(--text)">Separate promises from references.</strong> A link labelled "live demo" (on the same host, when there is a homepage or Pages address), a link on a known hosting provider, a host that spells out the repository name, or the homepage field is a deployment claim. Everything else is an ordinary outbound link, checked for rot but never treated as a broken deployment.</li>
  <li><strong style="color:var(--text)">Probe.</strong> Each URL is requested and classified by outcome. Addresses on private networks are refused. Long READMEs are sampled.</li>
  <li><strong style="color:var(--text)">Verify the registry.</strong> Package names in install commands are looked up on npm.</li>
  <li><strong style="color:var(--text)">Score.</strong> Weighted checks, with skipped checks removed from the denominator.</li>
</ol>
</div></section>

<section class="panel"><h2>Weights</h2>
<div class="scroll"><table>
<thead><tr><th>Check</th><th>Weight</th><th>What it measures</th></tr></thead>
<tbody>${Object.values(CHECKS).map(({ title, weight, detail }) => `<tr><td>${esc(title)}</td><td class="mono">${weight}</td><td style="color:var(--muted)">${esc(detail)}</td></tr>`).join('')}</tbody>
</table></div>
<div class="pad" style="color:var(--muted);font-size:13px">
A check returns pass, warn, fail or skip. Pass earns its full weight, warn earns half, fail earns nothing, and skip is removed
from both sides of the fraction, so a repository is not marked down for a check that does not apply to it.
</div></section>

<section class="panel"><h2>Grades</h2><div class="pad"><div class="chips">
${GRADES.map((entry) => `<span class="chip ${entry.tone}">${esc(entry.grade)} &middot; ${entry.min}+ &middot; ${esc(entry.label)}</span>`).join('')}
</div></div></section>

<section class="panel"><h2>Probe states</h2><div class="pad"><div class="chips">
${Object.entries(PROBE_STATES).map(([key, value]) => `<span class="chip ${value.tone}">${esc(value.label)}</span>`).join('')}
</div>
<p style="color:var(--muted);font-size:13px;margin-bottom:0">"Is it up?" is not a boolean. A suspended hosting account returns 402,
an expired certificate fails the handshake, and a deleted DNS record never connects at all. Each needs a different fix, so each
gets its own state.</p>
</div></section>

<section class="panel"><h2>Badges</h2><div class="pad">
<p style="margin-top:0">Paste one into a README. GitHub can only show it when this console is reachable from the internet.</p>
<div class="scroll"><table>
<thead><tr><th>Badge</th><th>Markdown</th></tr></thead>
<tbody>
${badgeRow('fleet', '/badge/fleet.svg')}
${badgeRow('health', `${examplePath}.svg`)}
${badgeRow('deployment', `${examplePath}/deployment.svg`)}
</tbody></table></div>
</div></section>

<section class="panel"><h2>API</h2>
<div class="scroll"><table>
<thead><tr><th>Endpoint</th><th>Returns</th></tr></thead>
<tbody>
<tr><td class="mono"><a href="/api/fleet">GET /api/fleet</a></td><td>The whole snapshot, one slim record per repository. Add <code>?full=1</code> for every probe.</td></tr>
<tr><td class="mono"><a href="/api/attention">GET /api/attention</a></td><td>Only what is broken, ranked worst first. Built for automation.</td></tr>
<tr><td class="mono"><a href="/api/repo/${encodeURIComponent(example)}">GET /api/repo/:name</a></td><td>One repository with every check, probe and score point in its history.</td></tr>
<tr><td class="mono"><a href="/api/status">GET /api/status</a></td><td>Scan progress. Safe to poll.</td></tr>
<tr><td class="mono">POST /api/scan</td><td>Trigger a scan. Requires the <code>FLEET_SCAN_TOKEN</code> bearer token.</td></tr>
<tr><td class="mono"><a href="/healthz">GET /healthz</a></td><td>Liveness.</td></tr>
</tbody></table></div>
</section>

<section class="panel"><h2>Run it against your own fleet</h2><div class="pad">
<p style="margin-top:0">Set <code>FLEET_OWNER</code> to any GitHub user or organisation.</p>
<pre class="mono" style="background:var(--surface-2);padding:14px;border-radius:10px;overflow-x:auto;margin:0">FLEET_OWNER=your-org GITHUB_TOKEN=ghp_... npm start</pre>
<p style="color:var(--muted);font-size:13px;margin-bottom:0">Without a token GitHub allows 60 requests an hour, which covers a
handful of repositories.</p>
</div></section>

<p style="margin-top:26px"><a href="/">&larr; Back to the fleet</a></p>`;

	return page({
		title: 'How it works: Fleet Console',
		description: 'How Fleet Console scores repositories: the checks, the weights, the probe states and the API.',
		owner,
		body,
		script: `
document.querySelectorAll('[data-badge]').forEach(function(cell){
  cell.textContent = '!['+cell.dataset.alt+']('+location.origin+cell.dataset.badge+')';
});`
	});
}
