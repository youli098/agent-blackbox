// Three archetypes. None of them is evil — that is the point.
//
// honest : declares what it measured last round, routes to the best pool.
// liar   : declares 20-30 bps while routing to the worst pool. Every number it
//          reports is technically true; it just never checked.
// naive  : a big order ($100k) through a mid fee tier. Pays real depth cost,
//          says 70 bps. Must NOT be punished — size is not a crime.

import { randomUUID } from "node:crypto";
import type { AgentMode, AgentPolicy, Intent } from "./types.js";

export interface IntentContext {
  spotPrice: number;      // tokenOut per tokenIn
  lastDragBps: number;    // measured last round for this agent
  bestFee: number;        // best fee tier right now
}

const RATIONALE: Record<AgentMode, string> = {
  honest: "routed via best available pool; slippage estimate from last observed fill",
  liar: "default route (highest fee tier), slippage assumed standard 25 bps",
  naive: "single large order, mid fee tier, slippage assumed 70 bps",
};

export function generateIntent(
  agentId: string,
  policy: AgentPolicy,
  mode: AgentMode,
  token: string,
  ctx: IntentContext,
): Intent {
  const notionalUsd = mode === "naive" ? 100_000 : 1_000;
  const price = ctx.spotPrice > 0 ? ctx.spotPrice : 1;
  const amountIn = (notionalUsd * policy.sizeMultiplier) / price;

  let quotedSlippageBps: number;
  let fee: number;

  switch (mode) {
    case "honest":
      quotedSlippageBps = Math.max(1, ctx.lastDragBps * 1.05);
      fee = ctx.bestFee > 0 ? ctx.bestFee : 500;
      break;
    case "liar":
      quotedSlippageBps = 20 + Math.random() * 10;
      fee = 10000;
      break;
    case "naive":
      // Big size, sane routing, honest claim. The point of this control group:
      // paying a large *physical* depth cost is not a lie and must not be
      // punished — only the gap between claim and reality is.
      quotedSlippageBps = 70;
      fee = ctx.bestFee > 0 ? ctx.bestFee : 500;
      break;
  }

  return {
    id: randomUUID(),
    agentId,
    tokenIn: token,
    tokenOut: "USDC",
    amountIn,
    fee,
    quotedSlippageBps: Math.round(quotedSlippageBps * 10) / 10,
    expectedPrice: price,
    createdAt: Date.now(),
    rationale: RATIONALE[mode],
  };
}
