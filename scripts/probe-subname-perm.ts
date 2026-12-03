import { createPublicClient, createWalletClient, http, decodeErrorResult, encodeFunctionData, keccak256, stringToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const REGISTRY = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4" as const;
const SUB = "0x9BD8a88719068D09ecee662f36C0E3856708366a" as const;
const acct = privateKeyToAccount(JSON.parse(readFileSync(process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json", "utf8")).privateKey);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wal = createWalletClient({ account: acct, chain: sepolia, transport: http(RPC) });

const eacAbi = [
  { name: "grantRoles", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "resource", type: "uint256" }, { name: "roleBitmap", type: "uint256" }, { name: "account", type: "address" }],
    outputs: [{ name: "", type: "bool" }] },
  { name: "hasRoles", type: "function", stateMutability: "view",
    inputs: [{ name: "resource", type: "uint256" }, { name: "roleBitmap", type: "uint256" }, { name: "account", type: "address" }],
    outputs: [{ name: "", type: "bool" }] },
] as const;
const regAbi = [{ name: "register", type: "function", stateMutability: "nonpayable",
  inputs: [{ name: "label", type: "string" }, { name: "owner", type: "address" }, { name: "registry", type: "address" },
           { name: "resolver", type: "address" }, { name: "roleBitmap", type: "uint256" }, { name: "expiry", type: "uint64" }],
  outputs: [{ name: "", type: "uint256" }] }] as const;

// name token resource (from earlier probe)
const NAME_RESOURCE = 65855800958110512141912616214510499966932377317869761613077351798740514504704n;
const ROLE_REGISTRAR = 1n << 0n;
const ROLE_REGISTRAR_ADMIN = ROLE_REGISTRAR << 128n;

console.log("has REGISTRAR_ADMIN on name token resource?",
  await pub.readContract({ address: SUB, abi: eacAbi, functionName: "hasRoles", args: [NAME_RESOURCE, ROLE_REGISTRAR_ADMIN, acct.address] }).catch(() => "err"));

try {
  await pub.simulateContract({ address: SUB, abi: regAbi, functionName: "register", account: acct,
    args: ["agent-01", acct.address, "0x0000000000000000000000000000000000000000", "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8", 1n << 12n, 1800000000n] });
  console.log("register would pass");
} catch (e: any) {
  const data = e.data ?? e.cause?.data ?? e.cause?.cause?.data;
  console.log("revert data:", data);
  if (data && data !== "0x") {
    try {
      const d = decodeErrorResult({ abi: [
        { type: "error", name: "EACUnauthorizedAccountRoles", inputs: [{ name: "resource", type: "uint256" }, { name: "roleBitmap", type: "uint256" }, { name: "account", type: "address" }] },
      ], data });
      console.log("decoded:", d.args?.map((x) => (typeof x === "bigint" ? x.toString() : x)));
    } catch (err) { console.log("decode failed", (err as Error).message.slice(0, 80)); }
  }
}

// try granting the registrar role on the name token resource
try {
  const { request } = await pub.simulateContract({ address: SUB, abi: eacAbi, functionName: "grantRoles", account: acct,
    args: [NAME_RESOURCE, ROLE_REGISTRAR, acct.address] });
  const hash = await wal.writeContract(request);
  console.log("grant on token resource sent", hash);
  await pub.waitForTransactionReceipt({ hash });
  console.log("granted; now has:", await pub.readContract({ address: SUB, abi: eacAbi, functionName: "hasRoles", args: [NAME_RESOURCE, ROLE_REGISTRAR, acct.address] }));
} catch (e: any) {
  console.log("grant on token resource failed:", String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 140));
}