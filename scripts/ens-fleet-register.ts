#!/usr/bin/env node
// Register the agent fleet as real subnames under blackboxagent.eth (ENSv2, Sepolia),
// then try to publish each agent's score/status into its own text records.
//
//   npx tsx scripts/ens-fleet-register.ts
//
// ENSv2: names live in a per-name UserRegistry (the "subregistry"). We register
// agent-01..03 through it, with our existing PermissionedResolver proxy as resolver.
import { createPublicClient, createWalletClient, http, keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";
import { dnsEncode } from "../src/identity.js";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const REGISTRY = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4" as const;
const PROXY = (process.env.ENS_RESOLVER_PROXY ?? "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8") as `0x${string}`;

// token-scoped roles: unregister, renew, set subregistry, set resolver
const ROLE_UNREGISTER = 1n << 12n;
const ROLE_RENEW = 1n << 16n;
const ROLE_SET_SUBREGISTRY = 1n << 20n;
const ROLE_SET_RESOLVER = 1n << 24n;
const ROLE_OWNER = ROLE_UNREGISTER | ROLE_RENEW | ROLE_SET_SUBREGISTRY | ROLE_SET_RESOLVER;

const ownerFile = process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json";
const account = privateKeyToAccount(JSON.parse(readFileSync(ownerFile, "utf8")).privateKey);

const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });

const registryAbi = [
  { name: "getSubregistry", type: "function", stateMutability: "view", inputs: [{ name: "label", type: "string" }], outputs: [{ name: "", type: "address" }] },
] as const;

const subAbi = [
  { name: "register", type: "function", stateMutability: "nonpayable",
    inputs: [
      { name: "label", type: "string" }, { name: "owner", type: "address" },
      { name: "registry", type: "address" }, { name: "resolver", type: "address" },
      { name: "roleBitmap", type: "uint256" }, { name: "expiry", type: "uint64" }],
    outputs: [{ name: "tokenId", type: "uint256" }] },
  { name: "getState", type: "function", stateMutability: "view", inputs: [{ name: "anyId", type: "uint256" }], outputs: [{ name: "state", type: "tuple", components: [
      { name: "status", type: "uint8" }, { name: "expiry", type: "uint64" }, { name: "latestOwner", type: "address" },
      { name: "tokenId", type: "uint256" }, { name: "resource", type: "uint256" }] }] },
] as const;

const resolverAbi = [
  { name: "setText", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "name", type: "bytes" }, { name: "key", type: "string" }, { name: "value", type: "string" }],
    outputs: [] },
  { name: "text", type: "function", stateMutability: "view",
    inputs: [{ name: "name", type: "bytes" }, { name: "key", type: "string" }], outputs: [{ name: "", type: "string" }] },
] as const;

const sub = (await publicClient.readContract({ address: REGISTRY, abi: registryAbi, functionName: "getSubregistry", args: ["blackboxagent"] })) as `0x${string}`;
console.log("subregistry =", sub);
console.log("owner       =", account.address);

const expiry = BigInt(Math.floor(Date.now() / 1000) + 365 * 24 * 3600);

for (const label of ["agent-01", "agent-02", "agent-03"]) {
  const lh = BigInt(keccak256(toHex(label)));
  const st = await publicClient.readContract({ address: sub, abi: subAbi, functionName: "getState", args: [lh] });
  if (Number(st.status) === 2) {
    console.log(`${label}: already registered (owner ${st.latestOwner})`);
    continue;
  }
  try {
    const { request } = await publicClient.simulateContract({
      address: sub, abi: subAbi, functionName: "register", account,
      args: [label, account.address, "0x0000000000000000000000000000000000000000", PROXY, ROLE_OWNER, expiry],
    });
    const hash = await wallet.writeContract(request);
    console.log(`${label}: register tx ${hash}`);
    const rc = await publicClient.waitForTransactionReceipt({ hash });
    console.log(`${label}: status ${rc.status}  gas ${rc.gasUsed}`);
  } catch (e) {
    console.log(`${label}: register failed:`, e instanceof Error ? e.message.slice(0, 300) : e);
  }
}