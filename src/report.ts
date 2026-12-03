// report.ts — signed audit receipts.
//
// A counterparty (allocator, exchange, regulator) should not have to trust our dashboard, or even
// our API: they get one JSON file that carries
//   1. the record itself (intent, claim, real fill, verdict, policy before/after),
//   2. the Merkle inclusion path inside its epoch,
//   3. the Hedera HCS coordinates of the epoch root,
//   4. an EIP-191 signature by the agent key over the canonical payload.
//
// `scripts/verify-report.ts` checks all four offline (signature + tree + optional mirror-node root).

import { privateKeyToAccount } from "viem/accounts";
import { merkleProof, merkleRoot } from "./merkle.js";
import { readAllLines, readAnchors } from "./audit.js";
import { signingPayload, type SignedReport, type UnsignedReport } from "./report-payload.js";

export async function buildReport(seq: number, agentName: string, privateKey?: `0x${string}`): Promise<SignedReport> {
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
  const root = merkleRoot(leaves);

  const base: UnsignedReport = {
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
    epoch: { index: anchor.epoch, firstSeq: anchor.firstSeq, lastSeq: anchor.lastSeq, leaves, leafIndex, proof: merkleProof(leaves, leafIndex), root },
    anchor: {
      topicId: anchor.topicId,
      sequenceNumber: anchor.seq,
      consensusTs: anchor.consensusTs,
      status: anchor.status,
      root: anchor.root,
    },
  };

  if (!privateKey) throw new Error("no signing key configured (ENS_AGENT_PK)");
  const account = privateKeyToAccount(privateKey);
  const value = await account.signMessage({ message: signingPayload(base) });
  return { ...base, signature: { scheme: "eip191", signer: account.address, value } };
}