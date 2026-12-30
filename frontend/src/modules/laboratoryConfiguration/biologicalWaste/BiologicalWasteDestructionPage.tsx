import { useCallback, useEffect, useRef, useState } from "react";
import { Trans } from "react-i18next";
import {
  Alert, Box, Button, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
  useMediaQuery, useTheme
} from "@mui/material";
import { useTranslation } from "../../../i18n";
import { LabPage, RegisterTable, type RegisterColumn } from "../../../components/lab";
import { useTableState } from "../../../components/lab/table/useTableState";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { Ltr } from "../../../components/Ltr";
import { tableHeadSx } from "../../../theme";
import { monospaceFontFamily } from "../../../theme/palette";
import { serverMessage } from "../../../utils/errorMessage";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { RegisterFilterBar } from "../shared/RegisterFilterBar";
import { BiologicalWasteService } from "./services/BiologicalWasteService";
import { RecordDestructionDialog } from "./components/RecordDestructionDialog";
import type { BiologicalWasteDestruction, BiologicalWasteEligible } from "./types/biologicalWasteTypes";

const dt = (v: string) => formatDateTimeWithTimeZone(v);
const TABLE_KEY = "labConfig.biologicalWaste";

const matches = (r: BiologicalWasteDestruction, search: string) => {
  const q = search.toLowerCase().trim();
  return !q || [r.reference, r.autoclaveName, r.autoclaveCode, r.programCode, r.programName, r.cycleNumber, r.signedByName]
    .some((value) => value?.toLowerCase().includes(q));
};

