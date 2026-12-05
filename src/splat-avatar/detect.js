// Dependency-free checks the viewer runs on every load, so recognising a splat
// avatar costs nothing for the GLB avatars that make up nearly every load.

export const SPLAT_AVATAR_EXTENSION = 'THREEWS_splat_avatar';

/** True when a parsed glTF JSON object (for example GLTFLoader's parser.json) carries the extension. */
export function hasSplatAvatarExtension(json) {
	return !!json?.extensions?.[SPLAT_AVATAR_EXTENSION];
}

/** Does this URL name a .gvrm file? */
export function isGvrmUrl(url) {
	return typeof url === 'string' && /\.gvrm(\?|#|$)/i.test(url);
}
