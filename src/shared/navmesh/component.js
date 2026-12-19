// The `navigable` scene component and the shared navigation service.
//
// `userData.components.navigable = { mode: 'walkable' | 'blocked' | 'ignore' }`
// marks how an object (and everything under it) counts in a bake; see
// geometry.js for the rules. While a scene plays, the scene runtime
// (src/shared/scene-components/runtime.js) holds one navigation service under
// services.get('navigation'): it loads the navmesh the scene saved
// (scene.userData.navmesh, written by Navmesh#toJSON) or bakes one, ticks the
// walks in progress from the runtime's own update loop, and can hand the bake
// to a NavGraph.

import { registerComponent } from '../scene-components/index.js';
import { NAV_MODES } from './geometry.js';
import { bakeNavmesh } from './bake.js';
import { loadNavmeshJSON } from './navmesh.js';
import { walkTo, WalkError } from './walk-to.js';
import { attachToNavGraph } from './index.js';

export const NAVIGATION_SERVICE = 'navigation';

/** The scene's saved navmesh JSON ({ v, bytes, params, stats }), or null. */
export function savedNavmesh(scene) {
	const saved = scene?.userData?.navmesh;
	return saved && saved.v === 1 && typeof saved.bytes === 'string' ? saved : null;
}

export class NavigationService {
	constructor(ctx) {
		this.ctx = ctx;
		this.navmesh = null;
		this.error = null;
		this._ready = null;
		this._tickers = new Set();
		this._walks = new Map(); // avatar -> AbortController
		this._navGraphs = new Set();
	}

	/** Resolves the navmesh (saved, else baked now), or null with this.error set. */
	ready() {
		if (!this._ready) {
			this._ready = (async () => {
				const saved = savedNavmesh(this.ctx.scene);
				try {
					this.navmesh = saved ? await loadNavmeshJSON(saved) : (await bakeNavmesh(this.ctx.scene, this.ctx.scene.userData?.navmeshParams || {})).navmesh;
				} catch (err) {
					// A damaged save is rebaked from the scene itself.
					if (saved) {
						try {
							this.navmesh = (await bakeNavmesh(this.ctx.scene, saved.params || {})).navmesh;
						} catch (err2) {
							this.error = err2;
						}
					} else {
						this.error = err;
					}
				}
				for (const g of this._navGraphs) if (this.navmesh) attachToNavGraph(g, this.navmesh);
				return this.navmesh;
			})();
		}
		return this._ready;
	}

	/** Route a NavGraph's findPath() through this navmesh once it is ready. */
	attachNavGraph(navGraph) {
		this._navGraphs.add(navGraph);
		if (this.navmesh) attachToNavGraph(navGraph, this.navmesh);
	}

	/** A ticker for walkTo() driven by the runtime's update(dt). */
	ticker = (cb) => {
		this._tickers.add(cb);
		return () => this._tickers.delete(cb);
	};

	/** Walk an avatar; a new walk for the same avatar cancels the old one. */
	async walkTo(avatar, target, opts = {}) {
		const navmesh = await this.ready();
		if (!navmesh) throw new WalkError('no_navmesh', this.error?.message || 'This scene has nothing to walk on.');
		this._walks.get(avatar)?.abort();
		const ac = new AbortController();
		this._walks.set(avatar, ac);
		const signal = opts.signal ? AbortSignal.any([opts.signal, ac.signal]) : ac.signal;
		try {
			return await walkTo(avatar, target, { ...opts, navmesh, signal, ticker: this.ticker });
		} finally {
			if (this._walks.get(avatar) === ac) this._walks.delete(avatar);
		}
	}

	stopWalking(avatar) {
		const ac = this._walks.get(avatar);
		if (!ac) return false;
		ac.abort();
		return true;
	}

	isWalking(avatar) {
		return this._walks.has(avatar);
	}

	update(dt) {
		for (const cb of [...this._tickers]) cb(dt);
	}

	dispose() {
		for (const ac of this._walks.values()) ac.abort();
		this._walks.clear();
		this._tickers.clear();
		this.navmesh?.dispose();
		this.navmesh = null;
	}
}

/** The runtime's one navigation service, created on first use. */
export function navigationService(ctx) {
	let svc = ctx.services.get(NAVIGATION_SERVICE);
	if (!svc) {
		svc = new NavigationService(ctx);
		ctx.services.set(NAVIGATION_SERVICE, svc);
	}
	return svc;
}

registerComponent('navigable', {
	label: 'Navigation',
	description: 'How this object counts when the navmesh is baked: floor to walk on, an obstacle to walk around, or left out.',
	schema: [{ key: 'mode', type: 'enum', options: [...NAV_MODES], label: 'Navigation' }],
	defaults: { mode: 'walkable' },
	attach(object, data, ctx) {
		// The data is read by the bake itself (geometry.js); attaching makes
		// sure the scene's navigation is ready by the time someone walks.
		const svc = navigationService(ctx);
		svc.ready();
		return { object, mode: data.mode };
	},
});
