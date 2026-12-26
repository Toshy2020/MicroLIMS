import { useCallback, useEffect, useState } from "react";
import { Box, Button, Link, Stack, TextField, Typography } from "@mui/material";
import { Link as RouterLink, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { LabPage, PartialOutageBanner, RegisterTable } from "../../components/lab";
import { PrintLabelButton } from "../../components/labels/PrintLabelButton";
import { SectionTitle } from "../../components/SectionTitle";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { retainedSampleStatuses, retentionService } from "../../services/retentionService";
import type { RetainedSampleSummaryDto } from "../../services/retentionService";
import { useReturnFocus } from "../stability/useReturnFocus";
import { allowedPageSize, pageHeading, positiveInt } from "./pageAddress";
import { UnknownRecord } from "./UnknownRecord";
import { useStabilityRead } from "../stability/useStabilityRead";
import { formatLocation } from "./recordFacts";
import { formatLabCalendarDate } from "../../utils/formatDate";
import { Choice, Ellipsis, formatUtcTimestamp, idStyle, numericStyle, ReadState, RetentionStatus } from "./RetentionFields";
import { ScanMoveDialog } from "./ScanMoveDialog";
import { WithdrawDialog } from "./WithdrawDialog";

const recordPath = (id: number) => `/retention/samples/${id}`;
const SEARCH_DELAY_MS = 300;

export function RetainedSamplesPage() {
  const oldId = useSearchParams()[0].get("id");
  // Old links named the record in the query.
  if (oldId === null) return <RetainedSampleRegister />;
  const id = positiveInt(oldId);
  return id === undefined ? <UnknownRecord kind="sample" /> : <Navigate to={recordPath(id)} replace />;
}

function RetainedSampleRegister() {
  const { t } = useTranslation("retention");
  const { permissions } = useAuth();
  const canMove = permissions.includes(PERMISSIONS.RETENTION_MOVE);
  const canManage = permissions.includes(PERMISSIONS.RETENTION_MANAGE);
  const navigate = useNavigate();
  const location = useLocation();
  const here = location.pathname + location.search;
  const [searchParams, setSearchParams] = useSearchParams();

  // Filters and page live in the URL, under names the table's own state does not use.
  const search = searchParams.get("search") ?? "";
  const status = retainedSampleStatuses.find((s) => s === searchParams.get("status"));
  const locationId = positiveInt(searchParams.get("location"));
  const page = positiveInt(searchParams.get("p")) ?? 1;
  const pageSize = allowedPageSize(searchParams.get("ps"));

  const change = useCallback(
    (values: Record<string, string | undefined>) =>
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [key, value] of Object.entries(values)) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          return next;
        },
        { replace: true }
      ),
    [setSearchParams]
  );

  const [typed, setTyped] = useState(search);
  useEffect(() => setTyped(search), [search]);
  useEffect(() => {
    if (typed === search) return;
    const timer = setTimeout(() => change({ search: typed, p: undefined }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed, search, change]);

  const [moveDialog, setMoveDialog] = useState<{ open: boolean; sample: RetainedSampleSummaryDto | null }>({
    open: false,
    sample: null
  });
  const [withdrawSample, setWithdrawSample] = useState<RetainedSampleSummaryDto | null>(null);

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

  const samplesRead = useStabilityRead(loadSamples);
  const locationsRead = useStabilityRead(loadLocations);
  const outTooLongRead = useStabilityRead(loadOutTooLong);
  const samples = samplesRead.data;
  const overdue = outTooLongRead.data ?? [];
  const focus = useReturnFocus(samplesRead.stale, pageHeading);

  function saved() {
    setMoveDialog({ open: false, sample: null });
    setWithdrawSample(null);
    samplesRead.retry();
    if (canManage) outTooLongRead.retry();
    focus.restore();
  }

  const recordLink = (row: RetainedSampleSummaryDto) => (
    <Link
      component={RouterLink}
      to={recordPath(row.id)}
      state={{ from: here }}
      sx={{ ...idStyle, display: "inline-block", py: 0.5, whiteSpace: "nowrap" }}
    >
      {row.number}
    </Link>
  );

  const outageSources = [
    ...(locationsRead.error ? [t("locations.title")] : []),
    ...(canManage && outTooLongRead.error ? [t("register.outTooLongTitle")] : [])
  ];

  return (
    <LabPage
      title={t("register.title")}
      subtitle={t("register.subtitle")}
      actions={
        canMove && (
          <Box component="span" onFocusCapture={focus.onFocusCapture}>
            <Button variant="contained" onClick={() => setMoveDialog({ open: true, sample: null })}>
              {t("register.scanMove")}
            </Button>
          </Box>
        )
      }
      filters={
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
          <TextField label={t("register.search")} value={typed} onChange={(e) => setTyped(e.target.value)} />
          <Choice
            optional
            emptyLabel={t("filters.allStatuses")}
            label={t("fields.status")}
            value={status ?? ""}
            onChange={(val) => change({ status: val, p: undefined })}
            items={retainedSampleStatuses.map((s) => ({ value: s, label: t(`status.${s}`) }))}
          />
          <Choice
            optional
            emptyLabel={t("filters.allLocations")}
            label={t("fields.location")}
            value={locationId !== undefined ? String(locationId) : ""}
            onChange={(val) => change({ location: val, p: undefined })}
            items={(locationsRead.data ?? []).map((l) => ({ value: String(l.id), label: `${l.code} · ${l.name}` }))}
          />
        </Stack>
      }
    >
      <PartialOutageBanner
        sources={outageSources}
        onRetry={() => {
          locationsRead.retry();
          if (canManage) outTooLongRead.retry();
        }}
      />

      {canManage && !outTooLongRead.error && overdue.length > 0 && (
        <Box component="section" aria-label={t("register.outTooLongTitle")}>
          <SectionTitle>{t("register.outTooLongTitle")}</SectionTitle>
          <RegisterTable<RetainedSampleSummaryDto>
            label={t("register.outTooLongTitle")}
            tableKey="retention.outTooLong"
            rows={overdue}
            getRowId={(row) => row.id}
            empty={{ title: t("register.outTooLongEmpty") }}
                        columns={[
              {
                key: "number",
                label: t("register.number"),
                sortable: true,
                render: recordLink
              },
              {
                key: "sampleReferenceNumber",
                nowrap: true,
                label: t("register.sampleRef"),
                sortable: true,
                render: (row) => (
                  <Box component="span" sx={{ ...idStyle, whiteSpace: "nowrap" }}>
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
                nowrap: true,
                label: t("register.checkedOutAt"),
                sortable: true,
                render: (row) =>
                  row.lastCheckedOutAtUtc ? (
                    <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>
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

      {samplesRead.error !== undefined && <ReadState error={samplesRead.error} retry={samplesRead.retry} />}
      {samplesRead.stale && samplesRead.loading && (
        <Typography variant="body2" role="status">{t("record.updating")}</Typography>
      )}
      {(samples !== undefined || samplesRead.error === undefined) && (
        <Box aria-busy={samplesRead.loading || undefined} onFocusCapture={focus.onFocusCapture} sx={{ "& .MuiTableCell-root": { px: 1 } }}>
          <RegisterTable<RetainedSampleSummaryDto>
            label={t("register.title")}
            tableKey="retention.register"
            rows={samples?.items ?? []}
            loading={!samples}
            getRowId={(row) => row.id}
            empty={{ title: t("register.empty") }}
            columns={[
              {
                key: "number",
                nowrap: true,
                label: t("register.number"),
                render: recordLink
              },
              {
                key: "sampleReferenceNumber",
                nowrap: true,
                label: t("register.sampleRef"),
                render: (row) => (
                  <Box component="span" sx={{ ...idStyle, whiteSpace: "nowrap" }}>
                    {row.sampleReferenceNumber}
                  </Box>
                )
              },
              {
                key: "itemName",
                label: t("register.item"),
                render: (row) => (row.itemName ? <Ellipsis value={row.itemName} maxWidth={140} /> : "—")
              },
              {
                key: "batchNumber",
                nowrap: true,
                label: t("register.batch"),
                render: (row) => (
                  <Box component="span" sx={{ ...idStyle, whiteSpace: "nowrap" }}>
                    {row.batchNumber ?? "—"}
                  </Box>
                )
              },
              {
                key: "remainingQuantity",
                nowrap: true,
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
                exportValue: (row) => formatLocation(row.locationCode, row.position),
                render: (row) => (
                  <Box sx={{ ...idStyle, whiteSpace: "nowrap" }}>
                    <span>{row.locationCode ?? "—"}</span>
                    {row.position && (
                      <Typography variant="caption" color="text.secondary" sx={{ ...idStyle, display: "block" }}>
                        {`(${row.position})`}
                      </Typography>
                    )}
                  </Box>
                )
              },
              {
                key: "retentionEndDate",
                label: t("register.retentionEndDate"),
                render: (row) =>
                  row.retentionEndDate ? (
                    <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>
                      {formatLabCalendarDate(row.retentionEndDate)}
                    </Box>
                  ) : (
                    // Two lines at most.
                    <Box component="span" sx={{ display: "inline-block", minWidth: 100 }}>
                      {t("common:retentionPeriodNotSet")}
                    </Box>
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
                    iconOnly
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
                onClick: () => void navigate(recordPath(row.id), { state: { from: here } })
              },
              ...(canMove && !samplesRead.stale && row.status !== "DisposalRequested" && row.status !== "Disposed"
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
              page: (samples?.page ?? page) - 1,
              pageSize,
              totalCount: samples?.totalCount ?? 0,
              onPageChange: (next) => change({ p: next > 0 ? String(next + 1) : undefined }),
              onPageSizeChange: (size) => change({ ps: size === 25 ? undefined : String(size), p: undefined })
            }}
          />
        </Box>
      )}

      <ScanMoveDialog
        open={moveDialog.open}
        initialSample={moveDialog.sample}
        onClose={() => setMoveDialog({ open: false, sample: null })}
        onSuccess={saved}
      />
      <WithdrawDialog
        open={Boolean(withdrawSample)}
        sample={withdrawSample}
        onClose={() => setWithdrawSample(null)}
        onSuccess={saved}
      />
    </LabPage>
  );
}
