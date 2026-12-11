import type { ReviewExceptionItemDto } from "../../../services/reviewExceptionService";

// The order the server's groups are shown in. A group the screen does not know is shown after these.
export const GROUP_ORDER = ["Values", "Incubation", "MaterialsEquipment", "ResultsHistory"];

export interface ExceptionGroup {
  group: string;
  items: ReviewExceptionItemDto[];
}

// The items grouped as the screen shows them. Inside a group the server's order is kept.
export function groupExceptions(items: readonly ReviewExceptionItemDto[]): ExceptionGroup[] {
  const byGroup = new Map<string, ReviewExceptionItemDto[]>();
  for (const item of items) byGroup.set(item.group, [...(byGroup.get(item.group) ?? []), item]);
  const rank = (group: string) => {
    const index = GROUP_ORDER.indexOf(group);
    return index < 0 ? GROUP_ORDER.length : index;
  };
  return [...byGroup.keys()]
    .sort((a, b) => rank(a) - rank(b))
    .map((group) => ({ group, items: byGroup.get(group) ?? [] }));
}
