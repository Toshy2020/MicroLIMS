import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { retentionService } from "../../services/retentionService";
import type { RetentionScanMatchDto } from "../../services/retentionService";

function isAbortError(err: unknown): boolean {
  return (
    axios.isCancel(err) ||
    ((err instanceof DOMException || err instanceof Error) &&
      (err.name === "AbortError" || err.name === "CanceledError"))
  );
}

/**
 * Resolves a retention barcode/code via `retentionService.resolveScan`.
 * Aborts any previous in-flight request when a new call starts, on `cancel` or on unmount;
 * an aborted or superseded call resolves to `null`.
 */
export function useRetentionScanResolve(): {
  resolve<T = RetentionScanMatchDto>(
    value: string,
    followUp?: (match: RetentionScanMatchDto, signal: AbortSignal) => Promise<T>
  ): Promise<T | null>;
  pending: boolean;
  /** Drops the answer still on its way. */
  cancel: () => void;
} {
  const [pending, setPending] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setPending(false);
  }, []);

  const resolve = useCallback(
    async <T = RetentionScanMatchDto>(
      value: string,
      followUp?: (match: RetentionScanMatchDto, signal: AbortSignal) => Promise<T>
    ): Promise<T | null> => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setPending(true);

      try {
        const match = await retentionService.resolveScan(value, controller.signal);
        if (!mountedRef.current || controller.signal.aborted || controllerRef.current !== controller) {
          return null;
        }
        if (!followUp) {
          return match as unknown as T;
        }
        const next = await followUp(match, controller.signal);
        if (!mountedRef.current || controller.signal.aborted || controllerRef.current !== controller) {
          return null;
        }
        return next;
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          controllerRef.current !== controller ||
          isAbortError(err)
        ) {
          return null;
        }
        throw err;
      } finally {
        if (mountedRef.current && controllerRef.current === controller) {
          controllerRef.current = null;
          setPending(false);
        }
      }
    },
    []
  );

  return { resolve, pending, cancel };
}
