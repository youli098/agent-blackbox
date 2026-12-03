#!/usr/bin/env node
// Probe the ERC-8004 IdentityRegistry deployments (Sepolia + Base) for interface shape.
import { createPublicClient, http } from "viem";
import { sepolia, base } from "viem/chains";

const abi = [
  { name: "name", type: "function", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "string" }] },
  { name: "totalSupply", type: "function", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { name: "symbol", type: "function", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "string" }] },
] as const;

const targets = [
  ["sepolia", sepolia, "0x8004A818BFB912233c491871b3d84c89A494BD9e", "https://ethereum-sepolia-rpc.publicnode.com"],
  ["base", base, "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432", "https://mainnet.base.org"],
] as const;

for (const [tag, chain, addr, rpc] of targets) {
  const client = createPublicClient({ chain, transport: http(rpc) });
  console.log(`\n[${tag}] ${addr}`);
  for (const fn of ["name", "symbol", "totalSupply"] as const) {
    try {
      const v = await client.readContract({ address: addr, abi, functionName: fn });
      console.log(`  ${fn}() =`, String(v));
    } catch (e) {
      console.log(`  ${fn}() reverted:`, (e as Error).message.split("\n")[0].slice(0, 90));
    }
  }
  const code = await client.getCode({ address: addr });
  console.log("  code bytes:", code ? (code.length - 2) / 2 : 0);
}