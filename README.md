# Agent Black Box

**An execution audit layer for autonomous trading agents — the flight recorder your agent can't lie to.**

Built for [ETHGlobal Agentic Markets](https://ethglobal.com/events/agenticmarkets) (Dec 3–6, 2026).

> **Build timeline — pre-existing vs built during the event.**
> Kickoff was **2026-12-03 17:00 UTC (12-04 01:00 Beijing)**. This repository is submitted under the
> **continuity** option: it documents exactly what existed before the event and what was added
> during it. The first ten commits (`2449ea2` … `dcea43a`, all 2026-12-03 18:20–20:08 Beijing =
> 10:20–12:08 UTC) are **pre-kickoff**: the design document, the scaffolding, the Uniswap quote
> layer, the audit/policy core and the ENS write path. Everything after kickoff is listed below and
> is distinguishable by commit timestamp; the commit log is the diff between the two.
>
> No fork, no third-party project code, no pre-existing product was carried in. The design,
> the code and the assets are original work written for this submission. AI assistance is
> disclosed in [`AI_USAGE.md`](./AI_USAGE.md) — required reading before judging the code.

### Built during the event (post-kickoff)

Every commit below is inside the hacking window (kickoff 2026-12-03 17:00 UTC). `git log` is the
diff between pre-existing and new; the subjects match the list.

| Date (Beijing) | Commit | What |
|---|---|---|
| 12-04 01:04 | `f33e583` | **MCP endpoint** live at `/mcp` — `blackbox_agent_quality`, `blackbox_audit_proof`, `blackbox_verify_chain` |
| 12-04 01:12 | `21d85dc` | ENS records published: `agent-endpoint[mcp]` → `/mcp`, `url`, `agent-payments` |
| 12-04 01:1x | `df126a2` | **Live ENS score/status** written by the agent key via EAC (`src/ens-publish.ts`) + fleet `spawn`/`prune` endpoints and dashboard buttons |
| 12-04 01:2x | `3cfda95` | **ERC-8004** identity registered (`agentId 11517`, Sepolia), `agent-registry` record, 5 new tests, `docs/DEPLOY.md` |
| 12-04 01:2x | `34e79e9` + `6191e01` | Subname blocker bisected and documented (shared registry exposes no `initialize`) |
| 12-04 01:3x | `6488205` + `a27a137` | `LICENSE` (MIT) + AI-usage corrections |
| 12-04 01:3x | `0dc458a` | **`/verify`** — browser-side Merkle rebuild with Web Crypto, root read from the Hedera mirror node |
| 12-04 01:4x | `2e30162` | **Signed audit receipts** — `GET /api/report` + offline `scripts/verify-report.ts` |

### Partner integrations — exact pointers

| Partner | What we use | Where |
|---|---|---|
| **Uniswap Foundation** | v3 QuoterV2 on Base, all four fee tiers, best-route selection | `src/market.ts` (`QUOTER_V2 = 0x3d4e44…5B76a`, `quoteBest()`); feedback in [`FEEDBACK.md`](./FEEDBACK.md) |
| **ENS** | agent identity: `blackboxagent.eth` on ENSv2 (Sepolia), resolver records read via Universal Resolver | `src/identity.ts`, `scripts/ens-*.ts`, `DESIGN.md §4` |
| **Hedera** | per-epoch Merkle roots to HCS (topic `0.0.11702951` on testnet), best-effort anchoring | `src/audit.ts` (`anchorEpoch`), `DESIGN.md §7` |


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
| ENS identity (Universal Resolver read) | ✅ read path |
| ENS record writing — EAC delegation, agent key writes its own score | ✅ `scripts/ens-set.ts`; `scripts/ens-negative.ts` proves a stranger reverts |
| **MCP endpoint** (streamable HTTP, stateless) | ✅ `src/mcp.ts` mounted at `/mcp` — `blackbox_agent_quality`, `blackbox_audit_proof`, `blackbox_verify_chain` |
| **Live ENS records** — score/status auto-published by the agent key | ✅ `src/ens-publish.ts` (EAC-delegated: the agent key writes, the server never holds the owner key) |
| **Fleet lifecycle** — spawn / prune / auto-regrow | ✅ `POST /api/fleet/spawn`, `POST /api/fleet/prune`, replaced on retire in `src/index.ts`; buttons on the dashboard |
| ENSv2 **subnames** (`agent-0N.blackboxagent.eth` as separate name tokens) | 🚧 attempted, blocked — see "Subnames" below |
| **Browser verification** — `/verify` rebuilds the Merkle root in Web Crypto and compares it with the Hedera mirror node | ✅ tested in a real browser (epoch 211: proof VALID, root MATCH) |
| **Signed audit receipts** — `GET /api/report?seq=N[&download=1]` | ✅ record + Merkle proof + HCS anchor + EIP-191 signature by the agent key; `scripts/verify-report.ts` checks it offline |
| **ERC-8004 registry link** — `agent-registry` → AgentIdentity #11517 (Sepolia) | ✅ registered 2026-12-04, tx `0x9e788b…`; record published and read back |
| Live dashboard (SSE) | ✅ `public/index.html` |

## Screenshots

![Agent Black Box dashboard](assets/shot-1-dashboard.png)

The honest agent sits at ~1 bps error. The liar is caught at **8,282 bps** and
suspended on its second severe round. The naive $100k order shows a 39 bps
depth cost and is **not** penalised — that is the difference between paying for
size and lying about it.

![Audit log](assets/shot-2-auditlog.png)
![Verify](assets/shot-3-verify.png)

## Deploy it

See [`docs/DEPLOY.md`](./docs/DEPLOY.md) — build, env (including the EAC-scoped agent key), deploy, and the three checks that must pass.

## Run it

```bash
npm install
npm run dev            # http://localhost:8787
npm run verify         # recompute the hash chain + check Merkle anchors
npx tsx scripts/probe.ts   # prove the prices are live Base mainnet quotes
```

Behind a proxy: prefix commands with `NODE_USE_ENV_PROXY=1`.

## Subnames — current status (honest note)

ENSv2 subnames need `ROLE_REGISTRAR` on the **root resource of the parent's subregistry**. What we
measured on Sepolia:

- `registry.getSubregistry("blackboxagent")` returns the shared `UserRegistry` implementation
  `0x9BD8…` — our owner address holds **no root roles** on it (`EACUnauthorizedAccountRoles`
  `0x4b27a133` when calling `register`), and we cannot grant ourselves any (`EACCannotGrantRoles`).
- We do hold `SET_SUBREGISTRY` and `SET_RESOLVER` on the **name token**, so pointing children at a
  registry we control is allowed — but deploying that registry through `VerifiableFactory`
  (`deployProxy`, impl `0x9BD8…`) reverts at `create2`/`initialize` with empty data, including in a
  real transaction (52k gas, status reverted). Bisect: the factory deploys a clone fine with
  **empty** init data and reverts with any non-empty data; calling `initialize` on the clone via the
  proxy fallback also reverts. Root cause found: the address the registry reports as the
  subregistry (`0x9BD8…`) answers `getState`/`hasRoles`/`register` but **does not expose
  `initialize(address,uint256)`** — it is a shared registry, not a deployable `UserRegistry`
  implementation, so the "deploy your own subregistry" route has no usable implementation.
  Repro: `scripts/ens-fleet-setup2.ts`, `scripts/probe-impl-init.ts`, `scripts/probe-*`.

So the fleet is currently expressed as **records on the parent name** (`blackbox:score`,
`blackbox:status`, `agent-0N.*` once subnames land), plus real on-chain policy state in the audit
log. We are not claiming subnames work until `resolve("agent-01.blackboxagent.eth")` returns a
record. If the factory call is resolved before submission, this section will say so.

## Signed receipts

A counterparty gets one JSON file instead of an account statement:

```bash
curl -sO https://blackbox.45-76-111-191.sslip.io/api/report?download=1     # newest anchored epoch
npx tsx scripts/verify-report.ts audit-receipt-<seq>.json --mirror
```

It carries the record (claim vs real fill, verdict, policy before/after), the Merkle inclusion path,
the Hedera HCS coordinates, and an EIP-191 signature by the **agent key**. The verifier checks the
signature, rebuilds the tree from the epoch leaves, and — with `--mirror` — compares the root with
the message published to HCS. No trust in our API, and no trust in the agent's own numbers.

## Call it over MCP

The audit layer is also an MCP server (streamable HTTP, stateless). One call, no session:

```bash
curl -s https://blackbox.45-76-111-191.sslip.io/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
        "name":"blackbox_audit_proof","arguments":{"seq":1771}}}'
```

| Tool | Returns |
|---|---|
| `blackbox_agent_quality(agent)` | live state, quality score, verdict counts, current policy limits |
| `blackbox_audit_proof(seq)` | Merkle inclusion proof + Hedera HCS anchor (topic, sequence, consensus ts), verified before returning |
| `blackbox_verify_chain()` | recompute the whole chain, report intact/broken + anchored epoch counts |

The ENS record `agent-endpoint[mcp]` on `blackboxagent.eth` resolves to this endpoint — the name
and the service are the same fact about the agent.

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

MIT — see [`LICENSE`](./LICENSE).