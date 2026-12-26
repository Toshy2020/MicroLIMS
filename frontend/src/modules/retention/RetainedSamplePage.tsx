import { useCallback, useState } from "react";
import { Alert, Box, Button, Link, Paper, Stack, Typography } from "@mui/material";
import { Link as RouterLink, useLocation, useParams } from "react-router-dom";
import { LabPage, PartialOutageBanner, RegisterTable } from "../../components/lab";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { PrintLabelButton } from "../../components/labels/PrintLabelButton";
import { SectionTitle } from "../../components/SectionTitle";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import type { RetainedSampleEventDto, RetainedSampleSummaryDto } from "../../services/retentionService";
import { RecordFacts } from "../stability/recordContext";
import { useReturnFocus } from "../stability/useReturnFocus";
import { backTo, pageHeading, positiveInt } from "./pageAddress";
import { UnknownRecord } from "./UnknownRecord";
import { useStabilityRead } from "../stability/useStabilityRead";
import { CorrectEventDialog } from "./CorrectEventDialog";
import { formatLocation, retainedFacts } from "./recordFacts";
import { formatLabCalendarDate } from "../../utils/formatDate";
import { Ellipsis, formatUtcTimestamp, numericStyle, ReadState, RetentionStatus } from "./RetentionFields";
import { ScanMoveDialog } from "./ScanMoveDialog";
import { WithdrawDialog } from "./WithdrawDialog";

const LIST = "/retention/samples";

export function RetainedSamplePage() {
  const { t } = useTranslation("retention");
  const { id = "" } = useParams();
  const back = backTo(LIST, useLocation().state);
  const recordId = positiveInt(id);
  if (recordId === undefined) return <UnknownRecord kind="sample" back={back} />;
  const backLink = (
    <Link component={RouterLink} to={back} sx={{ alignSelf: "flex-start", py: 0.5 }}>
      {t("record.backToSamples")}
    </Link>
  );
  // Keyed by id: another record never starts with the previous one on screen.
  return <RetainedSampleRecord key={id} id={recordId} backLink={backLink} />;
}

