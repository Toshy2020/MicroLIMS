import { useEffect, useState } from "react";
import { useTranslation } from "../../../i18n";
import {
  Button,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  FormControlLabel,
  Checkbox,
  Box,
  Alert,
  CircularProgress
} from "@mui/material";
import { categoryNumber, DISCUSSION_CATEGORIES, DiscussionCategory, DiscussionPostDetail } from "../types/discussionTypes";
import { discussionService } from "../services/discussionService";
import { FormDialog } from "../../../components/lab/FormDialog";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import { explain, isConflict } from "./explain";
import { noImplicitSubmit } from "./formKeys";

interface Props {
  open: boolean;
  // Read once: the page mounts a new dialog for every editing session, so a later reload of the
  // page never touches what is being typed.
  post: DiscussionPostDetail;
  onClose: () => void;
  onSaved: (updated: DiscussionPostDetail) => void;
  onReloaded: (fresh: DiscussionPostDetail) => void;
  onDirtyChange: (dirty: boolean) => void;
}

const fieldsOf = (post: DiscussionPostDetail) => ({
  title: post.title,
  content: post.content,
  category: categoryNumber(post.category),
  isImportant: post.isImportant
});

type Fields = ReturnType<typeof fieldsOf>;

const differs = (a: Fields, b: Fields) =>
  a.title !== b.title || a.content !== b.content || a.category !== b.category || a.isImportant !== b.isImportant;

export function EditDiscussionDialog({ open, post, onClose, onSaved, onReloaded, onDirtyChange }: Props) {
  const { t } = useTranslation("discussions");
  // The copy the fields were filled from; its row version is the one sent back.
  const [base, setBase] = useState(post);
  const [fields, setFields] = useState<Fields>(() => fieldsOf(post));
  const [kept, setKept] = useState<Fields | null>(null);
  const [conflict, setConflict] = useState(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { title, content, category, isImportant } = fields;
  const change = (part: Partial<Fields>) => setFields((f) => ({ ...f, ...part }));

  const dirty = kept !== null || differs(fields, fieldsOf(base));
  const { requestClose, confirmation } = useDiscardGuard(dirty, onClose);

  useEffect(() => {
    onDirtyChange(open && dirty);
  }, [open, dirty, onDirtyChange]);

  const handleSubmit = async () => {
    if (!title.trim()) {
      setError(t("validation.titleRequired"));
      return;
    }
    if (!content.trim()) {
      setError(t("validation.contentRequired"));
      return;
    }

    setLoading(true);
    setError(null);
    setConflict(false);

    try {
      const updated = await discussionService.updatePost(base.id, {
        title: title.trim(),
        content: content.trim(),
        category,
        isImportant
      }, base.version);
      onDirtyChange(false);
      onSaved(updated);
    } catch (err: unknown) {
      setError(explain(err, t("editDialog.updateError")));
      setConflict(isConflict(err));
    } finally {
      setLoading(false);
    }
  };

  // Only on request. What was typed is set aside, not merged, so that saving again cannot
  // quietly replace the other person's change.
  const loadCurrent = async () => {
    setReloading(true);
    try {
      const fresh = await discussionService.getById(base.id);
      if (differs(fields, fieldsOf(base))) setKept(fields);
      setBase(fresh);
      setFields(fieldsOf(fresh));
      setConflict(false);
      setError(null);
      onReloaded(fresh);
    } catch (err: unknown) {
      setError(explain(err, t("conflict.loadError")));
    } finally {
      setReloading(false);
    }
  };

  const keptCategory = DISCUSSION_CATEGORIES.find((c) => c.id === kept?.category)?.name ?? "";

  return (
    <>
      <FormDialog
        open={open}
        title={t("editDialog.title", { version: base.currentVersion })}
        onClose={requestClose}
        onSubmit={handleSubmit}
        submitLabel={loading ? t("editDialog.saving") : t("editDialog.save")}
        submitting={loading}
        submitDisabled={reloading || !title.trim() || !content.trim()}
        error={error}
        maxWidth="md"
      >
        {conflict && (
          <Button
            variant="outlined"
            onClick={loadCurrent}
            disabled={reloading || loading}
            startIcon={reloading ? <CircularProgress size={16} color="inherit" /> : undefined}
            sx={{ alignSelf: "flex-start" }}
          >
            {t("conflict.load")}
          </Button>
        )}
        {kept && <Alert severity="warning">{t("conflict.loaded")}</Alert>}

        <Alert severity="info" sx={{ fontSize: 12.5 }}>
          {t("editDialog.info")}
        </Alert>

        <Box onKeyDown={noImplicitSubmit} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <TextField
            label={t("fields.title")}
            value={title}
            onChange={(e) => change({ title: e.target.value })}
            fullWidth
            required
            disabled={loading}
            autoFocus
          />

          <Box sx={{ display: "flex", gap: 2, alignItems: "center", flexWrap: "wrap" }}>
            <FormControl sx={{ flex: "1 1 200px", maxWidth: { sm: 320 }, minWidth: 0 }}>
              <InputLabel id="edit-category-label">{t("fields.category")}</InputLabel>
              <Select
                labelId="edit-category-label"
                value={category}
                label={t("fields.category")}
                onChange={(e) => change({ category: Number(e.target.value) as DiscussionCategory })}
                disabled={loading}
              >
                {DISCUSSION_CATEGORIES.map((cat) => (
                  <MenuItem key={cat.id} value={cat.id}>
                    {cat.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <FormControlLabel
              control={
                <Checkbox
                  checked={isImportant}
                  onChange={(e) => change({ isImportant: e.target.checked })}
                  color="warning"
                  disabled={loading}
                />
              }
              label={t("editDialog.markImportant")}
            />
          </Box>

          <TextField
            label={t("fields.content")}
            value={content}
            onChange={(e) => change({ content: e.target.value })}
            fullWidth
            multiline
            minRows={6}
            maxRows={14}
            required
            disabled={loading}
          />

          {kept && (
            <>
              <TextField label={t("conflict.yourTitle")} value={kept.title} fullWidth slotProps={{ input: { readOnly: true } }} />
              <TextField label={t("conflict.yourCategory")} value={keptCategory} fullWidth slotProps={{ input: { readOnly: true } }} />
              <Box sx={{ typography: "body2", color: "text.secondary" }}>
                {kept.isImportant ? t("conflict.yourImportant") : t("conflict.yourNotImportant")}
              </Box>
              <TextField label={t("conflict.yourText")} value={kept.content} fullWidth multiline maxRows={10} slotProps={{ input: { readOnly: true } }} />
            </>
          )}
        </Box>
      </FormDialog>
      {confirmation}
    </>
  );
}
