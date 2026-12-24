import { useCallback, useLayoutEffect, useRef } from "react";
import { Alert, Box, Button, Link, Skeleton, Typography } from "@mui/material";
import { Link as RouterLink, useLocation, useNavigate, useNavigationType, useParams } from "react-router-dom";
import { CHAPTERS, loadChapterText } from "./content/guideLoader";
import { searchGuide } from "./content/searchIndex";
import { GuideSearchField, GuideSearchResults, searchTakesOver, useGuideSearch } from "./GuideSearch";
import { isTextEntry } from "./HelpPanelContext";
import type { HelpSearchResult } from "./HelpPanelContext";
import { MarkdownView } from "./MarkdownView";
import { focusHeading, scrollToHeading } from "./scrollToHeading";
import { useChapterText } from "./useChapterText";
import { BreadcrumbLabel } from "../../components/breadcrumbContext";
import { LabPage } from "../../components/lab/LabPage";
import { Ltr } from "../../components/Ltr";
import { useTranslation } from "../../i18n";

interface HelpPageProps {
  loadChapter?: (chapterId: string) => Promise<string>;
  search?: (query: string) => Promise<HelpSearchResult[]>;
}

interface PagerLink {
  id: string;
  label: string;
}

interface ChapterViewProps {
  chapterId: string;
  title: string;
  loadChapter: (chapterId: string) => Promise<string>;
  previous?: PagerLink;
  next?: PagerLink;
  /** Search results are shown in its place; it stays loaded. */
  hidden: boolean;
}

