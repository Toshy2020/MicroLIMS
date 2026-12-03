import { downloadCsv } from "../components/lab/table/exportCsv";
import { apiClient } from "./apiClient";

export async function downloadServerCsv(url: string, params: object, filename: string): Promise<void> {
  const response = await apiClient.get<Blob>(url, { params, responseType: "blob" });
  const disposition = response.headers["content-disposition"];
  const serverFilename = typeof disposition === "string"
    ? disposition.match(/filename="?([^"; ]+)"?/i)?.[1]
    : undefined;
  downloadCsv(serverFilename ?? filename, response.data);
}
