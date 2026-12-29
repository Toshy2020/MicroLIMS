import { useState } from "react";
import {
  Box,
  Button,
  CircularProgress,
  Menu,
  MenuItem,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useTheme
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ContentPasteIcon from "@mui/icons-material/ContentPaste";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { useTranslation } from "../../../../i18n";
import type { SpecCoverageSummary, SpecStatusFilter } from "./specTableHelpers";

interface SpecToolbarProps {
  statusFilter: SpecStatusFilter;
  counts: Record<SpecStatusFilter, number>;
  coverage: SpecCoverageSummary;
  showCoverage: boolean;
  canWrite: boolean;
  loading: boolean;
  isPhone: boolean;
  pasteBarOpen: boolean;
  addButtonRef: React.RefObject<HTMLButtonElement | null>;
  onStatusChange: (next: SpecStatusFilter) => void;
  onAdd: () => void;
  onCopy: () => void;
  onTogglePaste: () => void;
}

export function SpecToolbar({
  statusFilter,
  counts,
  coverage,
  showCoverage,
  canWrite,
  loading,
  isPhone,
  pasteBarOpen,
  addButtonRef,
  onStatusChange,
  onAdd,
  onCopy,
  onTogglePaste
}: SpecToolbarProps) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);

  const tabs: { value: SpecStatusFilter; label: string }[] = [
    { value: "all", label: `${t("itemsSpecs.tabAll")} ${counts.all}` },
    { value: "active", label: `${t("itemsSpecs.tabActive")} ${counts.active}` },
    { value: "retired", label: `${t("itemsSpecs.tabRetired")} ${counts.retired}` }
  ];

  const { allCovered } = coverage;
  const coverageText =
    coverage.naCount > 0
      ? t("itemsSpecs.coverageWithNa", { count: coverage.naCount, set: coverage.setCount, total: coverage.totalCount, na: coverage.naCount })
      : t("itemsSpecs.coverage", { set: coverage.setCount, total: coverage.totalCount });

  const partialGapText =
    coverage.partialGaps.length > 0
      ? coverage.partialGaps
          .map((gap) => (gap.openGrades.length > 0 ? `${gap.testCode} (${gap.openGrades.join(", ")})` : gap.testCode))
          .join(", ")
      : "";

  return (
    <Box sx={{ mb: 2 }}>
    <Stack
      direction={{ xs: "column", md: "row" }}
      spacing={1.5}
      sx={{
        alignItems: { xs: "stretch", md: "center" },
        justifyContent: "space-between"
      }}
    >
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        sx={{ alignItems: { xs: "stretch", sm: "center" }, flexWrap: "wrap" }}
      >
        <ToggleButtonGroup
          exclusive
          size="small"
          value={statusFilter}
          onChange={(_, val: SpecStatusFilter | null) => val && onStatusChange(val)}
          aria-label={t("itemsSpecs.tabsAria")}
          fullWidth={isPhone}
        >
          {tabs.map((tab) => (
            <ToggleButton
              key={tab.value}
              value={tab.value}
              aria-pressed={statusFilter === tab.value}
              sx={{
                textTransform: "none",
                fontWeight: 600,
                px: 1.5,
                minHeight: { xs: 44, sm: undefined },
                fontVariantNumeric: "tabular-nums"
              }}
            >
              {tab.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>

        {showCoverage && (
          <Box
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: 0.5,
              color: allCovered ? theme.custom.status.notDetected.text : "text.secondary"
            }}
          >
            {allCovered && <CheckCircleOutlinedIcon sx={{ fontSize: 16 }} />}
            <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
              {coverageText}
            </Typography>
          </Box>
        )}
        {loading && <CircularProgress size={16} />}
      </Stack>

      {canWrite && (
        isPhone ? (
          <Stack direction="row" spacing={1}>
            <Button
              ref={addButtonRef}
              variant="contained"
              startIcon={<AddIcon />}
              onClick={onAdd}
              fullWidth
              sx={{ textTransform: "none", fontWeight: 600, minHeight: 44 }}
            >
              {t("itemsSpecs.addParameter")}
            </Button>
            <Button
              variant="outlined"
              startIcon={<MoreVertIcon />}
              onClick={(e) => setMoreAnchor(e.currentTarget)}
              sx={{ textTransform: "none", minHeight: 44, flexShrink: 0 }}
            >
              {t("itemsSpecs.moreActions")}
            </Button>
            <Menu anchorEl={moreAnchor} open={Boolean(moreAnchor)} onClose={() => setMoreAnchor(null)}>
              <MenuItem sx={{ minHeight: 44 }} onClick={() => { setMoreAnchor(null); onCopy(); }}>
                {t("itemsSpecs.copyFromItem")}
              </MenuItem>
              <MenuItem sx={{ minHeight: 44 }} onClick={() => { setMoreAnchor(null); onTogglePaste(); }}>
                {t("itemsSpecs.pasteRows")}
              </MenuItem>
            </Menu>
          </Stack>
        ) : (
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
            <Button
              ref={addButtonRef}
              variant="contained"
              size="small"
              startIcon={<AddIcon />}
              onClick={onAdd}
              sx={{ fontWeight: 600, textTransform: "none", whiteSpace: "nowrap" }}
            >
              {t("itemsSpecs.addParameter")}
            </Button>
            <Button
              variant="outlined"
              size="small"
              startIcon={<ContentCopyIcon />}
              onClick={onCopy}
              sx={{ fontWeight: 600, textTransform: "none", whiteSpace: "nowrap" }}
            >
              {t("itemsSpecs.copyFromItem")}
            </Button>
            <Button
              variant="outlined"
              size="small"
              startIcon={<ContentPasteIcon />}
              aria-expanded={pasteBarOpen}
              onClick={onTogglePaste}
              sx={{ fontWeight: 600, textTransform: "none", whiteSpace: "nowrap" }}
            >
              {t("itemsSpecs.pasteRows")}
            </Button>
          </Stack>
        )
      )}
    </Stack>
    {showCoverage && partialGapText && (
      <Typography variant="caption" color="warning.main" sx={{ display: "block", mt: 0.75, fontWeight: 500 }}>
        {t("itemsSpecs.coveragePartialGrades", { items: partialGapText })}
      </Typography>
    )}
    </Box>
  );
}
