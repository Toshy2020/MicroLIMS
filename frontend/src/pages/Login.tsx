import { useCallback, useEffect, useRef, useState } from "react";
import { Box, TextField, Button, Typography, Alert, Link, Stack, IconButton, InputAdornment, CircularProgress, Checkbox, FormControlLabel } from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import { useNavigate, Link as RouterLink } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { completeSignInSession } from "../modules/authentication/completeSignIn";
import { authenticationService, type LoginResult } from "../modules/authentication/services/authenticationService";
import { mfaService } from "../modules/authentication/services/mfaService";
import { ssoService, type SsoMode } from "../modules/authentication/services/ssoService";
import { MfaCodeField } from "../modules/authentication/components/MfaCodeField";
import { RecoveryCodesPanel } from "../modules/authentication/components/RecoveryCodesPanel";
import { monospaceFontFamily } from "../theme/palette";
import { SignInFrame, SIGN_IN_LINK_SX } from "../modules/authentication/components/SignInFrame";
import { useTranslation } from "../i18n";

const DEVICE_TOKEN_KEY = "microlims_device_token";
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_CHALLENGE_ATTEMPTS = 5;

type LoginStep = "password" | "mfa" | "recoveryCodes" | "recoveryWarning";

interface ApiErrorShape {
  response?: {
    status?: number;
    data?: { message?: string };
  };
}

function getApiErrorInfo(err: unknown): { status?: number; message?: string; hasResponse: boolean } {
  const typed = err as ApiErrorShape | null | undefined;
  return {
    status: typed?.response?.status,
    message: typed?.response?.data?.message,
    hasResponse: Boolean(typed?.response)
  };
}

