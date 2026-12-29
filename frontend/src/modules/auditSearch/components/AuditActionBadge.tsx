import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { Pill } from "../../../components/StatusBadge";
import { useTranslation } from "../../../i18n";

const ICON_SX = { fontSize: 14 } as const;

// What happened to the record. An action other than these three keeps the name it was recorded with.
export function AuditActionBadge({ action }: { action: string }) {
  const { t } = useTranslation("auditSearch");
  switch (action) {
    case "Create":
      return <Pill tone="pending" icon={<AddIcon sx={ICON_SX} />}>{t("actions.created")}</Pill>;
    case "Update":
      return <Pill tone="info" icon={<EditOutlinedIcon sx={ICON_SX} />}>{t("actions.changed")}</Pill>;
    case "Delete":
      return <Pill tone="detected" icon={<CloseIcon sx={ICON_SX} />}>{t("actions.deleted")}</Pill>;
    default:
      return <Pill tone="pending" outlined wrap icon={null}>{action}</Pill>;
  }
}
