import { useId } from "react";
import {
  Box,
  Button,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { GALLERY_COPY, STATE_LABELS } from "./galleryCopy";
import {
  GALLERY_STATES,
  type GalleryComponentEntry,
  type GalleryDensityMode,
  type GalleryDirectionMode,
  type GalleryState,
  type GalleryThemeMode,
  type GalleryViewConfig,
} from "./types";

interface GalleryControlsProps {
  config: GalleryViewConfig;
  components: GalleryComponentEntry[];
  visibleComponentCount: number;
  visibleStateCount: number;
  onChange: (next: Partial<GalleryViewConfig>) => void;
  onResetFilters: () => void;
}

export function GalleryControls({
  config,
  components,
  visibleComponentCount,
  visibleStateCount,
  onChange,
  onResetFilters,
}: GalleryControlsProps) {
  const componentLabelId = useId();
  const stateLabelId = useId();
  const themeLabelId = useId();
  const densityLabelId = useId();
  const dirLabelId = useId();

  const hasFilter = config.component !== "all" || config.state !== "all";

  return (
    <Paper
      variant="outlined"
      component="section"
      aria-label={GALLERY_COPY.controlsHeading}
      sx={{ p: 2, mb: 3 }}
    >
      <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <Box>
          <Typography id={themeLabelId} variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.5 }}>
            {GALLERY_COPY.themeLabel}
          </Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={config.theme}
            aria-labelledby={themeLabelId}
            onChange={(_e, value: GalleryThemeMode | null) => {
              if (value) onChange({ theme: value });
            }}
          >
            <ToggleButton value="light">{GALLERY_COPY.themeLight}</ToggleButton>
            <ToggleButton value="dark">{GALLERY_COPY.themeDark}</ToggleButton>
          </ToggleButtonGroup>
        </Box>

        <Box>
          <Typography id={densityLabelId} variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.5 }}>
            {GALLERY_COPY.densityLabel}
          </Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={config.density}
            aria-labelledby={densityLabelId}
            onChange={(_e, value: GalleryDensityMode | null) => {
              if (value) onChange({ density: value });
            }}
          >
            <ToggleButton value="office">{GALLERY_COPY.densityOffice}</ToggleButton>
            <ToggleButton value="bench">{GALLERY_COPY.densityBench}</ToggleButton>
          </ToggleButtonGroup>
        </Box>

        <Box>
          <Typography id={dirLabelId} variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.5 }}>
            {GALLERY_COPY.directionLabel}
          </Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={config.dir}
            aria-labelledby={dirLabelId}
            onChange={(_e, value: GalleryDirectionMode | null) => {
              if (value) onChange({ dir: value });
            }}
          >
            <ToggleButton value="ltr">{GALLERY_COPY.directionLtr}</ToggleButton>
            <ToggleButton value="rtl">{GALLERY_COPY.directionRtl}</ToggleButton>
          </ToggleButtonGroup>
        </Box>

        <FormControl size="small" sx={{ minWidth: 220 }}>
          <InputLabel id={componentLabelId}>{GALLERY_COPY.componentFilterLabel}</InputLabel>
          <Select
            labelId={componentLabelId}
            label={GALLERY_COPY.componentFilterLabel}
            value={config.component}
            onChange={(e) => onChange({ component: String(e.target.value) })}
          >
            <MenuItem value="all">{GALLERY_COPY.allComponents}</MenuItem>
            {components.map((entry) => (
              <MenuItem key={entry.id} value={entry.id}>
                {entry.name}
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        <FormControl size="small" sx={{ minWidth: 200 }}>
          <InputLabel id={stateLabelId}>{GALLERY_COPY.stateFilterLabel}</InputLabel>
          <Select
            labelId={stateLabelId}
            label={GALLERY_COPY.stateFilterLabel}
            value={config.state}
            onChange={(e) => {
              const raw = String(e.target.value);
              onChange({ state: raw === "all" ? "all" : (raw as GalleryState) });
            }}
          >
            <MenuItem value="all">{GALLERY_COPY.allStates}</MenuItem>
            {GALLERY_STATES.map((state) => (
              <MenuItem key={state} value={state}>
                {STATE_LABELS[state]}
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        {hasFilter && (
          <Button variant="outlined" size="small" onClick={onResetFilters}>
            {GALLERY_COPY.resetFilters}
          </Button>
        )}

        <Typography
          variant="body2"
          role="status"
          aria-live="polite"
          sx={{ color: "text.secondary", marginInlineStart: "auto", fontVariantNumeric: "tabular-nums" }}
        >
          {`${GALLERY_COPY.shownSummary} ${visibleComponentCount} ${GALLERY_COPY.componentsWord} × ${visibleStateCount} ${GALLERY_COPY.statesWord}`}
        </Typography>
      </Stack>
    </Paper>
  );
}
