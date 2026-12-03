// The agent publishes its own score. Owner granted the setText role for this
// key via EAC; the agent holds its own key and pays its own gas.
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseAbi, formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { dnsEncode, getRecord } from "../src/identity.js";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const PROXY = (process.env.ENS_RESOLVER_PROXY ?? "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8") as `0x${string}`;
const NAME = "blackboxagent.eth";

const agent = privateKeyToAccount(JSON.parse(readFileSync("D:/text/hackathon-submission/agent-wallet.json", "utf8")).privateKey);
const owner = privateKeyToAccount(JSON.parse(readFileSync("D:/scratch/hedera-test/sepolia_wallet.json", "utf8")).privateKey);

const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const agentBal = await pub.getBalance({ address: agent.address });
console.log("agent :", agent.address, formatEther(agentBal), "ETH");

if (agentBal < 10_000_000_000_000_000n) {
  const ownerWallet = createWalletClient({ account: owner, chain: sepolia, transport: http(RPC) });
  const hash = await ownerWallet.sendTransaction({ to: agent.address, value: 20_000_000_000_000_000n });
  console.log("funded agent, tx:", hash);
  await pub.waitForTransactionReceipt({ hash });
}

const ABI = parseAbi(["function setText(bytes name, string key, string value)"]);
const agentWallet = createWalletClient({ account: agent, chain: sepolia, transport: http(RPC) });

const score = process.argv[2] ?? "0.94";
const { request } = await pub.simulateContract({
  address: PROXY, abi: ABI, functionName: "setText",
  args: [dnsEncode(NAME), "blackbox:score", score],
  account: agent,
});
const txHash = await agentWallet.writeContract(request);
console.log("agent wrote score", score, "tx:", txHash);
await pub.waitForTransactionReceipt({ hash: txHash });

for (let i = 0; i < 10; i++) {
  await new Promise((r) => setTimeout(r, 4000));
  const back = await getRecord(NAME, "blackbox:score");
  console.log(`  resolver read ${i + 1}: "${back}"`);
  if (back === score) { console.log("AGENT WRITE CONFIRMED"); process.exit(0); }
}
process.exit(1);
