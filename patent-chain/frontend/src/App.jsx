import React, { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import AuthPage from "./pages/AuthPage";
import DashboardPage from "./pages/DashboardPage";
import SubmitPage from "./pages/SubmitPage";
import PaoConsolePage from "./pages/PaoConsolePage";
import VerifyPage from "./pages/VerifyPage";
import NotificationsPage from "./pages/NotificationsPage";
import DemoPanel from "./components/DemoPanel";

export default function App() {
  const [config, setConfig] = useState(null);
  const [health, setHealth] = useState(null);
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [page, setPage] = useState("verify");
  const [verifyId, setVerifyId] = useState("");
  const [unread, setUnread] = useState(0);
  const [showDemoPanel, setShowDemoPanel] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadSystem = useCallback(async () => {
    try {
      const [cfgRes, hRes] = await Promise.all([api.get("/config"), api.get("/health")]);
      setConfig(cfgRes.data);
      setHealth(hRes.data);
    } catch {
      setHealth({ backend: "down", mongo: "down", chain: "down", similarity: "down" });
    }
  }, []);

  const loadUnread = useCallback(async () => {
    if (!localStorage.getItem("pc_token")) {
      setUnread(0);
      return;
    }
    try {
      const { data } = await api.get("/notifications");
      setUnread(data.unread || 0);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    (async () => {
      await loadSystem();
      const token = localStorage.getItem("pc_token");
      if (token) {
        try {
          const { data } = await api.get("/auth/me");
          setUser(data.user);
          setPage(data.user.role === "PAO" ? "pao" : "dashboard");
          await loadUnread();
        } catch {
          localStorage.removeItem("pc_token");
        }
      }
      setBooting(false);
    })();
  }, [loadSystem, loadUnread]);

  useEffect(() => {
    const id = setInterval(loadSystem, 15000);
    return () => clearInterval(id);
  }, [loadSystem]);

  function handleAuth(token, u) {
    localStorage.setItem("pc_token", token);
    setUser(u);
    setPage(u.role === "PAO" ? "pao" : "dashboard");
    loadUnread();
  }

  function handleLogout() {
    localStorage.removeItem("pc_token");
    setUser(null);
    setUnread(0);
    setPage("login");
  }

  function openVerify(id = "") {
    setVerifyId(id);
    setPage("verify");
  }

  function handleDemoDataChanged() {
    loadSystem();
    loadUnread();
    setRefreshKey((k) => k + 1);
  }

  if (booting) {
    return <div className="container"><div className="card">Loading Patent Chain...</div></div>;
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand" onClick={() => setPage("verify")}>
          <span className="brand-title">Patent Chain</span>
          <span className="brand-sub">AI suggests, humans decide, rules verify, the blockchain records.</span>
        </div>
        <nav className="nav">
          <button
            type="button"
            className={`nav-btn ${page === "verify" ? "active" : ""}`}
            onClick={() => setPage("verify")}
          >
            Public Verify
          </button>

          {user && user.role !== "PAO" && (
            <>
              <button
                type="button"
                className={`nav-btn ${page === "dashboard" ? "active" : ""}`}
                onClick={() => setPage("dashboard")}
              >
                Dashboard
              </button>
              <button
                type="button"
                className={`nav-btn ${page === "submit" ? "active" : ""}`}
                onClick={() => setPage("submit")}
              >
                Submit Patent
              </button>
            </>
          )}

          {user && user.role === "PAO" && (
            <button
              type="button"
              className={`nav-btn ${page === "pao" ? "active" : ""}`}
              onClick={() => setPage("pao")}
            >
              PAO Console
            </button>
          )}

          {user && (
            <button
              type="button"
              className={`nav-btn ${page === "notifications" ? "active" : ""}`}
              onClick={() => setPage("notifications")}
            >
              Notifications
              {unread > 0 && <span className="count-pill">{unread}</span>}
            </button>
          )}

          {config && config.demoMode && (
            <button
              type="button"
              className={`nav-btn nav-demo ${showDemoPanel ? "active" : ""}`}
              onClick={() => setShowDemoPanel((v) => !v)}
            >
              Demo Panel
            </button>
          )}

          {user ? (
            <button type="button" className="nav-btn" onClick={handleLogout}>
              Logout ({user.name.split(" ")[0]})
            </button>
          ) : (
            <button
              type="button"
              className={`nav-btn ${page === "login" ? "active" : ""}`}
              onClick={() => setPage("login")}
            >
              Login / Register
            </button>
          )}
        </nav>
      </header>

      <div className="status-strip">
        <div className="row-wrap gap-md">
          {health &&
            ["backend", "mongo", "chain", "similarity"].map((k) => (
              <span key={k}>
                <span className={`dot ${health[k] === "ok" ? "dot-ok" : "dot-down"}`} />
                <strong>{k}</strong>: {health[k]}
              </span>
            ))}
        </div>
        <div className="row-wrap gap-md muted">
          {config && (
            <>
              <span>Threshold: <strong>{config.threshold}</strong></span>
              <span>Chain ID: <strong>{config.chainId}</strong></span>
              {config.demoMode && <span className="demo-tag">Demo Mode ON</span>}
            </>
          )}
        </div>
      </div>

      <main className="container">
        {config && config.demoMode && showDemoPanel && (
          <DemoPanel onDataChanged={handleDemoDataChanged} onOpenVerify={openVerify} />
        )}

        {page === "verify" && <VerifyPage initialId={verifyId} key={`v-${refreshKey}`} />}
        {page === "login" && <AuthPage config={config} onAuth={handleAuth} />}
        {page === "dashboard" && user && (
          <DashboardPage
            user={user}
            onOpenVerify={openVerify}
            key={`d-${refreshKey}`}
          />
        )}
        {page === "submit" && user && user.role !== "PAO" && (
          <SubmitPage
            user={user}
            config={config}
            onSubmitted={() => {
              setPage("dashboard");
              setRefreshKey((k) => k + 1);
            }}
          />
        )}
        {page === "pao" && user && user.role === "PAO" && (
          <PaoConsolePage
            config={config}
            onOpenVerify={openVerify}
            refreshKey={refreshKey}
          />
        )}
        {page === "notifications" && user && (
          <NotificationsPage
            onUnreadChange={setUnread}
            onOpenVerify={openVerify}
            key={`n-${refreshKey}`}
          />
        )}
      </main>

      <footer className="footer">
        Patent Chain — local Ethereum-compatible prototype. Records PAO decisions on an append-only ledger; does not replace the Patent Approval Office's legal authority.
      </footer>
    </div>
  );
}
