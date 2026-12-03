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

const MIN_INTERVAL_MS = Number(process.env.ENS_PUBLISH_MS ?? 90_000);

let lastPublishAt = 0;
let lastScore = "";
let lastStatus = "";
let inFlight = false;
const queue: Array<() => Promise<void>> = [];

export function summarise(agents: AgentSnapshot[]): { score: string; status: string } {
  let ok = 0, bad = 0;
  let active = 0, suspended = 0, retired = 0;
  for (const a of agents) {
    const o = a.verdicts["ok"] ?? 0;
    const s = a.verdicts["severe"] ?? 0;
    const w = a.verdicts["minor"] ?? a.verdicts["warn"] ?? 0;
    ok += o; bad += s + w;
    if (a.policy.retired) retired++;
    else if (a.policy.suspended) suspended++;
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