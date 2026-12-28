import { Box, Typography, useTheme } from "@mui/material";
import CancelOutlinedIcon from "@mui/icons-material/CancelOutlined";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import RadioButtonCheckedIcon from "@mui/icons-material/RadioButtonChecked";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import { useTranslation } from "../../i18n";
import type { DisposalRequestDetailDto } from "../../services/retentionService";
import { formatUtcTimestamp, numericStyle } from "./RetentionFields";

interface Step {
  key: string;
  label: string;
  state: "done" | "current" | "todo";
  current?: boolean;
  signature?: DisposalRequestDetailDto["signatures"][number];
}

/** Where the request stands. Display only: the status and the signatures are the server's. */
export function DisposalProgress({ detail }: { detail: DisposalRequestDetailDto }) {
  const { t } = useTranslation("retention");
  const theme = useTheme();
  const { status } = detail.summary;
  // Matched by what was signed, never by the position in the list.
  const requested = detail.signatures.find((s) => s.meaning === "DisposalRequested");
  const approved = detail.signatures.find((s) => s.meaning === "DisposalApproved");
  const cancelled = status === "Cancelled";
  const reached = ["Draft", "Requested", "Approved", "Closed"].indexOf(status);
  const stateOf = (index: number, signed: boolean): Step["state"] => {
    if (cancelled) return index === 0 || signed ? "done" : "todo";
    if (index < reached || status === "Closed") return "done";
    return index === reached ? "current" : "todo";
  };
  const noneDisposed = status === "Closed" && !detail.items.some((item) => item.disposedAtUtc !== null);

  const steps: Step[] = [
    { key: "draft", label: t("disposal.progress.draft"), state: stateOf(0, false) },
    { key: "requested", label: t("disposal.progress.requested"), state: stateOf(1, Boolean(requested)), signature: requested },
    { key: "approved", label: t("disposal.progress.approved"), state: stateOf(2, Boolean(approved)), signature: approved },
    {
      key: "closed",
      label: t(noneDisposed ? "disposal.progress.closedNone" : "disposal.progress.closed"),
      state: stateOf(3, false),
      current: status === "Closed"
    },
    ...(cancelled ? [{ key: "cancelled", label: t("disposal.progress.cancelled"), state: "current" as const }] : [])
  ];

  const icon = (step: Step) => {
    if (step.key === "cancelled") return <CancelOutlinedIcon fontSize="small" sx={{ color: theme.custom.status.action.text }} />;
    if (step.state === "done") return <CheckCircleOutlinedIcon fontSize="small" sx={{ color: theme.custom.status.notDetected.text }} />;
    if (step.state === "current") return <RadioButtonCheckedIcon fontSize="small" sx={{ color: theme.custom.status.info.text }} />;
    return <RadioButtonUncheckedIcon fontSize="small" sx={{ color: "text.secondary" }} />;
  };

  return (
    <Box
      component="ol"
      aria-label={t("disposal.progress.label")}
      sx={{ m: 0, p: 0, listStyle: "none", display: "flex", flexDirection: { xs: "column", sm: "row" }, gap: 1.5 }}
    >
      {steps.map((step) => (
        <Box
          component="li"
          key={step.key}
          aria-current={step.current || step.state === "current" ? "step" : undefined}
          sx={{ flex: 1, minWidth: 0, display: "flex", gap: 1, alignItems: "flex-start", overflowWrap: "anywhere" }}
        >
          <Box component="span" aria-hidden="true" sx={{ display: "inline-flex" }}>
            {icon(step)}
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" sx={{ fontWeight: step.state === "todo" ? 400 : 700 }}>
              {step.label}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {t(`disposal.progress.state.${step.state}`)}
            </Typography>
            {step.signature && (
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", ...numericStyle }}>
                {`${step.signature.signer} · ${formatUtcTimestamp(step.signature.signedAtUtc)}`}
              </Typography>
            )}
          </Box>
        </Box>
      ))}
    </Box>
  );
}
