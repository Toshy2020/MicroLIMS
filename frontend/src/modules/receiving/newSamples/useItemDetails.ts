import { useCallback, useEffect, useRef, useState } from "react";
import { ReceiveService } from "../services/ReceiveService";
import type { ItemDetails } from "./model";

type Kind = keyof ItemDetails;

// Receiving laboratories and supplier grades of each chosen item, asked once per item.
export function useItemDetails(itemIds: number[], wantLabs: boolean, wantGrades: boolean) {
  const [details, setDetails] = useState<Record<number, ItemDetails>>({});
  const [failedKeys, setFailedKeys] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  // Answers that arrive after the page was left are dropped.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const requested = useRef(new Set<string>());
  const ids = [...new Set(itemIds)].sort((a, b) => a - b).join(",");

  useEffect(() => {
    if (!ids) return;
    const ask = <K extends Kind>(id: number, kind: K, load: () => Promise<NonNullable<ItemDetails[K]>>) => {
      const key = `${kind}:${id}`;
      if (requested.current.has(key)) return;
      requested.current.add(key);
      setFailedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : prev));
      load()
        .then((value) => {
          if (alive.current) setDetails((prev) => ({ ...prev, [id]: { ...prev[id], [kind]: value } }));
        })
        .catch(() => {
          if (!alive.current) return;
          requested.current.delete(key);
          setFailedKeys((prev) => [...prev, key]);
        });
    };
    for (const id of ids.split(",").map(Number)) {
      if (wantLabs) ask(id, "labs", () => ReceiveService.receiptLabs(id));
      if (wantGrades) ask(id, "grades", () => ReceiveService.itemGrades(id));
    }
  }, [ids, wantLabs, wantGrades, attempt]);

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  // Only items still on the page count, both for a failure and for an answer still awaited.
  const chosen = ids ? ids.split(",").map(Number) : [];
  const kinds: Kind[] = [...(wantLabs ? (["labs"] as const) : []), ...(wantGrades ? (["grades"] as const) : [])];
  const failed = chosen.some((id) => kinds.some((kind) => failedKeys.includes(`${kind}:${id}`)));
  const pending = !failed && chosen.some((id) => kinds.some((kind) => !details[id]?.[kind]));

  return { details, failed, pending, retry };
}
