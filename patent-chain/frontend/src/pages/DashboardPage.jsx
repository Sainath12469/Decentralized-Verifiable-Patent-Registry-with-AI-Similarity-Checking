import React, { useEffect, useState, useCallback } from "react";
import { api, getErrorMessage, formatDate, shortHash } from "../api";
import StatusBadge from "../components/StatusBadge";
import HistoryTimeline from "../components/HistoryTimeline";

function ResubmitForm({ app, onDone }) {
  const [title, setTitle] = useState(app.title);
  const [abstract, setAbstract] = useState(app.abstract);
  const [description, setDescription] = useState(app.description);
  const [claims, setClaims] = useState(app.claims);
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!file) {
      setError("Please attach a corrected PDF or TXT document.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("title", title);
      fd.append("abstract", abstract);
      fd.append("description", description);
      fd.append("claims", claims);
      fd.append("document", file);
      await api.put(`/applications/${app.applicationId}/resubmit`, fd);
      onDone(`Resubmitted ${app.applicationId}. Its original filing timestamp was preserved.`);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card-subtle" onSubmit={submit}>
      <h4>Resubmit Corrected Application ({app.applicationId})</h4>
      <p className="muted small">
        Original filing timestamp <strong>{formatDate(app.filingTimestamp)}</strong> stays locked.
        Uploading a new document recomputes its SHA-256 hash.
      </p>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="field">
        <label>Title</label>
        <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
      </div>
      <div className="field">
        <label>Abstract</label>
        <textarea value={abstract} onChange={(e) => setAbstract(e.target.value)} required />
      </div>
      <div className="field">
        <label>Description</label>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} required />
      </div>
      <div className="field">
        <label>Claims</label>
        <textarea value={claims} onChange={(e) => setClaims(e.target.value)} required />
      </div>
      <div className="field">
        <label>Corrected Document (PDF or TXT)</label>
        <input type="file" accept=".pdf,.txt" onChange={(e) => setFile(e.target.files[0] || null)} required />
      </div>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? "Resubmitting..." : "Submit Correction"}
      </button>
    </form>
  );
}

export default function DashboardPage({ user, onOpenVerify }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState({});
  const [histories, setHistories] = useState({});
  const [resubmitting, setResubmitting] = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/applications?limit=100");
      setItems(data.items || []);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function toggleHistory(appId) {
    const next = !expanded[appId];
    setExpanded((p) => ({ ...p, [appId]: next }));
    if (next && !histories[appId]) {
      try {
        const { data } = await api.get(`/applications/${appId}/history`);
        setHistories((p) => ({ ...p, [appId]: data.history }));
      } catch {
        setHistories((p) => ({ ...p, [appId]: [] }));
      }
    }
  }

  async function downloadDoc(appId, name) {
    try {
      const res = await api.get(`/applications/${appId}/document`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = name || `${appId}.txt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  return (
    <div>
      <div className="row-between" style={{ marginBottom: 14 }}>
        <div>
          <h1>My Patent Applications</h1>
          <p className="muted small" style={{ margin: 0 }}>
            Signed in as <strong>{user.name}</strong> ({user.role}
            {user.organisationName ? ` · ${user.organisationName}` : ""})
          </p>
        </div>
        <button type="button" className="btn" onClick={load}>
          Refresh
        </button>
      </div>

      {notice && <div className="alert alert-success">{notice}</div>}
      {error && <div className="alert alert-error">{error}</div>}
      {loading && <div className="card">Loading applications...</div>}

      {!loading && items.length === 0 && (
        <div className="card">
          <p className="muted">No applications yet. Submit a patent (or load sample data from the Demo Panel).</p>
        </div>
      )}

      {items.map((app) => (
        <div className="card" key={app.applicationId}>
          <div className="row-between">
            <div>
              <div className="row-wrap gap-sm">
                <h3 style={{ margin: 0 }}>
                  <code>{app.applicationId}</code> — {app.title}
                </h3>
                {app.sampleKey && <span className="pill">Sample: {app.sampleKey}</span>}
              </div>
              <div className="row-wrap gap-sm" style={{ marginTop: 6 }}>
                <StatusBadge status={app.chainStatus} />
                <StatusBadge status={app.workflowState} />
                <span className="pill">{app.applicationType}</span>
                {app.coApplicants && app.coApplicants.length > 0 && (
                  <span className="small muted">Co-applicants: {app.coApplicants.join(", ")}</span>
                )}
              </div>
            </div>
            <div className="row-wrap gap-sm">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => downloadDoc(app.applicationId, app.documentName)}
              >
                Download Doc
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => toggleHistory(app.applicationId)}
              >
                {expanded[app.applicationId] ? "Hide History" : "On-Chain History"}
              </button>
              {app.chainStatus !== "SUBMITTED" && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => onOpenVerify(app.applicationId)}
                >
                  Public Verify
                </button>
              )}
            </div>
          </div>

          <div className="meta-grid small">
            <div>
              <span className="muted">Filed: </span>
              <strong>{formatDate(app.filingTimestamp)}</strong>
            </div>
            <div>
              <span className="muted">SHA-256 hash: </span>
              <code title={app.documentHash}>{shortHash(app.documentHash)}</code>
            </div>
            <div>
              <span className="muted">AI Similarity Score: </span>
              <strong>
                {app.similarityScore !== null && app.similarityScore !== undefined
                  ? app.similarityScore.toFixed(4)
                  : "Not evaluated"}
              </strong>
            </div>
            {app.conflictsWith && (
              <div>
                <span className="muted">Conflicts with: </span>
                <code>{app.conflictsWith}</code>
              </div>
            )}
            {app.supersededBy && (
              <div>
                <span className="muted">Superseded by: </span>
                <code style={{ color: "#b91c1c" }}>{app.supersededBy}</code>
              </div>
            )}
          </div>

          {app.remarks && (
            <div className="alert alert-warning" style={{ marginTop: 12, marginBottom: 0 }}>
              <strong>PAO Remarks:</strong> {app.remarks}
            </div>
          )}

          {app.txHashes && app.txHashes.length > 0 && (
            <div className="card-subtle small">
              <strong>Blockchain Transactions</strong>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {app.txHashes.map((t, i) => (
                  <li key={i}>
                    <strong>{t.label}</strong>: <code title={t.hash}>{shortHash(t.hash, 12, 8)}</code>
                    {t.gasUsed ? ` · ${t.gasUsed.toLocaleString()} gas` : ""}
                    {t.latencyMs !== undefined ? ` · ${t.latencyMs} ms` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {expanded[app.applicationId] && (
            <div className="card-subtle">
              <h4>Append-Only On-Chain History</h4>
              <HistoryTimeline history={histories[app.applicationId]} />
            </div>
          )}

          {app.workflowState === "RETURNED_FOR_CORRECTION" && (
            <div style={{ marginTop: 12 }}>
              <button
                type="button"
                className="btn btn-warning btn-sm"
                onClick={() =>
                  setResubmitting((p) => ({ ...p, [app.applicationId]: !p[app.applicationId] }))
                }
              >
                {resubmitting[app.applicationId] ? "Cancel Resubmit" : "Resubmit Corrected Application"}
              </button>
              {resubmitting[app.applicationId] && (
                <ResubmitForm
                  app={app}
                  onDone={(msg) => {
                    setNotice(msg);
                    setResubmitting((p) => ({ ...p, [app.applicationId]: false }));
                    load();
                  }}
                />
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
