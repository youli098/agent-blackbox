#!/usr/bin/env node
// Inspect EAC roles held by our owner on the blackboxagent.eth subregistry,
// and try to grant ourselves ROLE_REGISTRAR if we hold its admin bit.
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const REGISTRY = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4" as const;

const ownerFile = process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json";
const account = privateKeyToAccount(JSON.parse(readFileSync(ownerFile, "utf8")).privateKey);

const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });

const registryAbi = [
  { name: "getSubregistry", type: "function", stateMutability: "view", inputs: [{ name: "label", type: "string" }], outputs: [{ name: "", type: "address" }] },
] as const;

const eacAbi = [
  { name: "hasRoles", type: "function", stateMutability: "view",
    inputs: [{ name: "resource", type: "uint256" }, { name: "roleBitmap", type: "uint256" }, { name: "account", type: "address" }],
    outputs: [{ name: "", type: "bool" }] },
  { name: "grantRoles", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "resource", type: "uint256" }, { name: "roleBitmap", type: "uint256" }, { name: "account", type: "address" }],
    outputs: [{ name: "", type: "bool" }] },
] as const;

const sub = (await publicClient.readContract({ address: REGISTRY, abi: registryAbi, functionName: "getSubregistry", args: ["blackboxagent"] })) as `0x${string}`;
console.log("subregistry =", sub, "owner =", account.address, "\n");

const ROOT = 0n;
const names = ["REGISTRAR", "REGISTER_RESERVED", "SET_PARENT", "UNREGISTER", "RENEW", "SET_SUBREGISTRY", "SET_RESOLVER", "TRANSFER_ADMIN", "WAS_RESERVED", "SET_URI", "CAN_NAME", "UPGRADE"];
for (let i = 0; i < 32; i++) {
  const bit = 1n << BigInt(i * 4);
  try {
    const ok = await publicClient.readContract({ address: sub, abi: eacAbi, functionName: "hasRoles", args: [ROOT, bit, account.address] });
    if (ok) console.log(`  ROOT has ${names[i] ?? `bit${i}`} (1<<${i * 4})`);
    const okAdmin = await publicClient.readContract({ address: sub, abi: eacAbi, functionName: "hasRoles", args: [ROOT, bit << 128n, account.address] });
    if (okAdmin) console.log(`  ROOT has ${names[i] ?? `bit${i}`}_ADMIN (1<<${i * 4 + 128})`);
  } catch {
    // out-of-range nybble: ignore
  }
}

console.log("\ntrying grantRoles(ROOT, ROLE_REGISTRAR, self) …");
try {
  const { request } = await publicClient.simulateContract({
    address: sub, abi: eacAbi, functionName: "grantRoles", account,
    args: [ROOT, 1n << 0n, account.address],
  });
  const hash = await wallet.writeContract(request);
  const rc = await publicClient.waitForTransactionReceipt({ hash });
  console.log("grant tx", hash, "status", rc.status);
} catch (e) {
  console.log("grant failed:", e instanceof Error ? e.message.slice(0, 200) : e);
}