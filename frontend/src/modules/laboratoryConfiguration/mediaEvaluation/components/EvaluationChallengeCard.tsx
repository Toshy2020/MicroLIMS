import {
  Box,
  Button,
  Alert,
  FormHelperText,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Typography
} from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { PhotoStrip } from "../../../../components/photos/PhotoStrip";
import { StatusBadge } from "../../../../components/StatusBadge";
import type { IncubatorEquipmentItem } from "../../../../services/lookupCache";
import type { MaterialItem } from "../../../inventory/materials/types/materialTypes";
import { monospaceFontFamily } from "../../../../theme/palette";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../../utils/formatDate";
import type { CryovialItem } from "../../cryovials/types/cryovialTypes";
import type {
  ChallengeFormState,
  EvaluationType,
  MediaEvaluationChallenge,
  MediaLot
} from "../types/mediaEvaluationTypes";
import { atccDigits, formatTemperatureRange } from "../evaluationDisplay";
import { ReferenceLotField } from "./ReferenceLotField";
import { EvaluationResultSummary } from "./EvaluationResultSummary";
import { ChallengeOrganismSourcePicker } from "./ChallengeOrganismSourcePicker";

function MetaItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{label}</Typography>
      <Box sx={{ fontSize: 13.5, fontWeight: 600, color: "text.primary", mt: 0.25 }}>{children}</Box>
    </Box>
  );
}

export interface EvaluationChallengeCardProps {
  challenge: MediaEvaluationChallenge;
  evaluationType: EvaluationType;
  evaluationCompleted: boolean;
  form: ChallengeFormState;
  errors: {
    oldMediaCount?: string;
    newMediaCount?: string;
    resultChoice?: string;
    observedDescription?: string;
  };
  batches: CryovialItem[];
  disks: MaterialItem[];
  batchesFailed: boolean;
  disksFailed: boolean;
  batchesPending: boolean;
  disksPending: boolean;
  canReadDisks: boolean;
  canReadReferenceLots: boolean;
  onRetryLists: () => void;
  onSourceBusyChange: (busy: boolean) => void;
  incubators: IncubatorEquipmentItem[];
  referenceLotOptions: MediaLot[];
  canManageCryovials: boolean;
  canExecutePhotos: boolean;
  photoRequired: boolean | undefined;
  refreshKey: number;
  saving: boolean;
  onSetField: <K extends keyof ChallengeFormState>(key: K, value: ChallengeFormState[K]) => void;
  onSourceAssigned: (text: string) => void | Promise<void>;
  onSourceError: (text: string) => void;
  onConflict: () => void | Promise<void>;
  onSourceDirtyChange: (dirty: boolean) => void;
  onRecordIncubation: () => void;
  onRecordResult: () => void;
}

