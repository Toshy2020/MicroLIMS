import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { serverMessage } from "../../../utils/errorMessage";

export function useReportDownload(fallback: string) {
  const active = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const [activeKey, setActiveKey] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.abort();
    };
  }, []);

  const download = useCallback(async (run: (signal: AbortSignal) => Promise<void>, key = "default") => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setActiveKey(key);
    try {
      await run(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        toast.error(serverMessage(error) ?? (error instanceof Error ? error.message : fallback));
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (mounted.current) setActiveKey(null);
      }
    }
  }, [fallback]);

  return { download, busy: activeKey !== null, activeKey };
}
