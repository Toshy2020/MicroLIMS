import { useState, type ComponentProps, type ReactNode } from "react";
import { Typography } from "@mui/material";
import { FormDialog } from "../../../components/lab/FormDialog";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { useTranslation } from "../../../i18n";
import type { DocumentActionError } from "../documentActionError";
import { ActionErrorAlert } from "./ActionErrorAlert";

type FormDialogProps = ComponentProps<typeof FormDialog>;

interface Props extends Omit<FormDialogProps, "error" | "title"> {
  title: string;
  subtitle?: ReactNode;
  // Something was typed or chosen: leaving asks first.
  dirty: boolean;
  failure: DocumentActionError | null;
  onReload?: () => void;
}

/** A document control window: FormDialog with the unsaved-text question and an error that stays. */
export function DocumentFormDialog({ title, subtitle, dirty, failure, onReload, onClose, children, ...form }: Props) {
  const { t } = useTranslation("documentControl");
  const [asking, setAsking] = useState(false);

  return (
    <>
      <FormDialog
        {...form}
        title={
          <>
            {title}
            {subtitle && (
              <Typography component="span" sx={{ display: "block", fontSize: 13, fontWeight: 400, color: "text.secondary" }}>
                {subtitle}
              </Typography>
            )}
          </>
        }
        onClose={() => (dirty ? setAsking(true) : onClose())}
      >
        <ActionErrorAlert failure={failure} onReload={onReload} />
        {children}
      </FormDialog>
      <ConfirmationDialog
        open={asking}
        destructive
        title={t("window.discardTitle")}
        message={t("window.discardMessage")}
        confirmText={t("window.discardConfirm")}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          onClose();
        }}
      />
    </>
  );
}
