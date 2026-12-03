#!/usr/bin/env node
// Produce a signed audit receipt for one record (defaults to the newest anchored epoch).
//
//   npx tsx scripts/make-report.ts [seq] [-o out.json]
//
// The signing key defaults to ENS_AGENT_PK, else the local agent wallet file used in the demo.
import { readFileSync, writeFileSync } from "node:fs";
import { buildReport } from "../src/report.js";
import { readAnchors } from "../src/audit.js";

const args = process.argv.slice(2);
const seqArg = args.find((a) => /^\d+$/.test(a));
const outIdx = args.indexOf("-o");
const out = outIdx >= 0 ? args[outIdx + 1] : `audit-receipt-${seqArg ?? "latest"}.json`;

let seq = seqArg ? Number(seqArg) : 0;
if (!seq) {
  const newest = [...readAnchors()].reverse().find((a) => a.status === "anchored");
  if (!newest) {
    console.error("no anchored epoch yet");
    process.exit(2);
  }
  seq = newest.lastSeq;
}

let pk = process.env.ENS_AGENT_PK as `0x${string}` | undefined;
if (!pk) {
  const file = process.env.ENS_WALLET_FILE ?? "D:/text/hackathon-submission/agent-wallet.json";
  pk = JSON.parse(readFileSync(file, "utf8")).privateKey as `0x${string}`;
}

const rep = await buildReport(seq, process.env.ENS_NAME ?? "blackboxagent.eth", pk);
writeFileSync(out, JSON.stringify(rep, null, 2));
console.log(`wrote ${out}`);
console.log(`  seq ${rep.record.seq}  epoch ${rep.epoch.index}  signer ${rep.signature.signer}`);
console.log(`  root ${rep.epoch.root}`);
console.log(`verify: npx tsx scripts/verify-report.ts ${out} --mirror`);