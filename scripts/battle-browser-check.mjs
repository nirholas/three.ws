#!/usr/bin/env node
// Drives the real /battle page, the clone preview and the trader-profile clone
// button in headless Chromium against the real server (server/index.mjs) on an
// isolated in-process Postgres with the production schema, so nothing touches
// production. Seeds one public trader agent with a sniper strategy, a running
// round with ranked entries and paper positions, and a signed-in viewer.
//
//   node scripts/battle-browser-check.mjs [--phone]
//
// Prints a JSON report: what each page rendered, the clone round trip, and
// every console error or warning (the check fails when there is one).
import { spawn } from 'node:child_process';

const SERVE = process.argv.includes('--serve');
const API = 3389;
const WEB = 3039;

if (SERVE) {
	process.env.JWT_SECRET ||= 'battle-dev-only-secret-0123456789abcdef01';
	process.env.WALLET_ENCRYPTION_KEY ||= 'battle-dev-wallet-key-0123456789abcdef0123';
	process.env.DATABASE_URL = 'postgres://isolated.invalid/db';
	process.env.NODE_ENV = 'development';
	process.env.PORT = String(API);
	delete process.env.REDIS_URL;
	delete process.env.UPSTASH_REDIS_REST_URL;
	const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
	const { sql } = await useIsolatedDb();
	const { createSession } = await import('../api/_lib/auth.js');
	const { roundIdFor, roundWindow } = await import('../api/_lib/strategy-battle.js');

	const [ada] = await sql`insert into users (email, display_name, username) values ('ada@battle.invalid', 'Ada', 'ada_battle') returning id`;
	const [bob] = await sql`insert into users (email, display_name, username) values ('bob@battle.invalid', 'Bob', 'bob_battle') returning id`;
	const [cara] = await sql`insert into users (email, display_name) values ('cara@battle.invalid', 'Cara') returning id`;
	const cookie = await createSession({ userId: ada.id, userAgent: 'battle-check', ip: '127.0.0.1', recordActivity: false, mfaVerified: true });
	const [agent] = await sql`insert into agent_identities (user_id, name, is_public, description) values (${bob.id}, 'Curve Hunter', true, 'Snipes fresh pump.fun launches') returning id`;
	await sql`
		insert into agent_sniper_strategies
			(agent_id, user_id, per_trade_lamports, max_concurrent_positions, min_market_cap_usd, max_market_cap_usd,
			 take_profit_pct, stop_loss_pct, trailing_stop_pct, max_hold_seconds, require_socials, daily_budget_lamports)
		values (${agent.id}, ${bob.id}, 80000000, 4, 7000, 50000, 90, 25, 12, 1200, true, 4000000000)
	`;

	const now = Date.now();
	const live = roundIdFor(now);
	const w = roundWindow(live);
	await sql`insert into strategy_battle_rounds (id, starts_at, ends_at, status, last_tick_at, last_tick_stats)
		values (${live}, ${w.startsAt.toISOString()}, ${w.endsAt.toISOString()}, 'running', now() - interval '90 seconds',
		        ${JSON.stringify({ at: new Date(now - 90_000).toISOString(), entries: 3, entered: 2, exited: 1, errors: 0 })}::jsonb)`;
	const spec = (pct) => ({
		scan: { kind: 'newTokens', limit: 20 },
		filters: ['token.marketCapSol >= 30'],
		entry: { side: 'buy', amountSol: 0.05 },
		exit: [{ if: `position.pnlPct >= ${pct}`, do: { side: 'sell', percent: 100 } }],
		caps: { sessionSpendCapSol: 1, maxOpenPositions: 5 },
	});
	const entries = [
		[bob.id, 'Momentum scalper', 6, 1.184, 7.5, 'lab', null],
		[cara.id, 'Clone of Curve Hunter', 4, 1.061, 4.1, 'clone', agent.id],
		[ada.id, 'Patient dip buyer', 0, 1, 0, 'lab', null],
	];
	let firstEntry = null;
	for (const [userId, name, trades, equity, dd, source, ref] of entries) {
		const [row] = await sql`
			insert into strategy_battle_entries
				(round_id, user_id, name, strategy, strategy_hash, source, source_ref, status, trade_count, closed_count, win_count,
				 cash_sol, equity_sol, peak_equity_sol, max_drawdown_pct, realized_pnl_sol, fees_sol, evaluated_count, last_tick_at)
			values (${live}, ${userId}, ${name}, ${JSON.stringify(spec(60))}::jsonb, ${`h-${name}`}, ${source}, ${ref}, 'running',
				${trades}, ${Math.max(0, trades - 1)}, ${Math.max(0, trades - 3)}, ${equity - 0.1}, ${equity}, ${equity + 0.02}, ${dd},
				${equity - 1}, ${trades * 0.0012}, ${trades * 40}, now() - interval '90 seconds')
			returning id
		`;
		firstEntry ||= row.id;
	}
	await sql`
		insert into strategy_battle_positions (entry_id, mint, symbol, status, cost_sol, amount_tokens, entry_price_sol, last_price_sol, last_value_sol, opened_at)
		values (${firstEntry}, 'THREEsynthetic1111111111111111111111111111', 'SYN', 'open', 0.05, 1500000, 0.0000000333, 0.000000041, 0.0612, now() - interval '20 minutes')
	`;
	await sql`
		insert into strategy_battle_positions (entry_id, mint, symbol, status, cost_sol, amount_tokens, entry_price_sol, exit_price_sol, proceeds_sol, pnl_sol, exit_reason, opened_at, closed_at)
		values (${firstEntry}, 'THREEsynthetic2222222222222222222222222222', 'SYN2', 'closed', 0.05, 1400000, 0.0000000357, 0.0000000595, 0.0828, 0.0328, 'exit rule: position.pnlPct >= 60', now() - interval '3 hours', now() - interval '2 hours')
	`;

	await import('../server/index.mjs');
	console.log(JSON.stringify({ cookie, agentId: agent.id, entryId: firstEntry, live }));
} else {
	const { chromium } = await import('playwright');
	const phone = process.argv.includes('--phone');
	const api = spawn('node', [new URL(import.meta.url).pathname, '--serve'], { stdio: ['ignore', 'pipe', 'inherit'] });
	const info = await new Promise((resolve, reject) => {
		let buf = '';
		const t = setTimeout(() => reject(new Error('isolated API did not start')), 400_000);
		api.on('exit', (c) => reject(new Error(`isolated API exited ${c}`)));
		api.stdout.on('data', (d) => {
			buf += d;
			const line = buf.split('\n').find((l) => l.startsWith('{"cookie"'));
			if (line) {
				clearTimeout(t);
				resolve(JSON.parse(line));
			}
		});
	});
	const web = spawn('node', ['node_modules/.bin/vite', '--port', String(WEB), '--strictPort'], {
		env: { ...process.env, VITE_NO_HMR: '1', DEV_API_PROXY: `http://127.0.0.1:${API}` },
		stdio: 'ignore',
	});
	const cleanup = () => {
		api.kill('SIGTERM');
		web.kill('SIGTERM');
	};
	process.on('exit', cleanup);
	for (let i = 0; i < 180; i++) {
		if ((await fetch(`http://localhost:${WEB}/battle`).catch(() => null))?.ok) break;
		await new Promise((r) => setTimeout(r, 1000));
	}

	const browser = await chromium.launch();
	const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
	const problems = [];
	// The site-wide walk companion (public/nav.js auto-starts it on a first
	// visit) renders WebGL, and headless SwiftShader reports its pixel readback
	// as a "GPU stall" driver message on every page. That is the renderer's
	// performance note, not a fault in the page, so it is the one line skipped.
	const rendererNote = (text) => /GL Driver Message .*GPU stall due to ReadPixels/.test(text);
	const watch = (page, label) => {
		page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !rendererNote(m.text()) && problems.push(`${label} ${m.type()}: ${m.text()}`));
		page.on('pageerror', (e) => problems.push(`${label} pageerror: ${e.message}`));
	};
	const out = { problems };
	const base = `http://localhost:${WEB}`;
	try {
		// Signed out: the board renders, ranked; the form is there.
		const anon = await ctx.newPage();
		watch(anon, '[anon /battle]');
		await anon.goto(`${base}/battle`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
		await anon.waitForSelector('#bbBoard[aria-busy="false"]', { timeout: 120_000 });
		out.board = await anon.locator('#bbBoard .sy-row-name').allTextContents();
		out.roundPanel = (await anon.textContent('#bbRound')).replace(/\s+/g, ' ').trim().slice(0, 240);
		await anon.click('#bbTabs button[data-round="next"]');
		await anon.waitForSelector('#bbBoard[aria-busy="false"]');
		out.nextBoardEmpty = (await anon.textContent('#bbBoard')).replace(/\s+/g, ' ').trim().slice(0, 200);
		await anon.screenshot({ path: `${process.env.BATTLE_SHOTS || '/tmp'}/battle-board${phone ? '-phone' : ''}.png`, fullPage: true });

		// One entry with its ledger.
		await anon.goto(`${base}/battle?entry=${info.entryId}`, { waitUntil: 'domcontentloaded' });
		await anon.waitForSelector('#bbFocus .bb-table, #bbFocus .sy-empty', { timeout: 60_000 });
		out.entryTitle = await anon.textContent('#bbFocus .bb-focus-title');
		out.entryPositions = await anon.locator('#bbFocus .bb-table tbody tr').count();

		// Signed in: clone preview, then one tap.
		await ctx.addCookies([{ name: '__Host-sid', value: info.cookie, url: base }]).catch(() => {});
		await ctx.setExtraHTTPHeaders({ cookie: `__Host-sid=${info.cookie}` });
		const me = await ctx.newPage();
		watch(me, '[signed-in]');
		await me.goto(`${base}/battle?clone=${info.agentId}`, { waitUntil: 'domcontentloaded' });
		await me.waitForSelector('#bbFocus .bb-xlate', { timeout: 60_000 });
		out.carried = await me.locator('#bbFocus .bb-xlate:not(.is-skipped) li b').allTextContents();
		out.skipped = await me.locator('#bbFocus .bb-xlate.is-skipped li b').allTextContents();
		await me.screenshot({ path: `${process.env.BATTLE_SHOTS || '/tmp'}/battle-clone${phone ? '-phone' : ''}.png`, fullPage: true });

		// The trader profile's one-tap clone button lands on the new entry.
		await me.goto(`${base}/trader/${info.agentId}`, { waitUntil: 'domcontentloaded' });
		const btn = me.locator('[data-battle-clone]').first();
		await btn.waitFor({ timeout: 90_000 });
		out.profileButton = await btn.textContent();
		await btn.click();
		await me.waitForURL(/\/battle\?entry=.*&cloned=1/, { timeout: 60_000 });
		await me.waitForSelector('#bbFocus .bb-focus-title', { timeout: 60_000 });
		out.afterClone = { url: me.url().replace(base, ''), title: await me.textContent('#bbFocus .bb-focus-title') };
		await me.waitForSelector('#bbMine li', { timeout: 60_000 });
		out.mine = await me.locator('#bbMine li b').allTextContents();
	} catch (err) {
		out.error = err.message;
	}
	await browser.close();
	console.log(JSON.stringify(out, null, 2));
	cleanup();
	process.exit(out.error || problems.length ? 1 : 0);
}
