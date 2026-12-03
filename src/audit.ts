// Append-only audit log with a hash chain, plus optional Hedera anchoring.
//
// Local JSONL is written first and always. HCS is best-effort: if it fails the
// record is still complete and the anchor is marked pending — the dashboard
// says so honestly instead of pretending.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { merkleRoot, recordHash, canonicalJson } from "./merkle.js";
import { anchorPayload } from "./report-payload.js";
import type { AuditLine, AuditRecord, HcsAnchor } from "./types.js";

const DATA_DIR = process.env.BLACKBOX_DATA_DIR ?? join(process.cwd(), "data");
const LOG_PATH = join(DATA_DIR, "audit.jsonl");
const ANCHOR_PATH = join(DATA_DIR, "anchors.jsonl");
const EPOCH_SIZE = Number(process.env.BLACKBOX_EPOCH_SIZE ?? 10);

export interface ChainState {
  seq: number;
  lastHash: string;
  epoch: string[];
  epochIndex: number;
}

export function loadChainState(): ChainState {
  if (!existsSync(LOG_PATH)) return { seq: 0, lastHash: "0".repeat(64), epoch: [], epochIndex: 0 };
  const lines = readFileSync(LOG_PATH, "utf8").split("\n").filter(Boolean);
  let seq = 0;
  let lastHash = "0".repeat(64);
  let epochIndex = 0;
  const epoch: string[] = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as AuditLine;
      seq = parsed.record.seq;
      lastHash = parsed.hash;
      if (parsed.record.seq % EPOCH_SIZE === 0) {
        epochIndex = parsed.record.seq / EPOCH_SIZE;
        epoch.length = 0;
      } else {
        epoch.push(parsed.hash);
      }
    } catch {
      // skip torn line
    }
  }
  return { seq, lastHash, epoch, epochIndex };
}

export function appendRecord(state: ChainState, record: Omit<AuditRecord, "seq">): { line: AuditLine; state: ChainState } {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  const seq = state.seq + 1;
  const full: AuditRecord = { ...record, seq };
  const hash = recordHash(state.lastHash, full);
  const line: AuditLine = { record: full, prevHash: state.lastHash, hash };
  appendFileSync(LOG_PATH, JSON.stringify(line) + "\n", "utf8");

  const epoch = [...state.epoch, hash];
  const nextState: ChainState = { seq, lastHash: hash, epoch, epochIndex: state.epochIndex };
  return { line, state: nextState };
}

export function readAllLines(): AuditLine[] {
  if (!existsSync(LOG_PATH)) return [];
  return readFileSync(LOG_PATH, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      try { return JSON.parse(l) as AuditLine; } catch { return null; }
    })
    .filter((x): x is AuditLine => x !== null);
}

/** Recompute the whole chain. Tampering with any line breaks every hash after it. */
export function verifyChain(): { ok: boolean; brokenAt?: number; count: number; root: string } {
  const lines = readAllLines();
  let prev = "0".repeat(64);
  for (const line of lines) {
    const expect = recordHash(prev, line.record);
    if (expect !== line.hash || line.prevHash !== prev) {
      return { ok: false, brokenAt: line.record.seq, count: lines.length, root: merkleRoot(lines.map((l) => l.hash)) };
    }
    prev = line.hash;
  }
  return { ok: true, count: lines.length, root: merkleRoot(lines.map((l) => l.hash)) };
}

export function epochRoot(hashes: string[]): string {
  return merkleRoot(hashes);
}

export function writeAnchors(anchors: HcsAnchor[]): void {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  const body = anchors.map((a) => JSON.stringify(a)).join("\n");
  writeFileSync(ANCHOR_PATH, body ? body + "\n" : "", "utf8");
}

/** Upsert by epoch: a retried anchor replaces the pending one instead of
 *  leaving two contradictory rows in the log. */
export function appendAnchor(anchor: HcsAnchor): void {
  const all = readAnchors().filter((a) => a.epoch !== anchor.epoch);
  all.push(anchor);
  all.sort((a, b) => a.epoch - b.epoch);
  writeAnchors(all);
}

