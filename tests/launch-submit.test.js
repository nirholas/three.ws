import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
	classifyField,
	valueFor,
	fit,
	resolveCopy,
	trackingUrl,
	selectTargets,
	markSubmitted,
	pickOption,
	isMarketingOptIn,
} from '../scripts/launch-submit.mjs';
import { validate } from '../scripts/listings.mjs';

const ROOT = join(import.meta.dirname, '..');
const copy = JSON.parse(readFileSync(join(ROOT, 'data/launch-copy.json'), 'utf8'));
const db = JSON.parse(readFileSync(join(ROOT, 'data/listings.json'), 'utf8'));

describe('launch copy', () => {
	it('keeps every tagline inside the length it is named for', () => {
		for (const [len, text] of Object.entries(copy.taglines)) expect(text.length).toBeLessThanOrEqual(Number(len));
		expect(copy.developer.tagline.length).toBeLessThanOrEqual(60);
		expect(copy.short.length).toBeLessThanOrEqual(170);
	});

	it('points at files that exist', () => {
		for (const p of [copy.logo, copy.logo_large, ...copy.screenshots]) expect(existsSync(join(ROOT, p)), p).toBe(true);
	});

	it('contains no dash glyphs', () => {
		expect(JSON.stringify(copy)).not.toMatch(/[\u2013\u2014]/);
	});

	it('quotes the live model count, or drops the sentence when there is none', () => {
		expect(resolveCopy(copy, 62287).long).toContain('More than 62,000 3D models');
		const none = resolveCopy(copy, null).long;
		expect(none).not.toContain('{models}');
		expect(none).not.toContain('More than');
		expect(none).toContain('Avatar Studio');
	});
});

describe('classifyField', () => {
	const c = (desc, type = 'text', tag = 'input') => classifyField({ desc, type, tag });

	it('reads the common launch-form fields', () => {
		expect(c('Product name')).toBe('name');
		expect(c('Website URL')).toBe('website');
		expect(c('Tagline')).toBe('tagline');
		expect(c('Short description')).toBe('tagline');
		expect(c('Description', 'textarea', 'textarea')).toBe('description');
		expect(c('Contact', 'email')).toBe('email');
		expect(c('Tags')).toBe('tags');
		expect(c('Pricing model', 'select', 'select')).toBe('pricing');
		expect(c('Category', 'select', 'select')).toBe('category');
		expect(c('GitHub repository')).toBe('github');
		expect(c('Twitter / X handle')).toBe('x');
		expect(c('Logo', 'file')).toBe('logo');
		expect(c('Screenshots', 'file')).toBe('screenshot');
	});

	it('leaves the maker\'s own details and unknown questions to the person', () => {
		expect(c('Your name')).toBeNull();
		expect(c('Full name')).toBeNull();
		expect(c('Password', 'password')).toBeNull();
		expect(c('Search tools', 'search')).toBeNull();
		expect(c('LinkedIn URL')).toBeNull();
		expect(c('Demo video URL')).toBeNull();
		expect(c('Coupon code')).toBeNull();
		expect(c('Monthly revenue')).toBeNull();
		expect(c('Agree to terms', 'checkbox')).toBeNull();
	});

	// Found by the --check dry run on 2026-12-10: footer newsletter boxes on Future Tools,
	// StartupBase and ToolPilot got the support address, and Tiny Startups' site search got the name.
	it('skips newsletter boxes and site search', () => {
		expect(classifyField({ desc: 'Email | Enter your email | contact[email]', type: 'email', context: 'form NewsletterForm--sections--1 Subscribe' })).toBeNull();
		expect(classifyField({ desc: 'Email address | you@example.com | email | footer-newsletter-email', type: 'email' })).toBeNull();
		expect(classifyField({ desc: 'Enter your email', type: 'email', context: 'footer site-footer Join' })).toBeNull();
		expect(classifyField({ desc: 'Search startups | Search startups…' })).toBeNull();
		expect(classifyField({ desc: 'Your Email * | submitter_email', type: 'email', context: 'form submit-tool Submit your tool' })).toBe('email');
	});

	// Launching Next names its URL field "startupurl" with no label (dry run, 2026-12-10).
	it('reads a run-together field name ending in url as the website', () => {
		expect(classifyField({ desc: 'startupurl' })).toBe('website');
		expect(classifyField({ desc: 'product_url' })).toBe('website');
		expect(classifyField({ desc: 'startupname' })).toBe('name');
	});

	it('does not mistake a social link for the website', () => {
		expect(c('Twitter URL')).toBe('x');
		expect(c('GitHub link')).toBe('github');
	});
});

