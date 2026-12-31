import type { Dispatch, SetStateAction } from "react";
import { ReceiveService } from "../services/ReceiveService";
import type { SampleCategoryKey } from "../types/receivingTypes";
import { choiceQuery, locationKind, recheckChoice } from "./locations";
import type { LabMode, SampleRow } from "./model";

// A choice kept in a draft may be older than the configuration: what is no longer offered is removed and named.
export async function recheckChoices(
  restored: SampleRow[], category: SampleCategoryKey, labMode: LabMode, setRows: Dispatch<SetStateAction<SampleRow[]>>
) {
  const kind = locationKind(category);
  if (!kind) return;
  const update = (id: string, patch: Partial<SampleRow>) =>
    setRows((current) => current.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  for (const row of restored) {
    if (!row.choice) continue;
    const query = choiceQuery(kind, row, labMode);
    if (!query) {
      update(row.id, { choice: undefined, choiceRemoved: row.choice.names });
      continue;
    }
    try {
      const offered = await ReceiveService.getPreparationChoices(query);
      const plan = row.choice.occurrences.length ? await ReceiveService.getReceiptPlan(query).catch(() => null) : null;
      const checked = recheckChoice(row.choice, offered ?? [], plan);
      update(row.id, { choice: checked.choice, choiceRemoved: checked.removed });
    } catch {
      // Kept as it is: saving checks every choice again.
    }
  }
}
