// Refusal type and amount formatting for staked Event Markets. New stakes are
// closed (api/_lib/closed-products.js), so there are no stake limit checks left.

export class StakeRefusal extends Error {
	constructor(code, message, detail = null) {
		super(message);
		this.code = code;
		this.detail = detail;
	}
}

const fmt = (v, decimals) => {
	const s = v.toString().padStart(decimals + 1, '0');
	const whole = s.slice(0, -decimals) || '0';
	const frac = s.slice(-decimals).replace(/0+$/, '');
	return frac ? `${whole}.${frac}` : whole;
};
export const formatAmount = fmt;
