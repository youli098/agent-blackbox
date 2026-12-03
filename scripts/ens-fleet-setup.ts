#!/usr/bin/env node
// Build the agent fleet as real ENSv2 subnames:
//   1. deploy our own UserRegistry proxy (the fleet registry)
//   2. point blackboxagent.eth's children at it (setSubregistry)
//   3. deploy a dedicated PermissionedResolver proxy per agent
//   4. register agent-0N.<name> with that resolver
//
//   npx tsx scripts/ens-fleet-setup.ts
//
// Everything is on Sepolia; keys come from ENS_WALLET_FILE (owner wallet).
import { createPublicClient, createWalletClient, http, encodeFunctionData, keccak256, stringToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const FACTORY = "0xDa70306C98E97eCe36F997a21368e53298572991" as const;
const USER_REGISTRY_IMPL = "0x9BD8a88719068D09ecee662f36C0E3856708366a" as const;
const RESOLVER_IMPL = "0x115eb53F0c60696633855F90b138178Fb40b2b2C" as const;
const REGISTRY = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4" as const;
const NAME = "blackboxagent";

// resolver role bitmap used before (QL = "all roles"), proven to work on this resolver
const QL = 7719472615821079694904732333912527190217998977709370935963838933860875309329n;

// registry roles for the fleet registry root + subname owner
const ROLE_REGISTRAR = 1n << 0n;
const ROLE_REGISTRAR_ADMIN = ROLE_REGISTRAR << 128n;
const ROLE_UNREGISTER = 1n << 12n;
const ROLE_RENEW = 1n << 16n;
const ROLE_SET_SUBREGISTRY = 1n << 20n;
const ROLE_SET_RESOLVER = 1n << 24n;
const ROLE_SET_SUBREGISTRY_ADMIN = ROLE_SET_SUBREGISTRY << 128n;
const ROLE_SET_RESOLVER_ADMIN = ROLE_SET_RESOLVER << 128n;
// QL = "all roles" bitmap already proven valid on this ENSv2 deployment (used for the resolver proxy).
const ROOT_BITMAP = BigInt(process.env.ROOT_BITMAP ?? (1n << 0n).toString());
const OWNER_BITMAP = ROLE_UNREGISTER | ROLE_RENEW | ROLE_SET_SUBREGISTRY | ROLE_SET_RESOLVER;

const ownerFile = process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json";
const account = privateKeyToAccount(JSON.parse(readFileSync(ownerFile, "utf8")).privateKey);
const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });

const factoryAbi = [
  { name: "deployProxy", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "implementation", type: "address" }, { name: "salt", type: "uint256" }, { name: "data", type: "bytes" }],
    outputs: [{ name: "proxy", type: "address" }] },
] as const;

const registryAbi = [
  { name: "findTokenId", type: "function", stateMutability: "view", inputs: [{ name: "label", type: "string" }], outputs: [{ name: "", type: "uint256" }] },
  { name: "setSubregistry", type: "function", stateMutability: "nonpayable", inputs: [{ name: "anyId", type: "uint256" }, { name: "registry", type: "address" }], outputs: [] },
  { name: "getSubregistry", type: "function", stateMutability: "view", inputs: [{ name: "label", type: "string" }], outputs: [{ name: "", type: "address" }] },
] as const;

const userRegistryAbi = [
  { name: "initialize", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "rootAccount", type: "address" }, { name: "roleBitmap", type: "uint256" }], outputs: [] },
  { name: "register", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "label", type: "string" }, { name: "owner", type: "address" }, { name: "registry", type: "address" },
             { name: "resolver", type: "address" }, { name: "roleBitmap", type: "uint256" }, { name: "expiry", type: "uint64" }],
    outputs: [{ name: "tokenId", type: "uint256" }] },
  { name: "getState", type: "function", stateMutability: "view", inputs: [{ name: "anyId", type: "uint256" }], outputs: [{ name: "state", type: "tuple", components: [
      { name: "status", type: "uint8" }, { name: "expiry", type: "uint64" }, { name: "latestOwner", type: "address" },
      { name: "tokenId", type: "uint256" }, { name: "resource", type: "uint256" }] }] },
] as const;

