import React from "react";
import {
  Card,
  CardContent,
  Typography,
  Box,
  Button,
  Stack
} from "@mui/material";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import HighlightOffIcon from "@mui/icons-material/HighlightOff";
import UndoIcon from "@mui/icons-material/Undo";
import RateReviewIcon from "@mui/icons-material/RateReview";
import { Trans } from "react-i18next";
import { Ltr } from "../../../../components/Ltr";
import { useTranslation } from "../../../../i18n";
import { formatDateTimeWithTimeZone } from "../../../../utils/formatDate";
import { formatRoleName } from "../../../../utils/userDisplay";
import type { WorkingStandardQualificationDto } from "../../types";
import type { SignOffActionType } from "../SignOffDialog";

interface QualificationSignOffSectionProps {
  qualification: WorkingStandardQualificationDto;
  canReview: boolean;
  canApprove: boolean;
  onInitiateSignOff: (actionType: SignOffActionType) => void;
}

export const QualificationSignOffSection: React.FC<QualificationSignOffSectionProps> = ({
  qualification,
  canReview,
  canApprove,
  onInitiateSignOff
}) => {
  const { t } = useTranslation("workingStandards");
  const { status, signatures } = qualification;

  const showReviewActions = status === "Assayed" && canReview;
  const showApproveActions = status === "Reviewed" && canApprove;

  // A workflow step the record shows as done but whose signature row is missing (an older record) is
  // reported as unavailable, with the workflow record kept apart. The current user name and the
  // viewer's local time never stand in for the recorded signature.
  const steps = [
    { meaning: "ResultRecorded", label: t("signOffSection.preparedBy"), user: qualification.preparedByUserName, at: qualification.preparedAt },
    { meaning: "Reviewed", label: t("signOffSection.reviewedBy"), user: qualification.reviewedByUserName, at: qualification.reviewedAt },
    { meaning: "Approved", label: t("signOffSection.approvedBy"), user: qualification.approvedByUserName, at: qualification.approvedAt },
    { meaning: "Rejected", label: t("signOffSection.rejectedBy"), user: qualification.rejectedByUserName, at: qualification.rejectedAt }
  ];
  const unavailableSteps = steps.filter(
    (step) => step.user && !signatures.some((sig) => sig.meaning === step.meaning)
  );

  return (
    <Card variant="outlined" sx={{ borderRadius: 2 }}>
      <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5, color: "text.secondary" }}>
          {t("signOffSection.heading")}
        </Typography>

        {/* Recorded signatures, as stored at signing, in signing order */}
        {signatures.length === 0 && unavailableSteps.length === 0 && (
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 2 }}>{t("signOffSection.notSigned")}</Typography>
        )}
        {(signatures.length > 0 || unavailableSteps.length > 0) && (
        <Stack spacing={1} component="ul" role="list" aria-label={t("signOffSection.signaturesAria")}
          sx={{ listStyle: "none", p: 0, m: 0, mb: 2 }}>
          {signatures.map((sig, index) => (
            <Box component="li" key={`${sig.meaning}-${sig.username}-${sig.signedAt}-${index}`}>
              <Typography variant="caption" color="text.secondary">{t("signOffSection.signedBy")}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {sig.printedName}{" "}
                <Ltr>{t("signOffSection.signerIdentity", { username: sig.username, role: formatRoleName(sig.role, sig.role, t) })}</Ltr>
              </Typography>
              <Typography variant="body2">
                <Trans
                  i18nKey="signOffSection.signedAtUtc"
                  ns="workingStandards"
                  values={{ date: formatDateTimeWithTimeZone(sig.signedAt, { timeZone: "UTC" }) }}
                  components={{ ltr: <Ltr>{null}</Ltr> }}
                />
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t("signOffSection.meaning", { text: sig.meaningText })}
              </Typography>
            </Box>
          ))}
          {unavailableSteps.map((step) => (
            <Box component="li" key={step.meaning}>
              <Typography variant="caption" color="text.secondary">{step.label}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{t("signOffSection.signatureUnavailable")}</Typography>
              <Typography variant="body2" color="text.secondary">
                {step.at ? (
                  <Trans
                    i18nKey="signOffSection.workflowRecord"
                    ns="workingStandards"
                    values={{ user: step.user, date: formatDateTimeWithTimeZone(step.at, { timeZone: "UTC" }) }}
                    components={{ ltr: <Ltr>{null}</Ltr> }}
                  />
                ) : (
                  t("signOffSection.workflowRecordNoDate", { user: step.user })
                )}
              </Typography>
            </Box>
          ))}
        </Stack>
        )}

        {/* Action Buttons */}
        {showReviewActions && (
          <Box sx={{ pt: 1.5, borderTop: 1, borderColor: "divider" }}>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600 }}>
              {t("signOffSection.reviewActionsTitle", { permission: "Samples.Review" })}
            </Typography>
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              <Button
                variant="contained"
                color="primary"
                size="small"
                startIcon={<RateReviewIcon fontSize="small" />}
                onClick={() => onInitiateSignOff("review")}
              >
                {t("signOffSection.review")}
              </Button>
              <Button
                variant="outlined"
                color="warning"
                size="small"
                startIcon={<UndoIcon fontSize="small" />}
                onClick={() => onInitiateSignOff("return")}
              >
                {t("signOffSection.returnToDraft")}
              </Button>
              <Button
                variant="outlined"
                color="error"
                size="small"
                startIcon={<HighlightOffIcon fontSize="small" />}
                onClick={() => onInitiateSignOff("rejectReview")}
              >
                {t("signOffSection.reject")}
              </Button>
            </Box>
          </Box>
        )}

        {showApproveActions && (
          <Box sx={{ pt: 1.5, borderTop: 1, borderColor: "divider" }}>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600 }}>
              {t("signOffSection.approvalActionsTitle", { permission: "Samples.Approve" })}
            </Typography>
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              <Button
                variant="contained"
                color="success"
                size="small"
                startIcon={<CheckCircleOutlinedIcon fontSize="small" />}
                onClick={() => onInitiateSignOff("approve")}
              >
                {t("signOffSection.approve")}
              </Button>
              <Button
                variant="outlined"
                color="error"
                size="small"
                startIcon={<HighlightOffIcon fontSize="small" />}
                onClick={() => onInitiateSignOff("rejectApproval")}
              >
                {t("signOffSection.reject")}
              </Button>
            </Box>
          </Box>
        )}
      </CardContent>
    </Card>
  );
};
