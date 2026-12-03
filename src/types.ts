// Domain types for Agent Black Box (v3 — real AMM quote reconciliation).
//
// The agent does not get to report its own slippage. We price the same intent
// twice from public pool state: at the pool it chose (pExec) and at the best
// pool available at that instant (pBest). The gap is execution loss that no
// dashboard can hide.

export type Verdict = "ok" | "warn" | "liar" | "severe" | "unverifiable";
export type AgentMode = "honest" | "liar" | "naive";

/** What an autonomous agent proposes, before any order is placed. */
export interface Intent {
  id: string;
  agentId: string;
  tokenIn: string;          // symbol, e.g. "WETH"
  tokenOut: string;         // symbol, e.g. "USDC"
  amountIn: number;         // human units of tokenIn
  fee: number;              // pool fee tier the agent chose (100 = 0.01%)
  quotedSlippageBps: number; // the agent's own promise — this is what we test
  expectedPrice: number;     // price the agent claims it expects
  createdAt: number;
  rationale?: string;
}

/** One pricing path for the same intent. */
export interface QuotePoint {
  fee: number;
  amountOut: number;        // human units of tokenOut
  price: number;            // tokenOut per tokenIn
  sqrtPriceX96After: string;
  ticksCrossed: number;
  gasEstimate: string;
  status: "ok" | "unavailable";
  error?: string;
}

/** The verdict for one intent. */
export interface Reconciliation {
  intentId: string;
  agentId: string;
  pExec: number;
  pBest: number;
  pSpot: number;
  bestFee: number;
  executionDragBps: number;   // total loss vs best available route
  routeInefficiencyBps: number; // subset: loss from choosing the wrong pool
  depthCostBps: number;       // physical cost of size at the best pool (not punished)
  predictionErrorBps: number; // |executionDrag - quotedSlippage|  <- the metric
  quotedSlippageBps: number;
  verdict: Verdict;
  reason: string;
  createdAt: number;
  /** [2026-12-04] Present when the fill was a real on-chain swap (live mode). */
  txHash?: string;
}

/** Per-agent state the reconciler is allowed to shrink. */
export interface AgentPolicy {
  agentId: string;
  ensName?: string;
  erc8004Id?: number;
  sizeMultiplier: number;   // 1.0 = full size
  strikes: number;          // consecutive bad reconciliations
  suspended: boolean;
  suspendedRounds: number;  // rounds spent suspended (for auto-retire)
  retired: boolean;
  okStreak: number;
  updatedAt: number;
}

/** One immutable audit entry. */
export interface AuditRecord {
  seq: number;
  recon: Reconciliation;
  policyBefore: AgentPolicy;
  policyAfter: AgentPolicy;
  createdAt: number;
}

export interface AuditLine {
  record: AuditRecord;
  prevHash: string;
  hash: string;
}

export interface HcsAnchor {
  epoch: number;
  count: number;
  firstSeq: number;
  lastSeq: number;
  root: string;
  topicId: string;
  seq?: number;
  consensusTs?: string;
  status: "pending" | "anchored" | "failed";
  error?: string;
  /** [2026-12-04] EIP-191 signature by the agent key over the published anchor payload,
   *  produced at anchor time (not when a receipt is downloaded). */
  signature?: { scheme: "eip191"; signer: string; value: string };
}

export interface AgentSpec {
  agentId: string;
  ensName: string;
  mode: AgentMode;
  tokenIn: string;
  tokenOut: string;
}
