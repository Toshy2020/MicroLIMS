import { StatusBadge, ToneBadge } from "../../../components/StatusBadge";
import type { StatusShape, StatusTone } from "../../../theme/statusTokens";

// Local tones for report outcome/destruction words whose statusTokens entries
// remain neutral pending app-wide. Keeps the exact word and adds a semantic icon.
const REPORT_OUTCOME_TONES: Record<string, { tone: StatusTone; shape: StatusShape }> = {
  Conform: { tone: "notDetected", shape: "done" },
  NonConform: { tone: "detected", shape: "failed" },
  Destroyed: { tone: "detected", shape: "ended" }
};

export function OutcomeBadge({ status, label }: { status: string; label?: string }) {
  const override = Object.prototype.hasOwnProperty.call(REPORT_OUTCOME_TONES, status)
    ? REPORT_OUTCOME_TONES[status]
    : undefined;
  if (override) {
    return <ToneBadge tone={override.tone} shape={override.shape} label={label ?? status} />;
  }
  return <StatusBadge status={status} label={label} />;
}
