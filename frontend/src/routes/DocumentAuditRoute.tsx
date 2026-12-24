import { Outlet } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { AccessNotAvailable } from "../pages/AccessNotAvailable";
import { canQueryDocumentAudit } from "./documentAuditAccess";

// Route guard for /document-control/audit, mirroring the server's global audit
// admission rule (DocumentAuthorizationService.CanQueryGlobalAuditAsync).
// Frontend guard is UX only; the backend enforces search and export independently.
export function DocumentAuditRoute() {
  const { role, permissions } = useAuth();
  return canQueryDocumentAudit(role, permissions) ? <Outlet /> : <AccessNotAvailable />;
}
