import React from "react";
import StatusBadge from "./StatusBadge";
import { formatDate, shortHash } from "../api";

export default function HistoryTimeline({ history }) {
  if (!history || history.length === 0) {
    return <p className="muted">No on-chain history entries yet.</p>;
  }
  return (
    <div className="timeline">
      {history.map((entry, idx) => (
        <div className="timeline-item" key={`${entry.timestamp}-${idx}`}>
          <div className="timeline-dot" />
          <div className="timeline-body">
            <div className="row-wrap gap-sm">
              <strong>#{idx + 1}</strong>
              <StatusBadge status={entry.status} />
              <span className="pill">{entry.decisionType}</span>
              <span className="muted small">{formatDate(entry.at)}</span>
            </div>
            <div className="meta-grid small">
              {entry.reference && (
                <div>
                  <span className="muted">Reference: </span>
                  <code>{entry.reference}</code>
                </div>
              )}
              {entry.decisionHash && entry.decisionHash !== "0x" + "0".repeat(64) && (
                <div>
                  <span className="muted">Decision hash: </span>
                  <code title={entry.decisionHash}>{shortHash(entry.decisionHash)}</code>
                </div>
              )}
              <div>
                <span className="muted">PAO signature: </span>
                {entry.signature && entry.signature !== "0x" ? (
                  <code title={entry.signature}>{shortHash(entry.signature, 12, 8)}</code>
                ) : (
                  <span className="muted">None (rule-based)</span>
                )}
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
