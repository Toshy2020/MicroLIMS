import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  FormControl,
  FormControlLabel,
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
import { DateTimeField24, getLocalIsoString } from "../../components/DateTimeField24";
import { Ltr } from "../../components/Ltr";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { useTranslation } from "../../i18n";
import { TestWorkflowService } from "./services/TestWorkflowService";
import { SampleSummaryService } from "./services/SampleSummaryService";
import { SpecificationService, SpecificationDto } from "../laboratoryConfiguration/specifications/services/SpecificationService";
import { ItemService } from "../laboratoryConfiguration/items/services/ItemService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { TestDefinitionOption } from "../../hooks/useTestDefinitions";
import type { FirstResultSettings } from "./types/testWorkflowTypes";
import { EquipmentConfigurationService, ConfiguredEquipmentSummary } from "../laboratoryConfiguration/masterDataSimple/services/EquipmentConfigurationService";
import { getSections, LaboratorySection } from "../../services/laboratorySectionService";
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

interface UnitRowInput {
  minutes: string;
  notDisintegrated: boolean;
}

const errorMessage = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;

export function DisintegrationPanel({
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
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<number | "">("");

  // Stage 1 form
  const [analysedAt, setAnalysedAt] = useState(() => getLocalIsoString());
  const [conditions, setConditions] = useState<Record<string, string>>({});
  const [stage1Units, setStage1Units] = useState<UnitRowInput[]>(() =>
    Array.from({ length: 6 }, () => ({ minutes: "", notDisintegrated: false }))
  );

  // Active analysis / pending stage
  const [activeAnalysis, setActiveAnalysis] = useState<AnalysisDetail | null>(null);
  const [activeOrder, setActiveOrder] = useState<TestOrderSummaryDetail | null>(null);
  const [stage2Units, setStage2Units] = useState<UnitRowInput[]>(() =>
    Array.from({ length: 12 }, () => ({ minutes: "", notDisintegrated: false }))
  );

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

      const s1UnitsCount = matchedDef?.disintegrationStage1Units ?? 6;
      const s2UnitsCount = matchedDef?.disintegrationStage2Units ?? 12;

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

      // 3. Fetch specifications for this item and test (DisintegrationTime limitType)
      let matchedSpec: SpecificationDto | null = null;
      if (resolvedItemId != null) {
        const itemSpecs = await SpecificationService.getForTestOrder(testOrderId);
        const disSpecs = itemSpecs.filter(
          (s) => s.testCode === effectiveTestCode && s.limitType === "DisintegrationTime"
        );
        matchedSpec = disSpecs[0] ?? null;
      }

      // 4. Load FP section equipment (DisintegrationTester prioritized)
      let fpInstruments: ConfiguredEquipmentSummary[] = [];
      try {
        const [sections, allEquip] = await Promise.all([
          getSections(),
          EquipmentConfigurationService.getConfiguredSummary()
        ]);
        const fpSec = (sections ?? []).find((s: LaboratorySection) => s.sectionCode === "FP");
        fpInstruments = (allEquip ?? []).filter(
          (e) =>
            (fpSec && e.sectionId === fpSec.sectionId) ||
            e.section?.code === "FP" ||
            e.section?.sectionCode === "FP"
        );
        // Sort with DisintegrationTester first
        fpInstruments.sort((a, b) => {
          const aDis = a.type === "DisintegrationTester" ? 0 : 1;
          const bDis = b.type === "DisintegrationTester" ? 0 : 1;
          return aDis - bDis;
        });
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
              setStage2Units(Array.from({ length: s2UnitsCount }, () => ({ minutes: "", notDisintegrated: false })));
            }
          }
        } catch {
          // non-blocking
        }
      }

      setTestDef(matchedDef);
      setSpec(matchedSpec);
      setFpEquipment(fpInstruments);
      setStage1Units((prev) =>
        prev.length === s1UnitsCount
          ? prev
          : Array.from({ length: s1UnitsCount }, () => ({ minutes: "", notDisintegrated: false }))
      );
    } catch (err: unknown) {
      setError(errorMessage(err, t("disintegration.loadConfigFailed")));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testOrderId, effectiveTestCode, itemId, sampleId]);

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

  const limitMinutes = spec?.upperLimit != null ? Number(spec.upperLimit) : null;
  const specLimitText = spec?.specLimit || (limitMinutes != null ? t("disintegration.nmtMinutes", { minutes: limitMinutes }) : t("disintegration.notSpecified"));

  const s1UnitsCount = testDef?.disintegrationStage1Units ?? 6;
  const s2UnitsCount = testDef?.disintegrationStage2Units ?? 12;
  const maxS1Failures = testDef?.disintegrationMaxStage1Failures ?? 2;
  const minPassTotal = testDef?.disintegrationMinPassTotal ?? 16;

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
    for (const u of stage1Units) {
      if (u.notDisintegrated) continue;
      const m = Number(u.minutes);
      if (!u.minutes || u.minutes.trim() === "" || isNaN(m) || m <= 0) {
        return false;
      }
    }
    return true;
  }, [spec, analysedAt, conditionLabels, conditions, s1UnitsCount, stage1Units]);

  // Validation: Stage 2
  const isStage2Valid = useMemo(() => {
    if (stage2Units.length !== s2UnitsCount) return false;
    for (const u of stage2Units) {
      if (u.notDisintegrated) continue;
      const m = Number(u.minutes);
      if (!u.minutes || u.minutes.trim() === "" || isNaN(m) || m <= 0) {
        return false;
      }
    }
    return true;
  }, [s2UnitsCount, stage2Units]);

  // Submission: Stage 1
  const submitStage1 = async (password: string) => {
    setError(null);
    try {
      const payload = {
        analysedAt: new Date(analysedAt).toISOString(),
        equipmentId: selectedEquipmentId !== "" ? Number(selectedEquipmentId) : null,
        conditions,
        unitMinutes: stage1Units.map((u) => (u.notDisintegrated ? null : Number(u.minutes))),
        password,
        comment: comment.trim() || null
      };

      const res = await TestWorkflowService.recordDisintegrationResult(testOrderId, payload);
      setSigning(false);

      let outcomeText = "";
      let severity: "success" | "info" | "error" = "success";
      if (res?.status === "NextStageRequired") {
        outcomeText = t("disintegration.stage2Required");
        severity = "info";
      } else if (res?.status === "WithinLimits") {
        outcomeText = t("disintegration.complies");
        severity = "success";
      } else if (res?.status === "OutOfSpecification") {
        outcomeText = t("disintegration.doesNotComply");
        severity = "error";
      } else {
        outcomeText = res?.outcomeSummary ?? res?.status ?? t("disintegration.recordedFallback");
      }

      setOutcome({ text: outcomeText, status: res?.status ?? undefined });
      setOutcomeBanner({ message: outcomeText, severity });

      await onRecorded();
      await loadData();
    } catch (err: unknown) {
      setSigning(false);
      setError(errorMessage(err, t("disintegration.recordFailed")));
    }
  };

  // Submission: Stage 2
  const submitStage2 = async (password: string) => {
    setError(null);
    try {
      const payload = {
        unitMinutes: stage2Units.map((u) => (u.notDisintegrated ? null : Number(u.minutes))),
        password,
        comment: comment.trim() || null
      };

      const res = await TestWorkflowService.recordDisintegrationStage(testOrderId, payload);
      setSigning(false);

      let outcomeText = "";
      let severity: "success" | "info" | "error" = "success";
      if (res?.status === "NextStageRequired") {
        outcomeText = t("disintegration.stage2Required");
        severity = "info";
      } else if (res?.status === "WithinLimits") {
        outcomeText = t("disintegration.complies");
        severity = "success";
      } else if (res?.status === "OutOfSpecification") {
        outcomeText = t("disintegration.doesNotComply");
        severity = "error";
      } else {
        outcomeText = res?.outcomeSummary ?? res?.status ?? t("disintegration.recordedFallback");
      }

      setOutcome({ text: outcomeText, status: res?.status ?? undefined });
      setOutcomeBanner({ message: outcomeText, severity });

      await onRecorded();
      await loadData();
    } catch (err: unknown) {
      setSigning(false);
      setError(errorMessage(err, t("disintegration.recordStageFailed")));
    }
  };

  const renderLiveHint = (row: UnitRowInput) => {
    if (row.notDisintegrated) {
      return <StatusBadge status="Fail" />;
    }
    if (!row.minutes || row.minutes.trim() === "") {
      return "—";
    }
    const val = Number(row.minutes);
    if (isNaN(val) || val <= 0) {
      return <StatusBadge status="Invalid" />;
    }
    if (limitMinutes != null) {
      return <StatusBadge status={val <= limitMinutes ? "Pass" : "Fail"} />;
    }
    return "—";
  };

  // Acceptance criteria from the spec and stage counts the panel already loads.
  const criteriaRows: CriteriaRow[] = spec
    ? [
        { parameter: t("disintegration.disintegrationTimeParam"), criterion: specLimitText, unit: "min", source: t("disintegration.sourceSpecification") },
        {
          parameter: t("disintegration.stage1Param", { count: s1UnitsCount }),
          criterion: t("disintegration.stage1Criterion", { count: s1UnitsCount, maxFail: maxS1Failures }),
          source: t("disintegration.sourceStageCriteria")
        },
        {
          parameter: t("disintegration.stage2Param", { total: s1UnitsCount + s2UnitsCount }),
          criterion: t("disintegration.stage2Criterion", { minPass: minPassTotal, total: s1UnitsCount + s2UnitsCount }),
          source: t("disintegration.sourceStageCriteria")
        }
      ]
    : [];

  const renderReadingsTable = (rList: ResultReadingDetail[], lastHeader: string) => (
    <TableContainer>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={{ fontWeight: 700, fontSize: 12 }}>{t("disintegration.unitCol")}</TableCell>
            <TableCell align="right" sx={{ fontWeight: 700, fontSize: 12 }}>{t("disintegration.timeMinCol")}</TableCell>
            <TableCell sx={{ fontWeight: 700, fontSize: 12 }}>{lastHeader}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rList.map((r) => (
            <TableRow key={r.id}>
              <TableCell sx={{ fontSize: 12 }}>{t("disintegration.unitLabel", { index: r.index })}</TableCell>
              <TableCell align="right" sx={{ fontSize: 12, fontWeight: 600 }}>
                {r.value1 != null ? <NumericCell value={Number(r.value1)} unit="min" /> : (r.text || t("disintegration.notDisintegrated"))}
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
          {t("disintegration.loading")}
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
    const summaryText = outcome?.text ?? activeParam?.reportedDisplay ?? current.finalResult ?? t("disintegration.analysisCompleteFallback");
    // Verdict comes only from the server's status field.
    const verdict: Verdict =
      finalStatus === "WithinLimits" ? "Pass" : finalStatus === "OutOfSpecification" ? "Fail" : "Pending";

    return (
      <Stack spacing={2}>
        <VerdictBanner verdict={verdict} detail={`${displayName}: ${summaryText}${finalStatus ? ` (${finalStatus})` : ""}`} />

        {activeAnalysis && (
          <ResultSection title={t("disintegration.summaryTitle")}>
            <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap" }}>
              <Box>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                  {t("disintegration.specificationLabel")}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {specLimitText}
                </Typography>
              </Box>
              {activeParam?.reportedDisplay && (
                <Box>
                  <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    {t("disintegration.reportedResultLabel")}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    <Ltr>{activeParam.reportedDisplay}</Ltr>
                  </Typography>
                </Box>
              )}
              {activeParam?.reportedValue != null && (
                <Box>
                  <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    {t("disintegration.longestTimeLabel")}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    <NumericCell value={Number(activeParam.reportedValue)} unit="min" />
                  </Typography>
                </Box>
              )}
              {activeAnalysis.equipmentCode && (
                <Box>
                  <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    {t("disintegration.apparatusLabel")}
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
          <ResultSection title={t("disintegration.rawReadingsTitle")}>
            <Stack spacing={2}>
              {Array.from(readingsByStage.entries()).map(([stg, rList]) => (
                <Box key={stg}>
                  <Typography sx={{ fontWeight: 600, fontSize: 12, mb: 0.5 }}>
                    {t("disintegration.stageUnitsHeading", { stage: stg, count: rList.length })}
                  </Typography>
                  {renderReadingsTable(rList, t("disintegration.unitMarkHeader"))}
                </Box>
              ))}
            </Stack>
          </ResultSection>
        )}

        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <StatusBadge status="ResultRecorded" label={t("disintegration.resultRecordedPending")} />
          {onClose && (
            <Button variant="contained" onClick={onClose}>
              {t("disintegration.doneClose")}
            </Button>
          )}
        </Box>
      </Stack>
    );
  }

  return (
    <Box>
      {current.returnInfo && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {current.returnInfo.reason
            ? t("disintegration.returnedWithReason", { reason: current.returnInfo.reason })
            : t("disintegration.returnedDefault")}
        </Alert>
      )}

      {outcomeBanner && (
        <Alert severity={outcomeBanner.severity} sx={{ mb: 2 }} onClose={() => setOutcomeBanner(null)}>
          <Trans
            i18nKey="disintegration.outcomeBanner"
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
          {t("disintegration.noSpecWarning")}
        </Alert>
      )}

      {/* PENDING STAGE (Stage 2) */}
      {isNextStageRequired && activeParam ? (
        <Stack spacing={2}>
          <Alert severity="warning">
            <Trans i18nKey="disintegration.stage2RequiredBanner" ns="testingWorkspace" components={{ strong: <strong /> }} />
          </Alert>

          {criteriaRows.length > 0 && <CriteriaCard rows={criteriaRows} />}

          {/* Grouped read-only previous stage(s) */}
          <ResultSection step={1} title={t("disintegration.prevStage1Title")}>
            <Stack spacing={2}>
              {Array.from(readingsByStage.entries()).map(([stg, rList]) => (
                <Box key={stg}>
                  <Typography sx={{ fontWeight: 700, fontSize: 13, mb: 1 }}>
                    {t("disintegration.stageUnitsTableHeading", { stage: stg, count: rList.length })}
                  </Typography>
                  {renderReadingsTable(rList, t("disintegration.stageCriterionHeader"))}
                </Box>
              ))}
            </Stack>
          </ResultSection>

          {/* Stage 2 Entry */}
          <ResultSection
            step={2}
            title={t("disintegration.stage2EntryTitle", { count: s2UnitsCount, from: s1UnitsCount + 1, to: s1UnitsCount + s2UnitsCount })}
          >
            <TableContainer>
              <Table size="small" sx={{ bgcolor: "background.paper", borderRadius: 1 }}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700, fontSize: 12, width: 100 }}>{t("disintegration.unitCol")}</TableCell>
                    <TableCell sx={{ fontWeight: 700, fontSize: 12, width: 180 }}>{t("disintegration.timeMinCol")}</TableCell>
                    <TableCell sx={{ fontWeight: 700, fontSize: 12, width: 180 }}>{t("disintegration.statusCol")}</TableCell>
                    <TableCell sx={{ fontWeight: 700, fontSize: 12, width: 100 }}>{t("disintegration.liveHintCol")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {stage2Units.map((u, i) => (
                    <TableRow key={i}>
                      <TableCell sx={{ fontSize: 12, fontWeight: 600 }}>
                        {t("disintegration.unitLabel", { index: s1UnitsCount + i + 1 })}
                      </TableCell>
                      <TableCell>
                        <TextField
                          size="small"
                          type="number"
                          placeholder={t("disintegration.minutesPlaceholder")}
                          value={u.notDisintegrated ? "" : u.minutes}
                          disabled={u.notDisintegrated}
                          onChange={(e) => {
                            const val = e.target.value;
                            setStage2Units((prev) =>
                              prev.map((row, idx) => (idx === i ? { ...row, minutes: val } : row))
                            );
                          }}
                          slotProps={{ htmlInput: { "aria-label": t("disintegration.unitTimeAria", { index: s1UnitsCount + i + 1 }), min: 0.01, step: "any", dir: "ltr" } }}
                          sx={{ width: 140 }}
                        />
                      </TableCell>
                      <TableCell>
                        <FormControlLabel
                          control={
                            <Checkbox
                              size="small"
                              checked={u.notDisintegrated}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setStage2Units((prev) =>
                                  prev.map((row, idx) =>
                                    idx === i ? { minutes: checked ? "" : row.minutes, notDisintegrated: checked } : row
                                  )
                                );
                              }}
                            />
                          }
                          label={<Typography sx={{ fontSize: 12 }}>{t("disintegration.notDisintegrated")}</Typography>}
                        />
                      </TableCell>
                      <TableCell sx={{ fontSize: 12 }}>
                        {renderLiveHint(u)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <Typography variant="caption" sx={{ color: "text.secondary", mt: 1, display: "block" }}>
              {t("disintegration.liveHintDisclaimer", { specLimit: specLimitText })}
            </Typography>

            <Box sx={{ mt: 3, display: "flex", justifyContent: "flex-end" }}>
              <Button
                variant="contained"
                disabled={!isStage2Valid}
                onClick={() => {
                  setSigningStage(2);
                  setSigning(true);
                }}
              >
                {t("disintegration.signStage2Btn")}
              </Button>
            </Box>
          </ResultSection>
        </Stack>
      ) : (
        /* STAGE 1 INITIAL FORM */
        <Stack spacing={2}>
          {criteriaRows.length > 0 && <CriteriaCard rows={criteriaRows} />}

          <ResultSection step={1} title={t("disintegration.paramsAndConditionsTitle")}>
          <Stack spacing={2}>
            {/* Equipment and DateTime */}
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <FormControl size="small" sx={{ flex: 1.5 }}>
                <InputLabel id="disintegration-equipment-label">{t("disintegration.apparatusSelectLabel")}</InputLabel>
                <Select
                  labelId="disintegration-equipment-label"
                  label={t("disintegration.apparatusSelectLabel")}
                  value={selectedEquipmentId}
                  onChange={(e) => setSelectedEquipmentId(e.target.value as number | "")}
                >
                  <MenuItem value=""><em>{t("disintegration.selectApparatusOptional")}</em></MenuItem>
                  {fpEquipment.map((eq) => (
                    <MenuItem key={eq.id} value={eq.id}>
                      <Ltr>{eq.code}</Ltr>: {eq.name} ({eq.type})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <DateTimeField24
                label={t("disintegration.analysisTimeLocal")}
                value={analysedAt}
                onChange={setAnalysedAt}
                required
                sx={{ flex: 1 }}
              />
            </Stack>

            {/* Conditions Form */}
            {conditionLabels.length > 0 && (
              <Box sx={{ p: 2, bgcolor: "action.hover", borderRadius: 1.5, border: "1px solid", borderColor: "divider" }}>
                <Typography sx={{ fontWeight: 700, fontSize: 13, mb: 1.5 }}>
                  {t("disintegration.testConditionsHeading")}
                </Typography>
                <Stack useFlexGap direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ flexWrap: "wrap" }}>
                  {conditionLabels.map((label) => (
                    <TextField
                      key={label}
                      size="small"
                      label={label}
                      placeholder={t("disintegration.enterConditionPlaceholder", { label })}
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
          <ResultSection step={2} title={t("disintegration.stage1TimesTitle", { count: s1UnitsCount })}>

          <TableContainer>
            <Table size="small" sx={{ bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700, fontSize: 12, width: 100 }}>{t("disintegration.unitCol")}</TableCell>
                  <TableCell sx={{ fontWeight: 700, fontSize: 12, width: 180 }}>{t("disintegration.timeMinCol")}</TableCell>
                  <TableCell sx={{ fontWeight: 700, fontSize: 12, width: 180 }}>{t("disintegration.statusCol")}</TableCell>
                  <TableCell sx={{ fontWeight: 700, fontSize: 12, width: 100 }}>{t("disintegration.liveHintCol")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {stage1Units.map((u, i) => (
                  <TableRow key={i}>
                    <TableCell sx={{ fontSize: 12, fontWeight: 600 }}>
                      {t("disintegration.unitLabel", { index: i + 1 })}
                    </TableCell>
                    <TableCell>
                      <TextField
                        size="small"
                        type="number"
                        placeholder={t("disintegration.minutesPlaceholder")}
                        value={u.notDisintegrated ? "" : u.minutes}
                        disabled={u.notDisintegrated}
                        onChange={(e) => {
                          const val = e.target.value;
                          setStage1Units((prev) =>
                            prev.map((row, idx) => (idx === i ? { ...row, minutes: val } : row))
                          );
                        }}
                        slotProps={{ htmlInput: { "aria-label": t("disintegration.unitTimeAria", { index: i + 1 }), min: 0.01, step: "any", dir: "ltr" } }}
                        sx={{ width: 140 }}
                      />
                    </TableCell>
                    <TableCell>
                      <FormControlLabel
                        control={
                          <Checkbox
                            size="small"
                            checked={u.notDisintegrated}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setStage1Units((prev) =>
                                prev.map((row, idx) =>
                                  idx === i ? { minutes: checked ? "" : row.minutes, notDisintegrated: checked } : row
                                )
                              );
                            }}
                          />
                        }
                        label={<Typography sx={{ fontSize: 12 }}>{t("disintegration.notDisintegrated")}</Typography>}
                      />
                    </TableCell>
                    <TableCell sx={{ fontSize: 12 }}>
                      {renderLiveHint(u)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="caption" sx={{ color: "text.secondary", mt: 1, display: "block" }}>
            {t("disintegration.liveHintDisclaimer", { specLimit: specLimitText })}
          </Typography>

          <Box sx={{ mt: 3, display: "flex", justifyContent: "flex-end" }}>
            <Button
              variant="contained"
              disabled={!isStage1Valid}
              onClick={() => {
                setSigningStage(1);
                setSigning(true);
              }}
            >
              {t("disintegration.signStage1Btn")}
            </Button>
          </Box>
          </ResultSection>
        </Stack>
      )}

      {/* Signature Dialog */}
      <SignatureDialog
        open={signing}
        stepName={t("signature.disintegrationStep", { stage: signingStage })}
        confirmLabel={t("signature.signAndRecord")}
        details={{
          facts: (() => {
            const sampleRef = sampleReferenceNumber || current.sampleContext?.systemReferenceNumber || undefined;
            const testLabel = testDef?.displayName || effectiveTestCode;
            const activeUnits = signingStage === 1 ? stage1Units : stage2Units;
            const notDisCount = activeUnits.filter((u) => u.notDisintegrated).length;
            const selectedEq = fpEquipment.find((eq) => eq.id === selectedEquipmentId);
            const parsedTime = analysedAt ? new Date(analysedAt) : null;
            return [
              ...(sampleRef ? [{ label: t("signature.sample"), value: sampleRef }] : []),
              ...(displayName ? [{ label: t("signature.item"), value: displayName }] : []),
              ...(testLabel ? [{ label: t("signature.test"), value: testLabel }] : []),
              { label: t("signature.stage"), value: t("signature.stageValue", { stage: signingStage }) },
              { label: t("signature.units"), value: String(activeUnits.length) },
              ...(activeUnits.length <= 6
                ? [{
                    label: t("signature.readings"),
                    value: activeUnits
                      .map((u) => (u.notDisintegrated ? t("disintegration.notDisintegrated") : u.minutes ? `${u.minutes} min` : "—"))
                      .join(", ")
                  }]
                : []),
              ...(notDisCount > 0 ? [{ label: t("signature.notDisintegrated"), value: String(notDisCount) }] : []),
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
