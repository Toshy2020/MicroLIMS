import { useId, useRef } from "react";
import type { ReactNode } from "react";
import { Box, Button, CircularProgress, Typography } from "@mui/material";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import { useTranslation } from "../i18n";
import { AppDialog } from "./AppDialog";

interface ConfirmationDialogProps {
  open: boolean;
  message: ReactNode;
  title?: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
  // Disables both buttons and shows progress on the confirm button while the
  // confirmed action runs, so it cannot be submitted twice.
  loading?: boolean;
  // Disables only the confirm button without putting the dialog itself in busy mode.
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  // Runs once the dialog has finished closing, so a caller can move focus after the modal has let go of it.
  onClosed?: () => void;
}

// The one confirmation dialog for the app. Destructive confirmations put the
// initial focus on Cancel, so an accidental Enter never deletes or rejects.
export function ConfirmationDialog({
  open,
  message,
  title,
  confirmText,
  cancelText,
  destructive = false,
  loading = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
  onClosed
}: ConfirmationDialogProps) {
  const { t } = useTranslation();
  const messageId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <AppDialog
      open={open}
      title={title ?? t("dialog.confirmTitle")}
      titleIcon={destructive ? <WarningAmberRoundedIcon color="error" /> : undefined}
      onClose={onCancel}
      maxWidth="xs"
      showClose={false}
      mobileFullScreen={false}
      busy={loading}
      role={destructive ? "alertdialog" : "dialog"}
      describedBy={messageId}
      initialFocusRef={cancelRef}
      onExited={onClosed}
      actions={
        <>
          <Button ref={cancelRef} onClick={onCancel} disabled={loading} autoFocus>{cancelText ?? t("actions.cancel")}</Button>
          <Button
            onClick={onConfirm}
            variant="contained"
            color={destructive ? "error" : "primary"}
            disabled={loading || confirmDisabled}
            startIcon={loading ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            {confirmText ?? t("actions.confirm")}
          </Button>
        </>
      }
    >
      {typeof message === "string" ? (
        <Typography id={messageId} variant="body2">{message}</Typography>
      ) : (
        <Box id={messageId} sx={{ typography: "body2" }}>{message}</Box>
      )}
    </AppDialog>
  );
}
