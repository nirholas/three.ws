/**
 * An injected EIP-1193 wallet with no network behind it.
 *
 * Signs with a throwaway ethers key and answers every transaction with an
 * instantly mined receipt. `sent` records the transactions, `log` lets a test
 * share one ordered record with its fetch mock.
 */

import { BrowserProvider, Wallet } from 'ethers';

export function fakeWallet({ chainId = 84532, logsFor = () => [], log = [] } = {}) {
	const wallet = Wallet.createRandom();
	const sent = [];
	const quantity = (n) => `0x${n.toString(16)}`;
	const hashOf = (i) => `0x${String(i + 1).padStart(64, '0')}`;
	const block = { blockHash: hashOf(98), blockNumber: '0x1', transactionIndex: '0x0' };

	const methods = {
		eth_chainId: () => quantity(chainId),
		eth_accounts: () => [wallet.address],
		eth_requestAccounts: () => [wallet.address],
		eth_blockNumber: () => '0x2',
		eth_estimateGas: () => '0x5208',
		eth_signTypedData_v4: ([, json]) => {
			const { domain, types, message } = JSON.parse(json);
			const { EIP712Domain, ...rest } = types;
			return wallet.signTypedData(domain, rest, message);
		},
		eth_sendTransaction: ([tx]) => {
			log.push('transaction');
			return hashOf(sent.push(tx) - 1);
		},
		eth_getTransactionByHash: ([hash]) => {
			const tx = sent[Number(hash) - 1];
			return {
				...block,
				hash,
				from: tx.from,
				to: tx.to,
				input: tx.data,
				type: '0x0',
				nonce: '0x0',
				gas: '0x5208',
				gasPrice: '0x1',
				value: '0x0',
				chainId: quantity(chainId),
				r: hashOf(0),
				s: hashOf(0),
				v: '0x1b',
			};
		},
		eth_getTransactionReceipt: ([hash]) => {
			const tx = sent[Number(hash) - 1];
			return {
				...block,
				transactionHash: hash,
				from: tx.from,
				to: tx.to,
				contractAddress: null,
				gasUsed: '0x5208',
				cumulativeGasUsed: '0x5208',
				effectiveGasPrice: '0x1',
				logsBloom: `0x${'0'.repeat(512)}`,
				status: '0x1',
				type: '0x0',
				logs: logsFor(tx).map((entry, i) => ({
					...block,
					address: tx.to,
					transactionHash: hash,
					logIndex: quantity(i),
					removed: false,
					...entry,
				})),
			};
		},
	};

	const ethereum = {
		async request({ method, params = [] }) {
			if (!methods[method]) throw new Error(`fake wallet: unexpected ${method}`);
			return methods[method](params);
		},
	};
	return {
		ethereum,
		address: wallet.address,
		sent,
		getSigner: () => new BrowserProvider(ethereum).getSigner(),
	};
}
