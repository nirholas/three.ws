// Service-catalog descriptor - the single written-once listing for this
// service. api/wk.js derives its /.well-known/x402.json resource entry from
// this file via api/_lib/service-catalog/index.js (toBazaarDiscovery), and
// the storefront projections read the same record.
// Do not re-add a hand-written mirror for this route in api/wk.js - edit this
// descriptor instead. The route itself is api/x402/product-shot.js; its
// description and input schema are the ones published here.

export default {
	slug: 'product-shot',
	title: 'Product Shots: Hero 3D Product in a Generated Scene',
	category: '3d',
	useCase: 'Ecommerce and ad creative - place a real 3D product in a generated scene while the product pixels stay untouched, with a signed content credential.',
	path: '/api/x402/product-shot',
	method: 'POST',
	free: false,
	status: 'live',
	priceAtomics: '80000',
	acceptsBuilder: 'standard',
	serviceName: 'three.ws Product Shots',
	tags: ['image', 'ecommerce', 'generative', 'provenance'],
	description:
		'three.ws Product Shots: pay $0.08 USDC per image to place a hero 3D product in a generated scene without ever redrawing it. ' +
		'Send the beauty, depth and edge passes rendered from your GLB and a prompt. The real product pixels are composited back ' +
		'through the mask and the output is rejected if SSIM inside the mask is below 0.98. Returns a full size PNG with a signed ' +
		'content credential naming the source asset, plus webp and jpeg exports.',
	input: {
		prompt: 'a marble kitchen counter, morning light',
		beauty: '<base64 png>',
		depth: '<base64 png>',
		edges: '<base64 png>',
		seed: 7,
	},
	inputSchema: {
		type: 'object',
		required: ['prompt', 'beauty', 'depth', 'edges'],
		properties: {
			prompt: { type: 'string', minLength: 3, maxLength: 600, description: 'The scene to paint around the product.' },
			beauty: { type: 'string', description: 'Base64 RGBA PNG of the product alone. Alpha is the mask.' },
			depth: { type: 'string', description: 'Base64 PNG scene depth, near is bright.' },
			edges: { type: 'string', description: 'Base64 PNG of the lit scene that edges are traced from.' },
			seed: { type: 'integer', minimum: 0, description: 'Reproducible seed. Random when omitted.' },
			steps: { type: 'integer', minimum: 10, maximum: 40, default: 28 },
			copy_line: { type: 'string', maxLength: 90, description: 'One caption line set in free space, never over the product.' },
			source_sha256: { type: 'string', description: 'sha256 of the source GLB, recorded in the content credential lineage.' },
			source_name: { type: 'string', maxLength: 120, description: 'Name of the source asset, recorded in the credential.' },
		},
	},
	// The shape fullShot() (api/_lib/product-shot.js) returns after settlement,
	// with the base64 image bodies elided. Directories render this as the result
	// card, so it is the shape a buyer sees before they decide to pay.
	outputExample: {
		tier: 'full',
		image: { mime: 'image/png', width: 1024, height: 1024, sha256: '4f7c1d0e9a55b7c1d0e9f4a2b7c1d0e9f4a2b7c1d0e9f4a2b7c1d0e9f4a2b7c1', b64: '<base64 png>' },
		formats: [
			{ format: 'webp', mime: 'image/webp', width: 1024, height: 1024, b64: '<base64 webp>', derived: true },
			{ format: 'jpeg', mime: 'image/jpeg', width: 1024, height: 1024, b64: '<base64 jpeg>', derived: true },
		],
		seed: 7,
		steps: 28,
		fidelity: { ssim: 1, threshold: 0.98, region: 'product mask' },
		credential: {
			issued: true,
			verify_url: 'https://three.ws/api/provenance?hash=4f7c1d0e9a55b7c1d0e9f4a2b7c1d0e9f4a2b7c1d0e9f4a2b7c1d0e9f4a2b7c1',
			issuer: 'AtteStIssuerExamp1eDoNotUse11111111111111111',
			source: ['source-glb:sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'source-name:mug.glb'],
		},
		model: {
			base: 'stabilityai/stable-diffusion-xl-base-1.0',
			controlnets: ['diffusers/controlnet-depth-sdxl-1.0', 'diffusers/controlnet-canny-sdxl-1.0'],
			device: 'cuda',
		},
	},
	storefronts: ['x402scan'],
};
