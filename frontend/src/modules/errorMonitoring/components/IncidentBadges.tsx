import { ToneBadge } from "../../../components/StatusBadge";
import type { StatusShape, StatusTone } from "../../../theme/statusTokens";
import type { ErrorSeverity, IncidentStatus } from "../types/errorMonitoringTypes";

// Critical and Error differ in colour and in icon shape, as well as in the word.
const SEVERITY_LOOK: Record<ErrorSeverity, { tone: StatusTone; shape: StatusShape }> = {
  Info: { tone: "info", shape: "info" },
  Warning: { tone: "inconclusive", shape: "warning" },
  Error: { tone: "action", shape: "failed" },
  Critical: { tone: "detected", shape: "alarm" }
};

export function SeverityBadge({ severity }: { severity: ErrorSeverity }) {
  return <ToneBadge label={severity} {...SEVERITY_LOOK[severity]} />;
}

export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  return <ToneBadge label={status} tone={status === "Open" ? "inconclusive" : "notDetected"} />;
}
