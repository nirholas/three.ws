// Shared scene-component registry.
//
// Scene Studio, published scene builds and <three-scene> attach the same
// data-driven behaviours (navigation, physics, audio, particles, in-world UI)
// to scene objects. Each behaviour registers here once under a name; its data
// lives on `object.userData.components.<name>` as plain JSON, so it survives
// Scene Studio autosave (editor.toJSON()), the collab Yjs document, the publish
// zip and GLB export (glTF `extras`). The runner that brings components to life
// while a scene plays is ./runtime.js.
//
// Field names follow the three-live trait vocabulary in
// api/_lib/scene-forge/three-live-guide.md where a trait exists (`physics`,
// `joint`, `audio`, `particles`, `navigable`, `zone`, `character`), so a Scene
// Forge trait and a Scene Studio component mean the same thing.
//
// A component is registered as registerComponent(name, def), where def has:
//
//   schema    [{ key: 'mode', type: 'enum', options: ['walkable', 'blocked'], label: 'Navigation' }]
//   defaults  { mode: 'walkable' }
//   attach    (object, data, ctx) => handle, called by the runtime on start
//   detach    (handle, ctx), called on stop, in reverse attach order
//   update    (handle, dt, ctx), optional, every frame
//
// `schema` is a small field list (types: enum, number, integer, boolean,
// string, vec3) that editor panels render and that validateComponentData()
// uses to check agent or user input before it lands on an object.

const registry = new Map();

const FIELD_TYPES = new Set(['enum', 'number', 'integer', 'boolean', 'string', 'vec3']);
const NAME_RE = /^[a-z][a-zA-Z0-9_-]{0,47}$/;

function freezeSchema(schema) {
	if (!Array.isArray(schema)) throw new TypeError('component schema must be an array of fields');
	return Object.freeze(
		schema.map((field) => {
			if (!field || typeof field.key !== 'string' || !field.key) throw new TypeError('every schema field needs a key');
			if (!FIELD_TYPES.has(field.type)) throw new TypeError(`schema field ${field.key} has unknown type ${field.type}`);
			if (field.type === 'enum' && (!Array.isArray(field.options) || !field.options.length)) {
				throw new TypeError(`enum field ${field.key} needs options`);
			}
			return Object.freeze({ ...field, options: field.options ? Object.freeze([...field.options]) : undefined });
		}),
	);
}

/**
 * Register a component under `name`. Registering the same name again replaces
 * the earlier definition (hot reload, tests), so the last import wins.
 */
export function registerComponent(name, def = {}) {
	if (typeof name !== 'string' || !NAME_RE.test(name)) throw new TypeError(`invalid component name: ${name}`);
	if (typeof def.attach !== 'function') throw new TypeError(`component ${name} needs an attach(object, data, ctx) function`);
	const entry = Object.freeze({
		name,
		schema: freezeSchema(def.schema || []),
		defaults: Object.freeze(structuredClone(def.defaults || {})),
		attach: def.attach,
		detach: typeof def.detach === 'function' ? def.detach : null,
		update: typeof def.update === 'function' ? def.update : null,
		label: typeof def.label === 'string' ? def.label : name,
		description: typeof def.description === 'string' ? def.description : '',
	});
	registry.set(name, entry);
	return entry;
}

/** The definition registered under `name`, or null. */
export function getComponent(name) {
	return registry.get(name) || null;
}

/** Every registered definition, in registration order. */
export function listComponents() {
	return [...registry.values()];
}

/** Remove a definition (tests and hot reload). */
export function unregisterComponent(name) {
	return registry.delete(name);
}

function checkField(field, value) {
	switch (field.type) {
		case 'enum':
			return field.options.includes(value) ? { value } : { error: `${field.key} must be one of ${field.options.join(', ')}` };
		case 'boolean':
			return typeof value === 'boolean' ? { value } : { error: `${field.key} must be true or false` };
		case 'string': {
			if (typeof value !== 'string') return { error: `${field.key} must be a string` };
			const max = field.maxLength ?? 200;
			return value.length > max ? { error: `${field.key} is longer than ${max} characters` } : { value };
		}
		case 'number':
		case 'integer': {
			const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
			if (typeof n !== 'number' || !Number.isFinite(n)) return { error: `${field.key} must be a number` };
			if (field.type === 'integer' && !Number.isInteger(n)) return { error: `${field.key} must be a whole number` };
			if (field.min !== undefined && n < field.min) return { error: `${field.key} must be at least ${field.min}` };
			if (field.max !== undefined && n > field.max) return { error: `${field.key} must be at most ${field.max}` };
			return { value: n };
		}
		case 'vec3': {
			const arr = Array.isArray(value) ? value : value && typeof value === 'object' ? [value.x, value.y, value.z] : null;
			if (!arr || arr.length !== 3 || !arr.every((v) => typeof v === 'number' && Number.isFinite(v))) {
				return { error: `${field.key} must be three numbers` };
			}
			return { value: [arr[0], arr[1], arr[2]] };
		}
		default:
			return { error: `${field.key} has an unknown type` };
	}
}

/**
 * Check `data` against a component's schema. Unknown keys are dropped, missing
 * keys take their defaults. Returns { ok: true, value } or { ok: false, errors }.
 */
export function validateComponentData(name, data = {}) {
	const def = registry.get(name);
	if (!def) return { ok: false, errors: [`no component named ${name}`] };
	if (data === null || typeof data !== 'object' || Array.isArray(data)) return { ok: false, errors: ['component data must be an object'] };
	const value = structuredClone(def.defaults);
	const errors = [];
	for (const field of def.schema) {
		if (data[field.key] === undefined) continue;
		const res = checkField(field, data[field.key]);
		if (res.error) errors.push(res.error);
		else value[field.key] = res.value;
	}
	return errors.length ? { ok: false, errors } : { ok: true, value };
}

/** The raw component data stored on an object, or null. */
export function readComponent(object, name) {
	const data = object?.userData?.components?.[name];
	return data && typeof data === 'object' ? data : null;
}

/** Stored data merged over the component's defaults, or null when the object has none. */
export function componentData(object, name) {
	const data = readComponent(object, name);
	if (!data) return null;
	const def = registry.get(name);
	return { ...(def ? structuredClone(def.defaults) : {}), ...structuredClone(data) };
}

/**
 * Write (or with `data === null`, remove) a component's data on an object.
 * The value is deep-copied so the object never shares state with the caller.
 */
export function writeComponent(object, name, data) {
	if (!object) throw new TypeError('writeComponent needs an object');
	object.userData = object.userData || {};
	const components = { ...(object.userData.components || {}) };
	if (data === null || data === undefined) delete components[name];
	else components[name] = structuredClone(data);
	if (Object.keys(components).length) object.userData.components = components;
	else delete object.userData.components;
	return object;
}