// Biological waste destruction records: one signed record per autoclave
// cycle, covering cryovial vials due for destruction and any other waste
// destroyed in the same cycle.
export function BiologicalWasteDestructionPage() {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  // null until a load succeeded: a failed load is never "no records".
  const [records, setRecords] = useState<BiologicalWasteDestruction[] | null>(null);
  const [eligible, setEligible] = useState<BiologicalWasteEligible | null>(null);
  const [recordsError, setRecordsError] = useState<string | null>(null);
  const [eligibleFailed, setEligibleFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<BiologicalWasteDestruction | null>(null);
  const [recording, setRecording] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const tableState = useTableState(TABLE_KEY);
  const search = tableState.state.search;

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    setLoading(true);
    setRecordsError(null);
    setEligibleFailed(false);
    await Promise.all([
      BiologicalWasteService.getAll(signal)
        .then((data) => { if (!signal.aborted) setRecords(data); })
        .catch((e) => { if (!signal.aborted) setRecordsError(serverMessage(e) ?? t("biologicalWaste.page.loadError")); }),
      BiologicalWasteService.getEligible(signal)
        .then((data) => { if (!signal.aborted) setEligible(data); })
        .catch(() => {
          if (signal.aborted) return;
          // An old count of waiting vials would read as current.
          setEligible(null);
          setEligibleFailed(true);
        })
    ]);
    if (!signal.aborted) setLoading(false);
  }, [t]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  const pendingVials = (eligible?.thawedVials.length ?? 0) + (eligible?.withdrawnBatches.reduce((n, b) => n + b.vialsRemaining, 0) ?? 0);
  const rows = (records ?? []).filter((r) => matches(r, search));
  const firstLoad = records === null;

  const reference = (r: BiologicalWasteDestruction) => (
    <Link
      component="button"
      type="button"
      underline="hover"
      onClick={(e) => { e.stopPropagation(); setSelected(r); }}
      sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, fontSize: "0.875rem", textAlign: "start", minHeight: { xs: 44, sm: 24 } }}
    >
      <Ltr>{r.reference}</Ltr>
    </Link>
  );
  const numeric = { fontVariantNumeric: "tabular-nums" } as const;
  const columns: RegisterColumn<BiologicalWasteDestruction>[] = [
    { key: "reference", label: t("biologicalWaste.page.columns.reference"), sortable: true, nowrap: true, render: reference },
    { key: "cycleStartedAt", label: t("biologicalWaste.page.columns.cycleStarted"), sortable: true, render: (r) => <Box component="span" sx={numeric}>{dt(r.cycleStartedAt)}</Box> },
    { key: "autoclaveName", label: t("biologicalWaste.page.columns.autoclave"), sortable: true },
    { key: "programCode", label: t("biologicalWaste.page.columns.program"), sortable: true, render: (r) => `${r.programCode}: ${r.programName}` },
    { key: "cycleNumber", label: t("biologicalWaste.page.columns.cycleNo"), sortable: true, render: (r) => <Box component="span" sx={numeric}>{r.cycleNumber}</Box> },
    { key: "cryovialItemCount", label: t("biologicalWaste.page.columns.cryovialItems"), sortable: true, render: (r) => <Box component="span" sx={numeric}>{r.cryovialItemCount}</Box> },
    { key: "otherItemCount", label: t("biologicalWaste.page.columns.otherItems"), sortable: true, render: (r) => <Box component="span" sx={numeric}>{r.otherItemCount}</Box> },
    { key: "signedByName", label: t("biologicalWaste.page.columns.signedBy"), sortable: true }
  ];

  const toolbar = (
    <Box sx={{ p: 1.5, borderBottom: 1, borderColor: "divider", bgcolor: "background.paper" }}>
      <RegisterFilterBar
        search={search}
        onSearch={tableState.setSearch}
        searchLabel={t("biologicalWaste.page.search")}
        resultCount={firstLoad ? null : rows.length}
        onRefresh={() => void load()}
        refreshing={loading}
        table={{ tableKey: TABLE_KEY, tableState }}
      />
    </Box>
  );

  return (
    <LabPage
      title={t("biologicalWaste.page.title")}
      actions={
        <Button variant="contained" color="error" fullWidth={isPhone} onClick={() => { setMessage(null); setRecording(true); }}
          sx={{ whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined } }}>
          {t("biologicalWaste.page.recordCycle")}
        </Button>
      }
    >
      {message && <Alert severity="success" onClose={() => setMessage(null)}>{message}</Alert>}
      {pendingVials > 0 && <Alert severity="warning">{t("biologicalWaste.page.awaiting", { count: pendingVials })}</Alert>}
      {eligibleFailed && <LoadErrorAlert message={t("biologicalWaste.page.eligibleFailed")} onRetry={() => void load()} />}
      {recordsError && <LoadErrorAlert message={recordsError} onRetry={() => void load()} />}

      {!(recordsError && firstLoad) && (
        <RegisterTable
          tableKey={TABLE_KEY}
          tableState={tableState}
          toolbar={toolbar}
          columns={columns}
          rows={rows}
          getRowId={(r) => r.id}
          loading={loading && firstLoad}
          onRowClick={setSelected}
          renderPhoneCard={(r) => (
            <Stack spacing={0.75}>
              <Box>{reference(r)}</Box>
              <Typography variant="body2" sx={numeric}>{dt(r.cycleStartedAt)}</Typography>
              <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                {r.autoclaveName} · {r.programCode}: {r.programName} · {t("biologicalWaste.page.columns.cycleNo")} {r.cycleNumber}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t("biologicalWaste.page.columns.cryovialItems")}: {r.cryovialItemCount} · {t("biologicalWaste.page.columns.otherItems")}: {r.otherItemCount}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t("biologicalWaste.page.columns.signedBy")}: {r.signedByName}
              </Typography>
            </Stack>
          )}
          empty={{ title: search.trim() ? t("biologicalWaste.page.emptySearch") : t("biologicalWaste.page.empty") }}
        />
      )}

      <FloatingDialog
        open={!!selected}
        onClose={() => setSelected(null)}
        maxWidth="md"
        title={selected ? t("biologicalWaste.page.detailTitle", { reference: selected.reference }) : ""}
        actions={<Button onClick={() => setSelected(null)}>{t("biologicalWaste.page.close")}</Button>}
      >
        {selected && (
          <>
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)" }, gap: 1, mb: 2 }}>
              <Typography variant="body2">
                <Trans
                  i18nKey="biologicalWaste.page.autoclaveLine"
                  ns="labConfig"
                  values={{ name: selected.autoclaveName, code: selected.autoclaveCode }}
                  components={{ bold: <strong /> }}
                />
              </Typography>
              <Typography variant="body2">
                <Trans
                  i18nKey="biologicalWaste.page.programLine"
                  ns="labConfig"
                  values={{ code: selected.programCode, name: selected.programName }}
                  components={{ bold: <strong /> }}
                />
              </Typography>
              <Typography variant="body2">
                <Trans
                  i18nKey="biologicalWaste.page.parametersLine"
                  ns="labConfig"
                  values={{ temp: selected.temperature, minutes: selected.cycleTimeMinutes, loadType: selected.loadType }}
                  components={{ bold: <strong /> }}
                />
              </Typography>
              <Typography variant="body2">
                <Trans
                  i18nKey="biologicalWaste.page.cycleLine"
                  ns="labConfig"
                  values={{ number: selected.cycleNumber, date: dt(selected.cycleStartedAt) }}
                  components={{ bold: <strong /> }}
                />
              </Typography>
              <Typography variant="body2">
                <Trans
                  i18nKey="biologicalWaste.page.signedLine"
                  ns="labConfig"
                  values={{ name: selected.signedByName, role: selected.signedByRole, date: dt(selected.signedAt) }}
                  components={{ bold: <strong /> }}
                />
              </Typography>
              {selected.notes && (
                <Typography variant="body2">
                  <Trans
                    i18nKey="biologicalWaste.page.notesLine"
                    ns="labConfig"
                    values={{ notes: selected.notes }}
                    components={{ bold: <strong /> }}
                  />
                </Typography>
              )}
            </Box>
            <TableContainer><Table size="small">
              <TableHead>
                <TableRow sx={tableHeadSx}>
                  <TableCell>{t("biologicalWaste.page.itemColumns.type")}</TableCell><TableCell>{t("biologicalWaste.page.itemColumns.description")}</TableCell><TableCell>{t("biologicalWaste.page.itemColumns.quantity")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {selected.items.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>{t(`biologicalWaste.page.itemTypes.${i.itemType}`, { defaultValue: i.itemType })}</TableCell>
                    <TableCell>{i.description}</TableCell>
                    <TableCell>{i.quantity} {i.unit}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table></TableContainer>
          </>
        )}
      </FloatingDialog>

      <RecordDestructionDialog
        open={recording}
        onClose={() => setRecording(false)}
        onRecorded={(ref) => {
          setRecording(false);
          setMessage(t("biologicalWaste.page.recorded", { reference: ref }));
          void load();
        }}
      />
    </LabPage>
  );
}
