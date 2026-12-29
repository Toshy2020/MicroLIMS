import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClipboardEvent as ReactClipboardEvent } from "react";
import { Alert, Box, Button, Paper, Skeleton, Stack, TextField, Typography, useMediaQuery, useTheme } from "@mui/material";
import { Trans } from "react-i18next";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { parseClipboardTable } from "../../../../components/entry/parseClipboardTable";
import type { PasteAcceptedRow } from "../../../../components/entry/PastePreviewDialog";
import { PendingBatchList } from "../../../../components/entry/PendingBatchList";
import { useChangeControlGate } from "../../../../hooks/useChangeControlGate";
import { useLaboratorySections } from "../../../../hooks/useLaboratorySections";
import { useMyLabs } from "../../../../hooks/useMyLabs";
import { useTranslation } from "../../../../i18n";
import { extractBatchSaveErrors } from "../../../../utils/fieldErrors";
import { siblingsOf, collapseGrades } from "../../specifications/services/gradeGroups";
import { SpecificationService, type SpecificationDto } from "../../specifications/services/SpecificationService";
import type { Item } from "../services/ItemService";
import { SpecDesktopTable } from "../specifications/SpecDesktopTable";
import { SpecPhoneCards } from "../specifications/SpecPhoneCards";
import {
  computeSpecCoverage,
  getSpecPendingColumns,
  groupByTestCodeOrder,
  LimitTypeBadge,
  type ApprovedNotApplicableRecord,
  type SpecStatusFilter
} from "../specifications/specTableHelpers";
import { SpecToolbar } from "../specifications/SpecToolbar";
import { useItemSpecificationsData } from "../specifications/useItemSpecificationsData";
import { ownLabTestCodes } from "./copySpecifications";
import { ItemSpecDialogs } from "./ItemSpecDialogs";
import {
  buildItemSpecificationPastePlan,
  toCreateSpecificationPayload,
  toPendingItemSpecifications,
  type PendingItemSpecification
} from "./itemSpecificationPaste";

export { LimitTypeBadge };

interface ItemSpecificationsSectionProps {
  item: Item;
  onSpecsChanged?: () => void;
  onSpecsCountChange?: (collapsedCount: number) => void;
  /** True when user lacks MasterData.Manage. */
  readOnly?: boolean;
  /** Approved Not-Applicable records ({ testCode, grade }) used for grade-aware coverage and row marks. */
  approvedNaRecords?: readonly ApprovedNotApplicableRecord[];
  onDirtyChange?: (dirty: boolean) => void;
}

const EMPTY_NA_RECORDS: readonly ApprovedNotApplicableRecord[] = [];

