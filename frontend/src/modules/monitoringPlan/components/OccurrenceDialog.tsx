import { useCallback, useEffect, useState } from "react";
import { Alert, Box, Button, Chip, Divider, Stack, TextField, Typography } from "@mui/material";
import { Trans } from "react-i18next";
import { DateField } from "../../../components/DateField";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { Ltr } from "../../../components/Ltr";
import { useSignatureMeaning } from "../../../hooks/useSignatureMeaning";
import { SignatureDialog, type SignatureDetails } from "../../../components/SignatureDialog";
import { useAuth, useHasPermission } from "../../../contexts/AuthContext";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { serverMessage } from "../../../utils/errorMessage";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../utils/formatDate";
import { SentForSignatureAlert, SignatureRequestNotice } from "../../signatureRequests/SignatureRequestNotice";
import type { RequiredSigner } from "../../../services/signatureRequestService";
import { MonitoringPlanService } from "../services/MonitoringPlanService";
import { CATEGORY_KEY, ITEM_PROGRESS_KEY, periodLabel } from "../statusDisplay";
import type { OccurrenceDetail } from "../types";
import { OccurrenceStatusChip } from "./OccurrenceStatusChip";

type Mode = "view" | "skip" | "window";

const MIN_REASON = 5;

const formatReason = (r: string | null) => (r ? ` · "${r}"` : "");

