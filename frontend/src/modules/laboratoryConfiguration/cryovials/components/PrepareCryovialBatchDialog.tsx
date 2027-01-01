import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Checkbox, Divider, FormControl, FormControlLabel, InputLabel, MenuItem, Select, Stack, TextField, Typography, useTheme
} from "@mui/material";
import ScienceIcon from "@mui/icons-material/Science";
import { useTranslation } from "../../../../i18n";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { DateField } from "../../../../components/DateField";
import { LoadFailuresAlert } from "../../../../components/LoadErrorAlert";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { serverMessage } from "../../../../utils/errorMessage";
import { CryovialService } from "../services/CryovialService";
import type { PanelRow } from "../types/cryovialTypes";
import { EMPTY_FORM, emptyRow, isDirtyForm, isEligibleFreezer, preparePayload, validatePrepare, type PrepareForm } from "./prepare/prepareForm";
import { usePrepareLists } from "./prepare/usePrepareLists";
import { SourceSummary } from "./prepare/SourceSummary";
import { StorageSummary } from "./prepare/StorageSummary";
import { PanelSection } from "./prepare/PanelSection";

export interface CreatedCryovialRef {
  id: number;
  code: string;
  organismName?: string;
}

interface PrepareCryovialBatchDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (message: string, created?: CreatedCryovialRef) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function PrepareCryovialBatchDialog({ open, onClose, onSuccess, onDirtyChange }: PrepareCryovialBatchDialogProps) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const [form, setForm] = useState<PrepareForm>(EMPTY_FORM);
  const [panel, setPanel] = useState<PanelRow[]>([emptyRow()]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const {
    materials, media: releasedMedia, incubators, equipment, equipmentLoading, equipmentFailed, failed: failedLists, reload: reloadLists
  } = usePrepareLists(open);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm(EMPTY_FORM);
    setPanel([emptyRow()]);
  }, [open]);

  const dirty = open && isDirtyForm(form, panel);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const guard = useDiscardGuard(dirty, onClose);

  const usableMaterials = materials.filter((m) => m.status === "InStock");
  const selectedMaterial = usableMaterials.find((m) => m.id === form.materialId);
  const eligibleFreezers = equipment.filter(isEligibleFreezer);
  const selectedStorageEquipment = eligibleFreezers.find((e) => e.id === form.storageEquipmentId);

  const setField = <K extends keyof PrepareForm>(k: K, v: PrepareForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const updateRow = (i: number, k: keyof PanelRow, v: string) =>
    setPanel((p) => p.map((r, idx) => (idx === i ? { ...r, [k]: v } : r)));
  const addRow = () => setPanel((p) => [...p, emptyRow()]);
  const removeRow = (i: number) => setPanel((p) => (p.length > 1 ? p.filter((_, idx) => idx !== i) : p));

  const handleSave = async () => {
    const invalid = validatePrepare(t, form, panel);
    if (invalid) {
      setError(invalid);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await CryovialService.prepare(preparePayload(form, panel, selectedStorageEquipment));
      const code = result?.code ? ` (${result.code})` : "";
      const created: CreatedCryovialRef | undefined =
        result && typeof result.id === "number" && typeof result.code === "string" && result.code.trim().length > 0
          ? { id: result.id, code: result.code, organismName: result.organismNameSnapshot || result.organism?.scientificName }
          : undefined;
      onSuccess(t("cryovials.prepare.success", { code }), created);
      onClose();
    } catch (e: unknown) {
      setError(serverMessage(e) ?? t("cryovials.prepare.errors.prepareFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
    {guard.confirmation}
    <FloatingDialog
      open={open}
      busy={submitting}
      onClose={() => { if (!submitting) guard.requestClose(); }}
      // Wide enough for a whole row of the identity panel on a laptop.
      maxWidth="lg"
      paperSx={{ borderRadius: 2, p: 0.5 }}
      titleSx={{ pb: 1 }}
      title={
        <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <Box
            component="span"
            sx={{
              width: 34,
              height: 34,
              borderRadius: 1.5,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              bgcolor: theme.custom.status.purple.bg,
              color: theme.palette.primary.main
            }}
          >
            <ScienceIcon fontSize="small" />
          </Box>
          <Typography component="span" sx={{ fontSize: 18, fontWeight: 700, color: "text.primary" }}>
            {t("cryovials.prepare.title")}
          </Typography>
        </Box>
      }
      actions={
        <>
          <Button onClick={guard.requestClose} disabled={submitting} sx={{ color: "text.secondary" }}>
            {t("cryovials.prepare.cancel")}
          </Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={submitting || eligibleFreezers.length === 0}
            color="primary"
          >
            {submitting ? t("cryovials.prepare.saving") : t("cryovials.prepare.save")}
          </Button>
        </>
      }
    >
      <Stack spacing={3}>
        <LoadFailuresAlert failed={failedLists} onRetry={reloadLists} />
        {error && <Alert severity="error">{error}</Alert>}

        {/* SECTION 1: Source / Batch Information */}
        <Box>
          <Typography sx={{ fontSize: 13, fontWeight: 700, color: theme.palette.primary.main, mb: 1.5, textTransform: "uppercase", letterSpacing: "0.5px" }}>
            {t("cryovials.prepare.section1")}
          </Typography>

          <Box sx={{ mb: 2 }}>
            <FormControl fullWidth size="small" required>
              <InputLabel id="source-material-label">{t("cryovials.prepare.sourceStock")}</InputLabel>
              <Select
                labelId="source-material-label"
                label={t("cryovials.prepare.sourceStock")}
                value={form.materialId}
                onChange={(e) => setField("materialId", e.target.value)}
              >
                <MenuItem value="">
                  <em>{t("cryovials.prepare.selectSource")}</em>
                </MenuItem>
                {usableMaterials.map((m) => (
                  <MenuItem key={m.id} value={m.id}>
                    {t("cryovials.prepare.sourceOption", { name: m.materialName, batch: m.batchNumber, remaining: m.quantityRemaining, unit: m.unit })}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <SourceSummary selectedMaterial={selectedMaterial} />
          </Box>

          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: {
                xs: "1fr",
                sm: "repeat(2, 1fr)",
                md: "repeat(3, 1fr)"
              },
              gap: 2
            }}
          >
            <TextField
              size="small"
              label={t("cryovials.prepare.vials")}
              type="number"
              placeholder={t("cryovials.prepare.vialsPlaceholder")}
              value={form.numberOfVialsPrepared}
              onChange={(e) => setField("numberOfVialsPrepared", e.target.value)}
              required
              slotProps={{
                htmlInput: { min: 1 }
              }}
            />
            <TextField
              size="small"
              label={t("cryovials.prepare.discs")}
              type="number"
              placeholder={t("cryovials.prepare.discsPlaceholder")}
              value={form.discsUsed}
              onChange={(e) => setField("discsUsed", e.target.value)}
              required
              slotProps={{
                htmlInput: { min: 0 }
              }}
            />
            <DateField
              label={t("cryovials.prepare.expiry")}
              value={form.expiryDate}
              onChange={(v) => setField("expiryDate", v)}
              required
            />
            <FormControl size="small" required sx={{ gridColumn: { sm: "span 2", md: "span 3" } }}>
              <InputLabel id="storage-equipment-label">{t("cryovials.prepare.storageEquipment")}</InputLabel>
              <Select
                labelId="storage-equipment-label"
                label={t("cryovials.prepare.storageEquipment")}
                value={form.storageEquipmentId}
                onChange={(e) => setField("storageEquipmentId", e.target.value)}
                disabled={equipmentLoading || eligibleFreezers.length === 0}
              >
                <MenuItem value="">
                  <em>{equipmentLoading ? t("cryovials.prepare.loadingEquipment") : t("cryovials.prepare.selectFreezer")}</em>
                </MenuItem>
                {eligibleFreezers.map((eq) => (
                  <MenuItem key={eq.id} value={eq.id}>
                    {eq.instrumentType}, {eq.manufacturerName} ({eq.code})
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <Box sx={{ gridColumn: { xs: "1fr", sm: "span 2", md: "span 3" }, mt: 0.5 }}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={form.physicalCheckConfirmed}
                    onChange={(e) => setField("physicalCheckConfirmed", e.target.checked)}
                    color="primary"
                    size="small"
                  />
                }
                label={
                  <Typography sx={{ fontSize: 13, fontWeight: 600, color: "text.primary" }}>
                    {t("cryovials.prepare.physicalConfirm")}
                  </Typography>
                }
              />
            </Box>

            <TextField
              fullWidth
              size="small"
              label={t("cryovials.prepare.physicalNotes")}
              placeholder={t("cryovials.prepare.physicalPlaceholder")}
              value={form.physicalCheckText}
              onChange={(e) => setField("physicalCheckText", e.target.value)}
              sx={{ gridColumn: { xs: "1fr", sm: "span 2", md: "span 3" } }}
            />
          </Box>

          {eligibleFreezers.length === 0 && !equipmentLoading && !equipmentFailed && (
            <Alert severity="warning" sx={{ mt: 1.5 }}>
              {t("cryovials.prepare.noFreezer")}
            </Alert>
          )}

          <StorageSummary selectedStorageEquipment={selectedStorageEquipment} />
        </Box>

        <Divider />

        <PanelSection
          panel={panel}
          releasedMedia={releasedMedia}
          incubators={incubators}
          updateRow={updateRow}
          addRow={addRow}
          removeRow={removeRow}
        />
      </Stack>
    </FloatingDialog>
    </>
  );
}
