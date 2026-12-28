import { useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { Alert, Box, Button, Link, Stack, TextField, Typography } from "@mui/material";
import { authenticationService } from "../modules/authentication/services/authenticationService";
import { PASSWORD_POLICY_RULES, PasswordPolicyChecklist } from "../modules/authentication/components/PasswordPolicyChecklist";
import { PasswordField } from "../modules/authentication/components/PasswordField";
import { PasswordErrorSummary, type PasswordErrorItem } from "../modules/authentication/components/PasswordErrorSummary";
import { SignInFrame, SIGN_IN_LINK_SX } from "../modules/authentication/components/SignInFrame";
import { monospaceFontFamily } from "../theme/palette";
import { useTranslation } from "../i18n";
import { serverMessage } from "../utils/errorMessage";
import { errorsByField } from "../utils/fieldErrors";

const RECOVERY_CODE_PLACEHOLDER = "XXXX-XXXX-XXXX";

type Field = "username" | "recoveryCode" | "newPassword" | "confirm";
type ServerFields = Partial<Record<Exclude<Field, "confirm">, string>>;

export function AdminPasswordRecovery() {
  const { t } = useTranslation("account");
  const [username, setUsername] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [newPasswordBlurred, setNewPasswordBlurred] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  // Field errors: the policy one after a refused submit, the others only when the server names the field.
  const [attempted, setAttempted] = useState(false);
  const [serverFields, setServerFields] = useState<ServerFields>({});
  const [summaryWanted, setSummaryWanted] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ target: Field | "summary" } | null>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.title = t("adminRecovery.documentTitle");
  }, [t]);

  const failedRules = PASSWORD_POLICY_RULES.filter((rule) => !rule.test(newPassword));
  const mismatch = confirmPassword.length > 0 && confirmPassword !== newPassword;
  const newError = serverFields.newPassword ?? (attempted && failedRules.length > 0 ? t("adminRecovery.policyNotMet") : undefined);
  const confirmError = mismatch ? t("adminRecovery.passwordsDoNotMatch") : undefined;
  const codeHint = t("adminRecovery.recoveryCodeHelper");

  const summaryItems: PasswordErrorItem[] = [];
  if (serverFields.username) summaryItems.push({ key: "username", message: serverFields.username, focus: () => usernameRef.current?.focus() });
  if (serverFields.recoveryCode) summaryItems.push({ key: "recoveryCode", message: serverFields.recoveryCode, focus: () => codeRef.current?.focus() });
  if (newError) summaryItems.push({ key: "newPassword", message: newError, focus: () => newRef.current?.focus() });
  if (confirmError) summaryItems.push({ key: "confirm", message: t("adminRecovery.mismatch"), focus: () => confirmRef.current?.focus() });

  // Runs after the render that shows the errors, so the field already names its own message.
  useEffect(() => {
    if (!focusRequest) return;
    const refs = { username: usernameRef, recoveryCode: codeRef, newPassword: newRef, confirm: confirmRef, summary: summaryRef };
    refs[focusRequest.target].current?.focus();
  }, [focusRequest]);

  // One wrong field takes the focus; with several, the summary that lists them does.
  const focusFirstProblem = (wrong: Field[]) => {
    setSummaryWanted(wrong.length > 1);
    setFocusRequest({ target: wrong.length > 1 ? "summary" : wrong[0] });
  };

  const edit = (field: keyof ServerFields, set: (value: string) => void) => (value: string) => {
    set(value);
    setServerFields((prev) => ({ ...prev, [field]: undefined }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setServerFields({});
    setAttempted(true);
    setSummaryWanted(false);

    const wrong: Field[] = [];
    if (failedRules.length > 0) wrong.push("newPassword");
    if (newPassword !== confirmPassword) wrong.push("confirm");
    if (wrong.length > 0) {
      focusFirstProblem(wrong);
      return;
    }

    setLoading(true);
    try {
      await authenticationService.confirmAdminPasswordRecovery(username, recoveryCode, newPassword);
      setSuccess(true);
    } catch (err: unknown) {
      // A refusal goes to a field only when the server names it; otherwise it stays above the form.
      const byField = errorsByField(err);
      const named = (["username", "recoveryCode", "newPassword"] as const).filter((field) => byField[field]);
      if (named.length > 0) {
        setServerFields(Object.fromEntries(named.map((field) => [field, byField[field]])));
        focusFirstProblem(named);
      } else {
        setError(serverMessage(err) ?? t("adminRecovery.recoveryFailed"));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <SignInFrame>
      <Stack spacing={2}>
        <Box sx={{ mb: 1 }}>
          <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700 }}>
            {t("adminRecovery.title")}
          </Typography>
          <Typography sx={{ mt: 0.5, fontSize: 14, color: "text.secondary" }}>
            {t("adminRecovery.subtitle")}
          </Typography>
        </Box>

        {success ? (
          <>
            <Alert severity="success">{t("adminRecovery.successMessage")}</Alert>
            <Button component={RouterLink} to="/login" variant="contained" size="large">
              {t("adminRecovery.goToLogin")}
            </Button>
          </>
        ) : (
          <>
            <Box component="form" onSubmit={handleSubmit} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {error && <Alert severity="error">{error}</Alert>}
              {summaryWanted && summaryItems.length > 0 && <PasswordErrorSummary ref={summaryRef} items={summaryItems} />}
              <TextField
                label={t("adminRecovery.username")}
                value={username}
                onChange={(e) => edit("username", setUsername)(e.target.value)}
                error={Boolean(serverFields.username)}
                helperText={serverFields.username}
                inputRef={usernameRef}
                required
              />
              <TextField
                label={t("adminRecovery.recoveryCodeLabel")}
                placeholder={RECOVERY_CODE_PLACEHOLDER}
                value={recoveryCode}
                onChange={(e) => edit("recoveryCode", setRecoveryCode)(e.target.value)}
                error={Boolean(serverFields.recoveryCode)}
                helperText={[serverFields.recoveryCode, codeHint].filter(Boolean).join(" ")}
                inputRef={codeRef}
                required
                slotProps={{
                  htmlInput: { autoComplete: "off", spellCheck: false },
                  input: { sx: { fontFamily: monospaceFontFamily } }
                }}
              />
              <PasswordField
                label={t("adminRecovery.newPassword")}
                autoComplete="new-password"
                value={newPassword}
                onChange={edit("newPassword", setNewPassword)}
                onBlur={() => setNewPasswordBlurred(true)}
                error={newError}
                inputRef={newRef}
              />
              <PasswordField
                label={t("adminRecovery.confirmNewPassword")}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                error={confirmError}
                inputRef={confirmRef}
              />

              <PasswordPolicyChecklist password={newPassword} blurred={newPasswordBlurred} />

              <Button type="submit" variant="contained" size="large" disabled={loading}>
                {loading ? t("adminRecovery.resetting") : t("adminRecovery.submit")}
              </Button>
            </Box>
            <Box sx={{ textAlign: "center" }}>
              <Link component={RouterLink} to="/login" underline="hover" sx={SIGN_IN_LINK_SX}>
                {t("adminRecovery.returnToLogin")}
              </Link>
            </Box>
          </>
        )}
      </Stack>
    </SignInFrame>
  );
}