const resolverInitAbi = [
  { name: "initialize", type: "function", stateMutability: "nonpayable",
    inputs: [
      { name: "roleAssignments", type: "tuple[]", components: [{ name: "account", type: "address" }, { name: "roleBitmap", type: "uint256" }] },
      { name: "extra", type: "tuple[]", components: [{ name: "account", type: "address" }, { name: "roleBitmap", type: "uint256" }] }],
    outputs: [] },
] as const;

const expiry = BigInt(Math.floor(Date.now() / 1000) + 365 * 24 * 3600);

async function deploy(impl: `0x${string}`, saltSeed: string, initData: `0x${string}`): Promise<`0x${string}`> {
  const salt = BigInt(keccak256(stringToHex(saltSeed)));
  const { request, result } = await publicClient.simulateContract({
    address: FACTORY, abi: factoryAbi, functionName: "deployProxy", account,
    args: [impl, salt, initData],
  });
  const hash = await wallet.writeContract(request);
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`  deployed ${result}  tx ${hash}`);
  return result as `0x${string}`;
}

// 1) fleet registry
const fleetInit = encodeFunctionData({ abi: userRegistryAbi, functionName: "initialize", args: [account.address, ROOT_BITMAP] });
console.log("1) deploy fleet UserRegistry …");
const fleet = await deploy(USER_REGISTRY_IMPL, `fleet-registry:${NAME}:v1`, fleetInit);
if (process.env.ONLY_DEPLOY) { console.log("ONLY_DEPLOY: stopping after registry deploy"); process.exit(0); }

// 2) point children at it
const tokenId = await publicClient.readContract({ address: REGISTRY, abi: registryAbi, functionName: "findTokenId", args: [NAME] });
const currentSub = await publicClient.readContract({ address: REGISTRY, abi: registryAbi, functionName: "getSubregistry", args: [NAME] });
console.log("2) tokenId:", tokenId.toString(), "current subregistry:", currentSub);
if (currentSub.toLowerCase() !== fleet.toLowerCase()) {
  const { request } = await publicClient.simulateContract({
    address: REGISTRY, abi: registryAbi, functionName: "setSubregistry", account, args: [tokenId, fleet],
  });
  const hash = await wallet.writeContract(request);
  await publicClient.waitForTransactionReceipt({ hash });
  console.log("   setSubregistry tx", hash);
} else {
  console.log("   already points at the fleet registry");
}

// 3+4) per-agent resolver + subname
for (const label of ["agent-01", "agent-02", "agent-03"]) {
  console.log(`\n${label}:`);
  const rInit = encodeFunctionData({
    abi: resolverInitAbi, functionName: "initialize",
    args: [[{ account: account.address, roleBitmap: QL }], []],
  });
  const resolver = await deploy(RESOLVER_IMPL, `fleet-resolver:${NAME}:${label}:v1`, rInit);

  const lh = BigInt(keccak256(stringToHex(label)));
  const st = await publicClient.readContract({ address: fleet, abi: userRegistryAbi, functionName: "getState", args: [lh] });
  if (Number(st.status) === 2) {
    console.log(`  already registered (owner ${st.latestOwner})`);
    continue;
  }
  try {
    const { request } = await publicClient.simulateContract({
      address: fleet, abi: userRegistryAbi, functionName: "register", account,
      args: [label, account.address, "0x0000000000000000000000000000000000000000", resolver, OWNER_BITMAP, expiry],
    });
    const hash = await wallet.writeContract(request);
    await publicClient.waitForTransactionReceipt({ hash });
    console.log(`  registered ${label}.${NAME}.eth with resolver ${resolver}  tx ${hash}`);
  } catch (e) {
    console.log("  register failed:", e instanceof Error ? e.message.slice(0, 240) : e);
  }
}