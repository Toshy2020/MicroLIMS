import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { laboratorySectionService, LaboratorySection } from "../services/laboratorySectionService";
import { PERMISSIONS } from "../routes/routes";
import { clearCachedLabs, currentLabsSession, readCachedLabs, writeCachedLabs } from "./myLabsCache";

// A user holding Sections.ViewAll (the System Administrator by default) gets
// every active section from /org/my-sections for reading (see
// GetReadableSectionIdsAsync returning null for that permission), but the menu
// still forces both lab codes here rather than trusting that response
// literally: such a user must always see both laboratory areas even if a
// section is momentarily inactive or the endpoint returns nothing. It is a
// read-only view - the server still refuses every write to a section the user
// is not a member of - and it follows the permission, not the role.
const VIEW_ALL_LAB_CODES = ["MICRO", "FP"];
const VIEW_ALL_PHYSCHEM_AREAS: ("fp" | "rmpm")[] = ["fp", "rmpm"];

// Several components on one screen (layout, menu, page) ask for the sections at once. Callers that
// arrive while a request for the same user is in flight share it; nothing is kept after it settles,
// so the next load always asks the server again.
const SHARE_WINDOW_MS = 15_000;
const inFlight = new Map<string, { seq: number; startedAt: number; request: Promise<LaboratorySection[]> }>();

// Requests are numbered in the order they start. An older request that finishes late (after the share
// window let a newer one start) must not overwrite the answer of a newer request that already succeeded.
// A newer request that failed, or is still pending, never discards an older good answer.
let lastRequestSeq = 0;
const newestSucceededSeq = new Map<string, number>();

// Subscribers within the current tab so a successful Retry (or Refresh) in one
// component (e.g. a page) updates every other mounted caller (e.g. the sidebar
// menu) without issuing duplicate HTTP requests or triggering reload loops.
// Only successes are broadcast: a failed lookup or silent refresh stays local
// to the caller that asked for it.
interface SharedLabsUpdate {
  key: string;
  session: number;
  labs: LaboratorySection[];
}
type LabsListener = (update: SharedLabsUpdate) => void;
const listeners = new Set<LabsListener>();

function notifyListeners(update: SharedLabsUpdate) {
  listeners.forEach((listener) => listener(update));
}

/** Test hook: forget any request still being shared and clear subscribers. */
export function resetSharedMyLabsRequests() {
  inFlight.clear();
  newestSucceededSeq.clear();
  listeners.clear();
}

function fetchMySectionsShared(
  username: string | null | undefined
): { request: Promise<LaboratorySection[]>; isSuperseded: () => boolean; markSucceeded: () => void; key: string } {
  const key = `${currentLabsSession()}:${username ?? ""}`;
  const { request, seq } = startOrJoin(key);
  return {
    request,
    isSuperseded: () => (newestSucceededSeq.get(key) ?? 0) > seq,
    markSucceeded: () => newestSucceededSeq.set(key, seq),
    key
  };
}

function startOrJoin(key: string): { seq: number; request: Promise<LaboratorySection[]> } {
  const running = inFlight.get(key);
  // A request that has hung for a long time is not shared with a newer caller.
  if (running && Date.now() - running.startedAt < SHARE_WINDOW_MS) return running;
  const request: Promise<LaboratorySection[]> = Promise.resolve(laboratorySectionService.getMySections()).finally(() => {
    if (inFlight.get(key)?.request === request) inFlight.delete(key);
  });
  const started = { seq: ++lastRequestSeq, startedAt: Date.now(), request };
  inFlight.set(key, started);
  return started;
}

export interface MyLabsReloadOptions {
  /** When true, keep the current labs displayed while re-reading from the server. */
  silent?: boolean;
}

