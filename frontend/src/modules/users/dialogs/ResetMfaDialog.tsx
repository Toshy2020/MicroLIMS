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

export interface ResetMfaDialogProps {
  open: boolean;
  user: UserRecord | null;
  onClose: () => void;
  onReset: () => void;
}

/** Destructive confirmation dialog for resetting another user's second factor with mandatory reason. */
export function ResetMfaDialog({ open, user, onClose, onReset }: ResetMfaDialogProps) {
  const { t } = useTranslation("users");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const guard = useDiscardGuard(reason !== "", onClose);

  useEffect(() => {
    if (!open) {
      setReason("");
      setSubmitting(false);
    }
  }, [open, user?.id]);

  const trimmedReason = reason.trim();

  const submit = async () => {
    if (!user || !trimmedReason || submitting) return;
    setSubmitting(true);
    try {
      await UserService.resetMfa(user.id, trimmedReason);
      toast.success(t("resetMfa.success", { username: user.username }));
      onReset();
      onClose();
    } catch (err: unknown) {
      toast.error(serverMessage(err) ?? getErrorMessage(err, t("resetMfa.error")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <ConfirmationDialog
        open={open}
        destructive
        title={t("resetMfa.title", { username: user?.username ?? "" })}
        confirmText={t("resetMfa.submit")}
        loading={submitting}
        confirmDisabled={!trimmedReason}
        onConfirm={submit}
        onCancel={guard.requestClose}
        message={
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            <Typography variant="body2">
              <Trans
                i18nKey="resetMfa.message"
                ns="users"
                values={{ fullName: user?.fullName ?? "", username: user?.username ?? "" }}
                components={{ user: <strong />, ltr: <Ltr>{null}</Ltr> }}
              />
            </Typography>
          <TextField
            label={t("fields.reason")} size="small" multiline minRows={2} value={reason} required fullWidth
            onChange={(e) => setReason(e.target.value)} disabled={submitting}
            placeholder={t("resetMfa.reasonPlaceholder")}
          />
          </Stack>
        }
      />
      {guard.confirmation}
    </>
  );
}
