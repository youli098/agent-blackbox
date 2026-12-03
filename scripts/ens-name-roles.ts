#!/usr/bin/env node
// What do we hold on blackboxagent.eth itself, and can we point its children at a registry we control?
import { createPublicClient, createWalletClient, http, keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const REGISTRY = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4" as const;
const ownerFile = process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json";
const account = privateKeyToAccount(JSON.parse(readFileSync(ownerFile, "utf8")).privateKey);
const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });

const abi = [
  { name: "getState", type: "function", stateMutability: "view", inputs: [{ name: "anyId", type: "uint256" }], outputs: [{ name: "state", type: "tuple", components: [
      { name: "status", type: "uint8" }, { name: "expiry", type: "uint64" }, { name: "latestOwner", type: "address" },
      { name: "tokenId", type: "uint256" }, { name: "resource", type: "uint256" }] }] },
  { name: "hasRoles", type: "function", stateMutability: "view",
    inputs: [{ name: "resource", type: "uint256" }, { name: "roleBitmap", type: "uint256" }, { name: "account", type: "address" }],
    outputs: [{ name: "", type: "bool" }] },
  { name: "setSubregistry", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "anyId", type: "uint256" }, { name: "registry", type: "address" }], outputs: [] },
] as const;

const lh = BigInt(keccak256(toHex("blackboxagent")));
const st = await publicClient.readContract({ address: REGISTRY, abi, functionName: "getState", args: [lh] });
console.log("name state:", { status: st.status, expiry: st.expiry, owner: st.latestOwner, tokenId: st.tokenId, resource: st.resource });

const roles: [string, bigint][] = [
  ["UNREGISTER", 1n << 12n], ["RENEW", 1n << 16n], ["SET_SUBREGISTRY", 1n << 20n],
  ["SET_RESOLVER", 1n << 24n], ["REGISTRAR", 1n << 0n], ["CAN_NAME", 1n << 120n],
];
for (const [name, bit] of roles) {
  for (const [tag, res] of [["token", st.resource], ["root", 0n]] as [string, bigint][]) {
    try {
      const ok = await publicClient.readContract({ address: REGISTRY, abi, functionName: "hasRoles", args: [res, bit, account.address] });
      if (ok) console.log(`  has ${name} on ${tag}`);
    } catch {}
  }
}
console.log("owner =", account.address);