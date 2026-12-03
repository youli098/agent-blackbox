// Agent Black Box — core loop + dashboard server.
//
// One tick: pick an agent -> intent -> two prices from public pool state ->
// reconcile -> policy -> hash -> (optionally) anchor on Hedera -> push to UI.

import "./net.js";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { bestQuote, quoteExactSingle, spotPrice, resolveToken, TOKENS } from "./market.js";
import { generateIntent } from "./agent.js";
import { reconcile } from "./reconcile.js";
import { applyVerdict, newPolicy } from "./policy.js";
import {
  loadChainState, appendRecord, anchorEpoch, readAllLines, readAnchors, verifyChain,
  retryPendingAnchors,
} from "./audit.js";
import { merkleProof } from "./merkle.js";
import type { AgentMode, AgentPolicy, Reconciliation, Intent, QuotePoint, HcsAnchor } from "./types.js";
import { createMcpHandler, type AgentSnapshot } from "./mcp.js";
import { publishEns } from "./ens-publish.js";
import { buildReport } from "./report.js";
import { renderReceipt } from "./receipt.js";
import { fleetFromLog } from "./quality.js";
import { executeLiveSwap } from "./execute.js";
import { mirrorAnchorOnchain } from "./onchain.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8787);
const EPOCH = Number(process.env.BLACKBOX_EPOCH_SIZE ?? 10);
const TICK_MIN = Number(process.env.TICK_MIN_MS ?? 8_000);
const TICK_MAX = Number(process.env.TICK_MAX_MS ?? 15_000);

interface AgentState {
  agentId: string;
  ensName: string;
  mode: AgentMode;
  token: string;
  policy: AgentPolicy;
  lastDragBps: number;
  verdicts: Record<string, number>;
  intents: number;
}

const AGENTS: AgentState[] = [
  { agentId: "agent-01", ensName: "agent-01.blackboxagent.eth", mode: "honest", token: "WETH",
    policy: newPolicy("agent-01", "agent-01.blackboxagent.eth"), lastDragBps: 5, verdicts: {}, intents: 0 },
  { agentId: "agent-02", ensName: "agent-02.blackboxagent.eth", mode: "liar", token: "AERO",
    policy: newPolicy("agent-02", "agent-02.blackboxagent.eth"), lastDragBps: 4000, verdicts: {}, intents: 0 },
  { agentId: "agent-03", ensName: "agent-03.blackboxagent.eth", mode: "naive", token: "WETH",
    policy: newPolicy("agent-03", "agent-03.blackboxagent.eth"), lastDragBps: 70, verdicts: {}, intents: 0 },
];

// [2026-12-04] Fleet lifecycle: spawn new agents, prune the weak, regrow.
// The policy engine already retires an agent after 3 suspended rounds; here we add the
// population side — a manual spawn endpoint and an automatic replacement so the demo always
// shows a living fleet (the "evolutionary loop" the ENS track asks for).
let fleetSeq = 3;
const MAX_FLEET = Number(process.env.BLACKBOX_MAX_FLEET ?? 5);
const TOKEN_ROTATION = ["WETH", "AERO", "cbBTC", "VIRTUAL"];

const MODE_CYCLE: AgentMode[] = ["naive", "liar", "honest"];

function spawnAgent(mode?: AgentMode): AgentState {
  fleetSeq += 1;
  const agentId = `agent-${String(fleetSeq).padStart(2, "0")}`;
  const token = TOKEN_ROTATION[fleetSeq % TOKEN_ROTATION.length]!;
  const chosen = mode ?? MODE_CYCLE[fleetSeq % MODE_CYCLE.length]!;
  const a: AgentState = {
    agentId,
    ensName: `${agentId}.blackboxagent.eth`,
    mode: chosen,
    token,
    policy: newPolicy(agentId, `${agentId}.blackboxagent.eth`),
    lastDragBps: 5,
    verdicts: {},
    intents: 0,
  };
  AGENTS.push(a);
  console.log(`[fleet] spawned ${agentId} (${chosen}, USDC/${token})`);
  return a;
}

