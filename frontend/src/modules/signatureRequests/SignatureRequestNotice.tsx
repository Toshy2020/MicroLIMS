import { Alert, Button, Stack, Typography } from "@mui/material";
import { Link } from "react-router-dom";
import { Ltr } from "../../components/Ltr";
import { useTranslation } from "../../i18n";
import type { PendingSignatureRequest, RequiredSigner } from "../../services/signatureRequestService";
import { formatUtcDateTime } from "../../utils/formatDate";

function requiredSignerOf(request: PendingSignatureRequest): RequiredSigner {
  return request.kind === "MonitoringWindowChange" || request.kind === "MonitoringDeviationClose"
    ? "MonitoringApprover"
    : "Qa";
}

export function SignatureRequestNotice({ requests }: { requests?: PendingSignatureRequest[] | null }) {
  const { t } = useTranslation("signatureRequests");
  if (!requests || requests.length === 0) return null;

  return (
    <Stack spacing={1}>
      {requests.map((req) => {
        const kindLabel = t(`kinds.${req.kind}`, { defaultValue: req.kind });
        const signerLabel = t(`signers.${requiredSignerOf(req)}`, { defaultValue: requiredSignerOf(req) });
        return (
          <Alert
            key={req.requestId}
            severity="info"
            role="status"
            action={
              <Button
                component={Link}
                to={`/signature-requests/${req.requestId}`}
                color="inherit"
                size="small"
                sx={{ textTransform: "none", fontWeight: 600, whiteSpace: "nowrap" }}
              >
                {t("viewRequest")}
              </Button>
            }
          >
            {t("recordNotice.text", {
              kind: kindLabel,
              name: req.requestedBy,
              time: formatUtcDateTime(req.requestedAtUtc),
              signer: signerLabel
            })}
          </Alert>
        );
      })}
    </Stack>
  );
}

export function SentForSignatureAlert({
  requestId,
  requiredSigner,
  deliveryWarning,
  onClose
}: {
  requestId: number;
  requiredSigner: RequiredSigner;
  deliveryWarning?: string | null;
  onClose?: () => void;
}) {
  const { t } = useTranslation("signatureRequests");
  const signerLabel = t(`signers.${requiredSigner}`, { defaultValue: requiredSigner });

  return (
    <Stack spacing={1}>
      <Alert
        severity="info"
        role="status"
        onClose={onClose}
        action={
          <Button
            component={Link}
            to={`/signature-requests/${requestId}`}
            color="inherit"
            size="small"
            sx={{ textTransform: "none", fontWeight: 600, whiteSpace: "nowrap" }}
          >
            {t("viewRequest")}
          </Button>
        }
      >
        <Typography variant="subtitle2" component="span" sx={{ display: "block", fontWeight: 700 }}>
          {t("sentBanner.title")}
        </Typography>
        <Ltr>{t("sentBanner.detail", { id: requestId, signer: signerLabel })}</Ltr>
      </Alert>
      {deliveryWarning && (
        <Alert severity="warning" role="status">
          <Typography variant="subtitle2" component="span" sx={{ display: "block", fontWeight: 700 }}>
            {t("deliveryWarningTitle")}
          </Typography>
          {deliveryWarning}
        </Alert>
      )}
    </Stack>
  );
}
