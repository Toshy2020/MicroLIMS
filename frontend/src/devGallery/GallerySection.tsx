import { Box, Paper, Stack, Typography } from "@mui/material";
import { monospaceFontFamily } from "../theme/palette";
import { GALLERY_COPY, STATE_LABELS } from "./galleryCopy";
import { galleryCellId, isNotApplicable, type GalleryComponentEntry, type GalleryState } from "./types";

interface GallerySectionProps {
  entry: GalleryComponentEntry;
  states: GalleryState[];
}

export function GallerySection({ entry, states }: GallerySectionProps) {
  return (
    <Box
      component="section"
      id={`gallery-component-${entry.id}`}
      aria-labelledby={`gallery-heading-${entry.id}`}
      sx={{ mb: 4 }}
    >
      <Box sx={{ mb: 1.5 }}>
        <Typography
          id={`gallery-heading-${entry.id}`}
          component="h2"
          variant="h6"
          sx={{ fontWeight: 700, color: "text.primary" }}
        >
          {entry.name}
        </Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {entry.summary}
        </Typography>
        <Typography variant="caption" sx={{ color: "text.secondary", fontFamily: monospaceFontFamily }}>
          {`${GALLERY_COPY.sourceLabel} ${entry.source}`}
        </Typography>
      </Box>

      <Stack spacing={1.5}>
        {states.map((state) => {
          const cell = entry.states[state];
          const cardId = galleryCellId(entry.id, state);
          return (
            <Paper
              key={state}
              component="article"
              variant="outlined"
              data-gallery-component={entry.id}
              data-gallery-state={state}
              aria-labelledby={cardId}
              sx={{ p: 2, minWidth: 0 }}
            >
              <Typography
                id={cardId}
                component="h3"
                variant="subtitle2"
                sx={{ fontWeight: 700, color: "text.primary", mb: 1 }}
              >
                {STATE_LABELS[state]}
              </Typography>

              {isNotApplicable(cell) ? (
                <Typography
                  variant="body2"
                  data-gallery-na="true"
                  sx={{ color: "text.secondary", fontStyle: "italic" }}
                >
                  {`${GALLERY_COPY.notApplicablePrefix} ${cell.notApplicable}`}
                </Typography>
              ) : (
                <Box data-gallery-example="true" sx={{ minWidth: 0 }}>
                  {cell.description && (
                    <Typography variant="caption" component="p" sx={{ color: "text.secondary", mb: 1 }}>
                      {cell.description}
                    </Typography>
                  )}
                  <Box data-gallery-render="true">{cell.render()}</Box>
                </Box>
              )}
            </Paper>
          );
        })}
      </Stack>
    </Box>
  );
}