describe('valueFor', () => {
	it('sends the tracking link for that directory', () => {
		expect(valueFor('website', copy, { id: 'uneed' })).toBe(
			'https://three.ws/?utm_source=uneed&utm_medium=directory&utm_campaign=launch-2026-12',
		);
		expect(trackingUrl(copy, 'devhunt')).toContain('utm_source=devhunt');
	});

	it('picks the longest tagline that fits the field', () => {
		expect(valueFor('tagline', copy, { maxLength: 40 })).toBe(copy.taglines['40']);
		expect(valueFor('tagline', copy, { maxLength: 60 })).toBe(copy.taglines['60']);
		expect(valueFor('tagline', copy, { maxLength: 100 })).toBe(copy.taglines['80']);
		expect(valueFor('tagline', copy, { maxLength: 10 })).toBeNull();
	});

	it('uses the developer copy where the entry asks for it', () => {
		expect(valueFor('tagline', copy, { variant: 'developer' })).toBe(copy.developer.tagline);
		expect(valueFor('description', copy, { maxLength: 300, variant: 'developer' })).toBe(copy.developer.one_sentence);
	});

	it('puts the long description in a text area and a short one in a capped input', () => {
		const long = resolveCopy(copy, 62287).long;
		expect(valueFor('description', { ...copy, long }, { multiline: true })).toBe(long);
		expect(valueFor('description', copy, { maxLength: 160 })).toBe(copy.short);
		expect(valueFor('description', copy, { maxLength: 140 })).toBe(copy.one_sentence);
	});

	it('trims tags whole, never mid-word', () => {
		const v = valueFor('tags', copy, { maxLength: 20 });
		expect(v.length).toBeLessThanOrEqual(20);
		for (const t of v.split(', ')) expect(copy.tags).toContain(t);
	});

	it('answers a handle field with the handle and a URL field with the URL', () => {
		expect(valueFor('x', copy, { desc: 'X username' })).toBe('@trythreews');
		expect(valueFor('x', copy, { desc: 'Twitter URL' })).toBe('https://x.com/trythreews');
	});
});

describe('isMarketingOptIn', () => {
	// Launching Next pre-ticks its newsletter box under the submitter email (seen 2026-12-10).
	it('spots newsletter opt-ins and leaves terms and consent boxes alone', () => {
		expect(isMarketingOptIn('Get our weekly newsletter. Join 5,000+ founders')).toBe(true);
		expect(isMarketingOptIn('Send me product updates')).toBe(true);
		expect(isMarketingOptIn('I agree to the terms of service')).toBe(false);
		expect(isMarketingOptIn('I own or represent this product')).toBe(false);
	});
});

describe('fit', () => {
	it('returns the first candidate with no limit and null when nothing fits', () => {
		expect(fit(['abc', 'a'], 0)).toBe('abc');
		expect(fit(['abc', 'a'], 2)).toBe('a');
		expect(fit(['abc'], 2)).toBeNull();
	});
});

