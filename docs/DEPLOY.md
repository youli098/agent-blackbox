# Deploying Agent Black Box

The public demo runs on one VPS behind Caddy (TLS) at
**https://blackbox.45-76-111-191.sslip.io**. This file is the reproducible path from a fresh
checkout to that state — the same steps were used for every deploy during the event.

## 0. What runs where

| Process | Port | Supervisor |
|---|---|---|
| `node dist/index.js` (HTTP + SSE + `/mcp`) | 8787 | `systemd` unit `blackbox.service` |
| Caddy (TLS termination, reverse proxy) | 443 | `systemd` unit `caddy` |

Runtime state lives in `BLACKBOX_DATA_DIR` (default `/opt/blackbox/data`):
`audit.jsonl` (append-only log), `anchors.jsonl` (Hedera epochs). **Never delete these on a
redeploy** — they are the product.

## 1. Build

```bash
npm ci
npm run build          # tsc -> dist/ (type check + emit)
npm run build:fast     # esbuild only — use when the machine is low on memory and tsc OOMs
npm test               # 14 tests, no network needed except the audit-proof one
```

## 2. Environment

`/opt/blackbox/.env` (chmod 600, never in git — see `.gitignore`):

```
PORT=8787
BLACKBOX_DATA_DIR=/opt/blackbox/data
BLACKBOX_EPOCH_SIZE=10
TICK_MIN_MS=8000
TICK_MAX_MS=15000
# BLACKBOX_REVIVE_MS is ignored: no auto-resurrection (a retired agent is replaced instead)

# Hedera HCS anchoring (optional; records hash locally without it)
HEDERA_ACCOUNT_ID=0.0.…
HEDERA_PRIVATE_KEY=0x…
HEDERA_TOPIC_ID=0.0.…

# ENS publisher — the AGENT key, not the owner key.
# The owner granted it per-record write rights through ENSv2 EAC;
# scripts/ens-negative.ts proves any other address reverts.
ENS_AGENT_PK=0x…
ENS_NAME=blackboxagent.eth

```

`ENS_AGENT_PK` is deliberately the *agent* key: the server can update its own score but cannot
move the name or change the resolver. That separation is the point of the EAC story.

## 3. Deploy

```bash
# from the repo root
scp -r dist src public package.json package-lock.json root@HOST:/opt/blackbox/
ssh root@HOST 'export PATH=/root/.nvm/versions/node/v22.23.5/bin:$PATH \
  && cd /opt/blackbox && npm install --omit=dev --no-audit --no-fund \
  && systemctl restart blackbox && sleep 5 && systemctl is-active blackbox'
```

The VPS needs Node ≥ 22.19 (viem/undici). The unit pins the nvm path, so `node -v` on the system
Node 18 shell is irrelevant.

## 3.5 Reset semantics

`POST /api/reset` returns **410**: the audit log is append-only and cannot be reset without breaking
subsequent verification. `POST /api/demo/reset-policies` re-issues agent limits and leaves the log
intact. Every demo-facing endpoint (`spawn`, `prune`, `reset-policies`, `live-trade`) is open —
the destructive path simply no longer exists, and `live-trade` is bounded by a 120 s cooldown and a
wallet that holds cents.

## 4. Verify (all three must pass)

```bash
curl -s https://HOST/api/health
# {"ok":true,"running":true,"seq":N}

curl -s https://HOST/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"blackbox_verify_chain","arguments":{}}}'
# → {"ok":true,"count":…,"anchoredEpochs":…,"pendingEpochs":0}

npx tsx scripts/ens-dump.ts
# blackbox:score / blackbox:status 应为实时值；agent-endpoint[mcp] 指向 /mcp
```

If `pendingEpochs > 0`, check `HEDERA_*` in `.env`; anchoring is best-effort and retries on start.

## 5. Rollback

`systemctl stop blackbox` and restore the previous `dist/` directory. The audit log is
append-only and independent of the binary, so a rollback never loses records.

## 6. Why the ENS publisher can fail loudly

`publishEns()` throttles to one write per 90 s and coalesces bursts. A revert (e.g. the agent key
lost its EAC grant) logs `[ens] publish failed` and **does not** block the trading loop — the
records then stay at their last value, which is visible in `ens-dump`.