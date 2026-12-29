/**
 * Keeps probes on the public internet.
 *
 * The addresses come from READMEs anyone can write, so without this a scan
 * could be used to reach services on the scanner's own network.
 */

import { lookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';

const privateV4 = new BlockList();
for (const [net, prefix] of [
	['0.0.0.0', 8],
	['10.0.0.0', 8],
	['100.64.0.0', 10],
	['127.0.0.0', 8],
	['169.254.0.0', 16],
	['172.16.0.0', 12],
	['192.0.0.0', 24],
	['192.0.2.0', 24],
	['192.88.99.0', 24],
	['192.168.0.0', 16],
	['198.18.0.0', 15],
	['198.51.100.0', 24],
	['203.0.113.0', 24],
	['224.0.0.0', 4],
	['240.0.0.0', 4]
]) {
	privateV4.addSubnet(net, prefix, 'ipv4');
}

/** Everything routable in IPv6 is in 2000::/3, apart from the ranges below. */
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const specialV6 = new BlockList();
for (const [net, prefix] of [
	['2001::', 23],
	['2001:db8::', 32],
	['2002::', 16],
	['3fff::', 20]
]) {
	specialV6.addSubnet(net, prefix, 'ipv6');
}

/** True when `ip` is an address on the public internet. */
export function isPublicAddress(ip) {
	const family = isIP(ip);
	if (family === 4) return !privateV4.check(ip, 'ipv4');
	if (family === 6) return globalV6.check(ip, 'ipv6') && !specialV6.check(ip, 'ipv6');
	return false;
}

/** The IP address in a URL's hostname, or '' when it is a name. */
export function literalAddress(hostname) {
	const bare = hostname.replace(/^\[|\]$/g, '');
	return isIP(bare) ? bare : '';
}

export function privateAddressError() {
	return Object.assign(new Error('points to a private network address'), { code: 'EPRIVATE' });
}

/**
 * A `lookup` for http.request that drops addresses `isAllowed` refuses. The
 * check runs on the address the socket then uses, so a name cannot pass it and
 * resolve to something else a moment later.
 */
export const guardedLookup = (isAllowed) => (hostname, options, callback) => {
	lookup(hostname, { ...options, all: true }, (error, addresses) => {
		if (error) return callback(error);
		const allowed = addresses.filter((entry) => isAllowed(entry.address));
		if (!allowed.length) return callback(privateAddressError());
		if (options.all) return callback(null, allowed);
		return callback(null, allowed[0].address, allowed[0].family);
	});
};
