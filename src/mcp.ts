// mcp.ts — Model Context Protocol endpoint for Agent Black Box.
//
// Exposes the audit layer over MCP (streamable HTTP, stateless) so any agent —
// or a judge with curl — can ask two questions without trusting our dashboard:
//
//   blackbox_agent_quality(agent)  -> live state, score, verdicts, current limits
//   blackbox_audit_proof(seq)      -> Merkle inclusion proof + Hedera anchor for one record
//   blackbox_verify_chain()        -> recompute the whole hash chain
//
// The ENS record `agent-endpoint[mcp]` on blackboxagent.eth points here, so the
// name resolves to something you can actually call.

import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

import { readAllLines, readAnchors, verifyChain, epochRoot } from "./audit.js";
import { merkleProof, verifyProof } from "./merkle.js";
import type { AgentPolicy } from "./types.js";
import { fleetFromLog, scoreOf, stateOf, type AgentLogState } from "./quality.js";

export interface AgentSnapshot {
  agentId: string;
  ensName: string;
  mode: string;
  token: string;
  policy: AgentPolicy;
  verdicts: Record<string, number>;
  intents: number;
  lastDragBps: number;
}

const normalizeAgent = (raw: string): string =>
  raw.trim().toLowerCase().replace(/\.blackboxagent\.eth$/i, "");

export function qualityOf(a: AgentSnapshot, st?: AgentLogState) {
  // Prefer the immutable log: a restart must not reset anyone's score.
  const ok = st ? st.ok : a.verdicts["ok"] ?? 0;
  const severe = st ? st.severe : a.verdicts["severe"] ?? 0;
  const warn = st ? st.warn : a.verdicts["minor"] ?? a.verdicts["warn"] ?? 0;
  const total = ok + severe + warn;
  const score = st ? scoreOf(st) : ok + severe > 0 ? ok / (ok + severe) : 1;
  const state = stateOf(st, a.policy);
  return {
    agent: a.ensName,
    agentId: a.agentId,
    state,
    mode: a.mode,
    tokenPair: `USDC/${a.token}`,
    qualityScore: Number(score.toFixed(4)),
    reconciliations: total,
    verdicts: { ok, severe, warn },
    intents: a.intents,
    lastClaimedDragBps: a.lastDragBps,
    policy: {
      sizeMultiplier: a.policy.sizeMultiplier,
      strikes: a.policy.strikes,
      suspended: a.policy.suspended,
      suspendedRounds: a.policy.suspendedRounds,
      retired: a.policy.retired,
      updatedAt: a.policy.updatedAt,
    },
    note:
      "score = ok / (ok+severe); records whose claim could not be checked (unverifiable) are " +
      "neither evidence for nor against an agent. Every input is an immutable audit record " +
      "(topic 0.0.11702951). Verify it with blackbox_audit_proof.",
  };
}

export function proofOf(seq: number) {
  const lines = readAllLines();
  const idx = lines.findIndex((l) => l.record.seq === seq);
  if (idx < 0) throw new Error(`record seq ${seq} not found (log has seq 1..${lines.length})`);
  const line = lines[idx];
  const chain = verifyChain();
  const anchors = readAnchors();
  const anchor = anchors.find((a) => seq >= a.firstSeq && seq <= a.lastSeq);

  if (!anchor) {
    return {
      seq,
      leaf: line.hash,
      anchored: false,
      chainIntact: chain.ok,
      chainRoot: chain.root,
      note: "record exists but its epoch has not been anchored yet",
    };
  }

  const epochLines = lines.filter((l) => l.record.seq >= anchor.firstSeq && l.record.seq <= anchor.lastSeq);
  const leafIdx = epochLines.findIndex((l) => l.record.seq === seq);
  const proof = merkleProof(epochLines.map((l) => l.hash), leafIdx);
  const recomputed = epochRoot(epochLines.map((l) => l.hash));

  return {
    seq,
    leaf: line.hash,
    anchored: anchor.status === "anchored",
    epoch: anchor.epoch,
    epochRange: [anchor.firstSeq, anchor.lastSeq],
    anchorRoot: anchor.root,
    recomputedRoot: recomputed,
    rootMatches: recomputed === anchor.root,
    inclusionProof: proof,
    proofValid: verifyProof(line.hash, proof, anchor.root),
    hedera: {
      topicId: anchor.topicId,
      sequenceNumber: anchor.seq,
      consensusTimestamp: anchor.consensusTs,
      hashscan: `https://hashscan.io/testnet/topic/${anchor.topicId}`,
    },
    chainIntact: chain.ok,
    chainRoot: chain.root,
  };
}

