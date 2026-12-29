/**
 * The scoring model.
 *
 * Every check carries a weight and returns one of pass / warn / fail / skip,
 * together with the evidence that produced it. Skipped checks leave the
 * denominator, so a library with nothing deployed is not punished for having
 * nothing deployed, and a repository that publishes no package is not punished
 * for that either. The score answers one question: "of the promises this
 * repository makes, how many does it keep?"
 */

import { isDeadLink, isHealthyState } from './probe.js';

export const GRADES = [
	{ min: 90, grade: 'A', tone: 'good', label: 'Healthy' },
	{ min: 75, grade: 'B', tone: 'good', label: 'Solid' },
	{ min: 60, grade: 'C', tone: 'warn', label: 'Needs work' },
	{ min: 40, grade: 'D', tone: 'warn', label: 'Degraded' },
	{ min: 0, grade: 'F', tone: 'bad', label: 'Broken' }
];

export const gradeFor = (score) => GRADES.find((entry) => score >= entry.min) || GRADES[GRADES.length - 1];

const VALUE = { pass: 1, warn: 0.5, fail: 0, skip: null };

const DAY = 24 * 60 * 60 * 1000;

/** Every check with its weight. The docs page prints this table. */
export const CHECKS = {
	deployment: { title: 'Claimed deployments respond', weight: 20, detail: 'Every URL the repository presents as its running site is requested. Skipped when there is none.' },
	packages: { title: 'Advertised packages exist on npm', weight: 15, detail: 'Every package in an install command, and the name in package.json unless it is private, is looked up. Skipped when there are none.' },
	links: { title: 'README links resolve', weight: 12, detail: 'A sample of the other README links is requested. Login walls and rate limits do not count as dead.' },
	readme: { title: 'Has a real README', weight: 8, detail: 'A README under 600 bytes counts as a stub.' },
	docs: { title: 'Ships documentation beyond the README', weight: 8, detail: 'A docs/, doc/, documentation/, website/ or site/ directory. A README of 3,000 bytes or more earns half.' },
	activity: { title: 'Recently touched', weight: 8, detail: 'Pushed within 120 days passes, within 400 warns.' },
	license: { title: 'Declares a license', weight: 6, detail: 'GitHub must be able to classify it.' },
	'release-sync': { title: 'npm matches the committed version', weight: 6, detail: 'The package.json version against the latest tag on npm. Skipped when nothing is published.' },
	description: { title: 'Has a description', weight: 4, detail: 'The About field on GitHub.' },
	topics: { title: 'Discoverable by topic', weight: 3, detail: 'Three or more topics pass.' }
};

const check = (id, status, evidence, fix = '') => ({ id, title: CHECKS[id].title, weight: CHECKS[id].weight, status, evidence, fix });

const UNREAD = 'GitHub did not answer, so this could not be checked';

/**
 * @param {object} repo repository facts gathered by the scanner
 * @returns {{score:number, grade:object, checks:object[]}}
 */
