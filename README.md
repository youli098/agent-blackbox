# Agent Black Box

**An execution audit layer for autonomous trading agents — the flight recorder your agent can't lie to.**

Built for [ETHGlobal Agentic Markets](https://ethglobal.com/events/agenticmarkets) (Dec 3–6, 2026).

![Agent Black Box architecture](assets/architecture.svg)

**Check it instead of trusting it:**
[verify a record in your browser](https://blackbox.45-76-111-191.sslip.io/verify) ·
[print a signed receipt](https://blackbox.45-76-111-191.sslip.io/receipt) ·
[call the MCP endpoint](https://blackbox.45-76-111-191.sslip.io/mcp) ·
`npm run verify` · `AuditRegistry.verifyInclusion()`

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
| **ENSv2 subnames** — `agent-0N.blackboxagent.eth` resolve via the parent resolver, records written by the agent key through EAC | ✅ resolving (name tokens not minted — see "Subnames" below) |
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
npm run ci             # typecheck + 14 tests (what CI would run)
npx tsx scripts/probe.ts   # prove the prices are live Base mainnet quotes
```

Behind a proxy: prefix commands with `NODE_USE_ENV_PROXY=1`.

## Subnames — what works, what does not

The fleet is a real subtree of the namespace at the **resolution** layer:

```
agent-01.blackboxagent.eth   blackbox:score   => 1.0000
agent-01.blackboxagent.eth   blackbox:status  => active
agent-02.blackboxagent.eth   blackbox:score   => 1.0000
```

Those answers come from the **Universal Resolver**, not from our API. The records are written by
the **agent key**: the owner granted it exactly those `(name, key)` pairs through ENSv2 EAC
(`scripts/ens-grant-subnames.ts`, 10 grants), and nothing else. Reproduce with
`npx tsx scripts/check-subnames.ts`.

What is **not** done, and why: the subnames are not minted as separate name tokens in the registry.
ENSv2 requires `ROLE_REGISTRAR` on the parent's subregistry root. Measured on Sepolia:

- the subregistry the registry reports for `blackboxagent` is the shared `0x9BD8…`, where our
  owner holds **no roles** (`EACUnauthorizedAccountRoles` `0x4b27a133` when calling `register`);
  self-granting reverts (`EACCannotGrantRoles` `0xd1a3b355`);
- we do hold `SET_SUBREGISTRY` / `SET_RESOLVER` on the name token, but `0x9BD8…` exposes no
  `initialize(address,uint256)`, so it cannot be used as an implementation to deploy our own
  registry, and the VerifiableFactory reverts on any non-empty init data (bisected — empty data
  deploys, anything else reverts, including in a real transaction).

Repro: `scripts/ens-fleet-setup2.ts`, `scripts/probe-impl-init.ts`, `scripts/probe-factory-empty.ts`.

## On-chain verifier (Solidity)

`contracts/AuditRegistry.sol` — deployed on Sepolia at **`0xdba25ec34a4cef57bf2f7e42bf35b71426086113`**.

Hedera HCS gives an ordered, immutable log; this contract makes the same epoch roots callable from
inside EVM code, so a contract (or another agent) can check inclusion without our API or a JSONL
file. The Merkle construction is identical to `src/merkle.ts`: sha256 leaves, pairs concatenated in
sorted order.

| what | value |
|---|---|
| `anchor(epoch, root, firstSeq, lastSeq, signature)` | mirrors one epoch; the publishing signer is recorded |
| `verifyInclusion(epoch, leaf, proof)` | one `eth_call`, returns bool |
| mirrored | epoch **259** (tx `0x0637…`), epoch **260** (tx `0xd582…`), both by the agent key |
| live check | record **seq 2600** → `verifyInclusion = true` (local tree matches = true) |

Reproduce: `npx tsx scripts/onchain-audit.ts` (compiles with solc, deploys if needed, mirrors the
latest signed epochs, verifies one record on-chain).

## Signed receipts## Signed receipts

A counterparty gets one JSON file instead of an account statement:

```bash
curl -sO https://blackbox.45-76-111-191.sslip.io/api/report?download=1     # newest anchored epoch
npx tsx scripts/verify-report.ts audit-receipt-<seq>.json --mirror
```

It carries the record (claim vs real fill, verdict, policy before/after), the Merkle inclusion path,
the Hedera HCS coordinates, and the **EIP-191 signature the agent key produced when that root was
anchored** — not one minted at download time, so a later server compromise cannot fabricate a
receipt. The verifier checks the tree, the inclusion path, that signature, and — with `--mirror` —
compares the root with the message published to HCS.

## Live execution — one real swap, not a simulation

`POST /api/live-trade` (token-protected) sends a **real** Uniswap v3 swap on Sepolia through
SwapRouter02, reads what actually arrived, and records it like any other reconciliation. The trader
is the **agent key**, never the owner key: the same least-privilege identity that may write its own
ENS score is the one that trades.

| what | value |
|---|---|
| tx | [`0xe73a9e…`](https://sepolia.etherscan.io/tx/0xe73a9ebf8afaa91fd49a5a72226fe42543f173bc3ff120403f073587d776e610) — 0.001 WETH → 10.469021 USDC, fee tier 10000 |
| audit record | seq 2538, verdict `ok`, drag 0 bps, depth cost recorded separately |
| receipt | [`/receipt?seq=2538`](https://blackbox.45-76-111-191.sslip.io/receipt?seq=2538) — shows the on-chain fill link and the QR back to the verifier |

Testnet only, 0.001 WETH per trade. The point is not the position; it is that `pExec` in the
reconciliation came from a receipt balance delta on chain rather than from a number the agent wrote.

## Least-privilege agent identity

The agent does **not** hold the owner key. The owner granted it exactly ten `(name, key)` pairs
through ENSv2's Enhanced Access Control — `agent-01…05` × `blackbox:score` / `blackbox:status`
(`scripts/ens-grant-subnames.ts`). With that key the agent can publish its own score and nothing
else: `scripts/ens-negative.ts` shows a stranger's `setText` reverting, and the same key is what the
live trader uses on Sepolia.

## Invariants (things the code refuses to do)

- **The audit log is append-only.** `POST /api/reset` returns **410** — resetting the chain while
  the JSONL still holds records would restart `seq` at 1 and corrupt every later verification.
  Demo state has its own endpoint: `POST /api/demo/reset-policies` re-issues agent limits and
  never touches the log.
- **One source of truth for a track record.** Verdict counts and policy state are derived from the
  log (`src/quality.ts`, cached by size+mtime), not from process memory — `/api/agents`, the MCP
  tool and the ENS publisher all read the same numbers, and a restart cannot reset them.
- **`unverifiable` is neutral.** The score is `ok / (ok + severe)`; records whose claim could not be
  checked (missing quote, RPC failure) count as neither evidence for nor against an agent — the same
  stance the policy engine takes when it refuses to punish a missing quote.
- **No resurrection.** A retired agent is replaced by a new one (spawn-on-retire), so live state is
  monotonic. There is no timer that silently un-retires someone behind the judges' backs.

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