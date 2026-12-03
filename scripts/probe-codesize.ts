import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
for (const a of ["0x9BD8a88719068D09ecee662f36C0E3856708366a", "0x115eb53F0c60696633855F90b138178Fb40b2b2C", "0x77F849AcE42bd72216bcC1e7AB193aBB389053B8", "0xDa70306C98E97eCe36F997a21368e53298572991"] as const) {
  const code = await client.getCode({ address: a });
  console.log(a, "code bytes:", code ? (code.length - 2) / 2 : 0);
}