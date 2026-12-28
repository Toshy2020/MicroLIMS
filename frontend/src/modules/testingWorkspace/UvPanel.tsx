import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControl,
  FormHelperText,
  InputLabel,
  MenuItem,
  Select,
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
import { SignatureDialog } from "../../components/SignatureDialog";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import { Ltr } from "../../components/Ltr";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { useTranslation } from "../../i18n";
import { CriteriaCard, ResultSection, VerdictBanner } from "../../components/lab";
import type { CriteriaRow, Verdict } from "../../components/lab";
import { tableHeadSx } from "../../theme";
import { TestWorkflowService } from "./services/TestWorkflowService";
import { SampleSummaryService } from "./services/SampleSummaryService";
import type { ParameterResultDetail } from "./types/sampleSummaryTypes";
import type {
  RecordUvParameterRequest,
  RecordUvResultRequest,
  SampleMoistureResult
} from "./types/testWorkflowTypes";
import { SpecificationService, SpecificationDto } from "../laboratoryConfiguration/specifications/services/SpecificationService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { TestDefinitionOption } from "../../hooks/useTestDefinitions";
import { EquipmentConfigurationService, ConfiguredEquipmentSummary } from "../laboratoryConfiguration/masterDataSimple/services/EquipmentConfigurationService";
import { getSections, LaboratorySection } from "../../services/laboratorySectionService";
import { MaterialService } from "../inventory/materials/services/MaterialService";
import { formatMoistureLabel, getMissingMoistureMessage } from "./utils/moistureRetentionHelpers";
import { UvReviewPanel, UV_MODE_LABELS } from "./uv/UvReviewPanel";
import { CapturedValueField } from "../../components/instruments";
import type { CapturedValueInput, InstrumentEquipmentOption } from "../../services/instrumentService";

interface Props {
  testOrderId: number;
  displayName: string;
  sampleReferenceNumber?: string | null;
  testCode?: string;
  itemId?: number | null;
  sampleId?: number | null;
  current: {
    workflowType?: string;
    testName?: string;
    sampleContext?: {
      sampleName?: string;
      systemReferenceNumber?: string | null;
      [key: string]: unknown;
    };
    allStepsComplete?: boolean;
    finalResult?: string | null;
    returnInfo?: { reason?: string | null } | null;
  };
  onRecorded: () => Promise<void> | void;
  onClose?: () => void;
}

export interface StandardMaterialOption {
  id: number;
  materialName: string;
  batchNumber: string;
  lotLabel?: string;
  purity?: number | null;
  moisturePercent?: number | null;
  materialType?: string | null;
  materialMasterEntryId?: number | null;
  code?: string | null;
}

interface SpecParamState {
  wavelengthNm: string;
  referenceAbsorbance: string;
  replicates: { weightG: string; weightCapture?: CapturedValueInput | null; absorbance: string }[];
}

