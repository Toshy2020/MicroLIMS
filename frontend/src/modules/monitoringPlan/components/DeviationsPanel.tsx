import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert, Box, Button, ButtonBase, Checkbox, FormControlLabel,
  Paper, Radio, RadioGroup, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography, useTheme
} from "@mui/material";
import { Trans } from "react-i18next";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { Ltr } from "../../../components/Ltr";
import { useSignatureMeaning } from "../../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../../components/SignatureDialog";
import { useHasPermission } from "../../../contexts/AuthContext";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { serverMessage } from "../../../utils/errorMessage";
import { SentForSignatureAlert, SignatureRequestNotice } from "../../signatureRequests/SignatureRequestNotice";
import type { PendingSignatureRequest, RequiredSigner } from "../../../services/signatureRequestService";
import { MonitoringDeviationApi } from "../services/MonitoringPlanService";
import { CATEGORY_KEY, formatShortDate } from "../statusDisplay";
import type { Deviation, DeviationClosure, DeviationList } from "../types";
import { StatusPill } from "./StatusPill";
import { RaiseDeviationButton } from "../../quality/components/RaiseDeviationButton";
import { QualityRecordsPanel } from "../../quality/components/QualityRecordsPanel";

const occurrenceDate = (d: Deviation) => d.targetDate ?? d.windowEnd;

interface MissedGroup { key: string; target: string; group: string | null; category: Deviation["category"]; items: Deviation[] }

// One entry per sampling point, so a point missed every week reads as one
// line with its dates. Most-missed first.
function groupMissed(items: Deviation[]): MissedGroup[] {
  const groups = new Map<string, MissedGroup>();
  for (const d of items) {
    const key = `${d.category}|${d.group ?? ""}|${d.target}`;
    const g = groups.get(key) ?? { key, target: d.target, group: d.group, category: d.category, items: [] };
    g.items.push(d);
    groups.set(key, g);
  }
  for (const g of groups.values()) g.items.sort((a, b) => occurrenceDate(a).localeCompare(occurrenceDate(b)));
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length || a.target.localeCompare(b.target));
}

function uniqueWaiting(items: Deviation[]): PendingSignatureRequest[] {
  const seen = new Map<number, PendingSignatureRequest>();
  for (const d of items) {
    if (d.waiting && !seen.has(d.waiting.requestId)) {
      seen.set(d.waiting.requestId, d.waiting);
    }
  }
  return [...seen.values()];
}

// More deviations than this are counted, not listed, in the signing window.
const LISTED_IN_SIGNATURE = 5;

// Refusals that mean the list on screen is out of date.
const RELOAD_CODES = [
  "Monitoring.DeviationAlreadyClosed",
  "Monitoring.DeviationAwaitingSignature",
  "SignatureRequest.AlreadyWaiting"
];

const CLOSURE_KEY: Record<DeviationClosure, string> = {
  NotApplicableBeforeGoLive: "deviations.closure.NotApplicableBeforeGoLive",
  Justified: "deviations.closure.Justified",
  Investigated: "deviations.closure.Investigated"
};

