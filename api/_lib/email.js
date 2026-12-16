// Transactional email via Resend. All sends are fire-and-forget — never await
// them on the critical path. Import sendEmail and call without await.
//
// Required env: RESEND_API_KEY, EMAIL_FROM (e.g. "three.ws <notifications@three.ws>")
// Optional env: EMAIL_REPLY_TO, APP_ORIGIN

import { Resend } from 'resend';
import { captureException } from './sentry.js';

let _client = null;
function client() {
	if (!_client) _client = new Resend(process.env.RESEND_API_KEY);
	return _client;
}

const FROM    = process.env.EMAIL_FROM     || 'three.ws <notifications@three.ws>';
const REPLY   = process.env.EMAIL_REPLY_TO || 'support@three.ws';
const APP_URL = process.env.APP_ORIGIN    || 'https://three.ws';

// ─── Payload builder ──────────────────────────────────────────────────────────
// Pure function — builds the exact object passed to Resend's emails.send.
// Exported so tests can assert the payload without mocking the Resend SDK.

export function buildPayload({ to, subject, html, text, headers = null }) {
	return {
		from: FROM,
		...(REPLY ? { replyTo: REPLY } : {}),
		to,
		subject,
		html,
		text,
		...(headers && Object.keys(headers).length ? { headers } : {}),
	};
}

// The RFC 8058 one-click unsubscribe pair for an email that carries a signed
// unsubscribe URL (api/_lib/email-unsubscribe.js). Mail clients show their own
// "Unsubscribe" button from these and POST the URL directly.
export function unsubscribeHeaders(unsubscribeUrl) {
	if (!unsubscribeUrl) return null;
	return {
		'List-Unsubscribe': `<${unsubscribeUrl}>`,
		'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
	};
}

// ─── Low-level send ───────────────────────────────────────────────────────────
// Returns { skipped: true, reason: 'missing_api_key' } when RESEND_API_KEY is
// unset (dev / preview deploys). Returns the Resend SDK response on success.
// Throws on transport failure — fire-and-forget callers must .catch().

export async function sendEmail({ to, subject, html, text, headers = null }) {
	if (!process.env.RESEND_API_KEY) {
		return { skipped: true, reason: 'missing_api_key' };
	}
	const payload = buildPayload({ to, subject, html, text, headers });
	try {
		return await client().emails.send(payload);
	} catch (err) {
		console.error('[email] send failed', err?.message);
		captureException(err, { to, subject });
		throw err;
	}
}

// ─── Renderers ────────────────────────────────────────────────────────────────
// Each returns { subject, html, text }. Exposed so tests can assert the
// rendered content directly without going through the send path.

export function renderWelcome({ displayName }) {
	const name = displayName || 'there';
	return {
		subject: 'Welcome to three.ws',
		html: welcomeHtml(name),
		text: welcomeText(name),
	};
}

export function renderVerify({ code, expiresInMinutes = 30 }) {
	return {
		subject: `${code} — verify your email`,
		html: verifyHtml(code, expiresInMinutes),
		text: verifyText(code, expiresInMinutes),
	};
}

export function renderPasswordReset({ resetUrl, expiresInMinutes = 60 }) {
	return {
		subject: 'Reset your three.ws password',
		html: resetHtml(resetUrl, expiresInMinutes),
		text: resetText(resetUrl, expiresInMinutes),
	};
}

export function renderSubscriptionConfirm({ plan, chain, txId }) {
	return {
		subject: `three.ws ${capitalize(plan)} plan activated`,
		html: subscriptionHtml(plan, chain, txId),
		text: subscriptionText(plan, chain, txId),
	};
}

export function renderPurchaseReceipt({ skillName, agentName, agentUrl, amount, currency, date, txUrl, txId }) {
	return {
		subject: `Your three.ws receipt — ${skillName}`,
		html: purchaseReceiptHtml({ skillName, agentName, agentUrl, amount, currency, date, txUrl, txId }),
		text: purchaseReceiptText({ skillName, agentName, agentUrl, amount, currency, date, txUrl, txId }),
	};
}

export function renderSaleNotification({ skillName, agentName, agentUrl, netAmount, currency, buyerHandle, date, txUrl, txId }) {
	return {
		subject: `You made a sale — ${skillName}`,
		html: saleNotificationHtml({ skillName, agentName, agentUrl, netAmount, currency, buyerHandle, date, txUrl, txId }),
		text: saleNotificationText({ skillName, agentName, agentUrl, netAmount, currency, buyerHandle, date, txUrl, txId }),
	};
}

export function renderReferralCommission({ amount, currency, fromHandle, skillName, date }) {
	return {
		subject: `You earned a referral commission`,
		html: referralCommissionHtml({ amount, currency, fromHandle, skillName, date }),
		text: referralCommissionText({ amount, currency, fromHandle, skillName, date }),
	};
}

