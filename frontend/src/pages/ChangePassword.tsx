import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Box, Button, Alert, Paper, CircularProgress } from "@mui/material";
import { PageHeader } from "../components/PageHeader";
import { authenticationService } from "../modules/authentication/services/authenticationService";
import { PASSWORD_POLICY_RULES, PasswordPolicyChecklist } from "../modules/authentication/components/PasswordPolicyChecklist";
import { PasswordField } from "../modules/authentication/components/PasswordField";
import { PasswordErrorSummary, type PasswordErrorItem } from "../modules/authentication/components/PasswordErrorSummary";
import { useAuth } from "../contexts/AuthContext";
import { getErrorMessage, serverMessage } from "../utils/errorMessage";
import { errorsByField } from "../utils/fieldErrors";
import { useTranslation } from "../i18n";

export function ChangePasswordPage() {
  const { t } = useTranslation("account");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  // Unmet rules only turn red once the user has left the field - flagging
  // them while the first characters are still being typed reads as an error
  // the user has not made yet.
  const [newPasswordBlurred, setNewPasswordBlurred] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Field errors: the policy one after a refused submit, the others only when the server names the field.
  const [attempted, setAttempted] = useState(false);
  const [serverFields, setServerFields] = useState<{ currentPassword?: string; newPassword?: string }>({});
  const [summaryWanted, setSummaryWanted] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ target: "current" | "new" | "confirm" | "summary" } | null>(null);
  const currentRef = useRef<HTMLInputElement>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const { refresh, signInMethod } = useAuth();
  const navigate = useNavigate();

  const isDirectoryUser = signInMethod === "Directory";
  const failedRules = PASSWORD_POLICY_RULES.filter((rule) => !rule.test(newPassword));
  const mismatch = confirmPassword.length > 0 && confirmPassword !== newPassword;
  const policyMessage = isDirectoryUser ? t("changePassword.signingPolicyNotMet") : t("changePassword.policyNotMet");
  const mismatchMessage = isDirectoryUser ? t("changePassword.signingMismatch") : t("changePassword.passwordMismatch");

  const currentError = serverFields.currentPassword;
  const newError = serverFields.newPassword ?? (attempted && failedRules.length > 0 ? policyMessage : undefined);
  const confirmError = mismatch ? t("changePassword.passwordsDoNotMatch") : undefined;

  const summaryItems: PasswordErrorItem[] = [];
  if (currentError) summaryItems.push({ key: "current", message: currentError, focus: () => currentRef.current?.focus() });
  if (newError) summaryItems.push({ key: "new", message: newError, focus: () => newRef.current?.focus() });
  if (confirmError) summaryItems.push({ key: "confirm", message: mismatchMessage, focus: () => confirmRef.current?.focus() });

  // Runs after the render that shows the errors, so the field already names its own message.
  useEffect(() => {
    if (!focusRequest) return;
    const refs = { current: currentRef, new: newRef, confirm: confirmRef, summary: summaryRef };
    refs[focusRequest.target].current?.focus();
  }, [focusRequest]);

  // One wrong field takes the focus; with several, the summary that lists them does.
  const focusFirstProblem = (wrong: ("current" | "new" | "confirm")[]) => {
    setSummaryWanted(wrong.length > 1);
    setFocusRequest({ target: wrong.length > 1 ? "summary" : wrong[0] });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setServerFields({});
    setAttempted(true);
    setSummaryWanted(false);

    const wrong: ("new" | "confirm")[] = [];
    if (failedRules.length > 0) wrong.push("new");
    if (newPassword !== confirmPassword) wrong.push("confirm");
    if (wrong.length > 0) {
      focusFirstProblem(wrong);
      return;
    }

    setSubmitting(true);
    try {
      await authenticationService.changePassword(currentPassword, newPassword);
      await refresh();
      setSuccess(true);
      setTimeout(() => navigate("/profile"), 1500);
    } catch (err: unknown) {
      // A refusal goes to a field only when the server names it; otherwise it stays above the form.
      const { currentPassword: currentRefusal, newPassword: newRefusal } = errorsByField(err);
      if (currentRefusal || newRefusal) {
        setServerFields({ currentPassword: currentRefusal, newPassword: newRefusal });
        const named: ("current" | "new")[] = [];
        if (currentRefusal) named.push("current");
        if (newRefusal) named.push("new");
        focusFirstProblem(named);
      } else {
        setError(
          serverMessage(err) ??
            getErrorMessage(err, isDirectoryUser ? t("changePassword.signingChangeFailed") : t("changePassword.passwordChangeFailed"))
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageHeader
        title={isDirectoryUser ? t("changePassword.signingTitle") : t("changePassword.title")}
        subtitle={
          isDirectoryUser
            ? t("changePassword.signingSubtitle")
            : t("changePassword.subtitle")
        }
      />
      <Paper sx={{ p: 3, maxWidth: 480 }}>
        {success ? (
          <Alert severity="success">
            {isDirectoryUser
              ? t("changePassword.signingSuccess")
              : t("changePassword.success")}
          </Alert>
        ) : (
          <Box component="form" onSubmit={handleSubmit} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {error && <Alert severity="error">{error}</Alert>}
            {summaryWanted && summaryItems.length > 0 && <PasswordErrorSummary ref={summaryRef} items={summaryItems} />}
            <PasswordField
              label={isDirectoryUser ? t("changePassword.currentSigningPassword") : t("changePassword.currentPassword")}
              autoComplete="current-password"
              value={currentPassword}
              onChange={(value) => {
                setCurrentPassword(value);
                setServerFields((prev) => ({ ...prev, currentPassword: undefined }));
              }}
              autoFocus
              error={currentError}
              inputRef={currentRef}
            />
            <PasswordField
              label={isDirectoryUser ? t("changePassword.newSigningPassword") : t("changePassword.newPassword")}
              autoComplete="new-password"
              value={newPassword}
              onChange={(value) => {
                setNewPassword(value);
                setServerFields((prev) => ({ ...prev, newPassword: undefined }));
              }}
              onBlur={() => setNewPasswordBlurred(true)}
              error={newError}
              inputRef={newRef}
            />
            <PasswordField
              label={isDirectoryUser ? t("changePassword.confirmSigningPassword") : t("changePassword.confirmPassword")}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={setConfirmPassword}
              error={confirmError}
              inputRef={confirmRef}
            />

            <PasswordPolicyChecklist
              password={newPassword}
              blurred={newPasswordBlurred}
              heading={isDirectoryUser ? t("changePassword.signingPolicyHeading") : t("changePassword.policyHeading")}
            />

            <Button
              type="submit"
              variant="contained"
              size="large"
              disabled={submitting}
              startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
            >
              {submitting
                ? t("changePassword.updating")
                : isDirectoryUser
                  ? t("changePassword.signingTitle")
                  : t("changePassword.title")}
            </Button>
          </Box>
        )}
      </Paper>
    </>
  );
}