function ChapterView({ chapterId, title, loadChapter, previous, next, hidden }: ChapterViewProps) {
  const { t } = useTranslation("help");
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const bodyRef = useRef<HTMLDivElement>(null);
  const retried = useRef(false);
  const { state, retry } = useChapterText(chapterId, loadChapter);
  const heading = (location.state as { heading?: string } | null)?.heading;

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (hidden || state.status !== "ready" || !body) return;
    const section = heading ? scrollToHeading(body, heading, false) : null;
    // Focus follows a chapter the reader chose, not one the page was opened on
    // (a first load, a reload and the browser's Back are all "POP").
    if (navigationType === "POP" && !retried.current) return;
    retried.current = false;
    if (isTextEntry(document.activeElement)) return;
    focusHeading(section ?? body.querySelector("h2"), section ? { preventScroll: true } : undefined);
  }, [state, heading, hidden, location.key, navigationType]);

  const onNavigate = useCallback(
    (id: string, target?: string) => navigate(`/help/${id}`, { state: target ? { heading: target } : null }),
    [navigate]
  );

  return (
    <Box hidden={hidden}>
      <Link component={RouterLink} to="/help">{t("page.allChapters")}</Link>
      <Box sx={{ mt: 1, maxWidth: "80ch" }}>
        <Box ref={bodyRef}>
          {state.status === "loading" && (
            <Box role="status" aria-label={t("page.loadingAria", { title })}>
              <Skeleton variant="text" width="60%" height={40} />
              <Skeleton variant="text" />
              <Skeleton variant="text" />
              <Skeleton variant="rectangular" height={160} sx={{ my: 1 }} />
            </Box>
          )}
          {state.status === "error" && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" onClick={() => { retried.current = true; retry(); }}>
                  {t("shared.retry")}
                </Button>
              }
            >
              {t("shared.chapterLoadFailed")}
            </Alert>
          )}
          {state.status === "ready" && <MarkdownView markdown={state.markdown} onNavigate={onNavigate} />}
        </Box>
        {state.status !== "loading" && (
          <Box
            component="nav"
            aria-label={t("page.pagerAria")}
            sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 2, mt: 3, pt: 2, borderTop: 1, borderColor: "divider" }}
          >
            {previous && (
              <Link component={RouterLink} to={`/help/${previous.id}`}>{t("page.previous", { title: previous.label })}</Link>
            )}
            {next && (
              <Link component={RouterLink} to={`/help/${next.id}`} sx={{ marginInlineStart: "auto" }}>
                {t("page.next", { title: next.label })}
              </Link>
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
}

export function HelpPage({ loadChapter = loadChapterText, search = searchGuide }: HelpPageProps) {
  const { t } = useTranslation(["common", "help"]);
  const navigate = useNavigate();
  const { chapterId } = useParams();
  const index = CHAPTERS.findIndex((c) => c.id === chapterId);
  const chapter = index >= 0 ? CHAPTERS[index] : undefined;
  const { query, setQuery, found, retry } = useGuideSearch(search);
  const searchRef = useRef<HTMLInputElement>(null);
  const takesOver = searchTakesOver(found);

  const chapterTitle = (c: { number: number; title: string }) =>
    t(`help:chapters.${String(c.number).padStart(2, "0")}`, { defaultValue: c.title });
  const pagerLink = (at: number): PagerLink | undefined => {
    const c = CHAPTERS[at];
    return c && { id: c.id, label: `${c.number}. ${chapterTitle(c)}` };
  };

  const openResult = (result: HelpSearchResult) => {
    setQuery("");
    navigate(`/help/${result.chapterId}`, { state: { heading: result.heading } });
  };

  let content;
  if (chapterId === undefined) {
    content = takesOver ? null : (
      <Box
        component="ul"
        aria-label={t("help:page.chaptersAria")}
        sx={{ listStyle: "none", m: 0, p: 0, columnWidth: "18rem", columnGap: 4 }}
      >
        {CHAPTERS.map((c) => (
          <Box component="li" key={c.id} sx={{ breakInside: "avoid" }}>
            <Link
              component={RouterLink}
              to={`/help/${c.id}`}
              sx={{ display: "grid", gridTemplateColumns: "2.5em 1fr", columnGap: 1, py: 0.5, minHeight: 24 }}
            >
              <Box component="span" sx={{ textAlign: "end", fontVariantNumeric: "tabular-nums" }}>
                <Ltr>{`${c.number}.`}</Ltr>
              </Box>{" "}
              <span>{chapterTitle(c)}</span>
            </Link>
          </Box>
        ))}
      </Box>
    );
  } else if (chapter) {
    content = (
      <ChapterView
        key={chapter.id}
        chapterId={chapter.id}
        title={chapterTitle(chapter)}
        loadChapter={loadChapter}
        previous={pagerLink(index - 1)}
        next={pagerLink(index + 1)}
        hidden={takesOver}
      />
    );
  } else {
    content = takesOver ? null : (
      <Box>
        <Typography component="h2" variant="h5" sx={{ mb: 1 }}>{t("help:page.notFoundTitle")}</Typography>
        <Typography sx={{ mb: 1 }}>{t("help:page.notFoundMessage", { id: chapterId })}</Typography>
        <Link component={RouterLink} to="/help">{t("help:page.backToChapters")}</Link>
      </Box>
    );
  }

  return (
    <Box component="section" aria-label={t("help:page.userGuide")}>
      {/* The chapter list needs no crumb of its own; a chapter (or an unknown one) names the last crumb. */}
      {chapterId !== undefined && <BreadcrumbLabel label={chapter ? `${chapter.number}. ${chapterTitle(chapter)}` : t("help.chapterNotFound")} />}
      <LabPage title={t("help:page.userGuide")}>
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{t("help:shared.guidance")}</Typography>
          <Box sx={{ maxWidth: 480 }}>
            <GuideSearchField query={query} onChange={setQuery} found={found} inputRef={searchRef} />
          </Box>
        </Box>
        {takesOver && (
          <Box sx={{ maxWidth: "80ch" }}>
            <GuideSearchResults
              found={found}
              onOpen={openResult}
              onRetry={() => {
                searchRef.current?.focus();
                retry();
              }}
            />
          </Box>
        )}
        {content}
      </LabPage>
    </Box>
  );
}
