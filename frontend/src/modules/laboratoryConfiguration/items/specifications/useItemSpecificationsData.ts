import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "../../../../i18n";
import { masterDataOptions } from "../../../../services/masterDataOptions";
import { HplcMethodService } from "../../masterDataSimple/services/HplcMethodService";
import { SpecificationService, type SpecificationDto } from "../../specifications/services/SpecificationService";
import type { Item } from "../services/ItemService";
import type { TestDefinitionSummary } from "../specWizard/SpecificationWizard";

export function useItemSpecificationsData(item: Item) {
  const { t } = useTranslation("labConfig");
  const [specs, setSpecs] = useState<SpecificationDto[]>([]);
  const [hasLoadedSpecs, setHasLoadedSpecs] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [workflowTypeByCode, setWorkflowTypeByCode] = useState<Record<string, string>>({});
  const [testDefinitionByCode, setTestDefinitionByCode] = useState<Record<string, TestDefinitionSummary>>({});
  const [hplcAnalyteById, setHplcAnalyteById] = useState<Record<number, { name: string }>>({});
  const [icpElementById, setIcpElementById] = useState<Record<number, { symbol: string }>>({});
  const [lookupsIncomplete, setLookupsIncomplete] = useState(false);

  const reqCounterRef = useRef(0);
  const activeItemIdRef = useRef(item.id);
  activeItemIdRef.current = item.id;

  useEffect(() => {
    let active = true;
    masterDataOptions
      .getTestDefinitions()
      .then(async (defs: TestDefinitionSummary[]) => {
        if (!active) return;
        const byCode: Record<string, TestDefinitionSummary> = {};
        const hplcMethodIds: number[] = [];
        for (const d of defs) {
          byCode[d.code] = d;
          if ((d.workflowType === "HplcMethodAssay" || d.equationType === "HplcMethodAssay") && d.hplcMethodId) {
            hplcMethodIds.push(d.hplcMethodId);
          }
        }
        setTestDefinitionByCode(byCode);
        setWorkflowTypeByCode(Object.fromEntries(defs.map((d) => [d.code, d.workflowType])));

        const uniqueHplcMethodIds = Array.from(new Set(hplcMethodIds));
        if (uniqueHplcMethodIds.length > 0) {
          const hMap: Record<number, { name: string }> = {};
          await Promise.all(
            uniqueHplcMethodIds.map((mId) =>
              HplcMethodService.getById(mId)
                .then((method) => {
                  for (const a of method.analytes ?? []) {
                    hMap[a.id] = { name: a.name };
                  }
                })
                .catch(() => {
                  if (active) setLookupsIncomplete(true);
                })
            )
          );
          if (active) setHplcAnalyteById(hMap);
        }

        const iMap: Record<number, { symbol: string }> = {};
        for (const d of defs) {
          for (const el of d.icpElements ?? []) {
            iMap[el.id] = { symbol: el.symbol };
          }
        }
        if (active) setIcpElementById(iMap);
      })
      .catch(() => {
        if (active) setLookupsIncomplete(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadSpecs = useCallback(async () => {
    if (!item?.id) return;
    const reqId = ++reqCounterRef.current;
    const targetItemId = item.id;
    setLoading(true);
    try {
      const data = await SpecificationService.getForItem(targetItemId);
      if (reqId !== reqCounterRef.current || activeItemIdRef.current !== targetItemId) return;
      if (Array.isArray(data)) {
        setSpecs(data);
        setHasLoadedSpecs(true);
        setLoadError(null);
      } else {
        setLoadError(t("itemsSpecs.loadError"));
      }
    } catch (err: unknown) {
      if (reqId !== reqCounterRef.current || activeItemIdRef.current !== targetItemId) return;
      const msg = (err as { response?: { data?: { message?: string } } } | null | undefined)?.response?.data?.message;
      setLoadError(msg || t("itemsSpecs.loadError"));
    } finally {
      if (reqId === reqCounterRef.current && activeItemIdRef.current === targetItemId) {
        setLoading(false);
      }
    }
  }, [item?.id, t]);

  useEffect(() => {
    // Only reset and reload when switching to a different item, never when item metadata refreshes.
    setSpecs([]);
    setHasLoadedSpecs(false);
    setLoadError(null);
    void loadSpecs();
    return () => {
      reqCounterRef.current += 1;
    };
  }, [item.id, loadSpecs]);

  return {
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
  };
}
