import { createPublicClient, http, encodeFunctionData, keccak256, stringToHex } from "viem";
import { sepolia } from "viem/chains";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
const FACTORY = "0xDa70306C98E97eCe36F997a21368e53298572991" as const;
const RESOLVER_IMPL = "0x115eb53F0c60696633855F90b138178Fb40b2b2C" as const;
const USER_IMPL = "0x9BD8a88719068D09ecee662f36C0E3856708366a" as const;
const owner = "0xC1E0E680Aee4B875408556937dc767aa7cdC0765" as const;
const QL = 7719472615821079694904732333912527190217998977709370935963838933860875309329n;

const factoryAbi = [
  { name: "deployProxy", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "implementation", type: "address" }, { name: "salt", type: "uint256" }, { name: "data", type: "bytes" }],
    outputs: [{ name: "proxy", type: "address" }] },
] as const;
const resolverAbi = [
  { name: "initialize", type: "function", stateMutability: "nonpayable",
    inputs: [
      { name: "roleAssignments", type: "tuple[]", components: [{ name: "account", type: "address" }, { name: "roleBitmap", type: "uint256" }] },
      { name: "extra", type: "tuple[]", components: [{ name: "account", type: "address" }, { name: "roleBitmap", type: "uint256" }] }],
    outputs: [] },
] as const;

const initData = encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: owner, roleBitmap: QL }], []] });

for (const [tag, impl] of [["resolver", RESOLVER_IMPL], ["userRegistry", USER_IMPL]] as const) {
  for (const seed of [`probe-${tag}-a`, `probe-${tag}-b`]) {
    const salt = BigInt(keccak256(stringToHex(seed)));
    const data = encodeFunctionData({ abi: factoryAbi, functionName: "deployProxy", args: [impl, salt, initData] });
    try {
      const out = await client.call({ to: FACTORY, data, account: owner });
      console.log(tag, seed, "-> OK", out.data?.slice(0, 60));
    } catch (e: any) {
      console.log(tag, seed, "-> revert", (e.data ?? e.cause?.data ?? "0x"));
    }
  }
}