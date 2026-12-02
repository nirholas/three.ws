// Scene Studio: OpenUSD import.
//
// One path for a dropped file, a File > Import pick and the ?model= deep link. The stage is read
// with the shared loader (src/usd/usd-loader.js), so scale comes from the stage's metersPerUnit and
// the up axis is corrected, then the result is added through AddObjectCommand like any import
// (undo, autosave and the outliner behave as for a GLB).
//
// /scene is not cross-origin isolated, so the full OpenUSD engine cannot start here and the loader
// answers in its basic mode. What the stage carries is still kept on the object: the file summary
// in userData.usd, and a link to /usd, which runs the full engine for the layer stack, references,
// payloads and variant switching.

import { AddObjectCommand } from './vendor/js/commands/AddObjectCommand.js';

/**
 * Open a USD source and add it to the editor scene.
 *
 * @param {import('./vendor/js/Editor.js').Editor} editor
 * @param {File|Blob|ArrayBuffer|string} source A File, bytes or a URL.
 * @param {{ label?: string, name?: string }} [options]
 * @returns {Promise<{ object: import('three').Object3D, mode: string, limited: string|null }>}
 */
export async function addUsdToScene(editor, source, options = {}) {
	const { openUsd } = await import('../usd/usd-loader.js');
	const doc = await openUsd(source, options.name ? { name: options.name } : {});
	const object = doc.scene;
	object.name = (options.label || doc.name.replace(/\.(usd[azc]?)$/i, '') || 'USD stage').slice(0, 64);
	object.animations = [...(object.animations || []), ...(doc.animations || [])];
	const s = doc.summary;
	object.userData.usd = {
		file: s.file.name,
		engine: doc.mode,
		upAxis: s.stage.upAxis,
		metersPerUnit: s.stage.metersPerUnit,
		defaultPrim: s.stage.defaultPrim || null,
		layers: s.layers || [],
		arcs: s.arcs || [],
		variantSets: s.variantSets || [],
	};
	editor.execute(new AddObjectCommand(editor, object));
	editor.selectByUuid(object.uuid);
	return { object, mode: doc.mode, limited: s.limited || null };
}

/**
 * The same import with its outcome told to the user: a toast for the failure, with the way out,
 * and a pointer to /usd when the stage has composition the basic reader cannot show.
 */
export async function importUsdWithFeedback(editor, source, options = {}) {
	const { toast, toastError, toastSuccess } = await import('../shared/toast.js');
	const settle = toast(`Opening ${options.name || 'USD stage'}...`, { duration: 60000 });
	try {
		const result = await addUsdToScene(editor, source, options);
		settle?.();
		toastSuccess(
			result.mode === 'wasm'
				? 'USD stage added.'
				: 'USD stage added. Open it at /usd to switch variants and see layers, references and payloads.',
			{ duration: 6000 },
		);
		return result;
	} catch (error) {
		settle?.();
		toastError(`Could not open the USD stage: ${error.message}. Check the file at /usd, which names what is wrong with it.`, { duration: 8000 });
		return null;
	}
}
