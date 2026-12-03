import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
const F = "0xDa70306C98E97eCe36F997a21368e53298572991" as const;
const abi = [
  { name: "verifyContract", type: "function", stateMutability: "view", inputs: [{ name: "proxy", type: "address" }], outputs: [{ name: "", type: "address" }] },
] as const;
for (const a of ["0x9BD8a88719068D09ecee662f36C0E3856708366a", "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8"]) {
  try {
    console.log(a, "-> impl", await client.readContract({ address: F, abi, functionName: "verifyContract", args: [a as `0x${string}`] }));
  } catch (e) {
    console.log(a, "verify failed:", (e as Error).message.slice(0, 100));
  }
}
// also: does the shared registry allow us to call initialize? (i.e. already initialized?)
const initAbi = [{ name: "initialize", type: "function", stateMutability: "nonpayable",
  inputs: [{ name: "rootAccount", type: "address" }, { name: "roleBitmap", type: "uint256" }], outputs: [] }] as const;
try {
  await client.simulateContract({
    address: "0x9BD8a88719068D09ecee662f36C0E3856708366a", abi: initAbi, functionName: "initialize",
    args: ["0xC1E0E680Aee4B875408556937dc767aa7cdC0765", 1n << 0n],
  });
  console.log("initialize on 0x9BD8 -> would succeed (not initialized)");
} catch (e) {
  console.log("initialize on 0x9BD8 -> reverts:", (e as Error).message.split("\n").slice(0, 4).join(" | ").slice(0, 200));
}