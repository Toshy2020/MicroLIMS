import React from "react";
import { Box, IconButton, Chip } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { Trans } from "react-i18next";
import { RecordHeader } from "../../../../components/lab/RecordHeader";
import { Ltr } from "../../../../components/Ltr";
import { StatusBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "../../../../i18n";
import { formatDateTimeWithTimeZone } from "../../../../utils/formatDate";
import type { WorkingStandardQualificationDto } from "../../types";

interface QualificationHeaderProps {
  qualification: WorkingStandardQualificationDto;
  onClose: () => void;
}

export const QualificationHeader: React.FC<QualificationHeaderProps> = ({
  qualification,
  onClose
}) => {
  const { t } = useTranslation("workingStandards");
  const dateText = formatDateTimeWithTimeZone(qualification.createdAt);

  return (
    <Box sx={{ p: 2.5, borderBottom: 1, borderColor: "divider", display: "flex", alignItems: "flex-start", gap: 1 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
      <RecordHeader
        identifier={qualification.code}
        headingLevel="h2"
        name={
          qualification.createdByUserName ? (
            <Trans
              i18nKey="drawer.createdOnBy"
              ns="workingStandards"
              values={{ date: dateText, user: qualification.createdByUserName }}
              components={{ ltr: <Ltr>{null}</Ltr> }}
            />
          ) : (
            <Trans
              i18nKey="drawer.createdOn"
              ns="workingStandards"
              values={{ date: dateText }}
              components={{ ltr: <Ltr>{null}</Ltr> }}
            />
          )
        }
        badges={[
          <Chip
            key="kind"
            size="small"
            label={t(`qualificationKinds.${qualification.kind}`, { defaultValue: qualification.kind })}
            color={qualification.kind === "Initial" ? "primary" : "secondary"}
            variant="outlined"
            sx={{ fontSize: 12, height: 20 }}
          />,
          <StatusBadge
            key="status"
            status={qualification.status}
            label={t(`qualificationStatuses.${qualification.status}`, { defaultValue: qualification.status })}
          />
        ]}
      />
      </Box>
      <IconButton onClick={onClose} size="small" aria-label={t("actions.close")}>
        <CloseIcon fontSize="small" />
      </IconButton>
    </Box>
  );
};
