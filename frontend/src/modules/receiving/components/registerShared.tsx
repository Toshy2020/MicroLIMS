import { useEffect, useState, type ReactElement } from "react";
import { Box, Button, Chip, Typography, useTheme, type ButtonProps } from "@mui/material";
import HourglassTopIcon from "@mui/icons-material/HourglassTop";
import DescriptionIcon from "@mui/icons-material/Description";
import HelpOutlineOutlinedIcon from "@mui/icons-material/HelpOutlineOutlined";
import type { TFunction } from "i18next";
import { SampleRecord, TestOrderSummary } from "../types/receivingTypes";
import { Pill, ToneBadge } from "../../../components/StatusBadge";
import { GatedAction } from "../../../components/GatedAction";
import { useActionAvailability } from "../../../hooks/useActionAvailability";
import { i18n as appI18n, useTranslation } from "../../../i18n";
import type { StatusShape, StatusTone } from "../../../theme/statusTokens";
import { ItemDocumentService } from "../../laboratoryConfiguration/items/services/ItemDocumentService";
import { ItemStmService } from "../../laboratoryConfiguration/items/services/ItemStmService";

// What the two sample registers (receiving and the workspaces) share: the next action, the status badge,
// the due wording and the controlled-document badge. Each register draws its own row around them.

// What the next-action column offers, from the statuses the server reported. `target` names the handler the
// register routes a click to; an export carries only the label.
export type NextActionTarget = "selectTests" | "prepare" | "summary" | "report" | "test" | "assign";

export interface ResolvedNextAction {
  label: string;
  // The server-answered action that gates the button (review.complete, approval.approve); a refusal shows its sentence.
  gate?: string;
  // "wait" renders a passive chip; anything else renders a button.
  kind: "primary" | "secondary" | "wait";
  target?: NextActionTarget;
  test?: TestOrderSummary;
}

// Which next actions this user can be offered.
export interface NextActionCapabilities {
  canSelectTests: boolean;
  canAssign: boolean;
}

export type ReceivingT = TFunction<"receiving">;

// Reads only statuses the server reported; no laboratory rule is decided here.
export function resolveNextAction(sample: SampleRecord, caps: NextActionCapabilities, t: ReceivingT): ResolvedNextAction | null {
  if (CLOSED_STATUSES.has(sample.status)) return null;
  // A laboratory with tests of its own carries on; the rest is shown by the summary chip.
  if (sample.awaitingTestSelection && sample.assignedTests.length === 0) {
    return caps.canSelectTests
      ? { label: t("register.nextAction.selectTests"), kind: "primary", target: "selectTests" }
      : { label: t("register.nextAction.awaitingTestSelection"), kind: "wait" };
  }
  if (sample.preparationStatus === "NeedsPreparation") {
    return { label: t("register.nextAction.prepare"), kind: "primary", target: "prepare" };
  }
  if (sample.status === "UnderReview" || sample.status === "PendingReview") {
    return { label: t("register.nextAction.review"), kind: "primary", gate: "review.complete", target: "summary" };
  }
  if (sample.status === "UnderApproval") {
    return { label: t("register.nextAction.approve"), kind: "primary", gate: "approval.approve", target: "summary" };
  }
  if (sample.status === "Approved") {
    return { label: t("register.nextAction.viewReport"), kind: "secondary", target: "report" };
  }
  const tests = sample.assignedTests || [];
  const ready = tests.find((test) => ["ReadyToRead", "EnterResult"].includes(effectiveTestStatus(test)));
  if (ready) {
    return {
      label: tests.length > 1 ? t("register.nextAction.recordCode", { code: ready.testCode }) : t("register.nextAction.recordResult"),
      kind: "primary",
      target: "test",
      test: ready
    };
  }
  const hasAnalyst = Boolean(sample.assignedAnalystName || tests.some((test) => test.assignedAnalystName));
  if (!hasAnalyst && caps.canAssign) {
    return { label: t("register.nextAction.assign"), kind: "secondary", target: "assign" };
  }
  const notStarted = tests.find((test) => ["Pending", "Waiting", "NotStarted"].includes(effectiveTestStatus(test)));
  if (notStarted) {
    return {
      label: tests.length > 1 ? t("register.nextAction.startCode", { code: notStarted.testCode }) : t("register.nextAction.startTest"),
      kind: "secondary",
      target: "test",
      test: notStarted
    };
  }
  if (tests.some((test) => ["InProgress", "Running", "Incubating"].includes(effectiveTestStatus(test)))) {
    return { label: t("register.nextAction.inProgress"), kind: "wait" };
  }
  return null;
}

