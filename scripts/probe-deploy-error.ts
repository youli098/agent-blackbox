import { createPublicClient, http, encodeFunctionData, keccak256, stringToHex } from "viem";
import { sepolia } from "viem/chains";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
const FACTORY = "0xDa70306C98E97eCe36F997a21368e53298572991" as const;
const IMPL = "0x9BD8a88719068D09ecee662f36C0E3856708366a" as const;
const owner = "0xC1E0E680Aee4B875408556937dc767aa7cdC0765" as const;
const abi = [
  { name: "deployProxy", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "implementation", type: "address" }, { name: "salt", type: "uint256" }, { name: "data", type: "bytes" }],
    outputs: [{ name: "proxy", type: "address" }] },
  { name: "initialize", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "rootAccount", type: "address" }, { name: "roleBitmap", type: "uint256" }], outputs: [] },
] as const;
const salt = BigInt(keccak256(stringToHex("probe-diag:v1")));
const init = encodeFunctionData({ abi, functionName: "initialize", args: [owner, 1n] });
const data = encodeFunctionData({ abi, functionName: "deployProxy", args: [IMPL, salt, init] });
try {
  const out = await client.call({ to: FACTORY, data, account: owner });
  console.log("call ok:", out);
} catch (e: any) {
  console.log("message:", String(e.shortMessage ?? e.message).slice(0, 200));
  console.log("data:", e.data ?? e.cause?.data ?? e.cause?.cause?.data ?? "none");
  console.log("raw:", JSON.stringify(e.cause?.data ?? e.cause?.cause?.data ?? null).slice(0, 300));
}