// Per-person undo for a Scene Studio room, on Y.UndoManager.
//
// The manager only tracks transactions written under this client's own origin
// (scene-sync.js), so Undo steps back this person's edits and never someone
// else's. Undoing writes inverse changes into the document, which the sync
// layer applies to the scene and every peer receives like any other edit.
//
// editor.undo / editor.redo (Edit menu, Ctrl+Z, Ctrl+Shift+Z) are routed here
// while a room is open. The editor's own history list keeps its entries so the
// menu's enabled state stays truthful; each Y undo moves one entry across.
import * as Y from 'yjs';
import { docMaps } from './doc-schema.js';
import { toast } from '../../shared/toast.js';

export function createUndo(editor, doc, origin) {
	const m = docMaps(doc);
	const manager = new Y.UndoManager([m.objects, m.geometries, m.materials, m.scene], {
		trackedOrigins: new Set([origin]),
		captureTimeout: 500,
	});
	const original = { undo: editor.undo, redo: editor.redo };
	const history = editor.history;

	const shift = (from, to) => {
		const cmd = from.pop();
		if (cmd) {
			to.push(cmd);
			editor.signals.historyChanged.dispatch(cmd);
		}
	};

	editor.undo = function () {
		if (!manager.canUndo()) return void toast('Nothing of yours to undo.');
		manager.stopCapturing();
		manager.undo();
		shift(history.undos, history.redos);
	};
	editor.redo = function () {
		if (!manager.canRedo()) return void toast('Nothing to redo.');
		manager.redo();
		shift(history.redos, history.undos);
	};

	return {
		manager,
		destroy() {
			editor.undo = original.undo;
			editor.redo = original.redo;
			manager.destroy();
		},
	};
}
