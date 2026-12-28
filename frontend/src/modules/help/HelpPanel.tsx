import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Alert, Box, Button, IconButton, Link, Skeleton, Typography, useMediaQuery } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { Link as RouterLink, useLocation } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { chapterForPath } from "./content/helpMap";
import { loadChapterText } from "./content/guideLoader";
import { searchGuide } from "./content/searchIndex";
import { GuideSearchField, GuideSearchResults, searchTakesOver, useGuideSearch } from "./GuideSearch";
import { MarkdownView } from "./MarkdownView";
import { HELP_GUIDANCE, isTextEntry, useHelpPanel } from "./HelpPanelContext";
import type { HelpPanelServices, HelpSearchResult, HelpTarget } from "./HelpPanelContext";
import { HelpPanelFrame } from "./HelpPanelFrame";
import { focusHeading, scrollToHeading } from "./scrollToHeading";
import { useChapterText } from "./useChapterText";

export { HELP_GUIDANCE };
export function HelpPanel({ services }: { services?: HelpPanelServices }) {
  const { t } = useTranslation("help");
  const { closePanel, request } = useHelpPanel();
  const location = useLocation();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const loadChapter = services?.loadChapter ?? loadChapterText;
  const { query, setQuery, found, retry: retrySearch } = useGuideSearch(services?.search ?? searchGuide);
  const resolveTarget = services?.resolveTarget ?? chapterForPath;

  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Set when the reader chooses a chapter: its heading takes focus once shown.
  const focusChosen = useRef(false);

  // What the panel shows: the chapter for the page, until the reader picks
  // another; a route change resets it to the new page's chapter.
  const routeKey = `${location.pathname}${location.search}`;
  const [target, setTarget] = useState<HelpTarget>(
    () => request?.target ?? resolveTarget(location.pathname, location.search)
  );
  const [shownFor, setShownFor] = useState(routeKey);
  if (routeKey !== shownFor) {
    setShownFor(routeKey);
    setTarget(resolveTarget(location.pathname, location.search));
  }

  const { state, retry } = useChapterText(target.chapterId, loadChapter);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // A field hint's "Read more" (or any openPanel with a target) shows that
  // chapter and heading, including when the panel is already open.
  // Search results must not hide it, and the control that asked for it may be gone.
  useEffect(() => {
    if (!request) return;
    focusChosen.current = false;
    setTarget(request.target);
    setQuery("");
    headingRef.current?.focus();
  }, [request, setQuery]);

  // Escape closes only from inside the panel: the page behind stays usable, so
  // Escape there (closing a list, clearing a field) must not take focus away.
  const onPanelKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      closePanel();
    }
  };

  const takesOver = searchTakesOver(found);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (takesOver || state.status !== "ready" || !body) return;
    const section = target.heading ? scrollToHeading(body, target.heading, !reducedMotion) : null;
    if (!section) body.scrollTop = 0;
    if (!focusChosen.current) return;
    focusChosen.current = false;
    // Not if the reader has gone back to the page, or is typing a new search.
    const active = document.activeElement;
    const inPanel = headingRef.current?.closest("section")?.contains(active) && !isTextEntry(active);
    if (active === document.body || inPanel) focusHeading(section ?? body.querySelector("h2"), { preventScroll: true });
  }, [state, target, takesOver, reducedMotion]);

  // The chosen control goes away: hold focus on the panel until the chapter is shown.
  const holdFocus = useCallback(() => {
    focusChosen.current = true;
    headingRef.current?.focus();
  }, []);

  const onNavigate = useCallback(
    (chapterId: string, heading?: string) => {
      holdFocus();
      setTarget({ chapterId, heading });
    },
    [holdFocus]
  );

  const openResult = (result: HelpSearchResult) => {
    onNavigate(result.chapterId, result.heading);
    setQuery("");
  };

  let content;
  if (takesOver) {
    content = (
      <GuideSearchResults
        found={found}
        onOpen={openResult}
        onRetry={() => {
          searchRef.current?.focus();
          retrySearch();
        }}
      />
    );
  } else if (state.status === "loading") {
    content = (
      <Box role="status" aria-label={t("panel.loadingChapterAria")}>
        <Skeleton variant="text" width="70%" height={36} />
        <Skeleton variant="text" />
        <Skeleton variant="text" />
        <Skeleton variant="rectangular" height={120} sx={{ my: 1 }} />
        <Skeleton variant="text" width="85%" />
      </Box>
    );
  } else if (state.status === "error") {
    content = (
      <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => { holdFocus(); retry(); }}>{t("shared.retry")}</Button>}>
        {t("shared.chapterLoadFailed")}
      </Alert>
    );
  } else {
    content = <MarkdownView markdown={state.markdown} onNavigate={onNavigate} />;
  }

  return (
    <HelpPanelFrame
      component="section"
      role="region"
      aria-labelledby="help-panel-heading"
      data-motion={reducedMotion ? "none" : "slide"}
      slide={!reducedMotion}
      onKeyDown={onPanelKeyDown}
    >
      <Box sx={{ px: 2, pt: 1.5, pb: 1, borderBottom: 1, borderColor: "divider" }}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Typography
            id="help-panel-heading"
            component="h2"
            variant="h6"
            tabIndex={-1}
            ref={headingRef}
          >
            {t("panel.title")}
          </Typography>
          <IconButton aria-label={t("panel.closeAria")} onClick={closePanel} size="small">
            <CloseIcon fontSize="small" />
          </IconButton>
        </Box>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>{t("shared.guidance")}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {t("panel.version", { version: __APP_VERSION__ })}
        </Typography>
        <GuideSearchField query={query} onChange={setQuery} found={found} inputRef={searchRef} />
      </Box>

      {/* A tab stop, so the text can be scrolled by keyboard in every browser. */}
      <Box
        ref={bodyRef}
        role="group"
        aria-label={t("page.userGuide")}
        tabIndex={0}
        sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 2, py: 1 }}
      >
        {content}
      </Box>

      <Box sx={{ px: 2, py: 1, borderTop: 1, borderColor: "divider" }}>
        <Link
          component={RouterLink}
          to={`/help/${target.chapterId}`}
          state={target.heading ? { heading: target.heading } : null}
        >
          {t("panel.openFullGuide")}
        </Link>
      </Box>
    </HelpPanelFrame>
  );
}
