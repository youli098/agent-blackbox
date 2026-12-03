// report-payload.ts — the canonical bytes and shape of a signed audit receipt.
// Kept free of filesystem imports so an offline verifier can use it without our data directory.

import { canonicalJson } from "./merkle.js";

export interface SignedReport {
  version: 1;
  generatedAt: string;
  agent: { name: string };
  record: {
    seq: number;
    hash: string;
    createdAt: number;
    verdict: string;
    reconciliation: unknown;
    policyBefore: unknown;
    policyAfter: unknown;
  };
  epoch: { index: number; firstSeq: number; lastSeq: number; leaves: string[]; leafIndex: number; proof: string[]; root: string };
  anchor: { topicId: string; sequenceNumber?: number; consensusTs?: string; status: string; root: string };
  signature: { scheme: "eip191"; signer: `0x${string}`; value: `0x${string}` };
}

export type UnsignedReport = Omit<SignedReport, "signature">;

/** The exact string a verifier must re-create to check the signature. */
export function signingPayload(r: UnsignedReport): string {
  return canonicalJson({
    version: r.version,
    agent: r.agent.name,
    seq: r.record.seq,
    hash: r.record.hash,
    epoch: r.epoch.index,
    epochRoot: r.epoch.root,
    leaves: r.epoch.leaves,
    proof: r.epoch.proof,
    leafIndex: r.epoch.leafIndex,
    topicId: r.anchor.topicId,
    hcsSeq: r.anchor.sequenceNumber ?? null,
    hcsConsensusTs: r.anchor.consensusTs ?? null,
  });
}
