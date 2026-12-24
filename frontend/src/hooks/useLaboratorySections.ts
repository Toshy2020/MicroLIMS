import { useEffect, useRef, useState, useCallback } from "react";
import { laboratorySectionService, LaboratorySection } from "../services/laboratorySectionService";

export interface LaboratorySectionsReloadOptions {
  /** When true, keep existing sections rendered while re-fetching. */
  silent?: boolean;
}

export function useLaboratorySections() {
  const [sections, setSections] = useState<LaboratorySection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const silentRef = useRef(false);
  const requestIdRef = useRef(0);

  const reload = useCallback((options?: LaboratorySectionsReloadOptions) => {
    silentRef.current = Boolean(options?.silent);
    if (!options?.silent) {
      setError(false);
      setRefreshError(false);
      setLoading(true);
    }
    setReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const isSilent = silentRef.current;
    silentRef.current = false;
    const requestId = ++requestIdRef.current;
    if (!isSilent) {
      setLoading(true);
      setError(false);
      setRefreshError(false);
    }
    laboratorySectionService
      .getSections()
      .then((data) => {
        if (cancelled || requestId !== requestIdRef.current) return;
        setSections(data ?? []);
        setError(false);
        setRefreshError(false);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled || requestId !== requestIdRef.current) return;
        if (isSilent) {
          setRefreshError(true);
        } else {
          setSections([]);
          setError(true);
        }
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const sectionName = useCallback(
    (id: number | null | undefined): string => {
      if (id == null) return "";
      const match = sections.find((s) => s.sectionId === id);
      return match ? match.sectionName : "";
    },
    [sections]
  );

  return { sections, sectionName, loading, error, refreshError, reload };
}
