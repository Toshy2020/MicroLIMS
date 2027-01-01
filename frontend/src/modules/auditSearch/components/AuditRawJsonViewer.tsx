import { useId, useState } from "react";
import { Box, Button, Collapse, Typography } from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import { toast } from "sonner";
import { monospaceFontFamily } from "../../../theme/palette";
import { useTranslation } from "../../../i18n";

interface Props {
  previousValue: string | null;
  newValue: string | null;
}

// Parsed JSON objects/arrays go in as JSON; everything else (including "") stays the exact stored string.
function parsed(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === "object" ? value : raw;
  } catch {
    return raw;
  }
}

function display(raw: string | null): string {
  if (raw === null) return "null";
  const value = parsed(raw);
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

// The values exactly as stored, under their technical names.
export function AuditRawJsonViewer({ previousValue, newValue }: Props) {
  const { t } = useTranslation("auditSearch");
  const [open, setOpen] = useState(false);
  const regionId = useId();

  const copyBoth = async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ previousValue: parsed(previousValue), newValue: parsed(newValue) }, null, 2)
      );
      toast.success(t("raw.copied"));
    } catch {
      toast.error(t("raw.copyFailed"), { duration: Infinity });
    }
  };

  return (
    <Box>
      <Button size="small" variant="text" aria-expanded={open} aria-controls={open ? regionId : undefined} onClick={() => setOpen((v) => !v)}>
        {t(open ? "raw.hide" : "raw.show")}
      </Button>
      <Collapse in={open} id={regionId} unmountOnExit>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 1.5, mt: 0.5 }}>
          {[
            { label: t("diff.before"), raw: previousValue },
            { label: t("diff.after"), raw: newValue }
          ].map((side) => (
            <Box key={side.label} sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>{side.label}</Typography>
              <Box
                component="pre"
                dir="ltr"
                tabIndex={0}
                aria-label={side.label}
                role="group"
                sx={{
                  m: 0,
                  p: 1.5,
                  bgcolor: "background.default",
                  border: 1,
                  borderColor: "divider",
                  borderRadius: 1,
                  fontSize: 12,
                  fontFamily: monospaceFontFamily,
                  overflow: "auto",
                  maxHeight: 250
                }}
              >
                {display(side.raw)}
              </Box>
            </Box>
          ))}
        </Box>
        <Button size="small" variant="outlined" startIcon={<ContentCopyIcon />} onClick={() => void copyBoth()} sx={{ mt: 1 }}>
          {t("raw.copy")}
        </Button>
      </Collapse>
    </Box>
  );
}
