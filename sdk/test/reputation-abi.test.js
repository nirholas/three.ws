/**
 * REPUTATION_REGISTRY_ABI matches the contract at the addresses exported next
 * to it: the ERC-8004 reference implementation.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Interface } from 'ethers';
import { REPUTATION_REGISTRY_ABI } from '../src/erc8004/abi.js';

test('the reputation ABI has the functions of the reference implementation', () => {
	const functions = [];
	new Interface(REPUTATION_REGISTRY_ABI).forEachFunction((f) => functions.push(f.format('sighash')));
	assert.deepEqual(functions.sort(), [
		'getClients(uint256)',
		'getIdentityRegistry()',
		'getLastIndex(uint256,address)',
		'getSummary(uint256,address[],string,string)',
		'giveFeedback(uint256,int128,uint8,string,string,string,string,bytes32)',
		'readFeedback(uint256,address,uint64)',
		'revokeFeedback(uint256,uint64)',
	]);
});