export function readAnchors(): HcsAnchor[] {
  if (!existsSync(ANCHOR_PATH)) return [];
  return readFileSync(ANCHOR_PATH, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => { try { return JSON.parse(l) as HcsAnchor; } catch { return null; } })
    .filter((x): x is HcsAnchor => x !== null);
}

/**
 * Best-effort HCS anchor. Text is capped at 1024 bytes by the network, so we
 * anchor the Merkle root + range, never the trades themselves.
 */
export async function anchorEpoch(
  epochIndex: number,
  hashes: string[],
  firstSeq: number,
  lastSeq: number,
): Promise<HcsAnchor> {
  const root = merkleRoot(hashes);
  const anchor: HcsAnchor = {
    epoch: epochIndex,
    count: hashes.length,
    firstSeq,
    lastSeq,
    root,
    topicId: process.env.HEDERA_TOPIC_ID ?? "",
    status: "pending",
  };

  if (!process.env.HEDERA_TOPIC_ID || !process.env.HEDERA_ACCOUNT_ID || !process.env.HEDERA_PRIVATE_KEY) {
    anchor.error = "HCS not configured (set HEDERA_ACCOUNT_ID / HEDERA_PRIVATE_KEY / HEDERA_TOPIC_ID)";
    appendAnchor(anchor);
    return anchor;
  }

  try {
    const { Client, TopicMessageSubmitTransaction, PrivateKey } = await import("@hashgraph/sdk");
    const client = Client.forTestnet();
    client.setOperator(
      process.env.HEDERA_ACCOUNT_ID,
      PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY),
    );
    const payload = canonicalJson({ epoch: epochIndex, count: hashes.length, firstSeq, lastSeq, root });
    const tx = await new TopicMessageSubmitTransaction({
      topicId: process.env.HEDERA_TOPIC_ID,
      message: payload,
    }).execute(client);
    const receipt = await tx.getReceipt(client);
    anchor.seq = receipt.topicSequenceNumber ? Number(receipt.topicSequenceNumber) : undefined;
    anchor.consensusTs = new Date().toISOString();
    anchor.status = "anchored";
    client.close();
    // [2026-12-04] Sign the anchor *now*, not when someone downloads a receipt. The signature
    // attests "this root was published to HCS at this sequence number" and cannot be minted later.
    anchor.signature = await signAnchor(anchor);
  } catch (err) {
    anchor.status = "failed";
    anchor.error = err instanceof Error ? err.message.slice(0, 200) : String(err);
  }

  appendAnchor(anchor);
  return anchor;
}

/** EIP-191 signature over the anchor payload, by the agent key (ENS_AGENT_PK). */
async function signAnchor(a: HcsAnchor): Promise<HcsAnchor["signature"] | undefined> {
  const pk = process.env.ENS_AGENT_PK as `0x${string}` | undefined;
  if (!pk) return undefined;
  try {
    const { privateKeyToAccount } = await import("viem/accounts");
    const account = privateKeyToAccount(pk);
    const value = await account.signMessage({ message: anchorPayload(a) });
    return { scheme: "eip191", signer: account.address, value };
  } catch (err) {
    console.error("[anchor] sign failed:", err instanceof Error ? err.message.slice(0, 120) : err);
    return undefined;
  }
}

export const paths = { LOG_PATH, ANCHOR_PATH, DATA_DIR };

/**
 * Retry anchors that were written before HCS credentials existed.
 * Without this, a demo that starts without keys keeps a "pending" scar in the
 * audit trail forever, which looks like a bug to anyone clicking Verify.
 */
export async function retryPendingAnchors(epochSize: number): Promise<HcsAnchor[]> {
  const anchors = readAnchors();
  const retried: HcsAnchor[] = [];
  if (!process.env.HEDERA_TOPIC_ID) return retried;

  const lines = readAllLines();
  for (const a of anchors) {
    if (a.status === "anchored") continue;
    const epochLines = lines.filter((l) => l.record.seq >= a.firstSeq && l.record.seq <= a.lastSeq);
    if (epochLines.length === 0) continue;
    const fresh = await anchorEpoch(a.epoch, epochLines.map((l) => l.hash), a.firstSeq, a.lastSeq);
    retried.push(fresh);
  }
  return retried;
}
