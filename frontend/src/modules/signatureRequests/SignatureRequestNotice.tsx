import { Alert, Button, Chip, Stack, Tooltip, Typography } from "@mui/material";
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

export function WaitingForQaChip({ requests }: { requests?: PendingSignatureRequest[] | null }) {
  const { t } = useTranslation(["signatureRequests", "receiving"]);
  if (!requests || requests.length === 0) return null;
  const details = requests
    .map((r) =>
      t("recordNotice.chipDetail", {
        kind: t(`kinds.${r.kind}`, { defaultValue: r.kind }),
        name: r.requestedBy,
        time: formatUtcDateTime(r.requestedAtUtc)
      })
    )
    .join(" | ");
  const firstKind = t(`kinds.${requests[0].kind}`, { defaultValue: requests[0].kind });
  const first = t("recordNotice.chipLabel", {
    status: t("receiving:register.nextAction.waitingForQa"),
    kind: firstKind
  });
  const label = requests.length > 1 ? `${first} +${requests.length - 1}` : first;
  return (
    <Tooltip title={details}>
      <Chip
        size="small"
        tabIndex={0}
        // A named role, so the label with every waiting change is announced.
        role="note"
        aria-label={t("recordNotice.chipAria", { label, details })}
        label={label}
        sx={(theme) => ({
          height: 20,
          fontSize: 12,
          fontWeight: 700,
          color: theme.custom.status.info.text,
          bgcolor: theme.custom.status.info.bg,
          border: `1px solid ${theme.custom.status.info.border}`
        })}
      />
    </Tooltip>
  );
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
      <Alert severity="info" role="status" onClose={onClose} closeText={t("sentBanner.dismiss")}>
        <Stack spacing={0.75} sx={{ alignItems: "flex-start" }}>
          <div>
            <Typography variant="subtitle2" component="span" sx={{ display: "block", fontWeight: 700 }}>
              {t("sentBanner.title")}
            </Typography>
            <Ltr>{t("sentBanner.detail", { id: requestId, signer: signerLabel })}</Ltr>
          </div>
          <Button
            component={Link}
            to={`/signature-requests/${requestId}`}
            color="inherit"
            size="small"
            sx={{ textTransform: "none", fontWeight: 600, px: 0.75, minWidth: 0 }}
          >
            {t("viewRequest")}
          </Button>
        </Stack>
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
