import React, { useState } from "react";
import { api, getErrorMessage } from "../api";

const DEMO_USERS = [
  { label: "Alice Rao (Individual)", email: "alice@example.com", password: "Demo#12345" },
  { label: "Bob Khan (Individual)", email: "bob@example.com", password: "Demo#12345" },
  { label: "Acme Research (Organisation)", email: "acme@example.com", password: "Demo#12345" },
  { label: "PAO (Patent Approval Office)", email: "pao@patentoffice.test", password: "PaoPass#123" },
];

export default function AuthPage({ config, onAuth }) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("INDIVIDUAL");
  const [organisationName, setOrganisationName] = useState("");
  const [walletAddress, setWalletAddress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (mode === "login") {
        const { data } = await api.post("/auth/login", { email, password });
        onAuth(data.token, data.user);
      } else {
        const body = { name, email, password, role };
        if (role === "ORGANISATION") body.organisationName = organisationName;
        if (walletAddress.trim()) body.walletAddress = walletAddress.trim();
        const { data } = await api.post("/auth/register", body);
        onAuth(data.token, data.user);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function fillDemo(u) {
    setMode("login");
    setEmail(u.email);
    setPassword(u.password);
    setError("");
  }

  return (
    <div className="card auth-card">
      <div className="tabs">
        <button
          type="button"
          className={`tab ${mode === "login" ? "active" : ""}`}
          onClick={() => {
            setMode("login");
            setError("");
          }}
        >
          Login
        </button>
        <button
          type="button"
          className={`tab ${mode === "register" ? "active" : ""}`}
          onClick={() => {
            setMode("register");
            setError("");
          }}
        >
          Register
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <form onSubmit={submit}>
        {mode === "register" && (
          <>
            <div className="field">
              <label>Full Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Priya Sharma"
              />
            </div>
            <div className="field">
              <label>Account Role</label>
              <select value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="INDIVIDUAL">INDIVIDUAL</option>
                <option value="ORGANISATION">ORGANISATION</option>
              </select>
              <p className="muted small" style={{ margin: "4px 0 0" }}>
                PAO accounts are created only by the office seed script, never by public registration.
              </p>
            </div>
            {role === "ORGANISATION" && (
              <div className="field">
                <label>Organisation Name</label>
                <input
                  type="text"
                  required
                  value={organisationName}
                  onChange={(e) => setOrganisationName(e.target.value)}
                  placeholder="e.g. Acme Research Pvt Ltd"
                />
              </div>
            )}
            <div className="field">
              <label>Wallet Address (optional)</label>
              <input
                type="text"
                value={walletAddress}
                onChange={(e) => setWalletAddress(e.target.value)}
                placeholder="0x..."
              />
            </div>
          </>
        )}

        <div className="field">
          <label>Email</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </div>
        <div className="field">
          <label>Password</label>
          <input
            type="password"
            required
            minLength={mode === "register" ? 8 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === "register" ? "At least 8 characters" : "Password"}
          />
        </div>
        <button type="submit" className="btn btn-primary" style={{ width: "100%" }} disabled={busy}>
          {busy ? "Please wait..." : mode === "login" ? "Sign In" : "Create Account"}
        </button>
      </form>

      {config && config.demoMode && (
        <div className="card-subtle" style={{ marginTop: 18 }}>
          <div className="small" style={{ marginBottom: 8 }}>
            <span className="demo-tag">Demo Only</span>
            <strong>Fill demo login</strong>
          </div>
          <div className="row-wrap gap-sm">
            {DEMO_USERS.map((u) => (
              <button
                key={u.email}
                type="button"
                className="btn btn-sm"
                onClick={() => fillDemo(u)}
              >
                {u.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
