import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { writeFileSync, existsSync } from "node:fs";
const f = "D:/text/hackathon-submission/agent-wallet.json";
if (existsSync(f)) { console.log("exists:", privateKeyToAccount(JSON.parse(require("node:fs").readFileSync(f,"utf8")).privateKey).address); process.exit(0); }
const pk = generatePrivateKey();
const acct = privateKeyToAccount(pk);
writeFileSync(f, JSON.stringify({ address: acct.address, privateKey: pk }, null, 2));
console.log("created:", acct.address);
