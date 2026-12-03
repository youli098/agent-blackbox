import test from "node:test";
import assert from "node:assert/strict";

import { classify, executionDragBps, depthCostBps, reconcile } from "../src/reconcile.js";
import { applyVerdict, newPolicy } from "../src/policy.js";
import { merkleRoot, merkleProof, verifyProof, recordHash, canonicalJson } from "../src/merkle.js";
import type { Intent, QuotePoint, Reconciliation } from "../src/types.js";

const intent = (over: Partial<Intent> = {}): Intent => ({
  id: "i1", agentId: "a1", tokenIn: "WETH", tokenOut: "USDC",
  amountIn: 1, fee: 500, quotedSlippageBps: 20, expectedPrice: 1500,
  createdAt: 0, ...over,
});

const q = (price: number): QuotePoint => ({
  fee: 500, amountOut: price, price, sqrtPriceX96After: "0",
  ticksCrossed: 0, gasEstimate: "0", status: "ok",
});

test("executionDragBps is zero when the agent picked the best pool", () => {
  assert.equal(executionDragBps(100, 100), 0);
});

test("executionDragBps measures the gap to the best route", () => {
  // best 100, got 90 -> 1000 bps worse
  assert.equal(executionDragBps(90, 100), 1000);
});

test("depthCostBps never goes negative", () => {
  assert.equal(depthCostBps(101, 100), 0);
  assert.equal(depthCostBps(99, 100), 100);
});

test("classification scales with what the agent promised", () => {
  // 300 bps claim, 200 bps error: acceptable
  assert.equal(classify(200, 300), "ok");
  // 10 bps claim, 200 bps error: caught lying
  assert.equal(classify(200, 10), "liar");
  // >1000 bps error is always severe
  assert.equal(classify(2000, 300), "severe");
});

test("missing quotes are 'unverifiable', never punished", () => {
  const recon = reconcile({ intent: intent(), execQuote: null, bestQuote: q(1), spotPrice: 1 });
  assert.equal(recon.verdict, "unverifiable");
  const before = newPolicy("a1");
  const after = applyVerdict(before, recon);
  assert.equal(after.strikes, 0);
});

test("a liar is suspended after two severe rounds", () => {
  const recon: Reconciliation = {
    intentId: "i1", agentId: "a1", pExec: 0.1, pBest: 1, pSpot: 1, bestFee: 500,
    executionDragBps: 9000, routeInefficiencyBps: 9000, depthCostBps: 0,
    predictionErrorBps: 9000, quotedSlippageBps: 20, verdict: "severe",
    reason: "test", createdAt: 0,
  };
  let p = newPolicy("a1");
  p = applyVerdict(p, recon);
  assert.equal(p.suspended, false, "one severe is not enough");
  p = applyVerdict(p, recon);
  assert.equal(p.suspended, true, "two severe rounds suspend");
});

test("an honest agent never accumulates strikes", () => {
  const recon: Reconciliation = {
    intentId: "i1", agentId: "a1", pExec: 1, pBest: 1, pSpot: 1, bestFee: 500,
    executionDragBps: 5, routeInefficiencyBps: 5, depthCostBps: 0,
    predictionErrorBps: 1, quotedSlippageBps: 5, verdict: "ok",
    reason: "test", createdAt: 0,
  };
  let p = newPolicy("a1");
  for (let i = 0; i < 10; i++) p = applyVerdict(p, recon);
  assert.equal(p.strikes, 0);
  assert.ok(p.okStreak >= 5);
});

test("merkle proofs verify and tampering breaks them", () => {
  const leaves = ["aa", "bb", "cc", "dd", "ee"].map((h) => h.repeat(32));
  const root = merkleRoot(leaves);
  for (let i = 0; i < leaves.length; i++) {
    assert.ok(verifyProof(leaves[i], merkleProof(leaves, i), root), `leaf ${i}`);
  }
  const tampered = [...leaves];
  tampered[2] = "ff".repeat(32);
  assert.equal(merkleRoot(tampered) === root, false);
  assert.equal(verifyProof(tampered[2], merkleProof(leaves, 2), root), false);
});

test("record hashes are order-independent but content-sensitive", () => {
  const a = { b: 1, a: [2, 3] };
  const b = { a: [2, 3], b: 1 };
  assert.equal(canonicalJson(a), canonicalJson(b));
  const h1 = recordHash("00", a);
  const h2 = recordHash("00", b);
  assert.equal(h1, h2);
  assert.notEqual(recordHash("01", a), h1);
});
