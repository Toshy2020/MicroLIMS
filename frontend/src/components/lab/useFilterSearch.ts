import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

const SEARCH_DEBOUNCE_MS = 250;

export interface UseFilterSearchOptions {
  search: string;
  onSearch: (value: string) => void;
  debounceMs?: number;
}

export interface UseFilterSearchResult {
  text: string;
  onChange: (value: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  onFocus: () => void;
  onBlur: () => void;
  clear: () => void;
  resetLocal: () => void;
}

export function useFilterSearch({
  search,
  onSearch,
  debounceMs = SEARCH_DEBOUNCE_MS
}: UseFilterSearchOptions): UseFilterSearchResult {
  const [text, setText] = useState(search);
  const textRef = useRef(text);
  textRef.current = text;

  const searchRef = useRef(search);
  searchRef.current = search;

  const onSearchRef = useRef(onSearch);
  useEffect(() => {
    onSearchRef.current = onSearch;
  });

  const timerRef = useRef<number | null>(null);
  const prevSearchRef = useRef(search);
  const lastSentRef = useRef<string | null>(null);
  const sentHistoryRef = useRef<Set<string>>(new Set());
  const hasFocusRef = useRef(false);
  const trimmedEchoRef = useRef<{ prop: string; raw: string } | null>(null);

  const cancelPending = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelPending(), [cancelPending]);

  const isUnchanged = useCallback((value: string) => {
    const trimmed = trimmedEchoRef.current;
    if (trimmed && value === trimmed.raw && searchRef.current === trimmed.prop) {
      return true;
    }
    const baseline = lastSentRef.current !== null ? lastSentRef.current : searchRef.current;
    return value === baseline;
  }, []);

  const emitNow = useCallback(
    (value: string) => {
      cancelPending();
      if (isUnchanged(value)) return;
      trimmedEchoRef.current = null;
      lastSentRef.current = value;
      sentHistoryRef.current.add(value);
      onSearchRef.current(value);
    },
    [cancelPending, isUnchanged]
  );

  // Sync from external prop changes while protecting active typing and late echoes.
  useEffect(() => {
    if (search === prevSearchRef.current) return;
    prevSearchRef.current = search;

    if (search === textRef.current) {
      cancelPending();
      lastSentRef.current = null;
      sentHistoryRef.current.clear();
      trimmedEchoRef.current = null;
      return;
    }

    // Parent trimmed the exact value we just sent while the field has focus: keep typed text, no loop.
    if (
      lastSentRef.current !== null &&
      hasFocusRef.current &&
      search === lastSentRef.current.trim() &&
      textRef.current === lastSentRef.current
    ) {
      trimmedEchoRef.current = { prop: search, raw: lastSentRef.current };
      lastSentRef.current = null;
      sentHistoryRef.current.clear();
      return;
    }

    // Late echo of an earlier value we sent: never overwrite newer typing.
    if (sentHistoryRef.current.has(search)) {
      if (search === lastSentRef.current) {
        lastSentRef.current = null;
      }
      return;
    }

    // External change (Reset, saved view, Back): always wins, even during the debounce window.
    cancelPending();
    lastSentRef.current = null;
    sentHistoryRef.current.clear();
    trimmedEchoRef.current = null;
    textRef.current = search;
    setText(search);
  }, [search, cancelPending]);

  const onChange = useCallback(
    (value: string) => {
      textRef.current = value;
      setText(value);
      if (isUnchanged(value)) {
        cancelPending();
        return;
      }
      cancelPending();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (isUnchanged(value)) return;
        trimmedEchoRef.current = null;
        lastSentRef.current = value;
        sentHistoryRef.current.add(value);
        onSearchRef.current(value);
      }, debounceMs);
    },
    [cancelPending, debounceMs, isUnchanged]
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
        e.preventDefault();
        emitNow(textRef.current);
      }
    },
    [emitNow]
  );

  const onFocus = useCallback(() => {
    hasFocusRef.current = true;
  }, []);

  const onBlur = useCallback(() => {
    hasFocusRef.current = false;
  }, []);

  const clear = useCallback(() => {
    textRef.current = "";
    setText("");
    emitNow("");
  }, [emitNow]);

  const resetLocal = useCallback(() => {
    cancelPending();
    lastSentRef.current = null;
    sentHistoryRef.current.clear();
    trimmedEchoRef.current = null;
    textRef.current = "";
    setText("");
  }, [cancelPending]);

  return { text, onChange, onKeyDown, onFocus, onBlur, clear, resetLocal };
}
