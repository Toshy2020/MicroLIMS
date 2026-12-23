import { useCallback, useEffect, useMemo, useState } from "react";
import { Box, Button, Chip, Container } from "@mui/material";
import { MemoryRouter } from "react-router-dom";
import { EmptyState } from "../components/lab/EmptyState";
import { PageHeader } from "../components/PageHeader";
import { GALLERY_COPY } from "./galleryCopy";
import { GalleryControls } from "./GalleryControls";
import { GALLERY_MATRIX } from "./galleryMatrix";
import { GallerySection } from "./GallerySection";
import { GalleryShell } from "./GalleryShell";
import {
  GALLERY_STATES,
  readGalleryConfig,
  writeGalleryConfig,
  type GalleryState,
  type GalleryViewConfig,
} from "./types";

export function GalleryApp() {
  const [config, setConfig] = useState<GalleryViewConfig>(() =>
    readGalleryConfig(typeof window !== "undefined" ? window.location.search : "")
  );

  useEffect(() => {
    const onPopState = () => setConfig(readGalleryConfig(window.location.search));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const updateConfig = useCallback((patch: Partial<GalleryViewConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      const search = writeGalleryConfig(next);
      window.history.replaceState(null, "", `${window.location.pathname}${search}${window.location.hash}`);
      return next;
    });
  }, []);

  const resetFilters = useCallback(() => {
    updateConfig({ component: "all", state: "all" });
  }, [updateConfig]);

  const visibleComponents = useMemo(
    () => (config.component === "all" ? GALLERY_MATRIX : GALLERY_MATRIX.filter((c) => c.id === config.component)),
    [config.component]
  );

  const visibleStates = useMemo<GalleryState[]>(
    () => (config.state === "all" ? [...GALLERY_STATES] : [config.state]),
    [config.state]
  );

  return (
    <MemoryRouter>
      <GalleryShell mode={config.theme} density={config.density} direction={config.dir}>
        <Box component="main" dir={config.dir} sx={{ minHeight: "100vh", py: 3, bgcolor: "background.default" }}>
          <Container maxWidth="xl">
            <PageHeader
              title={GALLERY_COPY.pageTitle}
              subtitle={GALLERY_COPY.pageSubtitle}
              hideStar
            >
              <Chip label={GALLERY_COPY.skipNotice} size="small" variant="outlined" />
            </PageHeader>

            <GalleryControls
              config={config}
              components={GALLERY_MATRIX}
              visibleComponentCount={visibleComponents.length}
              visibleStateCount={visibleStates.length}
              onChange={updateConfig}
              onResetFilters={resetFilters}
            />

            {visibleComponents.length === 0 ? (
              <EmptyState
                title={GALLERY_COPY.noMatchesTitle}
                description={GALLERY_COPY.noMatchesDesc}
                action={<Button variant="outlined" onClick={resetFilters}>{GALLERY_COPY.resetFilters}</Button>}
              />
            ) : (
              visibleComponents.map((entry) => (
                <GallerySection key={entry.id} entry={entry} states={visibleStates} />
              ))
            )}
          </Container>
        </Box>
      </GalleryShell>
    </MemoryRouter>
  );
}
