import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
  TableContainer
} from "@mui/material";
import { Trans } from "react-i18next";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import { StatusBadge } from "../../components/StatusBadge";
import { CriteriaCard, NumericCell, ResultSection, VerdictBanner } from "../../components/lab";
import type { CriteriaRow, Verdict } from "../../components/lab";
import { UnitEntryGrid, UnitEntryGridColumn } from "../../components/UnitEntryGrid";
import { Ltr } from "../../components/Ltr";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { useTranslation } from "../../i18n";
import { TestWorkflowService } from "./services/TestWorkflowService";
import { SampleSummaryService } from "./services/SampleSummaryService";
import {
  SpecificationService,
  SpecificationDto,
  DosageForm
} from "../laboratoryConfiguration/specifications/services/SpecificationService";
import { ItemService } from "../laboratoryConfiguration/items/services/ItemService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { TestDefinitionOption } from "../../hooks/useTestDefinitions";
import type { FirstResultSettings } from "./types/testWorkflowTypes";
import {
  EquipmentConfigurationService,
  ConfiguredEquipmentSummary
} from "../laboratoryConfiguration/masterDataSimple/services/EquipmentConfigurationService";
import { getSections, LaboratorySection } from "../../services/laboratorySectionService";
import { CapturedValueField, filterConnectedEquipment } from "../../components/instruments";
import type { CapturedValueInput, InstrumentEquipmentOption } from "../../services/instrumentService";
import {
  AnalysisDetail,
  ParameterResultDetail,
  ResultReadingDetail,
  TestOrderSummaryDetail
} from "./types/sampleSummaryTypes";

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

