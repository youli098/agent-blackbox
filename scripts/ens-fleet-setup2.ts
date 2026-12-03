#!/usr/bin/env node
// The factory's deployProxy(impl, salt, data) reverts whenever `data` is non-empty
// (bisected 2026-12-04: empty data deploys, any data reverts). The clone's runtime has a
// fallback that delegates to the implementation, so we deploy with empty data and then
// call initialize() on the clone directly — the call hits the fallback and runs the
// implementation's initializer in the clone's storage.
//
//   npx tsx scripts/ens-fleet-setup2.ts
import { createPublicClient, createWalletClient, http, encodeFunctionData, keccak256, stringToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";
import { dnsEncode } from "../src/identity.js";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const FACTORY = "0xDa70306C98E97eCe36F997a21368e53298572991" as const;
const USER_REGISTRY_IMPL = "0x9BD8a88719068D09ecee662f36C0E3856708366a" as const;
const RESOLVER_IMPL = "0x115eb53F0c60696633855F90b138178Fb40b2b2C" as const;
const REGISTRY = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4" as const;
const UNIVERSAL = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe" as const;
const NAME = "blackboxagent";
const FULL = `${NAME}.eth`;
const QL = 7719472615821079694904732333912527190217998977709370935963838933860875309329n;

const ROLE_REGISTRAR = 1n << 0n;
const ROLE_REGISTRAR_ADMIN = ROLE_REGISTRAR << 128n;
const ROLE_UNREGISTER = 1n << 12n;
const ROLE_RENEW = 1n << 16n;
const ROLE_SET_SUBREGISTRY = 1n << 20n;
const ROLE_SET_RESOLVER = 1n << 24n;
const ROLE_SET_SUBREGISTRY_ADMIN = ROLE_SET_SUBREGISTRY << 128n;
const ROLE_SET_RESOLVER_ADMIN = ROLE_SET_RESOLVER << 128n;
const ROOT_BITMAP = ROLE_REGISTRAR | ROLE_REGISTRAR_ADMIN | ROLE_UNREGISTER | ROLE_RENEW |
  ROLE_SET_SUBREGISTRY | ROLE_SET_SUBREGISTRY_ADMIN | ROLE_SET_RESOLVER | ROLE_SET_RESOLVER_ADMIN;
const OWNER_BITMAP = ROLE_UNREGISTER | ROLE_RENEW | ROLE_SET_SUBREGISTRY | ROLE_SET_RESOLVER;

const acct = privateKeyToAccount(JSON.parse(readFileSync(process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json", "utf8")).privateKey);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wal = createWalletClient({ account: acct, chain: sepolia, transport: http(RPC) });

const factoryAbi = [{ name: "deployProxy", type: "function", stateMutability: "nonpayable",
  inputs: [{ name: "implementation", type: "address" }, { name: "salt", type: "uint256" }, { name: "data", type: "bytes" }],
  outputs: [{ name: "proxy", type: "address" }] }] as const;

const userRegAbi = [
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

const resolverAbi = [
  { name: "initialize", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "roleAssignments", type: "tuple[]", components: [{ name: "account", type: "address" }, { name: "roleBitmap", type: "uint256" }] },
             { name: "extra", type: "tuple[]", components: [{ name: "account", type: "address" }, { name: "roleBitmap", type: "uint256" }] }], outputs: [] },
  { name: "setText", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "name", type: "bytes" }, { name: "key", type: "string" }, { name: "value", type: "string" }], outputs: [] },
] as const;

const registryAbi = [
  { name: "findTokenId", type: "function", stateMutability: "view", inputs: [{ name: "label", type: "string" }], outputs: [{ name: "", type: "uint256" }] },
  { name: "setSubregistry", type: "function", stateMutability: "nonpayable", inputs: [{ name: "anyId", type: "uint256" }, { name: "registry", type: "address" }], outputs: [] },
  { name: "getSubregistry", type: "function", stateMutability: "view", inputs: [{ name: "label", type: "string" }], outputs: [{ name: "", type: "address" }] },
] as const;

const universalAbi = [
  { name: "resolve", type: "function", stateMutability: "view", inputs: [{ name: "name", type: "bytes" }, { name: "data", type: "bytes" }], outputs: [{ name: "", type: "bytes" }, { name: "", type: "address" }] },
] as const;

function dns(name: string): `0x${string}` { return dnsEncode(name) as `0x${string}`; }
function textCalldata(node: `0x${string}`, key: string): `0x${string}` {
  // text(bytes32,string) selector 0x59d1d43c
  const k = stringToHex(key).slice(2);
  return `0x59d1d43c${node.slice(2)}0000000000000000000000000000000000000000000000000000000000000040${(k.length / 2).toString(16).padStart(64, "0")}${k.padEnd(64, "0")}` as `0x${string}`;
}
function namehash(name: string): `0x${string}` {
  let node = "0x" + "00".repeat(32);
  const labels = name.split(".").filter(Boolean).reverse();
  for (const l of labels) {
    const lh = keccak256(stringToHex(l)).slice(2);
    node = keccak256(("0x" + node.slice(2) + lh) as `0x${string}`);
  }
  return node as `0x${string}`;
}

async function deployEmpty(impl: `0x${string}`, seed: string): Promise<`0x${string}`> {
  const salt = BigInt(keccak256(stringToHex(seed)));
  const { request, result } = await pub.simulateContract({
    address: FACTORY, abi: factoryAbi, functionName: "deployProxy", account: acct, args: [impl, salt, "0x"],
  });
  const hash = await wal.writeContract(request);
  await pub.waitForTransactionReceipt({ hash });
  console.log(`  clone ${result} (tx ${hash.slice(0, 12)}…)`);
  return result as `0x${string}`;
}

async function initViaFallback(clone: `0x${string}`, abi: any, args: any[]): Promise<void> {
  const data = encodeFunctionData({ abi, functionName: "initialize", args });
  const hash = await wal.sendTransaction({ to: clone, data, gas: 2_000_000n });
  const rc = await pub.waitForTransactionReceipt({ hash });
  console.log(`  initialize(tx ${hash.slice(0, 12)}…) status ${rc.status} gas ${rc.gasUsed}`);
  if (rc.status !== "success") throw new Error("initialize reverted");
}

console.log("1) fleet registry (deploy empty, initialize via fallback)");
const fleet = await deployEmpty(USER_REGISTRY_IMPL, `fleet2-registry:${NAME}:v1`);
await initViaFallback(fleet, userRegAbi, [acct.address, ROOT_BITMAP]);

console.log("2) point children at the fleet registry");
const tokenId = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "findTokenId", args: [NAME] });
const cur = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "getSubregistry", args: [NAME] });
if (cur.toLowerCase() !== fleet.toLowerCase()) {
  const { request } = await pub.simulateContract({ address: REGISTRY, abi: registryAbi, functionName: "setSubregistry", account: acct, args: [tokenId, fleet] });
  const hash = await wal.writeContract(request);
  await pub.waitForTransactionReceipt({ hash });
  console.log(`  setSubregistry tx ${hash.slice(0, 12)}…`);
} else console.log("  already set");

