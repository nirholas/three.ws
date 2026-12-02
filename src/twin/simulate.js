// "Simulate a shift" for the factory twin: a deterministic discrete-event model
// of a serial process with finite buffers, run in the browser.
//
// Each process row is a station of identical machines. A machine takes a part
// from its input buffer, holds one operator while it works for the cycle time,
// then pushes the part into the next station's buffer, and waits (blocked)
// when that buffer is full. The first station always has material waiting.
// Utilisation, blocked and starved time, throughput and the bottleneck come
// out per station, with a timeline for the scrubber.
//
// workers/twin-optimizer runs the same model in SimPy (MIT) behind
// /api/twin-factory?action=simulate; both implement exactly these rules, and
// tests/twin-simulate.test.js pins them to hand calculations.

export const SHIFT_SECONDS = 8 * 3600;
export const DEFAULT_BUFFER = 5;

/**
 * Process stations from machine rows: rows with a process step and a cycle
 * time, ordered by step.
 */
export function stationsFromItems(items) {
	return items
		.filter((i) => i.step != null && i.cycle != null && i.cycle > 0)
		.sort((a, b) => a.step - b.step)
		.map((i) => ({
			id: i.id,
			name: i.name,
			cycle: i.cycle,
			quantity: i.quantity,
			operators: i.operators == null ? i.quantity : Math.max(1, Math.round(i.operators)),
			buffer: i.buffer == null ? DEFAULT_BUFFER : Math.max(1, Math.round(i.buffer)),
		}));
}

/** Parallel machines that can run at once: limited by the operators on the station. */
export const servers = (s) => Math.max(1, Math.min(s.quantity, s.operators));

/** Best case parts per hour for a station. */
export const capacityPerHour = (s) => (3600 * servers(s)) / s.cycle;

/**
 * @param {ReturnType<typeof stationsFromItems>} stations
 * @param {{ shiftSeconds?: number, bucketSeconds?: number }} options
 */
export function simulateShift(stations, { shiftSeconds = SHIFT_SECONDS, bucketSeconds = 300 } = {}) {
	if (!stations.length) return { ok: false, reason: 'No process rows. Add a process step and a cycle time (seconds) to the machine list.' };
	const n = stations.length;
	const nBuckets = Math.ceil(shiftSeconds / bucketSeconds);
	const machines = [];
	stations.forEach((s, k) => {
		for (let m = 0; m < servers(s); m++) machines.push({ k, state: 'idle', finish: Infinity });
	});
	const buffer = new Array(n).fill(0);
	const time = stations.map(() => ({ busy: 0, blocked: 0, starved: 0 }));
	const timeline = Array.from({ length: nBuckets }, () => ({
		completed: 0,
		stations: stations.map(() => ({ busy: 0, blocked: 0, starved: 0 })),
		buffers: [],
	}));
	let completed = 0;
	let t = 0;
	let filled = -1;

	const settle = () => {
		let changed = true;
		while (changed) {
			changed = false;
			for (let k = n - 1; k >= 0; k--) {
				for (const m of machines) {
					if (m.k !== k) continue;
					if (m.state === 'blocked') {
						if (k === n - 1) {
							completed++;
							timeline[Math.min(nBuckets - 1, Math.floor(t / bucketSeconds))].completed++;
							m.state = 'idle';
							changed = true;
						} else if (buffer[k + 1] < stations[k + 1].buffer) {
							buffer[k + 1]++;
							m.state = 'idle';
							changed = true;
						}
					}
					if (m.state === 'idle' && (k === 0 || buffer[k] > 0)) {
						if (k > 0) buffer[k]--;
						m.state = 'busy';
						m.finish = t + stations[k].cycle;
						changed = true;
					}
				}
			}
		}
	};

	const accumulate = (from, to) => {
		for (let b = Math.floor(from / bucketSeconds); b <= Math.floor((to - 1e-9) / bucketSeconds) && b < nBuckets; b++) {
			const lo = Math.max(from, b * bucketSeconds);
			const hi = Math.min(to, (b + 1) * bucketSeconds);
			if (hi <= lo) continue;
			for (const m of machines) {
				const key = m.state === 'busy' ? 'busy' : m.state === 'blocked' ? 'blocked' : 'starved';
				timeline[b].stations[m.k][key] += hi - lo;
			}
		}
		for (const m of machines) time[m.k][m.state === 'busy' ? 'busy' : m.state === 'blocked' ? 'blocked' : 'starved'] += to - from;
	};

	settle();
	while (t < shiftSeconds) {
		let next = Infinity;
		for (const m of machines) if (m.state === 'busy' && m.finish < next) next = m.finish;
		const to = Math.min(next, shiftSeconds);
		accumulate(t, to);
		t = to;
		const upTo = Math.min(nBuckets - 1, Math.floor((t - 1e-9) / bucketSeconds));
		for (let b = filled + 1; b <= upTo; b++) timeline[b].buffers = [...buffer];
		filled = Math.max(filled, upTo);
		if (t >= shiftSeconds) break;
		for (const m of machines) if (m.state === 'busy' && m.finish <= t + 1e-9) m.state = 'blocked';
		settle();
	}

	let cum = 0;
	const buckets = timeline.map((b, i) => {
		cum += b.completed;
		return {
			t: i * bucketSeconds,
			completed: cum,
			buffers: b.buffers,
			stations: b.stations.map((s, k) => {
				const denom = servers(stations[k]) * bucketSeconds;
				return { busy: s.busy / denom, blocked: s.blocked / denom, starved: s.starved / denom };
			}),
		};
	});
	const out = stations.map((s, k) => {
		const denom = servers(s) * shiftSeconds;
		return {
			id: s.id,
			name: s.name,
			servers: servers(s),
			cycle: s.cycle,
			buffer: s.buffer,
			capacityPerHour: capacityPerHour(s),
			utilization: time[k].busy / denom,
			blocked: time[k].blocked / denom,
			starved: time[k].starved / denom,
		};
	});
	let bottleneck = 0;
	for (let k = 1; k < n; k++) {
		const a = out[k];
		const b = out[bottleneck];
		if (a.utilization > b.utilization + 1e-6 || (Math.abs(a.utilization - b.utilization) <= 1e-6 && a.capacityPerHour < b.capacityPerHour)) bottleneck = k;
	}
	return {
		ok: true,
		engine: 'local',
		shiftSeconds,
		bucketSeconds,
		completed,
		throughputPerHour: (completed * 3600) / shiftSeconds,
		theoreticalPerHour: Math.min(...stations.map(capacityPerHour)),
		bottleneck: out[bottleneck].id,
		stations: out,
		timeline: buckets,
	};
}

/** Heat for a machine at a point of the shift: 0 (idle) to 1 (saturated), plus whether it is the bottleneck. */
export function heatAt(result, stationId, tSeconds) {
	const k = result.stations.findIndex((s) => s.id === stationId);
	if (k < 0) return null;
	const b = result.timeline[Math.min(result.timeline.length - 1, Math.max(0, Math.floor(tSeconds / result.bucketSeconds)))];
	const s = b.stations[k];
	return { busy: s.busy, blocked: s.blocked, starved: s.starved, bottleneck: result.bottleneck === stationId };
}
