// @vitest-environment jsdom
// Names inside a model file are free text. The editor shows them as written and
// never as markup, whichever panel or GUI row they appear in.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GUI } from 'dat.gui';
import { AnimationClip, BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture } from 'three';
import { TextureInspector } from '../src/editor/texture-inspector.js';
import { Viewer } from '../src/viewer.js';

const MARKUP = `<img src=x onerror="window.ran=1">'&`;

beforeEach(() => {
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
		clearRect() {},
		drawImage() {},
		fillRect() {},
		fillText() {},
		getImageData: () => ({ data: [] }),
	});
});
afterEach(() => {
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

describe('TextureInspector', () => {
	function open({ name = 'Skin', channel = 0, image = { width: 4, height: 4 } } = {}) {
		const map = new Texture(image);
		map.channel = channel;
		const content = new Group();
		content.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name, map })));
		const inspector = new TextureInspector({ content, gui: new GUI({ autoPlace: false }) }, {});
		inspector.rebuild();
		inspector._openPanel(inspector._lastTextures);
		document.querySelector('.texture-card').click();
		return inspector;
	}

	it('shows a material name as text in the card and the lightbox', () => {
		const inspector = open({ name: MARKUP });
		expect(document.querySelectorAll('img')).toHaveLength(0);
		expect(document.querySelector('.texture-card__mats').textContent).toBe(MARKUP);
		expect(document.querySelector('.texture-lightbox__footer').textContent).toBe(
			`Used by: ${MARKUP} · 1 mesh`,
		);
		inspector.dispose();
	});

	// KHR_texture_transform copies texCoord from the file onto the texture as is.
	it('shows a UV channel that is not a number as text', () => {
		const inspector = open({ channel: MARKUP });
		expect(document.querySelectorAll('img')).toHaveLength(0);
		expect(document.querySelector('.texture-lightbox__dim').textContent).toContain(`UV${MARKUP}`);
		inspector.dispose();
	});

	it('shows image dimensions as text', () => {
		const inspector = open({ image: { width: `"><img src=x>`, height: `"><img src=x>` } });
		expect(document.querySelectorAll('img')).toHaveLength(0);
		inspector.dispose();
	});
});

describe('Viewer GUI rows', () => {
	it('shows clip, morph target and camera names as text', () => {
		const gui = new GUI({ autoPlace: false });
		const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
		mesh.morphTargetInfluences = [0];
		mesh.morphTargetDictionary = { [MARKUP]: 0 };
		const camera = new Group();
		camera.isCamera = true;
		camera.name = MARKUP;
		const content = new Group().add(mesh, camera);
		const viewer = {
			content,
			clips: [new AnimationClip(MARKUP, 1, []), new AnimationClip('Walk', 1, [])],
			state: { camera: 'x', actionStates: {} },
			mixer: { clipAction: () => ({ play() {}, setEffectiveTimeScale() {} }) },
			morphCtrls: [],
			animCtrls: [],
			cameraFolder: gui.addFolder('Cameras'),
			morphFolder: gui.addFolder('Morph Targets'),
			animFolder: gui.addFolder('Animation'),
			setCamera: vi.fn(),
			invalidate() {},
		};
		const create = vi.spyOn(document, 'createElement');
		Viewer.prototype.updateGUI.call(viewer);
		// Rows are built detached, so look at every element made along the way.
		const made = create.mock.results.map((r) => r.value);
		expect(made.filter((el) => el.querySelector('img'))).toHaveLength(0);

		const rows = [...gui.domElement.querySelectorAll('.property-name')].map((el) => el.textContent);
		expect(rows).toContain(MARKUP);
		expect(rows).toContain(`1. ${MARKUP}`);
		expect(rows).toContain('2. Walk');

		const box = [...gui.domElement.querySelectorAll('li')]
			.find((li) => li.textContent === '2. Walk')
			.querySelector('input');
		document.body.append(gui.domElement);
		box.click();
		expect(viewer.state.actionStates).toEqual({ [`1. ${MARKUP}`]: true, '2. Walk': true });

		const select = gui.domElement.querySelector('select');
		expect([...select.options].map((o) => o.textContent)).toContain(MARKUP);
		select.value = MARKUP;
		select.dispatchEvent(new Event('change'));
		expect(viewer.setCamera).toHaveBeenCalledWith(MARKUP);
	});

	it('shows animation button names and labels as text', () => {
		const panel = document.createElement('div');
		panel.innerHTML = '<div class="anim-panel__grid"></div>';
		Viewer.prototype._renderAnimButtons.call({
			_animPanelEl: panel,
			_onAnimHotkey: () => {},
			animationManager: {
				getAnimationDefs: () => [{ name: MARKUP, label: MARKUP, icon: MARKUP }],
				isLoaded: () => true,
			},
		});
		expect(panel.querySelectorAll('img')).toHaveLength(0);
		expect(panel.querySelector('button').dataset.anim).toBe(MARKUP);
		expect(panel.querySelector('.anim-btn__label').textContent).toBe(MARKUP);
	});
});
