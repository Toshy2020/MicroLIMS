import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { EmptyState } from "../../components/lab/EmptyState";
import { useTranslation } from "../../i18n";
import {
  emAnalyticsService,
  type EmGradeDto,
  type EmGradeMappingStatus
} from "../../services/emAnalyticsService";
import { getErrorMessage } from "../../utils/errorMessage";

interface GradeMappingDialogProps {
  open: boolean;
  onClose: () => void;
  grades: EmGradeDto[];
  status: EmGradeMappingStatus | null;
  onMapped: () => void;
}

export function GradeMappingDialog({
  open,
  onClose,
  grades,
  status,
  onMapped
}: GradeMappingDialogProps) {
  const { t } = useTranslation("emAnalytics");
  const [selections, setSelections] = useState<Record<string, number | "">>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activeGrades = grades.filter((g) => g.isActive);

  useEffect(() => {
    if (!open || !status) return;
    const next: Record<string, number | ""> = {};
    for (const text of status.unmappedTexts) {
      next[text] = "";
    }
    setSelections(next);
    setError(null);
  }, [open, status]);

  const handleSubmit = async () => {
    if (!status) return;
    const payload = status.unmappedTexts.map((text) => ({
      text,
      gradeId: selections[text]
    }));
    if (payload.some((p) => p.gradeId === "" || p.gradeId == null)) {
      setError(t("grades.mapAllRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await emAnalyticsService.mapGrades(
        payload.map((p) => ({ text: p.text, gradeId: Number(p.gradeId) }))
      );
      onMapped();
      onClose();
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("grades.mappingError")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t("grades.mappingDialogTitle")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {status?.isComplete ? (
            <Alert severity="success">{t("grades.mappingAlreadyComplete")}</Alert>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                {t("grades.mappingInstructions")}
              </Typography>
              {(status?.unmappedTexts ?? []).map((text) => (
                <TextField
                  key={text}
                  select
                  size="small"
                  required
                  label={t("grades.mapTextLabel", { text: text || t("grades.blankText") })}
                  value={selections[text] ?? ""}
                  onChange={(e) =>
                    setSelections((prev) => ({
                      ...prev,
                      [text]: e.target.value === "" ? "" : Number(e.target.value)
                    }))
                  }
                >
                  {activeGrades.map((g) => (
                    <MenuItem key={g.id} value={g.id}>
                      {g.name}
                    </MenuItem>
                  ))}
                </TextField>
              ))}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        {!status?.isComplete && (
          <Button variant="contained" disabled={busy || activeGrades.length === 0} onClick={handleSubmit}>
            {t("grades.submitMapping")}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

interface GradesTabProps {
  openMappingRequest?: number;
  onMappingUpdated?: () => void;
}

export function GradesTab({ openMappingRequest = 0, onMappingUpdated }: GradesTabProps) {
  const { t } = useTranslation("emAnalytics");
  const [grades, setGrades] = useState<EmGradeDto[]>([]);
  const [mappingStatus, setMappingStatus] = useState<EmGradeMappingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [mappingDialogOpen, setMappingDialogOpen] = useState(openMappingRequest > 0);
  const lastHandledRequestRef = useRef(openMappingRequest);
  const [gradeDialogOpen, setGradeDialogOpen] = useState(false);
  const [editingGrade, setEditingGrade] = useState<EmGradeDto | null>(null);
  const [name, setName] = useState("");
  const [order, setOrder] = useState("1");
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<EmGradeDto | null>(null);

  useEffect(() => {
    if (openMappingRequest > 0 && openMappingRequest !== lastHandledRequestRef.current) {
      lastHandledRequestRef.current = openMappingRequest;
      setMappingDialogOpen(true);
    } else if (openMappingRequest === 0) {
      lastHandledRequestRef.current = 0;
    }
  }, [openMappingRequest]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      emAnalyticsService.listGrades(1, 100, controller.signal),
      emAnalyticsService.getGradeMapping(controller.signal)
    ])
      .then(([gradeList, mapping]) => {
        if (controller.signal.aborted) return;
        setGrades(gradeList);
        setMappingStatus(mapping);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(getErrorMessage(e, t("grades.loadError")));
        setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick, t]);

  const openCreate = () => {
    setEditingGrade(null);
    setName("");
    setOrder(String(grades.length + 1));
    setIsActive(true);
    setFormError(null);
    setGradeDialogOpen(true);
  };

  const openEdit = (g: EmGradeDto) => {
    setEditingGrade(g);
    setName(g.name);
    setOrder(String(g.order));
    setIsActive(g.isActive);
    setFormError(null);
    setGradeDialogOpen(true);
  };

  const handleSaveGrade = async () => {
    if (!name.trim()) {
      setFormError(t("grades.nameRequired"));
      return;
    }
    setBusy(true);
    setFormError(null);
    const payload = { name: name.trim(), order: Number(order) || 0, isActive };
    try {
      if (editingGrade) {
        await emAnalyticsService.updateGrade(editingGrade.id, payload, editingGrade.version);
      } else {
        await emAnalyticsService.createGrade(payload);
      }
      setGradeDialogOpen(false);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setFormError(getErrorMessage(e, t("grades.saveError")));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteGrade = async () => {
    if (!pendingDelete) return;
    setBusy(true);
    setError(null);
    try {
      await emAnalyticsService.deleteGrade(pendingDelete.id, pendingDelete.version);
      setPendingDelete(null);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("grades.deleteError")));
      setPendingDelete(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={3}>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}>
            <Box>
              <Typography variant="h6" component="h2">
                {t("grades.title")}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t("grades.subtitle")}
              </Typography>
            </Box>
            <Stack direction="row" spacing={1}>
              {mappingStatus && !mappingStatus.isComplete && (
                <Button variant="outlined" size="small" onClick={() => setMappingDialogOpen(true)}>
                  {t("grades.mapExistingAction")}
                </Button>
              )}
              <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={openCreate}>
                {t("grades.add")}
              </Button>
            </Stack>
          </Stack>

          {error && <Alert severity="error">{error}</Alert>}

          {!loading && grades.length === 0 ? (
            <EmptyState title={t("grades.empty")} />
          ) : (
            <Table size="small" aria-label={t("grades.title")}>
              <TableHead>
                <TableRow>
                  <TableCell>{t("grades.columns.name")}</TableCell>
                  <TableCell align="right">{t("grades.columns.order")}</TableCell>
                  <TableCell>{t("grades.columns.active")}</TableCell>
                  <TableCell align="right">{t("common.actions")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {grades.map((g) => (
                  <TableRow key={g.id} hover>
                    <TableCell>{g.name}</TableCell>
                    <TableCell align="right">{g.order}</TableCell>
                    <TableCell>{g.isActive ? t("common.active") : t("common.inactive")}</TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
                        <Button size="small" onClick={() => openEdit(g)}>
                          {t("common.edit")}
                        </Button>
                        <Button size="small" color="error" onClick={() => setPendingDelete(g)}>
                          {t("common.delete")}
                        </Button>
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Stack>
      </Paper>

      {mappingStatus && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Stack spacing={1.5}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {t("grades.mappingHistoryTitle")}
            </Typography>
            {mappingStatus.mappings.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {mappingStatus.isComplete
                  ? t("grades.mappingCompleteEmpty")
                  : t("grades.mappingPendingSummary", { count: mappingStatus.unmappedTexts.length })}
              </Typography>
            ) : (
              <Table size="small" aria-label={t("grades.mappingHistoryTitle")}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t("grades.columns.legacyText")}</TableCell>
                    <TableCell>{t("grades.columns.mappedGrade")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {mappingStatus.mappings.map((m) => (
                    <TableRow key={m.text}>
                      <TableCell>{m.text || t("grades.blankText")}</TableCell>
                      <TableCell>{grades.find((g) => g.id === m.gradeId)?.name ?? `#${m.gradeId}`}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Stack>
        </Paper>
      )}

      <GradeMappingDialog
        open={mappingDialogOpen}
        onClose={() => setMappingDialogOpen(false)}
        grades={grades}
        status={mappingStatus}
        onMapped={() => {
          setReloadTick((n) => n + 1);
          onMappingUpdated?.();
        }}
      />

      <Dialog open={gradeDialogOpen} onClose={() => setGradeDialogOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{editingGrade ? t("grades.editTitle") : t("grades.add")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {formError && <Alert severity="error">{formError}</Alert>}
            <TextField
              autoFocus
              size="small"
              required
              label={t("grades.columns.name")}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <TextField
              size="small"
              type="number"
              label={t("grades.columns.order")}
              value={order}
              onChange={(e) => setOrder(e.target.value)}
            />
            <FormControlLabel
              control={<Checkbox checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />}
              label={t("grades.columns.active")}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setGradeDialogOpen(false)}>{t("common.cancel")}</Button>
          <Button variant="contained" disabled={busy} onClick={handleSaveGrade}>
            {t("common.save")}
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmationDialog
        open={pendingDelete != null}
        title={t("grades.deleteTitle")}
        message={t("grades.deleteConfirm", { name: pendingDelete?.name ?? "" })}
        onConfirm={handleDeleteGrade}
        onCancel={() => setPendingDelete(null)}
        loading={busy}
      />
    </Stack>
  );
}
