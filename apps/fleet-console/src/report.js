/** Views of a snapshot shared by the HTTP API, the command line and the MCP server. */

import { isDeadLink, isHealthyState } from './probe.js';
import { partialReasons } from './scan.js';

/**
 * Only what is broken, worst first. Built for automation, so it also says when
 * the scan did not see everything: an empty list then proves nothing.
 */
export function attention(snapshot) {
	const items = [];
	for (const repo of snapshot.repos) {
		for (const deployment of repo.deployments || []) {
			if (isHealthyState(deployment.state)) continue;
			items.push({ repo: repo.name, severity: 'high', kind: 'deployment_down', target: deployment.url, state: deployment.state, detail: deployment.detail || deployment.why });
		}
		for (const name of repo.packages?.missing || []) {
			items.push({ repo: repo.name, severity: 'high', kind: 'package_unpublished', target: name, state: 'not_found', detail: 'named by the repository but absent from the npm registry' });
		}
		for (const link of repo.links || []) {
			if (!isDeadLink(link.state)) continue;
			items.push({ repo: repo.name, severity: 'low', kind: 'dead_link', target: link.url, state: link.state, detail: link.detail || '' });
		}
		for (const check of repo.checks || []) {
			// These three are already listed one by one above.
			if (check.status !== 'fail' || check.id === 'deployment' || check.id === 'packages' || check.id === 'links') continue;
			items.push({ repo: repo.name, severity: 'medium', kind: `check_failed:${check.id}`, target: repo.name, state: 'fail', detail: check.fix || check.evidence });
		}
	}
	const rank = { high: 0, medium: 1, low: 2 };
	items.sort((a, b) => rank[a.severity] - rank[b.severity] || a.repo.localeCompare(b.repo));
	return { generatedAt: snapshot.generatedAt, owner: snapshot.owner, partial: Boolean(snapshot.partial), partialDetail: partialReasons(snapshot), count: items.length, items };
}

/** A repository without the full probe results, for lists. */
export const slim = (repo) => ({
	name: repo.name,
	description: repo.description,
	stars: repo.stars,
	language: repo.language,
	score: repo.score,
	grade: repo.grade?.grade || null,
	url: repo.htmlUrl,
	live: (repo.deployments || []).filter((entry) => isHealthyState(entry.state)).map((entry) => entry.url),
	broken: (repo.deployments || []).filter((entry) => !isHealthyState(entry.state)).map((entry) => ({ url: entry.url, state: entry.state })),
	unpublishedPackages: repo.packages?.missing || []
});
