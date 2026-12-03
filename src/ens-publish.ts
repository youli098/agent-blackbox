// ens-publish.ts — keep the ENS records on blackboxagent.eth in sync with the live fleet.
//
// The agent key (not the owner key) writes these: the owner granted it per-record write
// rights through ENSv2 EAC (see scripts/ens-grant.ts and scripts/ens-negative.ts, which
// proves a stranger's write reverts). The server therefore never holds the owner key.
//
// Records published:
//   blackbox:score   fleet quality = mean over agents of ok/(ok+severe+warn)
//   blackbox:status  "active:2 suspended:1 retired:0"
//   blackbox:updated ISO timestamp of the write

import { setRecord } from "./identity.js";
import type { AgentSnapshot } from "./mcp.js";
import { fleetFromLog, scoreOf, stateOf, type AgentLogState } from "./quality.js";

const MIN_INTERVAL_MS = Number(process.env.ENS_PUBLISH_MS ?? 90_000);

let lastPublishAt = 0;
let lastScore = "";
let lastStatus = "";
const lastAgent = new Map<string, string>(); // name -> "score|status"
let inFlight = false;
const queue: Array<() => Promise<void>> = [];

function perAgent(a: AgentSnapshot, st?: AgentLogState): { score: string; status: string } {
  return {
    score: (st ? scoreOf(st) : 1).toFixed(4),
    status: stateOf(st, a.policy),
  };
}

export function summarise(agents: AgentSnapshot[]): { score: string; status: string } {
  return summariseWith(agents, fleetFromLog());
}

/** Pure variant for tests / callers that already hold the log state. */
export function summariseWith(agents: AgentSnapshot[], fleet: Map<string, AgentLogState>): { score: string; status: string } {
  let ok = 0, bad = 0;
  let active = 0, suspended = 0, retired = 0;
  for (const a of agents) {
    const st = fleet.get(a.agentId);
    const o = st ? st.ok : a.verdicts["ok"] ?? 0;
    const s = st ? st.severe : a.verdicts["severe"] ?? 0;
    const w = st ? st.warn : a.verdicts["minor"] ?? a.verdicts["warn"] ?? 0;
    ok += o; bad += s + w;
    const state = stateOf(st, a.policy);
    if (state === "retired") retired++;
    else if (state === "suspended") suspended++;
    else active++;
  }
  const total = ok + bad;
  const score = total > 0 ? ok / total : 1;
  return {
    score: score.toFixed(4),
    status: `active:${active} suspended:${suspended} retired:${retired}`,
  };
}

async function writeRecords(agents: AgentSnapshot[]): Promise<void> {
  const pk = process.env.ENS_AGENT_PK as `0x${string}` | undefined;
  if (!pk) return; // not configured: stay silent (records keep their last value)
  const name = process.env.ENS_NAME ?? "blackboxagent.eth";
  const { score, status } = summarise(agents);

  if (score !== lastScore) {
    const { txHash } = await setRecord({ name, key: "blackbox:score", value: score, privateKey: pk });
    lastScore = score;
    console.log(`[ens] score=${score} tx=${txHash}`);
  }
  if (status !== lastStatus) {
    const { txHash } = await setRecord({ name, key: "blackbox:status", value: status, privateKey: pk });
    lastStatus = status;
    console.log(`[ens] status=${status} tx=${txHash}`);
  }

  // Per-agent subnames: agent-0N.blackboxagent.eth resolves through the parent's resolver.
  // The owner granted the agent key these exact (name,key) pairs via EAC, so the same key
  // that signs nothing else can publish its own score.
  const fleet = fleetFromLog();
  for (const a of agents) {
    const per = perAgent(a, fleet.get(a.agentId));
    const want = `${per.score}|${per.status}`;
    if (lastAgent.get(a.ensName) === want) continue;
    try {
      const { txHash } = await setRecord({ name: a.ensName, key: "blackbox:score", value: per.score, privateKey: pk });
      await setRecord({ name: a.ensName, key: "blackbox:status", value: per.status, privateKey: pk });
      lastAgent.set(a.ensName, want);
      console.log(`[ens] ${a.ensName} score=${per.score} status=${per.status} tx=${txHash.slice(0, 12)}…`);
    } catch (err) {
      console.error(`[ens] ${a.ensName} publish failed:`, err instanceof Error ? err.message.slice(0, 120) : err);
    }
  }
}

/** Queue an ENS publish. Coalesces bursts; never blocks the trading loop. */
export function publishEns(agents: AgentSnapshot[], reason: string): void {
  if (!process.env.ENS_AGENT_PK) return;
  if (Date.now() - lastPublishAt < MIN_INTERVAL_MS) return;
  if (inFlight) return;
  inFlight = true;
  lastPublishAt = Date.now();
  queue.push(async () => {
    try {
      await writeRecords(agents);
    } catch (err) {
      console.error(`[ens] publish failed (${reason}):`, err instanceof Error ? err.message.slice(0, 160) : err);
    }
  });
  void drain();
}

async function drain(): Promise<void> {
  const job = queue.shift();
  if (!job) { inFlight = false; return; }
  await job();
  if (queue.length) void drain();
  else inFlight = false;
}