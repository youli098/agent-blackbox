import { getRecord, namehash, dnsEncode } from "../src/identity.js";

const name = process.argv[2] ?? "blackboxagent.eth";
console.log(`name      : ${name}`);
console.log(`namehash  : ${namehash(name)}`);
console.log(`dnsEncode : ${dnsEncode(name)}`);
for (const key of ["blackbox:score", "blackbox:status", "agent-registry", "agent-endpoint[mcp]", "agent-payments", "agent-accounts", "url", "description"]) {
  try {
    const v = await getRecord(name, key);
    console.log(`${key.padEnd(22)} = ${v === "" ? "(empty)" : v}`);
  } catch (e) {
    console.log(`${key.padEnd(22)} ! ${(e as Error).message.slice(0, 90)}`);
  }
}
