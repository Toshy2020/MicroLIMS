import { useCallback, useEffect, useState } from "react";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { publicApiService, type Customer } from "../../../services/publicApiService";
import type { ReceivingMasterData, SampleCategoryKey } from "../types/receivingTypes";
import { RECEIVING_CATEGORIES } from "../constants/receivingConstants";
import { isItemType } from "./model";

export interface MasterData extends ReceivingMasterData {
  customers: Customer[];
}

const EMPTY: MasterData = {
  items: [], waterPoints: [], waterDepartments: [], departments: [], machines: [],
  causes: [], samplers: [], productionStages: [], customers: []
};

type ListKey = "items" | "waterDepartments" | "departments" | "machines" | "causes" | "samplers" | "productionStages" | "customers";

function loaders(category: SampleCategoryKey, signal: AbortSignal): Array<[ListKey, () => Promise<unknown>]> {
  const lists: Array<[ListKey, () => Promise<unknown>]> = [
    ["causes", () => masterDataOptions.getCausesOfTesting(signal)],
    ["samplers", () => masterDataOptions.getSamplers(signal)]
  ];
  const apiCategory = RECEIVING_CATEGORIES.find((c) => c.key === category)?.apiCategory;
  if (isItemType(category) && apiCategory) {
    lists.push(["items", () => masterDataOptions.getItems(apiCategory)]);
    lists.push(["customers", () => publicApiService.activeCustomers(signal)]);
  }
  if (category === "product") lists.push(["productionStages", () => masterDataOptions.getProductionStages(signal)]);
  if (category === "water") lists.push(["waterDepartments", () => masterDataOptions.getWaterDepartments()]);
  if (category === "em") lists.push(["departments", () => masterDataOptions.getDepartments()]);
  if (category === "ac") {
    lists.push(["items", () => masterDataOptions.getItems("FinishedProduct")]);
    lists.push(["machines", () => masterDataOptions.getMachines()]);
  }
  return lists;
}

// The lists one sample type needs. A list that fails is reported so Save can be held back;
// what was typed is not touched, and reload asks again.
export function useMasterData(category: SampleCategoryKey) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; data: MasterData; failed: boolean; loading: boolean }>({
    key: "", data: EMPTY, failed: false, loading: true
  });
  const key = `${category}:${attempt}`;

  useEffect(() => {
    const controller = new AbortController();
    setState({ key, data: EMPTY, failed: false, loading: true });
    const requests = loaders(category, controller.signal).map(([name, load]) =>
      load().then((rows) => {
        if (!controller.signal.aborted)
          setState((prev) => ({ ...prev, data: { ...prev.data, [name]: rows ?? [] } }));
      })
    );
    Promise.allSettled(requests).then((results) => {
      if (!controller.signal.aborted)
        setState((prev) => ({ ...prev, loading: false, failed: results.some((r) => r.status === "rejected") }));
    });
    return () => controller.abort();
  }, [category, key]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const current = state.key === key;
  return {
    data: current ? state.data : EMPTY,
    loading: !current || state.loading,
    failed: current && state.failed,
    reload
  };
}
