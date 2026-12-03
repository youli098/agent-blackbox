// ENS as the public identity layer.
//
// Read path goes through the Universal Resolver so any third party can verify
// a score without trusting our database. Write path needs the ENSv2
// PermissionedResolver flow (DESIGN.md 4.2) and is wired during the hackathon.

import { createPublicClient, http, keccak256, toHex } from "viem";
import { sepolia } from "viem/chains";

const UNIVERSAL_RESOLVER = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe" as const;
// rpc.sepolia.org answers 404 to eth_call; publicnode is the reliable default.
const SEPOLIA_RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";

export const ensClient = createPublicClient({ chain: sepolia, transport: http(SEPOLIA_RPC) });

const RESOLVE_ABI = [
  {
    name: "resolve",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "name", type: "bytes" },
      { name: "data", type: "bytes" },
    ],
    outputs: [
      { name: "result", type: "bytes" },
      { name: "resolver", type: "address" },
    ],
  },
] as const;

/** ENS namehash (EIP-137) using keccak-256, as the spec requires. */
export function namehash(name: string): `0x${string}` {
  let node = ("0x" + "00".repeat(32)) as `0x${string}`;
  if (!name) return node;
  const labels = name.replace(/\.$/, "").split(".").reverse();
  for (const label of labels) {
    const labelHash = keccak256(toHex(label));
    node = keccak256(("0x" + node.slice(2) + labelHash.slice(2)) as `0x${string}`);
  }
  return node;
}

/** DNS wire format for an ENS name. */
export function dnsEncode(name: string): `0x${string}` {
  const labels = name.replace(/\.$/, "").split(".");
  let out = "0x";
  for (const label of labels) {
    const bytes = Buffer.from(label, "utf8");
    out += bytes.length.toString(16).padStart(2, "0") + bytes.toString("hex");
  }
  return (out + "00") as `0x${string}`;
}

/** abi.encodeWithSignature("text(bytes32,string)", node, key) */
export function textCallData(node: `0x${string}`, key: string): `0x${string}` {
  const selector = "59d1d43c";
  const keyBytes = Buffer.from(key, "utf8");
  const offset = (64).toString(16).padStart(64, "0");
  const len = keyBytes.length.toString(16).padStart(64, "0");
  const padded = keyBytes.toString("hex").padEnd(Math.ceil(keyBytes.length / 32) * 64, "0");
  return ("0x" + selector + node.slice(2) + offset + len + padded) as `0x${string}`;
}

export async function getRecord(name: string, key: string): Promise<string> {
  const [data] = (await ensClient.readContract({
    address: UNIVERSAL_RESOLVER,
    abi: RESOLVE_ABI,
    functionName: "resolve",
    args: [dnsEncode(name), textCallData(namehash(name), key)],
  })) as readonly [`0x${string}`, `0x${string}`];

  if (!data || data === "0x") return "";
  const hex = data.slice(2);
  const len = parseInt(hex.slice(64, 128), 16);
  if (!Number.isFinite(len) || len === 0) return "";
  return Buffer.from(hex.slice(128, 128 + len * 2), "hex").toString("utf8");
}

// ── write path ────────────────────────────────────────────────────────────────
// ENSv2 puts records behind a PermissionedResolver proxy. Three details cost us
// a full day and are not in any doc we could find:
//   1. setText's first argument is the DNS-encoded NAME BYTES, not the namehash.
//   2. The proxy has no public `resolver(node)` — you keep the proxy address.
//   3. Reading must go through the Universal Resolver; a direct proxy read
//      returns an empty string even when the record is set.
export const RESOLVER_PROXY = "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8" as const;

const SET_TEXT_ABI = [
  {
    name: "setText",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "name", type: "bytes" },
      { name: "key", type: "string" },
      { name: "value", type: "string" },
    ],
    outputs: [],
  },
] as const;

export interface SetRecordOptions {
  name?: string;         // default blackboxagent.eth
  key: string;
  value: string;
  privateKey: `0x${string}`;
  rpcUrl?: string;
  proxy?: `0x${string}`;
}

/** Publish one text record. Returns the tx hash; throws on revert. */
export async function setRecord(opts: SetRecordOptions): Promise<{ txHash: `0x${string}`; resolver: `0x${string}` }> {
  const { privateKeyToAccount } = await import("viem/accounts");
  const { createWalletClient } = await import("viem");

  const rpc = opts.rpcUrl ?? SEPOLIA_RPC;
  const name = opts.name ?? "blackboxagent.eth";
  const proxy = (opts.proxy ?? (process.env.ENS_RESOLVER_PROXY as `0x${string}` | undefined) ?? RESOLVER_PROXY) as `0x${string}`;

  const account = privateKeyToAccount(opts.privateKey);
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(rpc) });

  // Simulate first: a revert here is free, a revert after broadcast costs gas.
  const { request } = await ensClient.simulateContract({
    address: proxy,
    abi: SET_TEXT_ABI,
    functionName: "setText",
    args: [dnsEncode(name), opts.key, opts.value],
    account,
  });
  const txHash = await wallet.writeContract(request);
  return { txHash, resolver: proxy };
}