// One occurrence of the plan: what it needs, how far it has got, and its
// history. Skipping it is signed once, by a Section Head; changing its window
// sends a signature request that takes effect only after a second authorized
// person signs on their own screen.
export function OccurrenceDialog({
  occurrenceId, onClose, onChanged
}: {
  occurrenceId: number | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation("monitoring");
  const canManage = useHasPermission(PERMISSIONS.MONITORING_PLAN_MANAGE);
  const { role } = useAuth();
  const [detail, setDetail] = useState<OccurrenceDetail | null>(null);
  const [mode, setMode] = useState<Mode>("view");
  const [reason, setReason] = useState("");
  const [newTarget, setNewTarget] = useState("");
  const [newEnd, setNewEnd] = useState("");
  const [signing, setSigning] = useState(false);
  const [waitingRequest, setWaitingRequest] = useState<{
    requestId: number;
    requiredSigner: RequiredSigner;
    deliveryWarning: string | null;
  } | null>(null);
  const meaning = useSignatureMeaning(
    signing && mode !== "view"
      ? (mode === "skip" ? "MonitoringOccurrenceSkipped" : "MonitoringOccurrenceWindowChangeRequested")
      : null
  );
  const [error, setError] = useState<string | null>(null);
  // Why the last Reload from the signing window failed. Signing stays blocked until a retry succeeds.
  const [reloadError, setReloadError] = useState<string | null>(null);

  const load = useCallback(async (id: number) => {
    try {
      setDetail(await MonitoringPlanService.getDetail(id));
    } catch (e: unknown) {
      setError(serverMessage(e) ?? t("errors.loadOccurrence"));
    }
  }, [t]);

  const reloadForSigning = async (id: number) => {
    setReloadError(null);
    try {
      setDetail(await MonitoringPlanService.getDetail(id));
    } catch (e: unknown) {
      setReloadError(serverMessage(e) ?? t("errors.loadOccurrence"));
    }
  };

  useEffect(() => {
    setDetail(null);
    setReloadError(null);
    setMode("view");
    setReason("");
    setNewTarget("");
    setNewEnd("");
    setSigning(false);
    setWaitingRequest(null);
    setError(null);
    if (occurrenceId !== null) void load(occurrenceId);
  }, [occurrenceId, load]);

  const summary = detail?.summary;
  const waitingWindow = !!summary?.waiting;
  const actionable = !!summary && canManage && !["Skipped", "Retired", "Performed", "PerformedExcursion"].includes(summary.status);
  const trimmedReason = reason.trim();
  const formComplete = trimmedReason.length >= MIN_REASON && (mode !== "window" || !!newEnd);

  // Built from the same values and record version that sign() sends.
  const signatureDetails = (): SignatureDetails | undefined => {
    if (!summary) return undefined;
    const date = (value: string) => formatLabCalendarDate(value);
    const target = summary.targetDate ? date(summary.targetDate) : undefined;
    const record = [
      { label: t("occurrence.factTarget"), value: summary.target },
      { label: t("occurrence.factPeriod"), value: periodLabel(summary.periodKey, t) }
    ];
    const reasonFact = { label: t("commonFields.reason"), value: trimmedReason };
    if (mode === "skip") {
      return {
        facts: [
          ...record,
          { label: t("occurrence.factWindow"), value: `${date(summary.windowStart)} – ${date(summary.windowEnd)}` },
          ...(target ? [{ label: t("occurrence.factTargetDate"), value: target }] : [])
        ],
        reason: reasonFact,
        warning: t("occurrence.skipWarning")
      };
    }
    // An empty target date is sent as null, and the server then keeps the current one.
    const targetDate = newTarget ? `${target ?? "—"} → ${date(newTarget)}`
      : target ? t("occurrence.notChanged", { date: target }) : undefined;
    return {
      facts: [
        ...record,
        ...(targetDate ? [{ label: t("occurrence.factTargetDate"), value: targetDate }] : []),
        ...(newEnd ? [{ label: t("occurrence.factWindowEnd"), value: `${date(summary.windowEnd)} → ${date(newEnd)}` }] : [])
      ],
      reason: reasonFact
    };
  };

  // Errors propagate to SignatureDialog, which shows them and stays open.
  const sign = async (password: string) => {
    if (!summary) return;
    if (mode === "skip") {
      await MonitoringPlanService.skip(summary.id, summary.version, { reason: trimmedReason, password });
      setSigning(false);
      onChanged();
      onClose();
      return;
    }
    const outcome = await MonitoringPlanService.changeWindow(summary.id, summary.version, {
      reason: trimmedReason,
      password,
      newTargetDate: newTarget || null,
      newWindowEnd: newEnd
    });
    setSigning(false);
    if (outcome.kind === "waiting") {
      setWaitingRequest({
        requestId: outcome.requestId,
        requiredSigner: outcome.request.requiredSigner,
        deliveryWarning: outcome.deliveryWarning
      });
      setMode("view");
      setReason("");
      await load(summary.id);
      onChanged();
      return;
    }
    onChanged();
    onClose();
  };

  return (
    <>
      <FloatingDialog
        open={occurrenceId !== null && !signing}
        title={summary ? <><Ltr>{summary.target}</Ltr> – {periodLabel(summary.periodKey, t)}</> : t("occurrence.title")}
        onClose={onClose}
        maxWidth="sm"
        actions={
          mode === "view" ? (
            <>
              {actionable && !waitingWindow && (
                <Button onClick={() => { setNewTarget(summary.targetDate ?? ""); setNewEnd(summary.windowEnd); setMode("window"); }}>
                  {t("occurrence.changeWindow")}
                </Button>
              )}
              {actionable && role === "SectionHead" && <Button color="error" onClick={() => setMode("skip")}>{t("occurrence.skip")}</Button>}
              <Button onClick={onClose}>{t("commonFields.close")}</Button>
            </>
          ) : (
            <>
              <Button onClick={() => setMode("view")}>{t("commonFields.back")}</Button>
              <Button variant="contained" disabled={!formComplete} onClick={() => setSigning(true)}>{t("commonFields.continueToSign")}</Button>
            </>
          )
        }
      >
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {waitingRequest && (
          <Box sx={{ mb: 2 }}>
            <SentForSignatureAlert
              requestId={waitingRequest.requestId}
              requiredSigner={waitingRequest.requiredSigner}
              deliveryWarning={waitingRequest.deliveryWarning}
              onClose={() => setWaitingRequest(null)}
            />
          </Box>
        )}
        {summary?.waiting && (
          <Box sx={{ mb: 2 }}>
            <SignatureRequestNotice requests={[summary.waiting]} />
          </Box>
        )}
        {!summary && !error && <Typography>{t("occurrence.loading")}</Typography>}
        {summary && detail && mode === "view" && (
          <Stack spacing={1.5}>
            <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
              <OccurrenceStatusChip status={summary.status} late={summary.late} />
              {summary.category === "Water" && (detail.labSectionCode || summary.labSectionCode) && (
                <Chip
                  size="small"
                  label={<Ltr>{detail.labSectionCode || summary.labSectionCode}</Ltr>}
                  sx={{ height: 20, fontSize: 11, fontWeight: 600 }}
                />
              )}
              <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
                {t(CATEGORY_KEY[summary.category])}{summary.group ? ` · ${summary.group}` : ""}{summary.manual ? ` · ${t("occurrence.manualEntry")}` : ""}
              </Typography>
            </Box>
            <Typography sx={{ fontSize: 14 }}>
              <Trans
                i18nKey="occurrence.windowRange"
                ns="monitoring"
                values={{ start: summary.windowStart, end: summary.windowEnd }}
                components={{ ltr: <Ltr>{null}</Ltr> }}
              />
              {summary.targetDate && (
                <Trans
                  i18nKey="occurrence.targetSuffix"
                  ns="monitoring"
                  values={{ date: summary.targetDate }}
                  components={{ ltr: <Ltr>{null}</Ltr> }}
                />
              )}
              {summary.windowEnd !== summary.originalWindowEnd && (
                <Trans
                  i18nKey="occurrence.originallyEndedSuffix"
                  ns="monitoring"
                  values={{ date: summary.originalWindowEnd }}
                  components={{ ltr: <Ltr>{null}</Ltr> }}
                />
              )}
            </Typography>
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
              {t("occurrence.frequency", { frequency: detail.frequencySnapshot })}
            </Typography>
            <Divider />
            <Typography sx={{ fontWeight: 600 }}>
              <Trans
                i18nKey="occurrence.testsHeading"
                ns="monitoring"
                values={{ performed: summary.itemsPerformed, total: summary.itemsTotal }}
                components={{ ltr: <Ltr>{null}</Ltr> }}
              />
            </Typography>
            {detail.items.map((i) => (
              <Typography key={i.itemId} sx={{ fontSize: 14 }}>
                {i.label} – {t(ITEM_PROGRESS_KEY[i.progress])}
                {i.sampleReference ? <> (<Ltr>{i.sampleReference}</Ltr>)</> : ""}
              </Typography>
            ))}
            <Divider />
            <Typography sx={{ fontWeight: 600 }}>{t("occurrence.history")}</Typography>
            {detail.events.length === 0 && <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{t("occurrence.noChanges")}</Typography>}
            {detail.events.map((ev) => (
              <Typography key={ev.id} sx={{ fontSize: 13 }}>
                <Ltr>{formatDateTimeWithTimeZone(ev.performedAt)}</Ltr> · {ev.eventType} · {ev.performedBy}
                {ev.secondSigner ? ` + ${ev.secondSigner}` : ""}
                {ev.oldValue || ev.newValue ? <> · <Ltr>{ev.oldValue ?? ""}</Ltr> → <Ltr>{ev.newValue ?? ""}</Ltr></> : ""}
                {formatReason(ev.reason)}
              </Typography>
            ))}
          </Stack>
        )}
        {summary && mode !== "view" && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            {mode === "window" && (
              <>
                <DateField label={t("occurrence.newTargetDate")} value={newTarget} onChange={(v) => setNewTarget(v)} size="medium" />
                <DateField
                  label={t("occurrence.newWindowEnd")}
                  required
                  value={newEnd}
                  onChange={(v) => setNewEnd(v)}
                  helperText={t("occurrence.chooseWorkingDay")}
                  size="medium"
                />
              </>
            )}
            {mode === "skip" && <Alert severity="warning">{t("occurrence.skipWarning")}</Alert>}
            <TextField
              label={t("commonFields.reason")} required multiline minRows={2} value={reason}
              onChange={(e) => setReason(e.target.value)} helperText={t("commonFields.minChars", { min: MIN_REASON })}
            />
          </Stack>
        )}
      </FloatingDialog>

      <SignatureDialog
        open={signing}
        meaningStatement={meaning.text ?? ""}
        details={signatureDetails()}
        stepName={t(mode === "skip" ? "occurrence.skipStep" : "occurrence.windowStep")}
        confirmLabel={t(mode === "skip" ? "occurrence.skipConfirm" : "occurrence.windowConfirm")}
        confirmColor={mode === "skip" ? "error" : "primary"}
        reloadCodes={["SignatureRequest.AlreadyWaiting"]}
        onReload={() => { if (summary) void reloadForSigning(summary.id); }}
        blockedReason={reloadError ?? undefined}
        blockedAction={reloadError && summary
          ? { label: t("common:actions.retry"), onClick: () => void reloadForSigning(summary.id) }
          : undefined}
        onCancel={() => { setSigning(false); setReloadError(null); }}
        onConfirm={sign}
      />
    </>
  );
}
