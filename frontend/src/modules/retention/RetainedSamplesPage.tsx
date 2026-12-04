import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, Paper, Stack, TextField, Typography } from "@mui/material";
import { useSearchParams } from "react-router-dom";
import { LabPage, PartialOutageBanner, RegisterTable } from "../../components/lab";
import { PrintLabelButton } from "../../components/labels/PrintLabelButton";
import { SectionTitle } from "../../components/SectionTitle";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retainedSampleStatuses, retentionService } from "../../services/retentionService";
import type {
  RetainedSampleDetailDto,
  RetainedSampleEventDto,
  RetainedSampleStatus,
  RetainedSampleSummaryDto
} from "../../services/retentionService";
import { CorrectEventDialog } from "./CorrectEventDialog";
import { Choice, Ellipsis, formatUtcTimestamp, idStyle, numericStyle, ReadState, RetentionStatus } from "./RetentionFields";
import { ScanMoveDialog } from "./ScanMoveDialog";
import { useRetentionRead } from "./useRetentionRead";
import { WithdrawDialog } from "./WithdrawDialog";

function formatLocation(locCode: string | null, pos: string | null): string {
  if (!locCode) return "—";
  return pos ? `${locCode} (${pos})` : locCode;
}

export function RetainedSamplesPage() {
  const { t } = useTranslation("retention");
  const { permissions } = useAuth();
  const canMove = permissions.includes(PERMISSIONS.RETENTION_MOVE);
  const canManage = permissions.includes(PERMISSIONS.RETENTION_MANAGE);
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<RetainedSampleStatus | undefined>(undefined);
  const [locationId, setLocationId] = useState<number | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const initialSelected = searchParams.get("id");
  const [selectedId, setSelectedId] = useState<number | null>(
    initialSelected && Number.isFinite(Number(initialSelected)) ? Number(initialSelected) : null
  );
  const [moveDialog, setMoveDialog] = useState<{ open: boolean; sample: RetainedSampleSummaryDto | null }>({
    open: false,
    sample: null
  });
  const [withdrawSample, setWithdrawSample] = useState<RetainedSampleSummaryDto | null>(null);
  const [correctTarget, setCorrectTarget] = useState<{
    sample: RetainedSampleSummaryDto;
    event: RetainedSampleEventDto;
  } | null>(null);

  const loadSamples = useCallback(
    (signal: AbortSignal) =>
      retentionService.listSamples({ status, locationId, search: search || undefined, page, pageSize }, signal),
    [status, locationId, search, page, pageSize]
  );
  const loadLocations = useCallback(
    (signal: AbortSignal) => retentionService.listLocations({ includeInactive: true }, signal),
    []
  );
  const loadOutTooLong = useCallback(
    (signal: AbortSignal) => (canManage ? retentionService.listOutTooLong(signal) : Promise.resolve([])),
    [canManage]
  );
  const loadSections = useCallback((signal: AbortSignal) => laboratorySectionService.getSections(signal), []);
  const loadDetail = useCallback(
    (signal: AbortSignal): Promise<RetainedSampleDetailDto | null> =>
      selectedId !== null ? retentionService.getSample(selectedId, signal) : Promise.resolve(null),
    [selectedId]
  );

  const samplesRead = useRetentionRead(loadSamples);
  const locationsRead = useRetentionRead(loadLocations);
  const outTooLongRead = useRetentionRead(loadOutTooLong);
  const sectionsRead = useRetentionRead(loadSections);
  const detailRead = useRetentionRead(loadDetail);

  useEffect(() => {
    const paramId = searchParams.get("id");
    if (paramId && Number.isFinite(Number(paramId))) {
      setSelectedId(Number(paramId));
    }
  }, [searchParams]);

  const sectionNameById = useMemo(
    () => new Map((sectionsRead.result?.data ?? []).map((s) => [s.sectionId, s.sectionName])),
    [sectionsRead.result?.data]
  );

  function selectSample(id: number) {
    if (selectedId === id) {
      detailRead.retry();
    } else {
      setSelectedId(id);
    }
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("id", String(id));
      return next;
    });
  }

  function refreshAll() {
    samplesRead.retry();
    if (canManage) outTooLongRead.retry();
    if (selectedId !== null) detailRead.retry();
  }

  const outageSources = [
    ...(locationsRead.result?.error ? [t("locations.title")] : []),
    ...(canManage && outTooLongRead.result?.error ? [t("register.outTooLongTitle")] : []),
    ...(sectionsRead.result?.error ? [t("fields.section")] : [])
  ];

  const detail = detailRead.result?.data ?? null;
  const detailLocked =
    detail?.summary.status === "DisposalRequested" || detail?.summary.status === "Disposed";

  return (
    <LabPage
      title={t("register.title")}
      subtitle={t("register.subtitle")}
      actions={
        canMove && (
          <Button variant="contained" onClick={() => setMoveDialog({ open: true, sample: null })}>
            {t("register.scanMove")}
          </Button>
        )
      }
      filters={
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
          <TextField
            label={t("register.search")}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <Choice
            optional
            label={t("fields.status")}
            value={status ?? ""}
            onChange={(val) => {
              setStatus(retainedSampleStatuses.find((s) => s === val));
              setPage(1);
            }}
            items={retainedSampleStatuses.map((s) => ({
              value: s,
              label: t(`status.${s}`)
            }))}
          />
          <Choice
            optional
            label={t("fields.location")}
            value={locationId !== undefined ? String(locationId) : ""}
            onChange={(val) => {
              setLocationId(val ? Number(val) : undefined);
              setPage(1);
            }}
            items={(locationsRead.result?.data ?? []).map((l) => ({
              value: String(l.id),
              label: `${l.code} · ${l.name}`
            }))}
          />
        </Stack>
      }
    >
      <PartialOutageBanner
        sources={outageSources}
        onRetry={() => {
          locationsRead.retry();
          if (canManage) outTooLongRead.retry();
          sectionsRead.retry();
        }}
      />

      {samplesRead.result?.error ? (
        <ReadState error={samplesRead.result.error} retry={samplesRead.retry} />
      ) : (
        <RegisterTable<RetainedSampleSummaryDto>
          tableKey="retention.register"
          rows={samplesRead.result?.data?.items ?? []}
          loading={!samplesRead.result}
          getRowId={(row) => row.id}
          empty={{ title: t("register.empty") }}
          columns={[
            {
              key: "number",
              label: t("register.number"),
              render: (row) => (
                <Button size="small" sx={idStyle} onClick={() => selectSample(row.id)}>
                  {row.number}
                </Button>
              )
            },
            {
              key: "sampleReferenceNumber",
              label: t("register.sampleRef"),
              render: (row) => (
                <Box component="span" sx={idStyle}>
                  {row.sampleReferenceNumber}
                </Box>
              )
            },
            {
              key: "itemName",
              label: t("register.item"),
              render: (row) => (row.itemName ? <Ellipsis value={row.itemName} /> : "—")
            },
            {
              key: "batchNumber",
              label: t("register.batch"),
              render: (row) => (
                <Box component="span" sx={idStyle}>
                  {row.batchNumber ?? "—"}
                </Box>
              )
            },
            {
              key: "remainingQuantity",
              label: t("register.quantity"),
              numeric: true,
              render: (row) => (
                <Box component="span" sx={numericStyle}>
                  {`${row.remainingQuantity} / ${row.initialQuantity} ${row.unit}`}
                </Box>
              )
            },
            {
              key: "locationCode",
              label: t("fields.location"),
              render: (row) => (
                <Box component="span" sx={idStyle}>
                  {formatLocation(row.locationCode, row.position)}
                </Box>
              )
            },
            {
              key: "retentionEndDate",
              label: t("register.retentionEndDate"),
              render: (row) =>
                row.retentionEndDate ? (
                  <Box component="span" sx={numericStyle}>
                    {row.retentionEndDate}
                  </Box>
                ) : (
                  t("common:retentionPeriodNotSet")
                )
            },
            {
              key: "status",
              label: t("fields.status"),
              render: (row) => <RetentionStatus value={row.status} />
            },
            {
              key: "label",
              label: t("fields.label"),
              render: (row) => (
                <PrintLabelButton
                  target={{
                    entityType: "RetainedSample",
                    entityId: row.id,
                    code: row.number,
                    displayName: row.itemName ? `${row.number} — ${row.itemName}` : row.number
                  }}
                />
              )
            }
          ]}
          rowActions={(row) => [
            {
              label: t("register.viewHistory"),
              onClick: () => selectSample(row.id)
            },
            ...(canMove && row.status !== "DisposalRequested" && row.status !== "Disposed"
              ? [
                  {
                    label: t("register.move"),
                    onClick: () => setMoveDialog({ open: true, sample: row })
                  },
                  {
                    label: t("register.withdraw"),
                    onClick: () => setWithdrawSample(row)
                  }
                ]
              : [])
          ]}
          serverPaged={{
            page: (samplesRead.result?.data?.page ?? page) - 1,
            pageSize,
            totalCount: samplesRead.result?.data?.totalCount ?? 0,
            onPageChange: (next) => setPage(next + 1),
            onPageSizeChange: (size) => {
              setPageSize(size);
              setPage(1);
            }
          }}
        />
      )}

      {canManage && !outTooLongRead.result?.error && (
        <Box component="section" aria-label={t("register.outTooLongTitle")}>
          <SectionTitle>{t("register.outTooLongTitle")}</SectionTitle>
          <RegisterTable<RetainedSampleSummaryDto>
            tableKey="retention.outTooLong"
            rows={outTooLongRead.result?.data ?? []}
            loading={!outTooLongRead.result}
            getRowId={(row) => row.id}
            empty={{ title: t("register.outTooLongEmpty") }}
            columns={[
              {
                key: "number",
                label: t("register.number"),
                sortable: true,
                render: (row) => (
                  <Button size="small" sx={idStyle} onClick={() => selectSample(row.id)}>
                    {row.number}
                  </Button>
                )
              },
              {
                key: "sampleReferenceNumber",
                label: t("register.sampleRef"),
                sortable: true,
                render: (row) => (
                  <Box component="span" sx={idStyle}>
                    {row.sampleReferenceNumber}
                  </Box>
                )
              },
              {
                key: "lastCheckedOutByName",
                label: t("register.holder"),
                sortable: true,
                render: (row) => row.lastCheckedOutByName ?? "—"
              },
              {
                key: "lastCheckedOutAtUtc",
                label: t("register.checkedOutAt"),
                sortable: true,
                render: (row) =>
                  row.lastCheckedOutAtUtc ? (
                    <Box component="span" sx={numericStyle}>
                      {formatUtcTimestamp(row.lastCheckedOutAtUtc)}
                    </Box>
                  ) : (
                    "—"
                  )
              },
              {
                key: "locationCode",
                label: t("fields.location"),
                sortable: true,
                render: (row) => formatLocation(row.locationCode, row.position)
              }
            ]}
          />
        </Box>
      )}

      {selectedId !== null && (
        <Box component="section" aria-label={t("events.title")}>
          <SectionTitle>{t("events.title")}</SectionTitle>
          {detailRead.result?.error ? (
            <ReadState error={detailRead.result.error} retry={detailRead.retry} />
          ) : !detail ? (
            <ReadState />
          ) : (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Stack spacing={2}>
                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  spacing={2}
                  sx={{ justifyContent: "space-between", alignItems: { sm: "center" } }}
                >
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                    <Typography component="h3" variant="h6" sx={idStyle}>
                      {detail.summary.number}
                    </Typography>
                    <RetentionStatus value={detail.summary.status} />
                    <Typography variant="body2" sx={numericStyle}>
                      {`${detail.summary.remainingQuantity} / ${detail.summary.initialQuantity} ${detail.summary.unit}`}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {detail.summary.retentionEndDate ?? t("common:retentionPeriodNotSet")}
                    </Typography>
                  </Stack>
                  {canMove && (
                    <Stack direction="row" spacing={1}>
                      <Button
                        variant="outlined"
                        size="small"
                        disabled={detailLocked}
                        onClick={() => setMoveDialog({ open: true, sample: detail.summary })}
                      >
                        {t("register.move")}
                      </Button>
                      <Button
                        variant="outlined"
                        size="small"
                        disabled={detailLocked}
                        onClick={() => setWithdrawSample(detail.summary)}
                      >
                        {t("register.withdraw")}
                      </Button>
                    </Stack>
                  )}
                </Stack>

                {detailLocked && <Alert severity="info">{t("gates.disposalLocked")}</Alert>}

                <RegisterTable<RetainedSampleEventDto>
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
                    canManage && !detailLocked
                      ? (ev) => [
                          {
                            label: t("correct.action"),
                            onClick: () => setCorrectTarget({ sample: detail.summary, event: ev })
                          }
                        ]
                      : undefined
                  }
                />
              </Stack>
            </Paper>
          )}
        </Box>
      )}

      <ScanMoveDialog
        open={moveDialog.open}
        initialSample={moveDialog.sample}
        onClose={() => setMoveDialog({ open: false, sample: null })}
        onSuccess={() => {
          setMoveDialog({ open: false, sample: null });
          refreshAll();
        }}
      />

      <WithdrawDialog
        open={Boolean(withdrawSample)}
        sample={withdrawSample}
        onClose={() => setWithdrawSample(null)}
        onSuccess={() => {
          setWithdrawSample(null);
          refreshAll();
        }}
      />

      <CorrectEventDialog
        open={Boolean(correctTarget)}
        sample={correctTarget?.sample ?? null}
        event={correctTarget?.event ?? null}
        onClose={() => setCorrectTarget(null)}
        onSuccess={() => {
          setCorrectTarget(null);
          refreshAll();
        }}
      />
    </LabPage>
  );
}
