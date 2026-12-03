#!/usr/bin/env node
// One real trade on Sepolia: wrap a little ETH into WETH, then swap a slice through
// Uniswap v3 SwapRouter02. Prints the tx hashes and the actual fill — the numbers our audit
// layer is supposed to reconcile.
import { createPublicClient, createWalletClient, http, parseAbi, parseEther, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";

const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const WETH = "0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9" as const;
const USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" as const;
const ROUTER = "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E" as const; // SwapRouter02 (Sepolia)
const QUOTER = "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3" as const;

const acct = privateKeyToAccount(JSON.parse(readFileSync(process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json", "utf8")).privateKey);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wal = createWalletClient({ account: acct, chain: sepolia, transport: http(RPC) });

const wethAbi = parseAbi([
  "function deposit() payable",
  "function approve(address,uint256) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
]);
const routerAbi = parseAbi([
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable returns (uint256 amountOut)",
]);
const quoterAbi = parseAbi([
  "struct QuoteExactInputSingleParams { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInputSingle(QuoteExactInputSingleParams params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const usdcAbi = parseAbi(["function balanceOf(address) view returns (uint256)"]);

const code = await pub.getCode({ address: ROUTER });
console.log("router code bytes:", code ? (code.length - 2) / 2 : 0, "wallet:", acct.address);

// 1) wrap 0.01 ETH
const wrapHash = await wal.writeContract({ address: WETH, abi: wethAbi, functionName: "deposit", value: parseEther("0.01") });
await pub.waitForTransactionReceipt({ hash: wrapHash });
const wethBal = await pub.readContract({ address: WETH, abi: wethAbi, functionName: "balanceOf", args: [acct.address] });
console.log(`wrap tx ${wrapHash}  WETH balance ${formatUnits(wethBal, 18)}`);

// 2) quote all fee tiers for 0.001 WETH, keep the best non-zero
const amountIn = 10n ** 15n;
const quotes: Array<{ fee: number; out: bigint }> = [];
for (const fee of [100, 500, 3000, 10000] as const) {
  try {
    const r = await pub.simulateContract({
      address: QUOTER, abi: quoterAbi, functionName: "quoteExactInputSingle",
      args: [{ tokenIn: WETH, tokenOut: USDC, amountIn, fee, sqrtPriceLimitX96: 0n }], account: acct,
    });
    if (r.result[0] > 0n) quotes.push({ fee, out: r.result[0] });
    console.log(`quote fee ${fee}: ${r.result[0]} (USDC 6dp)`);
  } catch (e) {
    console.log(`quote fee ${fee}: no route`);
  }
}
if (!quotes.length) { console.error("no route with liquidity"); process.exit(2); }
quotes.sort((a, b) => (b.out > a.out ? 1 : -1));
const best = quotes[0]!;
console.log(`best route: fee ${best.fee}, out ${best.out} (${formatUnits(best.out, 6)} USDC)`);

// 3) approve + swap
const approveHash = await wal.writeContract({ address: WETH, abi: wethAbi, functionName: "approve", args: [ROUTER, amountIn] });
await pub.waitForTransactionReceipt({ hash: approveHash });
console.log("approve tx", approveHash);

const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
const minOut = (best.out * 950n) / 1000n; // 5% slippage guard, deliberately loose for a testnet pool
try {
  const { request, result } = await pub.simulateContract({
    address: ROUTER, abi: routerAbi, functionName: "exactInputSingle", account: acct,
    args: [{ tokenIn: WETH, tokenOut: USDC, fee: best.fee, recipient: acct.address, amountIn, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n }],
  });
  const hash = await wal.writeContract(request);
  const rc = await pub.waitForTransactionReceipt({ hash });
  const usdc = await pub.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [acct.address] });
  console.log(`swap tx ${hash} status ${rc.status} gas ${rc.gasUsed}`);
  console.log(`simulated out ${result}, USDC balance now ${formatUnits(usdc, 6)}`);
  console.log(`deadline (unused) ${deadline}`);
} catch (e: any) {
  console.error("swap reverted:", String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 200));
  process.exit(3);
}