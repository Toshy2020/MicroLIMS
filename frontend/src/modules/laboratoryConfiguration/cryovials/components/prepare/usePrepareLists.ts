import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "../../../../../i18n";
import { useLoadFailures } from "../../../../../hooks/useLoadFailures";
import { masterDataOptions } from "../../../../../services/masterDataOptions";
import { MaterialService } from "../../../../inventory/materials/services/MaterialService";
import { EquipmentInventoryService } from "../../../../inventory/equipment/services/EquipmentInventoryService";
import type { EquipmentItem } from "../../../../inventory/equipment/types/equipmentTypes";
import type { MaterialItem } from "../../../../inventory/materials/types/materialTypes";

export interface ReleasedMediaOption {
  id: number;
  lotNumber: string;
  material?: { materialName?: string } | null;
  mediaType?: { class?: string } | null;
}
export interface IncubatorOption {
  id: number;
  name: string;
  code: string;
}

// The four lists of the prepare window. A list that failed is named and can be
// loaded again; answers of a closed window or an earlier load are ignored.
export function usePrepareLists(open: boolean) {
  const { t } = useTranslation("labConfig");
  const [materials, setMaterials] = useState<MaterialItem[]>([]);
  const [media, setMedia] = useState<ReleasedMediaOption[]>([]);
  const [incubators, setIncubators] = useState<IncubatorOption[]>([]);
  const [equipment, setEquipment] = useState<EquipmentItem[]>([]);
  const [equipmentLoading, setEquipmentLoading] = useState(false);
  const [equipmentFailed, setEquipmentFailed] = useState(false);
  const { failed, fail, reset } = useLoadFailures();
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    reset();
    setEquipmentFailed(false);
    setEquipmentLoading(true);
    const into = <T,>(request: Promise<T[]>, set: (rows: T[]) => void, name: string, onFail?: () => void) =>
      request.then(
        (rows) => { if (!signal.aborted) set(rows ?? []); },
        () => {
          if (signal.aborted) return;
          onFail?.();
          fail(name, () => set([]))();
        }
      );
    void into(MaterialService.getAll("LyophilizedMicroorganism", signal), setMaterials, t("cryovials.prepare.lists.stock"));
    void into(masterDataOptions.getReleasedMedia(undefined, undefined, signal), setMedia, t("cryovials.prepare.lists.media"));
    void into(masterDataOptions.getEquipment("Incubator", signal), setIncubators, t("cryovials.prepare.lists.incubators"));
    void into(EquipmentInventoryService.getAll(signal), setEquipment, t("cryovials.prepare.lists.storage"), () => setEquipmentFailed(true))
      .finally(() => { if (!signal.aborted) setEquipmentLoading(false); });
  }, [t, reset, fail]);

  useEffect(() => {
    if (open) load();
    return () => abortRef.current?.abort();
  }, [open, load]);

  return { materials, media, incubators, equipment, equipmentLoading, equipmentFailed, failed, reload: load };
}
