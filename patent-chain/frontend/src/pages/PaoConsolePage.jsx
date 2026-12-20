import React, { useCallback, useEffect, useState } from "react";
import { ethers } from "ethers";
import { api, getErrorMessage, formatDate, shortHash, DEMO_PAO_KEY, DEMO_WRONG_KEY } from "../api";
import StatusBadge from "../components/StatusBadge";

export default function PaoConsolePage({ config, onOpenVerify, refreshKey }) {
  const [tab, setTab] = useState("initial");
  const [initialQueue, setInitialQueue] = useState([]);
  const [approvalQueue, setApprovalQueue] = useState([]);
  const [conflictQueue, setConflictQueue] = useState([]);
  const [conflicts, setConflicts] = useState({});
  const [audit, setAudit] = useState([]);
  const [remarksMap, setRemarksMap] = useState({});
  const [signMode, setSignMode] = useState(config && config.demoMode ? "demo" : "metamask");
  const [demoKey, setDemoKey] = useState(config && config.demoMode ? DEMO_PAO_KEY : "");
  const [message, setMessage] = useState(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");

  const loadAll = useCallback(async () => {
    setError("");
    try {
      const [qInit, qAppr, qConf, cList, auditRes] = await Promise.all([
        api.get("/pao/queue?type=initial"),
        api.get("/pao/queue?type=approval"),
        api.get("/pao/queue?type=conflict"),
        api.get("/conflicts"),
        api.get("/pao/audit/failed-decisions"),
      ]);
      setInitialQueue(qInit.data.items || []);
      setApprovalQueue(qAppr.data.items || []);
      setConflictQueue(qConf.data.items || []);
      const cmap = {};
      for (const c of cList.data.items || []) cmap[c.id] = c;
      setConflicts(cmap);
      setAudit(auditRes.data.items || []);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshKey]);

  async function signDigest(digest, overrideKey = null) {
    if (overrideKey) {
      const w = new ethers.Wallet(overrideKey);
      return w.signMessage(ethers.getBytes(digest));
    }
    if (signMode === "metamask") {
      if (!window.ethereum) {
        throw new Error("MetaMask is not detected in this browser. Switch to Demo wallet mode or install MetaMask.");
      }
      const provider = new ethers.BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      return signer.signMessage(ethers.getBytes(digest));
    }
    if (!demoKey.trim()) throw new Error("Enter the PAO private key to sign.");
    const wallet = new ethers.Wallet(demoKey.trim());
    return wallet.signMessage(ethers.getBytes(digest));
  }

  async function doInitialReview(appId, outcome) {
    setError("");
    setMessage(null);
    setBusyId(appId);
    try {
      const remarks = (remarksMap[appId] || "").trim();
      const { data } = await api.post(`/pao/applications/${appId}/initial-review`, {
        outcome,
        remarks: remarks || undefined,
      });
      if (outcome === "INCOMPLETE") {
        setMessage({
          type: "warning",
          text: `${appId} returned for correction (${remarks}).`,
        });
      } else {
        const extra = data.conflictWith ? ` · conflict with ${data.conflictWith}` : "";
        setMessage({
          type: data.route === "NORMAL" ? "success" : "info",
          text: `${appId} initial review COMPLETE → route: ${data.route} (score: ${(data.similarityScore ?? 0).toFixed(4)}${extra})`,
        });
      }
      await loadAll();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyId("");
    }
  }

  async function doSignedDecision(appId, decisionType, { wrongKey = false } = {}) {
    setError("");
    setMessage(null);
    setBusyId(appId);
    try {
      const { data: dp } = await api.get(`/pao/applications/${appId}/decision-payload`, {
        params: { decisionType },
      });
      const signature = await signDigest(dp.digest, wrongKey ? DEMO_WRONG_KEY : null);
      const endpoint = decisionType === "APPROVE" ? "approval" : "decision";
      const { data } = await api.post(`/pao/applications/${appId}/${endpoint}`, {
        payload: dp.payload,
        signature,
      });
      setMessage({
        type: "success",
        text: `${appId} signed (${decisionType}) → on-chain status: ${data.application.chainStatus}. Tx: ${shortHash(data.transactionHash)}`,
      });
      await loadAll();
    } catch (err) {
      setError(getErrorMessage(err));
      // Reload audit log so rejected attempts show immediately
      await loadAll();
    } finally {
      setBusyId("");
    }
  }

  return (
    <div>
      <div className="row-between" style={{ marginBottom: 12 }}>
        <div>
          <h1>PAO Console</h1>
          <p className="muted small" style={{ margin: 0 }}>
            AI similarity scores only route applications. Humans decide; the contract verifies your signature.
          </p>
        </div>
        <button type="button" className="btn" onClick={loadAll}>
          Refresh Queues
        </button>
      </div>

      {/* Signing mode card */}
      <div className="card">
        <div className="row-between">
          <div>
            <strong>Signing Mode</strong>
            <div className="muted small">
              Authorized PAO address: <code>{config ? config.paoAddress : "—"}</code>
            </div>
          </div>
          <div className="row-wrap gap-sm">
            <label className="row-wrap gap-sm small" style={{ cursor: "pointer" }}>
              <input
                type="radio"
                name="signMode"
                checked={signMode === "metamask"}
                onChange={() => setSignMode("metamask")}
              />
              MetaMask (BrowserProvider)
            </label>
            {config && config.demoMode && (
              <label className="row-wrap gap-sm small" style={{ cursor: "pointer" }}>
                <input
                  type="radio"
                  name="signMode"
                  checked={signMode === "demo"}
                  onChange={() => setSignMode("demo")}
                />
                <span className="demo-tag">Demo Only</span>
                Demo wallet
              </label>
            )}
          </div>
        </div>
        {signMode === "demo" && config && config.demoMode && (
          <div className="field" style={{ marginTop: 10, marginBottom: 0 }}>
            <label className="small">
              PAO Local Test Key (public Hardhat account #1 — local chain only)
            </label>
            <input
              type="text"
              value={demoKey}
              onChange={(e) => setDemoKey(e.target.value)}
              placeholder="0x..."
            />
          </div>
        )}
      </div>

      {message && <div className={`alert alert-${message.type}`}>{message.text}</div>}
      {error && <div className="alert alert-error">{error}</div>}

      <div className="tabs">
        <button type="button" className={`tab ${tab === "initial" ? "active" : ""}`} onClick={() => setTab("initial")}>
          Initial Review ({initialQueue.length})
        </button>
        <button type="button" className={`tab ${tab === "approval" ? "active" : ""}`} onClick={() => setTab("approval")}>
          Approval Queue ({approvalQueue.length})
        </button>
        <button type="button" className={`tab ${tab === "conflict" ? "active" : ""}`} onClick={() => setTab("conflict")}>
          Conflict Review ({conflictQueue.length})
        </button>
        <button type="button" className={`tab ${tab === "audit" ? "active" : ""}`} onClick={() => setTab("audit")}>
          Failed Decisions Audit ({audit.length})
        </button>
      </div>

      {/* Tab 1: Initial review */}
      {tab === "initial" && (
        <div>
          {initialQueue.length === 0 && <div className="card muted">No applications waiting for initial review.</div>}
          {initialQueue.map((app) => (
            <div className="card" key={app.applicationId}>
              <div className="row-between">
                <div className="row-wrap gap-sm">
                  <h3 style={{ margin: 0 }}>
                    <code>{app.applicationId}</code> — {app.title}
                  </h3>
                  {app.sampleKey && <span className="pill">Sample: {app.sampleKey}</span>}
                  <span className="pill">{app.applicationType}</span>
                </div>
                <span className="small muted">Filed: {formatDate(app.filingTimestamp)}</span>
              </div>
              <p className="small" style={{ marginTop: 8 }}>
                <strong>Abstract:</strong> {app.abstract}
              </p>
              <p className="small muted">
                <strong>Claims:</strong> {app.claims}
              </p>
              <div className="field">
                <label className="small">Remarks (required when returning for correction)</label>
                <input
                  type="text"
                  value={remarksMap[app.applicationId] || ""}
                  onChange={(e) => setRemarksMap((p) => ({ ...p, [app.applicationId]: e.target.value }))}
                  placeholder="Optional on Complete; required on Return"
                />
              </div>
              <div className="row-wrap gap-sm">
                <button
                  type="button"
                  className="btn btn-success"
                  disabled={busyId === app.applicationId}
                  onClick={() => doInitialReview(app.applicationId, "COMPLETE")}
                >
                  Complete &amp; Run Similarity Check
                </button>
                <button
                  type="button"
                  className="btn btn-warning"
                  disabled={busyId === app.applicationId}
                  onClick={() => doInitialReview(app.applicationId, "INCOMPLETE")}
                >
                  Return for Correction
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab 2: Approval queue */}
      {tab === "approval" && (
        <div>
          {approvalQueue.length === 0 && <div className="card muted">No applications awaiting PAO approval.</div>}
          {approvalQueue.map((app) => (
            <div className="card" key={app.applicationId}>
              <div className="row-between">
                <div className="row-wrap gap-sm">
                  <h3 style={{ margin: 0 }}>
                    <code>{app.applicationId}</code> — {app.title}
                  </h3>
                  {app.sampleKey && <span className="pill">Sample: {app.sampleKey}</span>}
                  <StatusBadge status={app.workflowState} />
                </div>
                <span className="small muted">
                  Filed: {formatDate(app.filingTimestamp)} · Score:{" "}
                  <strong>{app.similarityScore !== null ? app.similarityScore.toFixed(4) : "0.0000"}</strong>
                </span>
              </div>
              <p className="small" style={{ marginTop: 8 }}>
                <strong>Claims:</strong> {app.claims}
              </p>
              <div className="small muted" style={{ marginBottom: 10 }}>
                Document hash: <code>{app.documentHash}</code>
              </div>
              <div className="row-wrap gap-sm">
                <button
                  type="button"
                  className="btn btn-success"
                  disabled={busyId === app.applicationId}
                  onClick={() => doSignedDecision(app.applicationId, "APPROVE")}
                >
                  Sign &amp; Approve (APPROVE)
                </button>
                {config && config.demoMode && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={busyId === app.applicationId}
                    onClick={() => doSignedDecision(app.applicationId, "APPROVE", { wrongKey: true })}
                  >
                    Demo: Sign with WRONG key
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab 3: Conflict review */}
      {tab === "conflict" && (
        <div>
          {conflictQueue.length === 0 && <div className="card muted">No conflicts awaiting PAO decision.</div>}
          {conflictQueue.map((app) => {
            const c = conflicts[app.applicationId];
            return (
              <div className="card" key={app.applicationId}>
                <div className="row-between" style={{ marginBottom: 12 }}>
                  <div className="row-wrap gap-sm">
                    <h3 style={{ margin: 0 }}>
                      Conflict Review: <code>{app.applicationId}</code>
                    </h3>
                    <StatusBadge status={app.chainStatus} />
                  </div>
                  <div className="row-wrap gap-sm">
                    {c && c.similarityScore !== null && (
                      <span className="pill">
                        Similarity: {c.similarityScore.toFixed(4)}
                      </span>
                    )}
                    {c && c.claimOverlap !== null && (
                      <span className="pill">
                        Claim Overlap: {c.claimOverlap.toFixed(4)}
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onOpenVerify(app.applicationId)}
                    >
                      Verify Chain Record
                    </button>
                  </div>
                </div>

                {c ? (
                  <div className="grid-2" style={{ marginBottom: 14 }}>
                    <div className="compare-box compare-older">
                      <div className="row-between" style={{ marginBottom: 6 }}>
                        <span className="badge badge-green">OLDER — FILING PRIORITY</span>
                        <code className="small">{c.older.applicationId}</code>
                      </div>
                      <h4 style={{ marginBottom: 4 }}>{c.older.title}</h4>
                      <div className="small muted" style={{ marginBottom: 6 }}>
                        Filed: <strong>{formatDate(c.older.filingTimestamp)}</strong>
                      </div>
                      <StatusBadge status={c.older.chainStatus} />
                      <p className="small" style={{ marginTop: 8 }}>
                        <strong>Claims:</strong> {c.older.claims}
                      </p>
                    </div>
                    <div className="compare-box compare-later">
                      <div className="row-between" style={{ marginBottom: 6 }}>
                        <span className="badge badge-amber">LATER — UNDER REVIEW</span>
                        <code className="small">{c.later.applicationId}</code>
                      </div>
                      <h4 style={{ marginBottom: 4 }}>{c.later.title}</h4>
                      <div className="small muted" style={{ marginBottom: 6 }}>
                        Filed: <strong>{formatDate(c.later.filingTimestamp)}</strong>
                      </div>
                      <StatusBadge status={c.later.chainStatus} />
                      <p className="small" style={{ marginTop: 8 }}>
                        <strong>Claims:</strong> {c.later.claims}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="small muted">Conflicts with: <code>{app.conflictsWith}</code></p>
                )}

                <div className="row-wrap gap-sm">
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busyId === app.applicationId}
                    onClick={() => doSignedDecision(app.applicationId, "OVERLAP_PROVED")}
                  >
                    Overlap Proved (Mark Later INVALID)
                  </button>
                  <button
                    type="button"
                    className="btn btn-success"
                    disabled={busyId === app.applicationId}
                    onClick={() => doSignedDecision(app.applicationId, "SIMILAR_NOT_SAME")}
                  >
                    Similar, Not Same (Approve Similar)
                  </button>
                  {config && config.demoMode && (
                    <button
                      type="button"
                      className="btn btn-warning btn-sm"
                      disabled={busyId === app.applicationId}
                      onClick={() =>
                        doSignedDecision(app.applicationId, "OVERLAP_PROVED", { wrongKey: true })
                      }
                    >
                      Demo: Sign with WRONG key
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Tab 4: Audit log */}
      {tab === "audit" && (
        <div className="card">
          <h3>Failed Decisions Audit Log</h3>
          <p className="muted small">
            Every rejected PAO signature or invalid payload is logged here. Zero blockchain transactions are sent for failed attempts.
          </p>
          {audit.length === 0 ? (
            <p className="muted">No rejected decisions recorded.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Application</th>
                    <th>Error Code</th>
                    <th>Message</th>
                    <th>Signature</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((row) => (
                    <tr key={row.id}>
                      <td className="small">{formatDate(row.createdAt)}</td>
                      <td><code>{row.applicationId || "—"}</code></td>
                      <td><span className="badge badge-red">{row.code}</span></td>
                      <td className="small">{row.message}</td>
                      <td><code className="small">{shortHash(row.signature, 10, 6)}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
