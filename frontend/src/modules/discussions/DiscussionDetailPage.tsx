import { useCallback, useEffect, useRef, useState } from "react";
import { i18n, useTranslation } from "../../i18n";
import { useParams, useNavigate, Link } from "react-router-dom";
import {
  Box,
  Typography,
  Paper,
  Button,
  Chip,
  IconButton,
  CircularProgress,
  Alert,
  Tooltip,
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import EditIcon from "@mui/icons-material/Edit";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import HistoryIcon from "@mui/icons-material/History";
import DownloadIcon from "@mui/icons-material/Download";
import StarIcon from "@mui/icons-material/Star";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import { toast } from "sonner";
import { useAuth } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { DiscussionAttachment, DiscussionComment, DiscussionPostDetail } from "./types/discussionTypes";
import { discussionService } from "./services/discussionService";
import { DiscussionCategoryBadge } from "./components/DiscussionCategoryBadge";
import { ImportantBadge } from "./components/ImportantBadge";
import { AuthorAvatar } from "./components/AuthorAvatar";
import { CommentThread } from "./components/CommentThread";
import { EditDiscussionDialog } from "./components/EditDiscussionDialog";
import { DiscussionHistoryDialog } from "./components/DiscussionHistoryDialog";
import { explain } from "./components/explain";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { DraftGuard } from "../../components/DraftGuard";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { SectionTitle } from "../../components/SectionTitle";
import { LabPage } from "../../components/lab/LabPage";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";

function BackLink() {
  const { t } = useTranslation("discussions");
  return (
    <Button component={Link} to="/discussions" startIcon={<ArrowBackIcon />} sx={{ mb: 2, fontWeight: 600 }}>
      {t("actions.backToDiscussions")}
    </Button>
  );
}

export function DiscussionDetailPage() {
  const { t } = useTranslation("discussions");
  const { id = "" } = useParams<{ id: string }>();
  const postId = /^\d+$/.test(id) ? Number(id) : 0;

  if (postId <= 0) {
    return (
      <Box sx={{ maxWidth: 900, mx: "auto", py: 4 }}>
        <BackLink />
        <LabPage title={t("detail.unavailable")} hideStar>
          <Alert severity="error">{t("detail.notFound")}</Alert>
        </LabPage>
      </Box>
    );
  }
  // Keyed by post: a draft, an editor or a late answer of one post never reaches another.
  return <PostView key={postId} postId={postId} />;
}

function PostView({ postId }: { postId: number }) {
  const { t } = useTranslation("discussions");
  const navigate = useNavigate();
  const { userId, permissions } = useAuth();
  const currentUserId = userId ?? undefined;
  const canEditAny = permissions.includes(PERMISSIONS.DISCUSSIONS_EDIT_ANY);

  const [post, setPost] = useState<DiscussionPostDetail | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  useBreadcrumb(post?.title ?? (loadError ? t("detail.unavailable") : null));

  const [editSession, setEditSession] = useState(0);
  const [editOpen, setEditOpen] = useState(false);
  const [editDirty, setEditDirty] = useState(false);
  const [commentsDirty, setCommentsDirty] = useState(false);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null);
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);

  const aliveRef = useRef(true);
  const requestRef = useRef(0);
  const pendingRef = useRef(0);
  const markingRef = useRef(false);
  const deletingRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // Never blanks a post that is already shown, so nothing typed is lost by a reload.
  const loadPost = useCallback(async () => {
    const request = ++requestRef.current;
    pendingRef.current += 1;
    try {
      const res = await discussionService.getById(postId);
      if (request !== requestRef.current) return;
      setPost(res);
      setLoadError(null);
      setLoading(false);
    } catch (err: unknown) {
      if (request !== requestRef.current) return;
      setLoadError(explain(err, i18n.t("detail.loadError", { ns: "discussions" })));
      setLoading(false);
    } finally {
      pendingRef.current -= 1;
    }
  }, [postId]);

  useEffect(() => {
    void loadPost();
  }, [loadPost]);

  // A copy just fetched on request is newer than any load still on its way.
  const accept = useCallback((fresh: DiscussionPostDetail) => {
    requestRef.current += 1;
    setPost(fresh);
    setLoadError(null);
    setLoading(false);
  }, []);

  const changeComments = useCallback(
    (change: (comments: DiscussionComment[]) => DiscussionComment[]) => {
      setPost((p) => (p ? { ...p, comments: change(p.comments) } : p));
      // A load already on its way was asked before this change: ask again.
      if (pendingRef.current > 0) void loadPost();
    },
    [loadPost]
  );

  // Leaving is done after the guard has been told there is nothing left to keep.
  useEffect(() => {
    if (deleted) navigate("/discussions");
  }, [deleted, navigate]);

  const handleToggleImportant = async () => {
    if (!post || markingRef.current) return;
    markingRef.current = true;
    setMarking(true);
    setMarkError(null);
    try {
      const isImportant = await discussionService.toggleImportant(post.id);
      setPost((p) => (p ? { ...p, isImportant } : p));
      toast.success(isImportant ? t("toast.markedImportant") : t("toast.unmarkedImportant"));
      // The server saved the post, so it has a new row version: an edit must start from it.
      if (aliveRef.current) await loadPost();
    } catch (err: unknown) {
      setMarkError(explain(err, t("toast.toggleImportantError")));
    } finally {
      markingRef.current = false;
      setMarking(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!post || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    try {
      await discussionService.deletePost(post.id);
      toast.success(t("toast.postDeleted"));
      if (aliveRef.current) {
        setConfirmDelete(false);
        setDeleted(true);
      }
    } catch (err: unknown) {
      const message = explain(err, t("toast.deleteError"));
      if (aliveRef.current) setDeleteError(message);
      else toast.error(message, { duration: Infinity });
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const handleDownload = async (att: DiscussionAttachment) => {
    setDownloadError(null);
    try {
      await discussionService.downloadAttachment(postId, att.id, att.fileName);
    } catch (err: unknown) {
      const reason = (err as { response?: { data?: { message?: string } } }).response?.data?.message;
      const message = [t("detail.downloadError", { name: att.fileName }), reason].filter(Boolean).join(" ");
      if (aliveRef.current) setDownloadError(message);
      else toast.error(message, { duration: Infinity });
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 10 }}>
        <CircularProgress size={40} />
      </Box>
    );
  }

  if (!post) {
    return (
      <Box sx={{ maxWidth: 900, mx: "auto", py: 4 }}>
        <BackLink />
        <LabPage title={t("detail.unavailable")} hideStar>
          <LoadErrorAlert message={loadError ?? t("detail.notFound")} onRetry={() => void loadPost()} />
        </LabPage>
      </Box>
    );
  }

  const canModify = currentUserId === post.authorUserId || canEditAny;

  return (
    <Box sx={{ maxWidth: 960, mx: "auto", pb: 8 }}>
      <BackLink />
      <LabPage
        title={post.title}
        hideStar
        actions={
          canModify ? (
            <>
              <Button
                variant="outlined"
                size="small"
                startIcon={<EditIcon />}
                disabled={marking}
                onClick={() => {
                  setEditSession((n) => n + 1);
                  setEditOpen(true);
                }}
              >
                {t("actions.editPost")}
              </Button>
              <IconButton aria-label={t("actions.postActions", { title: post.title })} size="small" onClick={(e) => setMenuAnchor(e.currentTarget)}>
                <MoreVertIcon fontSize="small" />
              </IconButton>
              <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}>
                <MenuItem
                  disabled={marking}
                  onClick={() => {
                    setMenuAnchor(null);
                    void handleToggleImportant();
                  }}
                >
                  <ListItemIcon>
                    {post.isImportant ? <StarBorderIcon fontSize="small" /> : <StarIcon fontSize="small" />}
                  </ListItemIcon>
                  <ListItemText primary={post.isImportant ? t("actions.unmarkImportant") : t("actions.markImportant")} />
                </MenuItem>
                <MenuItem
                  disabled={marking}
                  onClick={() => {
                    setMenuAnchor(null);
                    setDeleteError(null);
                    setConfirmDelete(true);
                  }}
                  sx={{ color: "error.main" }}
                >
                  <ListItemIcon sx={{ color: "error.main" }}>
                    <DeleteOutlineIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText primary={t("actions.deleteDiscussion")} />
                </MenuItem>
              </Menu>
            </>
          ) : undefined
        }
      >
        {markError && (
          <Alert severity="error" onClose={() => setMarkError(null)}>
            {markError}
          </Alert>
        )}
        {loadError && <LoadErrorAlert message={`${t("detail.refreshError")} ${loadError}`} onRetry={() => void loadPost()} />}

        <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3.5 }, borderRadius: 2.5, overflowWrap: "anywhere" }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 2, mb: 2.5, flexWrap: "wrap" }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, minWidth: 0 }}>
              <AuthorAvatar name={post.authorName} size={44} />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontWeight: 700, fontSize: 14.5 }}>{post.authorName}</Typography>
                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                  {post.authorRole} • {t("detail.posted", { date: formatDateTimeWithTimeZone(post.createdAt) })}
                </Typography>
                {post.isEdited && post.lastEditedAt && (
                  <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                    {t("detail.editedAt", { date: formatDateTimeWithTimeZone(post.lastEditedAt) })}
                  </Typography>
                )}
              </Box>
            </Box>

            <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
              {post.isImportant && <ImportantBadge label={t("detail.important")} />}
              <DiscussionCategoryBadge categoryName={post.categoryName} />
              {post.isEdited && (
                <Tooltip describeChild title={t("detail.historyTooltip")}>
                  <Chip
                    icon={<HistoryIcon sx={{ fontSize: "13px !important" }} />}
                    label={t("card.editedChip", { version: post.currentVersion })}
                    size="small"
                    variant="outlined"
                    onClick={() => setHistoryOpen(true)}
                    sx={{ fontSize: 12 }}
                  />
                </Tooltip>
              )}
            </Box>
          </Box>

          <Typography variant="body1" sx={{ whiteSpace: "pre-wrap", lineHeight: 1.7, color: "text.primary", fontSize: 14.5 }}>
            {post.content}
          </Typography>
        </Paper>

        {post.attachments.length > 0 && (
          <Box component="section" aria-label={t("detail.attachments", { n: post.attachments.length })}>
            <SectionTitle>{t("detail.attachments", { n: post.attachments.length })}</SectionTitle>
            {downloadError && (
              <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setDownloadError(null)}>
                {downloadError}
              </Alert>
            )}
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5 }}>
              {post.attachments.map((att) => (
                <Paper
                  key={att.id}
                  variant="outlined"
                  sx={{ p: 1.25, px: 1.75, display: "flex", alignItems: "center", gap: 1.5, borderRadius: 2, maxWidth: "100%" }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600, fontSize: 13, color: "text.primary", overflowWrap: "anywhere" }}>
                      {att.fileName}
                    </Typography>
                    <Typography sx={{ fontSize: 12, color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
                      {(att.fileSizeBytes / 1024).toFixed(1)} KB
                    </Typography>
                  </Box>
                  <IconButton
                    aria-label={t("detail.download", { name: att.fileName })}
                    size="small"
                    color="primary"
                    onClick={() => void handleDownload(att)}
                    title={t("detail.downloadTitle")}
                  >
                    <DownloadIcon fontSize="small" />
                  </IconButton>
                </Paper>
              ))}
            </Box>
          </Box>
        )}

        <CommentThread
          post={post}
          currentUserId={currentUserId}
          canEditAny={canEditAny}
          onComments={changeComments}
          onReloaded={accept}
          onDirtyChange={setCommentsDirty}
        />
      </LabPage>

      {editSession > 0 && (
        <EditDiscussionDialog
          key={editSession}
          open={editOpen}
          post={post}
          onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            setEditOpen(false);
            accept(updated);
          }}
          onReloaded={accept}
          onDirtyChange={setEditDirty}
        />
      )}
      <DraftGuard dirty={!deleted && (editDirty || commentsDirty)} />

      <DiscussionHistoryDialog
        open={historyOpen}
        postId={post.id}
        postTitle={post.title}
        onClose={() => setHistoryOpen(false)}
      />

      <ConfirmationDialog
        open={confirmDelete}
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
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </Box>
  );
}