// Accounts with no real inbox carry an address the platform minted under a
// `.local` domain (wallet, Privy, SAML, X and username sign-up). Never mail one.
export function isDeliverableEmail(address) {
	const v = String(address || '').trim().toLowerCase();
	const at = v.lastIndexOf('@');
	if (at < 1 || at === v.length - 1) return false;
	const domain = v.slice(at + 1);
	return domain !== 'local' && !domain.endsWith('.local');
}

// Sent when an account is deleted (DELETE /api/auth/me). GDPR Article 12(3):
// tell the person what was done, when the permanent purge happens, and how to
// stop it during the recovery window.
export function renderAccountDeleted({ purgeOn }) {
	const date = new Date(purgeOn).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
	return {
		subject: 'Your three.ws account was deleted',
		html: accountDeletedHtml(date),
		text: accountDeletedText(date),
	};
}

// ─── Template wrappers ────────────────────────────────────────────────────────

export function sendAccountDeletedEmail({ to, purgeOn }) {
	return sendEmail({ to, ...renderAccountDeleted({ purgeOn }) });
}

export function sendWelcomeEmail({ to, displayName }) {
	return sendEmail({ to, ...renderWelcome({ displayName }) });
}

export function sendVerificationEmail({ to, code, expiresInMinutes = 30 }) {
	return sendEmail({ to, ...renderVerify({ code, expiresInMinutes }) });
}

export function sendPasswordResetEmail({ to, resetUrl, expiresInMinutes = 60 }) {
	return sendEmail({ to, ...renderPasswordReset({ resetUrl, expiresInMinutes }) });
}

export function sendSubscriptionConfirmEmail({ to, plan, chain, txId }) {
	return sendEmail({ to, ...renderSubscriptionConfirm({ plan, chain, txId }) });
}

export function sendPurchaseReceiptEmail({ to, skillName, agentName, agentUrl, amount, currency, date, txUrl, txId }) {
	return sendEmail({ to, ...renderPurchaseReceipt({ skillName, agentName, agentUrl, amount, currency, date, txUrl, txId }) });
}

export function sendSaleNotificationEmail({ to, skillName, agentName, agentUrl, netAmount, currency, buyerHandle, date, txUrl, txId }) {
	return sendEmail({ to, ...renderSaleNotification({ skillName, agentName, agentUrl, netAmount, currency, buyerHandle, date, txUrl, txId }) });
}

export function sendReferralCommissionEmail({ to, amount, currency, fromHandle, skillName, date }) {
	return sendEmail({ to, ...renderReferralCommission({ amount, currency, fromHandle, skillName, date }) });
}

// An invitation to somebody's household: a role in a real building, sent to an
// email address that may not have a three.ws account behind it yet.
//
// Three things this template does deliberately, all of them because of what the
// link opens:
//
//   1. It names the ROLE and what that role can never do, in the email, not only
//      behind the link. Somebody forwarding an invitation should be able to see
//      that they are handing over a guest seat and not the house.
//   2. It never renders the home's label or the inviter's name as HTML. Both are
//      strings a person typed, and one of them is chosen by whoever set up the
//      home; `esc` is not optional here.
//   3. It says the link works once and when it stops working, because an invite
//      that quietly expires reads as a broken product rather than a policy.
//
// `roleNote` is the sentence that makes a guest seat legible to a person who has
// never used the product. The guest line is the one that matters: it is the
// difference between letting somebody water the plants and letting them open the
// front door.
const HOUSEHOLD_ROLE_NOTE = {
	admin: 'You will be able to control everything in the home, approve unlocking a door, and invite other people. You will not be able to disconnect the home.',
	member: 'You will be able to control everything in the home and approve unlocking a door, the same as anybody who lives there.',
	guest: 'You will be able to control the things you have been given. You will never be able to approve unlocking a door, opening a garage or disarming an alarm.',
	viewer: 'You will be able to watch the things you have been given, and change nothing.',
};

export function renderHouseholdInvite({ homeLabel, role, inviterName, inviteUrl, expiresAt }) {
	const label = homeLabel || 'a home';
	const who = inviterName ? `${inviterName} has` : 'Somebody has';
	const note = HOUSEHOLD_ROLE_NOTE[role] || 'You will be able to reach this home from your three.ws account.';
	const expiry = expiresAt ? new Date(expiresAt).toUTCString() : null;
	return {
		subject: `${who.replace(' has', '')} invited you to ${label} on three.ws`,
		html: householdInviteHtml({ label, role, who, note, inviteUrl, expiry }),
		text: householdInviteText({ label, role, who, note, inviteUrl, expiry }),
	};
}

export function sendHouseholdInviteEmail({ to, homeLabel, role, inviterName, inviteUrl, expiresAt }) {
	return sendEmail({ to, ...renderHouseholdInvite({ homeLabel, role, inviterName, inviteUrl, expiresAt }) });
}

// A model's name in a subject line: one line, no control or bidi-override
// characters, at most 60 characters. The caller has already shortened it for
// the notification; this is the last guard before a mail header.
function subjectName(name) {
	const clean = String(name || '')
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	const chars = [...clean];
	return chars.length > 60 ? `${chars.slice(0, 57).join('').trimEnd()}…` : clean;
}

