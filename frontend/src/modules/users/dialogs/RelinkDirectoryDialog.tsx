import { useEffect, useState } from "react";
import { Stack, TextField, Typography } from "@mui/material";
import { Trans } from "react-i18next";
import { toast } from "sonner";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { Ltr } from "../../../components/Ltr";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../i18n";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { UserRecord, UserService } from "../services/UserService";

export interface RelinkDirectoryDialogProps {
  open: boolean;
  user: UserRecord | null;
  onClose: () => void;
  onRelinked: () => void;
}

/** Clears a user's company account link so it can be linked again; a reason is mandatory. */
export function RelinkDirectoryDialog({ open, user, onClose, onRelinked }: RelinkDirectoryDialogProps) {
  const { t } = useTranslation("users");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const guard = useDiscardGuard(reason !== "", onClose);

  useEffect(() => {
    if (!open) { setReason(""); setSubmitting(false); }
  }, [open, user?.id]);

  const trimmed = reason.trim();

  const submit = async () => {
    if (!user || !trimmed || submitting) return;
    setSubmitting(true);
    try {
      await UserService.relinkDirectory(user.id, trimmed);
      toast.success(t("relink.success", { username: user.username }));
      onRelinked();
      onClose();
    } catch (err: unknown) {
      toast.error(serverMessage(err) ?? getErrorMessage(err, t("relink.error")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <ConfirmationDialog
        open={open}
        title={t("relink.title", { username: user?.username ?? "" })}
        confirmText={t("relink.submit")}
        loading={submitting}
        confirmDisabled={!trimmed}
        onConfirm={submit}
        onCancel={guard.requestClose}
        message={
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            <Typography variant="body2">
              <Trans
                i18nKey="relink.message"
                ns="users"
                values={{ fullName: user?.fullName ?? "", username: user?.username ?? "" }}
                components={{ user: <strong />, ltr: <Ltr>{null}</Ltr> }}
              />
            </Typography>
          <TextField
            label={t("fields.reason")} size="small" multiline minRows={2} value={reason} required fullWidth
            onChange={(e) => setReason(e.target.value)} disabled={submitting}
            placeholder={t("relink.reasonPlaceholder")}
          />
          </Stack>
        }
      />
      {guard.confirmation}
    </>
  );
}
