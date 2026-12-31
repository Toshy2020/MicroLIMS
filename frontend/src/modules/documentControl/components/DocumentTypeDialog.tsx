import { useState } from "react";
import { Box, FormControlLabel, FormHelperText, Switch, TextField } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { toActionError, type DocumentActionError } from "../documentActionError";
import { documentControlService } from "../services/documentControlService";
import type { DocumentTypeDto } from "../types/documentControlTypes";
import { DocumentFormDialog } from "./DocumentFormDialog";

interface Props {
  // null adds a new type.
  type: DocumentTypeDto | null;
  onClose: () => void;
  onSaved: () => void;
  // Loads the type again and hands back its new version; what was typed stays.
  onReload: () => void;
}

export function DocumentTypeDialog({ type, onClose, onSaved, onReload }: Props) {
  const { t } = useTranslation("documentControl");
  const [initial] = useState(() => ({
    code: type?.code ?? "",
    name: type?.name ?? "",
    cycle: String(type?.defaultReviewCycleMonths ?? 24),
    isActive: type?.isActive ?? true,
    requiresQaApprover: Boolean(type?.requiresQaApprover)
  }));
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);

  const save = async () => {
    setSaving(true);
    setFailure(null);
    try {
      const request = { name: form.name, defaultReviewCycleMonths: Number(form.cycle), requiresQaApprover: form.requiresQaApprover };
      if (type) await documentControlService.updateType(type.id, { ...request, isActive: form.isActive }, type.version);
      else await documentControlService.createType({ code: form.code, ...request });
      onSaved();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("common.unknownError")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DocumentFormDialog
      open
      maxWidth="xs"
      title={type ? t("config.types.dialog.editTitle") : t("config.types.dialog.addTitle")}
      subtitle={type?.code}
      dirty={JSON.stringify(form) !== JSON.stringify(initial)}
      failure={failure}
      onReload={onReload}
      onClose={onClose}
      onSubmit={save}
      submitLabel={t("common.save")}
      submitting={saving}
      submitDisabled={!form.name.trim() || !form.cycle.trim() || (!type && !form.code.trim())}
    >
      {!type && (
        <TextField size="small" required label={t("config.types.dialog.codeLabel")} placeholder={t("config.types.dialog.codePlaceholder")}
          value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
      )}
      <TextField size="small" required label={t("config.types.dialog.nameLabel")} placeholder={t("config.types.dialog.namePlaceholder")}
        value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      <TextField size="small" required type="number" label={t("config.types.dialog.cycleLabel")}
        value={form.cycle} onChange={(e) => setForm({ ...form, cycle: e.target.value })} />
      <Box>
        <FormControlLabel
          sx={{ minHeight: 44 }}
          control={<Switch checked={form.requiresQaApprover} onChange={(e) => setForm({ ...form, requiresQaApprover: e.target.checked })} />}
          label={t("config.types.dialog.requiresQaLabel")}
        />
        <FormHelperText>{t("config.types.dialog.requiresQaHelper")}</FormHelperText>
      </Box>
      {type && (
        <FormControlLabel
          sx={{ minHeight: 44 }}
          control={<Switch checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />}
          label={t("config.types.dialog.activeStatus")}
        />
      )}
    </DocumentFormDialog>
  );
}
