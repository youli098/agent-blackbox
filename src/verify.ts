#!/usr/bin/env node
// Independent verifier: recompute the hash chain from the JSONL log and check
// every anchored Merkle root. This is the file a judge should run.

import { readAllLines, readAnchors, verifyChain, epochRoot, paths } from "./audit.js";
import { merkleProof, verifyProof } from "./merkle.js";

const args = process.argv.slice(2);
const intentArg = args.find((a) => a.startsWith("--seq="));

const lines = readAllLines();
const anchors = readAnchors();
const chain = verifyChain();

console.log("Agent Black Box — independent verification");
console.log("─────────────────────────────────────────");
console.log(`log file        : ${paths.LOG_PATH}`);
console.log(`records         : ${chain.count}`);
console.log(`chain intact    : ${chain.ok ? "YES" : `NO (broken at seq ${chain.brokenAt})`}`);
console.log(`overall root    : ${chain.root}`);

if (anchors.length) {
  console.log("");
  console.log("anchored epochs:");
  let allMatch = true;
  for (const a of anchors) {
    const epochLines = lines.filter((l) => l.record.seq > a.firstSeq - 1 && l.record.seq <= a.lastSeq);
    const recomputed = epochRoot(epochLines.map((l) => l.hash));
    const match = recomputed === a.root;
    allMatch = allMatch && match;
    console.log(
      `  #${String(a.epoch).padEnd(3)} seq ${a.firstSeq}-${a.lastSeq}  ${a.status.padEnd(9)} ` +
      `root ${a.root.slice(0, 16)}…  recomputed ${match ? "MATCH" : "MISMATCH"}` +
      (a.error ? `  (${a.error})` : ""),
    );
  }
  console.log(`all anchors match: ${allMatch ? "YES" : "NO"}`);
}

if (intentArg) {
  const seq = Number(intentArg.split("=")[1]);
  const idx = lines.findIndex((l) => l.record.seq === seq);
  if (idx < 0) {
    console.error(`seq ${seq} not found`);
    process.exit(2);
  }
  const anchor = anchors.find((a) => seq >= a.firstSeq && seq <= a.lastSeq);
  if (!anchor) {
    console.log(`\nseq ${seq}: no epoch anchor covers this record`);
  } else {
    const epochLines = lines.filter((l) => l.record.seq >= anchor.firstSeq && l.record.seq <= anchor.lastSeq);
    const leafIdx = epochLines.findIndex((l) => l.record.seq === seq);
    const proof = merkleProof(epochLines.map((l) => l.hash), leafIdx);
    const ok = verifyProof(lines[idx].hash, proof, anchor.root);
    console.log(`\nseq ${seq} inclusion proof: ${ok ? "VALID" : "INVALID"} (${proof.length} levels)`);
    console.log(`  leaf ${lines[idx].hash}`);
    console.log(`  root ${anchor.root}`);
  }
}

process.exit(chain.ok ? 0 : 1);
