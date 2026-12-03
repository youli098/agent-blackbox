// Real market data. Everything here is eth_call against public Uniswap v3
// state on Base — no API key, no simulation, no assumptions about depth.

import "./net.js";
import { createPublicClient, http, fallback, type PublicClient } from "viem";
import { base } from "viem/chains";
import type { QuotePoint } from "./types.js";

export interface TokenInfo {
  symbol: string;
  address: `0x${string}`;
  decimals: number;
}

export const TOKENS: Record<string, TokenInfo> = {
  USDC:    { symbol: "USDC",    address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 },
  WETH:    { symbol: "WETH",    address: "0x4200000000000000000000000000000000000006", decimals: 18 },
  AERO:    { symbol: "AERO",    address: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", decimals: 18 },
  VIRTUAL: { symbol: "VIRTUAL", address: "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b", decimals: 18 },
  cbBTC:   { symbol: "cbBTC",   address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", decimals: 8 },
};

export const FEE_TIERS = [100, 500, 3000, 10000] as const;

const QUOTER_V2 = "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a" as const;
const V3_FACTORY = "0x33128a8fC17869897dcE68Ed026d694621f6FDfD" as const;

const QUOTER_ABI = [
  {
    // QuoterV2 takes a STRUCT, not five flat args (selector 0xc6a5026a).
    // Sending five args reverts every time — the first word is read as an offset.
    name: "quoteExactInputSingle",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "tokenIn", type: "address" },
          { name: "tokenOut", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "fee", type: "uint24" },
          { name: "sqrtPriceLimitX96", type: "uint160" },
        ],
      },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96After", type: "uint160" },
      { name: "initializedTicksCrossed", type: "uint32" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const;

const FACTORY_ABI = [
  {
    name: "getPool",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "tokenA", type: "address" },
      { name: "tokenB", type: "address" },
      { name: "fee", type: "uint24" },
    ],
    outputs: [{ name: "pool", type: "address" }],
  },
] as const;

const POOL_ABI = [
  {
    name: "slot0",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "sqrtPriceX96", type: "uint160" },
      { name: "tick", type: "int24" },
      { name: "observationIndex", type: "uint16" },
      { name: "observationCardinality", type: "uint16" },
      { name: "observationCardinalityNext", type: "uint16" },
      { name: "feeProtocol", type: "uint8" },
      { name: "unlocked", type: "bool" },
    ],
  },
] as const;

const RPC_URL = process.env.BASE_RPC_URL ?? "https://mainnet.base.org";

export const client: PublicClient = createPublicClient({
  chain: base,
  transport: fallback([
    http(RPC_URL, { timeout: 8_000, retryCount: 1 }),
    http("https://base.llamarpc.com", { timeout: 8_000, retryCount: 1 }),
    http("https://base-rpc.publicnode.com", { timeout: 8_000, retryCount: 1 }),
  ]),
}) as PublicClient;

const quoteCache = new Map<string, { at: number; value: QuotePoint }>();
const CACHE_MS = 30_000;

function toRaw(amount: number, decimals: number): bigint {
  // Avoid float drift: string-shift instead of multiplying by 10**decimals.
  const [int, frac = ""] = amount.toString().split(".");
  const padded = (frac + "0".repeat(decimals)).slice(0, decimals);
  return BigInt(int + padded);
}

function fromRaw(raw: bigint, decimals: number): number {
  return Number(raw) / 10 ** decimals;
}

