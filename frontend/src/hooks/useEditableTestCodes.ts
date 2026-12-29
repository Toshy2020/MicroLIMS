import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { masterDataOptions } from "../services/masterDataOptions";

export type EditableCodesStatus = "loading" | "loaded" | "failed";

export function useEditableTestCodes() {
  const [codes, setCodes] = useState<string[]>([]);
  const [status, setStatus] = useState<EditableCodesStatus>("loading");
  const seqRef = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    setStatus("loading");
    try {
      const data = await masterDataOptions.getEditableTestCodes();
      if (seq !== seqRef.current) return;
      setCodes(data ?? []);
      setStatus("loaded");
    } catch {
      if (seq !== seqRef.current) return;
      setStatus("failed");
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const editableCodes = useMemo(() => (status === "loaded" ? new Set(codes) : undefined), [codes, status]);

  return {
    codes,
    editableCodes,
    status,
    loading: status === "loading",
    error: status === "failed",
    reload
  };
}