export function scoreRepo(repo) {
	const checks = [];

	checks.push(
		repo.description
			? check('description', 'pass', repo.description)
			: check('description', 'fail', 'The repository has no description', 'Set the About description on GitHub.')
	);

	// null means it could not be read, which is not the same as having none.
	const readmeUnread = repo.readmeBytes === null;
	const readmeBytes = repo.readmeBytes || 0;
	// Packages are named in the README and package.json, deployments also by Pages.
	const packagesUnread = readmeUnread || repo.packageName === null;
	const deploymentsUnread = packagesUnread || repo.pagesUrl === null;
	checks.push(
		readmeUnread
			? check('readme', 'skip', UNREAD)
			: readmeBytes >= 600
				? check('readme', 'pass', `${readmeBytes.toLocaleString()} bytes`)
				: readmeBytes > 0
					? check('readme', 'warn', `Only ${readmeBytes} bytes, which is a stub`, 'Explain what it does, how to install it, and one runnable example.')
					: check('readme', 'fail', 'No README found', 'Add a README.md.')
	);

	checks.push(
		repo.license
			? check('license', 'pass', repo.license)
			: check('license', 'fail', 'GitHub detects no license', 'Add a LICENSE file GitHub can classify.')
	);

	checks.push(
		repo.hasDocsDir
			? check('docs', 'pass', 'A docs/ directory is present')
			: repo.hasDocsDir === null || readmeUnread
				? check('docs', 'skip', UNREAD)
				: readmeBytes >= 3000
					? check('docs', 'warn', 'No docs/ directory, but the README is substantial')
					: check('docs', 'fail', 'No docs/ directory and a thin README', 'Add docs/ with a getting-started page and examples.')
	);

	// Deployment. Skipped entirely when the repository never claims to be running.
	const deployments = repo.deployments || [];
	if (deployments.length === 0) {
		checks.push(check('deployment', 'skip', deploymentsUnread ? UNREAD : 'This repository does not advertise a deployment'));
	} else {
		const healthy = deployments.filter((entry) => isHealthyState(entry.state));
		const ratio = healthy.length / deployments.length;
		const summary = `${healthy.length}/${deployments.length} responding`;
		const broken = deployments.filter((entry) => !isHealthyState(entry.state));
		const detail = broken.length ? `${summary}. Failing: ${broken.map((entry) => `${entry.url} (${entry.state})`).join(', ')}` : summary;
		checks.push(
			ratio === 1
				? check('deployment', 'pass', detail)
				: ratio > 0
					? check('deployment', 'warn', detail, 'Repoint or remove the URLs that no longer serve.')
					: check('deployment', 'fail', detail, 'No advertised URL returned a page. Redeploy, or remove the claim.')
		);
	}

	// README link rot.
	const links = repo.links || [];
	if (links.length === 0) {
		checks.push(check('links', 'skip', readmeUnread ? UNREAD : 'No external links to check'));
	} else {
		const dead = links.filter((entry) => isDeadLink(entry.state));
		const detail = dead.length ? `${dead.length}/${links.length} dead: ${dead.slice(0, 4).map((entry) => entry.url).join(', ')}` : `${links.length} checked, none dead`;
		checks.push(
			dead.length === 0
				? check('links', 'pass', detail)
				: dead.length / links.length <= 0.25
					? check('links', 'warn', detail, 'Fix or drop the dead links.')
					: check('links', 'fail', detail, 'More than a quarter of the checked links are dead. Fix or drop them.')
		);
	}

	// Advertised packages actually exist.
	const packages = repo.packages || { checked: [], missing: [] };
	if (!packages.checked.length) {
		checks.push(check('packages', 'skip', packagesUnread ? UNREAD : 'This repository advertises no npm package'));
	} else if (packages.missing.length) {
		checks.push(
			check(
				'packages',
				'fail',
				`${packages.missing.length} of ${packages.checked.length} are not on npm: ${packages.missing.join(', ')}`,
				'Publish them or correct the install instructions. Readers currently hit a 404.'
			)
		);
	} else if (packages.checked.every((entry) => entry.error)) {
		checks.push(check('packages', 'skip', `The registry could not be read: ${packages.checked[0].error}`));
	} else {
		const deprecated = packages.checked.filter((entry) => entry.deprecated);
		const failed = packages.checked.filter((entry) => entry.error).length;
		checks.push(
			deprecated.length
				? check('packages', 'warn', `Published, but deprecated: ${deprecated.map((entry) => entry.name).join(', ')}`)
				: check('packages', 'pass', `${packages.checked.length - failed} verified against the registry${failed ? `, ${failed} could not be looked up` : ''}`)
		);
	}

	// Published version matches the manifest.
	if (packages.ownPackage?.published && repo.packageVersion) {
		const same = packages.ownPackage.latest === repo.packageVersion;
		checks.push(
			same
				? check('release-sync', 'pass', `both at ${repo.packageVersion}`)
				: check('release-sync', 'warn', `manifest ${repo.packageVersion}, registry ${packages.ownPackage.latest}`, 'Publish the current version or bump the manifest.')
		);
	} else {
		checks.push(check('release-sync', 'skip', repo.packageName === null ? UNREAD : 'Nothing published to compare against'));
	}

	checks.push(
		repo.topics?.length >= 3
			? check('topics', 'pass', repo.topics.slice(0, 8).join(', '))
			: repo.topics?.length
				? check('topics', 'warn', `only ${repo.topics.length} topic(s)`)
				: check('topics', 'fail', 'No topics set', 'Add topics so the repository is findable.')
	);

	const pushedAt = repo.pushedAt ? Date.parse(repo.pushedAt) : NaN;
	const ageDays = Number.isFinite(pushedAt) ? Math.floor((Date.now() - pushedAt) / DAY) : null;
	checks.push(
		ageDays === null
			? check('activity', 'skip', 'No push timestamp')
			: ageDays <= 120
				? check('activity', 'pass', `last push ${ageDays} day(s) ago`)
				: ageDays <= 400
					? check('activity', 'warn', `last push ${ageDays} day(s) ago`)
					: check('activity', 'fail', `last push ${ageDays} day(s) ago`, 'Archive it, or ship the fix it has been waiting for.')
	);

	const graded = checks.filter((entry) => VALUE[entry.status] !== null);
	const total = graded.reduce((sum, entry) => sum + entry.weight, 0);
	const earned = graded.reduce((sum, entry) => sum + entry.weight * VALUE[entry.status], 0);
	const score = total === 0 ? 0 : Math.round((earned / total) * 100);

	return { score, grade: gradeFor(score), checks };
}

/** Fleet-level rollup used by the dashboard header and /api/fleet. */
export function summarise(repos) {
	const scored = repos.filter((repo) => typeof repo.score === 'number');
	const scores = scored.map((repo) => repo.score).sort((a, b) => a - b);
	const median = scores.length ? (scores.length % 2 ? scores[(scores.length - 1) / 2] : Math.round((scores[scores.length / 2 - 1] + scores[scores.length / 2]) / 2)) : 0;

	const deployments = repos.flatMap((repo) => repo.deployments || []);
	const links = repos.flatMap((repo) => repo.links || []);
	const missingPackages = repos.flatMap((repo) => (repo.packages?.missing || []).map((name) => ({ repo: repo.name, name })));

	const byGrade = {};
	for (const entry of GRADES) byGrade[entry.grade] = 0;
	for (const repo of scored) byGrade[repo.grade.grade] = (byGrade[repo.grade.grade] || 0) + 1;

	return {
		repos: repos.length,
		stars: repos.reduce((sum, repo) => sum + (repo.stars || 0), 0),
		medianScore: median,
		averageScore: scored.length ? Math.round(scored.reduce((sum, repo) => sum + repo.score, 0) / scored.length) : 0,
		byGrade,
		deployments: {
			total: deployments.length,
			healthy: deployments.filter((entry) => isHealthyState(entry.state)).length,
			byState: deployments.reduce((acc, entry) => ({ ...acc, [entry.state]: (acc[entry.state] || 0) + 1 }), {})
		},
		links: {
			total: links.length,
			dead: links.filter((entry) => isDeadLink(entry.state)).length
		},
		missingPackages
	};
}
