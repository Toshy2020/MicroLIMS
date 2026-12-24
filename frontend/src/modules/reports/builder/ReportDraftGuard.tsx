import { useTranslation } from "../../../i18n";
import { DraftGuard } from "../../../components/DraftGuard";

export interface ReportDraftGuardProps {
  dirty: boolean;
  title?: string;
  message?: string;
  confirmText?: string;
}

export function ReportDraftGuard({ dirty, title, message, confirmText }: ReportDraftGuardProps) {
  const { t } = useTranslation("reports");
  return (
    <DraftGuard
      dirty={dirty}
      title={title ?? t("builder.discardTitle")}
      message={message ?? t("builder.discardMessage")}
      confirmText={confirmText ?? t("builder.discard")}
    />
  );
}
