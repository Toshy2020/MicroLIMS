import { useCallback, useEffect, useRef, useState } from "react";
import { getErrorMessage } from "../../../utils/errorMessage";

export type PlaceLoadState = "loading" | "loaded" | "failed";

export interface PlaceEntry<TConfig> {
  status: PlaceLoadState;
  data: TConfig[];
  hasLoaded: boolean;
  error: string | null;
}

export const PLACE_CONCURRENCY_LIMIT = 6;

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(limit, 1), items.length);

  const runWorker = async () => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current], current);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: string };
  return e.name === "AbortError" || e.name === "CanceledError" || e.code === "ERR_CANCELED";
}

export interface UsePlacesLoaderOptions<TParent, TPlace, TConfig> {
  fetchParents: (signal: AbortSignal) => Promise<TParent[]>;
  getPlaces: (parent: TParent) => TPlace[];
  getPlaceId: (place: TPlace) => number;
  fetchPlaceConfigs: (placeId: number, signal: AbortSignal) => Promise<TConfig[]>;
  loadErrorFallback: string;
  placeErrorFallback: string;
  concurrency?: number;
}

export function usePlacesLoader<TParent, TPlace, TConfig>(
  options: UsePlacesLoaderOptions<TParent, TPlace, TConfig>
) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [parents, setParents] = useState<TParent[]>([]);
  const [entries, setEntries] = useState<Record<number, PlaceEntry<TConfig>>>({});
  const [loading, setLoading] = useState(true);
  const [hasLoadedParents, setHasLoadedParents] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Single shared order counter for parents (newer wins, whether reloadAll or refreshParents).
  const parentsOrderRef = useRef(0);
  const parentsAbortRef = useRef<AbortController | null>(null);
  // One AbortController and sequence counter per place (never one shared batch controller).
  const placeSeqRef = useRef<Record<number, number>>({});
  const placeAbortRef = useRef<Record<number, AbortController>>({});
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const mountedRef = useRef(true);

  const abortAllPlaces = useCallback(() => {
    for (const ctrl of Object.values(placeAbortRef.current)) {
      ctrl.abort();
    }
    placeAbortRef.current = {};
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      parentsAbortRef.current?.abort();
      abortAllPlaces();
    };
  }, [abortAllPlaces]);

  const loadSinglePlace = useCallback(async (placeId: number) => {
    placeAbortRef.current[placeId]?.abort();
    const controller = new AbortController();
    placeAbortRef.current[placeId] = controller;
    const seq = (placeSeqRef.current[placeId] ?? 0) + 1;
    placeSeqRef.current[placeId] = seq;

    if (mountedRef.current) {
      setEntries((prev) => {
        const existing = prev[placeId];
        return {
          ...prev,
          [placeId]: { status: "loading", data: existing?.data ?? [], hasLoaded: existing?.hasLoaded ?? false, error: null }
        };
      });
    }

    try {
      const data = await optionsRef.current.fetchPlaceConfigs(placeId, controller.signal);
      if (!mountedRef.current || placeSeqRef.current[placeId] !== seq) return;
      setEntries((prev) => ({
        ...prev,
        [placeId]: { status: "loaded", data: Array.isArray(data) ? data : [], hasLoaded: true, error: null }
      }));
    } catch (err: unknown) {
      if (!mountedRef.current || placeSeqRef.current[placeId] !== seq) return;
      if (isAbortError(err) || controller.signal.aborted) {
        // An aborted request that was not superseded by a newer request must never leave "loading".
        setEntries((prev) => {
          const existing = prev[placeId];
          if (!existing || existing.status !== "loading") return prev;
          return {
            ...prev,
            [placeId]: {
              status: existing.hasLoaded ? "loaded" : "failed",
              data: existing.data,
              hasLoaded: existing.hasLoaded,
              error: existing.hasLoaded ? null : optionsRef.current.placeErrorFallback
            }
          };
        });
        return;
      }
      const msg = getErrorMessage(err, optionsRef.current.placeErrorFallback);
      setEntries((prev) => {
        const existing = prev[placeId];
        return {
          ...prev,
          [placeId]: { status: "failed", data: existing?.data ?? [], hasLoaded: existing?.hasLoaded ?? false, error: msg }
        };
      });
    } finally {
      if (placeAbortRef.current[placeId] === controller) {
        delete placeAbortRef.current[placeId];
      }
    }
  }, []);

  const fetchPlacesBatch = useCallback(async (placeIds: number[]) => {
    const unique = Array.from(new Set(placeIds));
    if (unique.length === 0) return;
    const concurrency = optionsRef.current.concurrency ?? PLACE_CONCURRENCY_LIMIT;
    await mapWithConcurrency(unique, concurrency, async (placeId) => {
      await loadSinglePlace(placeId);
    });
  }, [loadSinglePlace]);

  const refreshParents = useCallback(async (): Promise<TParent[] | null> => {
    parentsAbortRef.current?.abort();
    const controller = new AbortController();
    parentsAbortRef.current = controller;
    const seq = ++parentsOrderRef.current;

    try {
      const nextParents = await optionsRef.current.fetchParents(controller.signal);
      if (!mountedRef.current || controller.signal.aborted || parentsOrderRef.current !== seq) return null;
      setParents(nextParents);
      setHasLoadedParents(true);
      setLoadError(null);
      setLoading(false);

      const allIds = Array.from(
        new Set(
          nextParents
            .flatMap((p) => optionsRef.current.getPlaces(p))
            .map((pl) => optionsRef.current.getPlaceId(pl))
        )
      );
      const newIds = allIds.filter((id) => !(id in entriesRef.current) && !placeAbortRef.current[id]);

      setEntries((prev) => {
        const next: Record<number, PlaceEntry<TConfig>> = {};
        for (const id of allIds) {
          next[id] = prev[id] ?? { status: "loading", data: [], hasLoaded: false, error: null };
        }
        return next;
      });

      if (newIds.length > 0) {
        void fetchPlacesBatch(newIds);
      }
      return nextParents;
    } catch (err: unknown) {
      if (!mountedRef.current || isAbortError(err) || controller.signal.aborted || parentsOrderRef.current !== seq) return null;
      setLoadError(getErrorMessage(err, optionsRef.current.loadErrorFallback));
      setLoading(false);
      return null;
    }
  }, [fetchPlacesBatch]);

  const reloadAll = useCallback(async (): Promise<TParent[] | null> => {
    parentsAbortRef.current?.abort();
    abortAllPlaces();

    const controller = new AbortController();
    parentsAbortRef.current = controller;
    const seq = ++parentsOrderRef.current;

    setLoading(true);
    try {
      const nextParents = await optionsRef.current.fetchParents(controller.signal);
      if (!mountedRef.current || controller.signal.aborted || parentsOrderRef.current !== seq) return null;

      const placeIds = Array.from(
        new Set(
          nextParents
            .flatMap((p) => optionsRef.current.getPlaces(p))
            .map((pl) => optionsRef.current.getPlaceId(pl))
        )
      );

      setParents(nextParents);
      setHasLoadedParents(true);
      setLoadError(null);
      setEntries((prev) => {
        const next: Record<number, PlaceEntry<TConfig>> = {};
        for (const id of placeIds) {
          const existing = prev[id];
          next[id] = { status: "loading", data: existing?.data ?? [], hasLoaded: existing?.hasLoaded ?? false, error: null };
        }
        return next;
      });
      setLoading(false);

      await fetchPlacesBatch(placeIds);
      return nextParents;
    } catch (err: unknown) {
      if (!mountedRef.current || isAbortError(err) || controller.signal.aborted || parentsOrderRef.current !== seq) return null;
      setLoadError(getErrorMessage(err, optionsRef.current.loadErrorFallback));
      setLoading(false);
      return null;
    }
  }, [abortAllPlaces, fetchPlacesBatch]);

  const reloadPlaces = useCallback(async (placeIds: number[]) => {
    await fetchPlacesBatch(placeIds);
  }, [fetchPlacesBatch]);

  const retryFailed = useCallback(async () => {
    const failedIds = Object.entries(entriesRef.current)
      .filter(([, e]) => e.status === "failed")
      .map(([id]) => Number(id));
    await fetchPlacesBatch(failedIds);
  }, [fetchPlacesBatch]);

  const reloadPlace = useCallback(async (placeId: number) => {
    await loadSinglePlace(placeId);
  }, [loadSinglePlace]);

  const removePlaceEntry = useCallback((placeId: number) => {
    placeSeqRef.current[placeId] = (placeSeqRef.current[placeId] ?? 0) + 1;
    placeAbortRef.current[placeId]?.abort();
    delete placeAbortRef.current[placeId];
    setEntries((prev) => {
      if (!(placeId in prev)) return prev;
      const next = { ...prev };
      delete next[placeId];
      return next;
    });
  }, []);

  const getEntry = useCallback(
    (placeId: number): PlaceEntry<TConfig> =>
      entries[placeId] ?? { status: "loading", data: [], hasLoaded: false, error: null },
    [entries]
  );

  return {
    parents,
    entries,
    loading,
    hasLoadedParents,
    loadError,
    reloadAll,
    refreshParents,
    reloadPlace,
    reloadPlaces,
    retryFailed,
    removePlaceEntry,
    getEntry
  };
}
