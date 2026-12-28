import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Box, Button, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import { DialogBodySkeleton } from "../../../components/DialogBodySkeleton";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { Ltr } from "../../../components/Ltr";
import { MetaBadge } from "../../../components/StatusBadge";
import { i18n, useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { serverMessage } from "../../../utils/errorMessage";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { ErrorMonitoringService } from "../services/ErrorMonitoringService";
import type { ErrorSeverity, IncidentDetail, IncidentListItem } from "../types/errorMonitoringTypes";
import { SEVERITIES } from "../types/errorMonitoringTypes";
import { SeverityBadge } from "./IncidentBadges";

export interface IncidentDetailActions {
  // The typed resolution notes live in the page, which asks before they are discarded.
  onNotesChange: (incidentId: string, notes: string) => void;
  onResolved: (incidentId: string) => void;
  onChanged: () => void;
  // An action that failed after this detail had left the screen.
  onActionFailed: (message: string) => void;
}

interface Props extends IncidentDetailActions {
  incident: IncidentListItem;
  notes: string;
}

// Expanded row: the child ErrorLog entries with their full context, plus
// the two triage actions. Deliberately not a dialog - the admin is
// comparing entries within one incident, and a modal would hide the list.
export function IncidentRowDetail({ incident, notes, onNotesChange, onResolved, onChanged, onActionFailed }: Props) {
  const { t } = useTranslation("errorMonitoring");
  const [detail, setDetail] = useState<IncidentDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const restoreFocusRef = useRef(false);

  // A newer load cancels the one before it. What is on screen stays there until the answer arrives.
  const load = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const next = await ErrorMonitoringService.get(incident.id, controller.signal);
      if (controller.signal.aborted) return;
      setDetail(next);
      setLoadError(null);
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      setLoadError(serverMessage(err) ?? i18n.t("errors.detail", { ns: "errorMonitoring" }));
    }
  }, [incident.id]);

  useEffect(() => {
    void load();
    return () => requestRef.current?.abort();
  }, [load]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // The button that was used is disabled and may be gone; keep focus in the detail.
  useEffect(() => {
    if (busy || !restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    const active = document.activeElement;
    if (!active || active === document.body || active.matches(":disabled")) rootRef.current?.focus();
  }, [busy]);

  const act = async (action: () => Promise<void>, succeeded?: () => void) => {
    restoreFocusRef.current = Boolean(rootRef.current?.contains(document.activeElement));
    setBusy(true);
    setActionError(null);
    try {
      await action();
      succeeded?.();
      await load();
      onChanged();
    } catch (err: unknown) {
      const message = serverMessage(err) ?? i18n.t("errors.action", { ns: "errorMonitoring" });
      if (mountedRef.current) setActionError(message);
      else onActionFailed(message);
    } finally {
      setBusy(false);
    }
  };

  const secondary = { color: "text.secondary" };

  return (
    <Box
      ref={rootRef}
      role="group"
      aria-label={t("row.detail")}
      tabIndex={-1}
      // Long stack traces scroll in their own box instead of widening the table.
      sx={{ contain: "inline-size", minWidth: 0, py: 1 }}
    >
      {actionError && <Alert severity="error" sx={{ mb: 2 }}>{actionError}</Alert>}
      {loadError && (
        <LoadErrorAlert message={loadError} onRetry={() => { setLoadError(null); void load(); }} sx={{ mb: 2 }} />
      )}
      {!detail && !loadError && <DialogBodySkeleton blocks={3} blockHeight={28} />}

      {detail && (
        <>
          <Stack
            direction="row"
            spacing={2}
            useFlexGap
            sx={{
              alignItems: "center",
              flexWrap: "wrap",
              mb: 2
            }}>
            <Typography variant="body2" sx={{ ...secondary, overflowWrap: "anywhere" }}>
              {t("row.correlationId")} <Ltr><Box component="code" sx={{ fontFamily: monospaceFontFamily }}>{detail.correlationId}</Box></Ltr>
            </Typography>

            {detail.status === "Open" ? (
              <>
                <TextField
                  size="small" label={t("row.resolutionNotes")} sx={{ minWidth: { xs: 0, sm: 280 }, width: { xs: "100%", sm: "auto" } }}
                  value={notes} onChange={(e) => onNotesChange(incident.id, e.target.value)} disabled={busy}
                />
                <Button
                  size="small" variant="contained" disabled={busy}
                  onClick={() => act(
                    () => ErrorMonitoringService.resolve(detail.id, notes.trim() || null),
                    () => onResolved(incident.id)
                  )}
                >
                  {t("row.markResolved")}
                </Button>
              </>
            ) : (
              <>
                <Typography variant="body2" sx={{ ...secondary, fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}>
                  {t("row.resolved", { date: detail.resolvedAtUtc ? formatDateTimeWithTimeZone(detail.resolvedAtUtc) : "" })}
                  {detail.resolvedByUserName ? t("row.resolvedBy", { user: detail.resolvedByUserName }) : ""}
                  {detail.resolutionNotes ? t("row.resolvedNotes", { notes: detail.resolutionNotes }) : ""}
                </Typography>
                <Button
                  size="small" variant="outlined" disabled={busy}
                  onClick={() => act(() => ErrorMonitoringService.reopen(detail.id))}
                >
                  {t("row.reopen")}
                </Button>
              </>
            )}
          </Stack>

          <Stack spacing={2}>
            {detail.errorLogs.map((log) => {
              const when = formatDateTimeWithTimeZone(log.occurredAtUtc);
              return (
                <Paper key={log.id} variant="outlined" sx={{ p: 2, minWidth: 0 }}>
                  <Stack
                    direction="row"
                    spacing={1}
                    useFlexGap
                    sx={{
                      alignItems: "center",
                      flexWrap: "wrap",
                      mb: 1
                    }}>
                    <MetaBadge label={log.source} />
                    <SeverityBadge severity={log.effectiveSeverity} />
                    {log.severityOverride && <MetaBadge label={t("row.overridden", { severity: log.severity })} />}
                    <Typography variant="body2" sx={{ ...secondary, fontVariantNumeric: "tabular-nums" }}>
                      {when}
                    </Typography>
                    {log.httpMethod && log.requestPath && (
                      <Typography variant="body2" sx={{ ...secondary, overflowWrap: "anywhere" }}>
                        <Ltr>{log.httpMethod} {log.requestPath}{log.statusCode ? ` -> ${log.statusCode}` : ""}</Ltr>
                      </Typography>
                    )}
                    {!log.httpMethod && log.requestPath && (
                      <Typography variant="body2" sx={{ ...secondary, overflowWrap: "anywhere" }}><Ltr>{log.requestPath}</Ltr></Typography>
                    )}
                    {log.userName && (
                      <Typography variant="body2" sx={secondary}>{t("row.by", { user: log.userName })}</Typography>
                    )}

                    <Box sx={{ flexGrow: 1 }} />

                    <TextField
                      select size="small" label={t("row.override")} sx={{ minWidth: 150 }}
                      value={log.severityOverride ?? ""}
                      disabled={busy}
                      onChange={(e) =>
                        act(() =>
                          ErrorMonitoringService.overrideSeverity(
                            log.id,
                            (e.target.value || null) as ErrorSeverity | null
                          )
                        )
                      }
                    >
                      <MenuItem value="">{t("row.auto", { severity: log.severity })}</MenuItem>
                      {SEVERITIES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
                    </TextField>
                  </Stack>

                  <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{log.exceptionType}</Typography>
                  <Typography variant="body2" sx={{ mb: 1, overflowWrap: "anywhere" }}>{log.message}</Typography>

                  {log.stackTrace && (
                    <CodeBlock label={t("row.stackTraceRegion", { type: log.exceptionType, time: when })} maxHeight={220}>
                      {log.stackTrace}
                    </CodeBlock>
                  )}
                  {log.rawContext && (
                    <CodeBlock label={t("row.contextRegion", { type: log.exceptionType, time: when })} maxHeight={160}>
                      {formatRawContext(log.rawContext)}
                    </CodeBlock>
                  )}
                </Paper>
              );
            })}
          </Stack>
        </>
      )}
    </Box>
  );
}

// A scrolling region of its own, reachable from the keyboard so it can be scrolled without a mouse.
function CodeBlock({ label, maxHeight, children }: { label: string; maxHeight: number; children: string }) {
  return (
    <Box
      component="pre"
      dir="ltr"
      role="region"
      aria-label={label}
      tabIndex={0}
      sx={{
        m: 0, mt: 1, p: 1, fontSize: 12, fontFamily: monospaceFontFamily, maxHeight,
        overflow: "auto", bgcolor: "background.default", borderRadius: 1,
        "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 }
      }}
    >
      {children}
    </Box>
  );
}

function formatRawContext(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
