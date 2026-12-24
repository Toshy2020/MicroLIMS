import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

interface DialogBusyContextValue {
  beginWrite: () => () => void;
}

const DialogBusyContext = createContext<DialogBusyContextValue | null>(null);
// Separate context so `beginWrite` keeps a stable identity and never re-triggers
// `useReportDialogWrite` effects when the busy boolean flips.
const DialogBusyStateContext = createContext<boolean>(false);

export { DialogBusyContext, DialogBusyStateContext };

export function useDialogIsBusy(): boolean {
  return useContext(DialogBusyStateContext);
}

export function useDialogBusyCounter() {
  const [count, setCount] = useState(0);
  const tokensRef = useRef<Set<symbol>>(new Set());

  const beginWrite = useCallback(() => {
    const token = Symbol();
    tokensRef.current.add(token);
    setCount(tokensRef.current.size);
    return () => {
      if (tokensRef.current.delete(token)) {
        setCount(tokensRef.current.size);
      }
    };
  }, []);

  const contextValue = useMemo<DialogBusyContextValue>(() => ({ beginWrite }), [beginWrite]);
  return { busy: count > 0, contextValue };
}

/**
 * Reports an active write (POST/PUT/PATCH/DELETE) to the enclosing dialog's
 * busy counter. Never call this for reads or polling. Automatically cleans up
 * on unmount so a closed panel can never leave a dialog permanently blocked.
 */
export function useReportDialogWrite(busy: boolean): void {
  const ctx = useContext(DialogBusyContext);
  useEffect(() => {
    if (!busy || !ctx) return;
    return ctx.beginWrite();
  }, [busy, ctx]);
}
