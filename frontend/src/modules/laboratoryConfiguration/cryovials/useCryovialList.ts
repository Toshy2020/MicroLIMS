import { useCallback, useEffect, useRef, useState } from "react";
import { healthService } from "../../../services/healthService";
import { useTranslation } from "../../../i18n";
import { getErrorMessage } from "../../../utils/errorMessage";
import { CryovialService } from "./services/CryovialService";
import type { CryovialItem } from "./types/cryovialTypes";

// The cryovial batches and the server's time. The rows never wait for the time:
// each is shown as soon as it arrives. A later load supersedes an earlier one, rows already on screen stay when a reload fails,
// and `reload` answers with the newest rows, or null when they could not be read.
export function useCryovialList() {
  const { t } = useTranslation("labConfig");
  const [rows, setRows] = useState<CryovialItem[] | null>(null);
  const [serverNow, setServerNow] = useState<Date | null>(null);
  const [timeFailed, setTimeFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const latestRef = useRef<Promise<CryovialItem[] | null>>(Promise.resolve(null));

  const reload = useCallback((): Promise<CryovialItem[] | null> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);

    const takeTime = (now: Date | null) => {
      if (controller.signal.aborted) return;
      setServerNow(now);
      setTimeFailed(now === null);
    };
    void healthService.serverTime(controller.signal).then(takeTime, () => takeTime(null));
    // A superseded or cancelled load answers with the newest one, never with itself.
    const newest = () => (latestRef.current === run ? null : latestRef.current);
    const run: Promise<CryovialItem[] | null> = (async () => {
      try {
        const data = await CryovialService.getAll(controller.signal);
        if (controller.signal.aborted) return newest();
        setRows(data ?? []);
        setError(null);
        setLoading(false);
        return data ?? [];
      } catch (err: unknown) {
        if (controller.signal.aborted) return newest();
        setError(getErrorMessage(err, t("cryovials.page.loadError")));
        setLoading(false);
        return null;
      }
    })();
    latestRef.current = run;
    return run;
  }, [t]);

  useEffect(() => {
    void reload();
    return () => abortRef.current?.abort();
  }, [reload]);

  return { rows, serverNow, timeFailed, loading, error, reload };
}
