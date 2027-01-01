import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../../../../i18n";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Step,
  StepButton,
  Stepper,
  Typography,
  useTheme
} from "@mui/material";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import { MediaPreparationService } from "../services/MediaPreparationService";
import type { MediaLot } from "../../mediaEvaluation/types/mediaEvaluationTypes";
import { LoadFailuresAlert } from "../../../../components/LoadErrorAlert";
import { useLastChoiceDefault } from "../../../../components/entry/LastChoiceField";
import { entryDefaultsService } from "../../../../services/entryDefaultsService";
import { BenchDialog } from "../../../../components/bench/BenchDialog";
import { DraftRestoreNotice } from "../../../../components/bench/DraftRestoreNotice";
import { useBenchDraft } from "../../../../hooks/useBenchDraft";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useBenchMode } from "../../../../theme/BenchModeContext";
import { OfflineDraftNotice, classifySaveFailure, draftHeaderArgs, useKeptOffline } from "../../../testingWorkspace/benchSave";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { extractServerFieldErrors } from "../../../../utils/serverFieldErrors";
import { AdditiveRow, buildAdditivesPayload, validateAdditives } from "../components/mediaAdditives";
import type { CapturedValueInput } from "../../../../services/instrumentService";
import {
  MEDIA_FIELD_MAP,
  matchMediaField,
  pickMediaDraft,
  utcTodayIso,
  type MediaDraftValues,
  type MediaFieldKey,
  type MediaPreparationFormState
} from "./mediaPreparationHelpers";
import { MediaPreparationSections } from "./MediaPreparationSections";
import { useMediaPreparationData } from "./useMediaPreparationData";

interface Props {
  open: boolean;
  onClose: () => void;
  onSuccess: (newLot: MediaLot) => void;
}

