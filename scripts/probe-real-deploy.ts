import { createPublicClient, createWalletClient, http, encodeFunctionData, keccak256, stringToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";
const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const FACTORY = "0xDa70306C98E97eCe36F997a21368e53298572991" as const;
const IMPL = "0x115eb53F0c60696633855F90b138178Fb40b2b2C" as const;
const QL = 7719472615821079694904732333912527190217998977709370935963838933860875309329n;
const acct = privateKeyToAccount(JSON.parse(readFileSync(process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json", "utf8")).privateKey);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wal = createWalletClient({ account: acct, chain: sepolia, transport: http(RPC) });

const resolverAbi = [{ name: "initialize", type: "function", stateMutability: "nonpayable", inputs: [
  { name: "a", type: "tuple[]", components: [{ name: "account", type: "address" }, { name: "roleBitmap", type: "uint256" }] },
  { name: "b", type: "tuple[]", components: [{ name: "account", type: "address" }, { name: "roleBitmap", type: "uint256" }] }], outputs: [] }] as const;
const factoryAbi = [{ name: "deployProxy", type: "function", stateMutability: "nonpayable", inputs: [
  { name: "implementation", type: "address" }, { name: "salt", type: "uint256" }, { name: "data", type: "bytes" }], outputs: [{ name: "proxy", type: "address" }] }] as const;

const initData = encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: acct.address, roleBitmap: QL }], []] });
const salt = BigInt(keccak256(stringToHex("probe-real-tx-1")));
const data = encodeFunctionData({ abi: factoryAbi, functionName: "deployProxy", args: [IMPL, salt, initData] });
try {
  const hash = await wal.sendTransaction({ to: FACTORY, data, gas: 3_000_000n });
  console.log("sent", hash);
  const rc = await pub.waitForTransactionReceipt({ hash });
  console.log("status", rc.status, "gas", rc.gasUsed);
} catch (e: any) {
  console.log("send failed:", String(e.shortMessage ?? e.message).slice(0, 300));
}