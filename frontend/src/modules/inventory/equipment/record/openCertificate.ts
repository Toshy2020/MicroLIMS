import { toast } from "sonner";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";

/** Opens a certificate file of the instrument in a new tab; a failure stays on screen until dismissed. */
export async function openCertificate(documentId: number, equipmentId: number, failed: string): Promise<void> {
  try {
    const blob = await EquipmentInventoryService.getDocumentContent(documentId, equipmentId);
    window.open(URL.createObjectURL(blob), "_blank", "noopener,noreferrer");
  } catch {
    toast.error(failed, { duration: Infinity });
  }
}
