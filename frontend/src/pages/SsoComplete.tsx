import { useEffect, useRef, useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import { Alert, Box, CircularProgress, Link, Stack, Typography } from "@mui/material";
import { useAuth } from "../contexts/AuthContext";
import { completeSignInSession } from "../modules/authentication/completeSignIn";
import { ssoService } from "../modules/authentication/services/ssoService";
import { SignInFrame, SIGN_IN_LINK_SX } from "../modules/authentication/components/SignInFrame";
import { useTranslation } from "../i18n";

export function SsoCompletePage() {
  const { t } = useTranslation("account");
  const { login } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    document.title = t("ssoComplete.documentTitle");
  }, [t]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const rawHash = window.location.hash;
    if (rawHash) {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }

    const params = new URLSearchParams(rawHash.startsWith("#") ? rawHash.slice(1) : rawHash);
    const errorParam = params.get("error");
    const code = params.get("code");

    if (errorParam || !code) {
      setError(t("ssoComplete.genericError"));
      return;
    }

    ssoService
      .exchange(code)
      .then(async (result) => {
        await completeSignInSession(result, login);
        if (!mountedRef.current) return;
        navigate(result.signingPasswordRequired ? "/set-signing-password" : "/", { replace: true });
      })
      .catch(() => {
        if (mountedRef.current) {
          setError(t("ssoComplete.genericError"));
        }
      });
  }, [login, navigate, t]);

  return (
    <SignInFrame>
      <Stack spacing={2}>
        <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700 }}>
          {t("ssoComplete.title")}
        </Typography>
        {error ? (
          <>
            <Alert severity="error" role="alert">
              {error}
            </Alert>
            <Box>
              <Link component={RouterLink} to="/login" underline="hover" sx={SIGN_IN_LINK_SX}>
                {t("ssoComplete.backToSignIn")}
              </Link>
            </Box>
          </>
        ) : (
          <Stack spacing={2} sx={{ alignItems: "center" }} role="status" aria-live="polite">
            <CircularProgress size={28} />
            <Typography sx={{ fontSize: 14, color: "text.secondary" }}>
              {t("ssoComplete.completing")}
            </Typography>
          </Stack>
        )}
      </Stack>
    </SignInFrame>
  );
}
