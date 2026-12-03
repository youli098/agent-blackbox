import { createPublicClient, http, encodeFunctionData } from "viem";
import { sepolia } from "viem/chains";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
const IMPL = "0x9BD8a88719068D09ecee662f36C0E3856708366a" as const;
const abi = [{ name: "initialize", type: "function", stateMutability: "nonpayable",
  inputs: [{ name: "rootAccount", type: "address" }, { name: "roleBitmap", type: "uint256" }], outputs: [] }] as const;
// call the implementation directly — it should revert (initializers disabled) with a *reason*
const data = encodeFunctionData({ abi, functionName: "initialize", args: ["0xC1E0E680Aee4B875408556937dc767aa7cdC0765", 1n] });
try {
  const out = await client.call({ to: IMPL, data, account: "0xC1E0E680Aee4B875408556937dc767aa7cdC0765" });
  console.log("impl.initialize -> success?", out.data?.slice(0, 80));
} catch (e: any) {
  console.log("impl.initialize revert data:", e.data ?? e.cause?.data ?? "0x");
}
// also probe whether the selector exists by calling a nonsense-but-valid address
try {
  const out = await client.call({ to: IMPL, data: "0xdeadbeef", account: "0xC1E0E680Aee4B875408556937dc767aa7cdC0765" });
  console.log("0xdeadbeef ->", out.data?.slice(0, 40));
} catch (e: any) {
  console.log("0xdeadbeef revert data:", e.data ?? e.cause?.data ?? "0x");
}