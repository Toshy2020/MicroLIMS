import { useEffect, useMemo, useState, type ClipboardEvent as ReactClipboardEvent } from "react";
import { parseClipboardTable } from "../../../components/entry/parseClipboardTable";
import type { PasteAcceptedRow } from "../../../components/entry/PastePreviewDialog";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import { useTranslation } from "../../../i18n";
import { extractBatchSaveErrors } from "../../../utils/fieldErrors";
import { WaterConfigService } from "./services/WaterConfigService";
import type { SamplingPoint, WaterDept } from "./waterConfigTypes";
import {
  buildWaterSamplingPointPastePlan,
  toCreateWaterSamplingPointPayload,
  toPendingWaterPoints,
  type PendingWaterPoint
} from "./waterSamplingPointPaste";

interface UseWaterPasteOptions {
  departments: WaterDept[];
  allPoints: SamplingPoint[];
  options: TestDefinitionOption[];
  anyModalOpen: boolean;
  onMessage: (message: { text: string; ok: boolean }) => void;
  refreshParents: () => Promise<WaterDept[] | null>;
  reloadPlaces: (pointIds: number[]) => Promise<void>;
}

export function useWaterPaste({
  departments,
  allPoints,
  options,
  anyModalOpen,
  onMessage,
  refreshParents,
  reloadPlaces
}: UseWaterPasteOptions) {
  const { t } = useTranslation("labConfig");
  const [pasteBarOpen, setPasteBarOpen] = useState(false);
  const [pasteCells, setPasteCells] = useState<string[][] | null>(null);
  const [pendingPoints, setPendingPoints] = useState<PendingWaterPoint[]>([]);
  const [savingBatch, setSavingBatch] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);

  const discardPendingGuard = useDiscardGuard(pendingPoints.length > 0 && !savingBatch, () => {
    setPendingPoints([]);
    setBatchError(null);
  });

  const pastePlan = useMemo(
    () => buildWaterSamplingPointPastePlan({ departments, existingPoints: allPoints, testOptions: options }),
    [departments, allPoints, options]
  );

  // Ignore document paste while any modal or the paste preview dialog is open.
  useEffect(() => {
    if (anyModalOpen || pasteCells !== null || departments.length === 0) return;
    const handleDocumentPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const table = parseClipboardTable(text);
      if (table.length === 0) return;
      e.preventDefault();
      setPasteCells(table);
    };
    document.addEventListener("paste", handleDocumentPaste);
    return () => document.removeEventListener("paste", handleDocumentPaste);
  }, [anyModalOpen, pasteCells, departments.length]);

  const handlePasteInput = (e: ReactClipboardEvent<HTMLElement>) => {
    const table = parseClipboardTable(e.clipboardData.getData("text/plain"));
    if (table.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    setPasteCells(table);
  };

  const handleAcceptPaste = (rows: PasteAcceptedRow[]) => {
    setPendingPoints(toPendingWaterPoints(rows, departments, options));
    setBatchError(null);
    setPasteCells(null);
    setPasteBarOpen(false);
  };

  const saveBatch = async () => {
    if (pendingPoints.length === 0) return;
    setSavingBatch(true);
    setBatchError(null);
    try {
      const payload = pendingPoints.map(toCreateWaterSamplingPointPayload);
      const created = await WaterConfigService.createSamplingPointsBatch(payload);
      const count = pendingPoints.length;
      setPendingPoints([]);
      onMessage({ text: t("water.page.addedLocations", { locations: t("water.sampleLocationCount", { count }) }), ok: true });
      await refreshParents();
      if (Array.isArray(created) && created.length > 0) {
        await reloadPlaces(created.map((p) => p.id));
      }
    } catch (e: unknown) {
      const { summary, rowErrors } = extractBatchSaveErrors(e, t("water.page.batchError"));
      if (rowErrors) {
        setPendingPoints((prev) => prev.map((row, idx) => ({ ...row, errors: rowErrors[idx] })));
      }
      setBatchError(summary);
    } finally {
      setSavingBatch(false);
    }
  };

  return {
    pasteBarOpen,
    setPasteBarOpen,
    pasteCells,
    setPasteCells,
    pastePlan,
    pendingPoints,
    setPendingPoints,
    savingBatch,
    batchError,
    setBatchError,
    requestDiscardPending: discardPendingGuard.requestClose,
    discardPendingConfirmation: discardPendingGuard.confirmation,
    handlePasteInput,
    handleAcceptPaste,
    saveBatch
  };
}
