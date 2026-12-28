import { useCallback, useEffect, useState } from "react";
import type { RefObject } from "react";
import { Alert, Box, Button, List, ListItemButton, ListItemText, TextField, Typography } from "@mui/material";
import { useTranslation } from "../../i18n";
import type { HelpSearchResult } from "./HelpPanelContext";

// The guide search, shared by the help panel and the help page.
const SEARCH_DELAY_MS = 250;
const MIN_QUERY = 2;

export type SearchState =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "done"; query: string; results: HelpSearchResult[] }
  | { status: "error" };

const IDLE: SearchState = { status: "idle" };

// Search: debounced, latest query wins.
export function useGuideSearch(search: (query: string) => Promise<HelpSearchResult[]>) {
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<SearchState>(IDLE);

  useEffect(() => {
    const text = query.trim();
    if (text.length < MIN_QUERY) {
      setFound(IDLE);
      return;
    }
    let current = true;
    setFound({ status: "searching" });
    const timer = window.setTimeout(() => {
      search(text).then(
        (results) => {
          if (current) setFound({ status: "done", query: text, results });
        },
        () => {
          if (current) setFound({ status: "error" });
        }
      );
    }, SEARCH_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, search, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // A cleared field shows the chapter again at once, not after the next effect.
  return { query, setQuery, retry, found: query.trim().length < MIN_QUERY ? IDLE : found };
}

/** Whether the results (or the failure) are shown in place of the chapter. */
export function searchTakesOver(found: SearchState): boolean {
  return found.status === "error" || (found.status === "done" && found.results.length > 0);
}

export function GuideSearchField({
  query,
  onChange,
  found,
  inputRef
}: {
  query: string;
  onChange(query: string): void;
  found: SearchState;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useTranslation("help");
  // A failure is announced by its alert, in the place of the results.
  let announcement = "";
  if (found.status === "searching") announcement = t("panel.searching");
  else if (found.status === "done") {
    announcement =
      found.results.length === 0
        ? t("panel.noResults", { query: found.query })
        : t("panel.results", { count: found.results.length, query: found.query });
  }

  return (
    <>
      <TextField
        type="search"
        label={t("panel.search")}
        size="small"
        fullWidth
        value={query}
        onChange={(e) => onChange(e.target.value)}
        inputRef={inputRef}
        sx={{ mt: 1 }}
      />
      <Box role="status" aria-live="polite" sx={{ minHeight: 20, mt: 0.5 }}>
        <Typography variant="caption" color="text.secondary">{announcement}</Typography>
      </Box>
    </>
  );
}

export function GuideSearchResults({
  found,
  onOpen,
  onRetry
}: {
  found: SearchState;
  onOpen(result: HelpSearchResult): void;
  onRetry(): void;
}) {
  const { t } = useTranslation("help");
  if (found.status === "error") {
    return (
      <Alert severity="error" action={<Button color="inherit" size="small" onClick={onRetry}>{t("shared.retry")}</Button>}>
        {t("panel.searchFailed")}
      </Alert>
    );
  }
  if (found.status !== "done" || found.results.length === 0) return null;
  return (
    <List aria-label={t("panel.searchResultsAria")} dense disablePadding>
      {found.results.map((r) => (
        <li key={`${r.chapterId}:${r.heading}`}>
          <ListItemButton onClick={() => onOpen(r)}>
            <ListItemText
              primary={`${r.title}: ${r.heading}`}
              secondary={r.excerpt}
              slotProps={{ secondary: { sx: { overflowWrap: "anywhere" } } }}
            />
          </ListItemButton>
        </li>
      ))}
    </List>
  );
}
