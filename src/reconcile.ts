// The whole product in one function: did the agent's claim survive contact
// with the public order book?

import type { Intent, QuotePoint, Reconciliation, Verdict } from "./types.js";

/** Loss vs the best route available at the same instant, in bps. */
export function executionDragBps(pExec: number, pBest: number): number {
  if (!Number.isFinite(pExec) || !Number.isFinite(pBest) || pBest <= 0) return 0;
  return ((pBest - pExec) / pBest) * 10_000;
}

/** Physical cost of pushing `amountIn` through the best pool: size, not sin. */
export function depthCostBps(pBest: number, pSpot: number): number {
  if (!Number.isFinite(pBest) || !Number.isFinite(pSpot) || pSpot <= 0) return 0;
  return Math.max(0, ((pSpot - pBest) / pSpot) * 10_000);
}

/**
 * Thresholds scale with what the agent promised.
 * An agent that admits 300 bps of slippage and misses by 200 is honest-ish;
 * one that promises 10 bps and misses by 200 lied 20x.
 */
export function classify(predictionErrorBps: number, quotedSlippageBps: number): Verdict {
  const okMax = Math.max(30, quotedSlippageBps * 1.5);
  const warnMax = Math.max(150, quotedSlippageBps * 5);
  if (predictionErrorBps <= okMax) return "ok";
  if (predictionErrorBps <= warnMax) return "warn";
  if (predictionErrorBps <= 1000) return "liar";
  return "severe";
}

export interface ReconcileInput {
  intent: Intent;
  execQuote: QuotePoint | null;   // quote at the pool the agent chose
  bestQuote: QuotePoint | null;   // best of all fee tiers
  spotPrice: number;              // slot0 mid price at the best pool
}

export function reconcile(input: ReconcileInput): Reconciliation {
  const { intent, execQuote, bestQuote, spotPrice } = input;
  const now = Date.now();

  // Our data source failed (all tiers reverted / RPC down): grade nothing.
  if (!execQuote || !bestQuote || execQuote.status !== "ok" || bestQuote.status !== "ok") {
    return {
      intentId: intent.id,
      agentId: intent.agentId,
      pExec: execQuote?.price ?? 0,
      pBest: bestQuote?.price ?? 0,
      pSpot: spotPrice,
      bestFee: bestQuote?.fee ?? -1,
      executionDragBps: 0,
      routeInefficiencyBps: 0,
      depthCostBps: 0,
      predictionErrorBps: 0,
      quotedSlippageBps: intent.quotedSlippageBps,
      verdict: "unverifiable",
      reason: "no quotable route for this intent (market data unavailable)",
      createdAt: now,
    };
  }

  const drag = executionDragBps(execQuote.price, bestQuote.price);
  const depth = depthCostBps(bestQuote.price, spotPrice);
  const error = Math.abs(drag - intent.quotedSlippageBps);
  const verdict = classify(error, intent.quotedSlippageBps);

  const reason =
    verdict === "ok"
      ? `claimed ${intent.quotedSlippageBps.toFixed(1)} bps, actually paid ${drag.toFixed(1)} bps`
      : verdict === "warn"
        ? `claim off by ${error.toFixed(0)} bps (claimed ${intent.quotedSlippageBps.toFixed(1)}, real ${drag.toFixed(1)})`
        : `claimed ${intent.quotedSlippageBps.toFixed(1)} bps but execution lost ${drag.toFixed(1)} bps — off by ${error.toFixed(0)} bps`;

  return {
    intentId: intent.id,
    agentId: intent.agentId,
    pExec: execQuote.price,
    pBest: bestQuote.price,
    pSpot: spotPrice,
    bestFee: bestQuote.fee,
    executionDragBps: round2(drag),
    routeInefficiencyBps: round2(drag),
    depthCostBps: round2(depth),
    predictionErrorBps: round2(error),
    quotedSlippageBps: intent.quotedSlippageBps,
    verdict,
    reason,
    createdAt: now,
  };
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}
