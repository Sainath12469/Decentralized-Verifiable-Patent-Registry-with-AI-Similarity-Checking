import React, { useState } from "react";
import { ethers } from "ethers";
import { api, getErrorMessage, DEMO_PAO_KEY } from "../api";

/** Demo-only control panel. Rendered strictly when /config reports demoMode: true. */
export default function DemoPanel({ onDataChanged, onOpenVerify }) {
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState([]);
  const [quickIds, setQuickIds] = useState({});

  function push(line) {
    setLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${line}`]);
  }

  async function paoHeaders() {
    const { data } = await api.post("/auth/login", {
      email: "pao@patentoffice.test",
      password: "PaoPass#123",
    });
    return { Authorization: `Bearer ${data.token}` };
  }

  async function paoSignAndSend(headers, appId, decisionType) {
    const wallet = new ethers.Wallet(DEMO_PAO_KEY);
    const { data: dp } = await api.get(`/pao/applications/${appId}/decision-payload`, {
      headers,
      params: { decisionType },
    });
    const signature = await wallet.signMessage(ethers.getBytes(dp.digest));
    const endpoint = decisionType === "APPROVE" ? "approval" : "decision";
    const { data } = await api.post(
      `/pao/applications/${appId}/${endpoint}`,
      { payload: dp.payload, signature },
      { headers }
    );
    return data;
  }

  async function handleReset() {
    setBusy(true);
    setLogs([]);
    setQuickIds({});
    try {
      push("Resetting DB, uploads, and deploying fresh PatentRegistry...");
      const { data } = await api.post("/demo/reset", { loadSample: false });
      push(`Done! New contract: ${data.contractAddress}`);
      if (onDataChanged) onDataChanged();
    } catch (err) {
      push(`ERROR: ${getErrorMessage(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadSample() {
    setBusy(true);
    try {
      push("Loading 11 sample patents as SUBMITTED applications...");
      const { data } = await api.post("/demo/load-sample", {});
      push(`Loaded: ${Object.entries(data.applications).map(([k, v]) => `${k}=${v}`).join(", ")}`);
      setQuickIds(data.applications);
      if (onDataChanged) onDataChanged();
    } catch (err) {
      push(`ERROR: ${getErrorMessage(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function runCaseI() {
    setBusy(true);
    setLogs([]);
    try {
      push("=== CASE I: Older-filed patent (P1, Jan 10) reviewed AFTER P2 (Jan 12) ===");
      const reset = await api.post("/demo/reset", { loadSample: true });
      const ids = reset.data.sample;
      setQuickIds(ids);
      const headers = await paoHeaders();
      push(`Reset & loaded samples. P1=${ids.P1} (Jan 10), P2=${ids.P2} (Jan 12)`);

      const r2 = await api.post(
        `/pao/applications/${ids.P2}/initial-review`,
        { outcome: "COMPLETE" },
        { headers }
      );
      push(`1. Reviewed P2 first -> route=${r2.data.route}`);
      await paoSignAndSend(headers, ids.P2, "APPROVE");
      push(`2. PAO signed APPROVE for P2 -> APPROVED_PAO_SIGNED`);

      const r1 = await api.post(
        `/pao/applications/${ids.P1}/initial-review`,
        { outcome: "COMPLETE" },
        { headers }
      );
      push(
        `3. Reviewed P1 (older!) -> route=${r1.data.route} (score=${r1.data.similarityScore.toFixed(4)}) -> P1 APPROVED_FILING_PRIORITY, P2 flagged PENDING_CONFLICT_REVIEW`
      );

      const dec = await paoSignAndSend(headers, ids.P2, "OVERLAP_PROVED");
      push(
        `4. PAO signed OVERLAP_PROVED for P2 -> P2 ${dec.application.chainStatus}, supersededBy=${dec.application.supersededBy}`
      );
      const h = await api.get(`/patents/${ids.P2}/history`);
      push(`5. P2 append-only history: [${h.data.history.map((e) => e.status).join(" -> ")}]`);
      if (onDataChanged) onDataChanged();
    } catch (err) {
      push(`ERROR: ${getErrorMessage(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function runCaseII() {
    setBusy(true);
    setLogs([]);
    try {
      push("=== CASE II: Later-filed patent (Q2, Jan 12) reviewed AFTER Q1 (Jan 10) ===");
      const reset = await api.post("/demo/reset", { loadSample: true });
      const ids = reset.data.sample;
      setQuickIds(ids);
      const headers = await paoHeaders();
      push(`Reset & loaded samples. Q1=${ids.Q1} (Jan 10), Q2=${ids.Q2} (Jan 12)`);

      const r1 = await api.post(
        `/pao/applications/${ids.Q1}/initial-review`,
        { outcome: "COMPLETE" },
        { headers }
      );
      push(`1. Reviewed Q1 first -> route=${r1.data.route}`);
      await paoSignAndSend(headers, ids.Q1, "APPROVE");
      push(`2. PAO signed APPROVE for Q1 -> APPROVED_PAO_SIGNED`);

      const r2 = await api.post(
        `/pao/applications/${ids.Q2}/initial-review`,
        { outcome: "COMPLETE" },
        { headers }
      );
      push(
        `3. Reviewed Q2 (later!) -> route=${r2.data.route} (score=${r2.data.similarityScore.toFixed(4)}) -> Q2 PENDING_CONFLICT_REVIEW, Q1 untouched`
      );

      const dec = await paoSignAndSend(headers, ids.Q2, "OVERLAP_PROVED");
      push(
        `4. PAO signed OVERLAP_PROVED for Q2 -> Q2 ${dec.application.chainStatus}, supersededBy=${dec.application.supersededBy}`
      );
      if (onDataChanged) onDataChanged();
    } catch (err) {
      push(`ERROR: ${getErrorMessage(err)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="demo-panel">
      <div className="row-between" style={{ marginBottom: 10 }}>
        <div>
          <span className="demo-tag">Demo Only</span>
          <strong>Quick Scenario Panel</strong>
          <span className="muted small" style={{ marginLeft: 8 }}>
            (Uses public Hardhat test keys &amp; resets the local chain)
          </span>
        </div>
      </div>

      <div className="row-wrap gap-sm">
        <button type="button" className="btn" disabled={busy} onClick={handleReset}>
          Reset everything
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={handleLoadSample}>
          Load sample patents
        </button>
        <button type="button" className="btn btn-warning" disabled={busy} onClick={runCaseI}>
          Run scenario Case I
        </button>
        <button type="button" className="btn btn-warning" disabled={busy} onClick={runCaseII}>
          Run scenario Case II
        </button>
      </div>

      {Object.keys(quickIds).length > 0 && (
        <div className="row-wrap gap-sm small" style={{ marginTop: 10 }}>
          <span className="muted">Inspect in Public Verify:</span>
          {["P1", "P2", "Q1", "Q2", "P3"].filter((k) => quickIds[k]).map((k) => (
            <button
              key={k}
              type="button"
              className="btn btn-sm"
              onClick={() => onOpenVerify(quickIds[k])}
            >
              {k} ({quickIds[k]})
            </button>
          ))}
        </div>
      )}

      {logs.length > 0 && <div className="log-box">{logs.join("\n")}</div>}
    </div>
  );
}
