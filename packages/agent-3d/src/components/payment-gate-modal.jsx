import { Modal } from '../shared/modal.js';
import { isUserRejection } from '../onchain/adapters/index.js';

/**
 * Show a blocking modal asking the caller to pay before a priced skill executes.
 *
 * Non-dismissible via backdrop/ESC while payment is in flight; the Cancel button
 * is the only exit path (it is disabled once the transaction starts).
 *
 * When onPay fails with an error that carries `payment`, the payment was sent and
 * may have gone through. The Pay button then becomes "Check payment" and calls
 * onCheck with it; it only pays again once onCheck fails without a `payment`.
 *
 * @param {{
 *   skill: string,
 *   amount: string,
 *   currencySymbol: string,
 *   chain: string,
 *   onPay: (opts: { setStatus: (msg: string) => void }) => Promise<string>,
 *   onCheck: (opts: { payment: object, setStatus: (msg: string) => void }) => Promise<string>,
 *   payment?: { signature: string },  An earlier payment that is still unsettled.
 *   onCancel?: () => void,
 * }} opts
 * @returns {Promise<string>} Resolves with intentId. Rejects with code=PAYMENT_CANCELLED on cancel.
 */
export function showPaymentGateModal({ skill, amount, currencySymbol, chain, onPay, onCheck, payment = null, onCancel }) {
	return new Promise((resolve, reject) => {
		// ── Body content ──────────────────────────────────────────────────────────
		const bodyEl = document.createElement('div');
		bodyEl.className = 'pgm-body';

		const chainSpan = chain ? `<span class="pgm-chain"> on ${_esc(chain)}</span>` : '';
		bodyEl.innerHTML = `
			<p class="pgm-price">
				<strong>${_esc(skill)}</strong> costs
				<strong>${_esc(amount)} ${_esc(currencySymbol)}</strong>${chainSpan}.
			</p>
			<p class="pgm-status" style="overflow-wrap:anywhere" role="status" aria-live="polite"></p>
		`;

		// ── Action buttons ────────────────────────────────────────────────────────
		const actionsEl = document.createElement('div');
		actionsEl.innerHTML = `
			<button class="pgm-cancel btn btn--secondary" type="button">Cancel</button>
			<button class="pgm-pay btn btn--primary" type="button">Pay</button>
		`;

		// ── Build modal ───────────────────────────────────────────────────────────
		const modal = new Modal({
			title: 'This skill requires payment',
			body: bodyEl,
			actions: actionsEl,
			dismissible: false,
		});

		const cancelBtn = modal.actionsEl.querySelector('.pgm-cancel');
		const payBtn    = modal.actionsEl.querySelector('.pgm-pay');
		const statusEl  = modal.bodyEl.querySelector('.pgm-status');

		// Set while a sent payment is unsettled: the Pay button checks it, never pays.
		function setPayment(next, message) {
			payment = next;
			payBtn.textContent = payment ? 'Check payment' : 'Pay';
			statusEl.textContent = payment
				? `${message} Check it before paying again. Transaction: ${payment.signature}`
				: message;
		}
		if (payment) setPayment(payment, 'An earlier payment for this skill may have gone through.');

		function close() {
			modal.destroy();
		}

		cancelBtn.addEventListener('click', () => {
			close();
			onCancel?.();
			reject(Object.assign(new Error('Payment cancelled'), { code: 'PAYMENT_CANCELLED' }));
		});

		payBtn.addEventListener('click', async () => {
			payBtn.disabled = true;
			cancelBtn.disabled = true;
			const setStatus = (msg) => { statusEl.textContent = msg; };
			setStatus(payment ? 'Checking payment…' : 'Processing…');
			try {
				const intentId = payment ? await onCheck({ payment, setStatus }) : await onPay({ setStatus });
				close();
				resolve(intentId);
			} catch (err) {
				if (err.payment) {
					setPayment(err.payment, err.message);
				} else if (payment) {
					setPayment(null, `${err.message} You can pay again.`);
				} else if (isUserRejection(err)) {
					statusEl.textContent = 'Payment declined in wallet. You can try again.';
				} else {
					statusEl.textContent = err.message || 'Payment failed.';
				}
				payBtn.disabled = false;
				cancelBtn.disabled = false;
			}
		});

		modal.open();
	});
}

function _esc(s) {
	return String(s ?? '').replace(
		/[<>&"]/g,
		(c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c],
	);
}
