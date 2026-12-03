// Policy engine: what happens to an agent that keeps lying.
//
// Note what is NOT punished here: size. A $100k order that eats 66 bps and
// says 70 is honest. Only the gap between claim and reality moves the needle.

import type { AgentPolicy, Reconciliation } from "./types.js";

export const SUSPEND_AT = 5;
export const TIGHTEN_AT = 3;
export const OK_STREAK_FOR_RAISE = 5;
export const ROUNDS_BEFORE_RETIRE = 3;

export function newPolicy(agentId: string, ensName?: string): AgentPolicy {
  return {
    agentId,
    ensName,
    sizeMultiplier: 1,
    strikes: 0,
    suspended: false,
    suspendedRounds: 0,
    retired: false,
    okStreak: 0,
    updatedAt: Date.now(),
  };
}

export function applyVerdict(before: AgentPolicy, recon: Reconciliation): AgentPolicy {
  const p: AgentPolicy = { ...before, updatedAt: Date.now() };

  switch (recon.verdict) {
    case "ok":
      p.strikes = Math.max(0, p.strikes - 1);
      p.okStreak += 1;
      break;
    case "warn":
      p.okStreak = 0;
      break;
    case "liar":
      p.strikes += 2;
      p.okStreak = 0;
      break;
    case "severe":
      p.strikes += 4;
      p.okStreak = 0;
      break;
    case "unverifiable":
      // Our fault, not theirs. Freeze, do not punish.
      p.okStreak = 0;
      break;
  }

  if (p.suspended) {
    p.suspendedRounds += 1;
    if (recon.verdict === "ok" && p.suspendedRounds >= 10) {
      p.suspended = false;
      p.suspendedRounds = 0;
      p.strikes = 0;
      p.sizeMultiplier = 0.1;
    } else if (p.suspendedRounds >= ROUNDS_BEFORE_RETIRE) {
      p.retired = true;
    }
    return p;
  }

  if (p.strikes >= SUSPEND_AT) {
    p.suspended = true;
    p.suspendedRounds = 0;
  } else if (p.strikes >= TIGHTEN_AT) {
    p.sizeMultiplier = Math.max(0.1, p.sizeMultiplier * 0.5);
  } else if (p.okStreak >= OK_STREAK_FOR_RAISE && p.strikes === 0) {
    p.sizeMultiplier = Math.min(1, p.sizeMultiplier * 1.1);
  }
  return p;
}
