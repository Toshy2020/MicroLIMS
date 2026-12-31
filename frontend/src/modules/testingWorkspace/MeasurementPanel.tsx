import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography
} from "@mui/material";
import { DateTimeField24, getLocalIsoString } from "../../components/DateTimeField24";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import { Ltr } from "../../components/Ltr";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { useTranslation } from "../../i18n";
import { hasServerErrorCodePrefix } from "../../i18n/serverMessages";
import { CriteriaCard, ResultSection, VerdictBanner, verdictFromServerStatus } from "../../components/lab";
import type { CriteriaRow } from "../../components/lab";
import { UnitEntryGrid, UnitEntryGridColumn } from "../../components/UnitEntryGrid";
import { TestWorkflowService } from "./services/TestWorkflowService";
import { SpecificationService, SpecificationDto } from "../laboratoryConfiguration/specifications/services/SpecificationService";
import { ItemService } from "../laboratoryConfiguration/items/services/ItemService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { TestDefinitionOption } from "../../hooks/useTestDefinitions";
import type { FirstResultSettings } from "./types/testWorkflowTypes";
import { EquipmentConfigurationService, ConfiguredEquipmentSummary } from "../laboratoryConfiguration/masterDataSimple/services/EquipmentConfigurationService";
import { getSections, LaboratorySection } from "../../services/laboratorySectionService";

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
    firstResultSettings?: FirstResultSettings | null;
  };
  onRecorded: () => Promise<void> | void;
  onClose?: () => void;
}

// Criterion text straight from the loaded specification; no evaluation here.
const specCriterion = (s: SpecificationDto): string | null =>
  s.specLimit ||
  s.expectedResultText ||
  (s.lowerLimit != null || s.upperLimit != null ? `${s.lowerLimit ?? ""} – ${s.upperLimit ?? ""}` : null);

