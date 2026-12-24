import React, { useEffect, useId, useRef, useState } from "react";
import {
  Button,
  TextField,
  Typography,
  Box,
  Alert,
  CircularProgress,
  Paper,
  Divider,
  InputAdornment,
  IconButton,
  Stack
} from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import VerifiedUserIcon from "@mui/icons-material/VerifiedUser";
import { AppDialog } from "../../../components/AppDialog";
import { useTranslation } from "../../../i18n";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";

interface ElectronicSignatureDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (password: string) => Promise<void>;
  documentCode: string;
  documentTitle: string;
  revisionNumber: string;
  signerFullName: string;
  signerUsername: string;
  signerRole?: string;
  // Set only when the task was assigned to someone other than the person signing.
  assignedApprover?: { fullName: string; username: string };
  meaning?: string;
  meaningTranslation?: string;
}

export const ElectronicSignatureDialog: React.FC<ElectronicSignatureDialogProps> = ({
  open,
  onClose,
  onConfirm,
  documentCode,
  documentTitle,
  revisionNumber,
  signerFullName,
  signerUsername,
  signerRole,
  assignedApprover,
  meaning = "Approved",
  meaningTranslation
}) => {
  const { t } = useTranslation("documentControl");
  const formId = useId();
  const resolvedSignerRole = signerRole ?? t("approval.designatedApproverRole");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!open) inFlightRef.current = false;
  }, [open]);

  const handleSign = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (signing || inFlightRef.current) return;
    if (!password) {
      setError(t("signatureDialog.passwordRequired"));
      return;
    }

    inFlightRef.current = true;
    try {
      setSigning(true);
      setError(null);
      await onConfirm(password);
      setPassword("");
      onClose();
    } catch (err: unknown) {
      setError(serverMessage(err) ?? getErrorMessage(err, t("signatureDialog.authFailed")));
    } finally {
      inFlightRef.current = false;
      setSigning(false);
    }
  };

  const handleClose = () => {
    if (!signing) {
      setPassword("");
      setError(null);
      onClose();
    }
  };

  return (
    <AppDialog
      open={open}
      title={t("signatureDialog.title")}
      titleIcon={<VerifiedUserIcon color="primary" />}
      titleSx={{ fontWeight: 700 }}
      maxWidth="sm"
      dividers
      showClose={false}
      busy={signing}
      onClose={handleClose}
      actions={
        <>
          <Button onClick={handleClose} disabled={signing}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="contained"
            color="success"
            disabled={signing || !password.trim()}
            startIcon={signing ? <CircularProgress size={16} color="inherit" /> : <LockIcon />}
          >
            {signing ? t("signatureDialog.signing") : t("signatureDialog.submit")}
          </Button>
        </>
      }
    >
      <Box component="form" id={formId} onSubmit={handleSign}>
        <Stack spacing={2}>
          {error && (
            <Alert severity="error">
              {error}
            </Alert>
          )}

          {/* Legal / Regulatory Notice */}
          <Alert
            severity="warning"
            icon={<LockIcon fontSize="inherit" />}
            sx={{
              bgcolor: (theme) => theme.custom.status.inconclusive.bg,
              border: "1px solid",
              borderColor: (theme) => theme.custom.status.inconclusive.border}}
          >
            <Typography variant="caption" sx={{ fontWeight: 600, display: "block" }}>
              {t("signatureDialog.statutoryTitle")}
            </Typography>
            <Typography variant="caption">
              {t("signatureDialog.statutoryBody")}
            </Typography>
          </Alert>

          {/* Signature Manifest Card */}
          <Paper variant="outlined" sx={{ p: 2, bgcolor: "background.default"}}>
            <Typography
              variant="caption"
              sx={{
                color: "text.secondary",
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: 0.5,
                display: "block",
                mb: 1
              }}>
              {t("signatureDialog.attributionTitle")}
            </Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
              <Box>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>{t("signatureDialog.documentCode")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{documentCode}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>{t("signatureDialog.revisionNumber")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{t("common.rev", { number: revisionNumber })}</Typography>
              </Box>
              <Box sx={{ gridColumn: "span 2" }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>{t("signatureDialog.documentTitle")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>{documentTitle}</Typography>
              </Box>
            </Box>
            <Divider sx={{ my: 1.5 }} />
            {assignedApprover && (
              <Typography variant="body2" role="note" sx={{ mb: 1, fontWeight: 600 }}>
                {t("signatureDialog.assignedNotice", {
                  assignedName: assignedApprover.fullName,
                  assignedUsername: assignedApprover.username,
                  signerName: signerFullName,
                  signerUsername
                })}
              </Typography>
            )}
            <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
              <Box>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>{t("signatureDialog.signerName")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{signerFullName}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>{t("signatureDialog.username")}</Typography>
                <Typography variant="body2">{signerUsername}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>{t("signatureDialog.signerRole")}</Typography>
                <Typography variant="body2">{resolvedSignerRole}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>{t("signatureDialog.signatureMeaning")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700, color: "success.main" }}>
                  {meaningTranslation && meaningTranslation !== meaning ? `${meaning} (${meaningTranslation})` : meaning}
                </Typography>
              </Box>
            </Box>
          </Paper>

          {/* Password Re-Entry Field */}
          <TextField
            label={t("signatureDialog.passwordLabel")}
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            required
            fullWidth
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={signing}
            placeholder={t("signatureDialog.passwordPlaceholder")}
            helperText={t("signatureDialog.passwordHelper")}
            slotProps={{
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      aria-label={t("signatureDialog.togglePasswordAria")}
                      onClick={() => setShowPassword(!showPassword)}
                      edge="end"
                    >
                      {showPassword ? <VisibilityOff /> : <Visibility />}
                    </IconButton>
                  </InputAdornment>
                )
              }
            }}
          />
          <button type="submit" hidden tabIndex={-1} aria-hidden="true" disabled={signing || !password.trim()} />
        </Stack>
      </Box>
    </AppDialog>
  );
};