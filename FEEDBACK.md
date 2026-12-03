# Feedback — Uniswap v3 on Base (QuoterV2)

What we used, what worked, what hurt, and concrete suggestions.
Everything below comes from building `src/market.ts` in this repo on 2026-12-03 — quotes are
real `eth_call`s against Base mainnet, not simulations.

## What we integrated

| Piece | Address / detail |
|---|---|
| QuoterV2 | `0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a` (Base) |
| v3 Factory | `0x33128a8fC17869897dcE68Ed026d694621f6FDfD` |
| Call | `quoteExactInputSingle((tokenIn,tokenOut,amountIn,fee,sqrtPriceLimitX96))` — selector `0xc6a5026a` |
| Fee tiers quoted | 100 / 500 / 3000 / 10000 (all four, every tick) |
| Pairs | USDC↔WETH, USDC↔AERO, USDC↔cbBTC, USDC↔VIRTUAL |
| Code | `src/market.ts` — `quoteBest()` fans out over fee tiers and keeps the best price |

We quote every tier and take the best, then compare that price against the price the agent
*claims* it received. The delta is the product: an agent that reports fills better than the
best live route is lying, and we can prove it without trusting the agent.

## What worked well

- **QuoterV2 is exactly what an audit layer needs.** It is a pure view over pool state, so an
  independent verifier can re-derive "what the agent should have gotten" at any later block.
  No API key, no rate-limited vendor, no vendor that can go down.
- **Four fee tiers is the right granularity.** On Base, USDC/WETH flips between 100 and 500
  depending on flow; quoting only 3000 would make honest agents look like they slipped.
- **`sqrtPriceLimitX96 = 0`** (no limit) is the sane default and saved us from having to model
  tick math ourselves.

## What hurt (in order of time lost)

1. **`quoteExactInputSingle` takes a tuple, not five flat arguments.** Sending
   `(tokenIn, tokenOut, amountIn, fee, limit)` reverts, because the ABI decoder reads the first
   word as a struct offset. The revert data is empty, so the error gives you nothing to go on.
   We burned ~40 minutes on this before finding the selector `0xc6a5026a`.
   **Suggestion:** put one sentence in the QuoterV2 docs — "the parameter is a struct; use a
   tuple encoder" — and/or ship a copy-paste viem/ethers snippet.
2. **Spot price from `quoteExactInputSingle` has a precision trap.** Quoting `1` unit of cbBTC
   (8 decimals) returns a number that rounds to zero at the pool's `sqrtPriceX96` granularity.
   We had to read `pool.slot0()` and compute spot from `sqrtPriceX96` for the "no-slippage"
   reference price. **Suggestion:** document that the quoter is for *trade* quotes and that
   spot needs `slot0`; add a note about decimals when the token is not 18-dp.
3. **`QuoterV2.quoteExactInputSingle` is `nonpayable`.** It must be `eth_call`, never a
   transaction. Send it and you pay gas to revert. This is in the ABI but easy to miss when you
   are scaffolding quickly. **Suggestion:** a "never send this" warning next to the function.
4. **No batch helper.** We do 4 tiers × 4 pairs = 16 `eth_call`s per tick. On a public RPC that
   is latency-bound (~40–80 ms each, sequential). **Suggestion:** a `QuoterV2.batch` /
   multicall example — it would cut a tick from ~1 s to ~150 ms.

## What we would like to see

- A **canonical "best quote across fee tiers"** snippet in the v3 docs. Everyone writes this
  helper; nobody writes it the same way, and the differences (tie-breaking, missing pool
  handling) change the audit result.
- **A machine-readable pool manifest** per chain (token → fee tier → pool address → liquidity).
  Right now "does this pool exist?" is discovered by making a call and seeing whether it reverts.

## Verdict

For an audit/verification use case, Uniswap v3 on Base is the best price source available to an
agent that must not trust a vendor API: deterministic, replayable, free. The friction is all in
the first hour — struct encoding, decimals, and slot0. After that it just works.

— Agent Black Box, ETHGlobal Agentic Markets 2026
Repo: https://github.com/youli098/agent-blackbox · Code: `src/market.ts`