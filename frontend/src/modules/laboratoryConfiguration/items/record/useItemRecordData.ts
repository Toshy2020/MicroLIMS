import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { useTranslation } from "../../../../i18n";
import {
  ItemPreparationConfigurationService,
  type ItemPreparationConfiguration
} from "../../../testPreparation/services/ItemPreparationConfigurationService";
import { apiErrorMessage } from "../itemRegisterHelpers";
import { ItemDocumentService, type ItemDocumentDto } from "../services/ItemDocumentService";
import { ItemService, type Item } from "../services/ItemService";
import { NotApplicableTestService, type NotApplicableTestDto } from "../services/NotApplicableTestService";

export function useItemRecordData(id: number) {
  const { t } = useTranslation("labConfig");
  const [items, setItems] = useState<Item[] | null>(null);
  const [documents, setDocuments] = useState<ItemDocumentDto[]>([]);
  const [docsError, setDocsError] = useState(false);
  const [prepConfig, setPrepConfig] = useState<ItemPreparationConfiguration | null>(null);
  const [prepError, setPrepError] = useState(false);
  const [naRecords, setNaRecords] = useState<NotApplicableTestDto[]>([]);
  const [naError, setNaError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const activeIdRef = useRef(id);
  activeIdRef.current = id;
  const abortRef = useRef<AbortController | null>(null);

  const loadAll = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = id;
    setLoading(true);
    setLoadError(null);

    try {
      const [allItems, docs, prep, na] = await Promise.all([
        ItemService.getAll(controller.signal),
        ItemDocumentService.getDocumentsForItem(reqId).catch(() => null),
        ItemPreparationConfigurationService.get(reqId).catch(() => undefined),
        NotApplicableTestService.listForItem(reqId).catch(() => null)
      ]);
      if (controller.signal.aborted || activeIdRef.current !== reqId) return;
      setItems(allItems);
      if (docs !== null) {
        setDocuments(docs);
        setDocsError(false);
      } else {
        setDocsError(true);
      }
      if (prep !== undefined) {
        setPrepConfig(prep);
        setPrepError(false);
      } else {
        setPrepError(true);
      }
      if (na !== null) {
        setNaRecords(na);
        setNaError(false);
      } else {
        setNaError(true);
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || axios.isCancel(err) || activeIdRef.current !== reqId) return;
      setLoadError(apiErrorMessage(err, t("itemsRecord.loadError")));
    } finally {
      if (!controller.signal.aborted && activeIdRef.current === reqId) setLoading(false);
    }
  }, [id, t]);

  const reloadDocuments = useCallback(async () => {
    const reqId = id;
    try {
      const docs = await ItemDocumentService.getDocumentsForItem(reqId);
      if (activeIdRef.current !== reqId) return;
      setDocuments(docs);
      setDocsError(false);
    } catch {
      if (activeIdRef.current === reqId) setDocsError(true);
    }
  }, [id]);

  const reloadPrep = useCallback(async () => {
    const reqId = id;
    try {
      const prep = await ItemPreparationConfigurationService.get(reqId);
      if (activeIdRef.current !== reqId) return;
      setPrepConfig(prep);
      setPrepError(false);
    } catch {
      if (activeIdRef.current === reqId) setPrepError(true);
    }
  }, [id]);

  const reloadNa = useCallback(async () => {
    const reqId = id;
    try {
      const na = await NotApplicableTestService.listForItem(reqId);
      if (activeIdRef.current !== reqId) return;
      setNaRecords(na);
      setNaError(false);
    } catch {
      if (activeIdRef.current === reqId) setNaError(true);
    }
  }, [id]);

  useEffect(() => {
    void loadAll();
    return () => abortRef.current?.abort();
  }, [loadAll]);

  const outageSources: string[] = [];
  if (docsError) outageSources.push(t("itemsRecord.outageDocuments"));
  if (prepError) outageSources.push(t("itemsRecord.outagePreparation"));
  if (naError) outageSources.push(t("itemsRecord.outageNotApplicable"));

  return {
    items,
    documents,
    docsError,
    prepConfig,
    prepError,
    naRecords,
    naError,
    outageSources,
    loading,
    loadError,
    loadAll,
    reloadDocuments,
    reloadPrep,
    reloadNa
  };
}
