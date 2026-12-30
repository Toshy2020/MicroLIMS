import { useTranslation } from "../../../../i18n";
import { Box, MenuItem, Select, ToggleButton, ToggleButtonGroup, Typography, useMediaQuery, useTheme } from "@mui/material";

export interface StatusTabOption<K extends string> {
  key: K;
  label: string;
  count: number | null;
}

interface MediaStatusTabsProps<K extends string> {
  options: readonly StatusTabOption<K>[];
  value: K;
  onChange: (value: K) => void;
  ariaLabel: string;
  selectAriaLabel: string;
  unknownCountText?: string;
}

/**
 * Segmented status tabs matching the approved lab-config design:
 * ToggleButtonGroup on sm+, native-friendly Select on phone (xs, >= 44px target).
 */
export function MediaStatusTabs<K extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  selectAriaLabel,
  unknownCountText = "—"
}: MediaStatusTabsProps<K>) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));

  const formatCount = (count: number | null) => (count === null ? unknownCountText : String(count));

  if (isPhone) {
    return (
      <Select
        size="small"
        fullWidth
        // "All" may be the empty value: it is still a choice and must be read.
        displayEmpty
        value={value}
        renderValue={(key) => {
          const chosen = options.find((o) => o.key === key);
          return chosen ? t("register.statusValue", { value: `${chosen.label} (${formatCount(chosen.count)})` }) : "";
        }}
        onChange={(e) => onChange(e.target.value as K)}
        inputProps={{ "aria-label": selectAriaLabel }}
        sx={{
          minHeight: 44,
          bgcolor: "background.paper",
          fontWeight: 600,
          "& .MuiSelect-select": { minHeight: 44, display: "flex", alignItems: "center", py: 0 }
        }}
      >
        {options.map((opt) => (
          <MenuItem key={opt.key} value={opt.key} sx={{ minHeight: 44 }}>
            {opt.label} ({formatCount(opt.count)})
          </MenuItem>
        ))}
      </Select>
    );
  }

  return (
    <Box sx={{ overflowX: "auto", maxWidth: "100%" }}>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={value}
        onChange={(_, next: K | null) => {
          if (next !== null) onChange(next);
        }}
        aria-label={ariaLabel}
        sx={{
          bgcolor: "background.paper",
          flexWrap: "wrap",
          "& .MuiToggleButton-root": {
            textTransform: "none",
            fontWeight: 500,
            fontSize: 13,
            px: 1.5,
            py: 0.75,
            minHeight: 36,
            borderColor: theme.palette.divider,
            color: theme.palette.text.secondary,
            whiteSpace: "nowrap",
            "&.Mui-selected": {
              bgcolor: theme.custom.status.purple.bg,
              color: theme.palette.primary.main,
              borderColor: theme.palette.primary.main,
              fontWeight: 700,
              "&:hover": {
                bgcolor: theme.custom.status.purple.bg
              }
            }
          }
        }}
      >
        {options.map((opt) => (
          <ToggleButton key={opt.key} value={opt.key}>
            {opt.label}
            <Typography
              component="span"
              sx={{
                ml: 0.75,
                fontWeight: 700,
                fontSize: 12.5,
                fontVariantNumeric: "tabular-nums",
                color: value === opt.key ? theme.palette.primary.main : theme.palette.text.primary
              }}
            >
              {formatCount(opt.count)}
            </Typography>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </Box>
  );
}
