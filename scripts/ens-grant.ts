// Grant the agent address write rights for specific text records via EAC.
//   npx tsx scripts/ens-grant.ts 0xAgentAddress
import { readFileSync } from "node:fs";
import { createWalletClient, http, encodeFunctionData, parseAbi } from "viem";
import { dnsEncode } from "../src/identity.js";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const PROXY = (process.env.ENS_RESOLVER_PROXY ?? "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8") as `0x${string}`;
const agent = process.argv[2] as `0x${string}`;
if (!agent) { console.error("usage: tsx scripts/ens-grant.ts <agentAddress>"); process.exit(2); }

const ownerFile = process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json";
const owner = privateKeyToAccount(JSON.parse(readFileSync(ownerFile, "utf8")).privateKey);

const ABI = parseAbi([
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
  "function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)",
  "function setText(bytes name, string key, string value)",
]);

const wallet = createWalletClient({ account: owner, chain: sepolia, transport: http(RPC) });

// The setter call encodes the *argument* we are scoping the permission to.
// For setText, the resource is derived from the text key alone.
const KEYS = (process.env.ENS_GRANT_KEYS ?? "blackbox:score,blackbox:status").split(",");
const NAME = process.env.ENS_NAME ?? "blackboxagent.eth";

for (const key of KEYS) {
  const setter = encodeFunctionData({
    abi: ABI,
    functionName: "setText",
    args: [dnsEncode(NAME), key, ""], // scope the grant to this name + key
  });
  const hash = await wallet.writeContract({
    address: PROXY, abi: ABI, functionName: "grantSetterRoles", args: [setter, agent],
  });
  console.log(`grant ${key} -> ${agent}  tx=${hash}`);
}
