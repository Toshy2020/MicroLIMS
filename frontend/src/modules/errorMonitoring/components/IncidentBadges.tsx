import { StatusBadge } from "../../../components/StatusBadge";
import type { ErrorSeverity, IncidentStatus } from "../types/errorMonitoringTypes";

export function SeverityBadge({ severity }: { severity: ErrorSeverity }) {
  return <StatusBadge status={severity} />;
}

export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  return <StatusBadge status={status} />;
}
