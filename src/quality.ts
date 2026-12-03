// quality.ts — derive fleet quality from the audit log instead of in-memory counters.
//
// Why: a score that resets on restart is not evidence. Every verdict and every policy
// transition is already an immutable record; the current state of the fleet is just the last
// record per agent plus the verdict tallies. Computing it from the log means a restart (or a
// different process) cannot inflate anyone's numbers.

import { readAllLines } from "./audit.js";
import type { AgentPolicy, Reconciliation } from "./types.js";

export interface AgentLogState {
  agentId: string;
  ok: number;
  severe: number;
  warn: number;
  total: number;
  /** Latest policy state recorded for this agent (from policyAfter of its last record). */
  policy?: AgentPolicy;
  lastSeq: number;
}

type Verdict = Reconciliation["verdict"];

/** Tallies verdicts and the latest policy per agent, straight from the append-only log. */
export function fleetFromLog(): Map<string, AgentLogState> {
  const out = new Map<string, AgentLogState>();
  for (const line of readAllLines()) {
    const recon = line.record.recon as Reconciliation | undefined;
    const agentId = recon?.agentId;
    if (!agentId) continue;
    let st = out.get(agentId);
    if (!st) {
      st = { agentId, ok: 0, severe: 0, warn: 0, total: 0, lastSeq: 0 };
      out.set(agentId, st);
    }
    const v = recon?.verdict as Verdict | undefined;
    if (v === "ok") st.ok += 1;
    else if (v === "severe") st.severe += 1;
    else st.warn += 1; // minor / unverifiable / anything else
    st.total += 1;
    if (line.record.seq > st.lastSeq) {
      st.lastSeq = line.record.seq;
      st.policy = line.record.policyAfter as AgentPolicy | undefined;
    }
  }
  return out;
}

export function scoreOf(st: AgentLogState | undefined): number {
  if (!st || st.total === 0) return 1;
  return st.ok / st.total;
}

export function stateOf(st: AgentLogState | undefined, fallback?: AgentPolicy): "active" | "suspended" | "retired" {
  const p = st?.policy ?? fallback;
  if (p?.retired) return "retired";
  if (p?.suspended) return "suspended";
  return "active";
}