const expiry = BigInt(Math.floor(Date.now() / 1000) + 365 * 24 * 3600);
for (const label of ["agent-01", "agent-02", "agent-03"]) {
  console.log(`\n${label}`);
  const lh = BigInt(keccak256(stringToHex(label)));
  const st = await pub.readContract({ address: fleet, abi: userRegAbi, functionName: "getState", args: [lh] });
  let resolver: `0x${string}`;
  if (Number(st.status) === 2) {
    console.log("  already registered");
    continue;
  }
  resolver = await deployEmpty(RESOLVER_IMPL, `fleet2-resolver:${NAME}:${label}:v1`);
  await initViaFallback(resolver, resolverAbi, [[{ account: acct.address, roleBitmap: QL }], []]);
  try {
    const { request } = await pub.simulateContract({ address: fleet, abi: userRegAbi, functionName: "register", account: acct,
      args: [label, acct.address, "0x0000000000000000000000000000000000000000", resolver, OWNER_BITMAP, expiry] });
    const hash = await wal.writeContract(request);
    await pub.waitForTransactionReceipt({ hash });
    console.log(`  registered ${label}.${FULL} resolver=${resolver}`);
  } catch (e: any) {
    console.log("  register failed:", String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 200));
  }
}

console.log("\n3) resolve check");
for (const label of ["agent-01", "agent-02", "agent-03"]) {
  const full = `${label}.${FULL}`;
  try {
    const [value] = await pub.readContract({ address: UNIVERSAL, abi: universalAbi, functionName: "resolve",
      args: [dns(full), textCalldata(namehash(full), "blackbox:score")] });
    console.log(`  ${full} -> ${value === "0x" ? "(no record yet)" : value}`);
  } catch (e: any) {
    console.log(`  ${full} resolve failed:`, String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 120));
  }
}