import { useEffect, useState, type ReactNode } from "react";
import { Box, Button, Tab, Tabs, Typography, useMediaQuery, useTheme } from "@mui/material";
import { AppDialog } from "../../../../components/AppDialog";
import { ConfirmationDialog } from "../../../../components/ConfirmationDialog";
import { useTranslation } from "../../../../i18n";

interface Props {
  open: boolean;
  title: string;
  // Named in full screen instead of the title: the document code.
  shortTitle: string;
  badges?: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  // Something was typed or chosen: leaving asks first.
  dirty: boolean;
  busy?: boolean;
  // The PDF side; it is handed the full-screen switch.
  pdf: (onFullScreen: (() => void) | undefined) => ReactNode;
  panel: ReactNode;
  // Name of the second tab on a phone, and of the panel switch in full screen.
  panelLabel: string;
  // Choices and fields of the decision, with the button that sends it. Null when this person has none to take.
  decision: { fields: ReactNode; submit: ReactNode } | null;
  // What went wrong with a decision, with its way out: the phone sheet covers the panel, so it shows it too.
  alert?: ReactNode;
  // Said beside Close when there is no decision, or under it.
  note?: ReactNode;
  closeLabel: string;
}

const target = { minHeight: { xs: 44, sm: 36 } } as const;

/**
 * A wide workspace over the record: the PDF beside what is decided about it, and a decision bar that stays in
 * view. On a phone the two are tabs and the decision opens from "Decide".
 */
export function WorkspaceWindow({
  open, title, shortTitle, badges, subtitle, onClose, dirty, busy, pdf, panel, panelLabel, decision, alert, note, closeLabel
}: Props) {
  const { t } = useTranslation("documentControl");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [full, setFull] = useState(false);
  const [panelShown, setPanelShown] = useState(true);
  const [tab, setTab] = useState<"document" | "panel">("document");
  const [deciding, setDeciding] = useState(false);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFull(false);
    setPanelShown(true);
    setTab("document");
    setDeciding(false);
    setAsking(false);
  }, [open]);

  // The decision went away under the open sheet (a reload): show the panel, which says why.
  const hasDecision = !!decision;
  useEffect(() => {
    if (deciding && !hasDecision) {
      setDeciding(false);
      setTab("panel");
    }
  }, [deciding, hasDecision]);

  const leave = () => {
    if (dirty) setAsking(true);
    else onClose();
  };

  const closeButton = (
    <Button type="button" color="inherit" onClick={leave} disabled={busy} sx={target}>{closeLabel}</Button>
  );

  let actions: ReactNode = null;
  if (!full) {
    actions = isPhone && decision ? (
      <Button type="button" variant="contained" fullWidth onClick={() => setDeciding(true)} sx={target}>{t("workspace.decide")}</Button>
    ) : (
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 1.5, width: "100%" }}>
        <Box sx={{ flex: "1 1 420px", minWidth: 0, display: "grid", gap: 1 }}>
          {decision?.fields}
          {note && <Typography variant="caption" sx={{ color: "text.secondary" }}>{note}</Typography>}
        </Box>
        <Box sx={{ display: "flex", gap: 1, marginInlineStart: "auto" }}>
          {closeButton}
          {decision?.submit}
        </Box>
      </Box>
    );
  }

  const showPdf = full || !isPhone || tab === "document";
  const showPanel = full ? panelShown : !isPhone || tab === "panel";

  return (
    <>
      <AppDialog
        open={open}
        onClose={full ? () => setFull(false) : leave}
        busy={busy}
        showClose={!full}
        closeOnBackdrop={false}
        maxWidth={false}
        title={
          full ? (
            <Typography component="span" sx={{ fontWeight: 700 }}>{shortTitle}</Typography>
          ) : (
            <>
              <Typography component="span" variant="h6" sx={{ fontWeight: 700, marginInlineEnd: 1 }}>{title}</Typography>
              <Box component="span" sx={{ display: "inline-flex", flexWrap: "wrap", gap: 1, verticalAlign: "middle" }}>{badges}</Box>
              {subtitle && (
                <Typography component="span" sx={{ display: "block", fontSize: 13, color: "text.secondary" }}>{subtitle}</Typography>
              )}
            </>
          )
        }
        titleActions={full ? (
          <>
            <Button type="button" variant="outlined" size="small" onClick={() => setPanelShown((v) => !v)} sx={target}>
              {panelShown ? t("workspace.hidePanel", { panel: panelLabel }) : t("workspace.showPanel", { panel: panelLabel })}
            </Button>
            <Button type="button" variant="outlined" size="small" onClick={() => setFull(false)} sx={target}>{t("workspace.exitFullScreen")}</Button>
          </>
        ) : undefined}
        paperSx={{
          width: full ? "100vw" : "min(1340px, calc(100vw - 24px))",
          height: full ? "100vh" : "calc(100vh - 16px)",
          maxWidth: "none",
          maxHeight: "none",
          m: full ? 0 : 1,
          "& .MuiDialogContent-root": { p: 0, flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" },
          "& .MuiDialogActions-root": { borderTop: 1, borderColor: "divider", px: 2, py: 1.25 }
        }}
        subHeader={isPhone && !full ? (
          <Tabs value={tab} onChange={(_, next: "document" | "panel") => setTab(next)} variant="fullWidth" aria-label={t("workspace.parts")}>
            <Tab value="document" label={t("workspace.document")} sx={target} />
            <Tab value="panel" label={panelLabel} sx={target} />
          </Tabs>
        ) : undefined}
        actions={actions}
      >
        <Box sx={{ flex: 1, minHeight: 0, display: "flex" }}>
          {/* Hidden, never removed: the PDF keeps its place and is not downloaded again, typed text stays. */}
          <Box hidden={!showPdf} sx={{ flex: 62, minWidth: 0, minHeight: 0, overflow: "auto", bgcolor: "background.default", ...(!showPdf && { display: "none" }) }}>
            {pdf(full ? undefined : () => setFull(true))}
          </Box>
          <Box hidden={!showPanel} sx={{ flex: 38, minWidth: 0, minHeight: 0, overflow: "auto", p: 2, borderInlineStart: { sm: 1 }, borderColor: { sm: "divider" }, display: showPanel ? "flex" : "none", flexDirection: "column", gap: 1.5 }}>
            {panel}
          </Box>
        </Box>
      </AppDialog>

      {/* The phone sheet. A dialog, not a drawer, so that a signature window opened from it lies above it. */}
      <AppDialog
        open={open && isPhone && deciding && !!decision}
        title={t("workspace.decide")}
        onClose={() => setDeciding(false)}
        busy={busy}
        mobileFullScreen={false}
        paperSx={{ position: "fixed", bottom: 0, m: 0, width: "100%", maxWidth: "100%", borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}
        actions={
          <>
            <Button type="button" color="inherit" onClick={() => setDeciding(false)} disabled={busy} sx={target}>{t("workspace.close")}</Button>
            {decision?.submit}
          </>
        }
      >
        <Box sx={{ display: "grid", gap: 1 }}>
          {alert}
          {decision?.fields}
          {note && <Typography variant="caption" sx={{ color: "text.secondary" }}>{note}</Typography>}
        </Box>
      </AppDialog>

      <ConfirmationDialog
        open={asking}
        destructive
        title={t("window.discardTitle")}
        message={t("window.discardMessage")}
        confirmText={t("window.discardConfirm")}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          onClose();
        }}
      />
    </>
  );
}
