#!/usr/bin/env node
// Probe the ENSv2 subregistry for blackboxagent.eth and the state of proposed subnames.
import { createPublicClient, http, keccak256, toHex } from "viem";
import { sepolia } from "viem/chains";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const REGISTRY = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4" as const;

const registryAbi = [
  { name: "getSubregistry", type: "function", stateMutability: "view", inputs: [{ name: "label", type: "string" }], outputs: [{ name: "", type: "address" }] },
] as const;

const subAbi = [
  { name: "getStatus", type: "function", stateMutability: "view", inputs: [{ name: "anyId", type: "uint256" }], outputs: [{ name: "", type: "uint8" }] },
  { name: "getState", type: "function", stateMutability: "view", inputs: [{ name: "anyId", type: "uint256" }], outputs: [{ name: "state", type: "tuple", components: [
      { name: "status", type: "uint8" }, { name: "expiry", type: "uint64" }, { name: "latestOwner", type: "address" },
      { name: "tokenId", type: "uint256" }, { name: "resource", type: "uint256" }] }] },
  { name: "getExpiry", type: "function", stateMutability: "view", inputs: [{ name: "anyId", type: "uint256" }], outputs: [{ name: "", type: "uint64" }] },
] as const;

const client = createPublicClient({ chain: sepolia, transport: http(RPC) });

const sub = (await client.readContract({ address: REGISTRY, abi: registryAbi, functionName: "getSubregistry", args: ["blackboxagent"] })) as `0x${string}`;
console.log("subregistry(blackboxagent) =", sub);

for (const label of ["agent-01", "agent-02", "agent-03"]) {
  const lh = BigInt(keccak256(toHex(label)));
  try {
    const st = await client.readContract({ address: sub, abi: subAbi, functionName: "getState", args: [lh] });
    console.log(label, "state:", {
      status: ["AVAILABLE", "RESERVED", "REGISTERED"][Number(st.status)] ?? st.status,
      expiry: st.expiry, owner: st.latestOwner, tokenId: st.tokenId, resource: st.resource,
    });
  } catch (e) {
    console.log(label, "state read failed:", e instanceof Error ? e.message.slice(0, 120) : e);
  }
}