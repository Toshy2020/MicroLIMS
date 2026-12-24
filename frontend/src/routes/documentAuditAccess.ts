import type { Role } from "../modules/authentication/types/authTypes";
import { PERMISSIONS } from "./routes";

// Single frontend mirror of DocumentAuthorizationService.CanQueryGlobalAuditAsync:
// an active authenticated user with a resolved role AND
// (Reviewer OR SectionHead OR Audit.View).
// Frontend checks are UX only; the backend enforces search and export independently.
export function canQueryDocumentAudit(role: Role | null, permissions: readonly string[]): boolean {
  return (
    role !== null &&
    (role === "Reviewer" || role === "SectionHead" || permissions.includes(PERMISSIONS.AUDIT_VIEW))
  );
}