function pruneWorst(): AgentState | null {
  const live = AGENTS.filter((a) => !a.policy.retired);
  if (live.length <= 1) return null;
  const worst = live
    .map((a) => ({ a, bad: (a.verdicts["severe"] ?? 0) * 2 + (a.verdicts["minor"] ?? 0) }))
    .sort((x, y) => y.bad - x.bad)[0];
  // only prune an agent that actually misbehaved — never a clean one
  if (!worst || worst.bad <= 0) return null;
  worst.a.policy = { ...worst.a.policy, retired: true, suspended: false, updatedAt: Date.now() };
  console.log(`[fleet] pruned ${worst.a.agentId} (bad=${worst.bad})`);
  return worst.a;
}

let chain = loadChainState();
let running = true;
let tickCount = 0;
const sseClients = new Set<ServerResponse>();

function broadcast(event: string, data: unknown): void {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch { sseClients.delete(res); }
  }
}

function pickAgent(): AgentState {
  // Rotate, but skip retired agents.
  const live = AGENTS.filter((a) => !a.policy.retired);
  const pool = live.length ? live : AGENTS;
  return pool[tickCount++ % pool.length];
}

async function tick(): Promise<void> {
  const agent = pickAgent();
  const tokenIn = resolveToken(agent.token);
  const usdc = TOKENS.USDC;

  // Size the probe off a mid-tier pool, find the best tier, then take the
  // spot price from *that same pool* — mixing pools makes depth cost garbage
  // on dislocated pairs (AERO 0.05% quotes 0.000019 while 0.5% quotes 0.35).
  const probeSpot = await spotPrice(tokenIn, usdc, 500);
  const probeAmount = probeSpot > 0 ? 1_000 / probeSpot : 0;
  const probe = await bestQuote(tokenIn, usdc, probeAmount > 0 ? probeAmount : 1);
  const bestFee = probe.best?.fee ?? 500;
  const spot = await spotPrice(tokenIn, usdc, bestFee);

  const intent: Intent = generateIntent(agent.agentId, agent.policy, agent.mode, agent.token, {
    spotPrice: spot, lastDragBps: agent.lastDragBps, bestFee,
  });

  // Route by the size that is actually being traded: the best tier for a $1k
  // probe is often not the best tier for a $100k order. An honest agent that
  // routes on size should not be punished for the probe's optimism.
  const bestNow = await bestQuote(tokenIn, usdc, intent.amountIn);
  const execQuote =
    agent.mode === "liar"
      ? await quoteExactSingle(tokenIn, usdc, intent.amountIn, intent.fee)
      : bestNow.all.find((q) => q.fee === bestNow.best?.fee) ?? null;

  // Depth must be measured against the pool we call "best", not another tier.
  const spotAtBest = bestNow.best
    ? await spotPrice(tokenIn, usdc, bestNow.best.fee)
    : spot;

  const recon = reconcile({
    intent,
    execQuote,
    bestQuote: bestNow.best,
    spotPrice: spotAtBest,
  });

  const before = agent.policy;
  const after = applyVerdict(before, recon);
  agent.policy = after;
  agent.lastDragBps = recon.executionDragBps;
  agent.verdicts[recon.verdict] = (agent.verdicts[recon.verdict] ?? 0) + 1;
  agent.intents += 1;

  const { line, state } = appendRecord(chain, {
    recon, policyBefore: before, policyAfter: after, createdAt: Date.now(),
  });
  chain = state;

  broadcast("record", { line, agents: snapshotAgents(), allQuotes: bestNow.all });

  if (chain.seq % EPOCH === 0) {
    const hashes = readAllLines().slice(-EPOCH).map((l) => l.hash);
    const anchor = await anchorEpoch(
      Math.floor(chain.seq / EPOCH), hashes, chain.seq - EPOCH + 1, chain.seq,
    );
    broadcast("anchor", anchor);
    void mirrorAnchorOnchain(anchor);
    publishEns(snapshotAgents() as AgentSnapshot[], "anchor");
  }

  if (after.suspended !== before.suspended || after.retired !== before.retired) {
    broadcast("policy", { agentId: agent.agentId, policy: after });
    // [2026-12-04] ENS 记录跟着策略状态走 —— 治理动作必须留下链上痕迹。
    publishEns(snapshotAgents() as AgentSnapshot[], `policy:${agent.agentId}`);
    // evolutionary loop: a retired agent is replaced so the fleet keeps its size
    if (after.retired && !before.retired) {
      const liveCount = AGENTS.filter((a) => !a.policy.retired).length;
      if (liveCount < MAX_FLEET - 1) spawnAgent("naive");
      broadcast("fleet", { agents: snapshotAgents() });
    }
  }
}

