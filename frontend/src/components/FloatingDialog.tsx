import { DialogProps, SxProps, Theme } from "@mui/material";
import { ReactNode, RefObject } from "react";
import { AppDialog } from "./AppDialog";

interface FloatingDialogProps {
  open: boolean;
  title: ReactNode;
  // Status chips and buttons beside the title, outside the heading.
  titleActions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
  // Defaults to "md" - the size every existing consumer needs. Only pass
  // this when a dialog genuinely needs more room (e.g. a multi-step
  // session wizard hosting a wide matrix panel).
  maxWidth?: DialogProps["maxWidth"];
  // Escape hatch for a dialog needing a branded/colored title bar (e.g. a
  // multi-step session workspace) instead of the default plain title row.
  // The built-in close button inherits titleSx's color, so setting a light
  // text color here (for a dark/branded bar) carries over to it too.
  titleSx?: SxProps<Theme>;
  // Escape hatch for a dialog needing a taller/fixed-height Paper (e.g. a
  // wizard that shouldn't reflow height as it moves between steps).
  paperSx?: SxProps<Theme>;
  // Fixed content rendered between the title bar and the scrollable body -
  // e.g. a step indicator that shouldn't scroll away with the content.
  subHeader?: ReactNode;
  // In bench mode (a shared touch tablet) the dialog takes the whole screen.
  // Opt-in so existing dialogs keep their size.
  benchFullScreen?: boolean;
  // Focused once the dialog has finished opening, unless a control in the body already has focus.
  initialFocusRef?: RefObject<HTMLElement | null>;
  // Runs once the dialog has finished opening. A destructive dialog uses it to put focus on Cancel.
  onEntered?: () => void;
  // Runs once the dialog's exit transition finishes. Useful for restoring focus to the opener.
  onExited?: () => void;
  // Opt-out of MUI's built-in restoreFocus when the caller manages focus restoration itself.
  disableRestoreFocus?: boolean;
  // Renders subHeader inside the scrollable body instead of fixing it above DialogContent.
  subHeaderScrolls?: boolean;
  // Blocks Escape, backdrop and close-button dismissal while a write is in flight.
  busy?: boolean;
}

// Every laboratory process opens as a modal/floating page - "No
// navigation between pages. Analyst focuses only on one task."
export function FloatingDialog({
  open,
  title,
  titleActions,
  onClose,
  children,
  actions,
  maxWidth = "md",
  titleSx,
  paperSx,
  subHeader,
  benchFullScreen,
  initialFocusRef,
  onEntered,
  onExited,
  disableRestoreFocus,
  subHeaderScrolls,
  busy = false
}: FloatingDialogProps) {
  return (
    <AppDialog
      open={open}
      title={title}
      titleActions={titleActions}
      onClose={onClose}
      actions={actions}
      maxWidth={maxWidth}
      titleSx={titleSx}
      paperSx={paperSx}
      subHeader={subHeader}
      subHeaderScrolls={subHeaderScrolls}
      dividers
      showClose
      mobileFullScreen
      benchFullScreen={benchFullScreen}
      busy={busy}
      initialFocusRef={initialFocusRef}
      onEntered={onEntered}
      onExited={onExited}
      disableRestoreFocus={disableRestoreFocus}
    >
      {children}
    </AppDialog>
  );
}
