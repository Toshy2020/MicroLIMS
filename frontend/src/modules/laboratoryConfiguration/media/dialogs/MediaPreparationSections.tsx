import {
  Alert,
  Box,
  Button,
  Divider,
  FormControl,
  FormHelperText,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { DateField } from "../../../../components/DateField";
import { FieldHint, hintDescribedBy } from "../../../../components/FieldHint";
import { ScanField } from "../../../../components/labels/ScanField";
import { LastChoiceField } from "../../../../components/entry/LastChoiceField";
import { NumericEntryField } from "../../../../components/bench/NumericEntryField";
import { CapturedValueField } from "../../../../components/instruments";
import type { CapturedValueInput, InstrumentEquipmentOption } from "../../../../services/instrumentService";
import type { MaterialItem } from "../../../inventory/materials/types/materialTypes";
import type { AutoclaveProgram, EquipmentResponse } from "../../masterDataSimple/services/EquipmentConfigurationService";
import { MediaAdditivesSection, type UsableSolution } from "../components/MediaAdditivesSection";
import type { AdditiveRow } from "../components/mediaAdditives";
import { hints } from "../hints";
import type { MediaFieldKey, MediaPreparationFormState } from "./mediaPreparationHelpers";

interface MediaPreparationSectionsProps {
  form: MediaPreparationFormState;
  fieldErrors: Partial<Record<MediaFieldKey, string>>;
  saving: boolean;
  benchMode: boolean;
  sectionRefs: React.MutableRefObject<(HTMLDivElement | null)[]>;
  usableStock: MaterialItem[];
  selectedMaterial: MaterialItem | undefined;
  autoclaves: EquipmentResponse[];
  autoclaveIsDefault: boolean;
  autoclavePrograms: AutoclaveProgram[];
  programsFailed: boolean;
  onRetryPrograms: () => void;
  sectionBalanceOptions: InstrumentEquipmentOption[];
  sectionPhMeterOptions: InstrumentEquipmentOption[];
  totalWeightCapture: CapturedValueInput | null;
  phCapture: CapturedValueInput | null;
  onWeightChange: (value: string, capture: CapturedValueInput | null) => void;
  onPhChange: (value: string, capture: CapturedValueInput | null) => void;
  onSetField: <K extends keyof MediaPreparationFormState>(key: K, value: MediaPreparationFormState[K]) => void;
  onAutoclaveChange: (eqId: number | "") => Promise<void>;
  onProgramChange: (progId: number | "") => void;
  onExpiryIncompleteChange: (incomplete: boolean) => void;
  additives: AdditiveRow[];
  onAdditivesChange: (rows: AdditiveRow[]) => void;
  additiveStock: MaterialItem[];
  solutions: UsableSolution[];
  nextAdditiveKey: () => number;
}

export function MediaPreparationSections({
  form,
  fieldErrors,
  saving,
  benchMode,
  sectionRefs,
  usableStock,
  selectedMaterial,
  autoclaves,
  autoclaveIsDefault,
  autoclavePrograms,
  programsFailed,
  onRetryPrograms,
  sectionBalanceOptions,
  sectionPhMeterOptions,
  totalWeightCapture,
  phCapture,
  onWeightChange,
  onPhChange,
  onSetField,
  onAutoclaveChange,
  onProgramChange,
  onExpiryIncompleteChange,
  additives,
  onAdditivesChange,
  additiveStock,
  solutions,
  nextAdditiveKey
}: MediaPreparationSectionsProps) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();

  const sectionWrapperSx = benchMode
    ? { minHeight: "calc(100vh - 220px)", display: "flex", flexDirection: "column" as const, justifyContent: "flex-start" as const }
    : undefined;

  return (
    <Stack spacing={2.5}>
      {/* Section 1: Preparation Details */}
      <Box ref={(el: HTMLDivElement | null) => { sectionRefs.current[0] = el; }} data-bench-section="0" sx={sectionWrapperSx}>
        <Typography sx={{ fontSize: 13, fontWeight: 700, color: theme.palette.primary.main, mb: 1.5 }}>
          {t("media.preparationDialog.section1Heading")}
        </Typography>

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2, alignItems: "start" }}>
          <Stack spacing={1}>
            <ScanField
              label={t("media.preparationDialog.scanDehydratedLabel")}
              expectedType="MaterialStockLot"
              offeredIds={usableStock.map((m) => m.id)}
              onSelect={(id) => onSetField("materialId", id)}
              disabled={saving}
            />
            <FormControl fullWidth size="small" error={Boolean(fieldErrors.materialId)}>
              <Select
                size="small"
                displayEmpty
                fullWidth
                value={form.materialId ?? ""}
                onChange={(e) => onSetField("materialId", e.target.value as number | "")}
                inputProps={{ "aria-label": t("media.preparationDialog.stockAriaLabel") }}
              >
                <MenuItem value="">
                  <em>{t("media.preparationDialog.stockPlaceholder")}</em>
                </MenuItem>
                {usableStock.map((m) => {
                  const codePrefix = m.code ? `${m.code}: ` : "";
                  const label = m.mediaProductId == null
                    ? t("media.preparationDialog.stockOptionUnlinked", { prefix: codePrefix, name: m.materialName, batch: m.batchNumber })
                    : t("media.preparationDialog.stockOptionLinked", {
                        prefix: codePrefix,
                        name: m.materialName,
                        batch: m.batchNumber,
                        remaining: m.quantityRemaining,
                        unit: m.unit
                      });
                  return (
                    <MenuItem key={m.id} value={m.id} disabled={m.mediaProductId == null}>
                      {label}
                    </MenuItem>
                  );
                })}
              </Select>
              {fieldErrors.materialId && <FormHelperText>{fieldErrors.materialId}</FormHelperText>}
            </FormControl>
            {selectedMaterial && (
              <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 0.5 }}>
                {t("media.preparationDialog.manufacturerBatch", {
                  manufacturer: selectedMaterial.manufacturerName,
                  batch: selectedMaterial.batchNumber
                })}
              </Typography>
            )}
          </Stack>

          <Stack direction="row" spacing={0.5} sx={{ alignItems: "flex-start" }}>
            <CapturedValueField
              kind="Weight"
              targetUnit="g"
              equipmentOptions={sectionBalanceOptions}
              label={t("media.preparationDialog.totalWeightLabel")}
              value={form.totalWeight ?? ""}
              captureValue={totalWeightCapture}
              onChange={onWeightChange}
              errorText={fieldErrors.totalWeight}
              ariaDescribedBy={hintDescribedBy("media-total-weight")}
              renderUnconnected={() => (
                <NumericEntryField
                  label={t("media.preparationDialog.totalWeightLabel")}
                  kind="decimal"
                  value={form.totalWeight ?? ""}
                  onChange={(v) => onSetField("totalWeight", v)}
                  unit="g"
                  error={fieldErrors.totalWeight}
                  aria-describedby={hintDescribedBy("media-total-weight")}
                />
              )}
            />
            <FieldHint id="media-total-weight" label={t("media.preparationDialog.totalWeightHintLabel")} hint={hints.totalWeight} />
          </Stack>

          <TextField
            size="small"
            label={t("media.preparationDialog.totalVolumeLabel")}
            placeholder={t("media.preparationDialog.totalVolumePlaceholder")}
            value={form.totalVolume ?? ""}
            onChange={(e) => onSetField("totalVolume", e.target.value)}
            error={Boolean(fieldErrors.totalVolume)}
            helperText={fieldErrors.totalVolume}
          />
        </Box>
      </Box>

      <Divider />

      {/* Section 2: Sterilization */}
      <Box ref={(el: HTMLDivElement | null) => { sectionRefs.current[1] = el; }} data-bench-section="1" sx={sectionWrapperSx}>
        <Typography sx={{ fontSize: 13, fontWeight: 700, color: theme.palette.primary.main, mb: 1.5 }}>
          {t("media.preparationDialog.section2Heading")}
        </Typography>
        <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mb: 1.5 }}>
          {t("media.preparationDialog.section2Desc")}
        </Typography>

        {programsFailed && (
          <Alert
            severity="error"
            sx={{ mb: 2 }}
            action={
              <Button size="small" color="inherit" onClick={onRetryPrograms}>
                {t("media.preparationErrors.retryPrograms")}
              </Button>
            }
          >
            {t("media.preparationErrors.programsLoadFailedMessage")}
          </Alert>
        )}

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2, alignItems: "start" }}>
          <Stack spacing={1}>
            <ScanField
              label={t("media.preparationDialog.scanAutoclaveLabel")}
              expectedType="EquipmentAsset"
              offeredIds={autoclaves.map((a) => a.id)}
              onSelect={(id) => {
                void onAutoclaveChange(id);
              }}
              disabled={saving}
            />
            <LastChoiceField kind="equipment" isDefault={autoclaveIsDefault}>
              <FormControl fullWidth size="small" error={Boolean(fieldErrors.autoclaveEquipmentId)}>
                <Select
                  size="small"
                  displayEmpty
                  fullWidth
                  value={form.autoclaveEquipmentId ?? ""}
                  onChange={(e) => {
                    void onAutoclaveChange(e.target.value as number | "");
                  }}
                  inputProps={{ "aria-label": t("media.preparationDialog.autoclaveAriaLabel") }}
                >
                  <MenuItem value="">
                    <em>{t("media.preparationDialog.selectAutoclave")}</em>
                  </MenuItem>
                  {autoclaves.map((a) => (
                    <MenuItem key={a.id} value={a.id}>
                      {a.code}: {a.name}
                    </MenuItem>
                  ))}
                </Select>
                {fieldErrors.autoclaveEquipmentId && <FormHelperText>{fieldErrors.autoclaveEquipmentId}</FormHelperText>}
              </FormControl>
            </LastChoiceField>
          </Stack>

          <FormControl fullWidth size="small" error={Boolean(fieldErrors.autoclaveProgram)}>
            <Select
              size="small"
              displayEmpty
              disabled={!form.autoclaveEquipmentId || programsFailed || !Array.isArray(autoclavePrograms) || autoclavePrograms.length === 0}
              value={form.autoclaveProgramId ?? ""}
              onChange={(e) => onProgramChange(e.target.value as number | "")}
              inputProps={{ "aria-label": t("media.preparationDialog.programAriaLabel") }}
            >
              <MenuItem value="">
                <em>
                  {!Array.isArray(autoclavePrograms) || autoclavePrograms.length === 0
                    ? t("media.preparationDialog.noActivePrograms")
                    : t("media.preparationDialog.selectProgram")}
                </em>
              </MenuItem>
              {Array.isArray(autoclavePrograms) && autoclavePrograms.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {t("media.preparationDialog.programOption", {
                    code: p.programCode,
                    name: p.programName,
                    temp: p.temperature,
                    minutes: p.cycleTimeMinutes
                  })}
                </MenuItem>
              ))}
            </Select>
            {fieldErrors.autoclaveProgram && <FormHelperText>{fieldErrors.autoclaveProgram}</FormHelperText>}
          </FormControl>

          <TextField
            size="small"
            label={t("media.preparationDialog.loadTypeLabel")}
            value={form.loadType ?? ""}
            helperText={t("media.preparationDialog.configuredInLabConfig")}
            slotProps={{ input: { readOnly: true } }}
          />

          <NumericEntryField
            label={t("media.preparationDialog.temperatureLabel")}
            kind="decimal"
            value={form.temperature === "" || form.temperature == null ? "" : String(form.temperature)}
            onChange={() => {}}
            readOnly
            unit="°C"
            helperText={t("media.preparationDialog.configuredInLabConfig")}
          />

          <NumericEntryField
            label={t("media.preparationDialog.cycleTimeLabel")}
            kind="decimal"
            value={form.cycleTime === "" || form.cycleTime == null ? "" : String(form.cycleTime)}
            onChange={() => {}}
            readOnly
            unit="min"
            helperText={t("media.preparationDialog.configuredInLabConfig")}
          />

          <NumericEntryField
            label={t("media.preparationDialog.cycleNumberLabel")}
            kind="count"
            value={form.cycleNumber ?? ""}
            onChange={(v) => onSetField("cycleNumber", v)}
            error={fieldErrors.cycleNumber}
          />
        </Box>
      </Box>

      <Divider />

      {/* Section 3: Quality & Expiry */}
      <Box ref={(el: HTMLDivElement | null) => { sectionRefs.current[2] = el; }} data-bench-section="2" sx={sectionWrapperSx}>
        <Typography sx={{ fontSize: 13, fontWeight: 700, color: theme.palette.primary.main, mb: 1.5 }}>
          {t("media.preparationDialog.section3Heading")}
        </Typography>

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
          <Stack direction="row" spacing={0.5} sx={{ alignItems: "flex-start" }}>
            <CapturedValueField
              kind="Ph"
              targetUnit="pH"
              equipmentOptions={sectionPhMeterOptions}
              label={t("media.preparationDialog.phLabel")}
              value={form.ph ?? ""}
              captureValue={phCapture}
              onChange={onPhChange}
              errorText={fieldErrors.ph}
              ariaDescribedBy={hintDescribedBy("media-ph")}
              renderUnconnected={() => (
                <NumericEntryField
                  label={t("media.preparationDialog.phLabel")}
                  kind="decimal"
                  value={form.ph ?? ""}
                  onChange={(v) => onSetField("ph", v)}
                  error={fieldErrors.ph}
                  aria-describedby={hintDescribedBy("media-ph")}
                />
              )}
            />
            <FieldHint id="media-ph" label={t("media.preparationDialog.phHintLabel")} hint={hints.ph} />
          </Stack>

          <DateField
            label={t("media.preparationDialog.expiryDateLabel")}
            value={form.expiryDate ?? ""}
            onChange={(v) => onSetField("expiryDate", v)}
            onIncompleteChange={onExpiryIncompleteChange}
            error={Boolean(fieldErrors.expiryDate)}
            helperText={fieldErrors.expiryDate}
          />
        </Box>
      </Box>

      <Divider />

      <Box ref={(el: HTMLDivElement | null) => { sectionRefs.current[3] = el; }} data-bench-section="3" sx={sectionWrapperSx}>
        <MediaAdditivesSection
          rows={additives}
          onChange={onAdditivesChange}
          stockLots={additiveStock}
          solutions={solutions}
          nextKey={nextAdditiveKey}
        />
      </Box>
    </Stack>
  );
}
