// execute.ts — the one place where an agent actually trades.
//
// Everything else in this repo grades claims. This module makes the claim testable end to end:
// it sends a real Uniswap v3 swap on Sepolia through SwapRouter02, reads what actually arrived,
// and hands that number to the reconciler as `pExec`. The trade is deliberately tiny (0.001 WETH)
// and testnet-only; the point is a real fill, not a position.

import { createPublicClient, createWalletClient, http, parseAbi, parseEther, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { readFileSync } from "node:fs";

export const SEPOLIA = {
  weth: "0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9",
  usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
  router: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
  quoter: "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3",
  factory: "0x0227628f3F023bb0B980b67D528571c95c6DaC1c",
} as const;

const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function deposit() payable",
  "function approve(address,uint256) returns (bool)",
  "function decimals() view returns (uint8)",
]);
const routerAbi = parseAbi([
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable returns (uint256 amountOut)",
]);
const quoterAbi = parseAbi([
  "struct QuoteExactInputSingleParams { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInputSingle(QuoteExactInputSingleParams params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const poolAbi = parseAbi([
  "function getPool(address,address,uint24) view returns (address)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
]);

export interface SepoliaQuote {
  fee: number;
  amountOut: number; // human units of USDC
  price: number;     // USDC per WETH
}

export interface LiveTradeResult {
  txHash: `0x${string}`;
  fee: number;
  amountIn: number;      // WETH
  amountOut: number;     // USDC actually received
  price: number;         // USDC per WETH actually realised
  spotPrice: number;     // slot0 mid price of the same pool
  quotes: SepoliaQuote[];
}

function rpc(): string {
  return process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
}

/**
 * The trader is the AGENT key, never the owner key: the same least-privilege identity that may
 * write its own ENS score also does the trading. The server therefore still holds no key that can
 * move the name.
 */
function walletKey(): `0x${string}` {
  if (process.env.LIVE_TRADER_PK) return process.env.LIVE_TRADER_PK as `0x${string}`;
  if (process.env.ENS_AGENT_PK) return process.env.ENS_AGENT_PK as `0x${string}`;
  const file = process.env.LIVE_TRADER_WALLET ?? process.env.ENS_WALLET_FILE ?? "D:/scratch/hedera-test/sepolia_wallet.json";
  return JSON.parse(readFileSync(file, "utf8")).privateKey as `0x${string}`;
}

/** Slot0 mid price (USDC per WETH) for a given fee tier, or 0 when the pool is missing. */
export async function sepoliaSpot(fee: number): Promise<number> {
  const pub = createPublicClient({ chain: sepolia, transport: http(rpc()) });
  const pool = (await pub.readContract({
    address: SEPOLIA.factory, abi: poolAbi, functionName: "getPool",
    args: [SEPOLIA.weth, SEPOLIA.usdc, fee],
  }).catch(() => "0x0000000000000000000000000000000000000000")) as `0x${string}`;
  if (pool === "0x0000000000000000000000000000000000000000") return 0;
  const [sqrt] = await pub.readContract({ address: pool, abi: poolAbi, functionName: "slot0" }).catch(() => [0n] as never);
  const s = Number(sqrt) / 2 ** 96;
  // token0 = USDC (6dp), token1 = WETH (18dp) on this pool
  const priceToken1InToken0 = s * s * 10 ** (6 - 18);
  return 1 / priceToken1InToken0;
}

/** Quote one fee tier on Sepolia for `wethIn` WETH. */
export async function sepoliaQuote(fee: number, wethIn: number): Promise<SepoliaQuote | null> {
  const pub = createPublicClient({ chain: sepolia, transport: http(rpc()) });
  const amountIn = BigInt(Math.round(wethIn * 1e18));
  try {
    const r = await pub.simulateContract({
      address: SEPOLIA.quoter, abi: quoterAbi, functionName: "quoteExactInputSingle",
      args: [{ tokenIn: SEPOLIA.weth, tokenOut: SEPOLIA.usdc, amountIn, fee, sqrtPriceLimitX96: 0n }],
    });
    const out = Number(r.result[0]) / 1e6;
    if (out <= 0) return null;
    return { fee, amountOut: out, price: out / wethIn };
  } catch {
    return null;
  }
}

/**
 * Execute a real swap of `wethIn` WETH → USDC on Sepolia and return what actually filled.
 * Wraps ETH first if the wallet is short. Throws when no route has liquidity.
 */
export async function executeLiveSwap(wethIn = 0.001, slippageBps = 500): Promise<LiveTradeResult> {
  const acct = privateKeyToAccount(walletKey());
  const pub = createPublicClient({ chain: sepolia, transport: http(rpc()) });
  const wal = createWalletClient({ account: acct, chain: sepolia, transport: http(rpc()) });

  const need = BigInt(Math.round(wethIn * 1e18));
  const have = await pub.readContract({ address: SEPOLIA.weth, abi: erc20, functionName: "balanceOf", args: [acct.address] });
  if (have < need) {
    const hash = await wal.writeContract({ address: SEPOLIA.weth, abi: erc20, functionName: "deposit", value: parseEther("0.01") });
    await pub.waitForTransactionReceipt({ hash });
  }

  const quotes: SepoliaQuote[] = [];
  for (const fee of [100, 500, 3000, 10000]) {
    const q = await sepoliaQuote(fee, wethIn);
    if (q) quotes.push(q);
  }
  if (!quotes.length) throw new Error("no Sepolia fee tier has a route for WETH→USDC");
  quotes.sort((a, b) => b.amountOut - a.amountOut);
  const best = quotes[0]!;

  const approveHash = await wal.writeContract({ address: SEPOLIA.weth, abi: erc20, functionName: "approve", args: [SEPOLIA.router, need] });
  await pub.waitForTransactionReceipt({ hash: approveHash });

  const minOut = BigInt(Math.floor(best.amountOut * 1e6 * (1 - slippageBps / 10_000)));
  const before = await pub.readContract({ address: SEPOLIA.usdc, abi: erc20, functionName: "balanceOf", args: [acct.address] });

  const { request } = await pub.simulateContract({
    address: SEPOLIA.router, abi: routerAbi, functionName: "exactInputSingle", account: acct,
    args: [{
      tokenIn: SEPOLIA.weth, tokenOut: SEPOLIA.usdc, fee: best.fee, recipient: acct.address,
      amountIn: need, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n,
    }],
  });
  const txHash = await wal.writeContract(request);
  const rc = await pub.waitForTransactionReceipt({ hash: txHash });
  if (rc.status !== "success") throw new Error(`swap tx ${txHash} reverted`);

  const after = await pub.readContract({ address: SEPOLIA.usdc, abi: erc20, functionName: "balanceOf", args: [acct.address] });
  const received = Number(after - before) / 1e6;
  if (!(received > 0)) throw new Error("swap succeeded but USDC balance did not move");

  const spot = await sepoliaSpot(best.fee);
  console.log(`[live] ${formatUnits(need, 18)} WETH → ${received} USDC @ fee ${best.fee}  tx ${txHash}`);
  return { txHash, fee: best.fee, amountIn: wethIn, amountOut: received, price: received / wethIn, spotPrice: spot, quotes };
}