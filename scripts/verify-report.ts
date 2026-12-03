#!/usr/bin/env node
// Verify a signed audit receipt offline.
//
//   npx tsx scripts/verify-report.ts report.json [--mirror]
//
// Checks, in order:
//   1. Merkle root rebuilt from the epoch leaves == report.epoch.root == report.anchor.root
//   2. inclusion proof for the record inside that tree
//   3. the anchor signature (EIP-191, made by the agent key when the root was published to HCS)
//   4. (--mirror) the same root, read directly from the Hedera mirror node
import { readFileSync } from "node:fs";
import { verifyMessage } from "viem";
import { merkleProof, merkleRoot, verifyProof } from "../src/merkle.js";
import { anchorPayload, type SignedReport } from "../src/report-payload.js";

const file = process.argv[2];
if (!file) {
  console.error("usage: tsx scripts/verify-report.ts <report.json> [--mirror]");
  process.exit(2);
}
const rep = JSON.parse(readFileSync(file, "utf8")) as SignedReport;
const useMirror = process.argv.includes("--mirror");

let ok = true;
const line = (label: string, pass: boolean, extra = "") => {
  ok = ok && pass;
  console.log(`  ${pass ? "✅" : "❌"} ${label}${extra ? "  " + extra : ""}`);
};

console.log(`report: seq ${rep.record.seq}  agent ${rep.agent.name}  epoch ${rep.epoch.index}`);

// 1) tree
const root = merkleRoot(rep.epoch.leaves);
line("rebuilt root == epoch root", root === rep.epoch.root.toLowerCase(), root.slice(0, 16) + "…");
line("rebuilt root == anchor root", root === rep.anchor.root.toLowerCase());

// 2) inclusion
const proofOk = verifyProof(rep.record.hash, merkleProof(rep.epoch.leaves, rep.epoch.leafIndex), root);
line("record is included in the rooted epoch", proofOk, `leaf ${String(rep.epoch.leafIndex)}/${rep.epoch.leaves.length}`);
line("receipt proof matches the epoch", JSON.stringify(rep.epoch.proof) === JSON.stringify(merkleProof(rep.epoch.leaves, rep.epoch.leafIndex)));

// 3) anchor signature — produced at anchoring time, not when this file was downloaded
if (rep.anchor.signature) {
  const sigOk = await verifyMessage({
    address: rep.anchor.signature.signer,
    message: anchorPayload({
      epoch: rep.epoch.index,
      count: rep.anchor.count,
      firstSeq: rep.epoch.firstSeq,
      lastSeq: rep.epoch.lastSeq,
      root: rep.anchor.root,
      topicId: rep.anchor.topicId,
      seq: rep.anchor.sequenceNumber,
      consensusTs: rep.anchor.consensusTs,
    }),
    signature: rep.anchor.signature.value,
  });
  line("anchor signature valid for signer", sigOk, rep.anchor.signature.signer);
} else {
  console.log("  ⚠️  anchor carries no signature (anchored before signing was enabled)");
}

// 4) mirror node
if (useMirror) {
  if (!rep.anchor.sequenceNumber) {
    line("Hedera mirror node", false, "no sequence number in receipt");
  } else {
    const url = `https://testnet.mirrornode.hedera.com/api/v1/topics/${rep.anchor.topicId}/messages/${rep.anchor.sequenceNumber}`;
    try {
      const m = await fetch(url).then((r) => r.json());
      const payload = JSON.parse(Buffer.from(m.message, "base64").toString("utf8"));
      line("Hedera mirror node root == rebuilt root", String(payload.root).toLowerCase() === root, `consensus ${m.consensus_timestamp}`);
    } catch (e) {
      line("Hedera mirror node reachable", false, String((e as Error).message).slice(0, 80));
    }
  }
}

console.log(ok ? "\nVERIFIED" : "\nNOT VERIFIED");
process.exit(ok ? 0 : 1);
