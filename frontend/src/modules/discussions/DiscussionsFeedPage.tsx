import { useEffect, useRef, useState } from "react";
import { i18n, useTranslation } from "../../i18n";
import {
  Alert,
  Box,
  Typography,
  Button,
  TextField,
  InputAdornment,
  Chip,
  FormControlLabel,
  Checkbox,
  CircularProgress,
  MenuItem,
  Pagination,
  Paper,
  useMediaQuery,
  useTheme
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import AddCommentIcon from "@mui/icons-material/AddComment";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import StarIcon from "@mui/icons-material/Star";
import { toast } from "sonner";
import { LabPage } from "../../components/lab/LabPage";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { DraftGuard } from "../../components/DraftGuard";
import { useAuth } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { DISCUSSION_CATEGORIES, DiscussionCategory, DiscussionPostSummary } from "./types/discussionTypes";
import { discussionService } from "./services/discussionService";
import { DiscussionCard } from "./components/DiscussionCard";
import { NewDiscussionDialog } from "./components/NewDiscussionDialog";
import { DiscussionHistoryDialog } from "./components/DiscussionHistoryDialog";
import { explain } from "./components/explain";

const PAGE_SIZE = 15;
const SEARCH_DELAY_MS = 300;

// One object, so that any change of what is asked for starts exactly one load.
interface FeedQuery {
  category?: DiscussionCategory;
  search: string;
  importantOnly: boolean;
  page: number;
  // Raised to ask the same page again.
  run: number;
}

interface Feed {
  items: DiscussionPostSummary[];
  totalCount: number;
  totalPages: number;
}

const NOTHING: Feed = { items: [], totalCount: 0, totalPages: 1 };

export function DiscussionsFeedPage() {
  const { t } = useTranslation("discussions");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"), { noSsr: true });
  const { userId, permissions } = useAuth();
  const currentUserId = userId ?? undefined;
  const canEditAny = permissions.includes(PERMISSIONS.DISCUSSIONS_EDIT_ANY);

  const [query, setQuery] = useState<FeedQuery>({ search: "", importantOnly: false, page: 1, run: 0 });
  const [searchInput, setSearchInput] = useState("");
  const [feed, setFeed] = useState<Feed>(NOTHING);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [newDirty, setNewDirty] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<{ id: number; title: string } | null>(null);

  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const requestRef = useRef(0);
  const loadingRef = useRef(true);
  const feedRef = useRef(feed);
  feedRef.current = feed;
  const deletingRef = useRef(false);
  const deletedRef = useRef(false);
  const markingRef = useRef(new Set<number>());
  const resultsRef = useRef<HTMLDivElement>(null);

  // Only the answer to the newest request counts: a slow earlier one is dropped.
  useEffect(() => {
    const request = ++requestRef.current;
    loadingRef.current = true;
    setLoading(true);
    setLoadError(null);
    discussionService
      .getFeed(query.category, query.search, query.importantOnly, query.page, PAGE_SIZE)
      .then((res) => {
        if (request !== requestRef.current) return;
        loadingRef.current = false;
        setFeed({ items: res.items, totalCount: res.totalCount, totalPages: res.totalPages || 1 });
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (request !== requestRef.current) return;
        loadingRef.current = false;
        // Posts of an earlier filter or page must not pass for the answer to this one.
        setFeed(NOTHING);
        setLoadError(explain(err, i18n.t("feed.loadError", { ns: "discussions" })));
        setLoading(false);
      });
  }, [query]);

  useEffect(() => {
    const search = searchInput.trim();
    if (search === query.search) return;
    const timer = window.setTimeout(() => setQuery((q) => ({ ...q, search, page: 1 })), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, query.search]);

  const filtered = Boolean(query.search || query.category || query.importantOnly);
  const chooseCategory = (category: DiscussionCategory | undefined) => setQuery((q) => ({ ...q, category, page: 1 }));

  const handleToggleImportant = async (id: number) => {
    if (markingRef.current.has(id)) return;
    markingRef.current.add(id);
    setActionError(null);
    try {
      const isImportant = await discussionService.toggleImportant(id);
      setFeed((f) => ({ ...f, items: f.items.map((p) => (p.id === id ? { ...p, isImportant } : p)) }));
      // A load already on its way may carry the old mark.
      if (loadingRef.current) setQuery((q) => ({ ...q, run: q.run + 1 }));
      toast.success(isImportant ? t("toast.markedImportant") : t("toast.unmarkedImportant"));
    } catch (err: unknown) {
      setActionError(explain(err, t("toast.toggleImportantError")));
    } finally {
      markingRef.current.delete(id);
    }
  };

  const confirmDelete = async () => {
    if (deleteId === null || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    try {
      await discussionService.deletePost(deleteId);
      const current = feedRef.current;
      const items = current.items.filter((p) => p.id !== deleteId);
      const totalCount = Math.max(0, current.totalCount - 1);
      setFeed({ ...current, items, totalCount });
      const emptied = items.length === 0 && totalCount > 0;
      if (emptied || loadingRef.current) {
        setQuery((q) => ({
          ...q,
          page: emptied ? Math.min(q.page, Math.ceil(totalCount / PAGE_SIZE)) : q.page,
          run: q.run + 1
        }));
      }
      deletedRef.current = true;
      setDeleteId(null);
      toast.success(t("toast.deleted"));
    } catch (err: unknown) {
      setDeleteError(explain(err, t("toast.deleteError")));
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const openNew = () => setNewDialogOpen(true);

  return (
    <Box sx={{ maxWidth: 1000, mx: "auto", pb: 6 }}>
      <LabPage
        title={t("page.title")}
        subtitle={t("page.subtitle")}
        actions={
          <Button variant="contained" startIcon={<AddCommentIcon />} onClick={openNew} sx={{ fontWeight: 600 }}>
            {t("actions.newDiscussion")}
          </Button>
        }
        filters={
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5 }}>
            <Box sx={{ display: "flex", gap: 2, alignItems: "center", flexWrap: "wrap", mb: 2 }}>
              <TextField
                placeholder={t("feed.searchPlaceholder")}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                size="small"
                sx={{ flex: "1 1 220px", minWidth: 0 }}
                slotProps={{
                  htmlInput: { "aria-label": t("feed.searchLabel") },
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchIcon fontSize="small" sx={{ color: "text.secondary" }} />
                      </InputAdornment>
                    )
                  }
                }}
              />
              <FormControlLabel
                control={
                  <Checkbox
                    checked={query.importantOnly}
                    onChange={(e) => {
                      const importantOnly = e.target.checked;
                      setQuery((q) => ({ ...q, importantOnly, page: 1 }));
                    }}
                  />
                }
                label={
                  <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, fontSize: 13, fontWeight: 600 }}>
                    <StarIcon sx={{ fontSize: 18, color: "text.secondary" }} aria-hidden="true" />
                    {t("feed.importantOnly")}
                  </Box>
                }
              />
            </Box>

            {isPhone ? (
              <TextField
                select
                fullWidth
                size="small"
                label={t("fields.category")}
                value={query.category ?? 0}
                onChange={(e) => chooseCategory(Number(e.target.value) || undefined)}
              >
                <MenuItem value={0}>{t("feed.allCategories")}</MenuItem>
                {DISCUSSION_CATEGORIES.map((cat) => (
                  <MenuItem key={cat.id} value={cat.id}>{cat.name}</MenuItem>
                ))}
              </TextField>
            ) : (
              <Box role="group" aria-label={t("fields.category")} sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
                {[{ id: undefined, name: t("feed.allCategories") }, ...DISCUSSION_CATEGORIES].map((cat) => {
                  const selected = query.category === cat.id;
                  return (
                    <Chip
                      key={cat.id ?? 0}
                      label={cat.name}
                      aria-pressed={selected}
                      onClick={() => chooseCategory(selected ? undefined : cat.id)}
                      color={selected ? "primary" : "default"}
                      variant={selected ? "filled" : "outlined"}
                      sx={{ fontWeight: selected ? 700 : 500, fontSize: 12 }}
                    />
                  );
                })}
              </Box>
            )}
          </Paper>
        }
      >
        {actionError && (
          <Alert severity="error" onClose={() => setActionError(null)}>
            {actionError}
          </Alert>
        )}
        {loadError && <LoadErrorAlert message={loadError} onRetry={() => setQuery((q) => ({ ...q, run: q.run + 1 }))} />}

        <Box ref={resultsRef} tabIndex={-1}>
          <Typography role="status" variant="body2" sx={{ color: "text.secondary", px: 0.5, mb: 1 }}>
            {!loading && !loadError
              ? feed.items.length > 0
                ? t("feed.showing", { shown: feed.items.length, total: feed.totalCount })
                : t("feed.emptyTitle")
              : ""}
          </Typography>

          {loading ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 8 }}>
              <CircularProgress size={36} />
            </Box>
          ) : loadError ? null : feed.items.length === 0 ? (
            <Paper variant="outlined" sx={{ p: { xs: 3, sm: 6 }, textAlign: "center", borderRadius: 2.5 }}>
              <ForumOutlinedIcon sx={{ fontSize: 48, color: "text.disabled", mb: 1 }} aria-hidden="true" />
              <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
                {filtered ? t("feed.emptyFilteredHint") : t("feed.emptyHint")}
              </Typography>
              <Button variant="outlined" startIcon={<AddCommentIcon />} onClick={openNew}>
                {t("actions.startDiscussion")}
              </Button>
            </Paper>
          ) : (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {feed.items.map((post) => (
                <DiscussionCard
                  key={post.id}
                  post={post}
                  currentUserId={currentUserId}
                  canEditAny={canEditAny}
                  onToggleImportant={handleToggleImportant}
                  onDelete={(id) => {
                    deletedRef.current = false;
                    setDeleteError(null);
                    setDeleteId(id);
                  }}
                  onOpenHistory={(id, title) => setHistoryTarget({ id, title })}
                />
              ))}

              {feed.totalPages > 1 && (
                <Box sx={{ display: "flex", justifyContent: "center", mt: 3 }}>
                  <Pagination
                    count={feed.totalPages}
                    page={query.page}
                    onChange={(_, page) => setQuery((q) => ({ ...q, page }))}
                    color="primary"
                    shape="rounded"
                  />
                </Box>
              )}
            </Box>
          )}
        </Box>
      </LabPage>

      <NewDiscussionDialog
        open={newDialogOpen}
        onClose={() => setNewDialogOpen(false)}
        onDirtyChange={setNewDirty}
        onCreated={() => {
          setNewDialogOpen(false);
          setQuery((q) => ({ ...q, page: 1, run: q.run + 1 }));
        }}
      />
      <DraftGuard dirty={newDirty} />

      <ConfirmationDialog
        open={deleteId !== null}
        title={t("card.deleteTitle")}
        message={
          <>
            {deleteError && <Alert severity="error" sx={{ mb: 1.5 }}>{deleteError}</Alert>}
            {t("card.deleteMessage")}
          </>
        }
        confirmText={t("card.deleteConfirm")}
        destructive
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteId(null)}
        // The deleted card took its menu button with it.
        onClosed={() => { if (deletedRef.current) resultsRef.current?.focus(); }}
      />

      {historyTarget && (
        <DiscussionHistoryDialog
          open
          postId={historyTarget.id}
          postTitle={historyTarget.title}
          onClose={() => setHistoryTarget(null)}
        />
      )}
    </Box>
  );
}
