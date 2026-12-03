// Domain types for the agent black-box.
// An "intent" is what the agent wants to do. An "execution" is what actually
// happened, recorded twice: once on the primary path, once on the shadow path.

export type Side = "buy" | "sell";

/** What an autonomous agent proposes, before any order is placed. */
export interface Intent {
  id: string;
  agentId: string;
  symbol: string;          // e.g. "SOL-USDT"
  side: Side;
  notionalUsd: number;     // size in USD
  /** The agent's own expectation, which we will hold it accountable for. */
  expectedPrice: number;   // price the agent believes it will get
  maxSlippageBps: number;  // agent-declared tolerance
  rationale: string;       // free-form, stored for the audit trail
  createdAt: number;       // epoch ms
}

/** One path's outcome. Primary and shadow both produce one of these. */
export interface Execution {
  intentId: string;
  path: "primary" | "shadow";
  filledPrice: number;
  filledQty: number;
  slippageBps: number;     // signed: negative = worse than expected
  latencyMs: number;
  feeUsd: number;
  ok: boolean;
  error?: string;
  executedAt: number;
}

/** The diff between the two paths, and what we decided to do about it. */
export interface Reconciliation {
  intentId: string;
  /** Price gap between primary and shadow, in bps. */
  priceDivergenceBps: number;
  /** How far primary execution missed the agent's own expectation, in bps. */
  expectationMissBps: number;
  /** True if the primary fill was materially worse than the shadow fill. */
  executionDrag: boolean;
  verdict: "ok" | "warn" | "tighten" | "suspend";
  reason: string;
  createdAt: number;
}

/** Per-agent limits that the reconciler is allowed to shrink. */
export interface AgentPolicy {
  agentId: string;
  maxNotionalUsd: number;
  maxSlippageBps: number;
  /** Multiplier applied to maxNotionalUsd; 1.0 = full size. */
  sizeMultiplier: number;
  suspended: boolean;
  strikes: number;         // consecutive bad reconciliations
  updatedAt: number;
}

export interface AuditRecord {
  intent: Intent;
  primary: Execution;
  shadow: Execution;
  reconciliation: Reconciliation;
  policyAfter: AgentPolicy;
  hash?: string;
  txSignature?: string;
}