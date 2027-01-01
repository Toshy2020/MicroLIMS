import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "../../../../i18n";
import { getMySections, type LaboratorySection } from "../../../../services/laboratorySectionService";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { MaterialCategoryService, type MaterialCategory } from "../services/MaterialCategoryService";
import { MaterialMasterService, type MaterialMasterEntry } from "../services/MaterialMasterService";

export type MaterialListFailure = "mySections" | "categories";

// A list that failed to load is named, and what was loaded before stays on screen.
export function useMaterialLists() {
  const { t } = useTranslation("masterData");
  const [entries, setEntries] = useState<MaterialMasterEntry[] | null>(null);
  const [mySections, setMySections] = useState<LaboratorySection[]>([]);
  const [materialCategories, setMaterialCategories] = useState<MaterialCategory[]>([]);
  const [failures, setFailures] = useState<MaterialListFailure[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    setLoading(true);
    setError(null);
    const failed: MaterialListFailure[] = [];
    const optional = async <T,>(name: MaterialListFailure, request: Promise<T[]>, apply: (rows: T[]) => void) => {
      try {
        const rows = await request;
        if (!signal.aborted) apply(Array.isArray(rows) ? rows : []);
      } catch {
        failed.push(name);
      }
    };
    const main = async () => {
      try {
        const rows = await MaterialMasterService.getAll(undefined, undefined, signal);
        if (!signal.aborted) setEntries(Array.isArray(rows) ? rows : []);
      } catch (err: unknown) {
        if (!signal.aborted) setError(getErrorMessage(err, t("materialMaster.loadError")));
      }
    };
    await Promise.all([
      main(),
      optional("mySections", getMySections(signal), setMySections),
      optional("categories", MaterialCategoryService.getAll(undefined, undefined, signal), setMaterialCategories)
    ]);
    if (signal.aborted) return;
    setFailures(failed);
    setLoading(false);
  }, [t]);

  useEffect(() => {
    void reload();
    return () => abortRef.current?.abort();
  }, [reload]);

  return { entries, mySections, materialCategories, failures, loading, error, reload };
}
