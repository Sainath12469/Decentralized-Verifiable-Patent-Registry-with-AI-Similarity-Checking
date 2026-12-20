import React, { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage, formatDate } from "../api";

export default function NotificationsPage({ onUnreadChange, onOpenVerify }) {
  const [items, setItems] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/notifications");
      setItems(data.items || []);
      if (onUnreadChange) onUnreadChange(data.unread || 0);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [onUnreadChange]);

  useEffect(() => {
    load();
  }, [load]);

  async function markRead(id) {
    try {
      await api.patch(`/notifications/${id}/read`);
      await load();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  return (
    <div>
      <div className="row-between" style={{ marginBottom: 12 }}>
        <h1>Notifications</h1>
        <button type="button" className="btn" onClick={load}>
          Refresh
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {loading && <div className="card">Loading notifications...</div>}
      {!loading && items.length === 0 && <div className="card muted">No notifications yet.</div>}
      {items.map((n) => (
        <div className={`card ${n.read ? "" : "notif-unread"}`} key={n.id}>
          <div className="row-between">
            <div>
              <div className="row-wrap gap-sm" style={{ marginBottom: 4 }}>
                {!n.read && <span className="badge badge-blue">NEW</span>}
                {n.applicationId && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => onOpenVerify(n.applicationId)}
                  >
                    <code>{n.applicationId}</code>
                  </button>
                )}
                <span className="small muted">{formatDate(n.createdAt)}</span>
              </div>
              <div>{n.message}</div>
            </div>
            {!n.read && (
              <button type="button" className="btn btn-sm" onClick={() => markRead(n.id)}>
                Mark read
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
