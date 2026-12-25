import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Alert, Box, Button, CircularProgress, Paper } from "@mui/material";
import { PageHeader } from "../components/PageHeader";
import { authenticationService } from "../modules/authentication/services/authenticationService";
import { PASSWORD_POLICY_RULES, PasswordPolicyChecklist } from "../modules/authentication/components/PasswordPolicyChecklist";
import { PasswordField } from "../modules/authentication/components/PasswordField";
import { PasswordErrorSummary, type PasswordErrorItem } from "../modules/authentication/components/PasswordErrorSummary";
import { useAuth } from "../contexts/AuthContext";
import { getErrorMessage, serverMessage } from "../utils/errorMessage";
import { errorsByField } from "../utils/fieldErrors";
import { useTranslation } from "../i18n";

export function SetSigningPasswordPage() {
  const { t } = useTranslation("account");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [newPasswordBlurred, setNewPasswordBlurred] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Field errors: the policy one after a refused submit, the server's only when it names the field.
  const [attempted, setAttempted] = useState(false);
  const [serverNewError, setServerNewError] = useState<string>();
  const [summaryWanted, setSummaryWanted] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ target: "new" | "confirm" | "summary" } | null>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const { clearSigningPasswordRequired } = useAuth();
  const navigate = useNavigate();

  const failedRules = PASSWORD_POLICY_RULES.filter((rule) => !rule.test(newPassword));
  const mismatch = confirmPassword.length > 0 && confirmPassword !== newPassword;
  const newError = serverNewError ?? (attempted && failedRules.length > 0 ? t("setSigningPassword.policyNotMet") : undefined);
  const confirmError = mismatch ? t("setSigningPassword.passwordsDoNotMatch") : undefined;

  const summaryItems: PasswordErrorItem[] = [];
  if (newError) summaryItems.push({ key: "new", message: newError, focus: () => newRef.current?.focus() });
  if (confirmError) summaryItems.push({ key: "confirm", message: t("setSigningPassword.mismatch"), focus: () => confirmRef.current?.focus() });

  // Runs after the render that shows the errors, so the field already names its own message.
  useEffect(() => {
    if (!focusRequest) return;
    const refs = { new: newRef, confirm: confirmRef, summary: summaryRef };
    refs[focusRequest.target].current?.focus();
  }, [focusRequest]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setServerNewError(undefined);
    setAttempted(true);
    setSummaryWanted(false);

    // One wrong field takes the focus; with several, the summary that lists them does.
    const wrong: ("new" | "confirm")[] = [];
    if (failedRules.length > 0) wrong.push("new");
    if (newPassword !== confirmPassword) wrong.push("confirm");
    if (wrong.length > 0) {
      setSummaryWanted(wrong.length > 1);
      setFocusRequest({ target: wrong.length > 1 ? "summary" : wrong[0] });
      return;
    }

    setSubmitting(true);
    try {
      await authenticationService.setSigningPassword(newPassword);
      clearSigningPasswordRequired();
      toast.success(t("setSigningPassword.saved"));
      navigate("/");
    } catch (err: unknown) {
      // A refusal goes to the field only when the server names it; otherwise it stays above the form.
      const refusal = errorsByField(err).newPassword;
      if (refusal) {
        setServerNewError(refusal);
        setFocusRequest({ target: "new" });
      } else {
        setError(serverMessage(err) ?? getErrorMessage(err, t("setSigningPassword.saveFailed")));
      }
      toast.error(refusal ?? serverMessage(err) ?? getErrorMessage(err, t("setSigningPassword.saveFailed")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t("setSigningPassword.title")}
        subtitle={t("setSigningPassword.subtitle")}
      />
      <Paper sx={{ p: 3, maxWidth: 480 }}>
        <Box component="form" onSubmit={handleSubmit} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {error && (
            <Alert severity="error" role="alert">
              {error}
            </Alert>
          )}
          {summaryWanted && summaryItems.length > 0 && <PasswordErrorSummary ref={summaryRef} items={summaryItems} />}
          <PasswordField
            label={t("setSigningPassword.newPassword")}
            autoComplete="new-password"
            value={newPassword}
            onChange={(value) => {
              setNewPassword(value);
              setServerNewError(undefined);
            }}
            onBlur={() => setNewPasswordBlurred(true)}
            autoFocus
            error={newError}
            inputRef={newRef}
          />
          <PasswordField
            label={t("setSigningPassword.confirmPassword")}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={setConfirmPassword}
            error={confirmError}
            inputRef={confirmRef}
          />

          <PasswordPolicyChecklist
            password={newPassword}
            blurred={newPasswordBlurred}
            heading={t("setSigningPassword.policyHeading")}
          />

          <Button
            type="submit"
            variant="contained"
            size="large"
            disabled={submitting}
            startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
          >
            {submitting ? t("setSigningPassword.saving") : t("setSigningPassword.save")}
          </Button>
        </Box>
      </Paper>
    </>
  );
}
