import { createPublicClient, http, parseAbi } from "viem";
import { sepolia } from "viem/chains";
const RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });

for (const h of [
  "0x0a5598895de0664c126f41d339b64211f48b0b9423721a0908d187b80309a8e3",
  "0x34e951d3c64cc330dbebd62a6bf9d34191057376e8bb3e40851a41a23b1b7aa3",
] as `0x${string}`[]) {
  const r = await pub.getTransactionReceipt({ hash: h });
  console.log(h.slice(0, 12), "status:", r.status, "gasUsed:", r.gasUsed, "logs:", r.logs.length);
}

// 看 grant 交易的 revert 原因（重放一次 eth_call 到那个块）
const PROXY = "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8" as const;
const ABI = parseAbi(["function grantSetterRoles(bytes setter, address account) returns (bool)"]);
try {
  const res = await pub.readContract({
    address: PROXY, abi: ABI, functionName: "grantSetterRoles",
    args: ["0x", "0x6Bf788DD07BE5eCcF03A253dA4f5AC43E9a7A62c"],
    account: "0xC1E0E680Aee4B875408556937dc767aa7cdC0765",
  });
  console.log("re-simulate with empty setter:", res);
} catch (e) {
  console.log("re-simulate error:", (e as Error).message.split("\n")[0].slice(0, 200));
}
