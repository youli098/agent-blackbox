// receipt.ts — a printable audit receipt.
//
// The JSON receipt is for machines; this page is for a human on the other side of a trade
// (or a judge) who wants one sheet of paper: what the agent claimed, what it actually paid, the
// Merkle root, the Hedera coordinates, and a QR code that opens the browser verifier.

import QRCode from "qrcode";
import type { SignedReport } from "./report-payload.js";

const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

function short(h: string, n = 20): string {
  return h.length > n * 2 ? `${h.slice(0, n)}…${h.slice(-8)}` : h;
}

export async function renderReceipt(r: SignedReport, baseUrl: string): Promise<string> {
  const verifyUrl = `${baseUrl}/verify?seq=${r.record.seq}`;
  const qr = await QRCode.toDataURL(verifyUrl, { margin: 1, width: 220, errorCorrectionLevel: "M" });
  const rec = r.record.reconciliation as Record<string, unknown> | null;
  const drag = rec && typeof rec["executionDragBps"] === "number" ? (rec["executionDragBps"] as number) : null;
  const depth = rec && typeof rec["depthCostBps"] === "number" ? (rec["depthCostBps"] as number) : null;
  const claimed = rec && typeof rec["quotedSlippageBps"] === "number" ? (rec["quotedSlippageBps"] as number) : null;
  const txHash = rec && typeof rec["txHash"] === "string" ? (rec["txHash"] as string) : null;
  const verdict = String(r.record.verdict ?? "unknown");
  const verdictClass = verdict === "ok" ? "ok" : verdict === "severe" || verdict === "liar" ? "bad" : "warn";

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Audit receipt #${r.record.seq} — Agent Black Box</title>
<style>
  :root{--ink:#111;--dim:#666;--line:#d8d8d8;--ok:#0a7d4f;--bad:#b3261e;--warn:#8a5a00}
  *{box-sizing:border-box}
  body{margin:0;padding:28px;background:#f4f4f2;color:var(--ink);font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
  .sheet{max-width:760px;margin:0 auto;background:#fff;border:1px solid var(--line);padding:28px}
  h1{font-size:17px;margin:0 0 2px;letter-spacing:.2px}
  .sub{color:var(--dim);margin-bottom:18px}
  table{width:100%;border-collapse:collapse;margin:10px 0}
  td{padding:4px 0;vertical-align:top}
  td:first-child{color:var(--dim);width:190px}
  .mono{word-break:break-all;font-size:12px}
  a{color:#0a4fa0}
  .big{font-size:15px}
  .ok{color:var(--ok)} .bad{color:var(--bad)} .warn{color:var(--warn)}
  .stamp{display:inline-block;border:2px solid currentColor;border-radius:4px;padding:2px 8px;font-weight:700;letter-spacing:1px;text-transform:uppercase}
  .row{display:flex;gap:18px;align-items:flex-start}
  .qr{flex:0 0 220px;text-align:center}
  .qr img{width:220px;height:220px;border:1px solid var(--line)}
  .note{color:var(--dim);font-size:11px;margin-top:6px}
  hr{border:0;border-top:1px solid var(--line);margin:16px 0}
  @media print{body{background:#fff;padding:0}.sheet{border:0}}
  /* Phone: single column, QR below the facts, nothing clipped. */
  @media (max-width: 640px){
    body{padding:10px}
    .sheet{padding:16px}
    .row{flex-direction:column}
    .qr{flex:none;width:100%;margin-top:16px}
    .qr img{width:180px;height:180px}
    td:first-child{width:116px}
    .mono{font-size:11px}
    .big{font-size:14px}
  }
</style></head>
<body><div class="sheet">
  <h1>Agent Black Box — audit receipt</h1>
  <div class="sub">record #${r.record.seq} · epoch ${r.epoch.index} · ${esc(r.agent.name)} · generated ${esc(r.generatedAt)}</div>

  <div class="row">
    <div style="flex:1">
      <table>
        <tr><td>verdict</td><td><span class="stamp ${verdictClass}">${esc(verdict)}</span></td></tr>
        <tr><td>claimed slippage</td><td class="big">${claimed === null ? "—" : claimed.toFixed(1) + " bps"}</td></tr>
        <tr><td>observed execution drag</td><td class="big ${drag !== null && drag > 30 ? "bad" : "ok"}">${drag === null ? "—" : drag.toFixed(1) + " bps"}</td></tr>
        <tr><td>depth cost (not punished)</td><td>${depth === null ? "—" : depth.toFixed(1) + " bps"}</td></tr>
        <tr><td>on-chain fill</td><td class="mono">${txHash ? `<a href="https://sepolia.etherscan.io/tx/${txHash}">${short(txHash, 12)}</a>` : "<span class=note>simulated intent (no tx)</span>"}</td></tr>
        <tr><td>record hash</td><td class="mono">${short(r.record.hash)}</td></tr>
        <tr><td>merkle root</td><td class="mono">${short(r.epoch.root)}</td></tr>
        <tr><td>hedera topic</td><td class="mono">${esc(r.anchor.topicId)} · message ${esc(r.anchor.sequenceNumber ?? "—")}</td></tr>
        <tr><td>consensus time</td><td>${esc(r.anchor.consensusTs ?? "—")}</td></tr>
        <tr><td>signed by</td><td class="mono">${esc(r.anchor.signature?.signer ?? "—")} <span class="note">(agent key, at anchor time)</span></td></tr>
      </table>
    </div>
    <div class="qr">
      <img src="${qr}" alt="verify QR">
      <div class="note">scan to rebuild the<br>Merkle root in your browser</div>
    </div>
  </div>

  <hr>
  <div class="note">
    This sheet is a human-readable rendering of <span class="mono">/api/report?seq=${r.record.seq}</span>.
    It is not the evidence: the evidence is the Hedera message and the signature above. Verify with
    <span class="mono">npx tsx scripts/verify-report.ts receipt.json --mirror</span>, or scan the code.
    Printed copy alone proves nothing — anyone can render a PDF.
  </div>
</div></body></html>`;
}