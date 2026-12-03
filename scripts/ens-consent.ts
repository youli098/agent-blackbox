#!/usr/bin/env node
// Publish `agent-accounts` — the accounts an agent operates, each with a signed consent.
//
// The consent is EIP-191 signed BY THE ACCOUNT ITSELF (the agent key), over a fixed sentence.
// Anyone can ecrecover the signer and check it matches the listed address — no trust in us.
//
//   npx tsx scripts/ens-consent.ts
import { readFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { verifyMessage } from "viem";
import { setRecord, getRecord } from "../src/identity.js";

const NAME = process.env.ENS_NAME ?? "blackboxagent.eth";
const AGENT_WALLET = process.env.AGENT_WALLET_FILE ?? "D:/text/hackathon-submission/agent-wallet.json";
const OWNER_WALLET = process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json";

const agentPk = JSON.parse(readFileSync(AGENT_WALLET, "utf8")).privateKey as `0x${string}`;
const ownerPk = JSON.parse(readFileSync(OWNER_WALLET, "utf8")).privateKey as `0x${string}`;
const agent = privateKeyToAccount(agentPk);

const ts = new Date().toISOString();
const message = `Agent Black Box account consent: ${NAME} ${agent.address} ${ts}`;
const consent = await agent.signMessage({ message });

// verify before publishing — a record with an invalid signature is worse than no record
const ok = await verifyMessage({ address: agent.address, message, signature: consent });
if (!ok) {
  console.error("signature does not verify; refusing to publish");
  process.exit(2);
}

const value = JSON.stringify({ accounts: [{ addr: agent.address, consent, ts, message }] });
console.log(`${NAME} agent-accounts <- ${agent.address}`);
console.log(`  message: ${message}`);
console.log(`  sig    : ${consent.slice(0, 24)}…`);

const { txHash, resolver } = await setRecord({ name: NAME, key: "agent-accounts", value, privateKey: ownerPk });
console.log(`  tx     : ${txHash}`);
console.log(`  resolver: ${resolver}`);

for (let i = 0; i < 12; i++) {
  await new Promise((r) => setTimeout(r, 4000));
  const back = await getRecord(NAME, "agent-accounts");
  if (back && back.includes(agent.address)) {
    const parsed = JSON.parse(back);
    const a = parsed.accounts[0];
    const ok2 = await verifyMessage({ address: a.addr, message: a.message, signature: a.consent });
    console.log(`  read back ✅  signature verifies: ${ok2}`);
    process.exit(ok2 ? 0 : 3);
  }
}
console.error("did not read back the record");
process.exit(1);