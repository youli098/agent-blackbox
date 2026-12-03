import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
const abi = [
  { name: "verifyContract", type: "function", stateMutability: "view", inputs: [{ name: "proxy", type: "address" }], outputs: [{ name: "", type: "address" }] },
  { name: "predictProxyAddress", type: "function", stateMutability: "view", inputs: [{ name: "deployer", type: "address" }, { name: "salt", type: "uint256" }], outputs: [{ name: "", type: "address" }] },
] as const;
const F = "0xDa70306C98E97eCe36F997a21368e53298572991" as const;
for (const impl of ["0x9BD8a88719068D09ecee662f36C0E3856708366a", "0x115eb53F0c60696633855F90b138178Fb40b2b2C"] as const) {
  try {
    const v = await client.readContract({ address: F, abi, functionName: "verifyContract", args: [impl] });
    console.log("verifyContract", impl, "->", v);
  } catch (e) { console.log("verifyContract", impl, "revert:", (e as Error).message.slice(0, 140)); }
}