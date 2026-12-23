import { useMemo } from "react";
import { Box, Typography, Alert, useTheme } from "@mui/material";
import { Trans } from "react-i18next";
import ErrorOutlinedIcon from "@mui/icons-material/ErrorOutlined";
import { DetailTable, type DetailColumn } from "../../../components/lab";
import { StatusBadge } from "../../../components/StatusBadge";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { IcpStatusBadge } from "../components/IcpStatusBadge";
import { formatQuantityLabel } from "./entryMapping";
import type { IcpPreviewResultDto, IcpOfficialResultDto } from "../types";

export interface IcpPreviewCardProps {
  preview?: IcpPreviewResultDto[];
  official?: IcpOfficialResultDto[];
  submitted?: boolean;
}

export function IcpPreviewCard({
  preview = [],
  official = [],
  submitted = false
}: IcpPreviewCardProps) {
  const { t } = useTranslation("icpWorkspace");
  const theme = useTheme();

  const officialColumns = useMemo<DetailColumn<IcpOfficialResultDto>[]>(() => [
    {
      key: "parameter",
      label: t("entry.preview.columns.parameter"),
      render: (o) => <Box component="span" sx={{ fontWeight: 600 }}><Ltr>{o.parameterName}</Ltr></Box>
    },
    {
      key: "quantity",
      label: t("entry.preview.columns.quantity"),
      render: (o) => formatQuantityLabel(o.quantity)
    },
    {
      key: "result",
      label: t("entry.preview.columns.result"),
      numeric: true,
      render: (o) => <Box component="span" sx={{ fontWeight: 700 }}><Ltr>{o.display}</Ltr></Box>
    },
    {
      key: "specLimit",
      label: t("entry.preview.columns.specLimit"),
      render: (o) => (o.specLimit ? <Ltr>{o.specLimit}</Ltr> : "—")
    },
    {
      key: "status",
      label: t("entry.preview.columns.status"),
      render: (o) => <IcpStatusBadge status={o.status} />
    }
  ], [t]);

  const previewColumns = useMemo<DetailColumn<IcpPreviewResultDto>[]>(() => [
    {
      key: "parameter",
      label: t("entry.preview.columns.parameter"),
      render: (p) => <Box component="span" sx={{ fontWeight: 600 }}><Ltr>{p.parameterName}</Ltr></Box>
    },
    {
      key: "quantity",
      label: t("entry.preview.columns.quantity"),
      render: (p) => formatQuantityLabel(p.quantity)
    },
    {
      key: "result",
      label: t("entry.preview.columns.result"),
      numeric: true,
      render: (p) => <Box component="span" sx={{ fontWeight: 700 }}><Ltr>{p.display}</Ltr></Box>
    },
    {
      key: "unit",
      label: t("entry.preview.columns.unit"),
      render: (p) => (p.unit ? <Ltr>{p.unit}</Ltr> : "—")
    },
    {
      key: "specLimit",
      label: t("entry.preview.columns.specLimit"),
      render: (p) => (p.specLimit ? <Ltr>{p.specLimit}</Ltr> : "—")
    },
    {
      key: "status",
      label: t("entry.preview.columns.status"),
      render: (p) => (p.status ? <IcpStatusBadge status={p.status} /> : "—")
    },
    {
      key: "problem",
      label: t("entry.preview.columns.problem"),
      render: (p) =>
        p.problem ? (
          <Typography
            variant="body2"
            sx={{
              color: theme.custom.status.detected.text,
              fontWeight: 600,
              fontSize: 13,
              display: "flex",
              alignItems: "center",
              gap: 0.5
            }}
          >
            <ErrorOutlinedIcon fontSize="small" sx={{ fontSize: 16 }} />
            {p.problem}
          </Typography>
        ) : (
          <Typography variant="body2" sx={{ color: "text.disabled" }}>
            —
          </Typography>
        )
    }
  ], [t, theme]);

  if (submitted) {
    return (
      <Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", mb: 1.5 }}>
          <StatusBadge status="Completed" label={t("entry.preview.officialBadge")} />
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {t("entry.preview.officialSubtitle")}
          </Typography>
        </Box>

        {official.length === 0 ? (
          <Alert severity="info">
            {t("entry.preview.noOfficial")}
          </Alert>
        ) : (
          <DetailTable
            label={t("entry.preview.officialBadge")}
            columns={officialColumns}
            rows={official}
            getRowId={(o, idx) => `${o.parameterName}-${o.quantity}-${idx}`}
            sx={{ borderRadius: 1.5 }}
          />
        )}
      </Box>
    );
  }

  const hasProblems = preview.some((p) => p.problem != null);

  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", mb: 1.5 }}>
        <StatusBadge status="Pending Review" label={t("entry.preview.draftBadge")} />
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {t("entry.preview.draftSubtitle")}
        </Typography>
      </Box>

      {hasProblems && (
        <Alert severity="warning" icon={<ErrorOutlinedIcon />} sx={{ mb: 2 }}>
          <Trans
            i18nKey="entry.preview.warningAlert"
            ns="icpWorkspace"
            components={{ strong: <strong /> }}
          />
        </Alert>
      )}

      {preview.length === 0 ? (
        <Alert severity="info">
          <Trans
            i18nKey="entry.preview.noPreview"
            ns="icpWorkspace"
            components={{ strong: <strong /> }}
          />
        </Alert>
      ) : (
        <DetailTable
          label={t("entry.preview.draftBadge")}
          columns={previewColumns}
          rows={preview}
          getRowId={(p, idx) => `${p.icpTestElementId}-${p.quantity}-${idx}`}
          rowTone={(p) => (p.problem ? "detected" : undefined)}
          sx={{ borderRadius: 1.5 }}
        />
      )}
    </Box>
  );
}
