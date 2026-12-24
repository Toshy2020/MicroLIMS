import {
  Box,
  Button
} from "@mui/material";
import CancelOutlinedIcon from "@mui/icons-material/CancelOutlined";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import { RecordHeader } from "../../../components/lab/RecordHeader";
import { IcpStatusBadge } from "../components/IcpStatusBadge";
import { IcpElementStatusStrip } from "../components/IcpElementStatusStrip";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import type { IcpRunDto } from "../types";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";

export interface IcpWorkspaceRunHeaderProps {
  run: IcpRunDto;
  canOperate: boolean;
  completing: boolean;
  onAbandon: () => void;
  onComplete: () => void;
}

export function IcpWorkspaceRunHeader({
  run,
  canOperate,
  completing,
  onAbandon,
  onComplete
}: IcpWorkspaceRunHeaderProps) {
  const { t } = useTranslation("icpWorkspace");
  const calibrationStatus = run.calibration?.status ?? "Pending";
  const hasElements = Boolean(run.calibration?.elements && run.calibration.elements.length > 0);

  return (
    <Box sx={{ mb: 2 }}>
      <RecordHeader
        identifier={run.equipmentCode}
        name={run.equipmentName}
        nameInHeading
        headingLevel="h1"
        badges={[
          <IcpStatusBadge key="runStatus" status={run.status} size="medium" />,
          <IcpStatusBadge
            key="calibrationStatus"
            status={calibrationStatus}
            label={t("run.header.calibrationBadge", { status: calibrationStatus })}
            size="medium"
          />
        ]}
        meta={[
          {
            key: "runCode",
            label: t("run.header.runCode"),
            value: (
              <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>
                <Ltr>{run.code}</Ltr>
              </Box>
            )
          },
          {
            key: "analyst",
            label: t("run.header.analyst"),
            value: run.analystUserName ?? t("run.header.analystFallback")
          },
          {
            key: "started",
            label: t("run.header.started"),
            value: <Ltr>{formatDateTimeWithTimeZone(run.startedAt)}</Ltr>
          }
        ]}
        actions={
          run.status === "Open" && canOperate
            ? [
                {
                  key: "abandon",
                  element: (
                    <Button
                      variant="outlined"
                      color="error"
                      size="small"
                      startIcon={<CancelOutlinedIcon />}
                      onClick={onAbandon}
                      sx={{ textTransform: "none" }}
                    >
                      {t("run.header.abandonRun")}
                    </Button>
                  )
                },
                {
                  key: "complete",
                  element: (
                    <Button
                      variant="contained"
                      color="primary"
                      size="small"
                      startIcon={<CheckCircleOutlinedIcon />}
                      onClick={onComplete}
                      disabled={completing}
                      sx={{ textTransform: "none", fontWeight: 600 }}
                    >
                      {completing ? t("run.header.completing") : t("run.header.completeRun")}
                    </Button>
                  )
                }
              ]
            : undefined
        }
      />
      {hasElements && (
        <Box sx={{ mt: 1.5 }}>
          <IcpElementStatusStrip elements={run.calibration?.elements} />
        </Box>
      )}
    </Box>
  );
}
