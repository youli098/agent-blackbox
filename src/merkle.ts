// Minimal Merkle tree over audit record hashes.
//
// Why: HCS cost is per message. We anchor one root per epoch instead of one
// message per trade, and any individual record can still be proven against it.

import { createHash } from "node:crypto";

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Commutative pair hash: proof verification must not depend on which side a
 *  node happened to sit at, otherwise the tree and the verifier disagree. */
function hashPair(a: string, b: string): string {
  const [x, y] = a <= b ? [a, b] : [b, a];
  return sha256Hex(Buffer.concat([Buffer.from(x, "hex"), Buffer.from(y, "hex")]));
}

export function merkleRoot(leaves: string[]): string {
  if (leaves.length === 0) return sha256Hex("");
  let level = leaves.map((l) => l.toLowerCase());
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : left; // duplicate odd tail
      next.push(hashPair(left, right));
    }
    level = next;
  }
  return level[0];
}

/** Inclusion proof for leaf at `index` (hex sibling hashes, bottom-up). */
export function merkleProof(leaves: string[], index: number): string[] {
  if (index < 0 || index >= leaves.length) throw new Error("index out of range");
  let level = leaves.map((l) => l.toLowerCase());
  let idx = index;
  const proof: string[] = [];

  while (level.length > 1) {
    const siblingIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
    // Odd tail duplicates itself, so its sibling is its own hash.
    proof.push(siblingIdx < level.length ? level[siblingIdx] : level[idx]);

    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : left;
      next.push(hashPair(left, right));
    }
    level = next;
    idx = Math.floor(idx / 2);
  }
  return proof;
}

export function verifyProof(leaf: string, proof: string[], root: string): boolean {
  let cur = leaf.toLowerCase();
  for (const sibling of proof) cur = hashPair(cur, sibling);
  return cur === root.toLowerCase();
}

/** Canonical JSON: stable key order, so hashes are reproducible across machines. */
export function canonicalJson(value: unknown): string {
  const seen = new WeakSet<object>();
  const walk = (v: unknown): unknown => {
    if (v === null || typeof v !== "object") return v;
    if (seen.has(v as object)) throw new Error("circular structure");
    seen.add(v as object);
    if (Array.isArray(v)) return v.map(walk);
    const obj = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) out[key] = walk(obj[key]);
    return out;
  };
  return JSON.stringify(walk(value));
}

export function recordHash(prevHash: string, record: unknown): string {
  return sha256Hex(prevHash + canonicalJson(record));
}
