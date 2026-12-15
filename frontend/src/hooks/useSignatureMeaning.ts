import { useCallback, useSyncExternalStore } from "react";
import { getSignatureMeanings, type SignatureMeaningCatalogue, type SignatureMeaningCode } from "../services/signatureMeaningService";
import { currentLabsSession } from "./myLabsCache";

interface CatalogueCache {
  session: number;
  listeners: Set<() => void>;
  pending?: { promise: Promise<SignatureMeaningCatalogue>; controller: AbortController };
  result?: SignatureMeaningCatalogue | "error";
}

let cache: CatalogueCache | undefined;

function notify(cache: CatalogueCache) {
  for (const listener of cache.listeners) listener();
}

function subscribe(session: number, listener: () => void) {
  if (cache?.session !== session) cache = { session, listeners: new Set() };
  const entry = cache;
  entry.listeners.add(listener);
  if (!entry.pending && (!entry.result || entry.result === "error")) {
    const controller = new AbortController();
    const promise = getSignatureMeanings(controller.signal);
    entry.pending = { promise, controller };
    entry.result = undefined;
    notify(entry);
    function finish(result: SignatureMeaningCatalogue | "error") {
      if (entry.pending?.promise !== promise) return;
      entry.pending = undefined;
      entry.result = result;
      notify(entry);
    }
    promise.then(finish, () => finish("error"));
  }
  return () => {
    entry.listeners.delete(listener);
    if (!entry.listeners.size && entry.pending) {
      entry.pending.controller.abort();
      entry.pending = undefined;
    }
  };
}

export function useSignatureMeaning(code: SignatureMeaningCode | null) {
  const session = currentLabsSession();
  const enabled = code !== null;
  const listen = useCallback((listener: () => void) =>
    enabled ? subscribe(session, listener) : () => {}, [enabled, session]);
  const result = useSyncExternalStore(listen, () => enabled && cache?.session === session ? cache.result : undefined);
  const text = code && result && result !== "error" ? result[code] : undefined;
  return { text, loading: enabled && result === undefined, error: enabled && result !== undefined && !text?.trim() };
}
