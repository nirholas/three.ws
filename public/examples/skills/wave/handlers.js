// wave: starter skill. Composes two built-in runtime tools into one new tool: the
// `wave` gesture and `ctx.speak` TTS. Use this folder (SKILL.md, manifest.json,
// tools.json, handlers.js) as the template for your own skills.

export async function waveAndGreet(args, ctx) {
	await ctx.call('wave', {});
	const greeting = args?.greeting ?? ctx?.skillConfig?.greeting ?? 'Hey there!';
	await ctx.speak(greeting);
	return { ok: true, data: { waved: true, greeting } };
}
