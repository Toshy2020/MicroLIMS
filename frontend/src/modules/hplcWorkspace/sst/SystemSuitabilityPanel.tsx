import { useState, useEffect } from "react";
import { Box, Button, Stack, Alert, CircularProgress, Tooltip, Divider, Typography } from "@mui/material";
import SaveIcon from "@mui/icons-material/Save";
import VerifiedUserIcon from "@mui/icons-material/VerifiedUser";
import CancelOutlinedIcon from "@mui/icons-material/CancelOutlined";
import { toast } from "sonner";
import { HplcWorkspaceService } from "../services/HplcWorkspaceService";
import { MaterialService } from "../../inventory/materials/services/MaterialService";
import { SstStatusCard } from "./SstStatusCard";
import { SstValuesTable } from "./SstValuesTable";
import { StandardEntryForm, StandardMaterialOption } from "./StandardEntryForm";
import { findMissingSstFields } from "./sstValidation";
import { ReportUploadPanel } from "../evidence/ReportUploadPanel";
import { SignatureDialog } from "../../../components/SignatureDialog";
import { useSignatureMeaning } from "../../../hooks/useSignatureMeaning";
import { ReasonDialog } from "../../laboratoryConfiguration/masterDataSimple/solutionMaster/ReasonDialog";
import { useTranslation } from "../../../i18n";
import { useTechnique } from "../useTechnique";
import { masterDataOptions } from "../../../services/masterDataOptions";
import type { InstrumentEquipmentOption } from "../../../services/instrumentService";
import type { HplcRunDto, HplcSstRecordDto, SaveSstAnalyteInput } from "../types";
import type { HplcMethodResponse } from "../../laboratoryConfiguration/masterDataSimple/services/HplcMethodService";

export interface SystemSuitabilityPanelProps {
  run: HplcRunDto;
  method?: HplcMethodResponse | null;
  canOperate: boolean;
  onRunUpdated: () => void;
}

