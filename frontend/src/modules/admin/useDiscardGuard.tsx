import { useState } from "react";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { useTranslation } from "../../i18n";

// Asks before a dialog with typed entries is closed. `requestClose` is the dialog's
// onClose; `confirmation` is rendered beside the dialog.
export function useDiscardGuard(dirty: boolean, close: () => void) {
  const { t } = useTranslation("common");
  const [asking, setAsking] = useState(false);
  const requestClose = () => {
    if (dirty) setAsking(true);
    else close();
  };
  const confirmation = (
    <ConfirmationDialog
      open={asking}
      destructive
      title={t("components.benchDialog.discardTitle")}
      message={t("components.benchDialog.discardMessage")}
      confirmText={t("components.benchDialog.discardConfirm")}
      onCancel={() => setAsking(false)}
      onConfirm={() => { setAsking(false); close(); }}
    />
  );
  return { requestClose, confirmation };
}
