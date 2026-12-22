import { useEffect, useRef, useState } from "react";
import { IconButton, InputAdornment, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import ClearIcon from "@mui/icons-material/Clear";
import RefreshIcon from "@mui/icons-material/Refresh";
import type { ReactNode } from "react";
import { useTranslation } from "../../i18n";

const SEARCH_DEBOUNCE_MS = 250;

interface FilterBarProps {
  search: string;
  onSearch: (value: string) => void;
  placeholder?: string;
  // Extra filter controls (selects, toggles) rendered after the search box.
  children?: ReactNode;
  resultCount?: number;
  onRefresh?: () => void;
  // Disables the refresh button while a load is in flight.
  refreshing?: boolean;
}

export function FilterBar({ search, onSearch, placeholder, children, resultCount, onRefresh, refreshing }: FilterBarProps) {
  const { t } = useTranslation();
  const searchPlaceholder = placeholder ?? t("components.filterBar.defaultPlaceholder");
  // Local text so typing is instant; the parent only sees the debounced value.
  const [text, setText] = useState(search);
  const onSearchRef = useRef(onSearch);
  useEffect(() => { onSearchRef.current = onSearch; });

  // Values sent to the parent that have not come back through `search` yet. A busy page returns them
  // late; copying one into the box then would erase letters typed in the meantime.
  const pendingRef = useRef<string[]>([]);
  const send = (value: string) => {
    if (value !== (pendingRef.current[pendingRef.current.length - 1] ?? search)) pendingRef.current.push(value);
    onSearchRef.current(value);
  };
  const sendRef = useRef(send);
  useEffect(() => { sendRef.current = send; });

  // Follow external changes (e.g. a "clear filters" button in the parent), but not our own values.
  useEffect(() => {
    const returned = pendingRef.current.indexOf(search);
    if (returned >= 0) {
      pendingRef.current = pendingRef.current.slice(returned + 1);
      return;
    }
    pendingRef.current = [];
    setText(search);
  }, [search]);

  useEffect(() => {
    if (text === search) return;
    const id = window.setTimeout(() => sendRef.current(text), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [text, search]);

  const clear = () => {
    setText("");
    send("");
  };

  return (
    <Paper sx={{ p: 2 }}>
      {/* useFlexGap: spacing by gap, not child margins - with margins a
          control that wrapped to a new line kept its left margin and sat
          indented under the search box. */}
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
        <TextField
          size="small"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={searchPlaceholder}
          sx={{ minWidth: { xs: "100%", sm: 260 } }}
          slotProps={{
            htmlInput: { "aria-label": searchPlaceholder },
            input: {
              startAdornment: (
                <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>
              ),
              endAdornment: text ? (
                <InputAdornment position="end">
                  <IconButton size="small" aria-label={t("components.filterBar.clearSearch")} onClick={clear} edge="end"><ClearIcon fontSize="small" /></IconButton>
                </InputAdornment>
              ) : undefined
            }
          }}
        />
        {children}
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", ml: "auto" }}>
          {resultCount !== undefined && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {t("components.filterBar.resultCount", { count: resultCount })}
            </Typography>
          )}
          {onRefresh && (
            <Tooltip title={t("components.filterBar.refresh")}>
              <span>
                <IconButton size="small" onClick={onRefresh} disabled={refreshing} aria-label={t("components.filterBar.refresh")}><RefreshIcon /></IconButton>
              </span>
            </Tooltip>
          )}
        </Stack>
      </Stack>
    </Paper>
  );
}
