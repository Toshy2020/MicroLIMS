import { useContext, useEffect } from "react";
import { UNSAFE_DataRouterContext, useBlocker } from "react-router-dom";
import { useTranslation } from "../../../i18n";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";

export function ReportDraftGuard({ dirty }: { dirty: boolean }) {
  // useBlocker throws outside a data router, and this guard is also mounted by
  // components that tests (and any future memory-router host) render under a
  // plain MemoryRouter. The context is the only public-in-practice way to ask
  // "is there a data router?" without crashing; it is UNSAFE_ because React
  // Router may rename it, which is acceptable now that main.tsx fixes the router.
  const router = useContext(UNSAFE_DataRouterContext);
  useEffect(() => {
    if (!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  return router ? <RouteGuard dirty={dirty} /> : null;
}

function RouteGuard({ dirty }: { dirty: boolean }) {
  const { t } = useTranslation("reports");
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && (
    currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search
  ));
  return (
    <ConfirmationDialog open={blocker.state === "blocked"} onCancel={() => blocker.reset?.()}
      onConfirm={() => blocker.proceed?.()} title={t("builder.discardTitle")}
      message={t("builder.discardMessage")} confirmText={t("builder.discard")} destructive />
  );
}
