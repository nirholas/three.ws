// Forge Reel output format and pacing: the decisions that decide whether the
// video someone downloads plays everywhere, runs the right length and loops
// cleanly. Browser capability lists below are what each engine reports for a
// 1280x720 reel (WebCodecs codecs that pass VideoEncoder.isConfigSupported, and
// the MIME strings MediaRecorder.isTypeSupported accepts).
import { describe, it, expect } from 'vitest';
import {
	runPacedFrames,
	chooseReelEncoder,
	REEL_PRESETS,
	reelFrameT,
	aspectTag,
	reelFilename,
	REEL_ASPECTS,
	resultNote,
	recorderBitrate,
} from '../src/forge-reel.js';

// What each engine reports. `encodable` is the WebCodecs probe, `recorder` the
// MediaRecorder MIME list. Kept to what the engines really ship.
const recorderFrom = (list) => (mime) => list.includes(mime);
const BROWSERS = {
	chrome: {
		encodable: ['avc', 'vp9', 'av1', 'vp8'],
		recorder: recorderFrom([
			'video/mp4;codecs=avc3.42E01E',
			'video/mp4;codecs=avc1.42E01E',
			'video/mp4',
			'video/webm;codecs=vp9',
			'video/webm;codecs=vp8',
			'video/webm',
		]),
	},
	safari: {
		encodable: ['avc', 'hevc'],
		recorder: recorderFrom(['video/mp4;codecs=avc1.42E01E', 'video/mp4']),
	},
	// Firefox on Linux: WebCodecs without an H.264 encoder, WebM recording.
	firefox: {
		encodable: ['vp8', 'vp9', 'av1'],
		recorder: recorderFrom(['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']),
	},
	// Safari before 16.4 had MediaRecorder and no VideoEncoder.
	oldSafari: { encodable: [], recorder: recorderFrom(['video/mp4']) },
	// Firefox before 130 had MediaRecorder and no VideoEncoder.
	oldFirefox: { encodable: [], recorder: recorderFrom(['video/webm;codecs=vp8', 'video/webm']) },
	none: { encodable: [], recorder: undefined },
};


// A clock the test owns: every draw costs `drawMs`, every wait advances one
// display frame. Records the order of draws and yields.
function fakeDevice({ drawMs, frameMs = 1000 / 60 }) {
	let clock = 0;
	const log = [];
	return {
		log,
		now: () => clock,
		waitFrame: async () => {
			clock += frameMs;
			log.push('yield');
		},
		draw: (t) => {
			clock += drawMs;
			log.push(t);
		},
		get clock() {
			return clock;
		},
	};
}

describe('runPacedFrames (real-time recorder pacing)', () => {
	// A phone or a heavy model that renders slower than 30 fps. The old loop
	// stopped awaiting once it fell behind, so the page froze, the progress bar
	// never painted, and captureStream collapsed many draws into one frame.
	it('hands the page back between every frame on a device slower than realtime', async () => {
		const dev = fakeDevice({ drawMs: 100 });
		await runPacedFrames({ frames: 30, fps: 30, now: dev.now, waitFrame: dev.waitFrame, draw: dev.draw });
		const draws = dev.log.map((e, i) => (e === 'yield' ? null : i)).filter((i) => i !== null);
		for (let k = 1; k < draws.length; k++) {
			expect(dev.log.slice(draws[k - 1] + 1, draws[k])).toContain('yield');
		}
	});

	// A recorder timestamps frames by wall clock, so the take has to finish when
	// the shot does. A slow device skips frames instead of stretching the video.
	it('finishes in the shot length on a slow device instead of running long', async () => {
		const dev = fakeDevice({ drawMs: 100 });
		await runPacedFrames({ frames: 30, fps: 30, now: dev.now, waitFrame: dev.waitFrame, draw: dev.draw });
		expect(dev.clock).toBeLessThan(1000 + 100 + 1000 / 60 + 1);
	});

	it('draws every frame, in order, on a device faster than realtime', async () => {
		const dev = fakeDevice({ drawMs: 2 });
		const { drawn } = await runPacedFrames({ frames: 30, fps: 30, now: dev.now, waitFrame: dev.waitFrame, draw: dev.draw });
		const ts = dev.log.filter((e) => e !== 'yield');
		expect(drawn).toBe(30);
		expect(ts).toEqual([...ts].sort((a, b) => a - b));
		expect(ts[0]).toBe(0);
	});

	it('stops drawing as soon as it is cancelled', async () => {
		const dev = fakeDevice({ drawMs: 2 });
		let cancelled = false;
		const { drawn } = await runPacedFrames({
			frames: 30,
			fps: 30,
			now: dev.now,
			waitFrame: dev.waitFrame,
			draw: (t, i) => {
				dev.draw(t);
				if (i === 4) cancelled = true;
			},
			isCancelled: () => cancelled,
		});
		expect(drawn).toBe(5);
	});
});

