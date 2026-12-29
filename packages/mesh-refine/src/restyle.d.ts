export interface LookParams {
	/** sRGB hex color, like all colors here. */
	color?: string;
	metalness?: number;
	roughness?: number;
	emissive?: string;
	emissiveIntensity?: number;
	clearcoat?: number;
	clearcoatRoughness?: number;
	transmission?: number;
	thickness?: number;
	ior?: number;
	attenuationColor?: string;
	attenuationDistance?: number;
	sheen?: number;
	sheenColor?: string;
	sheenRoughness?: number;
	specularIntensity?: number;
	anisotropy?: number;
	anisotropyRotation?: number;
	/** Other preset fields are accepted and ignored. */
	[extra: string]: unknown;
}

export interface Look {
	/** Keep the model's own colors and emission. */
	keepPaint?: boolean;
	params: Readonly<LookParams>;
}

export interface BuiltInLook extends Look {
	id: string;
	label: string;
	group: 'finish' | 'material';
	keepPaint: boolean;
}

export type GltfJson = Record<string, any>;

export interface GltfSurface {
	baseColor: number[] | null;
	metallic: number;
	roughness: number;
	emissive: number[];
	extensions: Record<string, Record<string, unknown>>;
}

export const LAYER_EXTENSIONS: readonly string[];
export const LOOK_GROUPS: readonly Readonly<{ id: 'finish' | 'material'; label: string; hint: string }>[];
export const BROWSER_LOOKS: readonly Readonly<BuiltInLook>[];

export function lookById(id: string): Readonly<BuiltInLook> | null;
export function srgbToLinear(channel: number): number;
export function srgbHexToLinear(hex: string): number[];
export function surfaceFromParams(params: LookParams): GltfSurface;
export function readGlb(input: ArrayBuffer | ArrayBufferView): { json: GltfJson; rest: Uint8Array };
export function writeGlb(json: GltfJson, rest: Uint8Array): ArrayBuffer;
export function applyLookToJson(
	json: GltfJson,
	look: Look,
): { json: GltfJson; materialsEdited: number; materialsCreated: number };
export function restyleGlb(
	glb: ArrayBuffer | ArrayBufferView,
	look: string | Look,
): { buffer: ArrayBuffer; materialsEdited: number; materialsCreated: number };
