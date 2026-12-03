// Sanity probe: proves the quotes come from live Base mainnet state.
//   npx tsx scripts/probe.ts
import { TOKENS, resolveToken, spotPrice, bestQuote, client } from "../src/market.js";

const usdc = TOKENS.USDC;
const tokens = ["WETH", "AERO", "VIRTUAL", "cbBTC"];

const block = await client.getBlockNumber();
console.log(`base block: ${block}`);

for (const sym of tokens) {
  const t = resolveToken(sym);
  const spot = await spotPrice(t, usdc, 500);
  const notional = 1000; // USD
  const amountIn = spot > 0 ? notional / spot : 0;
  const { best, all } = await bestQuote(t, usdc, amountIn);
  const tiers = all.map((q) => q.status === "ok"
    ? `${q.fee}:${q.price.toFixed(6)}`
    : `${q.fee}:x(${q.error})`).join("  ");
  console.log(`${sym.padEnd(8)} spot=${spot.toFixed(6)}  amountIn=${amountIn.toPrecision(6)}`);
  console.log(`         best=${best ? best.fee + " @" + best.price.toFixed(6) : "none"}   tiers: ${tiers}`);
}
