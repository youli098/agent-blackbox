#!/usr/bin/env node
// Compile + deploy AuditRegistry on Sepolia, mirror the latest anchored epochs on-chain,
// then verify one record's Merkle proof with a pure eth_call against the contract.
//
//   npx tsx scripts/onchain-audit.ts [--deploy-only]
//
// The contract never replaces Hedera: it makes the same roots callable from inside EVM code.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import solc from "solc";
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { merkleProof, merkleRoot } from "../src/merkle.js";
import { readAllLines, readAnchors } from "../src/audit.js";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const OWNER_WALLET = process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json";
const AGENT_WALLET = process.env.AGENT_WALLET_FILE ?? "D:/text/hackathon-submission/agent-wallet.json";
const OUT = process.env.ONCHAIN_AUDIT_OUT ?? "onchain-audit.json";

const owner = privateKeyToAccount(JSON.parse(readFileSync(OWNER_WALLET, "utf8")).privateKey);
const agent = privateKeyToAccount(JSON.parse(readFileSync(AGENT_WALLET, "utf8")).privateKey);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const ownerWal = createWalletClient({ account: owner, chain: sepolia, transport: http(RPC) });
const agentWal = createWalletClient({ account: agent, chain: sepolia, transport: http(RPC) });

const source = readFileSync("contracts/AuditRegistry.sol", "utf8");
const input = {
  language: "Solidity",
  sources: { "AuditRegistry.sol": { content: source } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
  },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (out.errors ?? []).filter((e: { severity: string }) => e.severity === "error");
if (errors.length) {
  console.error(errors.map((e: { formattedMessage: string }) => e.formattedMessage).join("\n"));
  process.exit(1);
}
const c = out.contracts["AuditRegistry.sol"].AuditRegistry;
const abi = c.abi;
const bytecode = `0x${c.evm.bytecode.object}` as `0x${string}`;
console.log(`compiled: ${(bytecode.length - 2) / 2} bytes of bytecode`);

// deploy (or reuse)
let address: `0x${string}` | undefined;
if (existsSync(OUT)) {
  const prev = JSON.parse(readFileSync(OUT, "utf8"));
  if (prev.address) {
    address = prev.address as `0x${string}`;
    console.log("reusing deployed contract:", address);
  }
}
if (!address) {
  const hash = await ownerWal.deployContract({ abi, bytecode, args: [] });
  const rc = await pub.waitForTransactionReceipt({ hash });
  address = rc.contractAddress!;
  console.log(`deployed ${address}  tx ${hash}`);
  writeFileSync(OUT, JSON.stringify({ address, deployTx: hash, network: "sepolia" }, null, 2));
}

// mirror the last two anchored epochs
const anchors = readAnchors().filter((a) => a.status === "anchored" && a.signature);
const latest = anchors.slice(-2);
console.log(`anchors with signatures available: ${anchors.length}, mirroring ${latest.length}`);
const mirrored: Array<{ epoch: number; tx: string; root: string }> = [];
for (const a of latest) {
  const already = await pub.readContract({ address, abi, functionName: "epochRoot", args: [BigInt(a.epoch)] });
  if (already && already !== "0x" + "00".repeat(32)) {
    console.log(`  epoch ${a.epoch}: already on-chain (${String(already).slice(0, 12)}…)`);
    mirrored.push({ epoch: a.epoch, tx: "-", root: a.root });
    continue;
  }
  const hash = await agentWal.writeContract({
    address, abi, functionName: "anchor",
    args: [BigInt(a.epoch), `0x${a.root}` as `0x${string}`, a.firstSeq, a.lastSeq, a.signature!.value as `0x${string}`],
  });
  const rc = await pub.waitForTransactionReceipt({ hash });
  console.log(`  epoch ${a.epoch}: anchor tx ${hash} status ${rc.status}`);
  mirrored.push({ epoch: a.epoch, tx: hash, root: a.root });
}

// prove one record in the newest mirrored epoch, entirely by eth_call
const newest = latest.at(-1);
if (newest) {
  const lines = readAllLines();
  const epochLines = lines.filter((l) => l.record.seq >= newest.firstSeq && l.record.seq <= newest.lastSeq);
  const hashes = epochLines.map((l) => l.hash);
  const idx = hashes.length - 1;
  const proof = merkleProof(hashes, idx);
  const leaf = hashes[idx]!;
  const onchain = await pub.readContract({
    address, abi, functionName: "verifyInclusion",
    args: [BigInt(newest.epoch), `0x${leaf}` as `0x${string}`, proof.map((p) => `0x${p}` as `0x${string}`)],
  });
  const local = merkleRoot(hashes).toLowerCase() === newest.root.toLowerCase();
  console.log(`record seq ${epochLines[idx]!.record.seq}: proof valid on-chain = ${onchain} (local tree matches = ${local})`);
  const current = JSON.parse(readFileSync(OUT, "utf8"));
  writeFileSync(OUT, JSON.stringify({ ...current, mirrored, sample: { seq: epochLines[idx]!.record.seq, leaf, proof, onchainValid: onchain, localMatch: local } }, null, 2));
  if (!onchain) process.exit(4);
}

console.log(`contract: ${address}`);
console.log(`explorer: https://sepolia.etherscan.io/address/${address}`);