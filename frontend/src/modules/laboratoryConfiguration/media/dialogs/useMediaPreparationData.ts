import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "../../../../i18n";
import { useLoadFailures } from "../../../../hooks/useLoadFailures";
import { masterDataOptions } from "../../../../services/masterDataOptions";
import type { InstrumentEquipmentOption } from "../../../../services/instrumentService";
import { MaterialService } from "../../../inventory/materials/services/MaterialService";
import type { MaterialItem } from "../../../inventory/materials/types/materialTypes";
import {
  EquipmentConfigurationService,
  type AutoclaveProgram,
  type EquipmentResponse
} from "../../masterDataSimple/services/EquipmentConfigurationService";
import type { UsableSolution } from "../components/MediaAdditivesSection";
import { MediaPreparationService } from "../services/MediaPreparationService";

/**
 * Loads all lookup lists required by MediaPreparationDialog.
 * Every list failure (materials, autoclaves, balances, pH meters, stock lots,
 * prepared solutions, autoclave programs) is surfaced with Retry — never silently empty.
 */
export function useMediaPreparationData(open: boolean, selectedMaterialId: number | "" | undefined) {
  const { t } = useTranslation("labConfig");
  const [autoclaves, setAutoclaves] = useState<EquipmentResponse[]>([]);
  const [balanceOptions, setBalanceOptions] = useState<InstrumentEquipmentOption[]>([]);
  const [phMeterOptions, setPhMeterOptions] = useState<InstrumentEquipmentOption[]>([]);
  const [dehydratedMedia, setDehydratedMedia] = useState<MaterialItem[]>([]);
  const [allStock, setAllStock] = useState<MaterialItem[]>([]);
  const [solutions, setSolutions] = useState<UsableSolution[]>([]);
  const [autoclavePrograms, setAutoclavePrograms] = useState<AutoclaveProgram[]>([]);
  const [programsFailed, setProgramsFailed] = useState(false);
  const [programsEquipmentId, setProgramsEquipmentId] = useState<number | null>(null);
  const { failed: failedLists, fail, reset: resetFailures } = useLoadFailures();

  const usableStock = dehydratedMedia.filter((m) => m.status === "InStock");
  const selectedMaterial = usableStock.find((m) => m.id === selectedMaterialId);
  const sectionId: number | undefined = selectedMaterial?.sectionId;

  // One reading of the lists at a time: a new one (or closing the window) cancels the one before, and an answer
  // that still arrives is ignored.
  const coreAbortRef = useRef<AbortController | null>(null);
  const solutionsAbortRef = useRef<AbortController | null>(null);

  const read = useCallback(
    <T,>(request: Promise<T[]>, apply: (list: T[]) => void, name: string, signal: AbortSignal) => {
      request
        .then((list) => {
          if (!signal.aborted) apply(Array.isArray(list) ? list : []);
        })
        .catch(() => {
          if (!signal.aborted) fail(name, () => apply([]))();
        });
    },
    [fail]
  );

  const loadCoreLists = useCallback(() => {
    coreAbortRef.current?.abort();
    const controller = new AbortController();
    coreAbortRef.current = controller;
    const { signal } = controller;
    resetFailures();
    read<EquipmentResponse>(
      masterDataOptions.getEquipment("Autoclave", signal), setAutoclaves,
      t("media.preparationErrors.autoclaves"), signal
    );
    read<InstrumentEquipmentOption>(
      masterDataOptions.getEquipment("Balance", signal), setBalanceOptions,
      t("media.preparationErrors.balancesLoadFailed"), signal
    );
    read<InstrumentEquipmentOption>(
      masterDataOptions.getEquipment("PhMeter", signal), setPhMeterOptions,
      t("media.preparationErrors.phMetersLoadFailed"), signal
    );
    read<MaterialItem>(
      MaterialService.getAll("DehydratedMedia", signal), setDehydratedMedia,
      t("media.preparationErrors.dehydratedStock"), signal
    );
    read<MaterialItem>(
      MaterialService.getAll(undefined, signal), setAllStock,
      t("media.preparationErrors.additiveStock"), signal
    );
  }, [read, resetFailures, t]);

  const loadSolutions = useCallback(
    (targetSectionId: number | undefined) => {
      solutionsAbortRef.current?.abort();
      const controller = new AbortController();
      solutionsAbortRef.current = controller;
      read<UsableSolution>(
        MediaPreparationService.getUsableSolutions(targetSectionId, controller.signal) as unknown as Promise<UsableSolution[]>,
        setSolutions,
        t("media.preparationErrors.solutions"), controller.signal
      );
    },
    [read, t]
  );

  // Only the answer for the autoclave chosen last is used: an earlier request is cancelled, and an answer that
  // still arrives is ignored.
  const programsSeqRef = useRef(0);
  const programsAbortRef = useRef<AbortController | null>(null);
  const cancelPrograms = useCallback(() => {
    programsSeqRef.current += 1;
    programsAbortRef.current?.abort();
    programsAbortRef.current = null;
  }, []);

  const loadPrograms = useCallback(
    async (equipmentId: number | null) => {
      cancelPrograms();
      const seq = programsSeqRef.current;
      setProgramsEquipmentId(equipmentId);
      setProgramsFailed(false);
      setAutoclavePrograms([]);
      if (!equipmentId) return;
      const controller = new AbortController();
      programsAbortRef.current = controller;
      try {
        const programs = await EquipmentConfigurationService.getAutoclavePrograms(equipmentId, true, controller.signal);
        if (seq !== programsSeqRef.current) return;
        setAutoclavePrograms(Array.isArray(programs) ? programs : []);
      } catch {
        if (seq !== programsSeqRef.current) return;
        setProgramsFailed(true);
      }
    },
    [cancelPrograms]
  );

  useEffect(() => {
    if (!open) return;
    setAutoclavePrograms([]);
    setProgramsFailed(false);
    setProgramsEquipmentId(null);
    loadCoreLists();
    return () => {
      coreAbortRef.current?.abort();
      cancelPrograms();
    };
  }, [open, loadCoreLists, cancelPrograms]);

  useEffect(() => {
    if (!open) return;
    loadSolutions(sectionId);
    return () => solutionsAbortRef.current?.abort();
  }, [open, sectionId, loadSolutions]);

  const retryAll = useCallback(() => {
    loadCoreLists();
    loadSolutions(sectionId);
    if (programsEquipmentId) {
      void loadPrograms(programsEquipmentId);
    }
  }, [loadCoreLists, loadSolutions, sectionId, programsEquipmentId, loadPrograms]);

  return {
    usableStock,
    selectedMaterial,
    sectionId,
    autoclaves,
    balanceOptions,
    phMeterOptions,
    allStock,
    solutions,
    autoclavePrograms,
    programsFailed,
    programsEquipmentId,
    failedLists,
    loadPrograms,
    retryPrograms: () => void loadPrograms(programsEquipmentId),
    retryAll
  };
}
