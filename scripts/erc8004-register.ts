#!/usr/bin/env node
// Try to register this agent in the ERC-8004 IdentityRegistry (Sepolia) and read the id back.
import { createPublicClient, createWalletClient, http, parseAbiItem } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e" as const;
const acct = privateKeyToAccount(JSON.parse(readFileSync(process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json", "utf8")).privateKey);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wal = createWalletClient({ account: acct, chain: sepolia, transport: http(RPC) });

const agentURI = process.env.AGENT_URI ?? "https://blackbox.45-76-111-191.sslip.io/.well-known/agent.json";

// Candidate signatures — probe which one the deployed contract answers to.
const candidates = [
  { abi: [{ name: "register", type: "function", stateMutability: "nonpayable", inputs: [{ name: "agentURI", type: "string" }], outputs: [{ name: "agentId", type: "uint256" }] }] as const, args: [agentURI], label: "register(string)" },
] as const;

for (const c of candidates) {
  try {
    const { request, result } = await pub.simulateContract({ address: REGISTRY, abi: c.abi, functionName: "register", args: c.args, account: acct });
    console.log(c.label, "simulated OK ->", result);
    const hash = await wal.writeContract(request);
    console.log("sent", hash);
    const rc = await pub.waitForTransactionReceipt({ hash });
    console.log("status", rc.status, "gas", rc.gasUsed);
    for (const log of rc.logs) {
      if (log.address.toLowerCase() === REGISTRY.toLowerCase()) console.log("log topics:", log.topics.slice(0, 2).join(" "), "data:", log.data.slice(0, 80));
    }
  } catch (e: any) {
    console.log(c.label, "failed:", String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 160));
  }
}