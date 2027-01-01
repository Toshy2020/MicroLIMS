import { getErrorMessage, serverMessage } from "../../utils/errorMessage";

export interface DocumentActionError {
  message: string;
  // The record was saved by someone else after this screen loaded it (409).
  conflict: boolean;
}

export function toActionError(err: unknown, fallback: string): DocumentActionError {
  const status = (err as { response?: { status?: number } } | null)?.response?.status;
  return { message: serverMessage(err) ?? getErrorMessage(err, fallback), conflict: status === 409 };
}

/** A check made on the screen, shown the same way as a server refusal. */
export const formError = (message: string): DocumentActionError => ({ message, conflict: false });
