import { useEffect, useMemo, useState, type ClipboardEvent as ReactClipboardEvent } from "react";
import type { TFunction } from "i18next";
import { parseClipboardTable } from "../../../components/entry/parseClipboardTable";
import type { PasteAcceptedRow } from "../../../components/entry/PastePreviewDialog";
import type { PendingBatchColumn } from "../../../components/entry/PendingBatchList";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { extractBatchSaveErrors } from "../../../utils/fieldErrors";
import { EMConfigService } from "./services/EMConfigService";
import type { EmDepartment, RoomTestConfig } from "./emConfigTypes";
import { buildEmRoomPastePlan, toCreateRoomPayload, toPendingEmRooms, type PendingEmRoom } from "./emRoomPaste";
import {
  buildEmRoomTestConfigPastePlan,
  toCreateRoomTestConfigPayload,
  toPendingEmTestConfigs,
  type PendingEmTestConfig
} from "./emRoomTestConfigPaste";

export type EmPasteMode = "rooms" | "configs";

export function getEmRoomPendingColumns(t: TFunction<"labConfig">): PendingBatchColumn<PendingEmRoom>[] {
  return [
    { key: "name", label: t("environmentalMonitoring.page.roomsColumns.name"), sx: { fontWeight: 600 }, render: (r) => r.name },
    { key: "departmentName", label: t("environmentalMonitoring.page.roomsColumns.department"), render: (r) => r.departmentName },
    { key: "gradeClassification", label: t("environmentalMonitoring.page.roomsColumns.grade"), render: (r) => t("environmentalMonitoring.grade", { grade: r.gradeClassification }) },
    { key: "kind", label: t("environmentalMonitoring.page.roomsColumns.type"), render: (r) => r.kind },
    { key: "parentRoomName", label: t("environmentalMonitoring.page.roomsColumns.sitsIn"), render: (r) => r.parentRoomName || "—" },
    { key: "frequencyLabelText", label: t("environmentalMonitoring.page.roomsColumns.frequency"), render: (r) => r.frequencyLabelText || t("environmentalMonitoring.page.sameAsDepartment") }
  ];
}

export function getEmConfigPendingColumns(t: TFunction<"labConfig">): PendingBatchColumn<PendingEmTestConfig>[] {
  return [
    { key: "roomLabel", label: t("environmentalMonitoring.page.configColumns.room"), sx: { fontWeight: 600 }, render: (r) => r.roomLabel },
    { key: "testTypeLabel", label: t("environmentalMonitoring.page.configColumns.testType"), render: (r) => r.testTypeLabel },
    { key: "testCode", label: t("environmentalMonitoring.page.configColumns.test"), sx: { fontFamily: monospaceFontFamily, fontWeight: 600 }, render: (r) => r.testCode },
    { key: "alertLimit", label: t("environmentalMonitoring.page.configColumns.alert"), sx: { fontVariantNumeric: "tabular-nums" }, render: (r) => r.alertLimit || "—" },
    { key: "actionLimit", label: t("environmentalMonitoring.page.configColumns.action"), sx: { fontVariantNumeric: "tabular-nums" }, render: (r) => r.actionLimit || "—" },
    { key: "specLimit", label: t("environmentalMonitoring.page.configColumns.spec"), sx: { fontVariantNumeric: "tabular-nums" }, render: (r) => r.specLimit || "—" },
    { key: "unit", label: t("environmentalMonitoring.page.configColumns.unit"), render: (r) => r.unit || "—" }
  ];
}

interface UseEmPasteOptions {
  departments: EmDepartment[];
  configsByRoom: Record<number, RoomTestConfig[]>;
  testOptions: TestDefinitionOption[];
  anyModalOpen: boolean;
  onMessage: (message: { text: string; ok: boolean }) => void;
  refreshParents: () => Promise<EmDepartment[] | null>;
  reloadPlaces: (roomIds: number[]) => Promise<void>;
}