export const ItemSpecificationsSection: React.FC<ItemSpecificationsSectionProps> = ({
  item,
  onSpecsChanged,
  onSpecsCountChange,
  readOnly = false,
  approvedNaRecords = EMPTY_NA_RECORDS,
  onDirtyChange
}) => {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const pendingColumns = useMemo(() => getSpecPendingColumns(t), [t]);

  const {
    specs,
    hasLoadedSpecs,
    loading,
    loadError,
    workflowTypeByCode,
    testDefinitionByCode,
    hplcAnalyteById,
    icpElementById,
    lookupsIncomplete,
    loadSpecs
  } = useItemSpecificationsData(item);

  const [statusFilter, setStatusFilter] = useState<SpecStatusFilter>("active");
  const [error, setError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingSpec, setEditingSpec] = useState<SpecificationDto | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<SpecificationDto | null>(null);
  const [pendingReinstate, setPendingReinstate] = useState<SpecificationDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [reasonDirty, setReasonDirty] = useState(false);
  const [wizardDirty, setWizardDirty] = useState(false);
  const [copyDirty, setCopyDirty] = useState(false);

  const [pasteBarOpen, setPasteBarOpen] = useState(false);
  const [pastePreviewCells, setPastePreviewCells] = useState<string[][] | null>(null);
  const [pendingSpecs, setPendingSpecs] = useState<PendingItemSpecification[]>([]);
  const [savingBatch, setSavingBatch] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);

  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const restoreFocus = useCallback(() => {
    const el = restoreFocusRef.current;
    restoreFocusRef.current = null;
    window.setTimeout(() => {
      if (el && document.contains(el)) el.focus();
      else addButtonRef.current?.focus();
    }, 0);
  }, []);

  const anyDirty = reasonDirty || wizardDirty || copyDirty || pendingSpecs.length > 0;
  useEffect(() => {
    onDirtyChange?.(anyDirty);
  }, [anyDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const { codes: myLabCodes } = useMyLabs();
  const { sections } = useLaboratorySections();
  const myLabSectionIds = useMemo(
    () => new Set(sections.filter((s) => myLabCodes.includes(s.sectionCode)).map((s) => s.sectionId)),
    [sections, myLabCodes]
  );

  useEffect(() => {
    setError(null);
    setStatusFilter("active");
    setPendingSpecs([]);
    setBatchError(null);
    setPastePreviewCells(null);
    setPasteBarOpen(false);
  }, [item.id]);

  const assignedTests = useMemo(() => item.assignedTests ?? [], [item.assignedTests]);
  const lockedByLoadError = Boolean(loadError);
  const effectiveReadOnly = readOnly || lockedByLoadError || !hasLoadedSpecs;

  const selectableAssignedTests = useMemo(() => {
    const allowedCodes = ownLabTestCodes(assignedTests, testDefinitionByCode, myLabSectionIds, item.category);
    return assignedTests.filter((tItem) => allowedCodes.has(tItem.testCode));
  }, [assignedTests, testDefinitionByCode, myLabSectionIds, item.category]);

  const pastePlan = useMemo(
    () => buildItemSpecificationPastePlan({ assignedTests: selectableAssignedTests }),
    [selectableAssignedTests]
  );

  const anyModalOpen = dialogOpen || copyOpen || pendingDelete != null || pendingReinstate != null || pastePreviewCells !== null;

  useEffect(() => {
    if (anyModalOpen || !pasteBarOpen || effectiveReadOnly || assignedTests.length === 0) return;
    const handleDocumentPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)
      ) {
        return;
      }
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const table = parseClipboardTable(text);
      if (table.length === 0) return;
      e.preventDefault();
      setPastePreviewCells(table);
    };
    document.addEventListener("paste", handleDocumentPaste);
    return () => document.removeEventListener("paste", handleDocumentPaste);
  }, [anyModalOpen, pasteBarOpen, effectiveReadOnly, assignedTests.length]);

  const handlePasteInput = (e: ReactClipboardEvent<HTMLElement>) => {
    if (!pasteBarOpen || effectiveReadOnly || assignedTests.length === 0) return;
    const table = parseClipboardTable(e.clipboardData.getData("text/plain"));
    if (table.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    setPastePreviewCells(table);
  };

  const handleAcceptPaste = (rows: PasteAcceptedRow[]) => {
    setPendingSpecs(toPendingItemSpecifications(rows, selectableAssignedTests));
    setBatchError(null);
    setPastePreviewCells(null);
    setPasteBarOpen(false);
  };

  const gate = useChangeControlGate({
    sectionId: null,
    recordKey: pendingDelete?.id != null
      ? `spec-${pendingDelete.id}`
      : pendingReinstate?.id != null
        ? `spec-${pendingReinstate.id}`
        : `item-${item.id}-specs`
  });
  const sectionOfSpec = (testCode: string) => testDefinitionByCode[testCode]?.sectionId ?? null;

  const saveSpecsBatch = async () => {
    if (pendingSpecs.length === 0) return;
    setSavingBatch(true);
    setBatchError(null);
    try {
      const payload = pendingSpecs.map((row) => toCreateSpecificationPayload(item.id, row));
      await gate.run((cc) =>
        cc ? SpecificationService.createSpecificationsBatch(payload, cc) : SpecificationService.createSpecificationsBatch(payload)
      );
      const count = pendingSpecs.length;
      setPendingSpecs([]);
      setNotice(t("items.specifications.messages.batchAdded", { count, itemName: item.name }));
      await loadSpecs();
      onSpecsChanged?.();
    } catch (e: unknown) {
      const { summary, rowErrors } = extractBatchSaveErrors(e, t("items.specifications.messages.batchSaveFailed"));
      if (rowErrors) {
        setPendingSpecs((prev) => prev.map((row, idx) => ({ ...row, errors: rowErrors[idx] })));
      }
      setBatchError(summary);
    } finally {
      setSavingBatch(false);
    }
  };

  const getTestLabel = useCallback(
    (testCode: string) => assignedTests.find((tItem) => tItem.testCode === testCode)?.displayName || testCode,
    [assignedTests]
  );

  const handleDeleteConfirm = async (reason: string) => {
    if (!pendingDelete?.id) return;
    setDeleting(true);
    setError(null);
    setReasonError(null);
    const label = pendingDelete.parameterName || pendingDelete.testCode;
    try {
      let retiredCount = 0;
      let deletedCount = 0;
      for (const s of siblingsOf(pendingDelete)) {
        if (s.id != null) {
          const specId = s.id;
          const res = await gate.run(
            (cc) => (cc ? SpecificationService.remove(specId, reason, cc) : SpecificationService.remove(specId, reason)),
            { sectionId: sectionOfSpec(s.testCode) }
          );
          if (res?.outcome === "retired") retiredCount += 1;
          else deletedCount += 1;
        }
      }
      setPendingDelete(null);
      if (retiredCount > 0 && deletedCount === 0) {
        setNotice(t("items.specifications.messages.retired", { label }));
      } else if (retiredCount > 0 && deletedCount > 0) {
        setNotice(t("items.specifications.messages.retiredAndDeleted", { label, retiredCount, deletedCount }));
      } else {
        setNotice(t("items.specifications.messages.deleted", { label }));
      }
      await loadSpecs();
      onSpecsChanged?.();
      restoreFocus();
    } catch (err: unknown) {
      const axiosError = err as { response?: { data?: { message?: string } }; message?: string };
      setReasonError(axiosError?.response?.data?.message || axiosError?.message || t("items.specifications.messages.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  };

  const handleReinstateConfirm = async (reason: string) => {
    if (!pendingReinstate?.id) return;
    setDeleting(true);
    setError(null);
    setReasonError(null);
    const label = pendingReinstate.parameterName || pendingReinstate.testCode;
    try {
      for (const s of siblingsOf(pendingReinstate)) {
        if (s.id != null && s.isRetired) {
          const specId = s.id;
          await gate.run(
            (cc) => (cc ? SpecificationService.reinstate(specId, reason, cc) : SpecificationService.reinstate(specId, reason)),
            { sectionId: sectionOfSpec(s.testCode) }
          );
        }
      }
      setPendingReinstate(null);
      setNotice(t("items.specifications.messages.reinstated", { label }));
      await loadSpecs();
      onSpecsChanged?.();
      restoreFocus();
    } catch (err: unknown) {
      const axiosError = err as { response?: { data?: { message?: string } }; message?: string };
      setReasonError(axiosError?.response?.data?.message || axiosError?.message || t("items.specifications.messages.reinstateFailed"));
    } finally {
      setDeleting(false);
    }
  };

  const collapsedSpecs = useMemo(() => groupByTestCodeOrder(collapseGrades(specs)), [specs]);
  useEffect(() => {
    if (hasLoadedSpecs) onSpecsCountChange?.(collapsedSpecs.length);
  }, [hasLoadedSpecs, collapsedSpecs.length, onSpecsCountChange]);

  const counts = useMemo<Record<SpecStatusFilter, number>>(
    () => ({
      all: collapsedSpecs.length,
      active: collapsedSpecs.filter((s) => !s.isRetired).length,
      retired: collapsedSpecs.filter((s) => Boolean(s.isRetired)).length
    }),
    [collapsedSpecs]
  );
  const visibleSpecs = useMemo(() => {
    if (statusFilter === "active") return collapsedSpecs.filter((s) => !s.isRetired);
    if (statusFilter === "retired") return collapsedSpecs.filter((s) => Boolean(s.isRetired));
    return collapsedSpecs;
  }, [collapsedSpecs, statusFilter]);

  const coverage = useMemo(
    () => computeSpecCoverage(assignedTests, specs, approvedNaRecords),
    [assignedTests, specs, approvedNaRecords]
  );

  const emptyText =
    collapsedSpecs.length === 0
      ? t("items.specifications.empty")
      : statusFilter === "active" && counts.active === 0 && counts.retired > 0
        ? t("itemsSpecs.emptyOnlyRetired")
        : t("itemsSpecs.emptyFilter");

  if (!hasLoadedSpecs && loading) {
    return (
      <Stack spacing={1.5} aria-busy="true">
        <Skeleton variant="rounded" height={40} />
        <Skeleton variant="rounded" height={200} />
      </Stack>
    );
  }

  if (!hasLoadedSpecs && loadError) {
    return <LoadErrorAlert message={loadError} onRetry={() => void loadSpecs()} />;
  }

  return (
    <Box>
      <SpecToolbar
        statusFilter={statusFilter}
        counts={counts}
        coverage={coverage}
        showCoverage={assignedTests.length > 0 && hasLoadedSpecs}
        canWrite={!effectiveReadOnly && assignedTests.length > 0}
        loading={loading}
        isPhone={isPhone}
        pasteBarOpen={pasteBarOpen}
        addButtonRef={addButtonRef}
        onStatusChange={setStatusFilter}
        onAdd={() => {
          restoreFocusRef.current = addButtonRef.current;
          setEditingSpec(null);
          setDialogOpen(true);
        }}
        onCopy={() => setCopyOpen(true)}
        onTogglePaste={() => setPasteBarOpen((v) => !v)}
      />

      {loadError && <Box sx={{ mb: 2 }}><LoadErrorAlert message={loadError} onRetry={() => void loadSpecs()} /></Box>}

      {pasteBarOpen && !effectiveReadOnly && assignedTests.length > 0 && (
        <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 1.5 }}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "flex-start" } }}>
            <TextField
              autoFocus
              size="small"
              fullWidth
              label={t("items.specifications.pasteLabel")}
              placeholder={t("items.specifications.pastePlaceholder")}
              value=""
              onChange={() => {}}
              onPaste={handlePasteInput}
              helperText={t("items.specifications.pasteHelper")}
            />
            <Button onClick={() => setPasteBarOpen(false)} sx={{ textTransform: "none", flexShrink: 0, minHeight: { xs: 44, sm: undefined } }}>
              {t("items.specifications.close")}
            </Button>
          </Stack>
        </Paper>
      )}

      {lookupsIncomplete && <Alert severity="warning" sx={{ mb: 2 }}>{t("items.specifications.lookupsIncomplete")}</Alert>}
      {error && <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 2 }}>{error}</Alert>}
      {notice && <Alert severity="success" onClose={() => setNotice(null)} sx={{ mb: 2 }}>{notice}</Alert>}

      <PendingBatchList
        title={t("items.specifications.pendingTitle", { count: pendingSpecs.length })}
        subtitle={t("items.specifications.pendingSubtitle", { count: pendingSpecs.length })}
        ariaLabel={t("items.specifications.pendingAriaLabel")}
        columns={pendingColumns}
        rows={pendingSpecs}
        getRowKey={(r, i) => `${r.testCode}-${r.parameterName}-${i}`}
        getRowLabel={(r) => (r.parameterName ? `${r.testCode} (${r.parameterName})` : r.testCode)}
        saving={savingBatch}
        error={batchError}
        onSave={saveSpecsBatch}
        onDiscard={() => { setPendingSpecs([]); setBatchError(null); }}
        onRemoveRow={(index) => { setPendingSpecs((prev) => prev.filter((_, i) => i !== index)); setBatchError(null); }}
      />

      {assignedTests.length === 0 ? (
        <Alert severity="warning" sx={{ py: 1, fontSize: 13 }}>
          <Trans i18nKey="items.specifications.noAssignedTests" ns="labConfig" components={{ bold: <strong /> }} />
        </Alert>
      ) : isPhone ? (
        <SpecPhoneCards
          specs={visibleSpecs}
          readOnly={effectiveReadOnly}
          workflowTypeByCode={workflowTypeByCode}
          testDefinitionByCode={testDefinitionByCode}
          hplcAnalyteById={hplcAnalyteById}
          icpElementById={icpElementById}
          approvedNaRecords={approvedNaRecords}
          getTestLabel={getTestLabel}
          emptyText={emptyText}
          onEdit={(spec, trigger) => { restoreFocusRef.current = trigger; setEditingSpec(spec); setDialogOpen(true); }}
          onRetire={(spec, trigger) => { restoreFocusRef.current = trigger; setReasonError(null); setPendingDelete(spec); }}
          onReinstate={(spec, trigger) => { restoreFocusRef.current = trigger; setReasonError(null); setPendingReinstate(spec); }}
        />
      ) : (
        <SpecDesktopTable
          specs={visibleSpecs}
          readOnly={effectiveReadOnly}
          workflowTypeByCode={workflowTypeByCode}
          testDefinitionByCode={testDefinitionByCode}
          hplcAnalyteById={hplcAnalyteById}
          icpElementById={icpElementById}
          approvedNaRecords={approvedNaRecords}
          getTestLabel={getTestLabel}
          emptyText={emptyText}
          onEdit={(spec, trigger) => { restoreFocusRef.current = trigger; setEditingSpec(spec); setDialogOpen(true); }}
          onRetire={(spec, trigger) => { restoreFocusRef.current = trigger; setReasonError(null); setPendingDelete(spec); }}
          onReinstate={(spec, trigger) => { restoreFocusRef.current = trigger; setReasonError(null); setPendingReinstate(spec); }}
        />
      )}

      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
        {t("itemsRecord.specsFooterNote")}
      </Typography>

      <ItemSpecDialogs
        item={item}
        specs={specs}
        workflowTypeByCode={workflowTypeByCode}
        testDefinitionByCode={testDefinitionByCode}
        dialogOpen={dialogOpen}
        editingSpec={editingSpec}
        copyOpen={copyOpen}
        pendingDelete={pendingDelete}
        pendingReinstate={pendingReinstate}
        deleting={deleting}
        reasonError={reasonError}
        pastePreviewCells={pastePreviewCells}
        pastePlan={pastePlan}
        onWizardDirtyChange={setWizardDirty}
        onCopyDirtyChange={setCopyDirty}
        onReasonDirtyChange={setReasonDirty}
        onCloseWizard={() => setDialogOpen(false)}
        onWizardSuccess={async () => { await loadSpecs(); onSpecsChanged?.(); }}
        onCloseCopy={() => setCopyOpen(false)}
        onSpecsCopied={() => { void loadSpecs().then(() => onSpecsChanged?.()); }}
        onCopyCompleted={(count) => { setError(null); setNotice(t("items.specifications.messages.copied", { count, itemName: item.name })); }}
        onCancelDelete={() => { if (!deleting) { setPendingDelete(null); setReasonError(null); restoreFocus(); } }}
        onConfirmDelete={handleDeleteConfirm}
        onCancelReinstate={() => { if (!deleting) { setPendingReinstate(null); setReasonError(null); restoreFocus(); } }}
        onConfirmReinstate={handleReinstateConfirm}
        onAcceptPaste={handleAcceptPaste}
        onCancelPaste={() => setPastePreviewCells(null)}
        onRestoreFocus={restoreFocus}
      />
      {gate.prompt}
    </Box>
  );
};
