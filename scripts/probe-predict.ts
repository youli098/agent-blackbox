import { createPublicClient, http, keccak256, stringToHex } from "viem";
import { sepolia } from "viem/chains";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
const F = "0xDa70306C98E97eCe36F997a21368e53298572991" as const;
const abi = [
  { name: "predictProxyAddress", type: "function", stateMutability: "view", inputs: [{ name: "deployer", type: "address" }, { name: "salt", type: "uint256" }], outputs: [{ name: "", type: "address" }] },
] as const;
const deployer = "0xC1E0E680Aee4B875408556937dc767aa7cdC0765" as const;
for (const seed of ["fleet-registry:blackboxagent:v1", "fleet-resolver:blackboxagent:agent-01:v1"]) {
  const salt = BigInt(keccak256(stringToHex(seed)));
  const addr = await client.readContract({ address: F, abi, functionName: "predictProxyAddress", args: [deployer, salt] });
  const code = await client.getCode({ address: addr as `0x${string}` });
  console.log(seed, "salt", salt.toString().slice(0, 12) + "…", "->", addr, "code:", code ? `${code.length}` : "none");
}