// "Due in 5 h" / "Overdue by 2 d" from the server's due time and flag. The
// relative wording is display only; whether it is overdue comes from the server.
export function dueLabel(dueAt: string | null | undefined, isOverdue: boolean | undefined, now = Date.now()): string | null {
  if (!dueAt) return null;
  const diffMs = new Date(dueAt).getTime() - now;
  const abs = Math.abs(diffMs);
  const span = abs >= 48 * 3600e3 ? appI18n.t("register.due.days", { ns: "receiving", count: Math.floor(abs / (24 * 3600e3)) })
    : abs >= 3600e3 ? appI18n.t("register.due.hours", { ns: "receiving", count: Math.floor(abs / 3600e3) })
    : appI18n.t("register.due.minutes", { ns: "receiving", count: Math.max(1, Math.floor(abs / 60e3)) });
  return isOverdue
    ? appI18n.t("register.due.overdueBy", { ns: "receiving", span })
    : diffMs > 0
    ? appI18n.t("register.due.in", { ns: "receiving", span })
    : appI18n.t("register.due.now", { ns: "receiving" });
}

export const CLOSED_STATUSES = new Set(["Rejected", "Voided", "Cancelled", "RetestRequested"]);
// A sample in one of these has no open test left, so its analyst can no longer be set or changed (the server
// refuses with "no open tests you can assign"); the register shows no assign control for it.
export const NO_ASSIGN_STATUSES = new Set([...CLOSED_STATUSES, "Approved"]);
export const effectiveTestStatus = (t: TestOrderSummary) => t.workflowStatus ?? t.status;

// Colour of one test's segment in the progress bar - presentation only,
// from the status the server reported.
export function testSegmentTone(status: string): StatusTone {
  if (status === "Approved" || status === "Completed") return "notDetected";
  if (status === "Rejected") return "detected";
  if (status === "ReadyToRead" || status === "EnterResult" || status === "ResultEntered") return "purple";
  if (status === "UnderReview" || status === "Reviewed" || status === "PendingReview") return "action";
  if (status === "InProgress" || status === "Running" || status === "Incubating") return "info";
  return "pending";
}

export const initialsOf = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
export const initialsSx = { fontSize: "10px !important", fontWeight: 700, bgcolor: "primary.main", color: "primary.contrastText" } as const;

// One next-action button gated by the server's answer for its sample. Only rows that offer a gated action mount
// it, so the register asks about the few samples waiting for review or approval, not about every row.
function GatedNextAction({ sampleId, action, children }: { sampleId: number; action: string; children: ReactElement<ButtonProps> }) {
  const availability = useActionAvailability("sample", sampleId);
  return (
    <GatedAction action={action} availability={availability}>
      {children}
    </GatedAction>
  );
}

export interface NextAction {
  label: string;
  // The server-answered action that gates the button (review.complete, approval.approve); a refusal shows its sentence.
  gate?: string;
  // "wait" renders a passive chip; anything else renders a button.
  kind: "primary" | "secondary" | "wait";
  run?: () => void;
}

// Same statuses StatusBadge.tsx's central token map covers, but collapsed
// to this table's own coarser labels (e.g. RetestRequested/Cancelled/Voided
// all read "Cancelled / Voided" here) - so this stays a local label+tone
// map rather than reusing StatusBadge directly, while still sourcing its
// colors from the one shared theme.custom.status table (not its own hex).
const SAMPLE_STATUS_TONES: Record<string, StatusTone> = {
  Received: "pending",
  InTesting: "info",
  UnderReview: "action",
  UnderApproval: "action",
  PendingReview: "action",
  Approved: "notDetected",
  Rejected: "detected",
  RetestRequested: "pending",
  Cancelled: "pending",
  Voided: "pending"
};

const SAMPLE_STATUS_SHAPES: Partial<Record<string, StatusShape>> = {
  UnderReview: "waiting",
  UnderApproval: "waiting",
  PendingReview: "waiting",
  RetestRequested: "ended",
  Cancelled: "ended",
  Voided: "ended"
};

export function OverallSampleStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation("receiving");
  const label = t(`register.sampleStatus.${status}`, { defaultValue: status });
  if (!Object.prototype.hasOwnProperty.call(SAMPLE_STATUS_TONES, status)) {
    return (
      <Pill
        tone="pending"
        outlined
        wrap
        icon={<HelpOutlineOutlinedIcon sx={{ fontSize: 14, flexShrink: 0 }} aria-hidden="true" data-status-shape="unknown" />}
      >
        {label}
      </Pill>
    );
  }
  return <ToneBadge tone={SAMPLE_STATUS_TONES[status]} shape={SAMPLE_STATUS_SHAPES[status]} label={label} />;
}

