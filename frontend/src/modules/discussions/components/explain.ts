import { serverMessage } from "../../../utils/errorMessage";

// The server's own explanation of a refusal, else the transport message apiClient puts on the
// error, else the caller's sentence.
export const explain = (err: unknown, fallback: string): string =>
  serverMessage(err) || (err as { message?: string } | null)?.message || fallback;

export const isConflict = (err: unknown): boolean =>
  (err as { response?: { status?: number } } | null)?.response?.status === 409;