describe('chooseReelEncoder (format per browser)', () => {
	const pick = (name) => chooseReelEncoder({ encodable: BROWSERS[name].encodable, recorderSupports: BROWSERS[name].recorder });

	// Frame-exact WebCodecs H.264 in a fast-start MP4 is the file that plays on
	// every phone, every slide tool and every upload form.
	it('Chrome: frame-exact H.264 MP4 through WebCodecs', () => {
		expect(pick('chrome')).toMatchObject({ path: 'webcodecs', container: 'mp4', codec: 'avc', ext: 'mp4' });
	});

	it('Safari: frame-exact H.264 MP4 through WebCodecs, not HEVC', () => {
		expect(pick('safari')).toMatchObject({ path: 'webcodecs', container: 'mp4', codec: 'avc', ext: 'mp4' });
	});

	// MP4 is still the container upload forms accept, so VP9 goes in MP4 rather
	// than WebM when there is no H.264 encoder.
	it('Firefox without H.264: frame-exact VP9 in MP4 through WebCodecs', () => {
		expect(pick('firefox')).toMatchObject({ path: 'webcodecs', container: 'mp4', codec: 'vp9', ext: 'mp4' });
	});

	it('a browser that can only encode VP8 gets WebM, the one container VP8 fits', () => {
		expect(chooseReelEncoder({ encodable: ['vp8'] })).toMatchObject({ path: 'webcodecs', container: 'webm', codec: 'vp8', ext: 'webm' });
	});

	it('old Safari: real-time MediaRecorder MP4', () => {
		expect(pick('oldSafari')).toMatchObject({ path: 'recorder', mime: 'video/mp4', ext: 'mp4' });
	});

	it('old Firefox: real-time MediaRecorder WebM', () => {
		expect(pick('oldFirefox')).toMatchObject({ path: 'recorder', mime: 'video/webm;codecs=vp8', ext: 'webm' });
	});

	// No encoder at all is a real state the dialog designs for: stills only,
	// with an honest note, never a pretend recording.
	it('no encoder at all: stills', () => {
		expect(pick('none')).toEqual({ path: 'stills' });
		expect(chooseReelEncoder()).toEqual({ path: 'stills' });
	});

	it('ignores codecs it has no container for', () => {
		expect(chooseReelEncoder({ encodable: ['theora'] })).toEqual({ path: 'stills' });
	});

	it('names the format it chose for the summary line', () => {
		expect(pick('chrome').label).toBe('MP4 (H.264)');
		expect(pick('firefox').label).toBe('MP4 (VP9)');
		expect(pick('oldFirefox').label).toBe('WebM');
	});
});

describe('reelFrameT (seamless loop, exact landing)', () => {
	const turntable = REEL_PRESETS.find((p) => p.id === 'turntable');
	const hero = REEL_PRESETS.find((p) => p.id === 'hero');

	// A looping shot must not repeat its first frame at the end, or the loop
	// stutters on a duplicated frame every pass.
	it('a looping shot stops one step short of t=1', () => {
		expect(turntable.loop).toBe(true);
		expect(reelFrameT(turntable, 0, 120)).toBe(0);
		expect(reelFrameT(turntable, 119, 120)).toBeCloseTo(119 / 120);
	});

	// A shot built to arrive somewhere has to show the arrival as its last frame.
	it('a settling shot lands exactly on its final keyframe', () => {
		expect(hero.loop).toBeFalsy();
		expect(reelFrameT(hero, 0, 120)).toBe(0);
		expect(reelFrameT(hero, 119, 120)).toBe(1);
	});

	it('stays inside 0..1 for any frame', () => {
		for (const preset of REEL_PRESETS) {
			for (const i of [0, 1, 59, 119]) {
				const t = reelFrameT(preset, i, 120);
				expect(t).toBeGreaterThanOrEqual(0);
				expect(t).toBeLessThanOrEqual(1);
			}
		}
	});
});

describe('file names for posting', () => {
	it('tags each aspect in a filesystem-safe way', () => {
		expect(REEL_ASPECTS.map(aspectTag)).toEqual(['16x9', '1x1', '9x16']);
	});

	// Rendering the same shot in two aspects used to download two files with the
	// same name, so the second became "name (1).mp4".
	it('gives each aspect of the same shot its own file name', () => {
		const names = REEL_ASPECTS.map((a) => reelFilename('brass-lantern.glb', 'turntable', aspectTag(a), 'mp4'));
		expect(new Set(names).size).toBe(names.length);
		expect(names[2]).toBe('brass-lantern-turntable-9x16.mp4');
	});
});

describe('resultNote (what the user is told)', () => {
	it('says nothing extra when the video came out as planned', () => {
		expect(resultNote({ path: 'webcodecs' }, { fellBack: false }, true)).toBe('');
	});

	it('owns up to a fallback recording', () => {
		expect(resultNote({ path: 'webcodecs' }, { fellBack: true }, true)).toMatch(/real time/);
	});

	// The no-encoder browser gets the stills and a way to get the video.
	it('tells a browser without an encoder what it got and where to get the video', () => {
		const note = resultNote({ path: 'stills' }, {}, false);
		expect(note).toMatch(/PNG stills/);
		expect(note).toMatch(/Chrome, Edge, Safari or Firefox/);
	});

	it('explains an encoder that produced nothing', () => {
		expect(resultNote({ path: 'recorder' }, {}, false)).toMatch(/produced no frames/);
	});
});

describe('recorderBitrate (sizes fit for posting)', () => {
	// The fallback used a flat 12 Mbps: a 12 second take came to about 18 MB,
	// past the upload caps of common chat apps.
	it('keeps a 12 second 720p take under 12 MB', () => {
		const bytes = (recorderBitrate(1280, 720) * 12) / 8;
		expect(bytes).toBeLessThan(12 * 1024 * 1024);
	});

	it('scales with the frame and never drops to zero', () => {
		expect(recorderBitrate(1000, 1000)).toBeGreaterThan(recorderBitrate(1280, 720) * 0.9);
		expect(recorderBitrate(0, 0)).toBeGreaterThan(0);
	});
});