function readStoredDeviceToken(): string | null {
  try {
    return localStorage.getItem(DEVICE_TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeStoredDeviceToken(token: string): void {
  try {
    localStorage.setItem(DEVICE_TOKEN_KEY, token);
  } catch {
    // Storage may be unavailable in restricted contexts; sign-in still proceeds.
  }
}

function clearStoredDeviceToken(): void {
  try {
    localStorage.removeItem(DEVICE_TOKEN_KEY);
  } catch {
    // Ignore storage access errors.
  }
}


export interface LoginPageProps {
  /** Clock function used for client-side MFA challenge expiry tracking; defaults to `Date.now`. */
  now?: () => number;
}

export function LoginPage({ now = Date.now }: LoginPageProps) {
  const { t } = useTranslation("account");
  const { login } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState<LoginStep>("password");
  const [stepAnnouncement, setStepAnnouncement] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [forgotMode, setForgotMode] = useState(false);
  const [resetUsername, setResetUsername] = useState("");
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  // Leaving the help screen makes an answer still on its way irrelevant.
  const resetAttemptRef = useRef(0);
  const resetUsernameRef = useRef<HTMLInputElement>(null);

  // Kept only in component state — never written to storage or query strings.
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [trustDevice, setTrustDevice] = useState(false);
  const [trustedDeviceHours, setTrustedDeviceHours] = useState(0);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [challengeStartedAt, setChallengeStartedAt] = useState<number | null>(null);

  const [pendingLoginResult, setPendingLoginResult] = useState<LoginResult | null>(null);
  const [ssoMode, setSsoMode] = useState<SsoMode>("Off");
  const [ssoModeNotice, setSsoModeNotice] = useState<string | null>(null);
  const [showEmergencyForm, setShowEmergencyForm] = useState(false);

  const usernameInputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const recoveryInputRef = useRef<HTMLInputElement>(null);
  const refocusMfaInputRef = useRef(false);

  // The tab otherwise keeps the title of the page the user signed out from.
  useEffect(() => {
    document.title = t("login.documentTitle");
  }, [t]);

  useEffect(() => {
    const controller = new AbortController();
    ssoService
      .getMode(controller.signal)
      .then((mode) => {
        if (!controller.signal.aborted) {
          setSsoMode(mode);
          setSsoModeNotice(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSsoMode("Off");
          setSsoModeNotice(t("login.ssoCheckFailed"));
        }
      });
    return () => {
      controller.abort();
    };
  }, [t]);

  useEffect(() => {
    if (showEmergencyForm) {
      usernameInputRef.current?.focus();
    }
  }, [showEmergencyForm]);

  useEffect(() => {
    if (step !== "mfa") return;
    let active = true;
    mfaService
      .getOptions()
      .then((opts) => {
        if (active) {
          setTrustedDeviceHours(opts.trustedDeviceHours > 0 ? opts.trustedDeviceHours : 0);
        }
      })
      .catch(() => {
        if (active) setTrustedDeviceHours(0);
      });
    return () => {
      active = false;
    };
  }, [step]);

  const clearMfaState = useCallback(() => {
    setMfaToken(null);
    setMfaCode("");
    setRecoveryCode("");
    setUseRecoveryCode(false);
    setTrustDevice(false);
    setTrustedDeviceHours(0);
    setMfaError(null);
    setFailedAttempts(0);
    setChallengeStartedAt(null);
    setPendingLoginResult(null);
  }, []);

  const resetToPasswordStep = useCallback(
    (message: string | null) => {
      clearMfaState();
      setPassword("");
      setError(message);
      setStep("password");
      setStepAnnouncement(message ?? t("login.returnedToSignIn"));
    },
    [clearMfaState, t]
  );

  useEffect(() => {
    if (step !== "mfa" || challengeStartedAt === null) return;
    const remainingMs = Math.max(0, MFA_CHALLENGE_TTL_MS - (now() - challengeStartedAt));
    const timerId = window.setTimeout(() => {
      resetToPasswordStep(t("login.challengeExpired"));
    }, remainingMs);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [step, challengeStartedAt, now, resetToPasswordStep, t]);

  useEffect(() => {
    if (step === "mfa" && !isSubmitting && refocusMfaInputRef.current) {
      refocusMfaInputRef.current = false;
      (useRecoveryCode ? recoveryInputRef.current : codeInputRef.current)?.focus();
    }
  }, [step, isSubmitting, useRecoveryCode, mfaError]);

  const completeSignIn = async (result: LoginResult) => {
    await completeSignInSession(result, login, username);
    navigate("/my-work");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    const storedDeviceToken = readStoredDeviceToken();
    try {
      const result = storedDeviceToken
        ? await authenticationService.login(username, password, storedDeviceToken)
        : await authenticationService.login(username, password);

      if (result.mfaEnrolmentRequired) {
        if (storedDeviceToken) clearStoredDeviceToken();
        clearMfaState();
        navigate("/mfa-enrol", { state: { mfaToken: result.mfaToken } });
        return;
      }

      if (result.mfaRequired) {
        if (storedDeviceToken) clearStoredDeviceToken();
        clearMfaState();
        setMfaToken(result.mfaToken ?? null);
        setChallengeStartedAt(now());
        setStep("mfa");
        setStepAnnouncement(t("login.mfaRequiredAnnouncement"));
        return;
      }

      await completeSignIn(result);
    } catch (err: unknown) {
      const { status, message, hasResponse } = getApiErrorInfo(err);
      if (status === 401) {
        setError(t("login.invalidCredentials"));
      } else if (status !== undefined && status >= 500) {
        setError(t("login.authServiceError"));
      } else if (!hasResponse) {
        setError(t("login.serverUnreachable"));
      } else {
        setError(message || t("login.loginFailed"));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !mfaToken) return;

    if (challengeStartedAt !== null && now() - challengeStartedAt >= MFA_CHALLENGE_TTL_MS) {
      resetToPasswordStep(t("login.challengeExpired"));
      return;
    }

    setIsSubmitting(true);
    setMfaError(null);
    try {
      const payload = useRecoveryCode
        ? { mfaToken, recoveryCode: recoveryCode.trim(), trustDevice }
        : { mfaToken, code: mfaCode, trustDevice };

      const result = await mfaService.verify(payload);
      if (trustDevice && result.deviceToken) {
        writeStoredDeviceToken(result.deviceToken);
      }

      setMfaToken(null);

      if (result.recoveryCodes && result.recoveryCodes.length > 0) {
        setPendingLoginResult(result);
        setStep("recoveryCodes");
        setStepAnnouncement(t("login.hardwareTokenConfirmed"));
        return;
      }

      if (result.recoveryCodesRemaining != null) {
        setPendingLoginResult(result);
        setStep("recoveryWarning");
        setStepAnnouncement(
          t("login.recoveryCodeAccepted", { count: result.recoveryCodesRemaining })
        );
        return;
      }

      await completeSignIn(result);
    } catch (err: unknown) {
      const { status, message, hasResponse } = getApiErrorInfo(err);
      if (status === 401) {
        const nextAttempts = failedAttempts + 1;
        setFailedAttempts(nextAttempts);
        if (nextAttempts >= MAX_CHALLENGE_ATTEMPTS) {
          resetToPasswordStep(t("login.tooManyAttempts"));
          return;
        }
        refocusMfaInputRef.current = true;
        setMfaError(message || t("login.incorrectCode"));
      } else if (status !== undefined && status >= 500) {
        refocusMfaInputRef.current = true;
        setMfaError(t("login.authServiceError"));
      } else if (!hasResponse) {
        refocusMfaInputRef.current = true;
        setMfaError(t("login.serverUnreachable"));
      } else {
        refocusMfaInputRef.current = true;
        setMfaError(message || t("login.incorrectCode"));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePendingContinue = async () => {
    if (!pendingLoginResult || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await completeSignIn(pendingLoginResult);
    } catch {
      resetToPasswordStep(t("login.unableToComplete"));
    } finally {
      setIsSubmitting(false);
    }
  };

  // The server answers success for known and unknown names alike, so a failure reveals nothing about the
  // account. Its own sentence is never shown here.
  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const attempt = ++resetAttemptRef.current;
    setResetSubmitting(true);
    setResetError(null);
    try {
      await authenticationService.requestPasswordReset(resetUsername);
      if (attempt === resetAttemptRef.current) setResetMessage(t("login.resetRequested"));
    } catch (err: unknown) {
      if (attempt !== resetAttemptRef.current) return;
      const { status, hasResponse } = getApiErrorInfo(err);
      if (!hasResponse) setResetError(t("login.serverUnreachable"));
      else if (status !== undefined && status >= 500) setResetError(t("login.authServiceError"));
      else if (status === 429) setResetError(t("login.tooManyRequests"));
      else setResetError(t("login.resetRequestFailed"));
      resetUsernameRef.current?.focus();
    } finally {
      setResetSubmitting(false);
    }
  };

  const trustLabel = t("login.trustComputer", { count: trustedDeviceHours });

  return (
    <SignInFrame>
          <Box role="status" aria-live="polite" sx={visuallyHidden}>
            {stepAnnouncement}
          </Box>

          {forgotMode ? (
            <Box component="form" onSubmit={handleForgotSubmit} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <Box>
                <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700 }}>{t("login.forgotHeading")}</Typography>
                <Typography sx={{ mt: 0.5, fontSize: 14, color: "text.secondary" }}>
                  {t("login.forgotSubtitle")}
                </Typography>
              </Box>
              {resetError && <Alert severity="error" role="alert">{resetError}</Alert>}
              {resetMessage ? (
                <Alert severity="info">{resetMessage}</Alert>
              ) : (
                <>
                  <TextField label={t("login.username")} value={resetUsername} onChange={(e) => setResetUsername(e.target.value)} inputRef={resetUsernameRef} autoFocus required />
                  <Button type="submit" variant="contained" size="large" disabled={resetSubmitting}>
                    {resetSubmitting ? t("login.submitting") : t("login.sendResetLink")}
                  </Button>
                </>
              )}
              <Stack spacing={1} sx={{ textAlign: "center" }}>
                <Link
                  component="button"
                  type="button"
                  underline="hover"
                  sx={SIGN_IN_LINK_SX}
                  onClick={() => {
                    resetAttemptRef.current += 1;
                    setForgotMode(false);
                    setResetMessage(null);
                    setResetError(null);
                    setResetUsername("");
                  }}
                >
                  {t("login.backToSignIn")}
                </Link>
                <Link component={RouterLink} to="/admin-recovery" underline="hover" sx={SIGN_IN_LINK_SX}>
                  {t("login.haveAdminRecoveryCode")}
                </Link>
              </Stack>
            </Box>
          ) : step === "mfa" ? (
            <Box component="form" onSubmit={handleMfaSubmit} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <Box sx={{ mb: 1 }}>
                <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700 }}>
                  {useRecoveryCode ? t("login.enterRecoveryCodeTitle") : t("login.enterMfaCodeTitle")}
                </Typography>
                <Typography sx={{ mt: 0.5, fontSize: 14, color: "text.secondary" }}>
                  {useRecoveryCode
                    ? t("login.enterRecoveryCodeSubtitle")
                    : t("login.enterMfaCodeSubtitle")}
                </Typography>
              </Box>
              {mfaError && <Alert severity="error" role="alert">{mfaError}</Alert>}
              {useRecoveryCode ? (
                <TextField
                  label={t("login.recoveryCodeLabel")}
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value)}
                  disabled={isSubmitting}
                  inputRef={recoveryInputRef}
                  autoFocus
                  fullWidth
                  slotProps={{
                    inputLabel: { required: false },
                    htmlInput: { required: true, autoComplete: "off" },
                    input: { sx: { fontFamily: monospaceFontFamily } }
                  }}
                />
              ) : (
                <MfaCodeField
                  value={mfaCode}
                  onChange={setMfaCode}
                  disabled={isSubmitting}
                  inputRef={codeInputRef}
                  autoFocus
                />
              )}
              {trustedDeviceHours > 0 && (
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={trustDevice}
                      onChange={(e) => setTrustDevice(e.target.checked)}
                      disabled={isSubmitting}
                    />
                  }
                  label={trustLabel}
                />
              )}
              <Button
                type="submit"
                variant="contained"
                size="large"
                disabled={isSubmitting}
                startIcon={isSubmitting ? <CircularProgress size={18} color="inherit" /> : undefined}
                sx={{ mt: 0.5 }}
              >
                {isSubmitting ? t("login.verifying") : t("login.verify")}
              </Button>
              <Stack spacing={1} sx={{ textAlign: "center" }}>
                <Link
                  component="button"
                  type="button"
                  underline="hover"
                  sx={SIGN_IN_LINK_SX}
                  onClick={() => {
                    setUseRecoveryCode((prev) => !prev);
                    setMfaError(null);
                    setMfaCode("");
                    setRecoveryCode("");
                    refocusMfaInputRef.current = true;
                  }}
                >
                  {useRecoveryCode ? t("login.useAuthenticatorInstead") : t("login.useRecoveryInstead")}
                </Link>
                <Link
                  component="button"
                  type="button"
                  underline="hover"
                  sx={SIGN_IN_LINK_SX}
                  onClick={() => resetToPasswordStep(null)}
                >
                  {t("login.useDifferentAccount")}
                </Link>
              </Stack>
            </Box>
          ) : step === "recoveryCodes" && pendingLoginResult?.recoveryCodes ? (
            <RecoveryCodesPanel
              codes={pendingLoginResult.recoveryCodes}
              onDone={() => void handlePendingContinue()}
              submitting={isSubmitting}
              introText={t("login.recoveryCodesIntro")}
            />
          ) : step === "recoveryWarning" && pendingLoginResult ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700 }}>
                {t("login.recoveryCodeUsedTitle")}
              </Typography>
              <Alert severity="warning" role="alert">
                {pendingLoginResult.recoveryCodesRemaining === 0
                  ? t("login.recoveryRemainingZero")
                  : t("login.recoveryRemaining", { count: pendingLoginResult.recoveryCodesRemaining })}
              </Alert>
              <Button
                type="button"
                variant="contained"
                size="large"
                disabled={isSubmitting}
                onClick={handlePendingContinue}
              >
                {isSubmitting ? t("login.signingIn") : t("login.continue")}
              </Button>
            </Box>
          ) : (
            <Stack spacing={2}>
              <Box sx={{ mb: 1 }}>
                <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700 }}>{t("login.signInHeading")}</Typography>
                <Typography sx={{ mt: 0.5, fontSize: 14, color: "text.secondary" }}>
                  {ssoMode === "OpenIdConnect"
                    ? t("login.signInCompanyAccount")
                    : ssoMode === "ActiveDirectory"
                      ? t("login.useCompanyAccount")
                      : t("login.useLabAccount")}
                </Typography>
              </Box>
              {ssoModeNotice && <Alert severity="info">{ssoModeNotice}</Alert>}
              {ssoMode === "OpenIdConnect" && (
                <>
                  <Button
                    component="a"
                    href={ssoService.startUrl()}
                    variant="contained"
                    size="large"
                  >
                    {t("login.ssoButton")}
                  </Button>
                  {!showEmergencyForm && (
                    <Box sx={{ textAlign: "center" }}>
                      <Button
                        type="button"
                        variant="text"
                        size="small"
                        onClick={() => setShowEmergencyForm(true)}
                      >
                        {t("login.emergencyAdminSignIn")}
                      </Button>
                    </Box>
                  )}
                </>
              )}
              {(ssoMode !== "OpenIdConnect" || showEmergencyForm) && (
                <Box component="form" onSubmit={handleSubmit} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {error && <Alert severity="error" role="alert">{error}</Alert>}
                  <TextField
                    label={ssoMode === "ActiveDirectory" ? t("login.companyUsername") : t("login.username")}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    inputRef={usernameInputRef}
                    autoComplete="username"
                    autoFocus={ssoMode !== "OpenIdConnect"}
                    required
                  />
                  <TextField
                    label={t("login.password")}
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                    slotProps={{
                      input: {
                        endAdornment: (
                          <InputAdornment position="end">
                            <IconButton
                              aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                              onClick={() => setShowPassword((prev) => !prev)}
                              edge="end"
                              size="small"
                            >
                              {showPassword ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                            </IconButton>
                          </InputAdornment>
                        )
                      }
                    }}
                  />
                  <Button
                    type="submit"
                    variant={ssoMode === "OpenIdConnect" ? "outlined" : "contained"}
                    size="large"
                    disabled={isSubmitting}
                    startIcon={isSubmitting ? <CircularProgress size={18} color="inherit" /> : undefined}
                    sx={{ mt: 0.5 }}
                  >
                    {isSubmitting ? t("login.signingIn") : t("login.signInButton")}
                  </Button>
                  {/* One way into recovery: the help screen offers both a reset
                      request and the administrator recovery-code route. */}
                  <Box sx={{ textAlign: "center" }}>
                    <Link component="button" type="button" underline="hover" sx={SIGN_IN_LINK_SX} onClick={() => setForgotMode(true)}>
                      {t("login.forgotHeading")}
                    </Link>
                  </Box>
                </Box>
              )}
            </Stack>
          )}
          {/* Every attempt, successful or not, is written to LoginHistory
              (AuthenticationService.RecordLoginAsync). */}
          <Typography
            className="no-print"
            sx={{ mt: 4.5, pt: 2, borderTop: 1, borderColor: "divider", textAlign: "center", fontSize: 12, color: "text.secondary" }}
          >
            {t("login.auditNotice")}
          </Typography>
    </SignInFrame>
  );
}