// Missed occurrences and results over the action limit, with the closing of
// them. The plan opens them by itself; closing sends a signature request that
// takes effect only after a second authorized person signs on their own screen.
export function DeviationsPanel({ onPick }: { onPick: (occurrenceId: number) => void }) {
  const { t } = useTranslation("monitoring");
  const canManage = useHasPermission(PERMISSIONS.MONITORING_PLAN_MANAGE);
  const canApprove = useHasPermission(PERMISSIONS.MONITORING_PLAN_APPROVE);
  const tokens = useTheme().custom.status.detected;
  const [show, setShow] = useState<"Open" | "Closed">("Open");
  const [list, setList] = useState<DeviationList | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [waitingRequest, setWaitingRequest] = useState<{
    requestId: number;
    requiredSigner: RequiredSigner;
    deliveryWarning: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closure, setClosure] = useState<DeviationClosure>("Justified");
  const [reason, setReason] = useState("");
  const [signing, setSigning] = useState(false);
  // What a reload took out of the selection, and why a reload failed. Both stay until dismissed or retried.
  const [dropped, setDropped] = useState<string | null>(null);
  const [reloadError, setReloadError] = useState<string | null>(null);
  const meaning = useSignatureMeaning(signing ? "MonitoringDeviationClosureRequested" : null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setList(await MonitoringDeviationApi.list(show));
      setSelected(new Set());
    } catch (e: unknown) {
      setList(null);
      setError(serverMessage(e) ?? t("errors.loadDeviations"));
    }
  }, [show, t]);

  const reloadKeepSelection = useCallback(async () => {
    setReloadError(null);
    try {
      const latest = await MonitoringDeviationApi.list(show);
      const validIds = new Set(latest.items.filter((d) => d.status === "Open" && !d.waiting).map((d) => d.id));
      const gone = (list?.items ?? []).filter((d) => selected.has(d.id) && !validIds.has(d.id));
      setList(latest);
      setSelected(new Set([...selected].filter((id) => validIds.has(id))));
      if (gone.length > 0) setDropped(gone.map((d) => `${d.number} (${d.target})`).join(", "));
    } catch (e: unknown) {
      setReloadError(serverMessage(e) ?? t("errors.loadDeviations"));
    }
  }, [show, t, list, selected]);

  useEffect(() => { void load(); }, [load]);

  const thisYear = String(new Date().getFullYear());
  const missed = useMemo(() => groupMissed((list?.items ?? []).filter((d) => d.kind === "MissedOccurrence")), [list]);
  const excursions = useMemo(() => (list?.items ?? []).filter((d) => d.kind === "ActionLimitExceeded"), [list]);

  const chosen = (list?.items ?? []).filter((d) => selected.has(d.id));
  const chosenKinds = new Set(chosen.map((d) => d.kind));
  const closureOptions: DeviationClosure[] = chosenKinds.has("ActionLimitExceeded") ? ["Investigated"] : ["NotApplicableBeforeGoLive", "Justified"];

  const toggle = (ids: number[], on: boolean) => {
    const next = new Set(selected);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    setSelected(next);
  };

  const run = async (action: () => Promise<string>, failure: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(await action());
      await load();
    } catch (e: unknown) {
      setError(serverMessage(e) ?? failure);
    } finally {
      setBusy(false);
    }
  };

  const scan = () => run(async () => {
    const r = await MonitoringDeviationApi.scan();
    return r.missedOpened + r.excursionsOpened === 0
      ? t("deviations.scanNothingNew")
      : t("deviations.scanOpened", { missed: r.missedOpened, excursions: r.excursionsOpened });
  }, t("errors.scanFailed"));

  const trimmedReason = reason.trim();
  // Built from the same selection, closure and reason that sign() sends.
  const signatureDetails = {
    facts: [
      { label: t("deviations.factCount"), value: String(chosen.length) },
      ...(chosen.length > 0 && chosen.length <= LISTED_IN_SIGNATURE
        ? [{ label: t("deviations.factDeviations"), value: chosen.map((d) => `${d.number} (${d.target})`).join("\n") }] : []),
      { label: t("deviations.factClosure"), value: t(CLOSURE_KEY[closure]) }
    ],
    reason: { label: t("commonFields.reason"), value: trimmedReason },
    warning: closure === "NotApplicableBeforeGoLive" ? t("deviations.skipWarning") : undefined
  };

  // Errors propagate to SignatureDialog, which shows them and stays open.
  const sign = async (password: string) => {
    const outcome = await MonitoringDeviationApi.close(chosen.map((d) => ({ id: d.id, version: d.version })), closure, {
      reason: trimmedReason,
      password
    });
    setSigning(false);
    setClosing(false);
    setReason("");
    setMessage(null);
    if (outcome.kind === "waiting") {
      setWaitingRequest({
        requestId: outcome.requestId,
        requiredSigner: outcome.request.requiredSigner,
        deliveryWarning: outcome.deliveryWarning
      });
    }
    await load();
  };

  const droppedText = dropped ? t("deviations.droppedFromSelection", { items: dropped }) : undefined;
  const nothingLeft = signing && chosen.length === 0 ? t("deviations.nothingLeftToClose") : undefined;

  const openClose = () => {
    setDropped(null);
    setReloadError(null);
    setClosure(closureOptions[0] === "NotApplicableBeforeGoLive" ? "Justified" : closureOptions[0]);
    setReason("");
    setClosing(true);
  };

  const renderDueText = (items: Deviation[]) => {
    const first = items.reduce((a, b) => (a.dueDate <= b.dueDate ? a : b));
    return (
      <Trans
        i18nKey={first.pastDue ? "deviations.pastDueSince" : "deviations.dueDate"}
        ns="monitoring"
        values={{ date: first.dueDate }}
        components={{ ltr: <Ltr>{null}</Ltr> }}
      />
    );
  };

  return (
    <Stack spacing={2}>
      {error && <Alert severity="error">{error}</Alert>}
      {message && <Alert severity="success">{message}</Alert>}
      {droppedText && !signing && <Alert severity="warning" onClose={() => setDropped(null)}>{droppedText}</Alert>}
      {waitingRequest && (
        <SentForSignatureAlert
          requestId={waitingRequest.requestId}
          requiredSigner={waitingRequest.requiredSigner}
          deliveryWarning={waitingRequest.deliveryWarning}
          onClose={() => setWaitingRequest(null)}
        />
      )}
      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap", mb: 1 }}>
          <Typography sx={{ fontWeight: 600 }}>{t("deviations.title")}</Typography>
          {list && (
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
              <Trans i18nKey="deviations.openCount" ns="monitoring" values={{ count: list.openCount }} components={{ ltr: <Ltr>{null}</Ltr> }} />
              {list.pastDueCount > 0 && (
                <Trans i18nKey="deviations.pastDueCount" ns="monitoring" values={{ count: list.pastDueCount }} components={{ ltr: <Ltr>{null}</Ltr> }} />
              )}
            </Typography>
          )}
          <ToggleButtonGroup exclusive size="small" value={show} aria-label={t("deviations.showAria")} onChange={(_, v) => { if (v) setShow(v); }} sx={{ ml: "auto" }}>
            <ToggleButton value="Open">{t("deviations.open")}</ToggleButton>
            <ToggleButton value="Closed">{t("deviations.closed")}</ToggleButton>
          </ToggleButtonGroup>
          {canManage && <Button variant="outlined" size="small" disabled={busy} onClick={() => void scan()}>{t("deviations.scanNow")}</Button>}
          {canApprove && show === "Open" && (
            <Button variant="contained" size="small" disabled={busy || chosen.length === 0 || chosenKinds.size > 1} onClick={openClose}>
              <Trans i18nKey="deviations.closeSelected" ns="monitoring" values={{ count: chosen.length }} components={{ ltr: <Ltr>{null}</Ltr> }} />
            </Button>
          )}
        </Box>
        {chosenKinds.size > 1 && (
          <Alert severity="info" sx={{ mb: 1 }}>{t("deviations.mixedKindsInfo")}</Alert>
        )}
        <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
          {t("deviations.subtitle")}
        </Typography>
      </Paper>

      {list && list.items.length === 0 && (
        <Typography sx={{ color: "text.secondary" }}>{show === "Open" ? t("deviations.noOpen") : t("deviations.noClosed")}</Typography>
      )}

      {excursions.length > 0 && (
        <Paper variant="outlined" sx={{ p: 1.5 }}>
          <Typography sx={{ fontWeight: 600, mb: 0.5 }}>
            <Trans i18nKey="deviations.excursionsHeading" ns="monitoring" values={{ count: excursions.length }} components={{ ltr: <Ltr>{null}</Ltr> }} />
          </Typography>
          {excursions.map((d) => (
            <Box key={d.id} sx={{ display: "flex", gap: 1, alignItems: "flex-start", py: 0.75, borderBottom: 1, borderColor: "divider" }}>
              {canApprove && show === "Open" && (
                <Checkbox
                  size="small"
                  disabled={!!d.waiting}
                  checked={selected.has(d.id)}
                  onChange={(e) => toggle([d.id], e.target.checked)}
                  slotProps={{ input: { "aria-label": t("deviations.selectItem", { name: d.number }) } }}
                />
              )}
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}><Ltr>{d.number}</Ltr></Typography>
                <Typography sx={{ fontSize: 13 }}>{d.description}</Typography>
                {d.waiting && (
                  <Box sx={{ mt: 0.75 }}>
                    <SignatureRequestNotice requests={[d.waiting]} />
                  </Box>
                )}
                <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", mt: 0.5, alignItems: "center" }}>
                  <Button size="small" onClick={() => onPick(d.occurrenceId)}>{t("deviations.openOccurrence")}</Button>
                  {d.followUpOccurrenceId && <Button size="small" onClick={() => onPick(d.followUpOccurrenceId!)}>{t("deviations.openFollowUp")}</Button>}
                  {d.status === "Open" && (
                    <RaiseDeviationButton
                      sourceKind="monitoringDeviation"
                      sourceId={d.id}
                      sourceVersion={d.version}
                      initialTitle={d.number}
                      initialDescription={d.description}
                      onRaised={() => void load()}
                    />
                  )}
                  <Typography sx={{ fontSize: 12, color: d.pastDue ? "error.main" : "text.secondary" }}>
                    {d.status === "Open" ? renderDueText([d]) : (
                      <Trans
                        i18nKey="deviations.closedInline"
                        ns="monitoring"
                        values={{ date: d.closedAt?.slice(0, 10) ?? "", reason: d.closureReason ?? "" }}
                        components={{ ltr: <Ltr>{null}</Ltr> }}
                      />
                    )}
                  </Typography>
                </Box>
                <Box sx={{ mt: 1 }}>
                  <QualityRecordsPanel targetType="MonitoringDeviation" targetId={d.id} compact />
                </Box>
              </Box>
              <StatusPill tone={d.status === "Open" ? "detected" : "notDetected"} symbol={d.status === "Open" ? "▲" : "✓"}>
                {d.status === "Open" ? t("deviations.open") : t("deviations.closed")}
              </StatusPill>
            </Box>
          ))}
        </Paper>
      )}

      {missed.length > 0 && (
        <Paper variant="outlined" sx={{ p: 1.5 }}>
          <Typography sx={{ fontWeight: 600, mb: 0.5 }}>
            <Trans
              i18nKey="deviations.missedHeading"
              ns="monitoring"
              count={missed.length}
              values={{ count: missed.length }}
              components={{ ltr: <Ltr>{null}</Ltr> }}
            />
          </Typography>
          {missed.map((g) => {
            const selectableIds = g.items.filter((d) => !d.waiting).map((d) => d.id);
            const picked = selectableIds.filter((id) => selected.has(id)).length;
            const waitingNotices = uniqueWaiting(g.items);
            return (
              <Box key={g.key} sx={{ display: "flex", gap: 1, alignItems: "flex-start", py: 1, borderBottom: 1, borderColor: "divider" }}>
                {canApprove && show === "Open" && (
                  <Checkbox
                    size="small"
                    disabled={selectableIds.length === 0}
                    checked={selectableIds.length > 0 && picked === selectableIds.length}
                    indeterminate={picked > 0 && picked < selectableIds.length}
                    onChange={(e) => toggle(selectableIds, e.target.checked)}
                    slotProps={{ input: { "aria-label": t("deviations.selectItem", { name: g.target }) } }}
                  />
                )}
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 14, fontWeight: 600 }}><Ltr>{g.target}</Ltr></Typography>
                  <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                    {g.group ? `${g.group} · ` : ""}{t(CATEGORY_KEY[g.category])}{show === "Open" ? <> · {renderDueText(g.items)}</> : ""}
                  </Typography>
                  {waitingNotices.length > 0 && (
                    <Box sx={{ mt: 0.75 }}>
                      <SignatureRequestNotice requests={waitingNotices} />
                    </Box>
                  )}
                  <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.5, mt: 0.5 }}>
                    <Typography sx={{ fontSize: 12, color: "text.secondary", mr: 0.5 }}>{t("deviations.missedOn")}</Typography>
                    {g.items.map((d) => {
                      const short = formatShortDate(occurrenceDate(d), thisYear, t);
                      return (
                        <ButtonBase
                          key={d.id} onClick={() => onPick(d.occurrenceId)} aria-label={`${g.target}, ${short}`}
                          sx={{ px: 0.75, py: 0.125, borderRadius: 1, fontSize: 12, color: tokens.text, bgcolor: tokens.bg, border: `1px solid ${tokens.border}`, "&:hover": { filter: "brightness(0.96)" } }}
                        >
                          <Ltr>{short}</Ltr>
                        </ButtonBase>
                      );
                    })}
                  </Box>
                  {show === "Closed" && g.items[0].closureReason && (
                    <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5 }}>
                      <Trans
                        i18nKey="deviations.closedLine"
                        ns="monitoring"
                        values={{ date: g.items[0].closedAt?.slice(0, 10) ?? "", reason: g.items[0].closureReason }}
                        components={{ ltr: <Ltr>{null}</Ltr> }}
                      />
                    </Typography>
                  )}
                </Box>
                <StatusPill tone={show === "Open" ? "detected" : "notDetected"} symbol={show === "Open" ? "▲" : "✓"}>
                  <Trans
                    i18nKey={show === "Open" ? "deviations.pillOpenCount" : "deviations.pillClosedCount"}
                    ns="monitoring"
                    values={{ count: g.items.length }}
                    components={{ ltr: <Ltr>{null}</Ltr> }}
                  />
                </StatusPill>
              </Box>
            );
          })}
        </Paper>
      )}

      <FloatingDialog
        open={closing && !signing}
        title={
          <Trans
            i18nKey="deviations.closeDialogTitle"
            ns="monitoring"
            count={chosen.length}
            values={{ count: chosen.length }}
            components={{ ltr: <Ltr>{null}</Ltr> }}
          />
        }
        onClose={() => setClosing(false)}
        maxWidth="sm"
        actions={
          <>
            <Button onClick={() => setClosing(false)}>{t("commonFields.cancel")}</Button>
            <Button variant="contained" disabled={trimmedReason.length < 5 || chosen.length === 0} onClick={() => setSigning(true)}>{t("commonFields.continueToSign")}</Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <RadioGroup value={closure} onChange={(e) => setClosure(e.target.value as DeviationClosure)}>
            {closureOptions.map((c) => <FormControlLabel key={c} value={c} control={<Radio />} label={t(CLOSURE_KEY[c])} />)}
          </RadioGroup>
          {closure === "NotApplicableBeforeGoLive" && (
            <Alert severity="warning">{t("deviations.skipWarning")}</Alert>
          )}
          <TextField
            label={t("commonFields.reason")} required multiline minRows={2} value={reason}
            onChange={(e) => setReason(e.target.value)} helperText={t("commonFields.minChars", { min: 5 })}
          />
        </Stack>
      </FloatingDialog>

      <SignatureDialog
        open={signing}
        meaningStatement={meaning.text ?? ""}
        details={signatureDetails}
        stepName={t("deviations.closeStep")}
        confirmLabel={t("deviations.closeConfirm")}
        reloadCodes={RELOAD_CODES}
        onReload={() => void reloadKeepSelection()}
        warning={droppedText}
        blockedReason={reloadError ?? nothingLeft}
        blockedAction={reloadError ? { label: t("common:actions.retry"), onClick: () => void reloadKeepSelection() } : undefined}
        onCancel={() => { setSigning(false); setReloadError(null); }}
        onConfirm={sign}
      />
    </Stack>
  );
}
