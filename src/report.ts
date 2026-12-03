// report.ts — signed audit receipts.
//
// A counterparty (allocator, exchange, regulator) should not have to trust our dashboard, or even
// our API: they get one JSON file that carries
//   1. the record itself (claim, real fill, verdict, policy before/after),
//   2. the Merkle inclusion path inside its epoch,
//   3. the Hedera HCS coordinates of the epoch root,
//   4. the EIP-191 signature the agent key produced *when the root was anchored*.
//
// The signature is not minted at download time: it is the one written into anchors.jsonl when the
// root went to consensus, so a later compromise of this server cannot produce a new one.

import { merkleProof, merkleRoot } from "./merkle.js";
import { readAllLines, readAnchors } from "./audit.js";
import type { SignedReport } from "./report-payload.js";

export async function buildReport(seq: number, agentName: string): Promise<SignedReport> {
  const lines = readAllLines();
  const anchors = readAnchors();
  const idx = lines.findIndex((l) => l.record.seq === seq);
  if (idx < 0) throw new Error(`record seq ${seq} not found`);
  const line = lines[idx];
  const anchor = anchors.find((a) => seq >= a.firstSeq && seq <= a.lastSeq);
  if (!anchor) throw new Error(`seq ${seq} is not inside an anchored epoch`);

  const epochLines = lines.filter((l) => l.record.seq >= anchor.firstSeq && l.record.seq <= anchor.lastSeq);
  const leaves = epochLines.map((l) => l.hash);
  const leafIndex = epochLines.findIndex((l) => l.record.seq === seq);

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    agent: { name: agentName },
    record: {
      seq: line.record.seq,
      hash: line.hash,
      createdAt: line.record.createdAt,
      verdict: line.record.recon?.verdict ?? "unknown",
      reconciliation: line.record.recon ?? null,
      policyBefore: line.record.policyBefore ?? null,
      policyAfter: line.record.policyAfter ?? null,
    },
    epoch: {
      index: anchor.epoch,
      firstSeq: anchor.firstSeq,
      lastSeq: anchor.lastSeq,
      leaves,
      leafIndex,
      proof: merkleProof(leaves, leafIndex),
      root: merkleRoot(leaves),
    },
    anchor: {
      count: anchor.count,
      topicId: anchor.topicId,
      sequenceNumber: anchor.seq,
      consensusTs: anchor.consensusTs,
      status: anchor.status,
      root: anchor.root,
      signature: anchor.signature as SignedReport["anchor"]["signature"],
    },
  };
}
