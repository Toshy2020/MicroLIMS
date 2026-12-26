import { useCallback, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Stack,
  TextField,
  Typography
} from "@mui/material";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import { toast } from "sonner";
import { Trans } from "react-i18next";
import { Ltr } from "../../../components/Ltr";
import { i18n, useTranslation } from "../../../i18n";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import { DialogBodySkeleton } from "../../../components/DialogBodySkeleton";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { SectionTitle } from "../../../components/SectionTitle";
import { ToneBadge } from "../../../components/StatusBadge";
import { EmptyState } from "../../../components/lab/EmptyState";
import { FormDialog } from "../../../components/lab/FormDialog";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { describeUserAgent } from "../../../utils/describeUserAgent";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { mfaService, type MfaStatus, type TrustedDeviceInfo } from "../services/mfaService";
import { MfaStatusRefreshContext } from "../mfaStatusRefresh";
import { AuthenticatedEnrolmentFlow } from "./EnrolmentSteps";
import { MfaCodeField } from "./MfaCodeField";
import { RecoveryCodesPanel } from "./RecoveryCodesPanel";

// Sign-in reports the count after a recovery code is used but has no "running low" threshold, so this one is the page's.
const FEW_RECOVERY_CODES = 2;

function useFactorTypeLabel() {
  const { t } = useTranslation("account");
  return (type: string | null | undefined): string =>
    type === "HardwareToken" ? t("security.hardwareToken") : t("security.authenticatorApp");
}

function SecurityField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Box sx={{ mb: 1.5, "&:last-of-type": { mb: 0 } }}>
      <Typography component="dt" variant="caption" sx={{ color: "text.secondary" }}>
        {label}
      </Typography>
      <Typography component="dd" sx={{ m: 0, fontWeight: 600 }}>
        {value}
      </Typography>
    </Box>
  );
}

interface RemoveFactorDialogProps {
  open: boolean;
  onClose: () => void;
  onRemoved: () => void;
  onExited: () => void;
}

