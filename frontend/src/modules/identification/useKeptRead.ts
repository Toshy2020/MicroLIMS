import { useState } from "react";
import type { Paged } from "../../services/identificationService";
import { useRetentionRead } from "../retention/useRetentionRead";

// useRetentionRead that keeps the last answer on screen while the next one is read, or when reading it fails.
// fresh is false while what is shown is not the answer to the current request: actions on it wait.
export function useKeptRead<T>(load: (signal: AbortSignal) => Promise<T>) {
  const { result, retry } = useRetentionRead(load);
  const [kept, setKept] = useState<T>();
  if (result?.data !== undefined && result.data !== kept) setKept(result.data);
  return { data: result?.data ?? kept, error: result?.error, loading: !result, fresh: !!result && !result.error, retry };
}

// One page of a server list with the number of the page its rows are. A page emptied by another user's work
// (or by the reader's own) gives way to the last page that still has rows.
export async function loadPage<T>(read: (page: number) => Promise<Paged<T>>, page: number, size: number) {
  const answer = await read(page);
  const last = Math.max(1, Math.ceil(answer.totalCount / size));
  if (answer.items.length > 0 || page <= 1 || last >= page) return { ...answer, page };
  return { ...await read(last), page: last };
}