export function SystemSuitabilityPanel({
  run,
  method,
  canOperate,
  onRunUpdated
}: SystemSuitabilityPanelProps) {
  const { t } = useTranslation("hplcWorkspace");
  const { label } = useTechnique();
  const isResidualSolvents = run.resultMode === "ResidualSolvents";
  const standardIsWeighed = run.resultMode === "Assay";
  const hasInternalStandard = Boolean(run.internalStandardName);
  const [currentRun, setCurrentRun] = useState<HplcRunDto>(run);

  useEffect(() => {
    setCurrentRun(run);
  }, [run]);

  const sst: HplcSstRecordDto | undefined = currentRun.sst ?? undefined;

  // Reference standard lots
  const [standardLots, setStandardLots] = useState<StandardMaterialOption[]>([]);
  const [loadingLots, setLoadingLots] = useState(true);
  const [balanceOptions, setBalanceOptions] = useState<InstrumentEquipmentOption[]>([]);

  // Form state: analyteId -> SaveSstAnalyteInput
  const [analyteInputs, setAnalyteInputs] = useState<Record<number, SaveSstAnalyteInput>>({});

  // Actions state
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set by the first save attempt; the missing list then updates as fields are filled.
  const [checkMissing, setCheckMissing] = useState(false);

  // E-Signature dialog state for confirm
  const [signOpen, setSignOpen] = useState(false);
  const meaning = useSignatureMeaning(signOpen ? "SuitabilityRunPerformed" : null);
  const [signComment, setSignComment] = useState("");

  // Abandon run dialog state
  const [abandonOpen, setAbandonOpen] = useState(false);
  const [abandonReason, setAbandonReason] = useState("");
  const [abandoning, setAbandoning] = useState(false);

  // Load usable reference standard lots
  useEffect(() => {
    let active = true;
    setLoadingLots(true);
    MaterialService.getUsableReferenceStandards()
      .then((data: unknown) => {
        if (!active) return;
        setStandardLots(Array.isArray(data) ? (data as StandardMaterialOption[]) : []);
      })
      .catch(() => {
        if (active) setStandardLots([]);
      })
      .finally(() => {
        if (active) setLoadingLots(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const fetchBalances = masterDataOptions.getEquipment?.("Balance");
    if (!fetchBalances) return;
    fetchBalances
      .then((list) => {
        if (!active || !Array.isArray(list)) return;
        const filtered = (list as InstrumentEquipmentOption[]).filter(
          (e) => currentRun.sectionId == null || e.sectionId == null || e.sectionId === currentRun.sectionId
        );
        setBalanceOptions(filtered);
      })
      .catch(() => {
        if (active) setBalanceOptions([]);
      });
    return () => {
      active = false;
    };
  }, [currentRun.sectionId]);

  // Initialize form values from current SST record
  useEffect(() => {
    if (!sst || !sst.analytes) return;

    setAnalyteInputs((prev) => {
      const next = { ...prev };
      sst.analytes.forEach((a) => {
        // If user has already entered something in local state, preserve it on update error
        if (next[a.id]) return;

        const methodAnalyte = method?.analytes.find(
          (ma) => ma.id === a.hplcMethodAnalyteId || ma.name === a.analyteName
        );
        const injectionCount = methodAnalyte?.standardInjections ?? 5;

        // Populate responses from existing injections
        const responses: number[] = Array.from({ length: injectionCount }, (_, idx) => {
          const matched = a.injections?.find((inj) => inj.injectionNo === idx + 1);
          return matched ? matched.response : 0;
        });

        const internalStandardResponses: number[] = Array.from({ length: injectionCount }, (_, idx) => {
          const matched = a.injections?.find((inj) => inj.injectionNo === idx + 1);
          return matched?.internalStandardResponse ?? 0;
        });

        next[a.id] = {
          hplcSstAnalyteId: a.id,
          standardMaterialId: a.standardMaterialId ?? 0,
          standardWeightMg: a.standardWeightMg ?? 0,
          responses,
          internalStandardResponses: hasInternalStandard ? internalStandardResponses : undefined,
          reportedRsdPercent: a.reportedRsdPercent ?? null,
          resolution: a.resolution ?? null,
          tailingFactor: a.tailingFactor ?? null,
          theoreticalPlates: a.theoreticalPlates ?? null,
          retentionFactor: a.retentionFactor ?? null,
          signalToNoise: a.signalToNoise ?? null,
          peakToValley: a.peakToValley ?? null
        };
      });
      return next;
    });
  }, [sst, method, hasInternalStandard]);

  const isConfirmed = sst?.status === "Passed" || sst?.status === "Failed" || currentRun.status !== "Open";
  const isPending = sst?.status === "Pending" && currentRun.status === "Open";

  // Analyte input updater
  const handleAnalyteChange = (analyteId: number, patch: Partial<SaveSstAnalyteInput>) => {
    setAnalyteInputs((prev) => ({
      ...prev,
      [analyteId]: {
        ...prev[analyteId],
        ...patch
      }
    }));
  };

  const methodAnalyteFor = (a: { hplcMethodAnalyteId: number; analyteName: string }) =>
    method?.analytes.find((ma) => ma.id === a.hplcMethodAnalyteId || ma.name === a.analyteName);

  // Blank entries per analyte, so the analyst is warned before saving.
  const findMissing = (): string[] =>
    findMissingSstFields(sst?.analytes ?? [], analyteInputs, method, standardIsWeighed, hasInternalStandard);

  // Save SST inputs
  // refresh=false keeps the page mounted (the parent reload shows a spinner),
  // so the signature dialog can open straight after the save.
  const handleSaveSst = async (refresh = true): Promise<boolean> => {
    if (!sst) return false;
    setCheckMissing(true);
    if (findMissing().length) return false;
    const analytesPayload: SaveSstAnalyteInput[] = Object.values(analyteInputs);

    setSaving(true);
    setError(null);
    try {
      const savedRun = await HplcWorkspaceService.saveSst(currentRun.id, { analytes: analytesPayload });
      toast.success(t("sst.panel.savedToast"));
      if (savedRun && savedRun.sst) {
        setCurrentRun(savedRun);
      }
      if (refresh) onRunUpdated();
      return true;
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      setError(e.response?.data?.message ?? e.message ?? t("sst.panel.saveError"));
      return false;
    } finally {
      setSaving(false);
    }
  };

  // Confirm SST via E-Signature
  const handleConfirmSignature = async (password: string) => {
    setError(null);
    try {
      const confirmedRun = await HplcWorkspaceService.confirmSst(currentRun.id, {
        password,
        comment: signComment.trim() || null
      });
      setSignOpen(false);
      toast.success(t("sst.panel.confirmedToast"));
      if (confirmedRun && confirmedRun.sst) {
        setCurrentRun(confirmedRun);
      }
      onRunUpdated();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      setError(e.response?.data?.message ?? e.message ?? t("sst.panel.confirmError"));
    }
  };

  // Abandon Run
  const handleAbandonRun = async () => {
    if (!abandonReason.trim()) return;
    setAbandoning(true);
    try {
      await HplcWorkspaceService.abandonRun(currentRun.id, abandonReason.trim());
      setAbandonOpen(false);
      toast.info(t("sst.panel.abandonedToast"));
      onRunUpdated();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      setError(e.response?.data?.message ?? e.message ?? t("sst.panel.abandonError"));
    } finally {
      setAbandoning(false);
    }
  };

  const missing = checkMissing ? findMissing() : [];

  if (!sst) {
    return (
      <Alert severity="warning">
        {t("sst.panel.noSstAlert")}
      </Alert>
    );
  }

  return (
    <Stack spacing={3}>
      {/* SST Status Banner */}
      <SstStatusCard
        code={sst.code}
        status={sst.status}
        failureReasons={sst.failureReasons}
        confirmedByUserName={sst.confirmedByUserName}
        confirmedAt={sst.confirmedAt}
      />

      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {missing.length > 0 && (
        <Alert severity="warning">
          <strong>{t("sst.panel.fillMissingTitle")}</strong>
          <ul style={{ margin: "4px 0 0", paddingLeft: 20 }}>
            {missing.map((m) => <li key={m}>{m}</li>)}
          </ul>
        </Alert>
      )}

      {/* Values & Criteria Comparison Table */}
      <SstValuesTable analytes={sst.analytes} method={method} />

      {/* Per-analyte standard entry forms */}
      <Box>
        <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>
          {t("sst.panel.standardEntryTitle")}
        </Typography>

        {loadingLots ? (
          <CircularProgress size={24} sx={{ my: 2 }} />
        ) : (
          <Stack spacing={2.5}>
            {sst.analytes.map((a) => {
              const methodAnalyte = methodAnalyteFor(a);
              const formVal = analyteInputs[a.id] || {
                hplcSstAnalyteId: a.id,
                standardMaterialId: a.standardMaterialId ?? 0,
                standardWeightMg: a.standardWeightMg ?? 0,
                responses: []
              };

              return (
                <StandardEntryForm
                  key={a.id}
                  analyte={a}
                  methodAnalyte={methodAnalyte}
                  standardLots={standardLots}
                  formValue={formVal}
                  onChange={(patch) => handleAnalyteChange(a.id, patch)}
                  disabled={isConfirmed || !canOperate}
                  showMissing={missing.length > 0}
                  isResidualSolvents={isResidualSolvents}
                  standardIsWeighed={standardIsWeighed}
                  hasInternalStandard={hasInternalStandard}
                  internalStandardName={run.internalStandardName}
                  equipmentOptions={balanceOptions}
                />
              );
            })}
          </Stack>
        )}
      </Box>

      {/* Standard report evidence upload */}
      <ReportUploadPanel
        runId={currentRun.id}
        context="Sst"
        kind="StandardReport"
        evidenceList={currentRun.evidence}
        onChanged={onRunUpdated}
      />

      <Divider />

      {/* Action Bar */}
      {isPending && canOperate && (
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 2 }}>
          <Button
            variant="outlined"
            color="error"
            startIcon={<CancelOutlinedIcon />}
            onClick={() => setAbandonOpen(true)}
          >
            {t("sst.panel.abandonRun")}
          </Button>

          <Stack direction="row" spacing={2} sx={{ alignItems: "flex-start" }}>
            <Button
              variant="outlined"
              startIcon={<SaveIcon />}
              onClick={() => handleSaveSst()}
              disabled={saving}
              sx={{ textTransform: "none", fontWeight: 600 }}
            >
              {saving ? t("sst.panel.saving") : t("sst.panel.saveSst")}
            </Button>

            <Box sx={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
              <Tooltip
                title={
                  !currentRun.canConfirmSst
                    ? currentRun.canConfirmSstReason || t("sst.panel.confirmTooltipFallback")
                    : ""
                }
              >
                <span>
                  <Button
                    variant="contained"
                    color="success"
                    startIcon={<VerifiedUserIcon />}
                    disabled={!currentRun.canConfirmSst || saving}
                    onClick={async () => {
                      // Confirm signs what is stored, so save the screen first;
                      // otherwise unsaved entries are signed as blanks.
                      if (!(await handleSaveSst(false))) return;
                      setSignComment("");
                      setSignOpen(true);
                    }}
                    sx={{ textTransform: "none", fontWeight: 600 }}
                  >
                    {t("sst.panel.confirmSst")}
                  </Button>
                </span>
              </Tooltip>
              {!currentRun.canConfirmSst && currentRun.canConfirmSstReason && (
                <Typography variant="caption" sx={{ color: "text.secondary", mt: 0.5, maxWidth: 320, textAlign: "right" }}>
                  {currentRun.canConfirmSstReason}
                </Typography>
              )}
            </Box>
          </Stack>
        </Box>
      )}

      {/* E-Signature Dialog for SST Confirmation */}
      <SignatureDialog
        open={signOpen}
        stepName={t("signature.confirmSstStep")}
        confirmLabel={t("signature.signAndConfirm")}
        details={{
          facts: (() => {
            const singleAnalyte = sst.analytes.length === 1 ? sst.analytes[0] : null;
            const currentSstReports = currentRun.evidence.filter(
              (e) => e.context === "Sst" && e.kind === "StandardReport" && e.isCurrent
            ).length;
            return [
              ...(currentRun.code ? [{ label: t("signature.run"), value: currentRun.code }] : []),
              ...(sst.code ? [{ label: t("signature.sst"), value: sst.code }] : []),
              ...(currentRun.hplcMethodAbbreviation
                ? [{ label: t("signature.method"), value: currentRun.hplcMethodAbbreviation }]
                : []),
              ...(currentRun.equipmentCode || currentRun.equipmentName
                ? [{ label: t("signature.equipment"), value: [currentRun.equipmentCode, currentRun.equipmentName].filter(Boolean).join(": ") }]
                : []),
              ...(currentRun.chromatographyColumnCode
                ? [{ label: t("signature.column"), value: currentRun.chromatographyColumnCode }]
                : []),
              ...(singleAnalyte
                ? [
                    { label: t("signature.analyte"), value: singleAnalyte.analyteName },
                    ...(singleAnalyte.standardMaterialBatch
                      ? [{ label: t("signature.standardLot"), value: singleAnalyte.standardMaterialBatch }]
                      : []),
                    ...(standardIsWeighed && singleAnalyte.standardWeightMg != null && singleAnalyte.standardWeightMg > 0
                      ? [{ label: t("signature.standardWeight"), value: `${singleAnalyte.standardWeightMg} mg` }]
                      : []),
                    { label: t("signature.injections"), value: String(singleAnalyte.injections?.length ?? 0) }
                  ]
                : [{ label: t("signature.analytes"), value: String(sst.analytes.length) }]),
              { label: t("signature.evidenceFiles"), value: String(currentSstReports) }
            ];
          })()
        }}
        meaningStatement={meaning.text ?? ""}
        showComment
        comment={signComment}
        onCommentChange={setSignComment}
        onCancel={() => setSignOpen(false)}
        onConfirm={handleConfirmSignature}
      />

      {/* Reason Dialog for Abandon Run */}
      <ReasonDialog
        open={abandonOpen}
        title={t("sst.panel.abandonDialogTitle", { label })}
        onClose={() => setAbandonOpen(false)}
        onConfirm={handleAbandonRun}
        confirmText={t("sst.panel.abandonConfirmText")}
        confirmColor="error"
        loading={abandoning}
        loadingText={t("sst.panel.abandonLoadingText")}
        reason={abandonReason}
        onReasonChange={setAbandonReason}
        label={t("sst.panel.abandonLabel")}
        placeholder={t("sst.panel.abandonPlaceholder")}
      />
    </Stack>
  );
}