/** Quote one fee tier. `unavailable` is information, not a bad price. */
export async function quoteExactSingle(
  tokenIn: TokenInfo,
  tokenOut: TokenInfo,
  amountIn: number,
  fee: number,
): Promise<QuotePoint> {
  const key = `${tokenIn.symbol}>${tokenOut.symbol}:${amountIn}:${fee}`;
  const hit = quoteCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const empty: QuotePoint = {
    fee, amountOut: 0, price: 0, sqrtPriceX96After: "0",
    ticksCrossed: 0, gasEstimate: "0", status: "unavailable",
  };

  try {
    const res = (await client.readContract({
      address: QUOTER_V2,
      abi: QUOTER_ABI,
      functionName: "quoteExactInputSingle",
      args: [{
        tokenIn: tokenIn.address,
        tokenOut: tokenOut.address,
        amountIn: toRaw(amountIn, tokenIn.decimals),
        fee,
        sqrtPriceLimitX96: 0n,
      }],
    })) as readonly [bigint, bigint, number, bigint];

    const [amountOut, sqrtAfter, ticks, gas] = res;
    if (amountOut === 0n) {
      const v = { ...empty, error: "zero output (no liquidity)" };
      quoteCache.set(key, { at: Date.now(), value: v });
      return v;
    }
    const humanOut = fromRaw(amountOut, tokenOut.decimals);
    const value: QuotePoint = {
      fee,
      amountOut: humanOut,
      price: humanOut / amountIn,
      sqrtPriceX96After: sqrtAfter.toString(),
      ticksCrossed: Number(ticks),
      gasEstimate: gas.toString(),
      status: "ok",
    };
    quoteCache.set(key, { at: Date.now(), value });
    return value;
  } catch (err) {
    const msg = err instanceof Error ? err.message.split("\n")[0] : String(err);
    const v = { ...empty, error: msg.slice(0, 160) };
    quoteCache.set(key, { at: Date.now(), value: v });
    return v;
  }
}

export async function bestQuote(
  tokenIn: TokenInfo,
  tokenOut: TokenInfo,
  amountIn: number,
  fees: readonly number[] = FEE_TIERS,
): Promise<{ best: QuotePoint | null; all: QuotePoint[] }> {
  const all = await Promise.all(fees.map((f) => quoteExactSingle(tokenIn, tokenOut, amountIn, f)));
  const ok = all.filter((q) => q.status === "ok");
  const best = ok.length ? ok.reduce((a, b) => (a.amountOut >= b.amountOut ? a : b)) : null;
  return { best, all };
}

/**
 * Mid price from slot0, NOT from a 1-unit quote.
 * A small quote loses precision (1 USDC -> WETH returns ~6 significant digits)
 * and can round to zero on high-priced assets.
 */
export async function spotPrice(tokenIn: TokenInfo, tokenOut: TokenInfo, fee: number): Promise<number> {
  try {
    const pool = (await client.readContract({
      address: V3_FACTORY,
      abi: FACTORY_ABI,
      functionName: "getPool",
      args: [tokenIn.address, tokenOut.address, fee],
    })) as `0x${string}`;
    if (!pool || pool === "0x0000000000000000000000000000000000000000") return 0;

    const slot0 = (await client.readContract({
      address: pool, abi: POOL_ABI, functionName: "slot0",
    })) as readonly [bigint, number, number, number, number, number, boolean];

    const sqrtPriceX96 = slot0[0];
    // (sqrtP / 2^96)^2 = raw token1 per raw token0. Float maths on purpose:
    // BigInt division truncates small pools to zero (cbBTC), and the display
    // needs ~7 significant digits, not 18.
    const sq = Number(sqrtPriceX96) / 2 ** 96;
    const token0IsIn = tokenIn.address.toLowerCase() < tokenOut.address.toLowerCase();
    const [dec0, dec1] = token0IsIn
      ? [tokenIn.decimals, tokenOut.decimals]
      : [tokenOut.decimals, tokenIn.decimals];
    const priceToken1PerToken0 = sq * sq * 10 ** (dec0 - dec1);

    return token0IsIn ? priceToken1PerToken0 : 1 / priceToken1PerToken0;
  } catch {
    return 0;
  }
}

export function resolveToken(symbol: string): TokenInfo {
  const t = TOKENS[symbol];
  if (!t) throw new Error(`unknown token ${symbol}`);
  return t;
}
