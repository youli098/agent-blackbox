// Probe: find the resolver for a name and simulate a setText call without sending.
import { createPublicClient, http, parseAbi, keccak256, toHex } from "viem";
import { sepolia } from "viem/chains";

const RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const REGISTRY = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4" as const;
const name = process.argv[2] ?? "blackboxagent.eth";

const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });

function namehash(n: string): `0x${string}` {
  let node = ("0x" + "00".repeat(32)) as `0x${string}`;
  for (const label of n.replace(/\.$/, "").split(".").reverse()) {
    const lh = keccak256(toHex(label));
    node = keccak256(("0x" + node.slice(2) + lh.slice(2)) as `0x${string}`);
  }
  return node;
}
function dnsEncode(n: string): `0x${string}` {
  let out = "0x";
  for (const label of n.replace(/\.$/, "").split(".")) {
    const b = Buffer.from(label, "utf8");
    out += b.length.toString(16).padStart(2, "0") + b.toString("hex");
  }
  return (out + "00") as `0x${string}`;
}

const node = namehash(name);
console.log("node:", node);
console.log("dns :", dnsEncode(name));

try {
  const resolver = await pub.readContract({
    address: REGISTRY,
    abi: parseAbi(["function resolver(bytes32 node) view returns (address)"]),
    functionName: "resolver",
    args: [node],
  });
  console.log("resolver:", resolver);
} catch (e) {
  console.log("registry read failed:", (e as Error).message.slice(0, 160));
}
