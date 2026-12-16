// CAD Forge page: the photo picker. Photos are scaled down in the browser before
// they are sent, so an upload is a few hundred kilobytes, not the camera's
// original, and the original's location data never leaves the device.

export const MAX_PHOTOS = 4;
const MAX_SIDE = 1024;

/** Decode a picked file and return it as a JPEG data URI of at most 1024 px. */
export async function shrinkPhoto(file) {
	const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
	const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(bitmap.width * scale));
	canvas.height = Math.max(1, Math.round(bitmap.height * scale));
	const ctx = canvas.getContext('2d');
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	return canvas.toDataURL('image/jpeg', 0.88);
}

/**
 * Wire the picker: button, drag and drop on the form, and paste. Returns
 * { list(), clear() }. onChange gets the number of photos, onError a message.
 */
export function createPhotoPicker({ form, input, button, tray, onChange, onError }) {
	let photos = [];

	function render() {
		tray.replaceChildren(
			...photos.map((src, i) => {
				const item = document.createElement('li');
				const img = document.createElement('img');
				img.src = src;
				img.alt = `Photo ${i + 1}`;
				const remove = document.createElement('button');
				remove.type = 'button';
				remove.textContent = '\u00d7';
				remove.setAttribute('aria-label', `Remove photo ${i + 1}`);
				remove.addEventListener('click', () => {
					photos = photos.filter((_, j) => j !== i);
					render();
					(tray.querySelector('button') || button).focus();
				});
				item.append(img, remove);
				return item;
			}),
		);
		tray.hidden = !photos.length;
		button.disabled = photos.length >= MAX_PHOTOS;
		onChange(photos.length);
	}

	async function add(files) {
		const images = [...files].filter((f) => f.type.startsWith('image/'));
		if (!images.length) return;
		const room = MAX_PHOTOS - photos.length;
		if (images.length > room) onError(`Up to ${MAX_PHOTOS} photos of the same object.`);
		for (const file of images.slice(0, room)) {
			try {
				const src = await shrinkPhoto(file);
				if (photos.length < MAX_PHOTOS) photos.push(src);
			} catch {
				onError(`${file.name || 'That photo'} could not be read. Use a JPEG, PNG or WebP image.`);
			}
		}
		render();
	}

	button.addEventListener('click', () => input.click());
	input.addEventListener('change', async () => {
		await add(input.files);
		input.value = '';
	});
	form.addEventListener('paste', (e) => {
		const files = [...(e.clipboardData?.files || [])];
		if (!files.some((f) => f.type.startsWith('image/'))) return;
		e.preventDefault();
		add(files);
	});
	const dragging = (on) => form.classList.toggle('is-dropping', on);
	form.addEventListener('dragover', (e) => {
		if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
		e.preventDefault();
		dragging(true);
	});
	form.addEventListener('dragleave', (e) => {
		if (!form.contains(e.relatedTarget)) dragging(false);
	});
	form.addEventListener('drop', (e) => {
		dragging(false);
		if (!e.dataTransfer?.files.length) return;
		e.preventDefault();
		add(e.dataTransfer.files);
	});

	return {
		list: () => [...photos],
		clear() {
			photos = [];
			render();
		},
	};
}