// The next-action cell: a dash, a waiting chip, or the button (gated where the server answers for it).
export function NextActionControl({ sampleId, nextAction }: { sampleId: number; nextAction: NextAction | null }) {
  const theme = useTheme();
  if (!nextAction) {
    return <Typography sx={{ fontSize: 12, color: "text.disabled" }}>—</Typography>;
  }
  if (nextAction.kind === "wait") {
    return (
      <Chip
        size="small"
        icon={<HourglassTopIcon sx={{ fontSize: "14px !important" }} />}
        label={nextAction.label}
        sx={{ fontSize: 12, fontWeight: 600, bgcolor: theme.custom.status.info.bg, color: theme.custom.status.info.text }}
      />
    );
  }
  const button = (
    <Button
      size="small"
      variant={nextAction.gate || nextAction.kind === "primary" ? "contained" : "outlined"}
      data-no-row-click="true"
      onClick={(e) => {
        e.stopPropagation();
        nextAction.run?.();
      }}
      sx={{ fontSize: 12, fontWeight: 600, textTransform: "none", whiteSpace: "nowrap", minWidth: 110 }}
    >
      {nextAction.label}
    </Button>
  );
  return nextAction.gate
    ? <GatedNextAction sampleId={sampleId} action={nextAction.gate}>{button}</GatedNextAction>
    : button;
}

// The same, routed to the handlers the row's menus use.
export function nextActionFor(
  sample: SampleRecord,
  caps: NextActionCapabilities,
  t: ReceivingT,
  handlers: Partial<Record<NextActionTarget, (test?: TestOrderSummary) => void>>
): NextAction | null {
  const resolved = resolveNextAction(sample, caps, t);
  if (!resolved) return null;
  const { target, test, ...rest } = resolved;
  const handler = target ? handlers[target] : undefined;
  return { ...rest, run: handler ? () => handler(test) : undefined };
}

// Many rows share an item, so each item's document count is fetched once
// and reused for a few minutes instead of once per row on every render.
const DOC_COUNT_TTL_MS = 5 * 60 * 1000;
const docCountRequests = new Map<number, { at: number; request: Promise<number> }>();
export function clearSampleDocCountCache() {
  docCountRequests.clear();
}
function getDocCount(itemId: number): Promise<number> {
  const cached = docCountRequests.get(itemId);
  if (cached && Date.now() - cached.at < DOC_COUNT_TTL_MS) return cached.request;
  const request = Promise.all([
    ItemDocumentService.getDocumentCountForItem(itemId).catch(() => 0),
    ItemStmService.getForItem(itemId).catch(() => null),
  ])
    .then(([vrCount, stm]) => vrCount + (stm?.status === "Effective" ? 1 : 0))
    .catch(() => {
      docCountRequests.delete(itemId);
      return 0;
    });
  docCountRequests.set(itemId, { at: Date.now(), request });
  return request;
}

export function SampleDocIndicator({
  sample,
  onOpenDocs,
}: {
  sample: SampleRecord;
  onOpenDocs: (sample: SampleRecord) => void;
}) {
  const { t } = useTranslation("receiving");
  const [docCount, setDocCount] = useState<number | null>(null);

  useEffect(() => {
    if (!sample.itemId) return;

    let cancelled = false;
    getDocCount(sample.itemId).then((count) => { if (!cancelled) setDocCount(count); });

    return () => { cancelled = true; };
  }, [sample.itemId]);

  if (!sample.itemId || docCount === null) return null;

  return (
    <Box
      component="span"
      role="button"
      tabIndex={0}
      data-no-row-click="true"
      onClick={(e) => {
        e.stopPropagation();
        onOpenDocs(sample);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          onOpenDocs(sample);
        }
      }}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        mt: 0.5,
        px: 0.75,
        py: 0.2,
        borderRadius: 1,
        fontSize: 12,
        fontWeight: 600,
        bgcolor: docCount > 0 ? "action.hover" : "transparent",
        color: docCount > 0 ? "primary.main" : "text.secondary",
        border: "1px solid",
        borderColor: docCount > 0 ? "primary.light" : "divider",
        cursor: "pointer",
        "&:hover": {
          bgcolor: "action.selected",
        },
      }}
      aria-label={t("register.docsAria", { name: sample.displayName, count: docCount })}
      title={t("register.docsTooltip")}
    >
      <DescriptionIcon style={{ fontSize: 11 }} />
      {t("register.docsCount", { count: docCount })}
    </Box>
  );
}
