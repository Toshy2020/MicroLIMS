import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, type SetURLSearchParams } from "react-router-dom";

export interface UseLabSwitchGuardOptions {
  requestedLab: string | null;
  dialogOpen: boolean;
  dialogDirty: boolean;
  onCloseDialog: () => void;
  setSearchParams: SetURLSearchParams;
}

/**
 * Coordinates in-place ?lab= changes (menu clicks, back/forward) with an open dialog:
 * - Clean dialog: closes dialog and clears record together, then commits the new scope.
 * - Dirty dialog: holds the old scope and keeps the dialog mounted with unsaved input;
 *   asks before discarding. Cancel restores the whole previous address (filters, sort,
 *   page) without re-opening the prompt; Confirm closes and commits.
 * Works in both MemoryRouter and data routers (including switches to unavailable codes).
 */
export function useLabSwitchGuard({
  requestedLab,
  dialogOpen,
  dialogDirty,
  onCloseDialog,
  setSearchParams
}: UseLabSwitchGuardOptions) {
  const location = useLocation();
  const [committedLab, setCommittedLab] = useState<string | null>(requestedLab);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const committedSearchRef = useRef<string>(location.search);
  const pendingLabRef = useRef<string | null>(requestedLab);
  const pendingSearchRef = useRef<string>(location.search);
  const restoringRef = useRef(false);
  const onCloseRef = useRef(onCloseDialog);
  onCloseRef.current = onCloseDialog;

  // Keep the latest committed address (filters, sort, page) up to date while on the same lab.
  if (requestedLab === committedLab && !restoringRef.current && !confirmDiscardOpen) {
    committedSearchRef.current = location.search;
  }

  useEffect(() => {
    if (requestedLab === committedLab) {
      restoringRef.current = false;
      committedSearchRef.current = location.search;
      if (confirmDiscardOpen) setConfirmDiscardOpen(false);
      return;
    }

    if (restoringRef.current) {
      return;
    }

    if (!dialogOpen) {
      committedSearchRef.current = location.search;
      setCommittedLab(requestedLab);
      return;
    }

    if (!dialogDirty) {
      onCloseRef.current();
      committedSearchRef.current = location.search;
      setCommittedLab(requestedLab);
      return;
    }

    pendingLabRef.current = requestedLab;
    pendingSearchRef.current = location.search;
    setConfirmDiscardOpen(true);
  }, [requestedLab, committedLab, location.search, dialogOpen, dialogDirty, confirmDiscardOpen]);

  const cancelSwitch = useCallback(() => {
    restoringRef.current = true;
    setConfirmDiscardOpen(false);
    setSearchParams(new URLSearchParams(committedSearchRef.current), { replace: true });
  }, [setSearchParams]);

  const confirmSwitch = useCallback(() => {
    const next = pendingLabRef.current;
    restoringRef.current = false;
    committedSearchRef.current = pendingSearchRef.current;
    setConfirmDiscardOpen(false);
    onCloseRef.current();
    setCommittedLab(next);
  }, []);

  return {
    effectiveRequestedLab: committedLab,
    confirmDiscardOpen,
    cancelSwitch,
    confirmSwitch
  };
}
