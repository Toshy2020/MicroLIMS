import { useId, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import {
  Box,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Tooltip,
  useMediaQuery,
  useTheme
} from "@mui/material";
import type { DialogProps, SxProps, Theme } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { useTranslation } from "../i18n";
import { BENCH_MIN_TARGET } from "../theme/benchTheme";

const OFFICE_MIN_TARGET = 24;

export interface AppDialogProps {
  open: boolean;
  /**
   * Dialog heading rendered inside a real `<h2>` element and wired to the
   * dialog's `aria-labelledby`. Pass styled text using `<Typography component="span">`
   * (never a heading element such as `<h1>`-`<h6>`) to avoid nested headings.
   */
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
  /** Optional decorative icon shown before the title, outside the dialog's accessible name. */
  titleIcon?: ReactNode;
  /** Status chips and buttons beside the title, outside the heading. They move to their own row when space is short. */
  titleActions?: ReactNode;
  /** Defaults to `"sm"`. */
  maxWidth?: DialogProps["maxWidth"];
  /** Escape hatch for a branded/coloured title bar; the heading and close button inherit its colour. */
  titleSx?: SxProps<Theme>;
  /** Escape hatch for dialog paper sizing or surface overrides. */
  paperSx?: SxProps<Theme>;
  /** Optional content rendered between the title bar and scrollable body (or inside the body when `subHeaderScrolls`). */
  subHeader?: ReactNode;
  /** Renders `subHeader` inside the scrollable `DialogContent` instead of fixing it above it. */
  subHeaderScrolls?: boolean;
  /** Draws top/bottom dividers on `DialogContent`. */
  dividers?: boolean;
  /** Shows the header close button (default `true`). */
  showClose?: boolean;
  /** Uses full-screen layout below the `sm` breakpoint (default `true`). */
  mobileFullScreen?: boolean;
  /** Opt-in full-screen layout when bench mode (`theme.custom.bench`) is active. */
  benchFullScreen?: boolean;
  /** ARIA role for the dialog surface (default `"dialog"`). */
  role?: "dialog" | "alertdialog";
  /** ID of an element inside the dialog describing its content (`aria-describedby`). */
  describedBy?: string;
  /** Blocks Escape, backdrop and close-button dismissal, disables the close button, keeps content visible, and sets `aria-busy`. */
  busy?: boolean;
  /**
   * Element to focus once the dialog finishes opening. Runs in `onEntered` so it
   * wins over MUI's focus handling during the fade-in transition, while never
   * stealing focus from a control inside the body that already has it.
   */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Runs once the dialog's enter transition finishes (after `initialFocusRef` handling). */
  onEntered?: () => void;
  /** Runs once the dialog's exit transition finishes. */
  onExited?: () => void;
  /** Opts out of MUI's built-in focus restoration when the caller manages it. */
  disableRestoreFocus?: boolean;
  /** Allows closing by clicking the backdrop (default `true`). */
  closeOnBackdrop?: boolean;
}

function toSxArray(sx?: SxProps<Theme>) {
  if (!sx) return [];
  return Array.isArray(sx) ? sx : [sx];
}

// Shared base dialog primitive for MicroLIMS. Owns layout, accessibility,
// responsive full-screen behaviour, dismissal guards and focus timing only;
// it owns no signature, permission or submit logic.
export function AppDialog({
  open,
  title,
  onClose,
  children,
  actions,
  titleIcon,
  titleActions,
  maxWidth = "sm",
  titleSx,
  paperSx,
  subHeader,
  subHeaderScrolls = false,
  dividers = false,
  showClose = true,
  mobileFullScreen = true,
  benchFullScreen = false,
  role = "dialog",
  describedBy,
  busy = false,
  initialFocusRef,
  onEntered,
  onExited,
  disableRestoreFocus,
  closeOnBackdrop = true
}: AppDialogProps) {
  const theme = useTheme();
  const { t } = useTranslation();
  const titleId = useId();
  const titleBarId = useId();
  const contentRef = useRef<HTMLDivElement | null>(null);

  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const isBench = Boolean(theme.custom?.bench);
  const fullScreen = (mobileFullScreen && isMobile) || (isBench && benchFullScreen);
  const minCloseTarget = isBench ? BENCH_MIN_TARGET : OFFICE_MIN_TARGET;

  const handleDialogClose = (event: object, reason: "backdropClick" | "escapeKeyDown") => {
    if ("stopPropagation" in event && typeof event.stopPropagation === "function") {
      event.stopPropagation();
    }
    if (busy) return;
    if (reason === "backdropClick" && !closeOnBackdrop) return;
    onClose();
  };

  const handleEntered = () => {
    if (initialFocusRef?.current) {
      const active = document.activeElement;
      const bodyControlHasFocus = Boolean(
        active && active !== contentRef.current && contentRef.current?.contains(active)
      );
      if (!bodyControlHasFocus) {
        initialFocusRef.current.focus();
      }
    }
    onEntered?.();
  };

  const hasSubHeader = subHeader != null && subHeader !== false;
  const hasTitleActions = titleActions != null && titleActions !== false;
  const hasActions = actions != null && actions !== false;

  // Full screen means the whole screen: it comes last, so a caller's radius or height limit applies to the card only.
  const paperSxList: SxProps<Theme> = [
    ...toSxArray(paperSx),
    ...(fullScreen
      ? [{
          // The class raises the specificity: the theme's phone rule (12px margins) sits in a media query and would win.
          "&.MuiDialog-paperFullScreen": { margin: 0, width: "100%", maxWidth: "100%", height: "100%", maxHeight: "none", borderRadius: 0 }
        }]
      : [])
  ];

  const titleSxList: SxProps<Theme> = [
    {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 1,
      flexShrink: 0
    },
    ...toSxArray(titleSx)
  ];

  return (
    <Dialog
      open={open}
      onClose={handleDialogClose}
      maxWidth={maxWidth}
      fullWidth
      fullScreen={fullScreen}
      role={role}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      disableRestoreFocus={disableRestoreFocus}
      onClick={(e) => e.stopPropagation()}
      slotProps={{
        paper: {
          "aria-busy": busy || undefined,
          sx: paperSxList
        },
        transition: {
          onEntered: handleEntered,
          onExited
        }
      }}
    >
      <DialogTitle id={titleBarId} component="div" sx={titleSxList}>
        {titleIcon != null && titleIcon !== false && (
          <Box
            component="span"
            aria-hidden="true"
            sx={{
              display: "inline-flex",
              alignItems: "center",
              minHeight: "1.4em",
              flexShrink: 0
            }}
          >
            {titleIcon}
          </Box>
        )}
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, flex: 1, minWidth: 0 }}>
          {/* break-word for the same reason as the body: badges in a title must not squeeze its text to single letters. */}
          <Box
            component="h2"
            id={titleId}
            sx={{
              m: 0,
              p: 0,
              flex: "1 1 12rem",
              minWidth: 0,
              font: "inherit",
              color: "inherit",
              overflowWrap: "break-word"
            }}
          >
            {title}
          </Box>
          {hasTitleActions && (
            <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>{titleActions}</Box>
          )}
        </Box>
        {showClose && (
          <Tooltip title={t("dialog.close")}>
            {/* The tooltip would name this wrapper; the button inside has its own name. */}
            <Box
              component="span"
              aria-label={undefined}
              sx={{
                display: "inline-flex",
                marginInlineStart: "auto",
                marginInlineEnd: -0.75,
                mt: -0.25,
                flexShrink: 0
              }}
            >
              <IconButton
                onClick={(e) => {
                  e.stopPropagation();
                  if (!busy) onClose();
                }}
                disabled={busy}
                size="small"
                aria-label={t("dialog.closeDialog")}
                sx={{
                  color: "inherit",
                  minWidth: minCloseTarget,
                  minHeight: minCloseTarget
                }}
              >
                <CloseIcon />
              </IconButton>
            </Box>
          </Tooltip>
        )}
      </DialogTitle>
      {hasSubHeader && !subHeaderScrolls && (
        <Box sx={{ flexShrink: 0 }}>{subHeader}</Box>
      )}
      <DialogContent
        ref={contentRef}
        dividers={dividers}
        // break-word, not anywhere: "anywhere" lets a wide result table shrink its columns to single letters.
        sx={{ minWidth: 0, overflowWrap: "break-word" }}
      >
        {hasSubHeader && subHeaderScrolls && subHeader}
        {children}
      </DialogContent>
      {hasActions && (
        <DialogActions sx={{ flexShrink: 0, flexWrap: "wrap" }}>
          {actions}
        </DialogActions>
      )}
    </Dialog>
  );
}
