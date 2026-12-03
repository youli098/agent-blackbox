#!/usr/bin/env node
// Can the existing resolver proxy already serve records for a NAME IT DOESN'T OWN?
// i.e. does setText("agent-01.blackboxagent.eth", ...) work under EAC, and does the
// Universal Resolver then answer for that subname?
import { createPublicClient, createWalletClient, http, namehash, stringToHex, keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";
import { dnsEncode } from "../src/identity.js";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const PROXY = "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8" as const;
const UNIVERSAL = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe" as const;
const acct = privateKeyToAccount(JSON.parse(readFileSync(process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json", "utf8")).privateKey);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wal = createWalletClient({ account: acct, chain: sepolia, transport: http(RPC) });

const resolverAbi = [
  { name: "setText", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "name", type: "bytes" }, { name: "key", type: "string" }, { name: "value", type: "string" }], outputs: [] },
] as const;
const universalAbi = [
  { name: "resolve", type: "function", stateMutability: "view",
    inputs: [{ name: "name", type: "bytes" }, { name: "data", type: "bytes" }], outputs: [{ name: "", type: "bytes" }, { name: "", type: "address" }] },
] as const;

function textCalldata(node: `0x${string}`, key: string): `0x${string}` {
  const k = stringToHex(key).slice(2);
  return `0x59d1d43c${node.slice(2)}0000000000000000000000000000000000000000000000000000000000000040${(k.length / 2).toString(16).padStart(64, "0")}${k.padEnd(64, "0")}` as `0x${string}`;
}

for (const label of ["agent-01", "agent-02"]) {
  const full = `${label}.blackboxagent.eth`;
  try {
    const { request } = await pub.simulateContract({
      address: PROXY, abi: resolverAbi, functionName: "setText", account: acct,
      args: [dnsEncode(full) as `0x${string}`, "blackbox:score", label === "agent-01" ? "1.0000" : "0.0000"],
    });
    const hash = await wal.writeContract(request);
    const rc = await pub.waitForTransactionReceipt({ hash });
    console.log(`${full}: setText status ${rc.status}`);
  } catch (e: any) {
    console.log(`${full}: setText REVERTED —`, String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 140));
    continue;
  }
  const node = namehash(full) as `0x${string}`;
  try {
    const [value, resolverAddr] = await pub.readContract({
      address: UNIVERSAL, abi: universalAbi, functionName: "resolve",
      args: [dnsEncode(full) as `0x${string}`, textCalldata(node, "blackbox:score")],
    });
    // Universal resolver returns ABI-encoded bytes; a text() answer is (offset, length, data)
    let ascii = "(empty)";
    if (value && value !== "0x") {
      const hexBody = value.slice(2);
      if (hexBody.length >= 128) {
        const len = parseInt(hexBody.slice(64, 128), 16);
        const dataHex = hexBody.slice(128, 128 + len * 2);
        ascii = Buffer.from(dataHex, "hex").toString("utf8");
      } else {
        ascii = Buffer.from(hexBody, "hex").toString("utf8");
      }
    }
    console.log(`  universal resolve -> ${JSON.stringify(ascii)}   resolver=${resolverAddr}`);
  } catch (e: any) {
    console.log(`  universal resolve failed:`, String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 140));
  }
}