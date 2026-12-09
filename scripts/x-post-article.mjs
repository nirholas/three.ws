// Publishes one X Article story straight to @trythreews: uploads the cover and
// every inline image, creates the Article draft, and (with --publish) publishes
// it. Resumable: progress lives in the OS temp dir per story id, so a retry never
// uploads twice or creates a second draft.
//
//   node scripts/x-post-article.mjs data/x-content/stories/<id>.json            preview, no X calls
//   node scripts/x-post-article.mjs data/x-content/stories/<id>.json --live     create the draft on X
//   node scripts/x-post-article.mjs data/x-content/stories/<id>.json --live --publish
//
// Needs X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET (production
// keeps them in Secret Manager: x-api-key, x-api-secret, x-access-token,
// x-access-secret).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { xClientFromEnv, previewClient } from '../api/_lib/x-content/publisher.js';
import { loadArticle } from '../api/_lib/x-content/queue.js';
import { readMedia } from '../api/_lib/x-content/media.js';
import { attachArticleMedia } from '../api/_lib/x-content/articles.js';
const root = resolve(import.meta.dirname, '..');
const live = process.argv.includes('--live');
const storyPath = process.argv[2];
if (!storyPath) throw new Error('usage: node scripts/x-post-article.mjs <story.json> [--live] [--publish]');
const item = JSON.parse(readFileSync(resolve(root, storyPath), 'utf8'));
if (item.kind !== 'article') throw new Error('story is not an article');
const statePath = join(tmpdir(), `x-article-${item.id}${live ? '' : '-preview'}.json`);
if (!live && existsSync(statePath)) writeFileSync(statePath, '{"media":{}}');
const progress = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { media: {} };
const save = () => writeFileSync(statePath, JSON.stringify(progress, null, 1));
const client = live ? await xClientFromEnv() : previewClient();
if (!client) throw new Error('X credentials missing from env');
async function upload(media) {
	if (progress.media[media.path]) return progress.media[media.path];
	const { buffer, mime, category } = readMedia(media, root);
	const id = await client.uploadMedia(buffer, { media_type: mime, media_category: category });
	if (media.alt) await client.createMediaMetadata(id, { alt_text: { text: String(media.alt).slice(0, 1000) } });
	progress.media[media.path] = id; save();
	console.log('uploaded', media.path, id);
	return id;
}
const { content_state, images, warnings } = loadArticle(root, item.article);
console.log('blocks', content_state.blocks.length, 'images', images.map((i) => i.path), 'warnings', warnings);
if (!progress.draftId) {
	const coverId = await upload({ ...item.article.cover });
	const ids = [];
	for (const im of images) ids.push(await upload({ path: im.path, alt: im.caption }));
	const { data } = await client.post('articles/draft', { title: item.article.title.trim(), content_state: attachArticleMedia(content_state, images, ids), cover_media: { media_category: 'tweet_image', media_id: coverId } });
	progress.draftId = data.id; save();
	console.log('draft', JSON.stringify(data));
}
if (live && process.argv.includes('--publish') && !progress.postId) {
	const { data } = await client.post(`articles/${progress.draftId}/publish`);
	progress.postId = data.post_id; save();
	console.log('published', JSON.stringify(data));
}
if (!live) console.log(JSON.stringify(client.calls.map((c) => ({ call: c.call, bytes: c.bytes, title: c.body?.title })), null, 0));