export function EvaluationChallengeCard({
  challenge: c,
  evaluationType,
  evaluationCompleted,
  form,
  errors,
  batches,
  disks,
  batchesFailed,
  disksFailed,
  batchesPending,
  disksPending,
  canReadDisks,
  canReadReferenceLots,
  onRetryLists,
  onSourceBusyChange,
  incubators,
  referenceLotOptions,
  canManageCryovials,
  canExecutePhotos,
  photoRequired,
  refreshKey,
  saving,
  onSetField,
  onSourceAssigned,
  onSourceError,
  onConflict,
  onSourceDirtyChange,
  onRecordIncubation,
  onRecordResult
}: EvaluationChallengeCardProps) {
  const { t } = useTranslation("labConfig");

  const hasSource = Boolean(c.cryovial || c.lyophilizedDisk);
  const hasIncubation = Boolean(c.incubation);
  // Point 9: strictly from server-supplied fields, never browser clock.
  const isReadyToRead = c.isReadyToRead === true;
  const earliestReadingAt = c.earliestReadingAt ?? c.incubation?.expectedReadingAt ?? null;


  const incubatorName = incubators.find((i) => i.id === c.incubation?.incubatorEquipmentId)?.name;

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: 2.5 }}>
      <Stack spacing={2}>
        {/* Header */}
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
          <Typography component="h2" sx={{ fontSize: 16, fontWeight: 700 }}>
            <Box component="span" sx={{ fontStyle: "italic" }}>
              {c.organism?.scientificName ?? "—"}
            </Box>
            {c.organism?.atccNumber
              ? ` ${t("media.lotRecord.atccSuffix", { atcc: atccDigits(c.organism.atccNumber) })}`
              : ""}
            {c.challengeRole ? ` · ${c.challengeRole}` : ""}
          </Typography>
          {c.outcome ? (
            <StatusBadge status={c.outcome} />
          ) : isReadyToRead ? (
            <StatusBadge status="ReadyToRead" label={t("mediaEvaluation.record.steps.readyToRead")} />
          ) : (
            <StatusBadge status="Pending" />
          )}
        </Box>

        {/* Metadata row matching evaluate-laptop.png */}
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(4, 1fr)" },
            gap: 2
          }}
        >
          <MetaItem label={t("mediaEvaluation.record.fields.initialInoculum")}>
            {c.initialInoculum || "—"}
          </MetaItem>
          <MetaItem label={t("mediaEvaluation.record.fields.organismSource")}>
            {c.cryovial ? (
              <>
                <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>{c.cryovial.code}</Box>{" "}
                <Box component="span" sx={{ fontWeight: 400, color: "text.secondary", fontSize: 12.5 }}>
                  ({t("mediaEvaluation.record.sourceLabels.thawedVial")})
                </Box>
              </>
            ) : c.lyophilizedDisk ? (
              <>
                {c.lyophilizedDisk.materialName}{" "}
                <Box component="span" sx={{ fontWeight: 400, color: "text.secondary", fontSize: 12.5 }}>
                  ({t("mediaEvaluation.record.sourceLabels.disk")})
                </Box>
              </>
            ) : (
              <Box component="span" sx={{ fontWeight: 400, color: "text.secondary" }}>
                {t("mediaEvaluation.record.sourceLabels.notSelected")}
              </Box>
            )}
          </MetaItem>
          <MetaItem label={t("mediaEvaluation.record.fields.incubator")}>
            {c.incubation ? (
              <>
                {incubatorName ? incubatorName : `#${c.incubation.incubatorEquipmentId ?? "—"}`}{" "}
                {c.incubation.temperature && (
                  <Box component="span" sx={{ fontWeight: 400, color: "text.secondary", fontSize: 12.5 }}>
                    {formatTemperatureRange(c.incubation.temperature)}
                  </Box>
                )}
              </>
            ) : (
              "—"
            )}
          </MetaItem>
          <MetaItem
            label={
              c.readAt
                ? t("mediaEvaluation.record.fields.readOn")
                : t("mediaEvaluation.record.fields.earliestReading")
            }
          >
            <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
              {c.readAt
                ? formatDateTimeWithTimeZone(c.readAt)
                : earliestReadingAt
                ? formatDateTimeWithTimeZone(earliestReadingAt)
                : "—"}
            </Box>
          </MetaItem>
        </Box>

        {/* Step 1: Organism source (when not yet assigned) */}
        {!hasSource && !c.outcome && (
          <ChallengeOrganismSourcePicker
            challenge={c}
            batches={batches}
            disks={disks}
            batchesFailed={batchesFailed}
            disksFailed={disksFailed}
            batchesPending={batchesPending}
            disksPending={disksPending}
            canReadDisks={canReadDisks}
            onRetryLists={onRetryLists}
            onBusyChange={onSourceBusyChange}
            canManageCryovials={canManageCryovials}
            refreshKey={refreshKey}
            onAssigned={onSourceAssigned}
            onError={onSourceError}
            onConflict={onConflict}
            onDirtyChange={onSourceDirtyChange}
          />
        )}

        {/* Step 2: Incubation */}
        {!hasIncubation && !c.outcome && (
          !hasSource ? (
            <Alert severity="info">
              {t("mediaEvaluation.record.steps.incubationLockedNoSource")}
            </Alert>
          ) : (
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "center" } }}>
              <Select
                size="small"
                displayEmpty
                value={form.incubatorEquipmentId ?? ""}
                onChange={(e) => onSetField("incubatorEquipmentId", e.target.value)}
                sx={{ minWidth: { xs: "100%", sm: 240 }, minHeight: 44 }}
                inputProps={{ "aria-label": t("mediaEvaluation.record.fields.incubator") }}
              >
                <MenuItem value="">
                  <em>{t("mediaEvaluation.record.steps.selectIncubator")}</em>
                </MenuItem>
                {incubators.map((i) => (
                  <MenuItem key={i.id} value={i.id}>{i.name}</MenuItem>
                ))}
              </Select>
              <Button
                variant="contained"
                disabled={saving || !form.incubatorEquipmentId}
                onClick={onRecordIncubation}
                sx={{ minHeight: 44, whiteSpace: "nowrap" }}
              >
                {t("mediaEvaluation.record.steps.recordIncubation")}
              </Button>
            </Stack>
          )
        )}

        {/* Step 3: Result */}
        {c.outcome ? (
          <EvaluationResultSummary challenge={c} evaluationType={evaluationType} />
        ) : !hasIncubation ? (
          <Alert severity="info">
            {t("mediaEvaluation.record.steps.resultLockedNoIncubation")}
          </Alert>
        ) : !isReadyToRead ? (
          <Alert severity="info">
            {earliestReadingAt
              ? t("mediaEvaluation.record.steps.resultLockedNotReady", {
                  dateTime: formatDateTimeWithTimeZone(earliestReadingAt)
                })
              : t("mediaEvaluation.record.steps.resultLockedNotReadyNoDate")}
          </Alert>
        ) : (
          <Stack spacing={2}>
            {evaluationType === "GrowthPromotion" && (
              <ReferenceLotField
                form={form}
                referenceLotOptions={referenceLotOptions}
                canReadReferenceLots={canReadReferenceLots}
                onSetField={onSetField}
              />
            )}

            <Box
              sx={{
                display: "grid",
                gridTemplateColumns:
                  evaluationType === "GrowthPromotion"
                    ? { xs: "1fr", sm: "1fr 1fr 1fr auto" }
                    : { xs: "1fr", sm: "1fr auto" },
                gap: 1.5,
                alignItems: "start"
              }}
            >
              {evaluationType === "GrowthPromotion" && (
                <>
                  <TextField
                    size="small"
                    label={t("mediaEvaluation.record.fields.previousCount")}
                    value={form.oldMediaCount ?? ""}
                    onChange={(e) => onSetField("oldMediaCount", e.target.value)}
                    error={Boolean(errors.oldMediaCount)}
                    helperText={errors.oldMediaCount}
                    slotProps={{ htmlInput: { inputMode: "numeric" } }}
                  />
                  <TextField
                    size="small"
                    label={t("mediaEvaluation.record.fields.newCount")}
                    value={form.newMediaCount ?? ""}
                    onChange={(e) => onSetField("newMediaCount", e.target.value)}
                    error={Boolean(errors.newMediaCount)}
                    helperText={errors.newMediaCount}
                    slotProps={{ htmlInput: { inputMode: "numeric" } }}
                  />
                  <TextField
                    size="small"
                    label={t("mediaEvaluation.record.fields.recoveryPercent")}
                    value={t("mediaEvaluation.record.fields.calculatedOnSave")}
                    slotProps={{ input: { readOnly: true } }}
                    sx={{
                      "& .MuiInputBase-input": { color: "text.secondary" }
                    }}
                  />
                </>
              )}

              {c.challengeRole === "Inhibition" && (
                <Box>
                  <Select
                    size="small"
                    fullWidth
                    displayEmpty
                    value={form.growthObserved ?? ""}
                    onChange={(e) => onSetField("growthObserved", e.target.value)}
                    error={Boolean(errors.resultChoice)}
                    sx={{ minHeight: 40 }}
                    inputProps={{ "aria-label": t("mediaEvaluation.record.fields.growthObserved") }}
                  >
                    <MenuItem value="">
                      <em>{t("mediaEvaluation.record.fields.growthObserved")}</em>
                    </MenuItem>
                    <MenuItem value="yes">{t("mediaEvaluation.record.resultCard.yes")}</MenuItem>
                    <MenuItem value="no">{t("mediaEvaluation.record.resultCard.no")}</MenuItem>
                  </Select>
                  {errors.resultChoice && <FormHelperText error>{errors.resultChoice}</FormHelperText>}
                </Box>
              )}

              {c.challengeRole === "Indication" && (
                <Stack spacing={1.5}>
                  <TextField
                    size="small"
                    fullWidth
                    label={t("mediaEvaluation.record.fields.observedDescription")}
                    value={form.observedDescription ?? ""}
                    onChange={(e) => onSetField("observedDescription", e.target.value)}
                    error={Boolean(errors.observedDescription)}
                    helperText={
                      errors.observedDescription ??
                      t("mediaEvaluation.record.fields.expectedDescription", { value: c.expectedDescription ?? "—" })
                    }
                  />
                  <Box>
                    <Select
                      size="small"
                      fullWidth
                      displayEmpty
                      value={form.manualConform ?? ""}
                      onChange={(e) => onSetField("manualConform", e.target.value)}
                      error={Boolean(errors.resultChoice)}
                      sx={{ minHeight: 40 }}
                      inputProps={{ "aria-label": t("mediaEvaluation.record.fields.judgement") }}
                    >
                      <MenuItem value="">
                        <em>{t("mediaEvaluation.record.fields.judgement")}</em>
                      </MenuItem>
                      <MenuItem value="conform">{t("mediaEvaluation.record.conform")}</MenuItem>
                      <MenuItem value="nonconform">{t("mediaEvaluation.record.nonConform")}</MenuItem>
                    </Select>
                    {errors.resultChoice && <FormHelperText error>{errors.resultChoice}</FormHelperText>}
                  </Box>
                </Stack>
              )}

              {evaluationType === "EnrichmentCharacteristics" && (
                <Box>
                  <Select
                    size="small"
                    fullWidth
                    displayEmpty
                    value={form.isTurbid ?? ""}
                    onChange={(e) => onSetField("isTurbid", e.target.value)}
                    error={Boolean(errors.resultChoice)}
                    sx={{ minHeight: 40 }}
                    inputProps={{ "aria-label": t("mediaEvaluation.record.fields.turbidOrClear") }}
                  >
                    <MenuItem value="">
                      <em>{t("mediaEvaluation.record.fields.turbidOrClear")}</em>
                    </MenuItem>
                    <MenuItem value="yes">{t("mediaEvaluation.record.resultCard.turbid")}</MenuItem>
                    <MenuItem value="no">{t("mediaEvaluation.record.resultCard.clear")}</MenuItem>
                  </Select>
                  {errors.resultChoice && <FormHelperText error>{errors.resultChoice}</FormHelperText>}
                </Box>
              )}

              <Button
                variant="contained"
                disabled={saving}
                onClick={onRecordResult}
                sx={{ minHeight: { xs: 44, sm: 40 }, whiteSpace: "nowrap", fontWeight: 700, px: 3 }}
              >
                {t("mediaEvaluation.record.steps.saveResult")}
              </Button>
            </Box>
          </Stack>
        )}

        {/* Photos strip */}
        <Box
          sx={{
            p: 1.5,
            borderRadius: 2,
            border: "1px dashed",
            borderColor: "divider",
            bgcolor: "background.default"
          }}
        >
          <PhotoStrip
            compact
            target={{ targetType: "MediaChallenge", targetId: c.id }}
            photoRequired={photoRequired}
            requireAddedLaterReason={Boolean(c.outcome)}
            readOnly={!canExecutePhotos || evaluationCompleted}
          />
        </Box>
      </Stack>
    </Paper>
  );
}
