import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
const pub = createPublicClient({ chain: sepolia, transport: http("https://ethereum-sepolia-rpc.publicnode.com") });
const A = "0xdba25ec34a4cef57bf2f7e42bf35b71426086113" as const;
const abi = [
  { name: "anchoredCount", type: "function", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { name: "epochRoot", type: "function", stateMutability: "view", inputs: [{ name: "epoch", type: "uint256" }], outputs: [{ name: "", type: "bytes32" }] },
] as const;
const n = await pub.readContract({ address: A, abi, functionName: "anchoredCount" });
console.log("anchoredCount =", n.toString());
const args = process.argv.slice(2).map(Number).filter((x) => Number.isFinite(x));
const epochs = args.length ? args : [259, 260, 276, 277, 280];
for (const e of epochs) {
  const r = await pub.readContract({ address: A, abi, functionName: "epochRoot", args: [BigInt(e)] });
  console.log("epoch", e, r === "0x" + "00".repeat(32) ? "(empty)" : r.slice(0, 18) + "…");
}
