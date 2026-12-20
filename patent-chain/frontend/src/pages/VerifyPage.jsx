import React, { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage, formatDate } from "../api";
import StatusBadge from "../components/StatusBadge";
import HistoryTimeline from "../components/HistoryTimeline";

export default function VerifyPage({ initialId = "" }) {
  const [appId, setAppId] = useState(initialId);
  const [patent, setPatent] = useState(null);
  const [verifyInfo, setVerifyInfo] = useState(null);
  const [history, setHistory] = useState([]);
  const [lookupError, setLookupError] = useState("");
  const [busy, setBusy] = useState(false);

  const [docAppId, setDocAppId] = useState(initialId);
  const [docFile, setDocFile] = useState(null);
  const [docResult, setDocResult] = useState(null);
  const [docError, setDocError] = useState("");
  const [docBusy, setDocBusy] = useState(false);

  const lookup = useCallback(async (id) => {
    const clean = (id || "").trim();
    if (!clean) return;
    setBusy(true);
    setLookupError("");
    setPatent(null);
    setVerifyInfo(null);
    setHistory([]);
    try {
      const vRes = await api.get(`/patents/${clean}/verify`);
      setVerifyInfo(vRes.data);
      if (vRes.data.status !== "NONE") {
        const [pRes, hRes] = await Promise.all([
          api.get(`/patents/${clean}`),
          api.get(`/patents/${clean}/history`),
        ]);
        setPatent(pRes.data.patent);
        setHistory(hRes.data.history || []);
      }
      setDocAppId(clean);
    } catch (err) {
      setLookupError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (initialId) {
      setAppId(initialId);
      setDocAppId(initialId);
      lookup(initialId);
    }
  }, [initialId, lookup]);

  async function checkDocument(e) {
    e.preventDefault();
    setDocError("");
    setDocResult(null);
    if (!docAppId.trim() || !docFile) {
      setDocError("Provide both an Application ID and a document file.");
      return;
    }
    setDocBusy(true);
    try {
      const fd = new FormData();
      fd.append("applicationId", docAppId.trim());
      fd.append("file", docFile);
      const { data } = await api.post("/patents/verify-document", fd);
      setDocResult(data);
    } catch (err) {
      setDocError(getErrorMessage(err));
    } finally {
      setDocBusy(false);
    }
  }

  return (
    <div>
      <h1>Public Patent Verification</h1>
      <p className="muted small">
        No login required. All verification reads go directly to the local blockchain smart contract (source of truth).
      </p>

      <div className="card">
        <h3>1. Verify Patent Status &amp; On-Chain History</h3>
        <form
          className="row-wrap gap-sm"
          onSubmit={(e) => {
            e.preventDefault();
            lookup(appId);
          }}
        >
          <input
            type="text"
            style={{ maxWidth: 320 }}
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            placeholder="e.g. PAT-2026-0001"
          />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Checking chain..." : "Verify on Blockchain"}
          </button>
        </form>

        {lookupError && <div className="alert alert-error" style={{ marginTop: 12 }}>{lookupError}</div>}

        {verifyInfo && (
          <div style={{ marginTop: 16 }}>
            <div
              className={`verify-banner ${
                verifyInfo.valid
                  ? "verify-valid"
                  : verifyInfo.status === "PENDING_CONFLICT_REVIEW"
                  ? "verify-pending"
                  : "verify-invalid"
              }`}
            >
              <div className="row-between">
                <span>
                  {verifyInfo.valid
                    ? `VALID PATENT — ${verifyInfo.applicationId}`
                    : `NOT VALID — ${verifyInfo.applicationId}`}
                </span>
                <StatusBadge status={verifyInfo.status} />
              </div>
            </div>

            {patent && (
              <>
                <div className="meta-grid small" style={{ marginBottom: 16 }}>
                  <div>
                    <span className="muted">Filing timestamp: </span>
                    <strong>{formatDate(patent.filingDate)}</strong>
                  </div>
                  <div>
                    <span className="muted">Owner address: </span>
                    <code>{patent.owner}</code>
                  </div>
                  <div style={{ gridColumn: "1 / -1" }}>
                    <span className="muted">On-chain SHA-256 hash: </span>
                    <code>{patent.docHash}</code>
                  </div>
                  {patent.conflictsWith && (
                    <div>
                      <span className="muted">Conflicts with: </span>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          setAppId(patent.conflictsWith);
                          lookup(patent.conflictsWith);
                        }}
                      >
                        <code>{patent.conflictsWith}</code>
                      </button>
                    </div>
                  )}
                  {patent.supersededBy && (
                    <div>
                      <span className="muted">Superseded by: </span>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          setAppId(patent.supersededBy);
                          lookup(patent.supersededBy);
                        }}
                      >
                        <code>{patent.supersededBy}</code>
                      </button>
                    </div>
                  )}
                </div>

                <h4>Append-Only On-Chain History ({history.length} {history.length === 1 ? "entry" : "entries"})</h4>
                <HistoryTimeline history={history} />
              </>
            )}
          </div>
        )}
      </div>

      <div className="card">
        <h3>2. Verify Document Integrity (Tamper Detection)</h3>
        <p className="muted small">
          Upload any file to compute its SHA-256 hash and compare it against the hash stored on the blockchain. Even a 1-character change produces a completely different hash.
        </p>
        {docError && <div className="alert alert-error">{docError}</div>}
        <form onSubmit={checkDocument}>
          <div className="grid-2">
            <div className="field">
              <label>Application ID</label>
              <input
                type="text"
                required
                value={docAppId}
                onChange={(e) => setDocAppId(e.target.value)}
                placeholder="PAT-2026-0001"
              />
            </div>
            <div className="field">
              <label>Document File to Check</label>
              <input
                type="file"
                required
                onChange={(e) => setDocFile(e.target.files[0] || null)}
              />
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={docBusy}>
            {docBusy ? "Hashing & comparing..." : "Compare Against On-Chain Hash"}
          </button>
        </form>

        {docResult && (
          <div
            className={`verify-banner ${docResult.match ? "verify-valid" : "verify-invalid"}`}
            style={{ marginTop: 16 }}
          >
            <div style={{ fontSize: "1.05rem", marginBottom: 8 }}>
              {docResult.match
                ? "MATCH — Document is identical to the on-chain record"
                : "MISMATCH — Document has been altered or does not match"}
            </div>
            <div className="small" style={{ fontWeight: 400 }}>
              <div>
                <strong>Computed hash:</strong> <code>{docResult.computedHash}</code>
              </div>
              <div style={{ marginTop: 4 }}>
                <strong>On-chain hash:</strong> <code>{docResult.onChainHash}</code>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