function forgeFooter(reason, unsubscribeUrl) {
	const stop = unsubscribeUrl
		? `<a href="${esc(unsubscribeUrl)}" style="color:#6a5cff">Unsubscribe from creation emails</a>, or choose exactly what you get in your <a href="${APP_URL}/dashboard/settings" style="color:#6a5cff">notification settings</a>.`
		: `Turn these off any time in your <a href="${APP_URL}/dashboard/settings" style="color:#6a5cff">notification settings</a>.`;
	return `<p class="muted">${reason} ${stop}</p>`;
}

function forgeFooterText(unsubscribeUrl) {
	return unsubscribeUrl
		? `Unsubscribe from creation emails: ${unsubscribeUrl}\nManage notifications: ${APP_URL}/dashboard/settings`
		: `Manage notifications: ${APP_URL}/dashboard/settings`;
}

// Unattended forge completion: sent only by the server-side finalizer when a
// generation finished after the creator left the page. `creationPath` is the
// site-relative share path (/forge?share=<id>); `unsubscribeUrl` is the signed
// one-click link for the creations category.
export function renderForgeComplete({ prompt, creationPath, previewImageUrl, unsubscribeUrl = null }) {
	const url = `${APP_URL}${creationPath}`;
	const name = subjectName(prompt);
	const quoted = name ? `"${name}"` : '';
	const preview = previewImageUrl
		? `<img src="${esc(previewImageUrl)}" alt="Model preview" style="width:100%;max-width:456px;border-radius:12px;border:1px solid #2a2a36;margin:0 0 16px" />`
		: '';
	return {
		subject: `Your 3D model is ready: ${quoted || 'your model'}`,
		html: layout('Your 3D model is ready', `
    <p class="brand">three.ws</p>
    <h1>Your 3D model is ready</h1>
    ${quoted ? `<p>Your generation ${esc(quoted)} finished while you were away. It's saved to your gallery and ready to view, share, or refine.</p>` : `<p>Your 3D generation finished while you were away. It's saved to your gallery and ready to view, share, or refine.</p>`}
    ${preview}
    <a class="btn" href="${esc(url)}">View your model</a>
    <hr>
    ${forgeFooter("You're getting this because a generation you started on three.ws finished after you left the page.", unsubscribeUrl)}
  `),
		text: `Your 3D model is ready\n\n${quoted ? `Your generation ${quoted} finished while you were away.` : 'Your 3D generation finished while you were away.'} It's saved to your gallery.\n\nView it: ${url}\n\n${forgeFooterText(unsubscribeUrl)}`,
		headers: unsubscribeHeaders(unsubscribeUrl),
	};
}

export function sendForgeCompleteEmail({ to, prompt, creationPath, previewImageUrl, unsubscribeUrl = null }) {
	return sendEmail({ to, ...renderForgeComplete({ prompt, creationPath, previewImageUrl, unsubscribeUrl }) });
}

// Unattended forge failure: sent by the finalizer when a generation the creator
// walked away from could not be made on any lane. A creator who left the page
// asked to be told either way, so the answer is never silence. `retryPath` is
// the site-relative Forge link with the prompt and tier filled back in.
export function renderForgeFailed({ prompt, retryPath, unsubscribeUrl = null }) {
	const url = `${APP_URL}${retryPath || '/forge'}`;
	const name = subjectName(prompt);
	const quoted = name ? `"${name}"` : '';
	return {
		subject: `Your 3D model could not be made: ${quoted || 'your generation'}`,
		html: layout('Your 3D model could not be made', `
    <p class="brand">three.ws</p>
    <h1>Your 3D model could not be made</h1>
    <p>${quoted ? `Your generation ${esc(quoted)}` : 'Your 3D generation'} did not finish. Every engine we tried for it failed, so nothing was saved to your gallery.</p>
    <p>Trying again usually works: the link below opens the Forge with your prompt filled in.</p>
    <a class="btn" href="${esc(url)}">Try again</a>
    <hr>
    ${forgeFooter("You're getting this because a generation you started on three.ws stopped after you left the page.", unsubscribeUrl)}
  `),
		text: `Your 3D model could not be made\n\n${quoted ? `Your generation ${quoted}` : 'Your 3D generation'} did not finish. Every engine we tried for it failed, so nothing was saved.\n\nTry again: ${url}\n\n${forgeFooterText(unsubscribeUrl)}`,
		headers: unsubscribeHeaders(unsubscribeUrl),
	};
}

export function sendForgeFailedEmail({ to, prompt, retryPath, unsubscribeUrl = null }) {
	return sendEmail({ to, ...renderForgeFailed({ prompt, retryPath, unsubscribeUrl }) });
}

