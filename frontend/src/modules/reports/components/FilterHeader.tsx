import { Box, Button, Link, Stack } from "@mui/material";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { SectionTitle } from "../../../components/SectionTitle";
import { useTranslation } from "../../../i18n";

interface FilterHeaderProps {
  title: string;
  resetLabel: string;
  open: boolean;
  activeCount: number;
  controlsId: string;
  onToggle: () => void;
  onReset: () => void;
}

export function FilterHeader({
  title,
  resetLabel,
  open,
  activeCount,
  controlsId,
  onToggle,
  onReset
}: FilterHeaderProps) {
  const { t } = useTranslation("reports");
  const toggleLabel = open
    ? t("filterToggle.hide")
    : activeCount > 0
      ? t("filterToggle.showWithCount", { count: activeCount })
      : t("filterToggle.show");

  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
      <SectionTitle flush>{title}</SectionTitle>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
        <Link component="button" type="button" onClick={onReset} sx={{ minHeight: 24, fontSize: 13 }} underline="hover">
          {resetLabel}
        </Link>
        <Button
          size="small"
          aria-expanded={open}
          aria-controls={controlsId}
          endIcon={open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
          onClick={onToggle}
          sx={{ fontWeight: 600 }}
        >
          {toggleLabel}
        </Button>
      </Stack>
    </Box>
  );
}
