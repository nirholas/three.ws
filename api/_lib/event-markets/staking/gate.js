// Who may see the staking panel. Nobody may stake: staked Event Markets are a
// closed product (api/_lib/closed-products.js), so the gate is closed in code
// and no env flag, setting or attestation can open it. The panel still renders
// for existing stakes: a viewer sees their own claim and refund state, and the
// free-to-play picks are unaffected.

import { clientCountry } from '../../client-geo.js';
import { stakingConfig } from './config.js';

/**
 * @param {{req:object}} ctx
 * @returns {{available:false, reason:'disabled', country:?string, needs_attestation:false, needs_agreement:false, min_age:number}}
 */
export function evaluateGate({ req }) {
	const cfg = stakingConfig();
	return { available: false, reason: 'disabled', country: clientCountry(req), min_age: cfg.minAge, needs_attestation: false, needs_agreement: false };
}

export const GATE_MESSAGES = {
	disabled: 'Staked markets are closed. Free picks are unaffected, and any claim or refund you are owed still works.',
};