const getLocalIsoString = (date: Date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export function UvPanel({
  testOrderId,
  displayName,
  sampleReferenceNumber,
  testCode,
  sampleId,
  current,
  onRecorded
}: Props) {
  const { t } = useTranslation("testingWorkspace");
  const theme = useTheme();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [testDef, setTestDef] = useState<TestDefinitionOption | null>(null);
  const [specs, setSpecs] = useState<SpecificationDto[]>([]);
  const [equipmentList, setEquipmentList] = useState<ConfiguredEquipmentSummary[]>([]);
  const [balanceOptions, setBalanceOptions] = useState<InstrumentEquipmentOption[]>([]);
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<number | "">("");

  const [analysedAt, setAnalysedAt] = useState(() => getLocalIsoString());
  const [comment, setComment] = useState("");
  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(signing ? "ResultRecorded" : null);

  // Standard comparison fields
  const [standardLots, setStandardLots] = useState<StandardMaterialOption[]>([]);
  const [standardMaterialId, setStandardMaterialId] = useState<number | "">("");
  const [standardWeightG, setStandardWeightG] = useState("");
  const [standardWeightCapture, setStandardWeightCapture] = useState<CapturedValueInput | null>(null);
  const [standardAbsorbance, setStandardAbsorbance] = useState("");

  // Moisture state
  const [moisture, setMoisture] = useState<SampleMoistureResult | null>(null);
  const [moistureStatus, setMoistureStatus] = useState<"idle" | "loading" | "loaded" | "error">("idle");
  const [moistureError, setMoistureError] = useState("");

  // Parameter states and touched replicate weights for row-0 prefilling
  const [paramStates, setParamStates] = useState<Record<number, SpecParamState>>({});
  const [touchedWeights, setTouchedWeights] = useState<Record<string, boolean>>({});

  // Outcome / completion view
  const [outcome, setOutcome] = useState<{ outcomeSummary?: string; status?: string } | null>(null);
  const [recorded, setRecorded] = useState<ParameterResultDetail[]>([]);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const effectiveTestCode = current.testName || testCode || "";
  const showCompleted = Boolean(current.allStepsComplete || outcome);

  // Fetch recorded results on completion
  useEffect(() => {
    if (!showCompleted || sampleId == null) return;
    let active = true;
    setSummaryError(null);
    SampleSummaryService.getSummary(sampleId)
      .then((summary) => {
        const ord = summary.testOrders?.find((t) => t.testOrderId === testOrderId);
        if (active) setRecorded(ord?.analysis?.parameterResults ?? []);
      })
      .catch((err: unknown) => {
        if (active) {
          setSummaryError(
            (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
              t("uv.loadSummaryFailed")
          );
        }
      });
    return () => {
      active = false;
    };
  }, [showCompleted, sampleId, testOrderId]);

  // Initial load
  useEffect(() => {
    let active = true;

    const loadData = async () => {
      setLoading(true);
      setError(null);

      try {
        // 1. Fetch test definitions
        const defs: TestDefinitionOption[] = await masterDataOptions.getTestDefinitions();
        const matchedDef = defs.find((d) => d.code === effectiveTestCode) ?? null;

        // 2. Fetch specifications for this item and test
        const itemSpecs = await SpecificationService.getForTestOrder(testOrderId);
        const loadedSpecs: SpecificationDto[] = (itemSpecs ?? [])
          .filter((s) => s.testCode === effectiveTestCode)
          .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));

        if (loadedSpecs.length === 0) {
          if (active) {
            setError(t("uv.noSpecsConfigured", { testCode: effectiveTestCode }));
            setLoading(false);
          }
          return;
        }

        // 3. Load FP section equipment (UvVis or Other only) + balances for weight capture
        let fpInstruments: ConfiguredEquipmentSummary[] = [];
        let fpBalances: InstrumentEquipmentOption[] = [];
        try {
          const [sections, allEquip, fetchedBalances] = await Promise.all([
            getSections(),
            EquipmentConfigurationService.getConfiguredSummary(),
            (masterDataOptions.getEquipment?.("Balance") ?? Promise.resolve([])).catch(() => [])
          ]);
          const fpSec = (sections ?? []).find((s: LaboratorySection) => s.sectionCode === "FP");
          const isUvType = (eqType: string | number | undefined) => eqType === "UvVis" || eqType === "Other";
          fpInstruments = (allEquip ?? []).filter(
            (e) =>
              isUvType(e.type) &&
              ((fpSec && e.sectionId === fpSec.sectionId) ||
                e.section?.code === "FP" ||
                e.section?.sectionCode === "FP")
          );
          const rawBalances = Array.isArray(fetchedBalances) ? (fetchedBalances as InstrumentEquipmentOption[]) : [];
          fpBalances = rawBalances.filter(
            (e) => !fpSec || e.sectionId == null || e.sectionId === fpSec.sectionId
          );
        } catch (err: unknown) {
          if (active) {
            setError(
              (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
                t("uv.loadEquipmentFailed")
            );
            setLoading(false);
          }
          return;
        }

        // 4. Load usable standard lots if standard comparison
        const calcMode = matchedDef?.uvCalculationMode;
        if (calcMode === "StandardComparison") {
          try {
            // only lots of the test's standard material; the server refuses any other lot
            const all = await MaterialService.getUsableReferenceStandards();
            if (active && Array.isArray(all)) {
              const lots = (all as StandardMaterialOption[]).filter((l) => l.materialMasterEntryId === matchedDef?.uvStandardEntryId);
              setStandardLots(lots);
              if (lots.length === 1) {
                setStandardMaterialId(lots[0].id);
              }
            }
          } catch (err: unknown) {
            if (active) {
              setError(
                (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
                  t("uv.loadStandardLotsFailed")
              );
              setLoading(false);
            }
            return;
          }
        }

        // 5. Check moisture requirement
        const hasLod = loadedSpecs.some(
          (s) => s.resultBasis === "PercentDriedBasis" || s.resultBasis === "PercentAnhydrousBasis"
        );
        if (hasLod) {
          setMoistureStatus("loading");
          try {
            const m = await TestWorkflowService.getMoisture(testOrderId);
            if (active) {
              setMoisture(m);
              setMoistureStatus("loaded");
            }
          } catch (err: unknown) {
            if (active) {
              setMoisture(null);
              setMoistureError(
                (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
                  t("uv.loadSampleMoistureFailed")
              );
              setMoistureStatus("error");
            }
          }
        } else {
          setMoisture(null);
          setMoistureStatus("idle");
        }

        // 6. Initialize parameters and replicates (wavelength starts empty)
        const repCount =
          matchedDef?.replicateCount && matchedDef.replicateCount >= 1 && matchedDef.replicateCount <= 30
            ? matchedDef.replicateCount
            : 1;

        const initParams: Record<number, SpecParamState> = {};
        for (const s of loadedSpecs) {
          initParams[s.id!] = {
            wavelengthNm: "",
            referenceAbsorbance: "",
            replicates: Array.from({ length: repCount }, () => ({
              weightG: "",
              absorbance: ""
            }))
          };
        }

        if (active) {
          setTestDef(matchedDef);
          setSpecs(loadedSpecs);
          setEquipmentList(fpInstruments);
          setBalanceOptions(fpBalances);
          if (fpInstruments.length === 1) {
            setSelectedEquipmentId(fpInstruments[0].id);
          }
          setParamStates(initParams);
        }
      } catch (err: unknown) {
        const msg =
          (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
          t("uv.loadConfigFailed");
        if (active) setError(msg);
      } finally {
        if (active) setLoading(false);
      }
    };

    loadData();

    return () => {
      active = false;
    };
  }, [effectiveTestCode, testOrderId]);

  const replicateCount = useMemo(() => {
    return testDef?.replicateCount && testDef.replicateCount >= 1 && testDef.replicateCount <= 30
      ? testDef.replicateCount
      : 1;
  }, [testDef?.replicateCount]);

  const mode = testDef?.uvCalculationMode ?? "SpecificAbsorbanceAssay";
  const isLimitMode = mode === "AbsorbanceLimit";
  const isStandardMode = mode === "StandardComparison";
  const isAssayMode = mode === "SpecificAbsorbanceAssay";
  const isValueMode = mode === "SpecificAbsorbanceValue";

  const hasLodRequirement = useMemo(() => {
    return specs.some((s) => s.resultBasis === "PercentDriedBasis" || s.resultBasis === "PercentAnhydrousBasis");
  }, [specs]);

  const handleRetryMoisture = useCallback(async () => {
    setMoistureStatus("loading");
    try {
      const m = await TestWorkflowService.getMoisture(testOrderId);
      setMoisture(m);
      setMoistureStatus("loaded");
    } catch (err: unknown) {
      setMoisture(null);
      setMoistureError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
          t("uv.loadSampleMoistureFailed")
      );
      setMoistureStatus("error");
    }
  }, [testOrderId, t]);

  // Handle replicate weight change with prefill logic from row 0
  const handleReplicateWeightChange = (
    specId: number,
    repIdx: number,
    val: string,
    weightCapture?: CapturedValueInput | null
  ) => {
    setParamStates((prev) => {
      const next = { ...prev };
      const currentParam = next[specId];
      if (!currentParam) return prev;

      const nextReps = [...currentParam.replicates];
      nextReps[repIdx] = { ...nextReps[repIdx], weightG: val, weightCapture: weightCapture ?? null };
      next[specId] = { ...currentParam, replicates: nextReps };

      // If editing row 0 (the first spec), prefill other specs that have not been manually touched
      // (never copy readingId across parameters because each instrument reading can only be consumed once).
      const firstSpecId = specs[0]?.id;
      if (specId === firstSpecId) {
        const prefillCapture =
          weightCapture && weightCapture.readingId == null ? weightCapture : null;
        for (let i = 1; i < specs.length; i++) {
          const otherSpecId = specs[i].id!;
          const touchKey = `${otherSpecId}-${repIdx}`;
          if (!touchedWeights[touchKey]) {
            const otherParam = next[otherSpecId];
            if (otherParam) {
              const otherReps = [...otherParam.replicates];
              otherReps[repIdx] = { ...otherReps[repIdx], weightG: val, weightCapture: prefillCapture };
              next[otherSpecId] = { ...otherParam, replicates: otherReps };
            }
          }
        }
      }

      return next;
    });

    // If editing a non-first spec, mark this cell as touched so it won't be overwritten
    const firstSpecId = specs[0]?.id;
    if (specId !== firstSpecId) {
      setTouchedWeights((prev) => ({
        ...prev,
        [`${specId}-${repIdx}`]: true
      }));
    }
  };

  const handleReplicateAbsorbanceChange = (specId: number, repIdx: number, val: string) => {
    setParamStates((prev) => {
      const next = { ...prev };
      const currentParam = next[specId];
      if (!currentParam) return prev;

      const nextReps = [...currentParam.replicates];
      nextReps[repIdx] = { ...nextReps[repIdx], absorbance: val };
      next[specId] = { ...currentParam, replicates: nextReps };
      return next;
    });
  };

  const handleWavelengthChange = (specId: number, val: string) => {
    setParamStates((prev) => ({
      ...prev,
      [specId]: { ...prev[specId], wavelengthNm: val }
    }));
  };

  const handleReferenceAbsorbanceChange = (specId: number, val: string) => {
    setParamStates((prev) => ({
      ...prev,
      [specId]: { ...prev[specId], referenceAbsorbance: val }
    }));
  };

  // Preview computation per replicate
  const computeReplicatePreview = (spec: SpecificationDto, rep: { weightG: string; absorbance: string }): string => {
    const a = Number(rep.absorbance);
    if (isNaN(a) || rep.absorbance.trim() === "") return "—";

    if (isLimitMode) {
      return `${a.toFixed(3)} AU`;
    }

    const w = Number(rep.weightG);
    if (isNaN(w) || rep.weightG.trim() === "" || w <= 0) return "—";
    if (a <= 0) return "—";

    let asIs = 0;
    const v = testDef?.uvTotalVolumeMl ?? 0;

    if (isAssayMode) {
      const a1 = testDef?.uvSpecificAbsorbance ?? 0;
      if (a1 <= 0 || v <= 0) return "—";
      asIs = (a * v) / (a1 * w);
    } else if (isValueMode) {
      if (v <= 0) return "—";
      asIs = (a * v) / (w * 100);
    } else if (isStandardMode) {
      const stdA = Number(standardAbsorbance);
      const stdW = Number(standardWeightG);
      const stdV = testDef?.uvStandardVolumeMl ?? 0;
      if (stdA <= 0 || stdW <= 0 || stdV <= 0 || v <= 0) return "—";
      const lot = standardLots.find((l) => l.id === standardMaterialId);
      const purity = lot?.purity ?? 100;
      const lotMc = lot?.moisturePercent ?? 0;
      asIs = (a / stdA) * (stdW / w) * (v / stdV) * purity * ((100 - lotMc) / 100);
    }

    // A specific absorbance has no unit of its own; the others are percentages.
    const suffix = isValueMode ? (spec.unit?.trim() === "%" ? " %" : "") : " %";

    // Basis conversion
    if (spec.resultBasis === "PercentDriedBasis" || spec.resultBasis === "PercentAnhydrousBasis") {
      if (!moisture) return t("uv.asIsSuffix", { value: `${asIs.toFixed(2)}${suffix}` });
      const dried = asIs / ((100 - moisture.percent) / 100);
      return `${dried.toFixed(2)}${suffix}`;
    }

    return `${asIs.toFixed(2)}${suffix}`;
  };

  // Validation
  const isFormValid = useMemo(() => {
    if (specs.length === 0) return false;
    if (selectedEquipmentId === "") return false;
    if (!analysedAt.trim()) return false;

    // Check analysis time is not in the future
    const parsedDate = new Date(analysedAt);
    if (isNaN(parsedDate.getTime()) || parsedDate.getTime() > Date.now() + 5 * 60 * 1000) {
      return false;
    }

    // Check moisture requirement
    if (hasLodRequirement && !moisture) {
      return false;
    }

    // Standard comparison fields
    if (isStandardMode) {
      if (standardMaterialId === "") return false;
      const sW = Number(standardWeightG);
      const sA = Number(standardAbsorbance);
      if (isNaN(sW) || sW <= 0) return false;
      if (isNaN(sA) || sA <= 0 || sA > 5) return false;
    }

    // Validate parameters
    for (const s of specs) {
      const p = paramStates[s.id!];
      if (!p) return false;

      const wl = Number(p.wavelengthNm);
      if (isNaN(wl) || wl < 190 || wl > 1100) return false;

      if (isLimitMode) {
        const refA = Number(p.referenceAbsorbance);
        if (isNaN(refA) || refA <= 0 || refA > 5) return false;
      }

      if (p.replicates.length !== replicateCount) return false;

      for (const r of p.replicates) {
        if (r.absorbance.trim() === "") return false;
        const a = Number(r.absorbance);
        if (isLimitMode) {
          if (isNaN(a) || a < 0 || a > 5) return false;
        } else {
          if (isNaN(a) || a <= 0 || a > 5) return false;
          const w = Number(r.weightG);
          if (isNaN(w) || w <= 0) return false;
        }
      }
    }

    return true;
  }, [
    specs,
    selectedEquipmentId,
    analysedAt,
    hasLodRequirement,
    moisture,
    isStandardMode,
    standardMaterialId,
    standardWeightG,
    standardAbsorbance,
    paramStates,
    replicateCount,
    isLimitMode
  ]);

  const submit = async (password: string) => {
    setError(null);
    try {
      const payload: RecordUvResultRequest = {
        analysedAt: new Date(analysedAt).toISOString(),
        equipmentId: Number(selectedEquipmentId),
        standardMaterialId: isStandardMode && standardMaterialId !== "" ? Number(standardMaterialId) : null,
        standardWeightG: isStandardMode && standardWeightG !== "" ? Number(standardWeightG) : null,
        standardWeightCapture: isStandardMode ? standardWeightCapture : null,
        standardAbsorbance: isStandardMode && standardAbsorbance !== "" ? Number(standardAbsorbance) : null,
        parameters: specs.map((s): RecordUvParameterRequest => {
          const p = paramStates[s.id!];
          return {
            specificationId: s.id!,
            wavelengthNm: Number(p.wavelengthNm),
            referenceAbsorbance: isLimitMode && p.referenceAbsorbance !== "" ? Number(p.referenceAbsorbance) : null,
            replicates: (p?.replicates || []).map((r) => ({
              weightG: isLimitMode ? null : Number(r.weightG),
              weightCapture: isLimitMode ? null : (r.weightCapture ?? null),
              absorbance: Number(r.absorbance)
            }))
          };
        }),
        password,
        comment: comment.trim() || null
      };

      const res = await TestWorkflowService.recordUvResult(testOrderId, payload);
      setSigning(false);
      setOutcome({
        outcomeSummary: res?.outcomeSummary ?? res?.finalResult ?? undefined,
        status: res?.status ?? undefined
      });

      await onRecorded();
    } catch (err: unknown) {
      setSigning(false);
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        t("uv.recordFailed");
      setError(msg);
    }
  };

  const criteriaRows: CriteriaRow[] = specs.map((s) => ({
    parameter: s.parameterName || s.testCode,
    criterion:
      s.specLimit ||
      s.expectedResultText ||
      (s.lowerLimit != null || s.upperLimit != null ? `${s.lowerLimit ?? ""} \u2013 ${s.upperLimit ?? ""}` : "\u2014"),
    unit: s.unit || (isValueMode ? "" : "%"),
    source: t("uv.sourceSpecification")
  }));

  // Completion view
  if (showCompleted) {
    const serverStatus = outcome?.status ?? "";
    const headline = `${displayName}: ${outcome?.outcomeSummary ?? current.finalResult ?? t("uv.resultsRecordedFallback")}`;
    const verdict: Verdict | null = !serverStatus
      ? null
      : serverStatus.includes("OutOfSpecification")
      ? "Fail"
      : serverStatus.includes("RequiresReview")
      ? "Pending"
      : serverStatus.includes("WithinLimits")
      ? "Pass"
      : "Pending";

    return (
      <Stack spacing={2}>
        {verdict ? (
          <VerdictBanner verdict={verdict} detail={`${headline} (${serverStatus})`} />
        ) : (
          <Typography sx={{ fontWeight: 600 }}>{headline}</Typography>
        )}

        {summaryError && (
          <Alert severity="error">{summaryError}</Alert>
        )}

        {criteriaRows.length > 0 && <CriteriaCard rows={criteriaRows} />}

        {recorded.map((p) => (
          <UvReviewPanel key={p.id} parameter={p} testOrderId={testOrderId} />
        ))}
      </Stack>
    );
  }

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
        <CircularProgress size={32} />
      </Box>
    );
  }

  return (
    <Box>
      {current.returnInfo && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {current.returnInfo.reason
            ? t("uv.returnedWithReason", { reason: current.returnInfo.reason })
            : t("uv.returnedDefault")}
        </Alert>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Stack spacing={2.5}>
        {criteriaRows.length > 0 && <CriteriaCard rows={criteriaRows} />}

        {/* Section 1: Analysis Configuration */}
        <ResultSection
          step={1}
          title={t("uv.analysisConfiguration")}
          actions={
            <Stack direction="row" spacing={1}>
              <Chip size="small" variant="outlined" label={UV_MODE_LABELS[mode] ?? mode} />
              <Chip size="small" variant="outlined" label={t("uv.replicatesChip", { count: replicateCount })} />
              {testDef?.uvSpecificAbsorbance != null && (
                <Chip size="small" variant="outlined" label={t("uv.a1PctChip", { value: testDef.uvSpecificAbsorbance })} />
              )}
              {testDef?.uvTotalVolumeMl != null && (
                <Chip size="small" variant="outlined" label={t("uv.volumeChip", { value: testDef.uvTotalVolumeMl })} />
              )}
            </Stack>
          }
        >
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
            <TextField
              size="small"
              type="datetime-local"
              label={t("uv.analysisTime")}
              value={analysedAt}
              onChange={(e) => setAnalysedAt(e.target.value)}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { dir: "ltr" } }}
              required
              fullWidth
            />

            <FormControl size="small" fullWidth required>
              <InputLabel id="uv-equipment-select-label">{t("uv.equipmentLabel")}</InputLabel>
              <Select
                labelId="uv-equipment-select-label"
                label={t("uv.equipmentLabel")}
                value={selectedEquipmentId}
                onChange={(e) => setSelectedEquipmentId(String(e.target.value) === "" ? "" : Number(e.target.value))}
              >
                <MenuItem value="">
                  <em>{t("uv.selectSpectrophotometer")}</em>
                </MenuItem>
                {equipmentList.map((eq) => (
                  <MenuItem key={eq.id} value={eq.id}>
                    {eq.name} (<Ltr>{eq.code}</Ltr>)
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Box>

          {/* Standard Comparison Block */}
          {isStandardMode && (
            <Box sx={{ mt: 2, pt: 2, borderTop: "1px dashed", borderTopColor: "divider" }}>
              <Typography sx={{ fontWeight: 600, fontSize: 12, mb: 1.5, color: "text.secondary" }}>
                {t("uv.referenceStandardPrep")}
              </Typography>
              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr 1fr" }, gap: 2 }}>
                <FormControl size="small" fullWidth required>
                  <InputLabel id="standard-lot-label">{t("uv.standardLotLabel")}</InputLabel>
                  <Select
                    labelId="standard-lot-label"
                    label={t("uv.standardLotLabel")}
                    value={standardMaterialId}
                    onChange={(e) => setStandardMaterialId(String(e.target.value) === "" ? "" : Number(e.target.value))}
                  >
                    <MenuItem value="">
                      <em>{t("uv.selectStandardLot")}</em>
                    </MenuItem>
                    {standardLots.map((lot) => (
                      <MenuItem key={lot.id} value={lot.id}>
                        {lot.materialName} (<Ltr>{lot.lotLabel ?? lot.batchNumber}</Ltr>)
                      </MenuItem>
                    ))}
                  </Select>
                  {standardLots.length === 0 && <FormHelperText error>{t("uv.noUsableLot")}</FormHelperText>}
                </FormControl>

                <CapturedValueField
                  kind="Weight"
                  targetUnit="g"
                  equipmentOptions={balanceOptions}
                  label={t("uv.standardWeightLabel")}
                  value={standardWeightG}
                  captureValue={standardWeightCapture}
                  onChange={(val, cap) => {
                    setStandardWeightG(val);
                    setStandardWeightCapture(cap);
                  }}
                  required
                />

                <TextField
                  size="small"
                  label={t("uv.standardAbsorbanceLabel")}
                  type="number"
                  value={standardAbsorbance}
                  onChange={(e) => setStandardAbsorbance(e.target.value)}
                  slotProps={{ htmlInput: { step: "any", min: "0", max: "5", dir: "ltr" } }}
                  required
                  fullWidth
                />
              </Box>
            </Box>
          )}

          {/* Moisture result / missing message */}
          {hasLodRequirement && (
            <Box sx={{ mt: 2, pt: 2, borderTop: "1px dashed", borderTopColor: "divider" }}>
              {moistureStatus === "loading" ? (
                <Typography sx={{ fontSize: 13, color: "text.secondary", py: 0.5 }}>
                  {t("uv.loadingMoisture")}
                </Typography>
              ) : moistureStatus === "error" ? (
                <Alert
                  severity="error"
                  action={
                    <Button color="inherit" size="small" onClick={handleRetryMoisture}>
                      {t("uv.retry")}
                    </Button>
                  }
                  sx={{ width: "100%", fontSize: 13, py: 0.5 }}
                >
                  {moistureError || t("uv.loadMoistureFailed")}
                </Alert>
              ) : moisture ? (
                <Typography sx={{ fontSize: 13, color: "text.primary", py: 0.5, fontWeight: 500 }}>
                  {formatMoistureLabel(moisture)}
                </Typography>
              ) : (
                <Alert severity="warning" sx={{ width: "100%", fontSize: 13, py: 0.5 }}>
                  {getMissingMoistureMessage(specs)}
                </Alert>
              )}
            </Box>
          )}
        </ResultSection>

        {/* Section 2+: Parameters and Replicates */}
        {specs.map((s, specIdx) => {
          const p = paramStates[s.id!] ?? {
            wavelengthNm: "",
            referenceAbsorbance: "",
            replicates: []
          };

          return (
            <ResultSection
              key={s.id}
              step={specIdx + 2}
              title={t("uv.readingsTitle", { parameter: s.parameterName || s.testCode })}
            >
              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: isLimitMode ? "1fr 1fr" : "1fr" }, gap: 2, mb: 2 }}>
                <TextField
                  size="small"
                  label={t("uv.wavelengthLabel")}
                  type="number"
                  value={p.wavelengthNm}
                  onChange={(e) => handleWavelengthChange(s.id!, e.target.value)}
                  helperText={t("uv.wavelengthHelper")}
                  slotProps={{ htmlInput: { min: "190", max: "1100", step: "1", dir: "ltr" } }}
                  required
                  fullWidth
                />

                {isLimitMode && (
                  <TextField
                    size="small"
                    label={t("uv.referenceAbsorbanceLabel")}
                    type="number"
                    value={p.referenceAbsorbance}
                    onChange={(e) => handleReferenceAbsorbanceChange(s.id!, e.target.value)}
                    helperText={t("uv.referenceAbsorbanceHelper")}
                    slotProps={{ htmlInput: { min: "0", max: "5", step: "any", dir: "ltr" } }}
                    required
                    fullWidth
                  />
                )}
              </Box>

              <TableContainer sx={{ border: `1px solid ${theme.palette.divider}`, borderRadius: 1 }}>
                <Table size="small">
                  <TableHead sx={tableHeadSx(theme)}>
                    <TableRow>
                      <TableCell sx={{ fontSize: 12 }}>{t("uv.replicateCol")}</TableCell>
                      {!isLimitMode && (
                        <TableCell sx={{ fontSize: 12 }}>{t("uv.sampleWeightCol")}</TableCell>
                      )}
                      <TableCell sx={{ fontSize: 12 }}>{t("uv.absorbanceCol")}</TableCell>
                      <TableCell sx={{ fontSize: 12 }}>{t("uv.previewCol")}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {p.replicates.map((r, rIdx) => {
                      const previewStr = computeReplicatePreview(s, r);
                      return (
                        <TableRow key={rIdx} hover>
                          <TableCell sx={{ fontSize: 12, fontWeight: 600 }}>
                            {t("uv.repLabel", { index: rIdx + 1 })}
                          </TableCell>
                          {!isLimitMode && (
                            <TableCell sx={{ py: 0.5 }}>
                              <CapturedValueField
                                kind="Weight"
                                targetUnit="g"
                                equipmentOptions={balanceOptions}
                                label={t("uv.sampleWeightAria", { index: rIdx + 1 })}
                                ariaLabel={t("uv.sampleWeightAria", { index: rIdx + 1 })}
                                value={r.weightG}
                                captureValue={r.weightCapture ?? null}
                                onChange={(val, cap) => handleReplicateWeightChange(s.id!, rIdx, val, cap)}
                                required
                                compact
                              />
                            </TableCell>
                          )}
                          <TableCell sx={{ py: 0.5 }}>
                            <TextField
                              size="small"
                              label={t("uv.absorbanceAria", { index: rIdx + 1 })}
                              type="number"
                              value={r.absorbance}
                              onChange={(e) => handleReplicateAbsorbanceChange(s.id!, rIdx, e.target.value)}
                              slotProps={{ htmlInput: { min: isLimitMode ? "0" : "0.001", max: "5", step: "any", dir: "ltr" } }}
                              required
                              sx={{ maxWidth: 180 }}
                            />
                          </TableCell>
                          <TableCell sx={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
                            <Ltr>{previewStr}</Ltr>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResultSection>
          );
        })}

        {/* Section: Comment */}
        <TextField
          size="small"
          label={t("uv.commentOptional")}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          multiline
          rows={2}
          fullWidth
        />

        {/* Section: Action button */}
        <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
          <Button
            variant="contained"
            disabled={!isFormValid}
            onClick={() => setSigning(true)}
            sx={{ minWidth: 140, fontWeight: 700, textTransform: "none" }}
          >
            {t("uv.signAndRecord")}
          </Button>
        </Box>
      </Stack>

      <SignatureDialog
        open={signing}
        stepName={t("signature.uvStep")}
        confirmLabel={t("signature.signAndRecord")}
        details={{
          facts: (() => {
            const sampleRef = sampleReferenceNumber || current.sampleContext?.systemReferenceNumber || undefined;
            const testLabel = testDef?.displayName || effectiveTestCode;
            const selectedEq = equipmentList.find((eq) => eq.id === selectedEquipmentId);
            const selectedLot = standardLots.find((l) => l.id === standardMaterialId);
            const parsedTime = analysedAt ? new Date(analysedAt) : null;
            const singleSpec = specs.length === 1 ? specs[0] : null;
            const singleParam = singleSpec ? paramStates[singleSpec.id!] : undefined;
            return [
              ...(sampleRef ? [{ label: t("signature.sample"), value: sampleRef }] : []),
              ...(displayName ? [{ label: t("signature.item"), value: displayName }] : []),
              ...(testLabel ? [{ label: t("signature.test"), value: testLabel }] : []),
              {
                label: t("signature.parameters"),
                value: singleSpec ? (singleSpec.parameterName || singleSpec.testCode) : String(specs.length)
              },
              ...(singleParam?.wavelengthNm ? [{ label: t("signature.wavelength"), value: `${singleParam.wavelengthNm} nm` }] : []),
              ...(isLimitMode && singleParam?.referenceAbsorbance.trim()
                ? [{ label: t("signature.referenceAbsorbance"), value: singleParam.referenceAbsorbance.trim() }]
                : []),
              ...(specs.length > 1 && specs.length <= 4
                ? specs.map((s, idx) => {
                    const p = paramStates[s.id!];
                    const parts = [
                      p?.wavelengthNm ? `${p.wavelengthNm} nm` : null,
                      isLimitMode && p?.referenceAbsorbance.trim() ? `Ref ${p.referenceAbsorbance.trim()}` : null
                    ].filter(Boolean);
                    return parts.length > 0
                      ? { label: s.parameterName || t("signature.parameterNumber", { index: idx + 1 }), value: parts.join(" · ") }
                      : null;
                  }).filter((x): x is { label: string; value: string } => x !== null)
                : []),
              { label: t("signature.replicates"), value: String(replicateCount) },
              ...(singleParam && singleParam.replicates.length <= 4
                ? [{
                    label: t("signature.readings"),
                    value: singleParam.replicates
                      .map((r) => isLimitMode ? (r.absorbance || "—") : `${r.weightG || "—"} g / ${r.absorbance || "—"}`)
                      .join(", ")
                  }]
                : []),
              ...(isStandardMode && selectedLot
                ? [{ label: t("signature.standardLot"), value: `${selectedLot.materialName} (${selectedLot.lotLabel ?? selectedLot.batchNumber})` }]
                : []),
              ...(isStandardMode && standardWeightG.trim()
                ? [{ label: t("signature.standardWeight"), value: `${standardWeightG.trim()} g` }]
                : []),
              ...(isStandardMode && standardAbsorbance.trim()
                ? [{ label: t("signature.standardAbsorbance"), value: standardAbsorbance.trim() }]
                : []),
              ...(selectedEq ? [{ label: t("signature.equipment"), value: `${selectedEq.code}: ${selectedEq.name}` }] : []),
              ...(parsedTime && !isNaN(parsedTime.getTime())
                ? [{ label: t("signature.analysisTime"), value: formatDateTimeWithTimeZone(parsedTime) }]
                : []),
              ...(comment.trim() ? [{ label: t("signature.comment"), value: comment.trim() }] : [])
            ];
          })()
        }}
        meaningStatement={meaning.text ?? ""}
        onCancel={() => setSigning(false)}
        onConfirm={submit}
      />
    </Box>
  );
}