function RemoveFactorDialog({ open, onClose, onRemoved, onExited }: RemoveFactorDialogProps) {
  const { t } = useTranslation("account");
  const formId = useId();
  const messageId = useId();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const discardGuard = useDiscardGuard(open && (password !== "" || code !== ""), () => { if (!submitting) onClose(); });

  useEffect(() => {
    if (!open) {
      setPassword("");
      setCode("");
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await mfaService.removeFactor(password, code);
      toast.success(t("security.removed"));
      onRemoved();
    } catch (err: unknown) {
      const msg = serverMessage(err) ?? getErrorMessage(err, t("security.removeFailed"));
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <><Dialog
      open={open}
      onClose={submitting ? undefined : discardGuard.requestClose}
      maxWidth="xs"
      fullWidth
      role="alertdialog"
      aria-describedby={messageId}
      slotProps={{ transition: { onExited } }}
    >
      <DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <WarningAmberRoundedIcon color="error" aria-hidden />
        {t("security.removeTitle")}
      </DialogTitle>
      <DialogContent>
        <Typography id={messageId} variant="body2" sx={{ mb: 2 }}>
          {t("security.removeMessage")}
        </Typography>
        <Box
          component="form"
          id={formId}
          onSubmit={handleSubmit}
          noValidate
          sx={{ display: "flex", flexDirection: "column", gap: 2 }}
        >
          {error && <Alert severity="error" role="alert">{error}</Alert>}
          <TextField
            label={t("security.password")}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            disabled={submitting}
            fullWidth
            slotProps={{
              inputLabel: { required: false },
              htmlInput: { required: true }
            }}
          />
          <MfaCodeField value={code} onChange={setCode} disabled={submitting} />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={discardGuard.requestClose} disabled={submitting} autoFocus>
          {t("security.cancel")}
        </Button>
        <Button
          type="submit"
          form={formId}
          variant="contained"
          color="error"
          disabled={submitting || !password || code.length < 6}
          startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : undefined}
        >
          {t("security.removeTitle")}
        </Button>
      </DialogActions>
    </Dialog>
    {discardGuard.confirmation}</>
  );
}

/**
 * Self-service MFA status, setup, recovery-code regeneration, removal, and trusted computers.
 */
export function ProfileSecuritySection() {
  const { t } = useTranslation("account");
  const factorTypeLabel = useFactorTypeLabel();
  const refreshShellStatus = useContext(MfaStatusRefreshContext);
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [setupOpen, setSetupOpen] = useState(false);

  const [regenOpen, setRegenOpen] = useState(false);
  const [regenPassword, setRegenPassword] = useState("");
  const [regenCode, setRegenCode] = useState("");
  const [regenError, setRegenError] = useState<string | null>(null);
  const [regenSubmitting, setRegenSubmitting] = useState(false);
  const [regeneratedCodes, setRegeneratedCodes] = useState<string[] | null>(null);

  // New recovery codes are shown once, so closing their window unsaved asks first.
  const [askClose, setAskClose] = useState<"setup" | "regenerate" | null>(null);
  // While the server is confirming, closing would lose codes that were never shown.
  const [setupConfirming, setSetupConfirming] = useState(false);
  const setupCodesShown = useRef(false);
  const setupCodesSaved = useRef(false);
  const regenCodesSaved = useRef(false);

  const [removeOpen, setRemoveOpen] = useState(false);

  const [forgetTarget, setForgetTarget] = useState<TrustedDeviceInfo | null>(null);
  const [forgetLoading, setForgetLoading] = useState(false);

  const reloadStatus = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    mfaService
      .getStatus(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setStatus(data);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setLoadError(serverMessage(err) ?? getErrorMessage(err, i18n.t("security.loadFailed", { ns: "account" })));
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [reloadNonce]);

  // Setting up or removing takes away the button that was used; without this the keyboard starts again at the top of the page.
  const factorCardRef = useRef<HTMLDivElement>(null);
  const focusCardWanted = useRef(false);
  const focusCardIfLost = useCallback(() => {
    if (!focusCardWanted.current || document.activeElement !== document.body) return;
    focusCardWanted.current = false;
    factorCardRef.current?.focus();
  }, []);

  const enrolled = status?.enrolled;
  const wasEnrolled = useRef(enrolled);
  useEffect(() => {
    const before = wasEnrolled.current;
    wasEnrolled.current = enrolled;
    if (before === undefined || before === enrolled) return;
    focusCardWanted.current = true;
    focusCardIfLost();
  }, [enrolled, focusCardIfLost]);

  // The new status can arrive while the window is still fading out. The window gives focus back
  // (to the button that is gone) just after it has left, so look again after that.
  const afterWindowLeft = () => window.setTimeout(focusCardIfLost, 0);

  const closeRegenDialog = () => {
    setRegenOpen(false);
    setRegenPassword("");
    setRegenCode("");
    setRegenError(null);
    setRegenSubmitting(false);
    setRegeneratedCodes(null);
  };
  const regenGuard = useDiscardGuard(
    regenOpen && !regeneratedCodes && (regenPassword !== "" || regenCode !== ""),
    () => { if (!regenSubmitting) closeRegenDialog(); }
  );

  const handleRegenSubmit = async () => {
    setRegenSubmitting(true);
    setRegenError(null);
    try {
      const res = await mfaService.regenerateRecoveryCodes(regenPassword, regenCode);
      setRegenPassword("");
      setRegenCode("");
      regenCodesSaved.current = false;
      setRegeneratedCodes(res.recoveryCodes);
    } catch (err: unknown) {
      const msg = serverMessage(err) ?? getErrorMessage(err, t("security.regenerateFailed"));
      setRegenError(msg);
      toast.error(msg);
    } finally {
      setRegenSubmitting(false);
    }
  };

  const handleConfirmForget = async () => {
    if (!forgetTarget || forgetLoading) return;
    setForgetLoading(true);
    try {
      await mfaService.forgetTrustedDevice(forgetTarget.id);
      setForgetTarget(null);
      toast.success(t("security.trustedRemoved"));
      reloadStatus();
    } catch (err: unknown) {
      toast.error(serverMessage(err) ?? getErrorMessage(err, t("security.trustedRemoveFailed")));
    } finally {
      setForgetLoading(false);
    }
  };

  const startAuthenticatedEnrolment = useCallback((password: string) => {
    return mfaService.startEnrolment(password);
  }, []);

  const confirmAuthenticatedEnrolment = useCallback(async (code: string) => {
    const result = await mfaService.confirmEnrolment(code);
    setupCodesShown.current = true;
    refreshShellStatus();
    return result;
  }, [refreshShellStatus]);

  const openSetup = () => {
    setupCodesShown.current = false;
    setupCodesSaved.current = false;
    setSetupOpen(true);
  };

  // Once the server has enrolled or regenerated, every way of closing reloads the status.
  const closeSetup = () => {
    setSetupOpen(false);
    if (setupCodesShown.current) {
      setupCodesShown.current = false;
      reloadStatus();
    }
  };

  const requestCloseSetup = () => {
    if (setupCodesShown.current && !setupCodesSaved.current) setAskClose("setup");
    else closeSetup();
  };

  const closeRegeneratedCodes = () => {
    closeRegenDialog();
    reloadStatus();
  };

  const requestCloseRegeneratedCodes = () => {
    if (!regenCodesSaved.current) setAskClose("regenerate");
    else closeRegeneratedCodes();
  };

  const closeUnsaved = () => {
    const which = askClose;
    setAskClose(null);
    if (which === "setup") closeSetup();
    else closeRegeneratedCodes();
  };

  return (
    <Box sx={{ minWidth: 0 }}>
      <SectionTitle>{t("security.title")}</SectionTitle>

      {loading && !status ? (
        <Paper sx={{ p: 2.5, maxWidth: 680 }}>
          <DialogBodySkeleton blocks={4} blockHeight={28} />
        </Paper>
      ) : loadError ? (
        <Alert
          severity="error"
          sx={{ maxWidth: 680 }}
          action={
            <Button color="inherit" size="small" onClick={reloadStatus}>
              {t("security.retry")}
            </Button>
          }
        >
          {loadError}
        </Alert>
      ) : status ? (
        <Stack spacing={3} sx={{ maxWidth: 680 }}>
          <Paper ref={factorCardRef} role="group" aria-label={t("security.secondFactor")} tabIndex={-1} sx={{ p: 2.5 }}>
            <Box component="dl" sx={{ m: 0 }}>
              <SecurityField
                label={t("security.secondFactor")}
                value={
                  status.enrolled ? (
                    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
                      <ToneBadge tone="notDetected" label={t("security.enrolled")} />
                      <span>{factorTypeLabel(status.type)}</span>
                    </Box>
                  ) : (
                    <ToneBadge tone="inconclusive" label={t("security.notEnrolled")} />
                  )
                }
              />
              {status.enrolled && status.confirmedAt && (
                <SecurityField
                  label={t("security.confirmed")}
                  value={formatDateTimeWithTimeZone(status.confirmedAt)}
                />
              )}
              {status.enrolled && (
                <SecurityField
                  label={t("security.recoveryCodes")}
                  value={t("security.remaining", { count: status.recoveryCodesRemaining })}
                />
              )}
            </Box>

            {!status.enrolled && status.required && status.enrolmentDueAt && (
              <Typography variant="body2" sx={{ mt: 1.5 }}>
                {t("security.dueBy", { date: formatDateTimeWithTimeZone(status.enrolmentDueAt) })}
              </Typography>
            )}
            {status.enrolled && status.recoveryCodesRemaining <= FEW_RECOVERY_CODES && (
              <Alert severity="warning" role="status" sx={{ mt: 1.5 }}>
                {status.recoveryCodesRemaining === 0 ? t("security.noCodesLeft") : t("security.fewCodesLeft")}
              </Alert>
            )}

            <Stack direction="row" spacing={1.5} useFlexGap sx={{ mt: 2, alignItems: "center", flexWrap: "wrap" }}>
              {!status.enrolled ? (
                // Keyed, or React turns this focused button into "Regenerate recovery codes" once enrolled.
                <Button key="set-up" variant="contained" onClick={openSetup}>
                  {t("security.setUp")}
                </Button>
              ) : (
                <>
                  <Button variant="outlined" onClick={() => setRegenOpen(true)}>
                    {t("security.regenerateCodes")}
                  </Button>
                  <Button
                    variant="outlined"
                    color="error"
                    disabled={status.required}
                    onClick={() => setRemoveOpen(true)}
                  >
                    {t("security.remove")}
                  </Button>
                  {status.required && (
                    <Typography variant="body2" color="text.secondary">
                      {t("security.roleRequires")}
                    </Typography>
                  )}
                </>
              )}
            </Stack>
          </Paper>

          <Paper sx={{ p: 2.5 }}>
            <Typography component="h3" variant="subtitle1" sx={{ mb: 1.5 }}>
              {t("security.trustedComputers")}
            </Typography>

            {status.trustedDevices.length === 0 ? (
              <EmptyState
                title={t("security.noTrustedTitle")}
                description={t("security.noTrustedDescription")}
              />
            ) : (
              <Stack spacing={1.5}>
                {status.trustedDevices.map((device) => {
                  const browserLabel = describeUserAgent(device.userAgent);
                  const ipLabel = device.createdIp || t("security.unknownIp");
                  return (
                    <Box
                      key={device.id}
                      sx={{
                        display: "flex",
                        flexDirection: { xs: "column", sm: "row" },
                        alignItems: { xs: "flex-start", sm: "center" },
                        justifyContent: "space-between",
                        gap: 2,
                        p: 1.5,
                        borderRadius: 1,
                        border: 1,
                        borderColor: "divider"
                      }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
                          {browserLabel}
                        </Typography>
                        {device.userAgent && (
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflowWrap: "anywhere" }}>
                            <Ltr>{device.userAgent}</Ltr>
                          </Typography>
                        )}
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                          <Trans i18nKey="security.ipLine" ns="account" values={{ ip: ipLabel }} components={{ ltr: <Ltr>{null}</Ltr> }} />
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                          <Trans
                            i18nKey="security.trustedLine"
                            ns="account"
                            values={{
                              created: formatDateTimeWithTimeZone(device.createdAt),
                              expires: formatDateTimeWithTimeZone(device.expiresAt)
                            }}
                            components={{ ltr: <Ltr>{null}</Ltr> }}
                          />
                        </Typography>
                      </Box>
                      <Button
                        variant="outlined"
                        size="small"
                        color="error"
                        aria-label={t("security.forgetAria", { browser: browserLabel, ip: ipLabel })}
                        onClick={() => setForgetTarget(device)}
                      >
                        {t("security.forget")}
                      </Button>
                    </Box>
                  );
                })}
              </Stack>
            )}
          </Paper>
        </Stack>
      ) : null}

      <FloatingDialog
        open={setupOpen}
        onClose={requestCloseSetup}
        onExited={afterWindowLeft}
        title={t("security.setupTitle")}
        maxWidth="xs"
        busy={setupConfirming}
      >
        <Box sx={{ pt: 1 }}>
          <AuthenticatedEnrolmentFlow
            startWithPassword={startAuthenticatedEnrolment}
            confirm={confirmAuthenticatedEnrolment}
            onDone={closeSetup}
            onConfirmingChange={setSetupConfirming}
            onCodesSavedChange={(saved) => {
              setupCodesSaved.current = saved;
            }}
          />
        </Box>
      </FloatingDialog>

      {regeneratedCodes ? (
        <FloatingDialog
          open={regenOpen}
          onClose={requestCloseRegeneratedCodes}
          title={t("security.regenerateTitle")}
          maxWidth="xs"
        >
          <Box sx={{ pt: 1 }}>
            <RecoveryCodesPanel
              codes={regeneratedCodes}
              introText={t("security.regeneratedIntro")}
              onDone={closeRegeneratedCodes}
              onSavedChange={(saved) => {
                regenCodesSaved.current = saved;
              }}
            />
          </Box>
        </FloatingDialog>
      ) : (
        <><FormDialog
          open={regenOpen}
          onClose={() => { if (!regenSubmitting) regenGuard.requestClose(); }}
          onSubmit={handleRegenSubmit}
          title={t("security.regenerateTitle")}
          submitLabel={t("security.regenerate")}
          submitting={regenSubmitting}
          submitDisabled={!regenPassword || regenCode.length < 6}
          error={regenError}
          maxWidth="xs"
        >
          <Typography variant="body2" color="text.secondary">
            {t("security.regenerateWarning")}
          </Typography>
          <TextField
            label={t("security.password")}
            type="password"
            value={regenPassword}
            onChange={(e) => setRegenPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus
            disabled={regenSubmitting}
            fullWidth
            slotProps={{
              inputLabel: { required: false },
              htmlInput: { required: true }
            }}
          />
          <MfaCodeField value={regenCode} onChange={setRegenCode} disabled={regenSubmitting} />
        </FormDialog>
        {regenGuard.confirmation}</>
      )}

      <ConfirmationDialog
        open={askClose !== null}
        destructive
        title={t("security.closeCodesTitle")}
        message={t("security.closeCodesMessage")}
        confirmText={t("security.closeCodesConfirm")}
        cancelText={t("security.closeCodesKeep")}
        onCancel={() => setAskClose(null)}
        onConfirm={closeUnsaved}
      />

      <RemoveFactorDialog
        open={removeOpen}
        onClose={() => setRemoveOpen(false)}
        onExited={afterWindowLeft}
        onRemoved={() => {
          setRemoveOpen(false);
          reloadStatus();
          refreshShellStatus();
        }}
      />

      <ConfirmationDialog
        open={Boolean(forgetTarget)}
        destructive
        title={t("security.forgetTitle")}
        confirmText={t("security.forget")}
        loading={forgetLoading}
        message={
          forgetTarget
            ? t("security.forgetMessage", {
                browser: describeUserAgent(forgetTarget.userAgent),
                ip: forgetTarget.createdIp || t("security.unknownIp")
              })
            : ""
        }
        onCancel={() => setForgetTarget(null)}
        onConfirm={() => void handleConfirmForget()}
      />
    </Box>
  );
}
