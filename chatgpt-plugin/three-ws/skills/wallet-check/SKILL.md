---
name: wallet-check
description: Look at a public crypto wallet and explain what it holds in plain words. Use when the user gives a wallet address or a .sol or .eth name and wants to understand it.
---

# Explain a public wallet

1. Call `view_wallet` with the address or name exactly as the user wrote it.
2. The card already lists the holdings. Add only what helps: how much sits in one holding, how much is in stablecoins, and whether balances are delayed.
3. If one Solana token stands out and the user asks about it, call `check_token_safety` with its contract address. Report the failed and unknown checks first. Never call a token safe.
4. If the user asks whether a payment arrived, ask for the transaction signature and call `check_payment`.

Do not guess who owns a wallet, and do not connect a wallet to a person. Do not tell the user to buy, sell or move anything.
