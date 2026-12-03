#!/usr/bin/env node
// Resolve <agent>.blackboxagent.eth records through the Universal Resolver (ENSIP-10 path).
import { createPublicClient, http, namehash, stringToHex } from "viem";
import { sepolia } from "viem/chains";
import { dnsEncode } from "../src/identity.js";

const pub = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
const U = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe" as const;
const abi = [{ name: "resolve", type: "function", stateMutability: "view",
  inputs: [{ name: "name", type: "bytes" }, { name: "data", type: "bytes" }],
  outputs: [{ name: "", type: "bytes" }, { name: "", type: "address" }] }] as const;

function textCall(node: string, key: string): `0x${string}` {
  const k = stringToHex(key).slice(2);
  return ("0x59d1d43c" + node.slice(2) + "0".repeat(62) + "40" + (k.length / 2).toString(16).padStart(64, "0") + k.padEnd(64, "0")) as `0x${string}`;
}

const labels = (process.argv[2] ? [process.argv[2]] : ["agent-01", "agent-02", "agent-03"]);
for (const l of labels) {
  const full = `${l}.blackboxagent.eth`;
  for (const key of ["blackbox:score", "blackbox:status"]) {
    try {
      const [v] = await pub.readContract({ address: U, abi, functionName: "resolve", args: [dnsEncode(full) as `0x${string}`, textCall(namehash(full), key)] });
      let s = "(empty)";
      if (v && v !== "0x") {
        const h = v.slice(2);
        const len = parseInt(h.slice(64, 128), 16);
        s = Buffer.from(h.slice(128, 128 + len * 2), "hex").toString("utf8");
      }
      console.log(`${full.padEnd(28)} ${key.padEnd(16)} => ${s}`);
    } catch (e: any) {
      console.log(`${full} ${key} ERR ${String(e.shortMessage ?? e.message).slice(0, 90)}`);
    }
  }
}