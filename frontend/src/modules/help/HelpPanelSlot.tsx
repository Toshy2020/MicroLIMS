import { Component, lazy, Suspense, useEffect, useRef, useState } from "react";
import type { ComponentType, ErrorInfo, KeyboardEvent, ReactNode } from "react";
import { Alert, Box, Button, CircularProgress, IconButton, Typography } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { useTranslation } from "../../i18n";
import { reportClientError } from "../../services/errorReporter";
import { useHelpPanel } from "./HelpPanelContext";
import type { HelpPanelServices } from "./HelpPanelContext";
import { HelpPanelFrame } from "./HelpPanelFrame";

type PanelLoader = () => Promise<{ default: ComponentType<{ services?: HelpPanelServices }> }>;

// The panel, the guide loader and the markdown renderer are a separate chunk:
// nothing of them is fetched until help is first opened.
const importPanel: PanelLoader = () => import("./HelpPanel").then((m) => ({ default: m.HelpPanel }));
// lazy() keeps a failure for good, so Retry replaces this.
let sharedPanel = lazy(importPanel);

// Stands where the panel will be while it downloads, or when it cannot.
function PanelShell({ failed, children }: { failed?: boolean; children: ReactNode }) {
  const { t } = useTranslation("help");
  const { closePanel } = useHelpPanel();
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      closePanel();
    }
  };

  return (
    <HelpPanelFrame
      role={failed ? "region" : undefined}
      aria-labelledby={failed ? "help-panel-heading" : undefined}
      onKeyDown={onKeyDown}
    >
      <Box sx={{ px: 2, py: 1.5, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Typography id="help-panel-heading" component="h2" variant="h6" tabIndex={-1} ref={headingRef}>
          {t("panel.title")}
        </Typography>
        <IconButton aria-label={t("panel.closeAria")} onClick={closePanel} size="small">
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>
      <Box sx={{ px: 2 }}>{children}</Box>
    </HelpPanelFrame>
  );
}

// Help fails on its own: without this a failed download reaches the app's
// boundary and replaces every screen, unsaved entries included.
class PanelBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    reportClientError({ error, source: "errorBoundary", componentStack: errorInfo.componentStack ?? undefined });
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function HelpPanelSlot({ services, loadPanel }: { services?: HelpPanelServices; loadPanel?: PanelLoader }) {
  const { t } = useTranslation("help");
  const { open } = useHelpPanel();
  const [Panel, setPanel] = useState(() => (loadPanel ? lazy(loadPanel) : sharedPanel));
  const [attempt, setAttempt] = useState(0);
  if (!open) return null;

  const retry = () => {
    const next = lazy(loadPanel ?? importPanel);
    if (!loadPanel) sharedPanel = next;
    setPanel(next);
    setAttempt((n) => n + 1);
  };

  return (
    <PanelBoundary
      key={attempt}
      fallback={
        <PanelShell failed>
          <Alert severity="error" action={<Button color="inherit" size="small" onClick={retry}>{t("shared.retry")}</Button>}>
            {t("panel.loadFailed")}
          </Alert>
        </PanelShell>
      }
    >
      <Suspense
        fallback={
          <PanelShell>
            <Box role="status" aria-label={t("panel.loadingHelp")} sx={{ display: "flex", justifyContent: "center", py: 4 }}>
              <CircularProgress aria-hidden />
            </Box>
          </PanelShell>
        }
      >
        <Panel services={services} />
      </Suspense>
    </PanelBoundary>
  );
}
