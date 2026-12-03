#!/usr/bin/env node
// Probe Uniswap v3 on Sepolia: does a WETH/USDC pool exist, is there liquidity, what does a
// 0.001 WETH quote look like, and can our wallet pay for the swap?
import { createPublicClient, http, formatEther, parseAbi } from "viem";
import { sepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "node:fs";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const FACTORY = "0x0227628f3F023bb0B980b67D528571c95c6DaC1c" as const; // Uniswap v3 factory (Sepolia)
const QUOTER = "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3" as const;    // QuoterV2 (Sepolia)
const WETH = "0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9" as const;      // WETH (Sepolia)
const USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" as const;      // USDC (Sepolia)

const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const acct = privateKeyToAccount(JSON.parse(readFileSync(process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json", "utf8")).privateKey);

const factoryAbi = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
const quoterAbi = parseAbi([
  "struct QuoteExactInputSingleParams { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInputSingle(QuoteExactInputSingleParams params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const poolAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() view returns (uint128)",
]);

console.log("wallet:", acct.address, formatEther(await pub.getBalance({ address: acct.address })), "ETH");

for (const fee of [500, 3000, 10000] as const) {
  const pool = await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: "getPool", args: [WETH, USDC, fee] });
  if (!pool || pool === "0x0000000000000000000000000000000000000000") {
    console.log(`fee ${fee}: no pool`);
    continue;
  }
  const [liq, slot] = await Promise.all([
    pub.readContract({ address: pool as `0x${string}`, abi: poolAbi, functionName: "liquidity" }).catch(() => 0n),
    pub.readContract({ address: pool as `0x${string}`, abi: poolAbi, functionName: "slot0" }).catch(() => null),
  ]);
  let quote = "n/a";
  try {
    const r = await pub.simulateContract({
      address: QUOTER, abi: quoterAbi, functionName: "quoteExactInputSingle",
      args: [{ tokenIn: WETH, tokenOut: USDC, amountIn: 10n ** 15n, fee, sqrtPriceLimitX96: 0n }],
      account: acct,
    });
    quote = String(r.result[0]);
  } catch (e) {
    quote = "revert: " + String((e as Error).message).split("\n")[0].slice(0, 60);
  }
  console.log(`fee ${fee}: pool ${pool}  liquidity ${liq}  sqrtP ${slot ? String(slot[0]).slice(0, 12) : "?"}  0.001 WETH -> ${quote} (USDC 6dp)`);
}