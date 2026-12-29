import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { useTranslation } from "../../../../i18n";
import { getMySections, type LaboratorySection } from "../../../../services/laboratorySectionService";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { EquipmentInventoryService } from "../../../inventory/equipment/services/EquipmentInventoryService";
import type { EquipmentItem } from "../../../inventory/equipment/types/equipmentTypes";
import {
  EquipmentConfigurationService,
  type ConfiguredEquipmentSummary
} from "../services/EquipmentConfigurationService";

export function useEquipmentSettingsData() {
  const { t } = useTranslation("masterData");
  const [summaryList, setSummaryList] = useState<ConfiguredEquipmentSummary[] | null>(null);
  const [inventoryList, setInventoryList] = useState<EquipmentItem[] | null>(null);
  const [mySections, setMySections] = useState<LaboratorySection[] | null>(null);
  const [dataSystemRequiredTypes, setDataSystemRequiredTypes] = useState<string[] | null>(null);
  const [outageSources, setOutageSources] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rulesError, setRulesError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setLoadError(null);
    setRulesError(null);
    setOutageSources([]);
    const outages: string[] = [];

    let invFailed = false;
    let secFailed = false;
    let rulesFailed = false;

    try {
      const [summaryData, invData, secData, rulesData] = await Promise.all([
        EquipmentConfigurationService.getConfiguredSummary(controller.signal),
        EquipmentInventoryService.getAll(controller.signal).catch((err: unknown) => {
          if (controller.signal.aborted || axios.isCancel(err)) return null;
          invFailed = true;
          const fallback = t("equipmentSettings.outageInventory");
          const detail = err instanceof Error && err.message ? `${fallback}: ${err.message}` : getErrorMessage(err, "");
          outages.push(detail && detail !== fallback ? (detail.startsWith(fallback) ? detail : `${fallback}: ${detail}`) : fallback);
          return null;
        }),
        getMySections(controller.signal).catch((err: unknown) => {
          if (controller.signal.aborted || axios.isCancel(err)) return null;
          secFailed = true;
          outages.push(t("equipmentSettings.outageSections"));
          return null;
        }),
        EquipmentConfigurationService.getEquipmentRules(controller.signal).catch((err: unknown) => {
          if (controller.signal.aborted || axios.isCancel(err)) return null;
          rulesFailed = true;
          outages.push(t("equipmentSettings.outageRules"));
          return null;
        })
      ]);

      if (controller.signal.aborted) return;
      setSummaryList(Array.isArray(summaryData) ? summaryData : []);
      if (invData !== null) {
        setInventoryList(Array.isArray(invData) ? invData : []);
      } else if (invFailed) {
        // Keep previous data on refresh failure; null only when never loaded.
        setInventoryList((prev) => prev);
      }
      if (secData !== null) {
        setMySections(Array.isArray(secData) ? secData : []);
      } else if (secFailed) {
        setMySections((prev) => prev);
      }
      if (rulesData !== null) {
        setDataSystemRequiredTypes(rulesData.dataSystemRequiredTypes);
        setRulesError(null);
      } else if (rulesFailed) {
        setDataSystemRequiredTypes((prev) => prev);
        setRulesError(t("equipmentSettings.rulesLoadError"));
      }
      setOutageSources(outages);
    } catch (err: unknown) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      // Keep earlier summary rows if a refresh fails.
      setLoadError(getErrorMessage(err, t("equipmentSettings.loadError")));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadData();
    return () => abortRef.current?.abort();
  }, [loadData]);

  return {
    summaryList,
    inventoryList,
    mySections,
    dataSystemRequiredTypes,
    rulesLoaded: dataSystemRequiredTypes !== null,
    rulesError,
    outageSources,
    loading,
    loadError,
    loadData
  };
}
