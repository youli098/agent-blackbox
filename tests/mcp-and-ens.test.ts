// Unit tests for the two published surfaces: the MCP tools and the ENS publisher.
// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";

import { qualityOf, proofOf, type AgentSnapshot } from "../src/mcp.js";
import { summariseWith } from "../src/ens-publish.js";
import { paths } from "../src/audit.js";
import { newPolicy } from "../src/policy.js";

function agent(over: Partial<AgentSnapshot> & { agentId: string }): AgentSnapshot {
  return {
    agentId: over.agentId,
    ensName: over.ensName ?? `${over.agentId}.blackboxagent.eth`,
    mode: over.mode ?? "honest",
    token: over.token ?? "WETH",
    policy: over.policy ?? newPolicy(over.agentId),
    verdicts: over.verdicts ?? {},
    intents: over.intents ?? 0,
    lastDragBps: over.lastDragBps ?? 0,
  };
}

test("quality: honest agent scores 1, liar scores 0", () => {
  const ok = qualityOf(agent({ agentId: "agent-01", verdicts: { ok: 4 } }));
  const liar = qualityOf(agent({ agentId: "agent-02", mode: "liar", verdicts: { severe: 2 } }));
  assert.equal(ok.qualityScore, 1);
  assert.equal(ok.state, "active");
  assert.equal(liar.qualityScore, 0);
});

test("quality: retired beats suspended in state naming", () => {
  const p = { ...newPolicy("agent-09"), suspended: true, retired: true };
  assert.equal(qualityOf(agent({ agentId: "agent-09", policy: p })).state, "retired");
});

test("quality: unknown verdict keys do not crash the score", () => {
  const q = qualityOf(agent({ agentId: "agent-03", verdicts: { ok: 1, unverifiable: 3 } }));
  assert.equal(q.qualityScore, 1); // unverifiable is neither ok nor severe
  assert.equal(q.reconciliations, 1);
});

test("fleet summary: score is ok/(ok+bad) and status counts states", () => {
  const suspended = { ...newPolicy("agent-02"), suspended: true };
  const s = summariseWith([
    agent({ agentId: "agent-01", verdicts: { ok: 3 } }),
    agent({ agentId: "agent-02", policy: suspended, verdicts: { severe: 1 } }),
    agent({ agentId: "agent-03", verdicts: { ok: 1 } }),
  ], new Map());
  assert.equal(s.score, (4 / 5).toFixed(4));
  assert.equal(s.status, "active:2 suspended:1 retired:0");
});

test("audit proof: real record verifies against its anchored root", { skip: !existsSync(paths.LOG_PATH) }, () => {
  const out = proofOf(1);
  assert.equal(out.chainIntact, true);
  assert.equal(typeof out.leaf, "string");
  if ("anchored" in out && out.anchored) {
    assert.equal(out.rootMatches, true);
    assert.equal(out.proofValid, true);
  }
});