import { useEffect, useState, ChangeEvent } from "react";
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
  Typography,
  Chip
} from "@mui/material";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import { DISCUSSION_CATEGORIES, DiscussionCategory } from "../types/discussionTypes";
import { discussionService } from "../services/discussionService";
import { FormDialog } from "../../../components/lab/FormDialog";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import { explain } from "./explain";
import { noImplicitSubmit } from "./formKeys";

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (createdId: number) => void;
  // Lets the page ask before it is left with a half written post.
  onDirtyChange?: (dirty: boolean) => void;
}

export function NewDiscussionDialog({ open, onClose, onCreated, onDirtyChange }: Props) {
  const { t } = useTranslation("discussions");
  const [title, setTitle] = useState<string>("");
  const [content, setContent] = useState<string>("");
  const [category, setCategory] = useState<DiscussionCategory>(DiscussionCategory.Water);
  const [isImportant, setIsImportant] = useState<boolean>(false);
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const selected = Array.from(e.target.files);
      setFiles((prev) => [...prev, ...selected]);
    }
    // Without this, choosing a removed file again raises no change event.
    e.target.value = "";
  };

  const handleRemoveFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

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

    try {
      const formData = new FormData();
      formData.append("title", title.trim());
      formData.append("content", content.trim());
      formData.append("category", category.toString());
      formData.append("isImportant", isImportant.toString());

      files.forEach((file) => {
        formData.append("files", file);
      });

      const res = await discussionService.createPost(formData);
      handleReset();
      onCreated(res.id);
    } catch (err: unknown) {
      setError(explain(err, t("newDialog.createError")));
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setTitle("");
    setContent("");
    setCategory(DiscussionCategory.Water);
    setIsImportant(false);
    setFiles([]);
    setError(null);
  };

  const dirty = Boolean(title.trim() || content.trim() || files.length || isImportant || category !== DiscussionCategory.Water);
  const { requestClose, confirmation } = useDiscardGuard(dirty, () => {
    handleReset();
    onClose();
  });

  useEffect(() => {
    onDirtyChange?.(open && dirty);
  }, [open, dirty, onDirtyChange]);

  return (
    <>
      <FormDialog
        open={open}
        title={t("newDialog.title")}
        onClose={requestClose}
        onSubmit={handleSubmit}
        submitLabel={loading ? t("newDialog.publishing") : t("newDialog.publish")}
        submitting={loading}
        submitDisabled={!title.trim() || !content.trim()}
        error={error}
        maxWidth="md"
      >
        <Box onKeyDown={noImplicitSubmit} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <TextField
          label={t("fields.title")}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t("newDialog.titlePlaceholder")}
          fullWidth
          required
          disabled={loading}
          autoFocus
        />

        <Box sx={{ display: "flex", gap: 2, alignItems: "center", flexWrap: "wrap" }}>
          <FormControl sx={{ flex: "1 1 200px", maxWidth: { sm: 320 }, minWidth: 0 }}>
            <InputLabel id="category-label">{t("fields.category")}</InputLabel>
            <Select
              labelId="category-label"
              value={category}
              label={t("fields.category")}
              onChange={(e) => setCategory(Number(e.target.value) as DiscussionCategory)}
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
                onChange={(e) => setIsImportant(e.target.checked)}
                color="warning"
                disabled={loading}
              />
            }
            label={t("newDialog.markImportant")}
          />
        </Box>

        <TextField
          label={t("fields.content")}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={t("newDialog.contentPlaceholder")}
          fullWidth
          multiline
          minRows={5}
          maxRows={12}
          required
          disabled={loading}
        />

        {/* Attachments Picker */}
        <Box sx={{ border: "1px dashed", borderColor: "divider", p: 2, borderRadius: 2 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1, mb: 1 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {t("newDialog.attachments")}
            </Typography>
            <Button
              variant="outlined"
              component="label"
              size="small"
              startIcon={<AttachFileIcon />}
              disabled={loading}
            >
              {t("newDialog.chooseFiles")}
              <input
                type="file"
                multiple
                hidden
                accept=".pdf,.png,.jpg,.jpeg,.gif,.doc,.docx,.xls,.xlsx,.pptx,.txt,.csv"
                onChange={handleFileChange}
              />
            </Button>
          </Box>

          {files.length === 0 ? (
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {t("newDialog.noFiles")}
            </Typography>
          ) : (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mt: 1 }}>
              {files.map((file, idx) => (
                <Chip
                  key={idx}
                  label={`${file.name} (${(file.size / 1024).toFixed(1)} KB)`}
                  onDelete={loading ? undefined : () => handleRemoveFile(idx)}
                  variant="outlined"
                  size="small"
                  sx={{ maxWidth: "100%", height: "auto", minHeight: 24, "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere" } }}
                />
              ))}
            </Box>
          )}
          {files.length > 0 && (
            <Typography variant="caption" sx={{ display: "block", color: "text.secondary", mt: 1 }}>
              {t("newDialog.limits")}
            </Typography>
          )}
        </Box>
        </Box>
      </FormDialog>
      {confirmation}
    </>
  );
}
