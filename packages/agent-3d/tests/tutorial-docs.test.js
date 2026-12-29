/**
 * The guides in docs/tutorials describe this package. These tests keep two
 * things in them true: every repo link opens a file this repo holds, and
 * every named gaze target they list is one SceneController.lookAt() accepts.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { describe, it, expect } from 'vitest';
import { Group, PerspectiveCamera } from 'three';

import { SceneController } from '../src/runtime/scene.js';

const PACKAGE = resolve(import.meta.dirname, '..');
const REPO = resolve(PACKAGE, '../..');
const TUTORIALS = resolve(REPO, 'docs/tutorials');
const guides = readdirSync(TUTORIALS)
	.filter((name) => name.endsWith('.md'))
	.map((name) => ({ name, path: resolve(TUTORIALS, name), text: readFileSync(resolve(TUTORIALS, name), 'utf8') }));

describe('tutorial guides', () => {
	it.each(guides)('$name links only to files in this repo or full URLs', ({ path, text }) => {
		const bad = [...text.matchAll(/\]\(([^)\s]+)\)/g)]
			.map(([, href]) => href)
			.filter((href) => !/^(https?:|#)/.test(href))
			.filter((href) => {
				const file = resolve(dirname(path), href.split('#')[0]);
				return !file.startsWith(REPO + sep) || !existsSync(file);
			});
		expect(bad).toEqual([]);
	});

	it('lists only gaze targets that lookAt() accepts', () => {
		const targets = guides.flatMap(({ text }) =>
			[...text.matchAll(/\.lookAt\(([^)]*)\)/g)].flatMap(([, args]) =>
				[...args.matchAll(/'([^']+)'/g)].map(([, target]) => target),
			),
		);
		expect(targets).toContain('camera');

		const rejected = [...new Set(targets)].filter((target) => {
			const scene = new SceneController({
				content: new Group(),
				activeCamera: new PerspectiveCamera(),
				scene: new Group(),
				invalidate() {},
				_afterAnimateHooks: [],
			});
			scene.lookAt(target);
			return scene._gazeTarget !== target;
		});
		expect(rejected).toEqual([]);
	});
});
