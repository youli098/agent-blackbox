// onchain.ts — mirror epoch roots onto the AuditRegistry contract as they are produced.
//
// Hedera HCS is the ordered log; the contract is the EVM-callable mirror. Anchoring continuously
// (not once during a demo) is the difference between "we deployed a contract" and "the contract
// tracks the agent".

import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import type { HcsAnchor } from "./types.js";

const ABI = [
  {
    name: "anchor", type: "function", stateMutability: "nonpayable",
    inputs: [
      { name: "epoch", type: "uint256" }, { name: "root", type: "bytes32" },
      { name: "firstSeq", type: "uint32" }, { name: "lastSeq", type: "uint32" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  { name: "epochRoot", type: "function", stateMutability: "view", inputs: [{ name: "epoch", type: "uint256" }], outputs: [{ name: "", type: "bytes32" }] },
] as const;

function cfg() {
  const address = process.env.ONCHAIN_AUDIT_ADDRESS as `0x${string}` | undefined;
  const every = Number(process.env.ONCHAIN_ANCHOR_EVERY ?? 0);
  const pk = process.env.ENS_AGENT_PK as `0x${string}` | undefined;
  return { address, every, pk };
}

/** Anchor one epoch on-chain when the mirror is enabled and this epoch is due. Never throws. */
export async function mirrorAnchorOnchain(a: HcsAnchor): Promise<void> {
  const { address, every, pk } = cfg();
  if (!address || !every || !pk || a.status !== "anchored" || !a.signature) return;
  if (a.epoch % every !== 0) return;
  try {
    const account = privateKeyToAccount(pk);
    const rpc = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
    const pub = createPublicClient({ chain: sepolia, transport: http(rpc) });
    const wal = createWalletClient({ account, chain: sepolia, transport: http(rpc) });
    const existing = await pub.readContract({ address, abi: ABI, functionName: "epochRoot", args: [BigInt(a.epoch)] });
    if (existing && existing !== `0x${"00".repeat(32)}`) return; // already mirrored
    const hash = await wal.writeContract({
      address, abi: ABI, functionName: "anchor",
      args: [BigInt(a.epoch), `0x${a.root}` as `0x${string}`, a.firstSeq, a.lastSeq, a.signature.value as `0x${string}`],
    });
    console.log(`[onchain] epoch ${a.epoch} mirrored: ${hash}`);
  } catch (err) {
    console.error("[onchain] mirror failed:", err instanceof Error ? err.message.slice(0, 160) : err);
  }
}