export function useMyLabs(): {
  labs: LaboratorySection[];
  codes: string[];
  physchemAreas: ("fp" | "rmpm")[];
  loading: boolean;
  error: boolean;
  refreshError: boolean;
  reload: (options?: MyLabsReloadOptions) => void;
} {
  const { permissions, username } = useAuth();
  const viewsEverySection = permissions.includes(PERMISSIONS.SECTIONS_VIEW_ALL);
  const [labs, setLabs] = useState<LaboratorySection[]>(() => readCachedLabs(username) ?? []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  // Bumped when an answer arrives for an older sign-in session or when the caller retries.
  const [reloadKey, setReloadKey] = useState(0);
  const silentReloadRef = useRef(false);
  const lastUsernameRef = useRef(username);

  const reload = useMemo(
    () => (options?: MyLabsReloadOptions) => {
      const key = `${currentLabsSession()}:${username ?? ""}`;
      inFlight.delete(key);
      silentReloadRef.current = Boolean(options?.silent);
      if (!options?.silent) {
        setError(false);
        setRefreshError(false);
        setLoading(true);
      }
      setReloadKey((k) => k + 1);
    },
    [username]
  );

  // Listen to successful fetches started by sibling useMyLabs hooks in this tab.
  useEffect(() => {
    const listener: LabsListener = (update) => {
      const myKey = `${currentLabsSession()}:${username ?? ""}`;
      if (update.session !== currentLabsSession() || update.key !== myKey) return;
      setLabs(update.labs);
      setError(false);
      setRefreshError(false);
      setLoading(false);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [username]);

  useEffect(() => {
    let cancelled = false;
    const userChanged = lastUsernameRef.current !== username;
    lastUsernameRef.current = username;
    const isSilent = silentReloadRef.current && !userChanged;
    silentReloadRef.current = false;

    if (!isSilent) {
      // A different user signed in on this page: never keep the previous user's laboratories.
      setLabs(readCachedLabs(username) ?? []);
      // The new user's answer is still to come: show skeletons, not the previous user's "loaded" state.
      setLoading(true);
      setError(false);
      setRefreshError(false);
    }

    const session = currentLabsSession();
    const { request, isSuperseded, markSucceeded, key } = fetchMySectionsShared(username);
    const sameSession = () => session === currentLabsSession();
    request
      .then((data) => {
        if (!sameSession()) {
          if (cancelled) return;
          // A sign-in or sign-out happened while this request was in flight: its answer is not
          // for the current session. Ask again instead of leaving the menu loading forever.
          setReloadKey((k) => k + 1);
          return;
        }
        // The user changed or signed out while this was in flight: never store or share the answer.
        if (lastUsernameRef.current !== username) return;
        // Never let an older slower answer overwrite a newer one, even for its own caller.
        if (isSuperseded()) {
          if (!cancelled) setLoading(false);
          return;
        }
        // Even if the page that asked has closed, the answer still serves the other mounted callers.
        markSucceeded();
        const resolved = data ?? [];
        writeCachedLabs(username, resolved);
        notifyListeners({ key, session, labs: resolved });
      })
      .catch(() => {
        if (cancelled) return;
        if (!sameSession()) {
          setReloadKey((k) => k + 1);
          return;
        }
        if (isSuperseded()) {
          setLoading(false);
          return;
        }
        // Failures are never broadcast: other mounted callers keep their last good list.
        if (isSilent) {
          setRefreshError(true);
        } else {
          clearCachedLabs(username);
          setLabs([]);
          setError(true);
        }
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [username, reloadKey]);

  // Memoized so callers can use it as a hook dependency.
  // For Sections.ViewAll, always keep MICRO and FP plus every active section the server returned.
  const codes = useMemo(
    () =>
      viewsEverySection
        ? Array.from(new Set([...VIEW_ALL_LAB_CODES, ...labs.map((s) => s.sectionCode)]))
        : Array.from(new Set(labs.map((s) => s.sectionCode))),
    [viewsEverySection, labs]
  );

  const physchemAreas = useMemo<("fp" | "rmpm")[]>(
    () => {
      if (viewsEverySection) {
        return VIEW_ALL_PHYSCHEM_AREAS;
      }
      const fpSection = labs.find((s) => s.sectionCode === "FP");
      return fpSection?.physchemAreas ?? [];
    },
    [viewsEverySection, labs]
  );

  return { labs, codes, physchemAreas, loading, error, refreshError, reload };
}
