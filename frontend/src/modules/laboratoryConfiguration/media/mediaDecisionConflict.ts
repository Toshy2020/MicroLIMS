import { i18n } from "../../../i18n";
import { SERVER_MESSAGES_NAMESPACE, translateServerDetail } from "../../../i18n/serverMessages";
import { actionAvailabilityService } from "../../../services/actionAvailabilityService";

// What the page read again after a 409.
export interface FreshDecision {
  version: number | undefined;
  // The lot still waits for a release or rejection.
  awaiting: boolean;
}

export type DecisionConflictState =
  | { kind: "none" }
  | { kind: "checking" }
  | { kind: "reloaded"; version: number | undefined }
  | { kind: "reloadFailed" }
  | { kind: "decided" }
  | { kind: "refused"; reason: string | undefined };

// Signing is offered again only when all three hold: the lot was read again, it still waits for a decision and
// the server still allows the decision. Anything that could not be read counts as a failed reload.
export async function checkAfterConflict(
  lotId: number,
  reload: () => Promise<FreshDecision | null>
): Promise<DecisionConflictState> {
  try {
    const fresh = await reload();
    if (!fresh) return { kind: "reloadFailed" };
    if (!fresh.awaiting) return { kind: "decided" };
    const actions = await actionAvailabilityService.get("media", lotId);
    const release = actions.find((a) => a.action === "media.release");
    if (release && !release.allowed) {
      let reason = release.reason ?? undefined;
      if (release.reasonCode) {
        await i18n.loadNamespaces(SERVER_MESSAGES_NAMESPACE).catch(() => undefined);
        reason = translateServerDetail({
          code: release.reasonCode,
          params: release.reasonParams ?? undefined,
          message: reason ?? ""
        });
      }
      return { kind: "refused", reason };
    }
    return { kind: "reloaded", version: fresh.version };
  } catch {
    return { kind: "reloadFailed" };
  }
}
