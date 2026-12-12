import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  MenuItem,
  Paper,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import RefreshIcon from "@mui/icons-material/Refresh";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import { toast } from "sonner";
import {
  instrumentDataService,
  type AdoptExportRowConfirmation,
  type InstrumentRunKind,
  type PendingIngestItemDto,
  type ProposedExportRowDto
} from "../../services/instrumentDataService";
import { useTranslation } from "../../i18n";
import { Ltr } from "../Ltr";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { monospaceFontFamily } from "../../theme/palette";

export interface InstrumentDataPanelProps {
  equipmentId: number;
  runId: number;
  runKind: InstrumentRunKind;
  canOperate?: boolean;
  onAdopted?: () => void;
}

interface RowSelectionState {
  confirmed: boolean;
  testOrderId: number | "";
  replicateNo: string;
}

function getApiErrorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e.response?.data?.message ?? e.message ?? fallback;
}

export function InstrumentDataPanel({
  equipmentId,
  runId,
  runKind,
  canOperate = true,
  onAdopted
}: InstrumentDataPanelProps) {
  const { t } = useTranslation("common");
  const theme = useTheme();

  const [pending, setPending] = useState<PendingIngestItemDto[]>([]);
  const [loadingPending, setLoadingPending] = useState(true);
  const [pendingError, setPendingError] = useState<string | null>(null);

  const [selectedIngest, setSelectedIngest] = useState<PendingIngestItemDto | null>(null);
  const [proposals, setProposals] = useState<ProposedExportRowDto[]>([]);
  const [loadingProposals, setLoadingProposals] = useState(false);
  const [proposalsError, setProposalsError] = useState<string | null>(null);
  const [selections, setSelections] = useState<Record<number, RowSelectionState>>({});

  const [password, setPassword] = useState("");
  const [adopting, setAdopting] = useState(false);
  const [adoptError, setAdoptError] = useState<string | null>(null);

  const proposalsAbortRef = useRef<AbortController | null>(null);

  const loadPending = useCallback(
    async (signal?: AbortSignal) => {
      if (!equipmentId) return;
      setLoadingPending(true);
      setPendingError(null);
      try {
        const items = await instrumentDataService.listPending(equipmentId, signal);
        setPending(items);
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === "CanceledError" || (err as { name?: string })?.name === "AbortError") {
          return;
        }
        setPendingError(getApiErrorMessage(err, t("instrumentData.loadPendingError")));
      } finally {
        setLoadingPending(false);
      }
    },
    [equipmentId, t]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadPending(controller.signal);
    return () => {
      controller.abort();
      proposalsAbortRef.current?.abort();
    };
  }, [loadPending]);

  const handleSelectIngest = async (item: PendingIngestItemDto) => {
    proposalsAbortRef.current?.abort();
    const controller = new AbortController();
    proposalsAbortRef.current = controller;

    setSelectedIngest(item);
    setProposals([]);
    setSelections({});
    setProposalsError(null);
    setAdoptError(null);
    setLoadingProposals(true);

    try {
      const rows = await instrumentDataService.proposeForRun(runKind, item.ingestVersionId, runId, controller.signal);
      setProposals(rows);
      const initial: Record<number, RowSelectionState> = {};
      for (const row of rows) {
        initial[row.rowIndex] = {
          confirmed: false,
          testOrderId: row.candidates.length === 1 ? row.candidates[0].testOrderId : "",
          replicateNo: "1"
        };
      }
      setSelections(initial);
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === "CanceledError" || (err as { name?: string })?.name === "AbortError") {
        return;
      }
      setProposalsError(getApiErrorMessage(err, t("instrumentData.loadProposalsError")));
    } finally {
      setLoadingProposals(false);
    }
  };

  const confirmedRows = useMemo<AdoptExportRowConfirmation[]>(() => {
    const list: AdoptExportRowConfirmation[] = [];
    for (const row of proposals) {
      const sel = selections[row.rowIndex];
      const repNo = sel ? Number.parseInt(sel.replicateNo, 10) : Number.NaN;
      if (!sel?.confirmed || typeof sel.testOrderId !== "number" || row.result == null || !Number.isInteger(repNo) || repNo < 1)
        continue;
      list.push({
        rowIndex: row.rowIndex,
        testOrderId: sel.testOrderId,
        replicateNo: repNo
      });
    }
    return list;
  }, [proposals, selections]);

  const handleAdopt = async () => {
    if (!selectedIngest || confirmedRows.length === 0 || !password) return;
    setAdopting(true);
    setAdoptError(null);
    try {
      const res = await instrumentDataService.adoptToRun(runKind, selectedIngest.ingestVersionId, runId, {
        password,
        confirmations: confirmedRows
      });
      toast.success(
        t("instrumentData.adoptedToast", {
          count: res.adoptedRowCount,
          file: selectedIngest.reportFileName
        })
      );
      setPassword("");
      setSelectedIngest(null);
      setProposals([]);
      setSelections({});
      await loadPending();
      onAdopted?.();
    } catch (err: unknown) {
      const msg = getApiErrorMessage(err, t("instrumentData.adoptError"));
      setAdoptError(msg);
      toast.error(msg);
    } finally {
      setAdopting(false);
    }
  };

  return (
    <Paper
      elevation={0}
      sx={{
        p: 2.5,
        mt: 2.5,
        borderRadius: 2,
        border: `1px solid ${theme.palette.divider}`,
        backgroundColor: theme.palette.background.paper
      }}
    >
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", mb: 1.5, gap: 2 }}>
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            {t("instrumentData.title")}
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {t("instrumentData.subtitle")}
          </Typography>
        </Box>
        <Button
          size="small"
          variant="outlined"
          startIcon={<RefreshIcon />}
          onClick={() => void loadPending()}
          disabled={loadingPending}
          sx={{ textTransform: "none", fontWeight: 600 }}
        >
          {t("instrumentData.refresh")}
        </Button>
      </Stack>

      {pendingError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {pendingError}
        </Alert>
      )}

      {loadingPending ? (
        <Stack spacing={1}>
          <Skeleton variant="rounded" height={42} />
          <Skeleton variant="rounded" height={42} />
        </Stack>
      ) : pending.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary", py: 1 }}>
          {t("instrumentData.emptyPending")}
        </Typography>
      ) : (
        <Stack spacing={1.25}>
          {pending.map((item) => {
            const isSelected = selectedIngest?.ingestVersionId === item.ingestVersionId;
            return (
              <Paper
                key={item.ingestVersionId}
                variant="outlined"
                sx={{
                  p: 1.5,
                  borderColor: isSelected ? theme.palette.primary.main : theme.palette.divider
                }}
              >
                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  sx={{ justifyContent: "space-between", alignItems: { sm: "center" }, gap: 1.5 }}
                >
                  <Box>
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        <Ltr>{item.reportFileName}</Ltr>
                      </Typography>
                      <Chip
                        size="small"
                        label={t("instrumentData.rowsCount", { count: item.rowCount })}
                        sx={{ fontVariantNumeric: "tabular-nums" }}
                      />
                      <Chip
                        size="small"
                        variant="outlined"
                        label={t("instrumentData.injection", { number: item.injectionNumber })}
                        sx={{ fontVariantNumeric: "tabular-nums" }}
                      />
                    </Stack>
                    <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 0.5 }}>
                      {t("instrumentData.sequence")}: <Ltr>{item.sequenceName}</Ltr> · {t("instrumentData.receivedAt")}:{" "}
                      <Ltr>{formatDateTimeWithTimeZone(item.receivedAtUtc)}</Ltr> ·{" "}
                      <span style={{ fontFamily: monospaceFontFamily }}>
                        <Ltr>{item.reportSha256.slice(0, 12)}</Ltr>
                      </span>
                    </Typography>
                  </Box>
                  <Button
                    size="small"
                    variant={isSelected ? "contained" : "outlined"}
                    onClick={() => void handleSelectIngest(item)}
                    sx={{ textTransform: "none", fontWeight: 600, whiteSpace: "nowrap" }}
                  >
                    {t("instrumentData.reviewMatches")}
                  </Button>
                </Stack>
              </Paper>
            );
          })}
        </Stack>
      )}

      {selectedIngest && (
        <Box sx={{ mt: 2.5, pt: 2, borderTop: `1px solid ${theme.palette.divider}` }}>
          {proposalsError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {proposalsError}
            </Alert>
          )}
          {adoptError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {adoptError}
            </Alert>
          )}

          {loadingProposals ? (
            <Stack spacing={1}>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                {t("instrumentData.loadingProposals")}
              </Typography>
              <Skeleton variant="rounded" height={120} />
            </Stack>
          ) : (
            proposals.length > 0 && (
              <>
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell padding="checkbox">{t("instrumentData.columns.confirm")}</TableCell>
                        <TableCell>{t("instrumentData.columns.row")}</TableCell>
                        <TableCell>{t("instrumentData.columns.sampleName")}</TableCell>
                        <TableCell>{t("instrumentData.columns.batch")}</TableCell>
                        <TableCell>{t("instrumentData.columns.analyte")}</TableCell>
                        <TableCell align="right">{t("instrumentData.columns.result")}</TableCell>
                        <TableCell>{t("instrumentData.columns.targetSample")}</TableCell>
                        {runKind === "hplc" && <TableCell>{t("instrumentData.columns.replicate")}</TableCell>}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {proposals.map((row) => {
                        const sel = selections[row.rowIndex] ?? {
                          confirmed: false,
                          testOrderId: "",
                          replicateNo: "1"
                        };
                        const parsedRep = Number.parseInt(sel.replicateNo, 10);
                        const canCheck =
                          canOperate &&
                          row.result != null &&
                          row.candidates.length > 0 &&
                          typeof sel.testOrderId === "number" &&
                          (runKind !== "hplc" || (Number.isInteger(parsedRep) && parsedRep >= 1));

                        return (
                          <TableRow key={row.rowIndex}>
                            <TableCell padding="checkbox">
                              <Checkbox
                                checked={sel.confirmed}
                                disabled={!canCheck}
                                slotProps={{
                                  input: { "aria-label": t("instrumentData.confirmRowAria", { row: row.rowIndex }) }
                                }}
                                onChange={(e) =>
                                  setSelections((prev) => ({
                                    ...prev,
                                    [row.rowIndex]: { ...sel, confirmed: e.target.checked }
                                  }))
                                }
                              />
                            </TableCell>
                            <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{row.rowIndex}</TableCell>
                            <TableCell>
                              <span style={{ fontFamily: monospaceFontFamily }}>
                                <Ltr>{row.sampleName ?? "—"}</Ltr>
                              </span>
                            </TableCell>
                            <TableCell>
                              <Ltr>{row.batch ?? "—"}</Ltr>
                            </TableCell>
                            <TableCell>
                              <Ltr>{row.analyte ?? "—"}</Ltr>
                            </TableCell>
                            <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>
                              <Ltr>
                                {row.resultText ?? (row.result != null ? String(row.result) : "—")}
                                {row.unit ? ` ${row.unit}` : ""}
                              </Ltr>
                            </TableCell>
                            <TableCell sx={{ minWidth: 220 }}>
                              {row.candidates.length === 0 ? (
                                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                                  {t("instrumentData.noMatch")}
                                </Typography>
                              ) : (
                                <Stack spacing={0.5}>
                                  <TextField
                                    select
                                    size="small"
                                    value={sel.testOrderId}
                                    disabled={!canOperate}
                                    slotProps={{
                                      htmlInput: {
                                        "aria-label": t("instrumentData.targetSampleAria", { row: row.rowIndex })
                                      }
                                    }}
                                    onChange={(e) => {
                                      const val = e.target.value === "" ? "" : Number(e.target.value);
                                      setSelections((prev) => ({
                                        ...prev,
                                        [row.rowIndex]: { ...sel, testOrderId: val }
                                      }));
                                    }}
                                  >
                                    <MenuItem value="">{t("instrumentData.selectCandidate")}</MenuItem>
                                    {row.candidates.map((cand) => (
                                      <MenuItem key={cand.testOrderId} value={cand.testOrderId}>
                                        {cand.sampleNumber} ({cand.testCode})
                                        {cand.batchNumber ? ` · ${cand.batchNumber}` : ""}
                                      </MenuItem>
                                    ))}
                                  </TextField>
                                  {row.candidates.length > 1 && (
                                    <Typography variant="caption" sx={{ color: theme.custom.status.pending.text }}>
                                      {t("instrumentData.ambiguousCount", { count: row.candidates.length })}
                                    </Typography>
                                  )}
                                </Stack>
                              )}
                            </TableCell>
                            {runKind === "hplc" && (
                              <TableCell sx={{ width: 96 }}>
                                <TextField
                                  type="number"
                                  size="small"
                                  value={sel.replicateNo}
                                  disabled={!canOperate}
                                  slotProps={{
                                    htmlInput: {
                                      min: 1,
                                      step: 1,
                                      "aria-label": t("instrumentData.replicateAria", { row: row.rowIndex }),
                                      style: { fontVariantNumeric: "tabular-nums" }
                                    }
                                  }}
                                  onChange={(e) => {
                                    setSelections((prev) => ({
                                      ...prev,
                                      [row.rowIndex]: { ...sel, replicateNo: e.target.value }
                                    }));
                                  }}
                                />
                              </TableCell>
                            )}
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>

                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  spacing={1.5}
                  sx={{ mt: 2, justifyContent: "flex-end", alignItems: { sm: "center" } }}
                >
                  <TextField
                    type="password"
                    autoComplete="current-password"
                    size="small"
                    label={t("instrumentData.passwordLabel")}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={!canOperate || adopting}
                    slotProps={{
                      htmlInput: { "aria-label": t("instrumentData.passwordAria") }
                    }}
                    sx={{ minWidth: 220 }}
                  />
                  <Button
                    variant="contained"
                    startIcon={<CheckCircleOutlineIcon />}
                    onClick={() => void handleAdopt()}
                    disabled={!canOperate || adopting || confirmedRows.length === 0 || password.length === 0}
                    sx={{ textTransform: "none", fontWeight: 600 }}
                  >
                    {adopting ? t("instrumentData.adopting") : t("instrumentData.adoptButton")}
                  </Button>
                </Stack>
              </>
            )
          )}
        </Box>
      )}
    </Paper>
  );
}
