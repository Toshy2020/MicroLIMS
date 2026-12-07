import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
  type EmSeasonDto,
  type EmTargetSectionDto
} from "../../services/emAnalyticsService";
import { getErrorMessage } from "../../utils/errorMessage";

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

interface SeasonsCardProps {
  sections: EmTargetSectionDto[];
}

export function SeasonsCard({ sections }: SeasonsCardProps) {
  const { t } = useTranslation("emAnalytics");
  const [seasons, setSeasons] = useState<EmSeasonDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [editing, setEditing] = useState<EmSeasonDto | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [startMonth, setStartMonth] = useState<number>(1);
  const [endMonth, setEndMonth] = useState<number>(3);
  const [sectionId, setSectionId] = useState<number | "">("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<EmSeasonDto | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    emAnalyticsService
      .listSeasons(1, 100, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setSeasons(res);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(getErrorMessage(e, t("seasons.loadError")));
        setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick, t]);

  const sectionName = useCallback(
    (id: number) => sections.find((s) => s.id === id)?.name ?? `#${id}`,
    [sections]
  );

  const openCreate = () => {
    setEditing(null);
    setName("");
    setStartMonth(1);
    setEndMonth(3);
    setSectionId(sections[0]?.id ?? "");
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (season: EmSeasonDto) => {
    setEditing(season);
    setName(season.name);
    setStartMonth(season.startMonth);
    setEndMonth(season.endMonth);
    setSectionId(season.sectionId);
    setFormError(null);
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!name.trim() || sectionId === "") {
      setFormError(t("seasons.required"));
      return;
    }
    setBusy(true);
    setFormError(null);
    const payload = {
      name: name.trim(),
      startMonth,
      endMonth,
      sectionId: Number(sectionId)
    };
    try {
      if (editing) {
        await emAnalyticsService.updateSeason(editing.id, payload, editing.version);
      } else {
        await emAnalyticsService.createSeason(payload);
      }
      setDialogOpen(false);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setFormError(getErrorMessage(e, t("seasons.saveError")));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setBusy(true);
    setError(null);
    try {
      await emAnalyticsService.deleteSeason(pendingDelete.id, pendingDelete.version);
      setPendingDelete(null);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("seasons.deleteError")));
      setPendingDelete(null);
    } finally {
      setBusy(false);
    }
  };

  const wrapsYearEnd = startMonth > endMonth;

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}>
          <Typography variant="h6" component="h2">
            {t("seasons.title")}
          </Typography>
          <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={openCreate}>
            {t("seasons.add")}
          </Button>
        </Stack>

        {error && <Alert severity="error">{error}</Alert>}

        {!loading && seasons.length === 0 ? (
          <EmptyState title={t("seasons.empty")} />
        ) : (
          <Table size="small" aria-label={t("seasons.title")}>
            <TableHead>
              <TableRow>
                <TableCell>{t("seasons.columns.name")}</TableCell>
                <TableCell>{t("seasons.columns.section")}</TableCell>
                <TableCell>{t("seasons.columns.range")}</TableCell>
                <TableCell align="right">{t("common.actions")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {seasons.map((s) => (
                <TableRow key={s.id} hover>
                  <TableCell>{s.name}</TableCell>
                  <TableCell>{sectionName(s.sectionId)}</TableCell>
                  <TableCell>
                    {t("seasons.rangeFormat", {
                      start: t(`months.${s.startMonth}`),
                      end: t(`months.${s.endMonth}`)
                    })}
                    {s.startMonth > s.endMonth && ` (${t("seasons.wrapsShort")})`}
                  </TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
                      <Button size="small" onClick={() => openEdit(s)}>
                        {t("common.edit")}
                      </Button>
                      <Button size="small" color="error" onClick={() => setPendingDelete(s)}>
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

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{editing ? t("seasons.editTitle") : t("seasons.add")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {formError && <Alert severity="error">{formError}</Alert>}
            <TextField
              autoFocus
              size="small"
              required
              label={t("seasons.columns.name")}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <TextField
              select
              size="small"
              required
              label={t("seasons.columns.section")}
              value={sectionId}
              onChange={(e) => setSectionId(Number(e.target.value))}
            >
              {sections.map((sec) => (
                <MenuItem key={sec.id} value={sec.id}>
                  {sec.name}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={1.5}>
              <TextField
                select
                fullWidth
                size="small"
                label={t("seasons.startMonth")}
                value={startMonth}
                onChange={(e) => setStartMonth(Number(e.target.value))}
              >
                {MONTHS.map((m) => (
                  <MenuItem key={m} value={m}>
                    {t(`months.${m}`)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                fullWidth
                size="small"
                label={t("seasons.endMonth")}
                value={endMonth}
                onChange={(e) => setEndMonth(Number(e.target.value))}
              >
                {MONTHS.map((m) => (
                  <MenuItem key={m} value={m}>
                    {t(`months.${m}`)}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            {wrapsYearEnd && (
              <Typography variant="caption" color="text.secondary">
                {t("seasons.wrapsYearEndHint")}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>{t("common.cancel")}</Button>
          <Button variant="contained" disabled={busy} onClick={handleSave}>
            {t("common.save")}
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmationDialog
        open={pendingDelete != null}
        title={t("seasons.deleteTitle")}
        message={t("seasons.deleteConfirm", { name: pendingDelete?.name ?? "" })}
        onConfirm={handleDelete}
        onCancel={() => setPendingDelete(null)}
        loading={busy}
      />
    </Paper>
  );
}
