// scripts/build-extension-icons.mjs: generate extension icons from their SVG sources.
//   Walk Avatar   public/pwa-icon.svg        -> extensions/walk-avatar/icons/
//   Forge         extensions/forge/icon.svg  -> extensions/forge/icons/
import { readFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const targets = [
	{ svg: join(root, 'public', 'pwa-icon.svg'), out: join(root, 'extensions', 'walk-avatar', 'icons') },
	{ svg: join(root, 'extensions', 'forge', 'icon.svg'), out: join(root, 'extensions', 'forge', 'icons'), density: 384 },
];

const sizes = [16, 32, 48, 128];

for (const { svg, out, density } of targets) {
	mkdirSync(out, { recursive: true });
	const svgBuf = readFileSync(svg);
	await Promise.all(
		sizes.map((size) =>
			sharp(svgBuf, density ? { density } : undefined)
				.resize(size, size)
				.png()
				.toFile(join(out, `icon-${size}.png`))
				.then(() => console.log(`✓ ${out.replace(root + '/', '')}/icon-${size}.png`)),
		),
	);
}

console.log('Extension icons generated.');
