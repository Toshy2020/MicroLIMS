import { Stack, Typography } from "@mui/material";
import { useTranslation } from "../../i18n";
import { formatUtcDateTime } from "../../utils/formatDate";
import type { IdentificationDecision, IdentificationManifestation, QaApprovalManifestation } from "../../services/identificationService";

// The label follows the decision the server recorded with the signature, never a fixed "confirmed".
const DECISION_KEY: Record<IdentificationDecision, "confirmedBy" | "rejectedBy" | "replacedBy"> = {
  Confirm: "confirmedBy", Reject: "rejectedBy", ReplaceFinalIdentity: "replacedBy"
};

export function IdentificationManifestations({ signatures }: { signatures: IdentificationManifestation[] | null }) {
  const { t } = useTranslation("identification");
  return signatures?.length ? (
    <Stack>
      {signatures.map(({ printedName, signedAtUtc, meaningText, decision }, index) => (
        <Typography key={index} variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {t(DECISION_KEY[decision], { name: printedName, time: formatUtcDateTime(signedAtUtc), meaning: meaningText })}
        </Typography>
      ))}
    </Stack>
  ) : null;
}

export function QaApprovals({ approvals }: { approvals: QaApprovalManifestation[] | undefined }) {
  const { t } = useTranslation("identification");
  return approvals?.length ? (
    <Stack component="section" aria-label={t("qaApprovals")}>
      <Typography variant="subtitle2" component="h3">{t("qaApprovals")}</Typography>
      {approvals.map(({ printedName, signedAtUtc, meaningText, reason }, index) => (
        <Typography key={index} variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {t("qaApprovedBy", { name: printedName, time: formatUtcDateTime(signedAtUtc), meaning: meaningText, reason: reason ?? "" })}
        </Typography>
      ))}
    </Stack>
  ) : null;
}
