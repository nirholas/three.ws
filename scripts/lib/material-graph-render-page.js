// Browser side of scripts/material-graph-render.mjs. Loaded through the Vite
// dev server, so it compiles each graph with the product's own compiler and
// renders it on the same stage the Nodes tab preview uses.
import { WebGPURenderer } from 'three/webgpu';
import { compileGraphMaterial, createPreviewStage } from '../../src/scene-studio/tsl-editor.js';

export async function renderGraphs(graphs, size = 256) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	document.body.append(canvas);
	const renderer = new WebGPURenderer({ canvas, antialias: true, alpha: true, forceWebGL: true, preserveDrawingBuffer: true });
	await renderer.init();
	renderer.setSize(size, size, false);
	const { scene, camera, mesh } = await createPreviewStage(renderer);
	mesh.rotation.y = 0.6;
	const out = [];
	for (const graph of graphs) {
		if (!graph) {
			out.push({ error: 'no graph' });
			continue;
		}
		try {
			mesh.material = await compileGraphMaterial(graph);
			// Two frames: the first compiles the shader, the second has the PMREM environment ready.
			await renderer.renderAsync(scene, camera);
			await renderer.renderAsync(scene, camera);
			out.push({ png: canvas.toDataURL('image/png') });
		} catch (err) {
			out.push({ error: String(err?.message || err).slice(0, 200) });
		}
	}
	return { backend: renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL 2', out };
}