// Event Markets: sent once to an entrant (with a verified address and the email
// channel left on) when a market they are an outcome of opens.
export function renderEventMarketEntrant({ title, outcomeLabel, probability, evenPrior, kitUrl }) {
	const pct = `${Math.round(probability * 100)}%`;
	const standing = evenPrior
		? 'No one has picked yet, so the market starts as an even split.'
		: `The crowd currently gives ${outcomeLabel} ${pct}.`;
	return {
		subject: `You're in a market: ${title}`,
		html: layout("You're in a market", `
    <p class="brand">three.ws</p>
    <h1>You're in a market</h1>
    <p><strong>${esc(outcomeLabel)}</strong> is an entrant in <strong>${esc(title)}</strong>. Anyone on three.ws can call who wins it. ${esc(standing)}</p>
    <p>Your kit has a share card, ready-made post text, your link and live stats. Tell your followers to call it.</p>
    <a class="btn" href="${esc(kitUrl)}">Open your kit</a>
    <hr>
    <p class="muted">Free to play: picks are points with no cash value. Turn these emails off in your <a href="${APP_URL}/settings/" style="color:#6a5cff">notification preferences</a>, or opt out of being featured in markets there.</p>
  `),
		text: `You're in a market: ${title}\n\n${outcomeLabel} is an entrant. ${standing}\n\nOpen your kit: ${kitUrl}\n\nManage notifications: ${APP_URL}/settings/`,
	};
}

export function sendEventMarketEntrantEmail({ to, ...rest }) {
	return sendEmail({ to, ...renderEventMarketEntrant(rest) });
}

// Approval inbox fallback (api/_lib/approvals.js): sent only when no push device
// or paired chat reached the owner. Carries the full confirmation table so the
// owner sees exactly what they would approve, and a signed deep link to it. The
// email never approves anything itself: the decision happens on the page.
export function renderApprovalRequest({ agentName, summary, table, riskNotes = [], link, expiresAt }) {
	const url = `${APP_URL}${link}`;
	const who = agentName || 'Your agent';
	const until = new Date(expiresAt).toUTCString();
	const rows = (table || []).map((r) => `<tr><td style="padding:6px 12px 6px 0;color:#9a9ab0;white-space:nowrap">${esc(r.label)}</td><td style="padding:6px 0;font-family:ui-monospace,Menlo,monospace;word-break:break-all">${esc(r.full && r.full !== r.value ? `${r.value}: ${r.full}` : r.value)}</td></tr>`).join('');
	const notes = riskNotes.length ? `<ul style="padding-left:18px;margin:0 0 16px">${riskNotes.map((n) => `<li style="margin:4px 0">${esc(n)}</li>`).join('')}</ul>` : '';
	return {
		subject: `Approval needed: ${summary.length > 80 ? `${summary.slice(0, 77)}...` : summary}`,
		html: layout('Approval needed', `
    <p class="brand">three.ws</p>
    <h1>${esc(who)} is waiting for your approval</h1>
    <p>${esc(summary)}</p>
    <table style="border-collapse:collapse;margin:0 0 16px;font-size:14px">${rows}</table>
    ${notes}
    <a class="btn" href="${esc(url)}">Review and decide</a>
    <p class="muted">Nothing happens unless you approve. This request expires ${esc(until)}; after that it can never execute.</p>
    <hr>
    <p class="muted">You're getting this email because no push device or paired chat reached you. Turn on push at <a href="${APP_URL}/approvals" style="color:#6a5cff">three.ws/approvals</a> to approve in one tap.</p>
  `),
		text: `${who} is waiting for your approval\n\n${summary}\n\n${(table || []).map((r) => `${r.label}: ${r.full || r.value}`).join('\n')}\n${riskNotes.length ? `\n${riskNotes.map((n) => `- ${n}`).join('\n')}\n` : ''}\nReview and decide: ${url}\n\nNothing happens unless you approve. Expires ${until}.`,
	};
}

