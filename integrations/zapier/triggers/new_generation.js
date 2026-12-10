'use strict';

// Polls the account's finished Forge models, newest first. Every lane a
// generation can finish on (the free lane, paid lanes, the unattended
// finalizer, a job started at three.ws/forge or by an API call) writes the same
// creation row, so each finished model shows up here exactly once.

const { ORIGIN, json, viewerUrl } = require('../lib/api');

const toGeneration = (m) => ({ ...m, viewerUrl: viewerUrl(m.glbUrl) });

const perform = async (z) => {
	const response = await z.request({ url: `${ORIGIN}/api/forge/mine`, params: { limit: 48 } });
	return (json(response).models || []).map(toGeneration);
};

module.exports = {
	key: 'new_generation',
	noun: '3D Model',
	display: {
		label: 'New 3D Model Generated',
		description: 'Triggers when a 3D model generation finishes on your account, from any source.',
	},
	operation: {
		perform,
		outputFields: [
			{ key: 'id', label: 'Creation ID' },
			{ key: 'title', label: 'Title' },
			{ key: 'prompt', label: 'Prompt' },
			{ key: 'glbUrl', label: 'GLB URL' },
			{ key: 'webGlbUrl', label: 'Web-Optimized GLB URL' },
			{ key: 'previewImageUrl', label: 'Preview Image URL' },
			{ key: 'viewerUrl', label: 'Viewer URL' },
			{ key: 'modelUrl', label: 'Model Page URL' },
			{ key: 'category', label: 'Category' },
			{ key: 'visibility', label: 'Visibility' },
			{ key: 'exportable', label: 'Exportable', type: 'boolean' },
			{ key: 'renamed', label: 'Renamed', type: 'boolean' },
			{ key: 'createdAt', label: 'Created At', type: 'datetime' },
		],
		sample: toGeneration({
			id: 'c6a4f43e-1049-4bee-86fc-4bba9f0b4b91',
			title: 'Low-poly game asset: blocky treasure chest with curved lid, front lock, and...',
			renamed: false,
			prompt: 'Low-poly game asset: blocky treasure chest with curved lid, front lock, and straps.',
			previewImageUrl: `${ORIGIN}/cdn/forge/anon/c6a4f43e-1049-4bee-86fc-4bba9f0b4b91.jpg`,
			glbUrl: `${ORIGIN}/cdn/forge/anon/c6a4f43e-1049-4bee-86fc-4bba9f0b4b91.glb`,
			webGlbUrl: `${ORIGIN}/cdn/forge/anon/c6a4f43e-1049-4bee-86fc-4bba9f0b4b91.web.glb`,
			category: 'scene',
			visibility: 'unlisted',
			exportable: true,
			modelUrl: `${ORIGIN}/m/c6a4f43e-1049-4bee-86fc-4bba9f0b4b91`,
			createdAt: '2026-12-08T07:42:37.322Z',
		}),
	},
};
