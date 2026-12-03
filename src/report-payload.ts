// report-payload.ts — the canonical bytes and shape of a signed audit receipt.
// Kept free of filesystem imports so an offline verifier can use it without our data directory.

import { canonicalJson } from "./merkle.js";

export interface AnchorSignature {
  scheme: "eip191";
  signer: `0x${string}`;
  value: `0x${string}`;
}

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
  anchor: {
    count: number;
    topicId: string;
    sequenceNumber?: number;
    consensusTs?: string;
    status: string;
    root: string;
    /** Signature produced when the root was published to HCS (not at download time). */
    signature?: AnchorSignature;
  };
}

/**
 * Canonical anchor payload — the exact bytes the agent key signed at anchor time.
 * A receipt carries the original signature; the record is bound to it by the Merkle proof.
 */
export function anchorPayload(a: {
  epoch: number;
  count: number;
  firstSeq: number;
  lastSeq: number;
  root: string;
  topicId: string;
  seq?: number;
  consensusTs?: string;
}): string {
  return canonicalJson({
    epoch: a.epoch,
    count: a.count,
    firstSeq: a.firstSeq,
    lastSeq: a.lastSeq,
    root: a.root,
    topicId: a.topicId,
    hcsSeq: a.seq ?? null,
    hcsConsensusTs: a.consensusTs ?? null,
  });
}
