// Scene Forge: the instructions that turn a sentence into a three-live scene
// script.
//
// The API reference is Google's own system-prompt snippet for three-live
// (three-live-guide.md beside this file, Apache-2.0, vendored from 1.5.1 with
// attribution). The rules below it are three.ws's: what the script must look
// like so the worker's build (validate, contact sheet, GLB, USDZ) and the page
// (live viewer, AR, sim play) can use it. A script that strays gets the
// compiler's real TL diagnostics back in a repair round (see forge.js), so the
// reference only steers the common case.

import { readFileSync } from 'node:fs';

export const MAX_PROMPT_LEN = 1_200;
export const MAX_SCRIPT_LEN = 200_000;

const GUIDE = readFileSync(new URL('./three-live-guide.md', import.meta.url), 'utf8')
	.replace(/^<!--[\s\S]*?-->\s*/, '')
	.trim();

export const SCENE_SYSTEM = `You are a senior technical artist writing procedural 3D scenes as three-live scene scripts (Google's sandboxed Three.js subset). You turn one request into ONE complete, good-looking scene that compiles to glTF and USDZ.

OUTPUT: exactly one fenced \`\`\`js block and nothing else. The script body runs with the globals THREE, scene and camera already defined. It must follow this template:

\`\`\`js
// title: Short scene name (2-6 words)
// summary: One sentence on what the scene shows.

const floor = new THREE.Mesh(
  new THREE.BoxGeometry(6, 0.1, 6),
  new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 })
);
floor.name = 'floor';
floor.position.y = -0.05;
scene.add(floor);

// ...the subject, built from named meshes and groups...

const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(3, 5, 4);
scene.add(key);
scene.add(new THREE.AmbientLight(0xffffff, 0.5));

camera.position.set(4, 3, 5);
camera.lookAt(0, 0.8, 0);
\`\`\`

THREE.WS RULES
- The first two lines are the // title: and // summary: comments, exactly in that form.
- Units are metres. Y is up. Rest the scene on y = 0: the lowest point of the subject (or the floor's top face) sits at y = 0. Keep the whole scene between about 0.3 m and 40 m across.
- Name every mesh and group with a short, unique, descriptive mesh.name (e.g. 'left-wheel', 'door-leaf'). Interactive, physics and spatial meshes MUST have names.
- Light every scene: at least one DirectionalLight plus an AmbientLight or HemisphereLight. Metallic materials need lights.
- Frame the scene: set camera.position and call camera.lookAt(...) so every mesh is in view and the subject fills most of the frame. Never put the camera inside a mesh.
- Use real materials and colour: MeshStandardMaterial or MeshPhysicalMaterial with sensible roughness and metalness, ProceduralTexture presets for wood, metal, brick and similar surfaces, and the domain kits (THREE.Mechanical, THREE.Architecture, THREE.Industrial, THREE.Science, THREE.Electronics) whenever the subject is one of their parts.
- Build with detail: compose the subject from many well-proportioned parts (Groups, CSG, Extrude, Lathe, Sweep, Loft, Pattern instancing) rather than a few raw boxes, but stay inside the quotas.
- Motion and behaviour come from userData traits, never from loops over time: userData.xr (orbit, physics, joint, character, agent, objective, zone, spawner, particles, grab...) and userData.interactivity (onSelect, onHoverIn, onStart). When the request is a game, level or simulation, use character, agent, zone, objective and integrity traits so it plays.
- Deterministic: no Math.random() without a fixed seed of your own (write a small seeded generator if you need variation). No timers, no async code, no network, no DOM, no requestAnimationFrame.
- Plain JavaScript only: const/let, functions, loops with a fixed bound. No import, no export, no require.

THREE-LIVE API REFERENCE (from Google's three-live LLM guide, Apache-2.0)

${GUIDE}`;

/** The first-turn user message for a fresh request. */
export function generateMessage(prompt) {
	return `Request: ${prompt}\n\nWrite the complete scene script.`;
}

/** The message for a refinement of an existing scene. */
export function refineMessage(prompt, code) {
	return `Here is the current scene script:\n\n\`\`\`js\n${code}\n\`\`\`\n\nChange request: ${prompt}\n\nReturn the complete updated script. Keep the mesh names that still apply, keep the title unless the scene changed identity, and keep every rule from the instructions.`;
}

/** First line of a diagnostic message, without the sandbox stack trace. */
function headline(message) {
	return String(message || '').split('\n')[0].trim().slice(0, 400);
}

/** Render compiler diagnostics as a list a model can act on. */
export function formatDiagnostics(diagnostics, { severities = ['error', 'warning'] } = {}) {
	return (Array.isArray(diagnostics) ? diagnostics : [])
		.filter((d) => severities.includes(d?.severity))
		.slice(0, 12)
		.map((d) => {
			const where = d.node ? ` (mesh '${d.node}')` : '';
			const hint = d.hint ? ` Fix: ${headline(d.hint)}` : '';
			return `- ${d.code || 'TL?'} ${d.severity}${where}: ${headline(d.message)}${hint}`;
		})
		.join('\n');
}

/**
 * The message that hands a failed or flawed build back to the model.
 * `problem` is { kind, message, diagnostics? }: kind 'compile' for a script the
 * compiler rejected, 'quality' for one that compiled with spatial warnings
 * (off-screen, floating, unlit, overlapping), 'export' when GLB export failed.
 */
export function repairMessage({ request, code, problem }) {
	const list = formatDiagnostics(problem?.diagnostics);
	const lead =
		problem?.kind === 'quality'
			? 'This scene script compiles, but the compiler flagged problems with how it looks:'
			: problem?.kind === 'export'
				? 'This scene script compiled but could not be exported to glTF:'
				: 'The three-live compiler rejected this scene script:';
	const detail = list || `- ${headline(problem?.message) || 'unknown error'}`;
	return `Request: ${request}\n\n${lead}\n\n\`\`\`js\n${code}\n\`\`\`\n\nCompiler diagnostics:\n${detail}\n\nFix every cause and return the complete corrected script. Use only the APIs in the reference. If a class or method is not listed there, build the shape another way. Keep the title, the mesh names and the scene's intent.`;
}

/** Pull the scene script out of a completion. */
export function extractScript(text) {
	const source = String(text || '');
	// A completion cut off by its token budget can lose the closing fence, so an
	// unterminated block still counts; the compiler will say if it is short.
	const fenced = /```(?:js|javascript|ts)?[ \t]*\n([\s\S]*?)(?:```|$)/i.exec(source);
	const body = fenced ? fenced[1] : /\bscene\.add\(/.test(source) ? source : '';
	return body.replace(/\r\n/g, '\n').trim().slice(0, MAX_SCRIPT_LEN);
}

/** Read the // title: and // summary: header a script carries. */
export function parseSceneMeta(code) {
	const head = String(code || '').split('\n').slice(0, 12);
	const pick = (key) => {
		const re = new RegExp(`^\\s*//\\s*${key}\\s*:\\s*(.+)$`, 'i');
		for (const line of head) {
			const m = re.exec(line);
			if (m) return m[1].trim().slice(0, key === 'title' ? 80 : 300);
		}
		return null;
	};
	return { title: pick('title'), summary: pick('summary') };
}
