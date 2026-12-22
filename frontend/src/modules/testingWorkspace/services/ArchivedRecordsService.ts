import { apiClient } from "../../../services/apiClient";
import { toast } from "sonner";
import { getErrorMessage } from "../../../utils/errorMessage";

// A row the viewer may open carries every field. A row of a Sample archive that the viewer
// may only see (canDownload === false) carries only id, entityType, entityId and generatedAt:
// the server leaves the rest out on purpose, so they are optional here. canDownload is absent
// on a server that predates it, which reads as "may open".
export interface ArchivedRecordSummary {
  id: number;
  entityType: string;
  entityId: number;
  documentId?: string;
  fileName?: string;
  sizeBytes?: number;
  contentSha256?: string;
  reason?: string;
  generatedByNameSnapshot?: string;
  generatedAt: string;
  canDownload?: boolean;
}

// The frozen PDFs cut at each final decision - read-only, same as the
// signature trail. Downloading re-verifies the SHA-256 server-side; a
// mismatch comes back as an X-Archive-Integrity: FAILED response header.
export const ArchivedRecordsService = {
  async getForEntity(entityType: string, entityId: number): Promise<ArchivedRecordSummary[]> {
    return (await apiClient.get("/archived-records", { params: { entityType, entityId } })).data.data;
  },

  async download(id: number, fileName: string): Promise<void> {
    let res;
    try {
      res = await apiClient.get(`/archived-records/${id}/download`, { responseType: "blob" });
    } catch (err) {
      // apiClient decodes a blob error body, so this is the server's own sentence.
      // A refusal stays on screen until the user dismisses it.
      toast.error(getErrorMessage(err, "The archived copy could not be downloaded."), { duration: Infinity });
      return;
    }
    if (res.headers["x-archive-integrity"] === "FAILED") {
      toast.error(
        "Warning: this archived copy failed its integrity check - the stored file no longer matches the hash recorded when it was signed. Do not treat it as authoritative; report this to a System Administrator.",
        { duration: 10000 }
      );
    }
    const url = window.URL.createObjectURL(res.data);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    window.URL.revokeObjectURL(url);
  }
};