function buildServer(getAgents: () => AgentSnapshot[]): McpServer {
  const server = new McpServer(
    { name: "agent-blackbox", version: "1.0.0" },
    {
      instructions:
        "Agent Black Box is an execution audit layer for autonomous trading agents. " +
        "It prices every order intent twice (at the pool the agent chose and at the best pool " +
        "available), records the gap, and anchors the audit log on Hedera HCS. " +
        "Use blackbox_agent_quality to read an agent's live record and blackbox_audit_proof " +
        "to verify any single record against the anchored Merkle root.",
    },
  );

  server.registerTool(
    "blackbox_agent_quality",
    {
      title: "Agent quality record",
      description:
        "Live quality record for an audited agent: state (active/suspended/retired), quality score, " +
        "verdict counts, and current policy limits. Accepts 'agent-01' or 'agent-01.blackboxagent.eth'.",
      inputSchema: {
        agent: z.string().describe("agent id (agent-01) or ENS name (agent-01.blackboxagent.eth)"),
      },
    },
    async ({ agent }) => {
      const key = normalizeAgent(agent);
      const logState = fleetFromLog();
      const hit = getAgents().find(
        (a) => a.agentId.toLowerCase() === key || normalizeAgent(a.ensName) === key,
      );
      if (!hit) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                error: `unknown agent '${agent}'`,
                known: getAgents().map((a) => a.ensName),
              }),
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: JSON.stringify(qualityOf(hit, logState.get(hit.agentId)), null, 2) }] };
    },
  );

  server.registerTool(
    "blackbox_audit_proof",
    {
      title: "Audit inclusion proof",
      description:
        "Merkle inclusion proof for one audit record, its epoch root, and the Hedera HCS anchor " +
        "(topic id, sequence number, consensus timestamp). Verifies locally before returning.",
      inputSchema: { seq: z.number().int().positive().describe("audit record sequence number (1-based)") },
    },
    async ({ seq }) => {
      try {
        const out = proofOf(seq);
        return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }] };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) }],
        };
      }
    },
  );

  server.registerTool(
    "blackbox_verify_chain",
    {
      title: "Verify the whole audit chain",
      description: "Recompute every record hash and the overall root; reports whether the log is intact.",
      inputSchema: {},
    },
    async () => {
      const chain = verifyChain();
      const anchors = readAnchors();
      const out = {
        ...chain,
        records: chain.count,
        anchoredEpochs: anchors.filter((a) => a.status === "anchored").length,
        pendingEpochs: anchors.filter((a) => a.status !== "anchored").length,
        latestAnchor: anchors.at(-1) ?? null,
      };
      return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }] };
    },
  );

  return server;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (!chunks.length) return undefined;
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Returns a raw node:http handler for /mcp (POST = JSON-RPC; GET/DELETE not supported in stateless mode). */
export function createMcpHandler(getAgents: () => AgentSnapshot[]) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json", allow: "POST" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Method not allowed. This MCP endpoint is stateless: POST JSON-RPC only." },
          id: null,
        }),
      );
      return;
    }

    const body = await readJsonBody(req);
    const server = buildServer(getAgents);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      console.error("[mcp]", err instanceof Error ? err.message : err);
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32603, message: err instanceof Error ? err.message : "internal error" },
            id: null,
          }),
        );
      }
    }
  };
}