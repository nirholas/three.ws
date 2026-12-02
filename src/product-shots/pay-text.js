/**
 * Plain-language price line for an x402 challenge. Each option is named in the
 * asset it is actually priced in, so a $THREE option is never shown as USDC.
 */

const NETWORKS = [
	[/^solana:/, 'Solana'],
	[/^eip155:8453$/, 'Base'],
	[/^eip155:196$/, 'X Layer'],
];

function networkName(network) {
	const s = String(network || '');
	for (const [re, name] of NETWORKS) if (re.test(s)) return name;
	return s || 'the accepted network';
}

function formatAmount(atomics, decimals) {
	const value = Number(atomics) / 10 ** decimals;
	return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

export function describeAccepts(accepts) {
	if (!Array.isArray(accepts)) return '';
	return accepts
		.map((a) => {
			const atomics = a.amount ?? a.maxAmountRequired;
			if (!atomics) return null;
			const decimals = Number.isInteger(a.extra?.decimals) ? a.extra.decimals : 6;
			const asset = a.extra?.name || 'USDC';
			return `${formatAmount(atomics, decimals)} ${asset} on ${networkName(a.network)}`;
		})
		.filter(Boolean)
		.join(' or ');
}