export function useEmPaste({
  departments,
  configsByRoom,
  testOptions,
  anyModalOpen,
  onMessage,
  refreshParents,
  reloadPlaces
}: UseEmPasteOptions) {
  const { t } = useTranslation("labConfig");
  const [pasteMode, setPasteMode] = useState<EmPasteMode | null>(null);
  const [pastePreview, setPastePreview] = useState<{ mode: EmPasteMode; cells: string[][] } | null>(null);
  const [pendingRooms, setPendingRooms] = useState<PendingEmRoom[]>([]);
  const [savingRooms, setSavingRooms] = useState(false);
  const [roomsBatchError, setRoomsBatchError] = useState<string | null>(null);
  const [pendingConfigs, setPendingConfigs] = useState<PendingEmTestConfig[]>([]);
  const [savingConfigs, setSavingConfigs] = useState(false);
  const [configsBatchError, setConfigsBatchError] = useState<string | null>(null);

  const discardRoomsGuard = useDiscardGuard(pendingRooms.length > 0 && !savingRooms, () => {
    setPendingRooms([]);
    setRoomsBatchError(null);
  });
  const discardConfigsGuard = useDiscardGuard(pendingConfigs.length > 0 && !savingConfigs, () => {
    setPendingConfigs([]);
    setConfigsBatchError(null);
  });

  const roomPastePlan = useMemo(() => buildEmRoomPastePlan({ departments }), [departments]);
  const configPastePlan = useMemo(
    () => buildEmRoomTestConfigPastePlan({ departments, configsByRoom, testOptions }),
    [departments, configsByRoom, testOptions]
  );

  // Ignore document paste while any modal or the paste preview dialog is open.
  useEffect(() => {
    if (anyModalOpen || pastePreview !== null || pasteMode === null) return;
    const handleDocumentPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      const table = parseClipboardTable(e.clipboardData?.getData("text/plain") ?? "");
      if (table.length === 0) return;
      e.preventDefault();
      setPastePreview({ mode: pasteMode, cells: table });
    };
    document.addEventListener("paste", handleDocumentPaste);
    return () => document.removeEventListener("paste", handleDocumentPaste);
  }, [anyModalOpen, pastePreview, pasteMode]);

  const handlePasteInput = (e: ReactClipboardEvent<HTMLElement>) => {
    if (!pasteMode) return;
    const table = parseClipboardTable(e.clipboardData.getData("text/plain"));
    if (table.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    setPastePreview({ mode: pasteMode, cells: table });
  };

  const handleAcceptPaste = (rows: PasteAcceptedRow[]) => {
    if (!pastePreview) return;
    if (pastePreview.mode === "rooms") {
      setPendingRooms(toPendingEmRooms(rows, departments));
      setRoomsBatchError(null);
    } else {
      setPendingConfigs(toPendingEmTestConfigs(rows, departments, testOptions));
      setConfigsBatchError(null);
    }
    setPastePreview(null);
    setPasteMode(null);
  };

  const saveRoomsBatch = async () => {
    if (pendingRooms.length === 0) return;
    setSavingRooms(true);
    setRoomsBatchError(null);
    try {
      const created = await EMConfigService.createRoomsBatch(pendingRooms.map(toCreateRoomPayload));
      const count = pendingRooms.length;
      setPendingRooms([]);
      onMessage({ text: t("environmentalMonitoring.page.roomsAdded", { rooms: t("environmentalMonitoring.roomCount", { count }) }), ok: true });
      await refreshParents();
      if (Array.isArray(created) && created.length > 0) await reloadPlaces(created.map((r) => r.id));
    } catch (e: unknown) {
      const { summary, rowErrors } = extractBatchSaveErrors(e, t("environmentalMonitoring.page.roomsBatchError"));
      if (rowErrors) setPendingRooms((prev) => prev.map((row, idx) => ({ ...row, errors: rowErrors[idx] })));
      setRoomsBatchError(summary);
    } finally {
      setSavingRooms(false);
    }
  };

  const saveConfigsBatch = async () => {
    if (pendingConfigs.length === 0) return;
    setSavingConfigs(true);
    setConfigsBatchError(null);
    try {
      const touchedRoomIds = Array.from(new Set(pendingConfigs.map((c) => c.roomId)));
      await EMConfigService.createRoomTestConfigurationsBatch(pendingConfigs.map(toCreateRoomTestConfigPayload));
      const count = pendingConfigs.length;
      setPendingConfigs([]);
      onMessage({ text: t("environmentalMonitoring.page.configsAdded", { configs: t("environmentalMonitoring.configCount", { count }) }), ok: true });
      await reloadPlaces(touchedRoomIds);
    } catch (e: unknown) {
      const { summary, rowErrors } = extractBatchSaveErrors(e, t("environmentalMonitoring.page.configsBatchError"));
      if (rowErrors) setPendingConfigs((prev) => prev.map((row, idx) => ({ ...row, errors: rowErrors[idx] })));
      setConfigsBatchError(summary);
    } finally {
      setSavingConfigs(false);
    }
  };

  return {
    pasteMode,
    setPasteMode,
    pastePreview,
    setPastePreview,
    roomPastePlan,
    configPastePlan,
    pendingRooms,
    setPendingRooms,
    savingRooms,
    roomsBatchError,
    setRoomsBatchError,
    pendingConfigs,
    setPendingConfigs,
    savingConfigs,
    configsBatchError,
    setConfigsBatchError,
    requestDiscardRooms: discardRoomsGuard.requestClose,
    discardRoomsConfirmation: discardRoomsGuard.confirmation,
    requestDiscardConfigs: discardConfigsGuard.requestClose,
    discardConfigsConfirmation: discardConfigsGuard.confirmation,
    handlePasteInput,
    handleAcceptPaste,
    saveRoomsBatch,
    saveConfigsBatch
  };
}
