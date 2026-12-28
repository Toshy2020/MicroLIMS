import { Link } from "@mui/material";
import { toast } from "sonner";
import { useAuth } from "../../../../contexts/AuthContext";
import { useTranslation } from "../../../../i18n";
import { PERMISSIONS } from "../../../../routes/routes";
import { MaterialService } from "../services/MaterialService";
import type { MaterialItem } from "../types/materialTypes";

/** Opens the lot's current certificate. Nothing is shown without the file or the right to read it. */
export function CertificateLink({ lot }: { lot: MaterialItem }) {
  const { t } = useTranslation("inventory");
  const { permissions } = useAuth();
  const documentId = lot.currentCoaDocumentId;
  if (documentId == null || !permissions.includes(PERMISSIONS.MATERIALS_MANAGE)) return null;
  const open = async () => {
    try {
      const blob = await MaterialService.getDocumentContent(documentId, lot.id);
      window.open(URL.createObjectURL(blob), "_blank", "noopener,noreferrer");
    } catch {
      toast.error(t("materials.docs.viewFailed"), { duration: Infinity });
    }
  };
  return (
    <Link component="button" type="button" variant="inherit" onClick={() => void open()} sx={{ minHeight: 24, verticalAlign: "baseline", fontWeight: 600 }}>
      {t("materials.lot.openCertificate")}
    </Link>
  );
}
