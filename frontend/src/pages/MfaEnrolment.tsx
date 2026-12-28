import { useCallback, useEffect, useState } from "react";
import { Typography } from "@mui/material";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { toast } from "sonner";
import { getErrorMessage } from "../utils/errorMessage";
import { completeSignInSession } from "../modules/authentication/completeSignIn";
import { mfaService } from "../modules/authentication/services/mfaService";
import type { LoginResult } from "../modules/authentication/services/authenticationService";
import { AuthenticatedEnrolmentFlow, EnrolmentSteps } from "../modules/authentication/components/EnrolmentSteps";
import { SignInFrame } from "../modules/authentication/components/SignInFrame";
import { useTranslation } from "../i18n";

interface MfaEnrolmentLocationState {
  mfaToken?: string;
}

/**
 * Hosts both forced login-time enrolment (by `mfaToken` in router state) and
 * voluntary enrolment for already signed-in users.
 */
export function MfaEnrolmentPage() {
  const { t } = useTranslation("account");
  const { token, login } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const stateToken = (location.state as MfaEnrolmentLocationState | null)?.mfaToken ?? null;
  const [mfaToken, setMfaToken] = useState<string | null>(stateToken);
  const [pendingLogin, setPendingLogin] = useState<LoginResult | null>(null);

  // The token and the pending sign-in live in this component's state only and go with it. No cleanup
  // resets them: StrictMode runs effects twice and would drop the token while the page is still open.
  useEffect(() => {
    document.title = t("enrolment.documentTitle");
  }, [t]);

  const startTokenEnrolment = useCallback(() => {
    if (!mfaToken) return Promise.reject(new Error("Missing enrolment challenge."));
    return mfaService.startEnrolmentWithToken(mfaToken);
  }, [mfaToken]);

  const confirmTokenEnrolment = useCallback(
    async (code: string) => {
      if (!mfaToken) throw new Error("Missing enrolment challenge.");
      const res = await mfaService.confirmEnrolmentWithToken(mfaToken, code);
      setPendingLogin(res.login);
      return { recoveryCodes: res.recoveryCodes };
    },
    [mfaToken]
  );

  const handleForcedDone = useCallback(async () => {
    const loginPayload = pendingLogin;
    setPendingLogin(null);
    setMfaToken(null);
    if (!loginPayload) {
      navigate("/login", { replace: true });
      return;
    }
    try {
      await completeSignInSession(loginPayload, login);
      navigate("/my-work", { replace: true });
    } catch (err: unknown) {
      // The second factor is set up; only the final sign-in step failed.
      toast.error(getErrorMessage(err, t("enrolment.signInIncomplete")));
      navigate("/login", { replace: true });
    }
  }, [login, navigate, pendingLogin, t]);

  const startAuthenticatedEnrolment = useCallback((password: string) => {
    return mfaService.startEnrolment(password);
  }, []);

  const confirmAuthenticatedEnrolment = useCallback((code: string) => {
    return mfaService.confirmEnrolment(code);
  }, []);

  const handleAuthenticatedDone = useCallback(() => {
    navigate("/profile", { replace: true });
  }, [navigate]);

  if (!token && !mfaToken && !pendingLogin) {
    return <Navigate to="/login" replace />;
  }

  return (
    <SignInFrame>
      <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700, mb: 2 }}>
        {t("enrolment.pageTitle")}
      </Typography>
      {token ? (
        <AuthenticatedEnrolmentFlow
          startWithPassword={startAuthenticatedEnrolment}
          confirm={confirmAuthenticatedEnrolment}
          onDone={handleAuthenticatedDone}
        />
      ) : (
        <EnrolmentSteps
          start={startTokenEnrolment}
          confirm={confirmTokenEnrolment}
          onDone={() => void handleForcedDone()}
          backToSignIn
        />
      )}
    </SignInFrame>
  );
}
