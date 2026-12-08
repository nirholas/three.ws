import { describe, it, expect, vi } from 'vitest';

const created = [];
vi.mock('postprocessing', async (importOriginal) => {
	const real = await importOriginal();
	class RecordingComposer {
		constructor() {
			this.passes = [];
			created.push(this);
		}
		addPass(p, index) {
			if (index === undefined) this.passes.push(p);
			else this.passes.splice(index, 0, p);
		}
		removePass(p) {
			this.passes = this.passes.filter((x) => x !== p);
		}
		setSize() {}
		render() {}
		dispose() {}
	}
	return { ...real, EffectComposer: RecordingComposer };
});

const { CinematicPipeline } = await import('../src/viewer/cinematic.js');
const { SkinSSSPass } = await import('../src/shared/realism/skin-sss.js');
const { Scene, PerspectiveCamera, Group, Mesh, BoxGeometry, MeshStandardMaterial } = await import('three');

const renderer = { capabilities: { maxSamples: 4 }, getPixelRatio: () => 1, getSize: (v) => v.set(640, 480) };

function build(realism) {
	const onUpdate = vi.fn();
	const fx = new CinematicPipeline(renderer, new Scene(), new PerspectiveCamera(), {
		width: 640,
		height: 480,
		realism,
		onUpdate,
	});
	return { fx, composer: created.at(-1), onUpdate };
}

function avatar() {
	const g = new Group();
	const head = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: 'skin' }));
	head.name = 'Wolf3D_Head';
	g.add(head);
	return g;
}

describe('CinematicPipeline realism', () => {
	it('adds no pass when sss is off', () => {
		const { fx, composer } = build({ sss: false });
		expect(fx.sssEnabled).toBe(false);
		expect(composer.passes.some((p) => p instanceof SkinSSSPass)).toBe(false);
	});

	it('slots the scattering pass right after the scene render', () => {
		const { fx, composer } = build({ sss: true });
		expect(fx.sssEnabled).toBe(true);
		expect(composer.passes.indexOf(fx._sss)).toBe(composer.passes.indexOf(fx._renderPass) + 1);
	});

	it('only runs the pass while there is skin on stage', () => {
		const { fx } = build({ sss: true });
		expect(fx._sss.enabled).toBe(false);
		fx.setRealismContent(avatar());
		expect(fx._sss.enabled).toBe(true);
		fx.setRealismContent(null);
		expect(fx._sss.enabled).toBe(false);
	});

	it('creates and frees the pass when the option flips at runtime', () => {
		const { fx, composer, onUpdate } = build({ sss: false });
		fx.setRealismContent(avatar());
		fx.setRealism({ sss: true });
		expect(fx._sss.enabled).toBe(true);
		const pass = fx._sss;
		const dispose = vi.spyOn(pass, 'dispose');
		fx.setRealism({ sss: false });
		expect(dispose).toHaveBeenCalledOnce();
		expect(fx.sssEnabled).toBe(false);
		expect(composer.passes).not.toContain(pass);
		expect(onUpdate).toHaveBeenCalled();
	});

	it('hands the pass the skin meshes it tagged, and drops them when the stage clears', () => {
		const { fx } = build({ sss: true });
		const root = avatar();
		fx.setRealismContent(root);
		expect(fx._sss._skinMeshes).toEqual([root.children[0]]);
		fx.setRealismContent(null);
		expect(fx._sss._skinMeshes).toEqual([]);
		fx.setRealism({ sss: false });
		fx.setRealismContent(root);
		fx.setRealism({ sss: true });
		expect(fx._sss._skinMeshes).toEqual([root.children[0]]);
	});

	it('forwards content size and camera to the pass', () => {
		const { fx } = build({ sss: true });
		fx.setContentSize(3);
		expect(fx._sss.contentSize).toBe(3);
		const cam = new PerspectiveCamera();
		fx.setCamera(cam);
		expect(fx._sss.cameraRef).toBe(cam);
	});
});
