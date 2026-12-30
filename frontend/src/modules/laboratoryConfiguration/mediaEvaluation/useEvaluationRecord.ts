import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { MediaEvaluationService } from "./services/MediaEvaluationService";
import type { MediaEvaluationDetail } from "./types/mediaEvaluationTypes";

const MAX_TIMER_MS = 24 * 60 * 60 * 1000;
// The shortest time between two reloads nobody asked for.
export const MIN_AUTO_RELOAD_MS = 5_000;
// When the reading time has passed and the server still says "not ready": ask again after 5 s, then twice as
// long each time, never longer than 60 s apart.
export const OVERDUE_FIRST_MS = 5_000;
export const OVERDUE_MAX_MS = 60_000;

// One media evaluation as the server sends it, reloaded by itself when a reading time passes or the user comes
// back to the window. isReadyToRead is never decided here: the page only asks again.
export function useEvaluationRecord(id: number) {
  const [evaluation, setEvaluation] = useState<MediaEvaluationDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  // Counts finished reloads, so the next one is planned after a failure too.
  const [loadCount, setLoadCount] = useState(0);

  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const lastStartedRef = useRef(0);
  const overdueDelayRef = useRef(OVERDUE_FIRST_MS);

  // Resolves true when the latest version is on screen. A failed read leaves what was loaded.
  const reload = useCallback(async (): Promise<boolean> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    inFlightRef.current = true;
    lastStartedRef.current = Date.now();

    try {
      const data = await MediaEvaluationService.getById(id, controller.signal);
      if (controller.signal.aborted || seq !== seqRef.current) return false;
      setEvaluation(data);
      setLoadFailed(false);
      setNotFound(false);
      return true;
    } catch (err) {
      if (controller.signal.aborted || seq !== seqRef.current) return false;
      if (axios.isAxiosError(err) && (err.response?.status === 404 || err.response?.status === 403)) {
        setNotFound(true);
      } else {
        setLoadFailed(true);
      }
      return false;
    } finally {
      if (!controller.signal.aborted && seq === seqRef.current) {
        inFlightRef.current = false;
        setLoading(false);
        setLoadCount((n) => n + 1);
      }
    }
  }, [id]);

  // A reload nobody asked for: at most one request at a time, and not right after another one. Coming back to the
  // window fires both "focus" and "visibilitychange"; they count once.
  const autoReload = useCallback(() => {
    if (inFlightRef.current || Date.now() - lastStartedRef.current < MIN_AUTO_RELOAD_MS) return;
    void reload();
  }, [reload]);

  useEffect(() => {
    void reload();
    return () => {
      abortRef.current?.abort();
      inFlightRef.current = false;
    };
  }, [reload]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === "visible") autoReload();
    };
    window.addEventListener("focus", autoReload);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("focus", autoReload);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [autoReload]);

  useEffect(() => {
    if (!evaluation) return;
    const pendingTimes = evaluation.challenges
      .filter((c) => !c.outcome && c.incubation && c.isReadyToRead !== true)
      .map((c) => c.earliestReadingAt ?? c.incubation?.expectedReadingAt)
      .filter((v): v is string => Boolean(v))
      .map((v) => Date.parse(v))
      .filter((ms) => !Number.isNaN(ms));

    if (pendingTimes.length === 0) {
      overdueDelayRef.current = OVERDUE_FIRST_MS;
      return;
    }

    const untilNext = Math.min(...pendingTimes) - Date.now();
    const overdue = untilNext <= 0;
    if (!overdue) overdueDelayRef.current = OVERDUE_FIRST_MS;
    const delay = overdue ? overdueDelayRef.current : Math.min(untilNext, MAX_TIMER_MS);

    const timer = window.setTimeout(() => {
      if (overdue) overdueDelayRef.current = Math.min(overdueDelayRef.current * 2, OVERDUE_MAX_MS);
      if (inFlightRef.current) return; // its end plans the next one
      void reload();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [evaluation, loadCount, reload]);

  return { evaluation, notFound, loading, loadFailed, reload };
}
