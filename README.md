# Agent Black Box

**An execution audit layer for autonomous trading agents — the flight recorder your agent can't lie to.**

Built for [ETHGlobal Agentic Markets](https://ethglobal.com/events/agenticmarkets) (Dec 3–6, 2026).

---

## The problem

Autonomous trading agents are increasingly trusted with real capital, yet there is no neutral record of **what they intended** versus **what actually happened**. An agent (or the operator behind it) can:

- report P&L that never touched the chain,
- hide slipped fills and rejected orders,
- rewrite its own logs after the fact.

Counterparties, allocators and regulators have nothing to audit against.

## What this is

A thin, append-only audit plane that sits beside any trading agent:

1. **Intent capture** — every order intent is signed and hashed *before* execution submission.
2. **Fill reconciliation** — actual exchange fills are matched to intents; deviations (slippage, partials, rejects, missing legs) are computed and recorded.
3. **Tamper-evident anchoring** — per-epoch Merkle roots of the audit log are written to **Hedera Consensus Service**, giving a public, ordered, timestamped proof without putting trade data on-chain.
4. **Agent identity** — the agent's auditing key is published under an **ENS** name (ENSv2 on Sepolia), so a verifier can resolve *which* agent produced a given log.

The audit record is the product. The agent's own dashboard is not evidence; the anchored log is.

## Status

Work in progress, built live during the hackathon.

| Piece | State |
|---|---|
| Intent / fill data model | ✅ designed (`src/types.ts`) |
| Hedera HCS anchoring (testnet) | ✅ end-to-end verified (`topic 0.0.11702951`) |
| ENS identity + records (Sepolia ENSv2) | ✅ registered, resolver round-trip verified |
| Reconciler (intent ↔ fill) | 🚧 in progress |
| Verifier CLI (replay + Merkle proof) | 🚧 in progress |
| Demo agent + adversarial scenario | 🚧 in progress |

## Design

See [`DESIGN.md`](./DESIGN.md) — full architecture, threat model, contract addresses, and the pitfalls found while wiring Hedera + ENSv2 (which are documented so the next person doesn't lose two days to them).

## Stack

TypeScript · Node.js · Hedera Consensus Service (HCS) · ENSv2 (Sepolia) · Merkle proofs

## Licence

MIT (to be added at submission).