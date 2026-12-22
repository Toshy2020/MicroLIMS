import { useTranslation } from "../../i18n";
import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import { Box, Tab, Tabs } from "@mui/material";
import { useAuth, useHasPermission } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { useMyLabs } from "../../hooks/useMyLabs";
import { useResolvedLabScope } from "../../hooks/usePersistedLab";
import { useFocusPageHeading } from "../../hooks/useFocusHeading";
import { laboratorySectionService, type LaboratorySection } from "../../services/laboratorySectionService";
import { WorkspaceSkeleton } from "../../components/WorkspaceSkeleton";
import { LabScopeIndicator } from "../../components/LabScopeIndicator";
import { LabScopeNotice } from "../../components/LabScopeNotice";
import { AnalystDashboardPage } from "./AnalystDashboardPage";
import { ReviewerDashboardPage } from "./ReviewerDashboardPage";
import { SectionHeadDashboardPage } from "./SectionHeadDashboardPage";
import { AdminDashboardPage } from "./AdminDashboardPage";
import { QaDashboardPage } from "./QaDashboardPage";
import { DashboardLabCode, DashboardLabProvider, makeDashboardLab } from "./DashboardLabContext";

// Microbiology first, the same order the workspace redirect uses.
const LAB_ORDER: DashboardLabCode[] = ["MICRO", "FP"];

export function DashboardPage() {
  const { role } = useAuth();
  return role === "RdManager" ? <Navigate to="/stability/dashboard" replace /> : <LaboratoryDashboard />;
}

function LaboratoryDashboard() {
  const { t } = useTranslation("dashboard");
  const { role } = useAuth();
  const { labs: serverLabs, codes, physchemAreas, loading, error: labsError, reload: reloadLabs } = useMyLabs();
  const readsNoDashboard = !useHasPermission([PERMISSIONS.DASHBOARDS_LAB_OVERVIEW, PERMISSIONS.DASHBOARDS_REVIEW]);
  const canFinalApprove = useHasPermission(PERMISSIONS.NOT_APPLICABLE_TESTS_FINAL_APPROVE);
  const viewsEverySection = useHasPermission(PERMISSIONS.SECTIONS_VIEW_ALL);
  const [allSections, setAllSections] = useState<LaboratorySection[]>([]);

  useEffect(() => {
    if (!viewsEverySection) return;
    let cancelled = false;
    laboratorySectionService
      .getSections()
      .then((data) => {
        if (!cancelled) setAllSections(data ?? []);
      })
      .catch(() => {
        if (!cancelled) setAllSections([]);
      });
    return () => {
      cancelled = true;
    };
  }, [viewsEverySection]);

  // Resolve display names from the server section list; fall back to the
  // existing translation label only when no server section record is present
  // (e.g., Sections.ViewAll before /org/sections finishes or in isolated tests).
  const sectionNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of serverLabs) {
      if (s.sectionCode && s.sectionName) map.set(s.sectionCode, s.sectionName);
    }
    if (viewsEverySection) {
      for (const s of allSections) {
        if (s.sectionCode && s.sectionName && !map.has(s.sectionCode)) {
          map.set(s.sectionCode, s.sectionName);
        }
      }
    }
    return map;
  }, [serverLabs, allSections, viewsEverySection]);

  const labelForLab = (c: DashboardLabCode) => sectionNameByCode.get(c) ?? t(`labName.${c}`);

  // Each dashboard is for one laboratory: a Microbiology dashboard never
  // shows Physicochemical activity and vice versa. The laboratory lives in
  // the address (?lab=FP) so a reload, a bookmark or a shared link keeps it.
  const labs = LAB_ORDER.filter((c) => codes.includes(c));
  const scope = useResolvedLabScope(labs, { loading: loading && role !== "Qa", error: labsError && role !== "Qa" });
  const code = (scope.lab || null) as DashboardLabCode | null;
  const lab = useMemo(() => makeDashboardLab(code, physchemAreas), [code, physchemAreas]);

  // A user keeps the base dashboard (code = null) if they belong to another lab
  // (e.g. STAB, METH, FORM), hold a dashboard permission, or have a built-in
  // role dashboard (Qa, SystemAdministrator, QcManager).
  const hasDashboardContent =
    role === "Qa" ||
    role === "SystemAdministrator" ||
    role === "QcManager" ||
    !readsNoDashboard ||
    viewsEverySection;

  const isEmptyNotice =
    role !== "Qa" &&
    !loading &&
    !labsError &&
    scope.status === "none" &&
    serverLabs.length === 0 &&
    !hasDashboardContent;

  const focusKey =
    loading && role !== "Qa"
      ? "loading"
      : labsError && role !== "Qa"
        ? "error"
        : scope.status === "unavailable"
          ? `unavailable:${scope.requestedLab ?? ""}`
          : `ready:${code ?? "none"}`;
  const requestFocusHeading = useFocusPageHeading(focusKey);

  // Whoever gives final approval to not-applicable tests but reads no dashboard works on the Items page. Decided by
  // permission, not role name, so the redirect never targets a page the user cannot open.
  if (canFinalApprove && readsNoDashboard) return <Navigate to="/laboratory-configuration/items" replace />;

  if (loading && role !== "Qa") return <WorkspaceSkeleton tiles={4} rows={5} />;

  if (role !== "Qa" && labsError) {
    return (
      <Box sx={{ p: 2, maxWidth: 800 }}>
        <LabScopeNotice
          kind="error"
          titleComponent="h1"
          onRetry={() => {
            requestFocusHeading();
            reloadLabs();
          }}
        />
      </Box>
    );
  }

  if (role !== "Qa" && scope.status === "unavailable" && scope.requestedLab) {
    return (
      <Box sx={{ p: 2, maxWidth: 800 }}>
        <LabScopeNotice
          kind="unavailable"
          titleComponent="h1"
          requestedCode={scope.requestedLab}
          options={labs.map((c) => ({ code: c, name: labelForLab(c) }))}
          onSelect={(next) => {
            requestFocusHeading();
            scope.select(next);
          }}
        />
      </Box>
    );
  }

  // Role-specific operational dashboards. SectionHead (and any other role)
  // gets laboratory-wide operational oversight.
  const Page =
    role === "Analyst" ? AnalystDashboardPage
      : role === "Reviewer" ? ReviewerDashboardPage
        : role === "SystemAdministrator" ? AdminDashboardPage
          : role === "Qa" ? QaDashboardPage
            : SectionHeadDashboardPage;

  return (
    <DashboardLabProvider value={lab}>
      {isEmptyNotice && (
        <Box sx={{ mb: 2, maxWidth: 800 }}>
          <LabScopeNotice kind="empty" titleComponent="h2" />
        </Box>
      )}
      {code && (
        <Box sx={{ mb: 1.5, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
          <LabScopeIndicator laboratoryName={labelForLab(code)} code={code} />
        </Box>
      )}
      {labs.length > 1 && code && (
        <Tabs
          value={code}
          onChange={(_, next: DashboardLabCode) => scope.select(next)}
          aria-label={t("dashboardPage.label")}
          sx={{ mb: 2, borderBottom: 1, borderColor: "divider" }}
        >
          {labs.map((c) => (
            <Tab key={c} value={c} label={labelForLab(c)} />
          ))}
        </Tabs>
      )}
      {/* Keyed on the laboratory so switching remounts the page: no figure
          from the other laboratory survives the switch while new data loads. */}
      <Page key={code ?? "none"} />
    </DashboardLabProvider>
  );
}
