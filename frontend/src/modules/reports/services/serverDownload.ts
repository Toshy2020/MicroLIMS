import { AxiosError } from "axios";
import { translateServerErrorBody } from "../../../i18n/serverMessages";
import { apiClient } from "../../../services/apiClient";

export function saveServerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function postReportDownload(path: string, request: unknown, fallback: string, signal: AbortSignal): Promise<void> {
  const response = await apiClient.post<Blob>(path, request, { responseType: "blob", signal }).catch(async (error: unknown) => {
    const data: unknown = error instanceof AxiosError ? error.response?.data : undefined;
    if (data instanceof Blob && data.type.includes("json")) {
      const body: { message?: string } | null = await data.text().then(text => JSON.parse(text)).catch(() => null);
      if (body?.message) {
        await translateServerErrorBody(body);
        if (error instanceof AxiosError && error.response) error.response.data = body;
      }
    }
    throw error;
  });
  const disposition = response.headers["content-disposition"];
  const match = typeof disposition === "string"
    ? disposition.match(/filename\*=UTF-8''([^;]+)/i) ?? disposition.match(/filename="?([^";]+)"?/i)
    : undefined;
  signal.throwIfAborted();
  saveServerDownload(response.data, match?.[1] ? decodeURIComponent(match[1]) : fallback);
}
