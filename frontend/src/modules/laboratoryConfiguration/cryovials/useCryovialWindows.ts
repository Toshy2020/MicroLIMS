import { useRef, useState } from "react";
import axios from "axios";
import { stillAllows, type CryovialAction } from "./cryovialStatus";
import type { CryovialItem } from "./types/cryovialTypes";

export type CryovialConflict = "none" | "checking" | "reloadFailed" | "decided" | "reloaded";

export interface CryovialWindow {
  // Every opening has its own number: a late answer for another one changes nothing.
  opening: number;
  action: CryovialAction;
  // The batch and version the window signs or saves against.
  batch: CryovialItem;
  conflict: CryovialConflict;
}

export const isBlocked = (conflict: CryovialConflict) =>
  conflict === "checking" || conflict === "reloadFailed" || conflict === "decided";

export const isConflictError = (err: unknown) => axios.isAxiosError(err) && err.response?.status === 409;

// The one open cryovial action window. After a 409 nothing was saved: the list is
// read again, and the window may act again only when the batch still permits it.
export function useCryovialWindows(reload: () => Promise<CryovialItem[] | null>) {
  const [open, setOpen] = useState<CryovialWindow | null>(null);
  const openingRef = useRef(0);

  const openWindow = (action: CryovialAction, batch: CryovialItem) =>
    setOpen({ opening: ++openingRef.current, action, batch, conflict: "none" });

  const close = () => {
    openingRef.current++;
    setOpen(null);
  };

  const update = (opening: number, change: Partial<CryovialWindow>) =>
    setOpen((w) => (w && w.opening === opening ? { ...w, ...change } : w));

  const recover = async (window: CryovialWindow) => {
    update(window.opening, { conflict: "checking" });
    const rows = await reload();
    if (openingRef.current !== window.opening) return;
    if (!rows) return update(window.opening, { conflict: "reloadFailed" });
    const fresh = rows.find((row) => row.id === window.batch.id);
    if (!fresh || !stillAllows(window.action, fresh)) {
      return update(window.opening, { conflict: "decided", ...(fresh ? { batch: fresh } : {}) });
    }
    update(window.opening, { conflict: "reloaded", batch: fresh });
  };

  // `done` runs on every success (it names the batch); the window closes only
  // when it is still the one that sent the request.
  const submit = async (send: (batch: CryovialItem) => Promise<unknown>, done: (batch: CryovialItem) => void) => {
    const window = open;
    if (!window || isBlocked(window.conflict)) return;
    try {
      await send(window.batch);
    } catch (err) {
      if (isConflictError(err)) await recover(window);
      throw err;
    }
    done(window.batch);
    if (openingRef.current === window.opening) close();
    else void reload();
  };

  const retry = () => {
    if (open) void recover(open);
  };

  return { open, openWindow, close, submit, retry };
}
