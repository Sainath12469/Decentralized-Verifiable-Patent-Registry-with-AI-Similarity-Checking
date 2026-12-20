import React from "react";

const STATUS_META = {
  APPROVED_PAO_SIGNED: { label: "APPROVED (PAO SIGNED)", cls: "badge-green" },
  APPROVED_FILING_PRIORITY: { label: "APPROVED (FILING PRIORITY)", cls: "badge-green" },
  APPROVED_SIMILAR: { label: "APPROVED (SIMILAR, NOT SAME)", cls: "badge-green" },
  INVALID: { label: "INVALID (SUPERSEDED)", cls: "badge-red" },
  PENDING_CONFLICT_REVIEW: { label: "PENDING CONFLICT REVIEW", cls: "badge-amber" },
  SUBMITTED: { label: "SUBMITTED (OFF-CHAIN)", cls: "badge-amber" },
  RETURNED_FOR_CORRECTION: { label: "RETURNED FOR CORRECTION", cls: "badge-amber" },
  AWAITING_PAO_APPROVAL: { label: "AWAITING PAO APPROVAL", cls: "badge-amber" },
  AWAITING_PAO_DECISION: { label: "AWAITING PAO DECISION", cls: "badge-amber" },
  COMPLETED: { label: "COMPLETED", cls: "badge-blue" },
  NONE: { label: "NOT ON CHAIN", cls: "badge-gray" },
};

export default function StatusBadge({ status }) {
  const meta = STATUS_META[status] || { label: status || "UNKNOWN", cls: "badge-gray" };
  return <span className={`badge ${meta.cls}`}>{meta.label}</span>;
}
