import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button, CircularProgress, Paper, TextField, Typography } from "@mui/material";
import SendIcon from "@mui/icons-material/Send";
import { toast } from "sonner";
import { SectionTitle } from "../../../components/SectionTitle";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../i18n";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { DiscussionComment, DiscussionPostDetail } from "../types/discussionTypes";
import { discussionService } from "../services/discussionService";
import { AuthorAvatar } from "./AuthorAvatar";
import { explain, isConflict } from "./explain";

interface Editing {
  id: number;
  // The text and row version the editor was filled from.
  base: string;
  version?: number;
  text: string;
  // What was typed before the current version was loaded.
  kept: string | null;
  saving: boolean;
  loading: boolean;
  conflict: boolean;
  error: string | null;
}

interface Props {
  post: DiscussionPostDetail;
  currentUserId?: number;
  canEditAny: boolean;
  onComments: (change: (comments: DiscussionComment[]) => DiscussionComment[]) => void;
  onReloaded: (fresh: DiscussionPostDetail) => void;
  onDirtyChange: (dirty: boolean) => void;
}

export function CommentThread({ post, currentUserId, canEditAny, onComments, onReloaded, onDirtyChange }: Props) {
  const { t } = useTranslation("discussions");
  const [draft, setDraft] = useState("");
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const aliveRef = useRef(true);
  const postingRef = useRef(false);
  const savingRef = useRef(false);
  const deletingRef = useRef(false);
  const deletedRef = useRef(false);
  const nextRef = useRef<DiscussionComment | null>(null);
  const returnFocusRef = useRef<number | null>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const editButtons = useRef(new Map<number, HTMLButtonElement>());
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const editDirty = editing !== null && (editing.text !== editing.base || editing.kept !== null);
  const dirty = draft.trim() !== "" || editDirty;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  // Into the editor when it opens, back to the button that opened it when it closes.
  const editingId = editing?.id ?? null;
  useEffect(() => {
    if (editingId !== null) {
      editorRef.current?.focus();
    } else if (returnFocusRef.current !== null) {
      editButtons.current.get(returnFocusRef.current)?.focus();
      returnFocusRef.current = null;
    }
  }, [editingId]);

  // A refusal that arrives after the page has moved on is still told.
  const report = (message: string, show: () => void) => {
    if (aliveRef.current) show();
    else toast.error(message, { duration: Infinity });
  };

  const openEditor = (comment: DiscussionComment | null) => {
    if (!comment) returnFocusRef.current = editingId;
    setEditing(
      comment && {
        id: comment.id,
        base: comment.content,
        version: comment.version,
        text: comment.content,
        kept: null,
        saving: false,
        loading: false,
        conflict: false,
        error: null
      }
    );
  };
  const { requestClose, confirmation } = useDiscardGuard(editDirty, () => openEditor(nextRef.current));
  const moveEditor = (next: DiscussionComment | null) => {
    nextRef.current = next;
    requestClose();
  };

  const change = (id: number, part: Partial<Editing>) =>
    setEditing((e) => (e && e.id === id ? { ...e, ...part } : e));

  const handleAdd = async () => {
    if (!draft.trim() || postingRef.current) return;
    postingRef.current = true;
    setPosting(true);
    setPostError(null);
    try {
      const created = await discussionService.addComment(post.id, draft.trim());
      onComments((list) => [...list, created]);
      setDraft("");
      toast.success(t("toast.commentAdded"));
    } catch (err: unknown) {
      const message = explain(err, t("toast.commentError"));
      report(message, () => setPostError(message));
    } finally {
      postingRef.current = false;
      setPosting(false);
    }
  };

  const handleSave = async () => {
    if (!editing || !editing.text.trim() || savingRef.current) return;
    const { id, text, version } = editing;
    savingRef.current = true;
    change(id, { saving: true, error: null, conflict: false });
    try {
      const updated = await discussionService.updateComment(post.id, id, text.trim(), version);
      onComments((list) => list.map((c) => (c.id === id ? updated : c)));
      returnFocusRef.current = id;
      setEditing(null);
      toast.success(t("toast.commentUpdated"));
    } catch (err: unknown) {
      const message = explain(err, t("toast.commentSaveError"));
      report(message, () => change(id, { saving: false, error: message, conflict: isConflict(err) }));
    } finally {
      savingRef.current = false;
    }
  };

  const loadCurrent = async () => {
    if (!editing) return;
    const { id } = editing;
    change(id, { loading: true });
    try {
      const fresh = await discussionService.getById(post.id);
      const current = fresh.comments.find((c) => c.id === id);
      if (!current) {
        change(id, { loading: false, conflict: false, error: t("conflict.commentGone") });
        return;
      }
      onReloaded(fresh);
      setEditing((e) =>
        e && e.id === id
          ? {
              ...e,
              kept: e.text !== e.base ? e.text : e.kept,
              base: current.content,
              text: current.content,
              version: current.version,
              loading: false,
              conflict: false,
              error: null
            }
          : e
      );
      editorRef.current?.focus();
    } catch (err: unknown) {
      change(id, { loading: false, error: explain(err, t("conflict.loadError")) });
    }
  };

  const confirmDelete = async () => {
    if (deleteId === null || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    try {
      await discussionService.deleteComment(post.id, deleteId);
      onComments((list) => list.filter((c) => c.id !== deleteId));
      deletedRef.current = true;
      setDeleteId(null);
      toast.success(t("toast.commentDeleted"));
    } catch (err: unknown) {
      const message = explain(err, t("toast.commentDeleteError"));
      report(message, () => setDeleteError(message));
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const textSx = { whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: "text.primary", fontSize: 13.5, lineHeight: 1.5 };

  const editor = editing && (
    <Box sx={{ mt: 1.5 }}>
      {editing.error && (
        <Alert
          severity="error"
          sx={{ mb: 1 }}
          action={
            editing.conflict ? (
              <Button color="inherit" size="small" onClick={loadCurrent} disabled={editing.loading}>
                {t("conflict.load")}
              </Button>
            ) : undefined
          }
        >
          {editing.error}
        </Alert>
      )}
      {editing.kept !== null && <Alert severity="warning" sx={{ mb: 1 }}>{t("conflict.loaded")}</Alert>}
      <TextField
        fullWidth
        multiline
        size="small"
        value={editing.text}
        onChange={(e) => change(editing.id, { text: e.target.value })}
        inputRef={editorRef}
        sx={{ mb: 1 }}
        slotProps={{ input: { readOnly: editing.saving }, htmlInput: { "aria-label": t("detail.editComment") } }}
      />
      {editing.kept !== null && (
        <TextField
          label={t("conflict.yourText")}
          value={editing.kept}
          fullWidth
          multiline
          size="small"
          sx={{ mb: 1 }}
          slotProps={{ input: { readOnly: true } }}
        />
      )}
      <Box sx={{ display: "flex", gap: 1, justifyContent: "flex-end", flexWrap: "wrap" }}>
        <Button size="small" color="inherit" aria-label={t("detail.cancelEdit")} disabled={editing.saving} onClick={() => moveEditor(null)}>
          {t("actions.cancel")}
        </Button>
        <Button
          size="small"
          variant="contained"
          aria-label={t("detail.saveComment")}
          aria-busy={editing.saving || undefined}
          onClick={handleSave}
          disabled={editing.saving || editing.loading || !editing.text.trim()}
          startIcon={editing.saving ? <CircularProgress size={14} color="inherit" /> : undefined}
        >
          {editing.saving ? t("detail.saving") : t("detail.save")}
        </Button>
      </Box>
    </Box>
  );

  // Someone else removed the comment being edited: the text stays on screen.
  const orphaned = editing !== null && !post.comments.some((c) => c.id === editing.id);

  return (
    <Box component="section" ref={sectionRef} tabIndex={-1} aria-label={t("detail.comments", { n: post.comments.length })}>
      <SectionTitle>{t("detail.comments", { n: post.comments.length })}</SectionTitle>

      <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5, mb: 3 }}>
        {postError && (
          <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setPostError(null)}>
            {postError}
          </Alert>
        )}
        <TextField
          placeholder={t("detail.commentPlaceholder")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          fullWidth
          multiline
          minRows={2}
          maxRows={8}
          sx={{ mb: 1.5 }}
          slotProps={{ input: { readOnly: posting }, htmlInput: { "aria-label": t("detail.commentLabel") } }}
        />
        <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
          <Button
            variant="contained"
            size="small"
            startIcon={posting ? <CircularProgress size={14} color="inherit" /> : <SendIcon />}
            onClick={handleAdd}
            disabled={posting || !draft.trim()}
            sx={{ fontWeight: 600 }}
          >
            {posting ? t("detail.posting") : t("detail.postComment")}
          </Button>
        </Box>
      </Paper>

      {orphaned && (
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, mb: 2 }}>
          <Alert severity="warning">{t("conflict.commentGone")}</Alert>
          {editor}
        </Paper>
      )}

      {post.comments.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary", textAlign: "center", py: 4 }}>
          {t("detail.noComments")}
        </Typography>
      ) : (
        <Box component="ul" aria-label={t("detail.commentList")} sx={{ display: "flex", flexDirection: "column", gap: 2, listStyle: "none", m: 0, p: 0 }}>
          {post.comments.map((comment) => {
            const canEditThisComment = currentUserId === comment.authorUserId || canEditAny;
            const isEditing = editingId === comment.id;
            return (
              <Paper component="li" key={comment.id} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 1, mb: 1 }}>
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, minWidth: 0 }}>
                    <AuthorAvatar name={comment.authorName} size={30} />
                    <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
                      <Typography sx={{ fontWeight: 700, fontSize: 13, color: "text.primary" }}>{comment.authorName}</Typography>
                      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                        {comment.authorRole} • {formatDateTimeWithTimeZone(comment.createdAt)}
                      </Typography>
                      {comment.isEdited && (
                        <Typography sx={{ fontSize: 12, color: "text.secondary", fontStyle: "italic" }}>
                          {comment.lastEditedAt
                            ? t("detail.editedAt", { date: formatDateTimeWithTimeZone(comment.lastEditedAt) })
                            : t("detail.edited")}
                        </Typography>
                      )}
                    </Box>
                  </Box>

                  {canEditThisComment && !isEditing && (
                    <Box sx={{ display: "flex", gap: 0.5 }}>
                      <Button
                        size="small"
                        ref={(node: HTMLButtonElement | null) => {
                          if (node) editButtons.current.set(comment.id, node);
                          else editButtons.current.delete(comment.id);
                        }}
                        aria-label={t("detail.editCommentBy", { name: comment.authorName })}
                        disabled={editing?.saving}
                        onClick={() => moveEditor(comment)}
                      >
                        {t("detail.edit")}
                      </Button>
                      <Button
                        size="small"
                        color="error"
                        aria-label={t("detail.deleteCommentBy", { name: comment.authorName })}
                        onClick={() => {
                          deletedRef.current = false;
                          setDeleteError(null);
                          setDeleteId(comment.id);
                        }}
                      >
                        {t("detail.delete")}
                      </Button>
                    </Box>
                  )}
                </Box>

                {isEditing ? editor : <Typography variant="body2" sx={{ ...textSx, pl: { sm: 4.75 } }}>{comment.content}</Typography>}
              </Paper>
            );
          })}
        </Box>
      )}

      {confirmation}
      <ConfirmationDialog
        open={deleteId !== null}
        title={t("detail.deleteCommentTitle")}
        message={
          <>
            {deleteError && <Alert severity="error" sx={{ mb: 1.5 }}>{deleteError}</Alert>}
            {t("detail.deleteCommentMessage")}
          </>
        }
        confirmText={t("detail.deleteCommentConfirm")}
        destructive
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteId(null)}
        // The deleted comment took its button with it.
        onClosed={() => { if (deletedRef.current) sectionRef.current?.focus(); }}
      />
    </Box>
  );
}