export function MediaPreparationDialog({ open, onClose, onSuccess }: Props) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const { benchMode } = useBenchMode();

  const [form, setForm] = useState<MediaPreparationFormState>({});
  const [totalWeightCapture, setTotalWeightCapture] = useState<CapturedValueInput | null>(null);
  const [phCapture, setPhCapture] = useState<CapturedValueInput | null>(null);
  const [additives, setAdditives] = useState<AdditiveRow[]>([]);
  const additiveKey = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [expiryIncomplete, setExpiryIncomplete] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<MediaFieldKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const [keptOffline, setKeptOffline] = useKeptOffline();
  const [activeSection, setActiveSection] = useState(0);
  const sectionRefs = useRef<(HTMLDivElement | null)[]>([]);

  const autoclaveLastChoice = useLastChoiceDefault<number>("equipment");
  const { applyDefault: applyAutoclaveDefault, reset: resetAutoclaveDefault } = autoclaveLastChoice;
  const [offeredAutoclaveId, setOfferedAutoclaveId] = useState<number | null>(null);
  const defaultAppliedRef = useRef(false);
  const formRef = useRef(form);
  formRef.current = form;

  const data = useMediaPreparationData(open, form.materialId);
  const {
    usableStock,
    selectedMaterial,
    sectionId,
    autoclaves,
    balanceOptions,
    phMeterOptions,
    allStock,
    solutions,
    autoclavePrograms,
    programsFailed,
    failedLists,
    loadPrograms,
    retryPrograms,
    retryAll
  } = data;

  useEffect(() => {
    if (open) {
      setError(null);
      setFieldErrors({});
      setExpiryIncomplete(false);
      setKeptOffline(false);
      setActiveSection(0);
      setForm({});
      setTotalWeightCapture(null);
      setPhCapture(null);
      setAdditives([]);
      setOfferedAutoclaveId(null);
      defaultAppliedRef.current = false;
      resetAutoclaveDefault();
    }
  }, [open, setKeptOffline, resetAutoclaveDefault]);

  // The server offers the user's last autoclave only if it would pass save-time checks.
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    entryDefaultsService
      .get({ context: "mediaPreparation" }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setOfferedAutoclaveId(res.defaults.find((d) => d.field === "autoclaveEquipmentId")?.id ?? null);
      })
      .catch(() => {
        // A missing default is not an error: the field simply stays empty.
      });
    return () => controller.abort();
  }, [open]);

  useEffect(() => {
    if (offeredAutoclaveId === null) return;
    if (!autoclaves.some((a) => a.id === offeredAutoclaveId)) return;
    if (defaultAppliedRef.current || formRef.current.autoclaveEquipmentId) return;
    defaultAppliedRef.current = true;
    setForm((f) => ({ ...f, autoclaveEquipmentId: offeredAutoclaveId }));
    applyAutoclaveDefault(offeredAutoclaveId);
    void loadPrograms(offeredAutoclaveId);
  }, [offeredAutoclaveId, autoclaves, applyAutoclaveDefault, loadPrograms]);

  const sectionBalanceOptions = useMemo(
    () => balanceOptions.filter((e) => sectionId == null || e.sectionId == null || e.sectionId === sectionId),
    [balanceOptions, sectionId]
  );

  const sectionPhMeterOptions = useMemo(
    () => phMeterOptions.filter((e) => sectionId == null || e.sectionId == null || e.sectionId === sectionId),
    [phMeterOptions, sectionId]
  );

  const additiveStock = allStock.filter(
    (m) =>
      m.status === "InStock" &&
      m.materialType !== "DehydratedMedia" &&
      m.materialType !== "LyophilizedMicroorganism" &&
      m.approvalStatus !== "PendingReview" &&
      m.approvalStatus !== "Rejected" &&
      (sectionId == null || m.sectionId === sectionId)
  );

  const benchSections = [
    t("media.preparationDialog.benchSections.preparationDetails"),
    t("media.preparationDialog.benchSections.sterilization"),
    t("media.preparationDialog.benchSections.quality"),
    t("media.preparationDialog.benchSections.additives")
  ];

  const draftValues = useMemo<MediaDraftValues>(() => ({ ...form, additives }), [form, additives]);
  const draft = useBenchDraft<MediaDraftValues>({
    formKey: "media-preparation",
    recordKey: "new",
    recordVersion: null,
    title: selectedMaterial
      ? t("media.preparationDialog.draftTitleNamed", { name: selectedMaterial.materialName })
      : t("media.preparationDialog.draftTitle"),
    values: draftValues,
    pick: pickMediaDraft,
    enabled: benchMode && open
  });

  const handleRestore = () => {
    const restored = draft.acceptRestore();
    if (!restored) return;
    const { additives: restoredAdditives, ...restoredForm } = restored;
    setForm(restoredForm);
    if (Array.isArray(restoredAdditives)) {
      const maxKey = restoredAdditives.reduce((m, r) => Math.max(m, r.key), 0);
      additiveKey.current = Math.max(additiveKey.current, maxKey);
      setAdditives(restoredAdditives);
    }
    if (restoredForm.autoclaveEquipmentId) {
      void loadPrograms(Number(restoredForm.autoclaveEquipmentId));
    }
  };

  const setField = <K extends keyof MediaPreparationFormState>(k: K, v: MediaPreparationFormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (k in MEDIA_FIELD_MAP || k === "materialId" || k === "totalWeight" || k === "totalVolume" || k === "autoclaveEquipmentId" || k === "autoclaveProgram" || k === "cycleNumber" || k === "ph" || k === "expiryDate") {
      const fk = k as MediaFieldKey;
      setFieldErrors((prev) => (prev[fk] ? { ...prev, [fk]: undefined } : prev));
    }
  };

  const handleAutoclaveChange = async (eqId: number | "") => {
    autoclaveLastChoice.notifyValueChanged();
    setField("autoclaveEquipmentId", eqId);
    setField("autoclaveProgramId", "");
    setField("autoclaveProgram", "");
    setField("loadType", "");
    setField("temperature", "");
    setField("cycleTime", "");
    await loadPrograms(eqId ? Number(eqId) : null);
  };

  const handleProgramChange = (progId: number | "") => {
    const prog = autoclavePrograms.find((p) => p.id === Number(progId));
    if (prog) {
      setForm((f) => ({
        ...f,
        autoclaveProgramId: prog.id,
        autoclaveProgram: `${prog.programCode}: ${prog.programName}`,
        loadType: prog.loadType,
        temperature: prog.temperature,
        cycleTime: prog.cycleTimeMinutes
      }));
    } else {
      setForm((f) => ({
        ...f,
        autoclaveProgramId: "",
        autoclaveProgram: "",
        loadType: "",
        temperature: "",
        cycleTime: ""
      }));
    }
  };

  const submitPreparation = async () => {
    setError(null);
    setFieldErrors({});
    setKeptOffline(false);

    if (!form.materialId) { setError(t("media.preparationDialog.errors.materialRequired")); return; }
    if (selectedMaterial && selectedMaterial.mediaProductId == null) { setError(t("media.preparationDialog.errors.notLinked")); return; }
    if (!form.totalWeight) { setError(t("media.preparationDialog.errors.weightRequired")); return; }
    if (!form.totalVolume) { setError(t("media.preparationDialog.errors.volumeRequired")); return; }
    if (!form.autoclaveEquipmentId) { setError(t("media.preparationDialog.errors.autoclaveRequired")); return; }
    if (!form.autoclaveProgram) { setError(t("media.preparationDialog.errors.programRequired")); return; }
    if (!form.loadType) { setError(t("media.preparationDialog.errors.loadTypeRequired")); return; }
    if (!form.temperature) { setError(t("media.preparationDialog.errors.temperatureRequired")); return; }
    if (!form.cycleTime) { setError(t("media.preparationDialog.errors.cycleTimeRequired")); return; }
    if (!form.cycleNumber) { setError(t("media.preparationDialog.errors.cycleNumberRequired")); return; }
    if (!form.ph) { setError(t("media.preparationDialog.errors.phRequired")); return; }
    if (expiryIncomplete) { setError(t("media.preparationDialog.errors.expiryIncomplete")); return; }
    if (!form.expiryDate) { setError(t("media.preparationDialog.errors.expiryRequired")); return; }
    if (form.expiryDate < utcTodayIso()) { setError(t("media.preparationDialog.errors.expiryInPast")); return; }

    const additiveError = validateAdditives(additives);
    if (additiveError) { setError(additiveError); return; }

    setSaving(true);
    try {
      const result = await MediaPreparationService.prepare(
        {
          materialId: Number(form.materialId),
          totalWeight: Number(form.totalWeight),
          totalVolume: form.totalVolume,
          autoclaveEquipmentId: Number(form.autoclaveEquipmentId),
          autoclaveProgram: form.autoclaveProgram,
          loadType: form.loadType,
          temperature: Number(form.temperature),
          cycleTime: Number(form.cycleTime),
          cycleNumber: Number(form.cycleNumber),
          ph: Number(form.ph),
          expiryDate: form.expiryDate,
          additives: buildAdditivesPayload(additives),
          ...(totalWeightCapture ? { totalWeightCapture } : {}),
          ...(phCapture ? { phCapture } : {})
        },
        ...draftHeaderArgs(draft.submitHeaders())
      );

      await draft.onSubmitted();
      onSuccess(result);
      onClose();
    } catch (err: unknown) {
      const failure = classifySaveFailure(err);
      if (benchMode && failure.kind === "network") {
        setKeptOffline(true);
        return;
      }
      if (benchMode && failure.kind === "conflict") {
        await draft.onRejected(failure.message);
        setError(failure.message);
        return;
      }
      const nextFieldErrors = extractServerFieldErrors(err, MEDIA_FIELD_MAP, matchMediaField);
      if (Object.keys(nextFieldErrors).length > 0) setFieldErrors(nextFieldErrors);
      setError(getErrorMessage(err, t("media.preparationDialog.errors.prepareFailed")));
    } finally {
      setSaving(false);
    }
  };

  const isDirty = Boolean(
    form.materialId ||
    form.totalWeight ||
    form.totalVolume ||
    // The autoclave the server proposed is not something the user would lose.
    (form.autoclaveEquipmentId && !autoclaveLastChoice.isDefault) ||
    form.autoclaveProgram ||
    form.cycleNumber ||
    form.ph ||
    form.expiryDate ||
    additives.length > 0
  );

  const discardGuard = useDiscardGuard(isDirty, onClose);

  const dialogTitle = (
    <Box component="span" sx={{ display: "block" }}>
      <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <ScienceOutlinedIcon sx={{ color: theme.palette.primary.main }} />
        <Typography component="span" sx={{ fontSize: 18, fontWeight: 700, color: theme.palette.primary.main }}>
          {t("media.preparationDialog.title")}
        </Typography>
      </Box>
      <Typography component="span" sx={{ display: "block", fontSize: 12, color: "text.secondary", mt: 0.5 }}>
        {t("media.preparationDialog.subtitle")}
      </Typography>
    </Box>
  );

  const formBody = (
    <>
      <LoadFailuresAlert failed={failedLists} onRetry={retryAll} sx={{ mb: 2 }} />
      {benchMode && (
        <DraftRestoreNotice
          startedAt={draft.restoredStartedAt}
          onRestore={handleRestore}
          onDiscard={() => void draft.discard()}
        />
      )}
      {benchMode && keptOffline && (
        <OfflineDraftNotice onTryAgain={() => void submitPreparation()} />
      )}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {benchMode && (
        <Stepper
          nonLinear
          activeStep={activeSection}
          aria-label={t("media.preparationDialog.stepsAriaLabel")}
          sx={{ mb: 2 }}
          data-testid="media-step-indicator"
        >
          {benchSections.map((label, index) => (
            <Step key={label}>
              <StepButton
                onClick={() => {
                  setActiveSection(index);
                  sectionRefs.current[index]?.scrollIntoView?.({ behavior: "smooth", block: "start" });
                }}
              >
                {label}
              </StepButton>
            </Step>
          ))}
        </Stepper>
      )}
      <MediaPreparationSections
        form={form}
        fieldErrors={fieldErrors}
        saving={saving}
        benchMode={benchMode}
        sectionRefs={sectionRefs}
        usableStock={usableStock}
        selectedMaterial={selectedMaterial}
        autoclaves={autoclaves}
        autoclaveIsDefault={autoclaveLastChoice.isDefault}
        autoclavePrograms={autoclavePrograms}
        programsFailed={programsFailed}
        onRetryPrograms={retryPrograms}
        sectionBalanceOptions={sectionBalanceOptions}
        sectionPhMeterOptions={sectionPhMeterOptions}
        totalWeightCapture={totalWeightCapture}
        phCapture={phCapture}
        onWeightChange={(v, cap) => {
          setField("totalWeight", v);
          setTotalWeightCapture(cap);
        }}
        onPhChange={(v, cap) => {
          setField("ph", v);
          setPhCapture(cap);
        }}
        onSetField={setField}
        onAutoclaveChange={handleAutoclaveChange}
        onProgramChange={handleProgramChange}
        onExpiryIncompleteChange={setExpiryIncomplete}
        additives={additives}
        onAdditivesChange={setAdditives}
        additiveStock={additiveStock}
        solutions={solutions}
        nextAdditiveKey={() => ++additiveKey.current}
      />
    </>
  );

  if (benchMode) {
    return (
      <BenchDialog
        open={open}
        title={dialogTitle}
        onClose={() => {
          void (async () => {
            if (isDirty && !draft.restored) await draft.discard();
            onClose();
          })();
        }}
        onSave={() => void submitPreparation()}
        saving={saving}
        saveLabel={t("media.preparationDialog.saveLabel")}
        dirty={isDirty}
        maxWidth="md"
      >
        {formBody}
      </BenchDialog>
    );
  }

  return (
    <>
      <Dialog
        open={open}
        onClose={() => {
          if (!saving) discardGuard.requestClose();
        }}
        fullWidth
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPreparation();
          }}
        >
          <DialogTitle sx={{ pb: 1 }}>{dialogTitle}</DialogTitle>
          <DialogContent dividers>{formBody}</DialogContent>
          <DialogActions sx={{ p: 2 }}>
            <Button onClick={() => discardGuard.requestClose()} variant="outlined" disabled={saving}>
              {t("media.preparationDialog.cancel")}
            </Button>
            <Button type="submit" variant="contained" disabled={saving} color="primary" sx={{ fontWeight: 700 }}>
              {saving ? t("media.preparationDialog.saving") : t("media.preparationDialog.saveLabel")}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
      {discardGuard.confirmation}
    </>
  );
}
