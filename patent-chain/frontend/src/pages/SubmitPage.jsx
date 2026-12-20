import React, { useState } from "react";
import { api, getErrorMessage } from "../api";

export default function SubmitPage({ user, config, onSubmitted }) {
  const [title, setTitle] = useState("");
  const [abstract, setAbstract] = useState("");
  const [description, setDescription] = useState("");
  const [claims, setClaims] = useState("");
  const [isJoint, setIsJoint] = useState(false);
  const [coApplicants, setCoApplicants] = useState("");
  const [filingDateOverride, setFilingDateOverride] = useState("");
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setSuccess(null);
    if (!file) {
      setError("Please select a PDF or TXT patent document.");
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("title", title);
      fd.append("abstract", abstract);
      fd.append("description", description);
      fd.append("claims", claims);
      fd.append("document", file);
      if (user.role === "ORGANISATION" && isJoint) {
        fd.append("applicationType", "JOINT");
        fd.append("coApplicants", coApplicants);
      } else {
        fd.append("applicationType", "INDIVIDUAL");
      }
      if (config && config.demoMode && filingDateOverride.trim()) {
        fd.append("filingDateOverride", filingDateOverride.trim());
      }
      const { data } = await api.post("/applications", fd);
      setSuccess(data.application);
      setTitle("");
      setAbstract("");
      setDescription("");
      setClaims("");
      setCoApplicants("");
      setIsJoint(false);
      setFilingDateOverride("");
      setFile(null);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h1>Submit a Patent Application</h1>
      <p className="muted small">
        The server fixes your filing timestamp and computes the SHA-256 hash of your uploaded PDF or TXT document.
      </p>

      {error && <div className="alert alert-error">{error}</div>}
      {success && (
        <div className="alert alert-success">
          <strong>Submitted!</strong> ID: <code>{success.applicationId}</code> · Hash:{" "}
          <code>{success.documentHash}</code> · Filed: {new Date(success.filingTimestamp).toISOString()}{" "}
          <button type="button" className="link-btn" onClick={onSubmitted}>
            Go to Dashboard
          </button>
        </div>
      )}

      <form onSubmit={submit}>
        <div className="field">
          <label>Title</label>
          <input
            type="text"
            required
            minLength={3}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Concise technical title"
          />
        </div>
        <div className="field">
          <label>Abstract</label>
          <textarea
            required
            minLength={10}
            value={abstract}
            onChange={(e) => setAbstract(e.target.value)}
            placeholder="Short summary of the invention"
          />
        </div>
        <div className="field">
          <label>Detailed Description</label>
          <textarea
            required
            minLength={10}
            style={{ minHeight: 110 }}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="How the invention works"
          />
        </div>
        <div className="field">
          <label>Claims (weighted 60% in AI similarity check)</label>
          <textarea
            required
            minLength={5}
            style={{ minHeight: 110 }}
            value={claims}
            onChange={(e) => setClaims(e.target.value)}
            placeholder="1. A system comprising..."
          />
        </div>

        <div className="field">
          <label>Patent Document (PDF or TXT, max 10 MB)</label>
          <input
            type="file"
            accept=".pdf,.txt"
            required
            onChange={(e) => setFile(e.target.files[0] || null)}
          />
        </div>

        {user.role === "ORGANISATION" && (
          <div className="card-subtle">
            <label className="row-wrap gap-sm" style={{ cursor: "pointer", fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={isJoint}
                onChange={(e) => setIsJoint(e.target.checked)}
              />
              Joint Application (with co-applicants)
            </label>
            {isJoint && (
              <div className="field" style={{ marginTop: 10, marginBottom: 0 }}>
                <label>Co-applicants (comma-separated)</label>
                <input
                  type="text"
                  required
                  value={coApplicants}
                  onChange={(e) => setCoApplicants(e.target.value)}
                  placeholder="Beta Labs, Gamma Institute"
                />
              </div>
            )}
          </div>
        )}

        {config && config.demoMode && (
          <div className="demo-panel" style={{ marginTop: 14 }}>
            <div style={{ marginBottom: 8 }}>
              <span className="demo-tag">Demo Only</span>
              <strong>Filing Date Override</strong> (ignored when DEMO_MODE is off)
            </div>
            <div className="row-wrap gap-sm" style={{ marginBottom: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setFilingDateOverride("2026-01-10T09:00:00Z")}
              >
                Jan 10 (2026-01-10)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setFilingDateOverride("2026-01-12T09:00:00Z")}
              >
                Jan 12 (2026-01-12)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setFilingDateOverride("")}
              >
                Clear (use now)
              </button>
            </div>
            <input
              type="text"
              value={filingDateOverride}
              onChange={(e) => setFilingDateOverride(e.target.value)}
              placeholder="ISO date, e.g. 2026-01-10T09:00:00Z (blank = server clock)"
            />
          </div>
        )}

        <button type="submit" className="btn btn-primary" disabled={busy} style={{ marginTop: 10 }}>
          {busy ? "Submitting..." : "Submit Application"}
        </button>
      </form>
    </div>
  );
}
