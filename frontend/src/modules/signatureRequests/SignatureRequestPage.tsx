import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Skeleton, Stack } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { Link, useParams } from "react-router-dom";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { LabPage } from "../../components/lab";
import { useTranslation } from "../../i18n";
import { signatureRequestService, type SignatureRequestDto } from "../../services/signatureRequestService";
import { serverMessage } from "../../utils/errorMessage";
import { SignatureRequestDetail } from "./SignatureRequestDetail";

export function SignatureRequestPage() {
  const { t } = useTranslation("signatureRequests");
  const { id } = useParams();
  const requestId = Number(id);
  const validId = Number.isInteger(requestId) && requestId > 0;
  const [request, setRequest] = useState<SignatureRequestDto | null>(null);
  const [loading, setLoading] = useState(validId);
  const [error, setError] = useState<string | null>(validId ? null : t("notFoundOrDenied"));
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    if (!validId) {
      setLoading(false);
      setRequest(null);
      setError(t("notFoundOrDenied"));
      return;
    }
    const controller = new AbortController();
    // Only another record replaces what is shown; a reload or a language change keeps the open windows and what
    // was typed in them.
    setRequest((shown) => (shown?.id === requestId ? shown : null));
    setLoading(true);
    setError(null);
    signatureRequestService
      .getById(requestId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setRequest(data);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setError(serverMessage(err) ?? t("loadFailed"));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [requestId, validId, reloadKey, t]);

  useBreadcrumb(!validId || request || error ? (validId ? t("requestNumber", { id: requestId }) : t("title")) : null);

  return (
    <LabPage
      title={validId ? t("requestNumber", { id: requestId }) : t("title")}
      actions={
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
          <Button component={Link} to="/signature-requests" variant="outlined" size="small">
            {t("allRequests")}
          </Button>
          <Button component={Link} to="/my-work" startIcon={<ArrowBackIcon />} variant="text" size="small">
            {t("backToMyWork")}
          </Button>
        </Stack>
      }
    >
      {loading && !request ? (
        <Stack spacing={2} role="status" aria-label={t("loading")}>
          <Skeleton variant="rounded" height={88} />
          <Skeleton variant="rounded" height={160} />
          <Skeleton variant="rounded" height={160} />
        </Stack>
      ) : error && !request ? (
        <Alert
          severity="error"
          action={
            validId ? (
              <Button color="inherit" size="small" onClick={reload}>
                {t("retry")}
              </Button>
            ) : undefined
          }
        >
          {error}
        </Alert>
      ) : request ? (
        <Stack spacing={2}>
          {error && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" onClick={reload}>
                  {t("retry")}
                </Button>
              }
            >
              {error}
            </Alert>
          )}
          <SignatureRequestDetail request={request} onUpdated={setRequest} onReload={reload} />
        </Stack>
      ) : null}
    </LabPage>
  );
}