const getLocalIsoString = (date: Date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const errorMessage = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;

export function WeightVariationPanel({
  testOrderId,
  displayName,
  sampleReferenceNumber,
  testCode,
  itemId,
  sampleId,
  current,
  onRecorded,
  onClose
}: Props) {
  const { t } = useTranslation("testingWorkspace");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Configuration
  const [testDef, setTestDef] = useState<TestDefinitionOption | null>(null);
  const [spec, setSpec] = useState<SpecificationDto | null>(null);
  const [fpEquipment, setFpEquipment] = useState<ConfiguredEquipmentSummary[]>([]);
  const [balanceOptions, setBalanceOptions] = useState<InstrumentEquipmentOption[]>([]);
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<number | "">("");

  // Stage 1 form
  const [analysedAt, setAnalysedAt] = useState(() => getLocalIsoString());
  const [conditions, setConditions] = useState<Record<string, string>>({});
  const [stage1Units, setStage1Units] = useState<Record<string, string>[]>(() =>
    Array.from({ length: 20 }, () => ({ weightMg: "" }))
  );
  const [stage1Captures, setStage1Captures] = useState<
    { weightCapture?: CapturedValueInput | null; grossCapture?: CapturedValueInput | null; shellCapture?: CapturedValueInput | null }[]
  >(() => Array.from({ length: 20 }, () => ({})));

  // Active analysis / pending stage
  const [activeAnalysis, setActiveAnalysis] = useState<AnalysisDetail | null>(null);
  const [activeOrder, setActiveOrder] = useState<TestOrderSummaryDetail | null>(null);
  const [stage2Units, setStage2Units] = useState<Record<string, string>[]>(() =>
    Array.from({ length: 40 }, () => ({ grossMg: "", shellMg: "", netMg: "" }))
  );
  const [stage2Captures, setStage2Captures] = useState<
    { grossCapture?: CapturedValueInput | null; shellCapture?: CapturedValueInput | null }[]
  >(() => Array.from({ length: 40 }, () => ({})));

  // Signature & submission
  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(signing ? "ResultRecorded" : null);
  const [signingStage, setSigningStage] = useState<1 | 2>(1);
  const [comment, setComment] = useState("");

  // Outcomes & banners
  const [outcome, setOutcome] = useState<{ text: string; status?: string } | null>(null);
  const [outcomeBanner, setOutcomeBanner] = useState<{
    message: string;
    severity: "success" | "info" | "error" | "warning";
  } | null>(null);

  const effectiveTestCode = current.testName || testCode || "";

  const loadData = async () => {
    setLoading(true);
    setError(null);

    try {
      // 1. Fetch test definitions
      const defs: TestDefinitionOption[] = await masterDataOptions.getTestDefinitions();
      // A retest shows the stage rules and counts kept with the first result, not today's.
      const configured = defs.find((d) => d.code === effectiveTestCode) ?? null;
      const matchedDef = configured && { ...configured, ...current.firstResultSettings };

      const s1UnitsCount = matchedDef?.wvUnitCount ?? 20;
      const s2UnitsCount = matchedDef?.wvCapsuleS2ExtraUnits ?? 40;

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

      // 3. Fetch specifications for this item and test (WeightVariation limitType)
      let matchedSpec: SpecificationDto | null = null;
      if (resolvedItemId != null) {
        const itemSpecs = await SpecificationService.getForTestOrder(testOrderId);
        const wvSpecs = itemSpecs.filter(
          (s) => s.testCode === effectiveTestCode && s.limitType === "WeightVariation"
        );
        matchedSpec = wvSpecs[0] ?? null;
      }

      const df: DosageForm = (matchedSpec?.dosageForm as DosageForm) || "Tablet";
      const isCapsuleForm = df === "HardCapsule" || df === "SoftCapsule";

      // 4. Load FP section equipment (sort with Balance first)
      let fpInstruments: ConfiguredEquipmentSummary[] = [];
      let fpBalances: InstrumentEquipmentOption[] = [];
      try {
        const [sections, allEquip, fetchedBalances] = await Promise.all([
          getSections(),
          EquipmentConfigurationService.getConfiguredSummary(),
          (masterDataOptions.getEquipment?.("Balance") ?? Promise.resolve([])).catch(() => [])
        ]);
        const fpSec = (sections ?? []).find((s: LaboratorySection) => s.sectionCode === "FP");
        fpInstruments = (allEquip ?? []).filter(
          (e) =>
            (fpSec && e.sectionId === fpSec.sectionId) ||
            e.section?.code === "FP" ||
            e.section?.sectionCode === "FP"
        );
        // Sort with Balance first
        fpInstruments.sort((a, b) => {
          const aBal = a.type === "Balance" ? 0 : 1;
          const bBal = b.type === "Balance" ? 0 : 1;
          return aBal - bBal;
        });
        const rawBalances = Array.isArray(fetchedBalances) ? (fetchedBalances as InstrumentEquipmentOption[]) : [];
        fpBalances = rawBalances.filter(
          (e) => !fpSec || e.sectionId == null || e.sectionId === fpSec.sectionId
        );
      } catch {
        // fallback
      }

      // 5. Initialize condition fields
      const condLabels = matchedDef?.conditionFields
        ? matchedDef.conditionFields.split(",").map((s) => s.trim()).filter(Boolean)
        : [];
      setConditions((prev) => {
        const next: Record<string, string> = { ...prev };
        for (const l of condLabels) {
          if (next[l] === undefined) next[l] = "";
        }
        return next;
      });

      // 6. Check sample summary for existing testOrder analysis & pending stage
      if (sampleId != null) {
        try {
          const summary = await SampleSummaryService.getSummary(sampleId);
          const ord = summary.testOrders?.find((t) => t.testOrderId === testOrderId) ?? null;
          setActiveOrder(ord);

          if (ord?.analysis) {
            setActiveAnalysis(ord.analysis);
            const param = ord.analysis.parameterResults?.[0];
            if (param?.comparisonStatus === "NextStageRequired") {
              setStage2Units(
                Array.from({ length: s2UnitsCount }, () => ({
                  grossMg: "",
                  shellMg: "",
                  netMg: ""
                }))
              );
              setStage2Captures(Array.from({ length: s2UnitsCount }, () => ({})));
            }
          }
        } catch {
          // non-blocking
        }
      }

      setTestDef(matchedDef);
      setSpec(matchedSpec);
      setFpEquipment(fpInstruments);
      setBalanceOptions(
        fpBalances.length > 0
          ? fpBalances
          : fpInstruments.map((e) => ({
              id: e.id,
              code: e.code,
              name: e.name,
              type: e.type,
              sectionId: e.sectionId ?? null
            }))
      );

      setStage1Units((prev) => {
        if (prev.length === s1UnitsCount) return prev;
        return isCapsuleForm
          ? Array.from({ length: s1UnitsCount }, () => ({
              grossMg: "",
              shellMg: "",
              netMg: ""
            }))
          : Array.from({ length: s1UnitsCount }, () => ({ weightMg: "" }));
      });
      setStage1Captures((prev) =>
        prev.length === s1UnitsCount ? prev : Array.from({ length: s1UnitsCount }, () => ({}))
      );
    } catch (err: unknown) {
      setError(
        errorMessage(
          err,
          t("weightVariation.loadConfigFailed")
        )
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testOrderId, effectiveTestCode, itemId, sampleId]);

  const dosageForm: DosageForm = (spec?.dosageForm as DosageForm) || "Tablet";
  const isCapsule = dosageForm === "HardCapsule" || dosageForm === "SoftCapsule";

  const conditionLabels = useMemo(() => {
    if (!testDef?.conditionFields) return [];
    return testDef.conditionFields
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }, [testDef?.conditionFields]);

  const activeParam: ParameterResultDetail | null = useMemo(() => {
    return activeAnalysis?.parameterResults?.[0] ?? null;
  }, [activeAnalysis]);

  const isNextStageRequired = activeParam?.comparisonStatus === "NextStageRequired";
  const existingReadings = activeParam?.readings ?? [];

  // Group existing readings by stage for read-only presentation
  const readingsByStage = useMemo(() => {
    const map = new Map<number, ResultReadingDetail[]>();
    for (const r of existingReadings) {
      const stageNum = r.stage ?? 1;
      if (!map.has(stageNum)) map.set(stageNum, []);
      map.get(stageNum)!.push(r);
    }
    return map;
  }, [existingReadings]);

  const s1UnitsCount = testDef?.wvUnitCount ?? 20;
  const s2UnitsCount = testDef?.wvCapsuleS2ExtraUnits ?? 40;

  const specLimitText =
    spec?.specLimit ||
    (dosageForm === "Tablet"
      ? t("weightVariation.uspTabletLimit")
      : t("weightVariation.uspCapsuleLimit"));

  // Columns for UnitEntryGrid
  const tabletColumns: UnitEntryGridColumn[] = useMemo(
    () => [{ key: "weightMg", label: t("weightVariation.weightCol"), unit: "mg" }],
    [t]
  );

  const capsuleColumns: UnitEntryGridColumn[] = useMemo(
    () => [
      { key: "grossMg", label: t("weightVariation.grossCol"), unit: "mg", width: 140 },
      { key: "shellMg", label: t("weightVariation.shellCol"), unit: "mg", width: 140 },
      { key: "netMg", label: t("weightVariation.netCol"), unit: "mg", readOnly: true, width: 140 }
    ],
    [t]
  );

  const gridColumns = isCapsule ? capsuleColumns : tabletColumns;

  // Grid change handlers with Net calculation for capsules
  const handleStage1Change = (newValues: Record<string, string>[]) => {
    if (!isCapsule) {
      setStage1Units(newValues);
    } else {
      const updated = newValues.map((row) => {
        const g = parseFloat(row.grossMg);
        const s = parseFloat(row.shellMg);
        let net = "";
        if (row.grossMg?.trim() && row.shellMg?.trim() && !isNaN(g) && !isNaN(s)) {
          net = Number((g - s).toFixed(4)).toString();
        }
        return { ...row, netMg: net };
      });
      setStage1Units(updated);
    }
  };

  const handleStage2Change = (newValues: Record<string, string>[]) => {
    const updated = newValues.map((row) => {
      const g = parseFloat(row.grossMg);
      const s = parseFloat(row.shellMg);
      let net = "";
      if (row.grossMg?.trim() && row.shellMg?.trim() && !isNaN(g) && !isNaN(s)) {
        net = Number((g - s).toFixed(4)).toString();
      }
      return { ...row, netMg: net };
    });
    setStage2Units(updated);
  };

  // Validation: Stage 1
  const isStage1Valid = useMemo(() => {
    if (!spec) return false;
    if (!analysedAt.trim()) return false;
    const parsedDate = new Date(analysedAt);
    if (isNaN(parsedDate.getTime()) || parsedDate.getTime() > Date.now() + 5 * 60 * 1000) {
      return false;
    }
    for (const label of conditionLabels) {
      if (!conditions[label] || conditions[label].trim() === "") {
        return false;
      }
    }
    if (stage1Units.length !== s1UnitsCount) return false;

    if (!isCapsule) {
      for (const u of stage1Units) {
        const w = Number(u.weightMg);
        if (!u.weightMg || u.weightMg.trim() === "" || isNaN(w) || w <= 0) {
          return false;
        }
      }
    } else {
      for (const u of stage1Units) {
        const g = Number(u.grossMg);
        const s = Number(u.shellMg);
        if (!u.grossMg || u.grossMg.trim() === "" || isNaN(g) || g <= 0) {
          return false;
        }
        if (!u.shellMg || u.shellMg.trim() === "" || isNaN(s) || s <= 0) {
          return false;
        }
        if (s >= g) {
          return false;
        }
      }
    }
    return true;
  }, [spec, analysedAt, conditionLabels, conditions, stage1Units, s1UnitsCount, isCapsule]);

  // Validation: Stage 2
  const isStage2Valid = useMemo(() => {
    if (stage2Units.length !== s2UnitsCount) return false;
    for (const u of stage2Units) {
      const g = Number(u.grossMg);
      const s = Number(u.shellMg);
      if (!u.grossMg || u.grossMg.trim() === "" || isNaN(g) || g <= 0) {
        return false;
      }
      if (!u.shellMg || u.shellMg.trim() === "" || isNaN(s) || s <= 0) {
        return false;
      }
      if (s >= g) {
        return false;
      }
    }
    return true;
  }, [s2UnitsCount, stage2Units]);

  // Submission: Stage 1
  const submitStage1 = async (password: string) => {
    setError(null);
    try {
      const unitsPayload = !isCapsule
        ? stage1Units.map((u, idx) => ({
            weightMg: Number(u.weightMg),
            weightCapture: stage1Captures[idx]?.weightCapture ?? null
          }))
        : stage1Units.map((u, idx) => ({
            grossMg: Number(u.grossMg),
            shellMg: Number(u.shellMg),
            grossCapture: stage1Captures[idx]?.grossCapture ?? null,
            shellCapture: stage1Captures[idx]?.shellCapture ?? null
          }));

      const payload = {
        analysedAt: new Date(analysedAt).toISOString(),
        equipmentId: selectedEquipmentId !== "" ? Number(selectedEquipmentId) : null,
        conditions,
        units: unitsPayload,
        password,
        comment: comment.trim() || null
      };

      const res = await TestWorkflowService.recordWeightVariationResult(testOrderId, payload);
      setSigning(false);

      let outcomeText = "";
      let severity: "success" | "info" | "error" = "success";
      if (res?.status === "NextStageRequired") {
        outcomeText = t("weightVariation.stage2Required");
        severity = "info";
      } else if (res?.status === "WithinLimits") {
        outcomeText = t("weightVariation.complies");
        severity = "success";
      } else if (res?.status === "OutOfSpecification") {
        outcomeText = t("weightVariation.doesNotComply");
        severity = "error";
      } else {
        outcomeText = res?.outcomeSummary ?? res?.status ?? t("weightVariation.recordedFallback");
      }

      setOutcome({ text: outcomeText, status: res?.status ?? undefined });
      setOutcomeBanner({ message: outcomeText, severity });

      await onRecorded();
      await loadData();
    } catch (err: unknown) {
      setSigning(false);
      setError(errorMessage(err, t("weightVariation.recordFailed")));
    }
  };

  // Submission: Stage 2
  const submitStage2 = async (password: string) => {
    setError(null);
    try {
      const unitsPayload = stage2Units.map((u, idx) => ({
        grossMg: Number(u.grossMg),
        shellMg: Number(u.shellMg),
        grossCapture: stage2Captures[idx]?.grossCapture ?? null,
        shellCapture: stage2Captures[idx]?.shellCapture ?? null
      }));

      const payload = {
        units: unitsPayload,
        password,
        comment: comment.trim() || null
      };

      const res = await TestWorkflowService.recordWeightVariationStage(testOrderId, payload);
      setSigning(false);

      let outcomeText = "";
      let severity: "success" | "info" | "error" = "success";
      if (res?.status === "NextStageRequired") {
        outcomeText = t("weightVariation.stage2Required");
        severity = "info";
      } else if (res?.status === "WithinLimits") {
        outcomeText = t("weightVariation.complies");
        severity = "success";
      } else if (res?.status === "OutOfSpecification") {
        outcomeText = t("weightVariation.doesNotComply");
        severity = "error";
      } else {
        outcomeText = res?.outcomeSummary ?? res?.status ?? t("weightVariation.recordedFallback");
      }

      setOutcome({ text: outcomeText, status: res?.status ?? undefined });
      setOutcomeBanner({ message: outcomeText, severity });

      await onRecorded();
      await loadData();
    } catch (err: unknown) {
      setSigning(false);
      setError(errorMessage(err, t("weightVariation.recordStageFailed")));
    }
  };

  // Acceptance criteria text the panel already showed as prose, now in the criteria card.
  const criteriaRows: CriteriaRow[] = spec
    ? [
        { parameter: t("weightVariation.specificationParam"), criterion: specLimitText, source: t("weightVariation.sourceSpecification") },
        {
          parameter: t("weightVariation.stage1Param", { count: s1UnitsCount }),
          criterion: !isCapsule
            ? t("weightVariation.stage1TabletCriterion")
            : t("weightVariation.stage1CapsuleCriterion"),
          source: "USP <2091>"
        },
        ...(isCapsule
          ? [
              {
                parameter: t("weightVariation.stage2Param", { total: s1UnitsCount + s2UnitsCount }),
                criterion: t("weightVariation.stage2CapsuleCriterion", { total: s1UnitsCount + s2UnitsCount }),
                source: "USP <2091>"
              }
            ]
          : [])
      ]
    : [];

  const renderReadingsTable = (rList: ResultReadingDetail[], capsule: boolean, lastHeader: string) => (
    <TableContainer>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={{ fontWeight: 700, fontSize: 12 }}>{t("weightVariation.unitCol")}</TableCell>
            {capsule ? (
              <>
                <TableCell align="right" sx={{ fontWeight: 700, fontSize: 12 }}>{t("weightVariation.grossMgCol")}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, fontSize: 12 }}>{t("weightVariation.shellMgCol")}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, fontSize: 12 }}>{t("weightVariation.netMgCol")}</TableCell>
              </>
            ) : (
              <TableCell align="right" sx={{ fontWeight: 700, fontSize: 12 }}>{t("weightVariation.weightMgCol")}</TableCell>
            )}
            <TableCell align="right" sx={{ fontWeight: 700, fontSize: 12 }}>{t("weightVariation.deviationPctCol")}</TableCell>
            <TableCell sx={{ fontWeight: 700, fontSize: 12 }}>{lastHeader}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rList.map((r) => (
            <TableRow key={r.id}>
              <TableCell sx={{ fontSize: 12 }}>{t("weightVariation.unitLabel", { index: r.index })}</TableCell>
              {capsule ? (
                <>
                  <TableCell align="right" sx={{ fontSize: 12, fontWeight: 600 }}>
                    <NumericCell value={r.value1 != null ? Number(r.value1) : null} unit="mg" />
                  </TableCell>
                  <TableCell align="right" sx={{ fontSize: 12, fontWeight: 600 }}>
                    <NumericCell value={r.value2 != null ? Number(r.value2) : null} unit="mg" />
                  </TableCell>
                  <TableCell align="right" sx={{ fontSize: 12, fontWeight: 600 }}>
                    <NumericCell
                      value={
                        r.computedValue != null
                          ? Number(r.computedValue)
                          : r.value1 != null && r.value2 != null
                          ? Number(r.value1) - Number(r.value2)
                          : null
                      }
                      unit="mg"
                    />
                  </TableCell>
                </>
              ) : (
                <TableCell align="right" sx={{ fontSize: 12, fontWeight: 600 }}>
                  <NumericCell
                    value={
                      r.value1 != null ? Number(r.value1) : r.computedValue != null ? Number(r.computedValue) : null
                    }
                    unit="mg"
                  />
                </TableCell>
              )}
              <TableCell align="right" sx={{ fontSize: 12 }}>
                <NumericCell value={r.value3 != null ? Number(r.value3) : null} decimals={2} unit="%" />
              </TableCell>
              <TableCell sx={{ fontSize: 12 }}>
                {r.passed === null || r.passed === undefined ? "\u2014" : <StatusBadge status={r.passed ? "Pass" : "Fail"} />}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );

  if (loading) {
    return (
      <Box sx={{ p: 4, textAlign: "center" }}>
        <CircularProgress size={32} />
        <Typography sx={{ mt: 1, fontSize: 13, color: "text.secondary" }}>
          {t("weightVariation.loading")}
        </Typography>
      </Box>
    );
  }

  // Finalized view
  const isFinalized =
    current.allStepsComplete ||
    (activeOrder?.analysis &&
      activeOrder.analysis.parameterResults?.[0]?.comparisonStatus !== "NextStageRequired" &&
      activeOrder.status === "Completed") ||
    (outcome && outcome.status !== "NextStageRequired");

  if (isFinalized && !isNextStageRequired) {
    const finalStatus = outcome?.status ?? activeParam?.comparisonStatus;
    const summaryText =
      outcome?.text ?? activeParam?.reportedDisplay ?? current.finalResult ?? t("weightVariation.analysisCompleteFallback");
    // Verdict comes only from the server's status field.
    const verdict: Verdict =
      finalStatus === "WithinLimits" ? "Pass" : finalStatus === "OutOfSpecification" ? "Fail" : "Pending";

    const hasCapsuleReadings = existingReadings.some((r) => r.value2 != null) || isCapsule;

    return (
      <Stack spacing={2}>
        <VerdictBanner verdict={verdict} detail={`${displayName}: ${summaryText}${finalStatus ? ` (${finalStatus})` : ""}`} />

        {activeAnalysis && (
          <ResultSection title={t("weightVariation.summaryTitle")}>
            <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap" }}>
              <Box>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                  {t("weightVariation.specificationLabel")}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {specLimitText}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                  {t("weightVariation.dosageFormLabel")}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {t(`weightVariation.dosageForm.${dosageForm}`, { defaultValue: dosageForm })}
                </Typography>
              </Box>
              {activeParam?.reportedDisplay && (
                <Box>
                  <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    {t("weightVariation.reportedResultLabel")}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    <Ltr>{activeParam.reportedDisplay}</Ltr>
                  </Typography>
                </Box>
              )}
              {activeParam?.reportedValue != null && (
                <Box>
                  <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    {hasCapsuleReadings ? t("weightVariation.meanNetContentLabel") : t("weightVariation.meanWeightLabel")}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    <NumericCell value={Number(activeParam.reportedValue)} unit="mg" />
                  </Typography>
                </Box>
              )}
              {activeAnalysis.equipmentCode && (
                <Box>
                  <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    {t("weightVariation.balanceLabel")}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    <Ltr>{activeAnalysis.equipmentCode}</Ltr>
                  </Typography>
                </Box>
              )}
            </Stack>
          </ResultSection>
        )}

        {criteriaRows.length > 0 && <CriteriaCard rows={criteriaRows} />}

        {activeAnalysis && readingsByStage.size > 0 && (
          <ResultSection title={t("weightVariation.rawReadingsTitle")}>
            <Stack spacing={2}>
              {Array.from(readingsByStage.entries()).map(([stg, rList]) => (
                <Box key={stg}>
                  <Typography sx={{ fontWeight: 700, fontSize: 13, mb: 1 }}>
                    {t("weightVariation.stageReadingsHeading", { stage: stg, count: rList.length })}
                  </Typography>
                  {renderReadingsTable(rList, hasCapsuleReadings, t("weightVariation.stageCriterionHeader"))}
                </Box>
              ))}
            </Stack>
          </ResultSection>
        )}

        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <StatusBadge status="ResultRecorded" label={t("weightVariation.resultRecordedPending")} />
          {onClose && (
            <Button variant="contained" onClick={onClose}>
              {t("weightVariation.doneClose")}
            </Button>
          )}
        </Box>
      </Stack>
    );
  }

  const dosageFormLabel = t(`weightVariation.dosageForm.${dosageForm}`, { defaultValue: dosageForm });

  return (
    <Box>
      {current.returnInfo && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {current.returnInfo.reason
            ? t("weightVariation.returnedWithReason", { reason: current.returnInfo.reason })
            : t("weightVariation.returnedDefault")}
        </Alert>
      )}

      {outcomeBanner && (
        <Alert
          severity={outcomeBanner.severity}
          sx={{ mb: 2 }}
          onClose={() => setOutcomeBanner(null)}
        >
          <Trans
            i18nKey="weightVariation.outcomeBanner"
            ns="testingWorkspace"
            values={{ message: outcomeBanner.message }}
            components={{ strong: <strong /> }}
          />
        </Alert>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {!spec && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t("weightVariation.noSpecWarning")}
        </Alert>
      )}

      {/* PENDING STAGE (Stage 2 - Capsules only) */}
      {isNextStageRequired && activeParam ? (
        <Stack spacing={2}>
          <Alert severity="warning">
            <Trans i18nKey="weightVariation.stage2RequiredBanner" ns="testingWorkspace" components={{ strong: <strong /> }} />
          </Alert>

          {criteriaRows.length > 0 && <CriteriaCard rows={criteriaRows} />}

          {/* Grouped read-only previous stage(s) */}
          <ResultSection step={1} title={t("weightVariation.prevStage1Title")}>
            <Stack spacing={2}>
              {Array.from(readingsByStage.entries()).map(([stg, rList]) => (
                <Box key={stg}>
                  <Typography sx={{ fontWeight: 700, fontSize: 13, mb: 1 }}>
                    {t("weightVariation.stageUnitsHeading", { stage: stg, count: rList.length })}
                  </Typography>
                  {renderReadingsTable(rList, true, t("weightVariation.stageCriterionHeader"))}
                </Box>
              ))}
            </Stack>
          </ResultSection>

          {/* Stage 2 Entry */}
          <ResultSection
            step={2}
            title={t("weightVariation.stage2EntryTitle", { count: s2UnitsCount, from: s1UnitsCount + 1, to: s1UnitsCount + s2UnitsCount })}
          >
            <Box sx={{ bgcolor: "background.paper", borderRadius: 1 }}>
              {filterConnectedEquipment(balanceOptions, "Weight").length > 0 ? (
                <Stack spacing={1.5}>
                  {stage2Units.map((row, idx) => (
                    <Stack
                      key={idx}
                      direction={{ xs: "column", md: "row" }}
                      spacing={1.5}
                      sx={{ p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 1, alignItems: { md: "flex-start" } }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 72, pt: 1 }}>
                        {t("weightVariation.unitLabel", { index: s1UnitsCount + idx + 1 })}
                      </Typography>
                      <Box sx={{ flex: 1 }}>
                        <CapturedValueField
                          kind="Weight"
                          targetUnit="mg"
                          equipmentOptions={balanceOptions}
                          defaultEquipmentId={selectedEquipmentId === "" ? null : Number(selectedEquipmentId)}
                          label={t("weightVariation.grossCol")}
                          value={row.grossMg ?? ""}
                          captureValue={stage2Captures[idx]?.grossCapture ?? null}
                          onChange={(val, grossCapture) => {
                            const next = stage2Units.map((u, j) => (j === idx ? { ...u, grossMg: val } : u));
                            handleStage2Change(next);
                            setStage2Captures((prev) => prev.map((c, j) => (j === idx ? { ...c, grossCapture } : c)));
                          }}
                          compact
                        />
                      </Box>
                      <Box sx={{ flex: 1 }}>
                        <CapturedValueField
                          kind="Weight"
                          targetUnit="mg"
                          equipmentOptions={balanceOptions}
                          defaultEquipmentId={selectedEquipmentId === "" ? null : Number(selectedEquipmentId)}
                          label={t("weightVariation.shellCol")}
                          value={row.shellMg ?? ""}
                          captureValue={stage2Captures[idx]?.shellCapture ?? null}
                          onChange={(val, shellCapture) => {
                            const next = stage2Units.map((u, j) => (j === idx ? { ...u, shellMg: val } : u));
                            handleStage2Change(next);
                            setStage2Captures((prev) => prev.map((c, j) => (j === idx ? { ...c, shellCapture } : c)));
                          }}
                          compact
                        />
                      </Box>
                      <Typography variant="body2" sx={{ minWidth: 90, pt: 1, fontVariantNumeric: "tabular-nums" }}>
                        {t("weightVariation.netCol")} <strong>{row.netMg || "—"}</strong>
                      </Typography>
                    </Stack>
                  ))}
                </Stack>
              ) : (
                <UnitEntryGrid
                  rowCount={s2UnitsCount}
                  rowLabel={(i) => t("weightVariation.unitLabel", { index: s1UnitsCount + i + 1 })}
                  columns={capsuleColumns}
                  values={stage2Units}
                  onChange={handleStage2Change}
                />
              )}
            </Box>

            <Box sx={{ mt: 3, display: "flex", justifyContent: "flex-end" }}>
              <Button
                variant="contained"
                disabled={!isStage2Valid}
                onClick={() => {
                  setSigningStage(2);
                  setSigning(true);
                }}
              >
                {t("weightVariation.signStage2Btn")}
              </Button>
            </Box>
          </ResultSection>
        </Stack>
      ) : (
        /* STAGE 1 INITIAL FORM */
        <Stack spacing={2}>
          {criteriaRows.length > 0 && <CriteriaCard rows={criteriaRows} />}

          <ResultSection step={1} title={t("weightVariation.paramsAndConditionsTitle")}>
          <Stack spacing={2}>
            {/* Equipment and DateTime */}
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <FormControl size="small" sx={{ flex: 1.5 }}>
                <InputLabel id="wv-equipment-label">{t("weightVariation.balanceSelectLabel")}</InputLabel>
                <Select
                  labelId="wv-equipment-label"
                  label={t("weightVariation.balanceSelectLabel")}
                  value={selectedEquipmentId}
                  onChange={(e) => setSelectedEquipmentId(e.target.value as number | "")}
                >
                  <MenuItem value="">
                    <em>{t("weightVariation.selectBalanceOptional")}</em>
                  </MenuItem>
                  {fpEquipment.map((eq) => (
                    <MenuItem key={eq.id} value={eq.id}>
                      <Ltr>{eq.code}</Ltr>: {eq.name} ({eq.type})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <TextField
                size="small"
                type="datetime-local"
                label={t("weightVariation.analysisTimeLocal")}
                value={analysedAt}
                onChange={(e) => setAnalysedAt(e.target.value)}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { dir: "ltr" } }}
                required
                sx={{ flex: 1 }}
              />
            </Stack>

            {/* Conditions Form */}
            {conditionLabels.length > 0 && (
              <Box
                sx={{
                  p: 2,
                  bgcolor: "action.hover",
                  borderRadius: 1.5,
                  border: "1px solid",
                  borderColor: "divider"
                }}
              >
                <Typography sx={{ fontWeight: 700, fontSize: 13, mb: 1.5 }}>
                  {t("weightVariation.testConditionsHeading")}
                </Typography>
                <Stack useFlexGap
                  direction={{ xs: "column", sm: "row" }}
                  spacing={2}
                  sx={{ flexWrap: "wrap" }}
                >
                  {conditionLabels.map((label) => (
                    <TextField
                      key={label}
                      size="small"
                      label={label}
                      placeholder={t("weightVariation.enterConditionPlaceholder", { label })}
                      value={conditions[label] || ""}
                      onChange={(e) =>
                        setConditions((prev) => ({ ...prev, [label]: e.target.value }))
                      }
                      required
                      sx={{ flex: "1 1 180px", minWidth: 140 }}
                    />
                  ))}
                </Stack>
              </Box>
            )}
          </Stack>
          </ResultSection>

          {/* Stage 1 Units */}
          <ResultSection
            step={2}
            title={
              isCapsule
                ? t("weightVariation.stage1GrossShellTitle", { count: s1UnitsCount, dosageForm: dosageFormLabel })
                : t("weightVariation.stage1WeightsTitle", { count: s1UnitsCount, dosageForm: dosageFormLabel })
            }
          >
          <Box sx={{ bgcolor: "background.paper", borderRadius: 1 }}>
            {filterConnectedEquipment(balanceOptions, "Weight").length > 0 ? (
              <Stack spacing={1.5}>
                {stage1Units.map((row, idx) => (
                  <Stack
                    key={idx}
                    direction={{ xs: "column", md: "row" }}
                    spacing={1.5}
                    sx={{ p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 1, alignItems: { md: "flex-start" } }}
                  >
                    <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 72, pt: 1 }}>
                      {t("weightVariation.unitLabel", { index: idx + 1 })}
                    </Typography>
                    {!isCapsule ? (
                      <Box sx={{ flex: 1 }}>
                        <CapturedValueField
                          kind="Weight"
                          targetUnit="mg"
                          equipmentOptions={balanceOptions}
                          defaultEquipmentId={selectedEquipmentId === "" ? null : Number(selectedEquipmentId)}
                          label={t("weightVariation.weightCol")}
                          value={row.weightMg ?? ""}
                          captureValue={stage1Captures[idx]?.weightCapture ?? null}
                          onChange={(val, weightCapture) => {
                            const next = stage1Units.map((u, j) => (j === idx ? { ...u, weightMg: val } : u));
                            handleStage1Change(next);
                            setStage1Captures((prev) => prev.map((c, j) => (j === idx ? { ...c, weightCapture } : c)));
                          }}
                          compact
                        />
                      </Box>
                    ) : (
                      <>
                        <Box sx={{ flex: 1 }}>
                          <CapturedValueField
                            kind="Weight"
                            targetUnit="mg"
                            equipmentOptions={balanceOptions}
                            defaultEquipmentId={selectedEquipmentId === "" ? null : Number(selectedEquipmentId)}
                            label={t("weightVariation.grossCol")}
                            value={row.grossMg ?? ""}
                            captureValue={stage1Captures[idx]?.grossCapture ?? null}
                            onChange={(val, grossCapture) => {
                              const next = stage1Units.map((u, j) => (j === idx ? { ...u, grossMg: val } : u));
                              handleStage1Change(next);
                              setStage1Captures((prev) => prev.map((c, j) => (j === idx ? { ...c, grossCapture } : c)));
                            }}
                            compact
                          />
                        </Box>
                        <Box sx={{ flex: 1 }}>
                          <CapturedValueField
                            kind="Weight"
                            targetUnit="mg"
                            equipmentOptions={balanceOptions}
                            defaultEquipmentId={selectedEquipmentId === "" ? null : Number(selectedEquipmentId)}
                            label={t("weightVariation.shellCol")}
                            value={row.shellMg ?? ""}
                            captureValue={stage1Captures[idx]?.shellCapture ?? null}
                            onChange={(val, shellCapture) => {
                              const next = stage1Units.map((u, j) => (j === idx ? { ...u, shellMg: val } : u));
                              handleStage1Change(next);
                              setStage1Captures((prev) => prev.map((c, j) => (j === idx ? { ...c, shellCapture } : c)));
                            }}
                            compact
                          />
                        </Box>
                        <Typography variant="body2" sx={{ minWidth: 90, pt: 1, fontVariantNumeric: "tabular-nums" }}>
                          {t("weightVariation.netCol")} <strong>{row.netMg || "—"}</strong>
                        </Typography>
                      </>
                    )}
                  </Stack>
                ))}
              </Stack>
            ) : (
              <UnitEntryGrid
                rowCount={s1UnitsCount}
                rowLabel={(i) => t("weightVariation.unitLabel", { index: i + 1 })}
                columns={gridColumns}
                values={stage1Units}
                onChange={handleStage1Change}
              />
            )}
          </Box>

          <Box sx={{ mt: 3, display: "flex", justifyContent: "flex-end" }}>
            <Button
              variant="contained"
              disabled={!isStage1Valid}
              onClick={() => {
                setSigningStage(1);
                setSigning(true);
              }}
            >
              {t("weightVariation.signStage1Btn")}
            </Button>
          </Box>
          </ResultSection>
        </Stack>
      )}

      {/* Signature Dialog */}
      <SignatureDialog
        open={signing}
        stepName={t("signature.weightVariationStep", { stage: signingStage })}
        confirmLabel={t("signature.signAndRecord")}
        details={{
          facts: (() => {
            const sampleRef = sampleReferenceNumber || current.sampleContext?.systemReferenceNumber || undefined;
            const testLabel = testDef?.displayName || effectiveTestCode;
            const activeUnits = signingStage === 1 ? stage1Units : stage2Units;
            const selectedEq = fpEquipment.find((eq) => eq.id === selectedEquipmentId);
            const parsedTime = analysedAt ? new Date(analysedAt) : null;
            return [
              ...(sampleRef ? [{ label: t("signature.sample"), value: sampleRef }] : []),
              ...(displayName ? [{ label: t("signature.item"), value: displayName }] : []),
              ...(testLabel ? [{ label: t("signature.test"), value: testLabel }] : []),
              { label: t("signature.stage"), value: t("signature.stageValue", { stage: signingStage }) },
              { label: t("signature.dosageForm"), value: dosageFormLabel },
              { label: t("signature.units"), value: String(activeUnits.length) },
              ...(() => {
                const pickRange = (vals: string[]) => {
                  const entered = vals
                    .map((raw) => ({ raw: raw.trim(), num: Number(raw) }))
                    .filter((x) => x.raw !== "" && Number.isFinite(x.num));
                  if (entered.length === 0) return null;
                  let min = entered[0];
                  let max = entered[0];
                  for (const x of entered) {
                    if (x.num < min.num) min = x;
                    if (x.num > max.num) max = x;
                  }
                  return `${min.raw}–${max.raw} mg`;
                };
                if (!isCapsule) {
                  if (activeUnits.length <= 6) {
                    return [{
                      label: t("signature.weights"),
                      value: activeUnits.map((u) => (u.weightMg?.trim() ? `${u.weightMg.trim()} mg` : "—")).join(", ")
                    }];
                  }
                  const range = pickRange(activeUnits.map((u) => u.weightMg ?? ""));
                  return range ? [{ label: t("signature.weightRange"), value: range }] : [];
                }
                if (activeUnits.length <= 6) {
                  return [{
                    label: t("signature.weights"),
                    value: activeUnits.map((u) => `${u.grossMg?.trim() || "—"}/${u.shellMg?.trim() || "—"} mg`).join(", ")
                  }];
                }
                const grossRange = pickRange(activeUnits.map((u) => u.grossMg ?? ""));
                const shellRange = pickRange(activeUnits.map((u) => u.shellMg ?? ""));
                return [
                  ...(grossRange ? [{ label: t("signature.grossWeightRange"), value: grossRange }] : []),
                  ...(shellRange ? [{ label: t("signature.shellWeightRange"), value: shellRange }] : [])
                ];
              })(),
              ...(signingStage === 1 && selectedEq ? [{ label: t("signature.equipment"), value: `${selectedEq.code}: ${selectedEq.name}` }] : []),
              ...(signingStage === 1 && parsedTime && !isNaN(parsedTime.getTime())
                ? [{ label: t("signature.analysisTime"), value: formatDateTimeWithTimeZone(parsedTime) }]
                : []),
              ...(signingStage === 1
                ? conditionLabels
                    .filter((label) => (conditions[label] ?? "").trim() !== "")
                    .map((label) => ({ label, value: conditions[label].trim() }))
                : [])
            ];
          })()
        }}
        meaningStatement={meaning.text ?? ""}
        showComment
        comment={comment}
        onCommentChange={setComment}
        onCancel={() => setSigning(false)}
        onConfirm={signingStage === 1 ? submitStage1 : submitStage2}
      />
    </Box>
  );
}
