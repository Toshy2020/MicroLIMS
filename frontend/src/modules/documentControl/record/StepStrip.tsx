import { Box, Typography } from "@mui/material";
import CheckIcon from "@mui/icons-material/Check";
import { useTranslation } from "../../../i18n";

export interface RecordStep {
  key: string;
  label: string;
  state: "done" | "current" | "todo";
  detail: string;
}

/** Where the revision is: each step with its state in words and by shape, not by colour alone. */
export function StepStrip({ steps, caption }: { steps: RecordStep[]; caption: string }) {
  const { t } = useTranslation("documentControl");
  return (
    <Box>
      <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontWeight: 700, mb: 1 }}>{caption}</Typography>
      <Box
        component="ol"
        aria-label={caption}
        sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1, gridTemplateColumns: { xs: "1fr", md: `repeat(${steps.length}, 1fr)` } }}
      >
        {steps.map((step) => (
          <Box
            component="li"
            key={step.key}
            aria-current={step.state === "current" ? "step" : undefined}
            sx={{
              borderColor: step.state === "todo" ? "divider" : "primary.main",
              borderStyle: "solid",
              borderWidth: { xs: `0 0 0 ${step.state === "current" ? 6 : 3}px`, md: `${step.state === "current" ? 6 : 3}px 0 0 0` },
              pl: { xs: 1.25, md: 0 },
              pt: { xs: 0, md: 0.75 }
            }}
          >
            <Typography variant="body2" sx={{ display: "flex", alignItems: "center", gap: 0.5, fontWeight: step.state === "todo" ? 400 : 700 }}>
              {step.state === "done" && <CheckIcon fontSize="small" titleAccess={t("detail.steps.done")} />}
              {step.label}
            </Typography>
            <Typography variant="caption" sx={{ color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>{step.detail}</Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
