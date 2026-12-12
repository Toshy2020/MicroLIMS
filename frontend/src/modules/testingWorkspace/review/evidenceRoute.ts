import { APP_ROUTES } from "../../../routes/routes";

export function evidenceRoute(kind: string, id: string): string | null {
  if (!/^[1-9]\d*$/.test(id)) return null;
  switch (kind) {
    case "material": return APP_ROUTES.INVENTORY_MATERIALS + "?materialId=" + id;
    case "media": return APP_ROUTES.MEDIA_REPORT(id);
    case "solutionPreparation": return APP_ROUTES.SOLUTION_PREPARATION_DETAIL(id);
    case "oosInvestigation": return APP_ROUTES.OOS_TRACKING + "/" + id;
    default: return null;
  }
}
