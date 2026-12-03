# Agent Black Box

**An execution audit layer for autonomous trading agents — the flight recorder your agent can't lie to.**

Built for [ETHGlobal Agentic Markets](https://ethglobal.com/events/agenticmarkets) (Dec 3–6, 2026).

> **Build disclosure.** This project was written on 2026-12-03, starting a few hours before the
> official kickoff (17:00 UTC). The design document, project scaffolding and the first working
> implementation therefore carry commit timestamps slightly earlier than the event start.
> Everything here is original work written for this event — no fork, no third-party project code,
> no pre-existing product. Development continues through the hackathon; the commit log shows what
> landed after kickoff.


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

Built live during the hackathon.

| Piece | State |
|---|---|
| Intent model + three agent archetypes | ✅ `src/agent.ts` |
| Real Uniswap v3 quotes on Base (QuoterV2, `eth_call`) | ✅ `src/market.ts` — live, 4 fee tiers |
| Reconciler (claim vs reality, depth cost separated) | ✅ `src/reconcile.ts` |
| Policy engine (strikes → tighten → suspend → retire) | ✅ `src/policy.ts` |
| Hash-chained audit log + Merkle epochs | ✅ `src/audit.ts`, `src/merkle.ts` |
| Independent verifier CLI | ✅ `npm run verify` |
| Hedera HCS anchoring | ✅ wired (best-effort; runs pending without keys) |
| ENS identity (Universal Resolver read) | ✅ read path · 🚧 write path |
| Live dashboard (SSE) | ✅ `public/index.html` |

## Screenshots

![Agent Black Box dashboard](assets/shot-1-dashboard.png)

The honest agent sits at ~1 bps error. The liar is caught at **8,282 bps** and
suspended on its second severe round. The naive $100k order shows a 39 bps
depth cost and is **not** penalised — that is the difference between paying for
size and lying about it.

![Audit log](assets/shot-2-auditlog.png)
![Verify](assets/shot-3-verify.png)

## Run it

```bash
npm install
npm run dev            # http://localhost:8787
npm run verify         # recompute the hash chain + check Merkle anchors
npx tsx scripts/probe.ts   # prove the prices are live Base mainnet quotes
```

Behind a proxy: prefix commands with `NODE_USE_ENV_PROXY=1`.

## What the demo shows

Three agents trade the same universe against **real pool state**:

| Agent | Claims | Routes to | Expected verdict |
|---|---|---|---|
| `agent-01` honest | last measured drag × 1.05 | best fee tier | `ok` |
| `agent-02` liar | 20–30 bps | worst fee tier (1%) | `severe` ×2 → suspended |
| `agent-03` naive | 70 bps | best tier, **$100k** size | `ok` — size is not a crime |

The naive agent exists to answer the obvious objection. It pays a large
*physical* depth cost, and the system records that cost separately
(`depthCostBps`) without punishing it. Only `predictionErrorBps` — the gap
between what an agent claimed and what it actually paid — moves the policy.

Live example captured while building this (Base mainnet, AERO/USDC, $1,000):

```
pool 0.05%   0.000019        <- the "default" route an agent picks blindly
pool 0.5%    0.352711        <- best available at the same instant
```

An agent that routes to the left pool and reports 25 bps of slippage is not
lying about its arithmetic. It is lying about the world.

## Design

See [`DESIGN.md`](./DESIGN.md) — full architecture, threat model, contract addresses, and the pitfalls found while wiring Hedera + ENSv2 (which are documented so the next person doesn't lose two days to them).

## Stack

TypeScript · Node.js · Hedera Consensus Service (HCS) · ENSv2 (Sepolia) · Merkle proofs

## Licence

MIT (to be added at submission).