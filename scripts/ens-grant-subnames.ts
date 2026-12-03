#!/usr/bin/env node
// Grant the AGENT key per-record write rights on its own subname:
//   (agent-0N.blackboxagent.eth, blackbox:score) and (…, blackbox:status)
//
// This is the same EAC mechanism used on the parent name — the owner scopes a grant to one
// setText(name,key) argument, so the agent can publish its own score but cannot touch anything else.
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { dnsEncode } from "../src/identity.js";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const PROXY = (process.env.ENS_RESOLVER_PROXY ?? "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8") as `0x${string}`;
const NAME = "blackboxagent.eth";
const AGENT_WALLET = process.env.ENS_AGENT_WALLET ?? "D:/text/hackathon-submission/agent-wallet.json";

const owner = privateKeyToAccount(JSON.parse(readFileSync(process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json", "utf8")).privateKey);
const agent = privateKeyToAccount(JSON.parse(readFileSync(AGENT_WALLET, "utf8")).privateKey);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wal = createWalletClient({ account: owner, chain: sepolia, transport: http(RPC) });

const ABI = parseAbi([
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
  "function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)",
]);
const setTextAbi = [{ name: "setText", type: "function", stateMutability: "nonpayable",
  inputs: [{ name: "name", type: "bytes" }, { name: "key", type: "string" }, { name: "value", type: "string" }], outputs: [] }] as const;

const LABELS = ["agent-01", "agent-02", "agent-03", "agent-04", "agent-05"];
const KEYS = ["blackbox:score", "blackbox:status"];

console.log(`owner ${owner.address} -> granting agent ${agent.address}`);
for (const label of LABELS) {
  const full = `${label}.${NAME}`;
  for (const key of KEYS) {
    const setter = encodeFunctionData({
      abi: setTextAbi, functionName: "setText",
      args: [dnsEncode(full) as `0x${string}`, key, ""],
    });
    try {
      const { request } = await pub.simulateContract({
        address: PROXY, abi: ABI, functionName: "grantSetterRoles", account: owner, args: [setter, agent.address],
      });
      const hash = await wal.writeContract(request);
      const rc = await pub.waitForTransactionReceipt({ hash });
      console.log(`  ${full} [${key}] grant ${rc.status}  tx ${hash.slice(0, 12)}…`);
    } catch (e: any) {
      console.log(`  ${full} [${key}] grant failed:`, String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 120));
    }
  }
}