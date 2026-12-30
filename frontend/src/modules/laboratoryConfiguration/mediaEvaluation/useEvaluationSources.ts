import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "../../../i18n";
import type { IncubatorEquipmentItem } from "../../../services/lookupCache";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { MaterialService } from "../../inventory/materials/services/MaterialService";
import type { MaterialItem } from "../../inventory/materials/types/materialTypes";
import { CryovialService } from "../cryovials/services/CryovialService";
import type { CryovialItem } from "../cryovials/types/cryovialTypes";
import type { MediaEvaluationDetail, MediaLot } from "./types/mediaEvaluationTypes";

type ListName = "cryovials" | "disks" | "incubators" | "referenceLots";

// The lists the record page offers choices from. A list that could not be loaded keeps what it had and is marked
// failed, so it is never read as "none available".
export function useEvaluationSources(
  evaluation: MediaEvaluationDetail | null,
  // What the user may read. A list the server would refuse is not asked for, and is not a failure.
  { canManageCryovials, canReadDisks, canReadReferenceLots }: {
    canManageCryovials: boolean;
    canReadDisks: boolean;
    canReadReferenceLots: boolean;
  }
) {
  const { t } = useTranslation("labConfig");
  const [cryovials, setCryovials] = useState<CryovialItem[]>([]);
  const [disks, setDisks] = useState<MaterialItem[]>([]);
  const [incubators, setIncubators] = useState<IncubatorEquipmentItem[]>([]);
  const [referenceLotOptions, setReferenceLotOptions] = useState<MediaLot[]>([]);
  const [failed, setFailed] = useState<Record<ListName, boolean>>({
    cryovials: false, disks: false, incubators: false, referenceLots: false
  });
  // Lists that have answered at least once: before that a list is still loading, not empty.
  const [loaded, setLoaded] = useState<Partial<Record<ListName, boolean>>>({});
  const [round, setRound] = useState(0);
  const [referenceRound, setReferenceRound] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(<T,>(
    name: ListName,
    request: Promise<T>,
    apply: (value: T) => void,
    signal: AbortSignal
  ) => {
    request
      .then((value) => {
        if (signal.aborted) return;
        apply(value);
        setLoaded((l) => ({ ...l, [name]: true }));
        setFailed((f) => ({ ...f, [name]: false }));
      })
      .catch(() => {
        if (!signal.aborted) setFailed((f) => ({ ...f, [name]: true }));
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    if (canManageCryovials) {
      load("cryovials", CryovialService.getAll(signal), setCryovials, signal);
    }
    if (canReadDisks) {
      load("disks", MaterialService.getAll("LyophilizedMicroorganism", signal), setDisks, signal);
    }
    load("incubators", masterDataOptions.getEquipment("Incubator", signal), setIncubators, signal);
    return () => controller.abort();
  }, [canManageCryovials, canReadDisks, round, load]);

  const type = evaluation?.evaluationType;
  const materialId = evaluation?.media?.materialId;
  const mediaId = evaluation?.media?.id;
  useEffect(() => {
    if (!canReadReferenceLots || type !== "GrowthPromotion" || !materialId || !mediaId) return;
    const controller = new AbortController();
    load(
      "referenceLots",
      masterDataOptions.getReleasedMedia(materialId, { includeExpired: true, excludeId: mediaId }, controller.signal),
      setReferenceLotOptions,
      controller.signal
    );
    return () => controller.abort();
  }, [canReadReferenceLots, type, materialId, mediaId, referenceRound, load]);

  // Reads every list again.
  const reload = useCallback(() => {
    setRound((n) => n + 1);
    setReferenceRound((n) => n + 1);
  }, []);

  const failedNames = (Object.keys(failed) as ListName[])
    .filter((name) => failed[name])
    .map((name) => t(`mediaEvaluation.record.lookupsFailed.${name}`));

  const cryovialsPending = canManageCryovials && !loaded.cryovials && !failed.cryovials;
  const disksPending = canReadDisks && !loaded.disks && !failed.disks;

  return { cryovials, disks, incubators, referenceLotOptions, failed, failedNames, cryovialsPending, disksPending, reload };
}
