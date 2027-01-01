import { useContext, useEffect } from "react";
import { UNSAFE_DataRouterContext, useBlocker } from "react-router-dom";
import { useTranslation } from "../i18n";
import { ConfirmationDialog } from "./ConfirmationDialog";

export interface DraftGuardProps {
  dirty: boolean;
  title?: string;
  message?: string;
  confirmText?: string;
  /** When false, only pathname changes trigger the route blocker (used when the host page handles ?lab= itself). */
  guardSearch?: boolean;
  /** Called right before navigation proceeds after the user confirms Discard. */
  onDiscard?: () => void;
}

export function DraftGuard({
  dirty,
  title,
  message,
  confirmText,
  guardSearch = true,
  onDiscard
}: DraftGuardProps) {
  // useBlocker throws outside a data router, and this guard is also mounted by
  // components that tests (and any future memory-router host) render under a
  // plain MemoryRouter. The context is the only public-in-practice way to ask
  // "is there a data router?" without crashing; it is UNSAFE_ because React
  // Router may rename it, which is acceptable now that main.tsx fixes the router.
  const router = useContext(UNSAFE_DataRouterContext);
  useEffect(() => {
    if (!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  return router ? (
    <RouteGuard
      dirty={dirty}
      title={title}
      message={message}
      confirmText={confirmText}
      guardSearch={guardSearch}
      onDiscard={onDiscard}
    />
  ) : null;
}

function RouteGuard({
  dirty,
  title,
  message,
  confirmText,
  guardSearch = true,
  onDiscard
}: DraftGuardProps) {
  const { t } = useTranslation("common");
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      (currentLocation.pathname !== nextLocation.pathname ||
        (guardSearch && currentLocation.search !== nextLocation.search))
  );
  return (
    <ConfirmationDialog
      open={blocker.state === "blocked"}
      onCancel={() => blocker.reset?.()}
      onConfirm={() => {
        onDiscard?.();
        blocker.proceed?.();
      }}
      title={title ?? t("scope.discardTitle")}
      message={message ?? t("scope.discardMessage")}
      confirmText={confirmText ?? t("scope.discardConfirm")}
      destructive
    />
  );
}
