#!/usr/bin/env node
// Publish a text record to the agent's ENS name.
//   ENS_PK=0x... npx tsx scripts/ens-set.ts "agent-endpoint[mcp]" "https://..."
import { readFileSync } from "node:fs";
import { setRecord, getRecord } from "../src/identity.js";

const key = process.argv[2];
const value = process.argv[3];
if (!key || !value) {
  console.error("usage: ENS_PK=0x... tsx scripts/ens-set.ts <key> <value>");
  process.exit(2);
}

let pk = process.env.ENS_PK as `0x${string}` | undefined;
if (!pk) {
  const walletFile = process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json";
  const w = JSON.parse(readFileSync(walletFile, "utf8"));
  pk = (w.privateKey ?? w.private_key ?? w.key) as `0x${string}`;
  if (!pk) { console.error("no ENS_PK and wallet file has no privateKey"); process.exit(2); }
}

const name = process.env.ENS_NAME ?? "blackboxagent.eth";
console.log(`writing ${key} = ${value}`);
const { txHash, resolver } = await setRecord({ key, value, privateKey: pk, name });
console.log(`tx      : ${txHash}`);
console.log(`resolver: ${resolver}`);
console.log("waiting for the universal resolver to catch up…");
for (let i = 0; i < 12; i++) {
  await new Promise((r) => setTimeout(r, 4000));
  const back = await getRecord(name, key);
  if (back === value) { console.log(`read back: ${back}  ✅`); process.exit(0); }
  console.log(`  attempt ${i + 1}: "${back}"`);
}
console.error("did not read back the new value");
process.exit(1);