// Microsoft Marketplace free trial reminder, 7 days and 1 day before the trial
// converts. Sent by api/cron/microsoft-trial-reminders.js beside the in-app
// notification. Microsoft bills the customer, so the email says what converts
// and links to the Microsoft surface where the trial is managed or cancelled.
export function renderMicrosoftTrialEnding({ days_left, trial_ends_at, plan_name, price_label, auto_renew, manage_url, link }) {
	const ends = new Date(trial_ends_at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
	const when = days_left <= 1 ? 'tomorrow' : `in ${days_left} days`;
	const then = price_label ? `${plan_name} at ${price_label}` : `the paid ${plan_name} plan`;
	const outcome = auto_renew
		? `When it ends, Microsoft starts billing ${then} on your Microsoft invoice. Nothing changes in three.ws: your agents, avatars and plan features keep working.`
		: `Auto-renew is off on this subscription, so it will not convert: three.ws access ends with the trial unless you turn auto-renew back on in Microsoft.`;
	const url = `${APP_URL}${link}`;
	return {
		subject: `Your three.ws free trial ends ${when}`,
		html: layout('Your free trial is ending', `
    <p class="brand">three.ws</p>
    <h1>Your free trial ends ${esc(when)}</h1>
    <p>Your three.ws ${esc(plan_name)} free trial through Microsoft Marketplace runs until the end of ${esc(ends)} (UTC).</p>
    <p>${esc(outcome)}</p>
    <a class="btn" href="${esc(manage_url)}">Manage in Microsoft</a>
    <p class="muted">To keep the plan, do nothing. To cancel or change plans, use the Azure portal (SaaS) or the Microsoft 365 admin center; three.ws picks the change up automatically. Subscription details: <a href="${esc(url)}" style="color:#6a5cff">${esc(url)}</a></p>
  `),
		text: `Your three.ws free trial ends ${when}\n\nYour ${plan_name} free trial through Microsoft Marketplace runs until the end of ${ends} (UTC).\n\n${outcome}\n\nManage in Microsoft: ${manage_url}\nSubscription details: ${url}`,
	};
}

// Destination-allowlist alert. Sent beside the in-app, push, Telegram and Discord
// notices so an owner who is away from their phone still sees a new payout
// address arrive. The cancel link works without a session so one tap stops it.
export function renderWhitelistNotice({ headline, agentName, entry = null, detail = '', cancelUrl = null, link }) {
	const who = agentName || 'Your agent';
	const rows = entry
		? [['Address', entry.address], ['Chain', entry.chain], ['Label', entry.label], ['Available', entry.activates_at ? new Date(entry.activates_at).toUTCString() : null]].filter((r) => r[1])
		: [];
	const table = rows.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#9a9ab0;white-space:nowrap">${esc(k)}</td><td style="padding:6px 0;font-family:ui-monospace,Menlo,monospace;word-break:break-all">${esc(v)}</td></tr>`).join('');
	const cancel = cancelUrl ? `<a class="btn" href="${esc(cancelUrl)}">Cancel this address</a>` : '';
	return {
		subject: `${headline}: ${who}`,
		html: layout('Wallet allowlist', `
    <p class="brand">three.ws</p>
    <h1>${esc(headline)}</h1>
    <p>${esc(who)}${detail ? `: ${esc(detail)}` : ''}</p>
    ${table ? `<table style="border-collapse:collapse;margin:0 0 16px;font-size:14px">${table}</table>` : ''}
    ${cancel}
    <p><a href="${esc(link)}" style="color:#6a5cff">Review the allowlist</a></p>
    <p class="muted">If you did not make this change, cancel it now and freeze the wallet from the allowlist page.</p>
  `),
		text: `${headline}\n\n${who}${detail ? `: ${detail}` : ''}\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n${cancelUrl ? `\nCancel this address: ${cancelUrl}\n` : ''}\nReview the allowlist: ${link}\n\nIf you did not make this change, cancel it now and freeze the wallet.`,
	};
}

// One-time code that re-authenticates the owner for a single allowlist change.
export function renderStepUpCode({ code, expiresInMinutes = 10, action = 'allowlist change', where = 'the wallet allowlist page' }) {
	return {
		subject: `Your three.ws confirmation code: ${code}`,
		html: layout('Confirmation code', `
    <p class="brand">three.ws</p>
    <h1>Confirm your ${esc(action)}</h1>
    <p style="font-size:28px;letter-spacing:6px;font-family:ui-monospace,Menlo,monospace;margin:16px 0">${esc(code)}</p>
    <p>Enter this code in ${esc(where)}. It works once and expires in ${esc(expiresInMinutes)} minutes.</p>
    <p class="muted">Nobody from three.ws will ever ask for this code. If you did not request it, ignore this email and consider changing your password.</p>
  `),
		text: `Your three.ws confirmation code: ${code}\n\nIt works once and expires in ${expiresInMinutes} minutes. Nobody from three.ws will ask for it. If you did not request it, ignore this email.`,
	};
}

export function sendApprovalRequestEmail({ to, ...rest }) {
	return sendEmail({ to, ...renderApprovalRequest(rest) });
}

// Double opt-in newsletter confirmation. Minimal localization (prompt 38) so a
// subscriber confirms in their own language; unknown locales fall back to en.
const NEWSLETTER_I18N = {
	en: { subject: 'Confirm your three.ws subscription', heading: 'Confirm your subscription', body: 'Tap below to confirm you want updates from three.ws — new features, launches, and changelog highlights.', cta: 'Confirm subscription', foot: "If you didn't request this, you can ignore this email." },
	es: { subject: 'Confirma tu suscripción a three.ws', heading: 'Confirma tu suscripción', body: 'Toca abajo para confirmar que quieres novedades de three.ws — nuevas funciones, lanzamientos y cambios destacados.', cta: 'Confirmar suscripción', foot: 'Si no lo solicitaste, puedes ignorar este correo.' },
	fr: { subject: 'Confirmez votre abonnement three.ws', heading: 'Confirmez votre abonnement', body: 'Appuyez ci-dessous pour confirmer que vous souhaitez recevoir les actualités de three.ws — nouvelles fonctionnalités, lancements et nouveautés.', cta: "Confirmer l'abonnement", foot: "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail." },
	pt: { subject: 'Confirme a sua inscrição na three.ws', heading: 'Confirme a sua inscrição', body: 'Toque abaixo para confirmar que deseja novidades da three.ws — novos recursos, lançamentos e destaques.', cta: 'Confirmar inscrição', foot: 'Se não foi você, pode ignorar este e-mail.' },
	de: { subject: 'Bestätige dein three.ws-Abo', heading: 'Abo bestätigen', body: 'Tippe unten, um zu bestätigen, dass du Updates von three.ws erhalten möchtest — neue Funktionen, Launches und Changelog-Highlights.', cta: 'Abo bestätigen', foot: 'Falls du das nicht angefordert hast, ignoriere diese E-Mail.' },
};

function newsletterCopy(locale) {
	const lang = String(locale || 'en').slice(0, 2).toLowerCase();
	return NEWSLETTER_I18N[lang] || NEWSLETTER_I18N.en;
}

export function renderNewsletterConfirm({ confirmUrl, locale }) {
	const t = newsletterCopy(locale);
	return {
		subject: t.subject,
		html: layout(t.subject, `
    <p class="brand">three.ws</p>
    <h1>${esc(t.heading)}</h1>
    <p>${esc(t.body)}</p>
    <a class="btn" href="${esc(confirmUrl)}">${esc(t.cta)}</a>
    <hr>
    <p class="muted">${esc(t.foot)}</p>
  `),
		text: `${t.heading}\n\n${t.body}\n\n${confirmUrl}\n\n${t.foot}`,
	};
}

export function sendNewsletterConfirmEmail({ to, confirmUrl, locale }) {
	return sendEmail({ to, ...renderNewsletterConfirm({ confirmUrl, locale }) });
}

// ─── HTML helpers ─────────────────────────────────────────────────────────────

function layout(title, body) {
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
  body{font-family:-apple-system,system-ui,'Segoe UI',sans-serif;background:#080814;color:#eee;margin:0;padding:32px 16px}
  .card{max-width:520px;margin:0 auto;background:#14141c;border:1px solid #2a2a36;border-radius:16px;padding:36px 32px}
  .brand{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#6a5cff;margin:0 0 20px}
  h1{font-size:22px;margin:0 0 12px;letter-spacing:-.01em}
  p{color:#aaa;line-height:1.6;margin:0 0 16px;font-size:15px}
  .btn{display:inline-block;padding:12px 24px;background:linear-gradient(135deg,#6a5cff,#ff5ca8);color:#fff;text-decoration:none;border-radius:10px;font-weight:600;font-size:15px;margin:8px 0 20px}
  .code{font-family:monospace;font-size:32px;letter-spacing:.15em;color:#fff;background:#0f0f17;border:1px solid #2a2a36;border-radius:8px;padding:12px 20px;display:inline-block;margin:8px 0 20px}
  .muted{color:#555;font-size:13px}
  hr{border:none;border-top:1px solid #2a2a36;margin:24px 0}
</style>
</head>
<body><div class="card">${body}</div></body>
</html>`;
}

function welcomeHtml(name) {
	return layout('Welcome to three.ws', `
    <p class="brand">three.ws</p>
    <h1>Welcome, ${esc(name)}</h1>
    <p>Your account is ready. Start by uploading your first 3D avatar or connecting an on-chain agent identity.</p>
    <a class="btn" href="${APP_URL}/dashboard/">Open Dashboard</a>
    <hr>
    <p class="muted">Questions? Reply to this email and we'll help you out.</p>
  `);
}

function welcomeText(name) {
	return `Welcome to three.ws, ${name}!\n\nYour account is ready. Open your dashboard: ${APP_URL}/dashboard/\n\nQuestions? Reply to this email.`;
}

function verifyHtml(code, mins) {
	return layout('Verify your email', `
    <p class="brand">three.ws</p>
    <h1>Verify your email</h1>
    <p>Enter this code to verify your email address. It expires in ${mins} minutes.</p>
    <div class="code">${esc(code)}</div>
    <p class="muted">If you didn't request this, you can ignore it.</p>
  `);
}

function verifyText(code, mins) {
	return `Your three.ws verification code is: ${code}\n\nExpires in ${mins} minutes.`;
}

function resetHtml(url, mins) {
	return layout('Reset your three.ws password', `
    <p class="brand">three.ws</p>
    <h1>Reset your password</h1>
    <p>Click below to set a new password. This link expires in ${mins} minutes.</p>
    <a class="btn" href="${esc(url)}">Reset password</a>
    <p class="muted">If you didn't request a reset, you can safely ignore this email.</p>
  `);
}

function resetText(url, mins) {
	return `Reset your three.ws password:\n${url}\n\nExpires in ${mins} minutes.`;
}

function accountDeletedHtml(date) {
	return layout('Your three.ws account was deleted', `
    <p class="brand">three.ws</p>
    <h1>Your account was deleted</h1>
    <p>We received a request from your signed-in session to delete your three.ws account. You have been signed out everywhere, your avatars, agents and embeds are no longer public, and your username is free.</p>
    <p>On <strong>${esc(date)}</strong> everything is permanently erased: your uploads and files, your account record, and your analytics. Records the law requires us to keep (legal acceptances, and financial records with your name, email and wallet removed) are kept as described in our privacy policy.</p>
    <p>Changed your mind, or did not request this? Reply to this email or write to <a href="mailto:privacy@three.ws" style="color:#9d93ff">privacy@three.ws</a> before ${esc(date)} and we will restore the account.</p>
    <a class="btn" href="${APP_URL}/docs/account-deletion">What gets deleted</a>
    <p class="muted">Blockchain transactions are public and permanent, and are not affected.</p>
  `);
}

function accountDeletedText(date) {
	return [
		'Your three.ws account was deleted.',
		'',
		'You have been signed out everywhere, your avatars, agents and embeds are no longer public, and your username is free.',
		'',
		`On ${date} everything is permanently erased: your uploads and files, your account record, and your analytics. Legal acceptance records, and financial records with your name, email and wallet removed, are kept as described in our privacy policy.`,
		'',
		`Changed your mind, or did not request this? Reply to this email or write to privacy@three.ws before ${date} and we will restore the account.`,
		'',
		`What gets deleted: ${APP_URL}/docs/account-deletion`,
	].join('\n');
}

function subscriptionHtml(plan, chain, txId) {
	return layout(`${capitalize(plan)} plan activated`, `
    <p class="brand">three.ws</p>
    <h1>${capitalize(plan)} plan activated</h1>
    <p>Your <strong>${capitalize(plan)}</strong> subscription is now active on ${capitalize(chain)}.</p>
    ${txId ? `<p class="muted">Transaction: <code>${esc(txId)}</code></p>` : ''}
    <a class="btn" href="${APP_URL}/dashboard/">Go to Dashboard</a>
    <p class="muted">Consumers in the EEA and the UK can withdraw within 14 days: <a href="${APP_URL}/withdraw">withdraw from contract here</a>. If you asked us to start right away, you pay only for the part you used.</p>
  `);
}

function householdInviteHtml({ label, role, who, note, inviteUrl, expiry }) {
	return layout(`You have been invited to ${label}`, `
    <p class="brand">three.ws</p>
    <h1>You have been invited to ${esc(label)}</h1>
    <p>${esc(who)} given you access to a home they connected to three.ws, as a <strong>${esc(role)}</strong>.</p>
    <p>${esc(note)}</p>
    <a class="btn" href="${esc(inviteUrl)}">See the invitation</a>
    <p class="muted">The link opens a page that shows exactly what you would be able to do before you accept anything. It works once${expiry ? `, and stops working after ${esc(expiry)}` : ''}.</p>
    <p class="muted">If you were not expecting this, you can ignore it. Nothing happens to your account unless you open the link and accept.</p>
  `);
}

function householdInviteText({ label, role, who, note, inviteUrl, expiry }) {
	return [
		`${who} given you access to ${label} on three.ws, as a ${role}.`,
		'',
		note,
		'',
		`See the invitation: ${inviteUrl}`,
		'',
		`The link works once${expiry ? `, and stops working after ${expiry}` : ''}.`,
		'If you were not expecting this, you can ignore it.',
	].join('\n');
}

function subscriptionText(plan, chain, txId) {
	return `Your three.ws ${plan} plan is now active on ${chain}.\n${txId ? `Transaction: ${txId}\n` : ''}Open dashboard: ${APP_URL}/dashboard/\n\nConsumers in the EEA and the UK can withdraw within 14 days: ${APP_URL}/withdraw. If you asked us to start right away, you pay only for the part you used.`;
}

// Renders a label/value row used by the receipt + sale templates.
function row(label, value) {
	if (value === null || value === undefined || value === '') return '';
	return `<tr><td style="padding:6px 0;color:#777;font-size:13px">${esc(label)}</td><td style="padding:6px 0;color:#eee;font-size:14px;text-align:right;font-weight:600">${value}</td></tr>`;
}

function purchaseReceiptHtml({ skillName, agentName, agentUrl, amount, currency, date, txUrl, txId }) {
	const txCell = txUrl
		? `<a href="${esc(txUrl)}" style="color:#6a5cff;text-decoration:none">${esc(shortTx(txId))}</a>`
		: (txId ? `<code>${esc(shortTx(txId))}</code>` : '');
	return layout(`Receipt — ${skillName}`, `
    <p class="brand">three.ws</p>
    <h1>Purchase confirmed</h1>
    <p>Thanks for your purchase. Here's your receipt for <strong>${esc(skillName)}</strong>${agentName ? ` from <strong>${esc(agentName)}</strong>` : ''}.</p>
    <table style="width:100%;border-collapse:collapse;margin:8px 0 20px">
      ${row('Skill', esc(skillName))}
      ${agentName ? row('Agent', esc(agentName)) : ''}
      ${row('Amount', `${esc(amount)} ${esc(currency)}`)}
      ${date ? row('Date', esc(date)) : ''}
      ${txCell ? row('Transaction', txCell) : ''}
    </table>
    ${agentUrl ? `<a class="btn" href="${esc(agentUrl)}">View agent</a>` : ''}
    <hr>
    <p class="muted">Keep this email as proof of purchase. Questions? Reply and we'll help.</p>
  `);
}

function purchaseReceiptText({ skillName, agentName, agentUrl, amount, currency, date, txUrl, txId }) {
	return [
		`Purchase confirmed — three.ws`,
		``,
		`Skill: ${skillName}`,
		agentName ? `Agent: ${agentName}` : null,
		`Amount: ${amount} ${currency}`,
		date ? `Date: ${date}` : null,
		txId ? `Transaction: ${txUrl || txId}` : null,
		agentUrl ? `\nView agent: ${agentUrl}` : null,
		``,
		`Keep this email as proof of purchase.`,
	].filter(Boolean).join('\n');
}

function saleNotificationHtml({ skillName, agentName, agentUrl, netAmount, currency, buyerHandle, date, txUrl, txId }) {
	const txCell = txUrl
		? `<a href="${esc(txUrl)}" style="color:#6a5cff;text-decoration:none">${esc(shortTx(txId))}</a>`
		: (txId ? `<code>${esc(shortTx(txId))}</code>` : '');
	return layout(`You made a sale`, `
    <p class="brand">three.ws</p>
    <h1>You made a sale</h1>
    <p>Someone purchased <strong>${esc(skillName)}</strong>${agentName ? ` on <strong>${esc(agentName)}</strong>` : ''}. Your net earnings have been recorded.</p>
    <table style="width:100%;border-collapse:collapse;margin:8px 0 20px">
      ${row('Skill', esc(skillName))}
      ${agentName ? row('Agent', esc(agentName)) : ''}
      ${row('Net earnings', `${esc(netAmount)} ${esc(currency)}`)}
      ${buyerHandle ? row('Buyer', esc(buyerHandle)) : ''}
      ${date ? row('Date', esc(date)) : ''}
      ${txCell ? row('Transaction', txCell) : ''}
    </table>
    <a class="btn" href="${APP_URL}/dashboard/">View earnings</a>
    ${agentUrl ? `<hr><p class="muted">Manage this agent: <a href="${esc(agentUrl)}" style="color:#6a5cff">${esc(agentUrl)}</a></p>` : ''}
  `);
}

function saleNotificationText({ skillName, agentName, agentUrl, netAmount, currency, buyerHandle, date, txUrl, txId }) {
	return [
		`You made a sale — three.ws`,
		``,
		`Skill: ${skillName}`,
		agentName ? `Agent: ${agentName}` : null,
		`Net earnings: ${netAmount} ${currency}`,
		buyerHandle ? `Buyer: ${buyerHandle}` : null,
		date ? `Date: ${date}` : null,
		txId ? `Transaction: ${txUrl || txId}` : null,
		``,
		`View earnings: ${APP_URL}/dashboard/`,
		agentUrl ? `Manage agent: ${agentUrl}` : null,
	].filter(Boolean).join('\n');
}

function referralCommissionHtml({ amount, currency, fromHandle, skillName, date }) {
	return layout(`Referral commission earned`, `
    <p class="brand">three.ws</p>
    <h1>You earned a commission</h1>
    <p>A purchase by ${fromHandle ? `<strong>${esc(fromHandle)}</strong>` : 'someone you referred'} earned you a referral commission.</p>
    <table style="width:100%;border-collapse:collapse;margin:8px 0 20px">
      ${row('Commission', `${esc(amount)} ${esc(currency)}`)}
      ${fromHandle ? row('From', esc(fromHandle)) : ''}
      ${skillName ? row('Skill', esc(skillName)) : ''}
      ${date ? row('Date', esc(date)) : ''}
    </table>
    <a class="btn" href="${APP_URL}/dashboard/">View earnings</a>
    <hr>
    <p class="muted">Keep sharing your referral link to keep earning.</p>
  `);
}

function referralCommissionText({ amount, currency, fromHandle, skillName, date }) {
	return [
		`You earned a referral commission — three.ws`,
		``,
		`Commission: ${amount} ${currency}`,
		fromHandle ? `From: ${fromHandle}` : null,
		skillName ? `Skill: ${skillName}` : null,
		date ? `Date: ${date}` : null,
		``,
		`View earnings: ${APP_URL}/dashboard/`,
	].filter(Boolean).join('\n');
}

function shortTx(tx) {
	const s = String(tx || '');
	return s.length > 16 ? `${s.slice(0, 8)}…${s.slice(-6)}` : s;
}

function esc(s) {
	return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function capitalize(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