describe('pickOption', () => {
	it('prefers freemium, then free, for pricing', () => {
		const opts = [{ label: 'Select', value: '' }, { label: 'Paid', value: 'paid' }, { label: 'Free', value: 'free' }, { label: 'Freemium', value: 'fm' }];
		expect(pickOption('pricing', opts, copy)).toBe('fm');
		expect(pickOption('pricing', opts.slice(0, 3), copy)).toBe('free');
	});

	it('picks the first preferred category the site offers, or nothing', () => {
		const opts = [{ label: 'Marketing', value: 'm' }, { label: 'Developer Tools', value: 'dev' }, { label: '3D', value: '3d' }];
		expect(pickOption('category', opts, copy)).toBe('3d');
		expect(pickOption('category', [{ label: 'Finance', value: 'f' }], copy)).toBeNull();
	});
});

describe('selectTargets', () => {
	it('queues every ready entry with a submit_url, tier 1 first', () => {
		const q = selectTargets(db);
		expect(q.length).toBeGreaterThan(30);
		expect(q.every((e) => e.submit_url && ['prerequisites', 'not_listed'].includes(e.status))).toBe(true);
		const tiers = q.map((e) => e.tier);
		expect(tiers).toEqual([...tiers].sort((a, b) => a - b));
	});

	it('never queues timed launch days or paid-only sites', () => {
		const ids = selectTargets(db).map((e) => e.id);
		for (const id of ['hacker-news-show-hn', 'product-hunt-product-page', 'toolify', 'there-s-an-ai-for-that', '500-tools', 'microlaunch', 'futurepedia']) {
			expect(ids).not.toContain(id);
		}
	});

	it('filters by id and tier', () => {
		expect(selectTargets(db, { ids: ['devhunt'] }).map((e) => e.id)).toEqual(['devhunt']);
		expect(selectTargets(db, { tier: 2 }).every((e) => e.tier === 2)).toBe(true);
	});
});

describe('markSubmitted', () => {
	const base = { entries: [{ id: 'uneed', name: 'Uneed', category: 'launch', status: 'prerequisites', url: null, evidence: 'x', checked: '2026-12-05' }] };

	it('records a submission awaiting review as pending', () => {
		const e = markSubmitted(base, 'uneed', { date: '2026-12-11' }).entries[0];
		expect(e.status).toBe('pending');
		expect(e.url).toBeNull();
		expect(e.checked).toBe('2026-12-11');
		expect(validate({ entries: [e] })).toEqual([]);
	});

	it('only records live when the pasted page was verified', () => {
		const unverified = markSubmitted(base, 'uneed', { url: 'https://uneed.best/tool/three-ws', verified: false, date: '2026-12-11' }).entries[0];
		expect(unverified.status).toBe('pending');
		expect(unverified.url).toBe('https://uneed.best/tool/three-ws');
		const live = markSubmitted(base, 'uneed', { url: 'https://uneed.best/tool/three-ws', verified: true, date: '2026-12-11' }).entries[0];
		expect(live.status).toBe('live');
		expect(validate({ entries: [live] })).toEqual([]);
	});

	it('leaves the other entries alone', () => {
		const two = { entries: [...base.entries, { ...base.entries[0], id: 'fazier' }] };
		expect(markSubmitted(two, 'uneed', { date: '2026-12-11' }).entries[1]).toBe(two.entries[1]);
	});
});

describe('registry fields the runner reads', () => {
	it('validates submit_url, tier and copy_variant', () => {
		const e = { id: 'a', name: 'A', category: 'launch', status: 'prerequisites', evidence: 'x', checked: '2026-12-10' };
		expect(validate({ entries: [{ ...e, submit_url: 'http://a.test', tier: 3, copy_variant: 'loud' }] })).toHaveLength(3);
		expect(validate({ entries: [{ ...e, submit_url: 'https://a.test', tier: 2, copy_variant: 'developer' }] })).toEqual([]);
	});

	it('gives every queued entry a tier', () => {
		for (const e of db.entries.filter((x) => x.submit_url)) expect([1, 2], e.id).toContain(e.tier);
	});
});
