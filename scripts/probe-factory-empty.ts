import { createPublicClient, http, encodeFunctionData, keccak256, stringToHex } from "viem";
import { sepolia } from "viem/chains";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
const F = "0xDa70306C98E97eCe36F997a21368e53298572991" as const;
const IMPL = "0x115eb53F0c60696633855F90b138178Fb40b2b2C" as const;
const owner = "0xC1E0E680Aee4B875408556937dc767aa7cdC0765" as const;
const abi = [{ name: "deployProxy", type: "function", stateMutability: "nonpayable",
  inputs: [{ name: "implementation", type: "address" }, { name: "salt", type: "uint256" }, { name: "data", type: "bytes" }],
  outputs: [{ name: "proxy", type: "address" }] }] as const;
for (const [tag, data] of [["empty", "0x"], ["one-word", "0xdeadbeef"]] as const) {
  const salt = BigInt(keccak256(stringToHex(`probe-${tag}-${Date.now()}`)));
  const call = encodeFunctionData({ abi, functionName: "deployProxy", args: [IMPL, salt, data as `0x${string}`] });
  try {
    const out = await client.call({ to: F, data: call, account: owner });
    console.log(tag, "-> OK", out.data?.slice(0, 66));
  } catch (e: any) {
    console.log(tag, "-> revert", e.data ?? e.cause?.data ?? "0x");
  }
}