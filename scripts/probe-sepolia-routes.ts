#!/usr/bin/env node
// Which Sepolia route can we actually trade? Check balances and quote both directions.
import { createPublicClient, http, parseAbi, formatUnits } from "viem";
import { sepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "node:fs";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const FACTORY = "0x0227628f3F023bb0B980b67D528571c95c6DaC1c" as const;
const QUOTER = "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3" as const;
const WETH = "0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9" as const;
const USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" as const;
const DAI = "0xFF34B3d4Aee8ddCd6F9AFFFB6Fe49bD371b8a357" as const;

const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const acct = privateKeyToAccount(JSON.parse(readFileSync(process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json", "utf8")).privateKey);

const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)"]);
const factoryAbi = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
const quoterAbi = parseAbi([
  "struct QuoteExactInputSingleParams { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInputSingle(QuoteExactInputSingleParams params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

for (const [name, addr, dec] of [["WETH", WETH, 18], ["USDC", USDC, 6], ["DAI", DAI, 18]] as const) {
  const bal = await pub.readContract({ address: addr, abi: erc20, functionName: "balanceOf", args: [acct.address] }).catch(() => 0n);
  console.log(`${name}: ${formatUnits(bal, dec)}`);
}

const pairs: Array<[string, `0x${string}`, `0x${string}`, bigint]> = [
  ["USDC→WETH", USDC, WETH, 10n ** 7n],      // 10 USDC (6dp)
  ["DAI→WETH", DAI, WETH, 10n ** 18n],        // 1 DAI
  ["WETH→USDC", WETH, USDC, 10n ** 15n],      // 0.001 WETH
  ["WETH→DAI", WETH, DAI, 10n ** 15n],
];

for (const [label, tin, tout, amount] of pairs) {
  for (const fee of [100, 500, 3000, 10000] as const) {
    const pool = await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: "getPool", args: [tin, tout, fee] });
    if (!pool || pool === "0x0000000000000000000000000000000000000000") continue;
    try {
      const r = await pub.simulateContract({
        address: QUOTER, abi: quoterAbi, functionName: "quoteExactInputSingle",
        args: [{ tokenIn: tin, tokenOut: tout, amountIn: amount, fee, sqrtPriceLimitX96: 0n }], account: acct,
      });
      if (r.result[0] > 0n) console.log(`${label} fee ${fee}: pool ${pool} -> ${r.result[0]}`);
    } catch {
      /* no route */
    }
  }
}