import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchAllPages } from "../../../services/fetchAllPages";
import { laboratorySectionService, type LaboratorySection } from "../../../services/laboratorySectionService";
import { ReceiveService } from "../services/ReceiveService";
import type { SampleRecord } from "../types/receivingTypes";
import { buildSectionMap, RECEIVING_PILOT_CATEGORIES, type ReceivingPilotCategory } from "./pilotHelpers";

export interface PilotRegisterData {
  samples: SampleRecord[] | null;
  sections: LaboratorySection[];
  sectionMap: Map<number, LaboratorySection>;
  failedCategories: ReceivingPilotCategory[];
  sectionsFailed: boolean;
  /** True only when the initial load failed for all 3 categories (no prior confirmed rows). */
  allCategoriesFailed: boolean;
  /** True when a refresh failed for all 3 categories after a prior good load; last rows stay visible. */
  refreshFailed: boolean;
  lastLoadedAtUtc: string | null;
  loading: boolean;
  reload: () => void;
}

export function usePilotRegisterData(): PilotRegisterData {
  const [samples, setSamples] = useState<SampleRecord[] | null>(null);
  const [sections, setSections] = useState<LaboratorySection[]>([]);
  const [failedCategories, setFailedCategories] = useState<ReceivingPilotCategory[]>([]);
  const [sectionsFailed, setSectionsFailed] = useState(false);
  const [allCategoriesFailed, setAllCategoriesFailed] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [lastLoadedAtUtc, setLastLoadedAtUtc] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const hasLoadedOnceRef = useRef(false);
  const requestIdRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++requestIdRef.current;

    setLoading(true);

    const categoryTasks = RECEIVING_PILOT_CATEGORIES.map((category) =>
      fetchAllPages((page, pageSize) =>
        ReceiveService.getRecordsPaged({ category, page, pageSize }, controller.signal)
      )
    );
    const sectionsTask = laboratorySectionService.getSections(controller.signal);

    const [catResults, secResult] = await Promise.all([
      Promise.allSettled(categoryTasks),
      Promise.allSettled([sectionsTask])
    ]);

    if (controller.signal.aborted || requestIdRef.current !== requestId) {
      return;
    }

    const merged: SampleRecord[] = [];
    const nextFailedCategories: ReceivingPilotCategory[] = [];
    let succeededCount = 0;

    catResults.forEach((res, idx) => {
      const category = RECEIVING_PILOT_CATEGORIES[idx];
      if (res.status === "fulfilled") {
        succeededCount += 1;
        merged.push(...res.value);
      } else {
        nextFailedCategories.push(category);
      }
    });

    const secOutcome = secResult[0];
    if (secOutcome.status === "fulfilled") {
      setSections(secOutcome.value);
      setSectionsFailed(false);
    } else {
      setSectionsFailed(true);
    }

    if (succeededCount === 0) {
      if (hasLoadedOnceRef.current) {
        // Keep the last confirmed rows; surface one refresh-failed banner with Retry.
        setRefreshFailed(true);
        setAllCategoriesFailed(false);
        setFailedCategories([]);
      } else {
        // Initial load failed completely: one LoadErrorAlert, no outage banner beside it.
        setSamples(null);
        setAllCategoriesFailed(true);
        setRefreshFailed(false);
        setFailedCategories([]);
      }
    } else {
      merged.sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
      hasLoadedOnceRef.current = true;
      setSamples(merged);
      setLastLoadedAtUtc(new Date().toISOString());
      setFailedCategories(nextFailedCategories);
      setAllCategoriesFailed(false);
      setRefreshFailed(false);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
    return () => {
      controllerRef.current?.abort();
    };
  }, [load]);

  const sectionMap = useMemo(() => buildSectionMap(sections), [sections]);

  return {
    samples,
    sections,
    sectionMap,
    failedCategories,
    sectionsFailed,
    allCategoriesFailed,
    refreshFailed,
    lastLoadedAtUtc,
    loading,
    reload: () => {
      void load();
    }
  };
}
