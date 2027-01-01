import axios from "axios";
import { apiOrigin } from "./apiBaseUrl";

// GET {apiOrigin}/health: anonymous and outside /api. A bare axios call, not
// apiClient: no token, no refresh handling, and a failure here must not itself
// be reported as a request failure. Resolves when the server answered; rejects
// on a network error or an HTTP error status.
export const healthService = {
  async check(signal?: AbortSignal): Promise<void> {
    await axios.get(`${apiOrigin}/health`, { signal, timeout: 5000 });
  },

  // The server's own time, for date rules that must not follow the browser's
  // clock. Rejects when the answer carries no readable time.
  async serverTime(signal?: AbortSignal): Promise<Date> {
    const response = await axios.get<{ timestamp?: string }>(`${apiOrigin}/health`, { signal, timeout: 5000 });
    const time = new Date(response.data?.timestamp ?? "");
    if (Number.isNaN(time.getTime())) throw new Error("The health answer carries no time.");
    return time;
  }
};