function RetainedSampleRecord({ id, backLink }: { id: number; backLink: React.ReactNode }) {
  const { t } = useTranslation("retention");
  const { permissions } = useAuth();
  const canMove = permissions.includes(PERMISSIONS.RETENTION_MOVE);
  const canManage = permissions.includes(PERMISSIONS.RETENTION_MANAGE);

  const load = useCallback((signal: AbortSignal) => retentionService.getSample(id, signal), [id]);
  const loadSections = useCallback((signal: AbortSignal) => laboratorySectionService.getSections(signal), []);
  const read = useStabilityRead(load);
  const sectionsRead = useStabilityRead(loadSections);
  const detail = read.data;
  const blocked = read.stale;
  const focus = useReturnFocus(blocked, pageHeading);
  useBreadcrumb(detail?.summary.number ?? null);

  const [moveSample, setMoveSample] = useState<RetainedSampleSummaryDto | null>(null);
  const [withdrawSample, setWithdrawSample] = useState<RetainedSampleSummaryDto | null>(null);
  const [correctTarget, setCorrectTarget] = useState<{ sample: RetainedSampleSummaryDto; event: RetainedSampleEventDto } | null>(null);

  function saved() {
    setMoveSample(null);
    setWithdrawSample(null);
    setCorrectTarget(null);
    read.retry();
    focus.restore();
  }

  const sectionNameById = new Map((sectionsRead.data ?? []).map((s) => [s.sectionId, s.sectionName]));
  const sample = detail?.summary;
  const locked = sample?.status === "DisposalRequested" || sample?.status === "Disposed";

  return (
    <LabPage title={sample?.number ?? t("record.sampleTitle")}>
      {backLink}
      <PartialOutageBanner sources={sectionsRead.error ? [t("fields.section")] : []} onRetry={sectionsRead.retry} />
      {read.error !== undefined && <ReadState error={read.error} retry={read.retry} />}
      {!detail || !sample ? (
        read.error === undefined && <ReadState />
      ) : (
        <Box aria-busy={read.loading || undefined} onFocusCapture={focus.onFocusCapture}>
          <Stack spacing={2}>
            {blocked && read.loading && (
              <Typography variant="body2" role="status">{t("record.updating")}</Typography>
            )}
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Stack spacing={1.5} sx={{ alignItems: "flex-start" }}>
                <RetentionStatus value={sample.status} />
                <RecordFacts
                  facts={[
                    ...retainedFacts(t, sample).slice(1, 3),
                    { label: t("register.sampleRef"), value: sample.sampleReferenceNumber },
                    { label: t("fields.section"), value: sectionNameById.get(sample.sectionId) ?? `#${sample.sectionId}` },
                    { label: t("register.quantity"), value: `${sample.remainingQuantity} / ${sample.initialQuantity} ${sample.unit}` },
                    ...retainedFacts(t, sample).slice(4),
                    { label: t("register.retentionEndDate"), value: sample.retentionEndDate ? formatLabCalendarDate(sample.retentionEndDate) : t("common:retentionPeriodNotSet") }
                  ]}
                />
                <PrintLabelButton
                  target={{
                    entityType: "RetainedSample",
                    entityId: sample.id,
                    code: sample.number,
                    displayName: sample.itemName ? `${sample.number} — ${sample.itemName}` : sample.number
                  }}
                />
              </Stack>
            </Paper>

            <Box component="section" aria-label={t("events.title")}>
              <Stack spacing={2}>
                <Stack direction="row" spacing={1} sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
                  <SectionTitle>{t("events.title")}</SectionTitle>
                  {canMove && (
                    <Stack direction="row" spacing={1}>
                      <Button variant="outlined" size="small" disabled={locked || blocked} onClick={() => setMoveSample(sample)}>
                        {t("register.move")}
                      </Button>
                      <Button variant="outlined" size="small" disabled={locked || blocked} onClick={() => setWithdrawSample(sample)}>
                        {t("register.withdraw")}
                      </Button>
                    </Stack>
                  )}
                </Stack>
                {locked && <Alert severity="info">{t("gates.disposalLocked")}</Alert>}
                <RegisterTable<RetainedSampleEventDto>
                  label={t("events.title")}
                  tableKey="retention.events"
                  rows={detail.events}
                  getRowId={(row) => row.id}
                  empty={{ title: t("events.empty") }}
                  columns={[
                    {
                      key: "occurredAtUtc",
                      label: t("events.occurredAt"),
                      sortable: true,
                      render: (ev) => (
                        <Box component="span" sx={numericStyle}>
                          {formatUtcTimestamp(ev.occurredAtUtc)}
                        </Box>
                      )
                    },
                    {
                      key: "kind",
                      label: t("events.kind"),
                      sortable: true,
                      render: (ev) => t(`events.kinds.${ev.kind}`, { defaultValue: ev.kind })
                    },
                    {
                      key: "actorName",
                      label: t("events.actor"),
                      sortable: true
                    },
                    {
                      key: "locations",
                      label: t("events.movement"),
                      render: (ev) => {
                        const fromLoc = formatLocation(ev.fromLocationCode, ev.fromPosition);
                        const toLoc = ev.toSectionId
                          ? `${sectionNameById.get(ev.toSectionId) ?? `#${ev.toSectionId}`}${ev.toLocationCode ? ` · ${formatLocation(ev.toLocationCode, ev.toPosition)}` : ""}`
                          : formatLocation(ev.toLocationCode, ev.toPosition);
                        if (fromLoc === "—" && toLoc === "—") return "—";
                        return `${fromLoc} → ${toLoc}`;
                      }
                    },
                    {
                      key: "quantityDelta",
                      label: t("events.delta"),
                      numeric: true,
                      sortable: true,
                      render: (ev) =>
                        ev.quantityDelta !== null ? (
                          <Box component="span" sx={numericStyle}>
                            {ev.quantityDelta > 0 ? `+${ev.quantityDelta}` : String(ev.quantityDelta)}
                          </Box>
                        ) : (
                          "—"
                        )
                    },
                    {
                      key: "reason",
                      label: t("events.reason"),
                      render: (ev) => {
                        const text = [
                          ev.reason ?? ev.purpose,
                          ev.oosNumber ? `${t("events.oosRef")}: ${ev.oosNumber}` : null,
                          ev.correctsEventId ? `${t("events.correctsRef")}: #${ev.correctsEventId}` : null
                        ]
                          .filter(Boolean)
                          .join(" · ");
                        return text ? <Ellipsis value={text} /> : "—";
                      }
                    }
                  ]}
                  rowActions={
                    canManage && !locked && !blocked
                      ? (ev) => [
                          {
                            label: t("correct.action"),
                            onClick: () => setCorrectTarget({ sample, event: ev })
                          }
                        ]
                      : undefined
                  }
                />
              </Stack>
            </Box>
          </Stack>
        </Box>
      )}

      <ScanMoveDialog open={moveSample !== null} initialSample={moveSample} onClose={() => setMoveSample(null)} onSuccess={saved} />
      <WithdrawDialog open={withdrawSample !== null} sample={withdrawSample} onClose={() => setWithdrawSample(null)} onSuccess={saved} />
      <CorrectEventDialog
        open={correctTarget !== null}
        sample={correctTarget?.sample ?? null}
        event={correctTarget?.event ?? null}
        onClose={() => setCorrectTarget(null)}
        onSuccess={saved}
      />
    </LabPage>
  );
}