export function MeasurementPanel({
  testOrderId,
  displayName,
  sampleReferenceNumber,
  testCode,
  itemId,
  current,
  onRecorded
}: Props) {
  const { t } = useTranslation("testingWorkspace");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isCompetencyRefusal, setIsCompetencyRefusal] = useState(false);

  const [testDef, setTestDef] = useState<TestDefinitionOption | null>(null);
  const [specs, setSpecs] = useState<SpecificationDto[]>([]);
  const [fpEquipment, setFpEquipment] = useState<ConfiguredEquipmentSummary[]>([]);
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<number | "">("");

  const [analysedAt, setAnalysedAt] = useState(() => getLocalIsoString());
  const [values, setValues] = useState<Record<string, string>[]>([]);
  const [comment, setComment] = useState("");
  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(signing ? "ResultRecorded" : null);

  // Outcome / completion view
  const [outcome, setOutcome] = useState<{ outcomeSummary?: string; status?: string } | null>(null);

  const effectiveTestCode = current.testName || testCode || "";

  useEffect(() => {
    let active = true;

    const loadData = async () => {
      setLoading(true);
      setError(null);

      try {
        // 1. Fetch test definitions to get replicateCount & evaluationBasis
        const defs: TestDefinitionOption[] = await masterDataOptions.getTestDefinitions();
        // A retest shows the evaluation basis kept with the first result, which the server judges with.
        const configured = defs.find((d) => d.code === effectiveTestCode) ?? null;
        const matchedDef = configured && { ...configured, ...current.firstResultSettings };

        // 2. Resolve itemId if not provided
        let resolvedItemId = itemId;
        if (resolvedItemId == null) {
          try {
            const allItems = await ItemService.getAll();
            const matched = allItems.find(
              (i) =>
                i.name === current.sampleContext?.sampleName ||
                i.assignedTests?.some((t) => t.testCode === effectiveTestCode)
            );
            resolvedItemId = matched?.id ?? null;
          } catch {
            // fallback
          }
        }

        // 3. Fetch specifications for this item and test
        let loadedSpecs: SpecificationDto[] = [];
        if (resolvedItemId != null) {
          const itemSpecs = await SpecificationService.getForTestOrder(testOrderId);
          loadedSpecs = itemSpecs
            .filter((s) => s.testCode === effectiveTestCode)
            .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
        }

        if (loadedSpecs.length === 0) {
          if (active) {
            setError(t("measurement.noSpecsConfigured", { testCode: effectiveTestCode }));
            setLoading(false);
          }
          return;
        }

        // 4. Load FP section equipment
        let fpInstruments: ConfiguredEquipmentSummary[] = [];
        try {
          const [sections, allEquip] = await Promise.all([
            getSections(),
            EquipmentConfigurationService.getConfiguredSummary()
          ]);
          const fpSec = (sections ?? []).find((s: LaboratorySection) => s.sectionCode === "FP");
          fpInstruments = (allEquip ?? []).filter(
            (e) => (fpSec && e.sectionId === fpSec.sectionId) || e.section?.code === "FP" || e.section?.sectionCode === "FP"
          );
        } catch {
          // equipment is optional on backend
        }

        const repCount = matchedDef?.replicateCount && matchedDef.replicateCount >= 1 && matchedDef.replicateCount <= 30
          ? matchedDef.replicateCount
          : 1;

        if (active) {
          setTestDef(matchedDef);
          setSpecs(loadedSpecs);
          setFpEquipment(fpInstruments);
          setValues(Array.from({ length: repCount }, () => ({})));
        }
      } catch (err: unknown) {
        const msg =
          (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
          t("measurement.loadConfigFailed");
        if (active) setError(msg);
      } finally {
        if (active) setLoading(false);
      }
    };

    loadData();

    return () => {
      active = false;
    };
  }, [effectiveTestCode, itemId, current.sampleContext?.sampleName, current.firstResultSettings]);

  const replicateCount = useMemo(() => {
    return testDef?.replicateCount && testDef.replicateCount >= 1 && testDef.replicateCount <= 30
      ? testDef.replicateCount
      : 1;
  }, [testDef?.replicateCount]);

  const columns: UnitEntryGridColumn[] = useMemo(() => {
    return specs.map((s) => ({
      key: String(s.id),
      label: s.parameterName || s.testCode || t("measurement.parameterFallback"),
      unit: s.unit || undefined
    }));
  }, [specs, t]);

  const isFormValid = useMemo(() => {
    if (specs.length === 0 || values.length !== replicateCount) return false;
    if (!analysedAt.trim()) return false;

    // Check analysis time is not more than 5 minutes in the future
    const parsedDate = new Date(analysedAt);
    if (isNaN(parsedDate.getTime()) || parsedDate.getTime() > Date.now() + 5 * 60 * 1000) {
      return false;
    }

    // Every spec must have a valid number in every row
    for (const s of specs) {
      const key = String(s.id);
      for (let r = 0; r < replicateCount; r++) {
        const raw = values[r]?.[key];
        if (raw == null || raw.trim() === "" || isNaN(Number(raw))) {
          return false;
        }
      }
    }

    return true;
  }, [specs, values, replicateCount, analysedAt]);

  const submit = async (password: string) => {
    setError(null);
    setIsCompetencyRefusal(false);
    try {
      const payload = {
        analysedAt: new Date(analysedAt).toISOString(),
        equipmentId: selectedEquipmentId !== "" ? Number(selectedEquipmentId) : null,
        parameters: specs.map((s) => ({
          specificationId: s.id!,
          readings: values.map((row) => Number(row[String(s.id)]))
        })),
        password,
        comment: comment.trim() || null
      };

      const res = await TestWorkflowService.recordMeasurementResult(testOrderId, payload);
      setSigning(false);
      setOutcome({
        outcomeSummary: res?.outcomeSummary ?? res?.finalResult,
        status: res?.status
      });

      await onRecorded();
    } catch (err: unknown) {
      setSigning(false);
      const resp = (err as { response?: { status?: number; data?: { message?: string } } })?.response;
      const msg = resp?.data?.message ?? t("measurement.recordFailed");
      setIsCompetencyRefusal(hasServerErrorCodePrefix(err, "Competency."));
      setError(msg);
    }
  };

  const criteriaRows: CriteriaRow[] = specs.map((s) => ({
    parameter: s.parameterName || s.testCode,
    criterion: specCriterion(s) ?? "—",
    unit: s.unit || undefined,
    source: t("measurement.sourceSpecification")
  }));

  // Completion view
  if (current.allStepsComplete || outcome) {
    // The banner shows only the server's overall status; a reopened test has
    // none, so it falls back to the recorded result text rather than "Pending".
    const finalStatus = outcome?.status;
    const detail = `${displayName}: ${outcome?.outcomeSummary ?? current.finalResult ?? t("measurement.resultsRecordedFallback")}${finalStatus ? ` (${finalStatus})` : ""}`;

    return (
      <Stack spacing={2}>
        {finalStatus ? <VerdictBanner verdict={verdictFromServerStatus(finalStatus)} detail={detail} /> : <Alert severity="info">{detail}</Alert>}

        {testDef && (
          <ResultSection title={t("measurement.summaryTitle")}>
            <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap" }}>
              <Box>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("measurement.evaluationBasis")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{testDef.evaluationBasis ?? t("measurement.meanFallback")}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("measurement.replicatesRecorded")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}><Ltr>{replicateCount}</Ltr></Typography>
              </Box>
            </Stack>
          </ResultSection>
        )}

        {criteriaRows.length > 0 && <CriteriaCard rows={criteriaRows} />}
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
            ? t("measurement.returnedWithReason", { reason: current.returnInfo.reason })
            : t("measurement.returnedDefault")}
        </Alert>
      )}

      <Stack spacing={2.5}>
        {/* Section 1: Run metadata */}
        <ResultSection
          step={1}
          title={t("measurement.analysisConfiguration")}
          actions={
            <Stack direction="row" spacing={1}>
              <Chip size="small" variant="outlined" label={t("measurement.basisChip", { basis: testDef?.evaluationBasis ?? t("measurement.meanFallback") })} />
              <Chip size="small" variant="outlined" label={t("measurement.replicatesChip", { count: replicateCount })} />
            </Stack>
          }
        >
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
            <DateTimeField24
              label={t("measurement.analysisTime")}
              value={analysedAt}
              onChange={setAnalysedAt}
              required
            />

            <FormControl size="small" fullWidth>
              <InputLabel id="equipment-select-label">{t("measurement.equipmentLabel")}</InputLabel>
              <Select
                labelId="equipment-select-label"
                label={t("measurement.equipmentLabel")}
                value={selectedEquipmentId}
                onChange={(e) => setSelectedEquipmentId(String(e.target.value) === "" ? "" : Number(e.target.value))}
              >
                <MenuItem value="">
                  <em>{t("measurement.noInstrument")}</em>
                </MenuItem>
                {fpEquipment.map((eq) => (
                  <MenuItem key={eq.id} value={eq.id}>
                    {eq.name} (<Ltr>{eq.code}</Ltr>)
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Box>
        </ResultSection>

        {/* Acceptance criteria above the entry grid */}
        {criteriaRows.length > 0 && <CriteriaCard rows={criteriaRows} />}

        {/* Section 2: Replicate readings grid */}
        <ResultSection step={2} title={t("measurement.replicatesTitle", { count: replicateCount })}>
          <UnitEntryGrid
            rowCount={replicateCount}
            rowLabel={(i) => t("measurement.repLabel", { index: i + 1 })}
            columns={columns}
            values={values}
            onChange={setValues}
          />
        </ResultSection>

        {/* Comment */}
        <TextField
          size="small"
          label={t("measurement.commentOptional")}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          multiline
          rows={2}
          fullWidth
        />

        {/* Action button */}
        <Box sx={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
          {error && (
            <Stack spacing={0.25} sx={{ alignItems: "flex-end" }}>
              <Typography role="alert" variant="caption" color="error">
                {error}
              </Typography>
              {isCompetencyRefusal && (
                <Typography variant="caption" color="text.secondary">
                  {t("measurement.competencyOverrideHint")}
                </Typography>
              )}
            </Stack>
          )}
          <Button
            variant="contained"
            disabled={!isFormValid}
            onClick={() => setSigning(true)}
            sx={{ minWidth: 140, fontWeight: 700, textTransform: "none" }}
          >
            {t("measurement.signAndRecord")}
          </Button>
        </Box>
      </Stack>

      <SignatureDialog
        open={signing}
        stepName={t("signature.measurementStep")}
        confirmLabel={t("signature.signAndRecord")}
        details={{
          facts: (() => {
            const sampleRef = sampleReferenceNumber || current.sampleContext?.systemReferenceNumber || undefined;
            const testLabel = testDef?.displayName || effectiveTestCode;
            const selectedEq = fpEquipment.find((eq) => eq.id === selectedEquipmentId);
            const parsedTime = analysedAt ? new Date(analysedAt) : null;
            const singleSpec = specs.length === 1 ? specs[0] : null;
            return [
              ...(sampleRef ? [{ label: t("signature.sample"), value: sampleRef }] : []),
              ...(displayName ? [{ label: t("signature.item"), value: displayName }] : []),
              ...(testLabel ? [{ label: t("signature.test"), value: testLabel }] : []),
              {
                label: t("signature.parameters"),
                value: singleSpec ? (singleSpec.parameterName || singleSpec.testCode) : String(specs.length)
              },
              ...(singleSpec && replicateCount <= 6
                ? [{
                    label: t("signature.readings"),
                    value: values
                      .map((row) => row[String(singleSpec.id)] ?? "—")
                      .join(", ") + (singleSpec.unit ? ` ${singleSpec.unit}` : "")
                  }]
                : [{ label: t("signature.replicates"), value: String(replicateCount) }]),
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
