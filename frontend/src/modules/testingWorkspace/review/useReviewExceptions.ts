import axios from "axios";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasServerErrorCodePrefix } from "../../../i18n/serverMessages";
import { useReportDialogWrite } from "../../../components/DialogBusyContext";
import {
  REVIEW_EXCEPTION_COMMENT_MAX,
  reviewExceptionService,
  type ReviewExceptionItemDto,
  type ReviewExceptionListDto
} from "../../../services/reviewExceptionService";
import { serverMessage } from "../../../utils/errorMessage";

export type ReviewExceptionsStatus = "idle" | "loading" | "ready" | "error";

export interface ReviewExceptionsState {
  status: ReviewExceptionsStatus;
  items: ReviewExceptionItemDto[];
  seenCount: number;
  remaining: number;
  // Text of the last load failure (the server's sentence when it sent one), null when there was none.
  loadError: string | null;
  // The last refused or failed tick: it stays until the reviewer dismisses it or the next action succeeds.
  actionError: string | null;
  dismissActionError: () => void;
  // Keys whose request is in flight. Their checkbox is disabled; nothing is shown as ticked yet.
  pending: ReadonlySet<string>;
  // Comment text typed but not yet saved with a tick.
  drafts: Readonly<Record<string, string>>;
  setDraft: (key: string, text: string) => void;
  hasUnsavedDrafts: boolean;
  discardDrafts: () => void;
  // Ticks or unticks one item. The item changes only after the server answers.
  setSeen: (key: string, seen: boolean) => Promise<void>;
  // Saves the typed comment of an item that is already ticked.
  saveComment: (key: string) => Promise<void>;
  reload: () => Promise<ReviewExceptionListDto | null>;
}

interface Options {
  sampleId: number | null;
  sectionId: number | undefined;
  enabled: boolean;
  // Changes when the sample record changed elsewhere: the list is read again.
  revision?: number;
  loadFailedText: string;
  tickFailedText: string;
}

function isCancel(err: unknown): boolean {
  return axios.isCancel(err) || (err as { code?: string } | null)?.code === "ERR_CANCELED";
}

// The state of the review exceptions of one (sample, section) for the signed-in reviewer. The server computes the
// list and holds each tick; this hook never marks anything as seen before the server has said so.
export function useReviewExceptions({
  sampleId, sectionId, enabled, revision = 0, loadFailedText, tickFailedText
}: Options): ReviewExceptionsState {
  const [status, setStatus] = useState<ReviewExceptionsStatus>("idle");
  const [list, setList] = useState<ReviewExceptionListDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  useReportDialogWrite(pending.size > 0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const scopeRef = useRef<AbortController | null>(null);
  const texts = useRef({ loadFailedText, tickFailedText });
  texts.current = { loadFailedText, tickFailedText };

  const active = enabled && sampleId != null && sectionId != null;

  const load = useCallback(async (signal: AbortSignal): Promise<ReviewExceptionListDto | null> => {
    if (sampleId == null || sectionId == null) return null;
    try {
      const result = await reviewExceptionService.getExceptions(sampleId, sectionId, signal);
      if (signal.aborted) return null;
      setList(result);
      setStatus("ready");
      setLoadError(null);
      return result;
    } catch (err) {
      if (signal.aborted || isCancel(err)) return null;
      setLoadError(serverMessage(err) ?? texts.current.loadFailedText);
      setStatus("error");
      return null;
    }
  }, [sampleId, sectionId]);

  useEffect(() => {
    const controller = new AbortController();
    scopeRef.current = controller;
    if (!active) {
      setStatus("idle");
      setList(null);
      setLoadError(null);
      setActionError(null);
      setPending(new Set());
      setDrafts({});
      return () => controller.abort();
    }
    setStatus("loading");
    setLoadError(null);
    void load(controller.signal);
    return () => controller.abort();
  }, [active, load, revision]);

  // A sample or section change starts with no typed comments of the old one.
  useEffect(() => {
    setDrafts({});
    setActionError(null);
  }, [sampleId, sectionId]);

  const reload = useCallback(async () => {
    const signal = scopeRef.current?.signal;
    if (!signal || signal.aborted) return null;
    return load(signal);
  }, [load]);

  const send = useCallback(async (key: string, seen: boolean, comment: string | null) => {
    const signal = scopeRef.current?.signal;
    if (sampleId == null || sectionId == null || !signal) return;
    setPending((previous) => new Set(previous).add(key));
    setActionError(null);
    try {
      const tick = await reviewExceptionService.setTick(sampleId, sectionId, key, seen, comment, signal);
      if (signal.aborted) return;
      // The server has confirmed: only now does the item show its new state.
      setList((previous) => previous && {
        ...previous,
        exceptions: previous.exceptions.map((item) =>
          item.key === key ? { ...item, seen: tick.seen, comment: tick.comment, tickedAtUtc: tick.tickedAtUtc } : item)
      });
      setDrafts((previous) => {
        if (!(key in previous)) return previous;
        const rest = { ...previous };
        delete rest[key];
        return rest;
      });
    } catch (err) {
      if (signal.aborted || isCancel(err)) return;
      setActionError(serverMessage(err) ?? texts.current.tickFailedText);
      if (hasServerErrorCodePrefix(err, "Review.ExceptionNoLongerPresent")
        || hasServerErrorCodePrefix(err, "Review.ExceptionTickConflict")) {
        await load(signal);
      }
    } finally {
      setPending((previous) => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
    }
  }, [load, sampleId, sectionId]);

  const items = useMemo(() => list?.exceptions ?? [], [list]);

  const setSeen = useCallback(async (key: string, seen: boolean) => {
    if (pending.has(key)) return;
    const comment = (drafts[key] ?? items.find((i) => i.key === key)?.comment ?? "").trim();
    await send(key, seen, seen && comment ? comment : null);
  }, [drafts, items, pending, send]);

  const saveComment = useCallback(async (key: string) => {
    if (pending.has(key)) return;
    const comment = (drafts[key] ?? "").trim();
    await send(key, true, comment ? comment : null);
  }, [drafts, pending, send]);

  const setDraft = useCallback((key: string, text: string) => {
    setDrafts((previous) => ({ ...previous, [key]: text.slice(0, REVIEW_EXCEPTION_COMMENT_MAX) }));
  }, []);

  const hasUnsavedDrafts = useMemo(
    () => Object.entries(drafts).some(([key, text]) => text.trim() !== (items.find((i) => i.key === key)?.comment ?? "").trim()),
    [drafts, items]
  );

  const seenCount = items.filter((i) => i.seen).length;
  return {
    status, items, seenCount, remaining: items.length - seenCount, loadError, actionError,
    dismissActionError: () => setActionError(null),
    pending, drafts, setDraft, hasUnsavedDrafts, discardDrafts: () => setDrafts({}),
    setSeen, saveComment, reload
  };
}
