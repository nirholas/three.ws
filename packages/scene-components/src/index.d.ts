// Type definitions for @three-ws/scene-components.
// Scene and object types are structural, so no three.js typings are required.

export type Vec3 = [number, number, number];

export interface SchemaField {
	key: string;
	type: 'enum' | 'number' | 'integer' | 'boolean' | 'string' | 'vec3';
	/** Text for an editor to show. Not used by this package. */
	label?: string;
	/** Allowed values. Required for `enum`. */
	options?: readonly unknown[];
	/** Lower bound for `number` and `integer`. */
	min?: number;
	/** Upper bound for `number` and `integer`. */
	max?: number;
	/** Longest allowed `string`. Default 200. */
	maxLength?: number;
	/** Anything else is kept on the definition, for example hints for an editor. */
	[extra: string]: unknown;
}

export type ComponentData = Record<string, any>;

export interface SceneService {
	/** Called every frame, after the components. */
	update?(dt: number, ctx: SceneContext): void;
	/** Called by runtime.dispose(). */
	dispose?(): void;
	[extra: string]: any;
}

export interface SceneContext {
	scene: any;
	camera: any;
	renderer: any;
	domElement: any;
	runtime: SceneRuntime;
	services: Map<unknown, any>;
}

export interface ComponentDefinition<Handle = any> {
	schema?: readonly SchemaField[];
	defaults?: ComponentData;
	label?: string;
	description?: string;
	attach(object: any, data: any, ctx: SceneContext): Handle | Promise<Handle>;
	update?(handle: Handle, dt: number, ctx: SceneContext): void;
	detach?(handle: Handle, ctx: SceneContext): void;
}

export interface RegisteredComponent {
	readonly name: string;
	readonly schema: readonly Readonly<SchemaField>[];
	readonly defaults: Readonly<ComponentData>;
	readonly label: string;
	readonly description: string;
	readonly attach: ComponentDefinition['attach'];
	readonly update: NonNullable<ComponentDefinition['update']> | null;
	readonly detach: NonNullable<ComponentDefinition['detach']> | null;
}

export type ValidationResult = { ok: true; value: ComponentData } | { ok: false; errors: string[] };

export function registerComponent<Handle = any>(name: string, def: ComponentDefinition<Handle>): RegisteredComponent;
export function unregisterComponent(name: string): boolean;
export function getComponent(name: string): RegisteredComponent | null;
export function listComponents(): RegisteredComponent[];

export function validateComponentData(name: string, data?: unknown): ValidationResult;
export function readComponent(object: any, name: string): ComponentData | null;
export function componentData(object: any, name: string): ComponentData | null;
export function writeComponent<T extends object>(object: T, name: string, data: ComponentData | null | undefined): T;

export interface SceneRuntimeOptions {
	scene: any;
	camera?: any;
	renderer?: any;
	domElement?: any;
	/** Emptied, and every service in it disposed, by runtime.dispose(). */
	services?: Map<unknown, any>;
}

export interface SceneRuntimeError {
	phase: 'attach' | 'update' | 'detach' | 'dispose';
	/** The component name, or the service key as a string. */
	name: string;
	/** The object's name, or its uuid when it has none. Null for a service. */
	object: string | null;
	message: string;
	/** The value that was thrown. */
	error: unknown;
}

export interface SceneRuntime {
	readonly ctx: SceneContext;
	readonly services: Map<unknown, any>;
	/** Emptied by the next start(). */
	readonly errors: SceneRuntimeError[];
	readonly running: boolean;
	/** `handle` is null while an async attach is still pending. */
	readonly attached: { name: string; object: any; handle: any }[];
	start(): Promise<SceneRuntime>;
	update(dt: number): void;
	stop(): void;
	dispose(): void;
}

export function createSceneRuntime(options: SceneRuntimeOptions): SceneRuntime;
export function collectComponents(scene: any): { object: any; name: string; data: ComponentData }[];
