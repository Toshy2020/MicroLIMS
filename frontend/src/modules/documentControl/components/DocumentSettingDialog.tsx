import { useState } from "react";
import { TextField } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { toActionError, type DocumentActionError } from "../documentActionError";
import { documentControlService } from "../services/documentControlService";
import type { ConfigurationSettingDto } from "../types/documentControlTypes";
import { DocumentFormDialog } from "./DocumentFormDialog";

export function DocumentSettingDialog({ setting, onClose, onSaved }: { setting: ConfigurationSettingDto; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation("documentControl");
  const [value, setValue] = useState(setting.settingValue);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);

  const save = async () => {
    setSaving(true);
    setFailure(null);
    try {
      await documentControlService.updateSetting(setting.settingKey, value);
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
      title={t("config.settings.dialogTitle")}
      subtitle={setting.settingKey}
      dirty={value !== setting.settingValue}
      failure={failure}
      onClose={onClose}
      onSubmit={save}
      submitLabel={t("config.settings.saveButton")}
      submitting={saving}
      submitDisabled={!value.trim()}
    >
      <TextField size="small" required label={t("config.settings.valueLabel")} value={value} onChange={(e) => setValue(e.target.value)} fullWidth />
    </DocumentFormDialog>
  );
}
