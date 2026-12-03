// Prove the permission model: an address with no role cannot write the record.
// Usage: npx tsx scripts/ens-negative.ts
import { createPublicClient, createWalletClient, http, parseAbi } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { sepolia } from "viem/chains";
import { dnsEncode } from "../src/identity.js";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const PROXY = "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8" as const;
const NAME = "blackboxagent.eth";

const ABI = parseAbi(["function setText(bytes name, string key, string value)"]);

const stranger = privateKeyToAccount(generatePrivateKey());
console.log("stranger address:", stranger.address);

const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account: stranger, chain: sepolia, transport: http(RPC) });

try {
  const { request } = await pub.simulateContract({
    address: PROXY, abi: ABI, functionName: "setText",
    args: [dnsEncode(NAME), "blackbox:score", "1.0"],
    account: stranger,
  });
  console.log("UNEXPECTED: simulation succeeded", request);
} catch (e) {
  const msg = (e as Error).message.split("\n").slice(0, 6).join(" | ");
  console.log("simulation reverted as expected:", msg.slice(0, 400));
}

// 真要发也发不出去，这里只做模拟，避免白花 gas
console.log("no transaction sent (simulation only)");