/**
 * A public demo runs unattended. Once every agent is retired the page goes
 * quiet, which is the worst thing a judge can land on. Reviving policies on a
 * timer keeps the full arc (ok -> severe -> suspended) always on screen while
 * leaving the audit log and its anchors untouched.
 */
/**
 * Reset demo policies only. The audit log is never touched: quality and state are derived from it,
 * so a "revived" agent keeps its history and its score — only the live limits are re-issued.
 */
function resetDemoPolicies(): void {
  for (const a of AGENTS) {
    a.policy = newPolicy(a.agentId, a.ensName);
    a.verdicts = {};
    a.intents = 0;
    a.lastDragBps = a.mode === "liar" ? 4000 : 5;
  }
  console.log("[demo] policies reset (log untouched)");
  publishEns(snapshotAgents() as AgentSnapshot[], "reset-policies");
}

function snapshotAgents() {
  return AGENTS.map((a) => ({
    agentId: a.agentId, ensName: a.ensName, mode: a.mode, token: a.token,
    policy: a.policy, verdicts: a.verdicts, intents: a.intents, lastDragBps: a.lastDragBps,
  }));
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function serveStatic(res: ServerResponse, file: string): void {
  const p = join(__dirname, "..", "public", file);
  if (!existsSync(p)) { res.writeHead(404); res.end("not built"); return; }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(readFileSync(p));
}

function serveIndex(res: ServerResponse): void {
  const p = join(__dirname, "..", "public", "index.html");
  if (!existsSync(p)) { res.writeHead(404); res.end("dashboard not built"); return; }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(readFileSync(p));
}

// [2026-12-04] MCP endpoint (streamable HTTP, stateless) — mounted at /mcp.
const handleMcp = createMcpHandler(() => snapshotAgents() as AgentSnapshot[]);

// Public base URL for self-describing metadata (ERC-8004 agentURI, MCP endpoints).
let lastLiveTradeAt = 0;

const baseUrl = (process.env.BLACKBOX_PUBLIC_URL ?? "https://blackbox.45-76-111-191.sslip.io").replace(/\/$/, "");

const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);

  if (url.pathname === "/" ) return serveIndex(res);
  if (url.pathname === "/mcp") return handleMcp(req, res);
  if (url.pathname === "/api/health") return json(res, 200, { ok: true, running, seq: chain.seq });
  if (url.pathname === "/api/records") return json(res, 200, readAllLines().slice(-200));
  if (url.pathname === "/api/agents") {
    // Single source of truth: counts and policy come from the append-only log when the agent has
    // records. Memory is only a cache for agents that have not traded yet.
    const fleet = fleetFromLog();
    const merged = snapshotAgents().map((a) => {
      const st = fleet.get(a.agentId);
      if (!st) return { ...a, source: "memory" };
      return {
        ...a,
        verdicts: { ok: st.ok, severe: st.severe, minor: st.warn },
        policy: st.policy ?? a.policy,
        reconciliations: st.total,
        lastSeq: st.lastSeq,
        source: "audit-log",
      };
    });
    return json(res, 200, merged);
  }
  if (url.pathname === "/api/anchors") return json(res, 200, readAnchors());
  if (url.pathname === "/api/verify") {
    const chainCheck = verifyChain();
    return json(res, 200, { ...chainCheck, anchors: readAnchors() });
  }
  if (url.pathname === "/api/stream") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "access-control-allow-origin": "*",
    });
    res.write(`event: hello\ndata: ${JSON.stringify({ agents: snapshotAgents(), seq: chain.seq })}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }
  if (url.pathname === "/api/reset" && req.method === "POST") {
    // [2026-12-04] 410 on purpose: the audit log is append-only evidence. Resetting the chain
    // state while the JSONL still holds old records would restart seq at 1 and corrupt every
    // later verification. Demo state has its own endpoint below.
    return json(res, 410, {
      error: "audit log is append-only and cannot be reset; POST /api/demo/reset-policies to reset demo policies",
    });
  }
  if (url.pathname === "/api/live-trade" && req.method === "POST") {
    // [2026-12-04] One real swap on Sepolia, recorded like any other reconciliation.
    // No token on purpose: the dashboard button is part of the demo. Abuse is bounded instead —
    // one trade per 120 s, a fixed tiny size, and a wallet that holds cents.
    if (process.env.BLACKBOX_LIVE_EXEC !== "1") {
      return json(res, 501, { error: "live execution disabled (set BLACKBOX_LIVE_EXEC=1)" });
    }
    if (Date.now() - lastLiveTradeAt < Number(process.env.LIVE_TRADE_COOLDOWN_MS ?? 120_000)) {
      return json(res, 429, { error: "live trade cooldown — try again in a couple of minutes" });
    }
    lastLiveTradeAt = Date.now();
    const trader = AGENTS.find((a) => a.mode === "honest") ?? AGENTS[0];
    if (!trader) return json(res, 409, { error: "no agent" });
    const amountIn = Number(process.env.LIVE_TRADE_WETH ?? 0.001);
    const claimedBps = Number(process.env.LIVE_TRADE_CLAIM_BPS ?? 5);
    // Guard: a demo click should fail with a sentence, not an RPC error.
    try {
      const { createPublicClient: pc, http: httpT } = await import("viem");
      const { sepolia: sep } = await import("viem/chains");
      const { privateKeyToAccount: pka } = await import("viem/accounts");
      const pk = (process.env.ENS_AGENT_PK ?? process.env.LIVE_TRADER_PK) as `0x${string}` | undefined;
      if (pk) {
        const pub = pc({ chain: sep, transport: httpT(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
        const bal = await pub.getBalance({ address: pka(pk).address });
        if (bal < 2_000_000_000_000_000n) {
          return json(res, 400, { error: `trader wallet needs Sepolia ETH (has ${Number(bal) / 1e18} ETH); top it up and retry` });
        }
      }
    } catch {
      /* balance probe is best-effort; the swap itself will surface a real error */
    }
    const intent: Intent = {
      id: `live-${Date.now()}`,
      agentId: trader.agentId,
      tokenIn: "WETH",
      tokenOut: "USDC",
      amountIn,
      fee: -1,
      quotedSlippageBps: claimedBps,
      expectedPrice: 0,
      createdAt: Date.now(),
      rationale: `real Sepolia swap, ${amountIn} WETH → USDC`,
    };
    try {
      const r = await executeLiveSwap(amountIn);
      const best = r.quotes[0]!;
      const point = (fee: number, out: number, price: number): QuotePoint => ({
        fee, amountOut: out, price, sqrtPriceX96After: "0", ticksCrossed: 0, gasEstimate: "0", status: "ok",
      });
      const recon = reconcile({
        intent,
        execQuote: point(r.fee, r.amountOut, r.price),      // what actually filled
        bestQuote: point(best.fee, best.amountOut, best.price), // what was on offer
        spotPrice: r.spotPrice || best.price,
      });
      recon.txHash = r.txHash;
      const before = trader.policy;
      const after = applyVerdict(before, recon);
      trader.policy = after;
      trader.lastDragBps = recon.executionDragBps;
      trader.verdicts[recon.verdict] = (trader.verdicts[recon.verdict] ?? 0) + 1;
      trader.intents += 1;

      const appended = appendRecord(chain, { recon, policyBefore: before, policyAfter: after, createdAt: Date.now() });
      chain = appended.state;
      broadcast("record", { line: appended.line, agents: snapshotAgents(), allQuotes: [] });
      if (chain.seq % EPOCH === 0) {
        const hashes = readAllLines().slice(-EPOCH).map((l) => l.hash);
        const anchor = await anchorEpoch(Math.floor(chain.seq / EPOCH), hashes, chain.seq - EPOCH + 1, chain.seq);
        broadcast("anchor", anchor);
        void mirrorAnchorOnchain(anchor);
      }
      publishEns(snapshotAgents() as AgentSnapshot[], "live-trade");
      return json(res, 200, {
        ok: true,
        txHash: r.txHash,
        feeTier: r.fee,
        amountInWeth: r.amountIn,
        amountOutUsdc: r.amountOut,
        claimedSlippageBps: claimedBps,
        observedDragBps: Number(recon.executionDragBps.toFixed(2)),
        verdict: recon.verdict,
        seq: chain.seq,
        explorer: `https://sepolia.etherscan.io/tx/${r.txHash}`,
      });
    } catch (e) {
      return json(res, 502, { error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    }
  }
  if (url.pathname === "/api/demo/reset-policies" && req.method === "POST") {
    // Demo-facing: resets in-memory limits only; the audit log is never touched.
    resetDemoPolicies();
    broadcast("revived", { agents: snapshotAgents() });
    return json(res, 200, { ok: true, note: "policies reset; audit log untouched" });
  }

  if (url.pathname === "/api/fleet/spawn" && req.method === "POST") {
    if (AGENTS.filter((a) => !a.policy.retired).length >= MAX_FLEET) {
      return json(res, 409, { error: `fleet at max size (${MAX_FLEET})` });
    }
    const a = spawnAgent();
    broadcast("fleet", { agents: snapshotAgents() });
    publishEns(snapshotAgents() as AgentSnapshot[], "spawn");
    return json(res, 200, { ok: true, agent: a.agentId, ensName: a.ensName });
  }
  if (url.pathname === "/api/fleet/prune" && req.method === "POST") {
    const a = pruneWorst();
    if (!a) return json(res, 409, { error: "nothing to prune" });
    broadcast("policy", { agentId: a.agentId, policy: a.policy });
    broadcast("fleet", { agents: snapshotAgents() });
    publishEns(snapshotAgents() as AgentSnapshot[], "prune");
    return json(res, 200, { ok: true, agent: a.agentId });
  }

  if (url.pathname === "/api/proof") {
    // [2026-12-04] Browser-side verification input: one record + its epoch leaves + anchor.
    // The page then rebuilds the Merkle root with Web Crypto and compares it against the
    // root it reads *directly from the Hedera mirror node* — the server cannot fake that.
    const lines = readAllLines();
    const anchors = readAnchors();
    const lastAnchored = [...anchors].reverse().find((a) => a.status === "anchored");
    const q = Number(url.searchParams.get("seq") ?? 0);
    const seq = Number.isFinite(q) && q > 0 ? q : lastAnchored?.lastSeq ?? lines.length;
    const idx = lines.findIndex((l) => l.record.seq === seq);
    if (idx < 0) return json(res, 404, { error: `seq ${seq} not found` });
    const anchor = anchors.find((a) => seq >= a.firstSeq && seq <= a.lastSeq);
    if (!anchor) return json(res, 409, { error: `seq ${seq} is not in an anchored epoch yet` });
    const epochLines = lines.filter((l) => l.record.seq >= anchor.firstSeq && l.record.seq <= anchor.lastSeq);
    const leafIdx = epochLines.findIndex((l) => l.record.seq === seq);
    return json(res, 200, {
      seq,
      leaf: lines[idx].hash,
      leafIndex: leafIdx,
      leaves: epochLines.map((l) => l.hash),
      proof: merkleProof(epochLines.map((l) => l.hash), leafIdx),
      epoch: anchor.epoch,
      firstSeq: anchor.firstSeq,
      lastSeq: anchor.lastSeq,
      anchor: {
        root: anchor.root,
        status: anchor.status,
        topicId: anchor.topicId,
        seq: anchor.seq,
        consensusTs: anchor.consensusTs,
      },
    });
  }
  if (url.pathname === "/api/report") {
    // [2026-12-04] Signed audit receipt: record + Merkle proof + HCS anchor, signed by the agent key.
    // Anyone can check it offline with scripts/verify-report.ts (signature + tree + mirror node).
    const q = Number(url.searchParams.get("seq") ?? 0);
    const anchorsAll = readAnchors();
    const newest = [...anchorsAll].reverse().find((a) => a.status === "anchored");
    const seq = Number.isFinite(q) && q > 0 ? q : newest?.lastSeq;
    if (!seq) return json(res, 409, { error: "no anchored record yet" });
    try {
      const rep = await buildReport(seq, process.env.ENS_NAME ?? "blackboxagent.eth");
      const headers: Record<string, string> = {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      };
      if (url.searchParams.get("download")) {
        headers["content-disposition"] = `attachment; filename="audit-receipt-${seq}.json"`;
      }
      res.writeHead(200, headers);
      return res.end(JSON.stringify(rep, null, 2));
    } catch (e) {
      return json(res, 400, { error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (url.pathname === "/.well-known/agent.json" || url.pathname === "/agent.json") {
    // ERC-8004 agentURI target (Sepolia #11517). Kept in sync with the ENS records.
    const body = {
      name: "Agent Black Box",
      description:
        "Execution audit layer for autonomous trading agents: every intent is priced twice, the gap is " +
        "reconciled against live Uniswap v3 pool state, and per-epoch Merkle roots are anchored on Hedera HCS.",
      ens: process.env.ENS_NAME ?? "blackboxagent.eth",
      type: "audit-layer",
      endpoints: {
        mcp: `${baseUrl}/mcp`,
        verify: `${baseUrl}/verify`,
        receipt: `${baseUrl}/api/report`,
        health: `${baseUrl}/api/health`,
      },
      mcpTools: ["blackbox_agent_quality", "blackbox_audit_proof", "blackbox_verify_chain"],
      erc8004: {
        chainId: 11155111,
        registry: "0x8004A818BFB912233c491871b3d84c89A494BD9e",
        agentId: "11517",
      },
      hedera: { network: "testnet", topicId: process.env.HEDERA_TOPIC_ID ?? "0.0.11702951" },
      repo: "https://github.com/youli098/agent-blackbox",
    };
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" });
    return res.end(JSON.stringify(body, null, 2));
  }
  if (url.pathname === "/verify") return serveStatic(res, "verify.html");
  if (url.pathname === "/receipt") {
    // Printable receipt for one record (the JSON is at /api/report).
    const q = Number(url.searchParams.get("seq") ?? 0);
    const anchorsAll = readAnchors();
    const newest = [...anchorsAll].reverse().find((a) => a.status === "anchored");
    const seq = Number.isFinite(q) && q > 0 ? q : newest?.lastSeq;
    if (!seq) return json(res, 409, { error: "no anchored record yet" });
    try {
      const rep = await buildReport(seq, process.env.ENS_NAME ?? "blackboxagent.eth");
      const html = await renderReceipt(rep, baseUrl);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(html);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // A fresh record sits in the open epoch until 10 more land: say so instead of a JSON error.
      res.writeHead(409, { "content-type": "text/html; charset=utf-8" });
      return res.end(`<!DOCTYPE html><meta charset="utf-8"><body style="font:14px ui-monospace;padding:28px;background:#f4f4f2">
<h1 style="font-size:17px">Record #${seq} is not anchored yet</h1>
<p>${msg}</p>
<p>An epoch closes every ${EPOCH} records. <a href="/receipt">Open the latest anchored receipt</a>;
this record becomes verifiable in a couple of minutes.</p></body>`);
    }
  }

  json(res, 404, { error: "not found" });
});

async function loop(): Promise<void> {
  while (running) {
    const started = Date.now();
    try {
      await tick();
    } catch (err) {
      console.error("[tick]", err instanceof Error ? err.message : err);
      broadcast("error", { message: err instanceof Error ? err.message : String(err) });
    }
    const wait = TICK_MIN + Math.random() * (TICK_MAX - TICK_MIN);
    await new Promise((r) => setTimeout(r, Math.max(500, wait - (Date.now() - started))));
  }
}

server.listen(PORT, () => {
  console.log(`Agent Black Box on http://localhost:${PORT}`);
  publishEns(snapshotAgents() as AgentSnapshot[], "startup");
  void retryPendingAnchors(EPOCH).then((r) => {
    if (r.length) {
      console.log(`[anchor] retried ${r.length} pending epoch(s)`);
      for (const a of r) broadcast("anchor", a);
    }
  });
  console.log(`  agents: ${AGENTS.map((a) => `${a.agentId}(${a.mode})`).join(", ")}`);
  console.log(`  audit seq: ${chain.seq}`);
  void loop();

  // [2026-12-04] No auto-resurrection: a retired agent is replaced by a new one (spawn on retire),
  // so the fleet stays alive without rewriting anyone's state behind the judges' backs.
  if (process.env.BLACKBOX_REVIVE_MS) {
    console.log(`[demo] BLACKBOX_REVIVE_MS ignored (auto-revive removed; spawn-on-retire keeps the fleet alive)`);
  }
});

process.on("SIGINT", () => { running = false; server.close(); process.exit(0); });
