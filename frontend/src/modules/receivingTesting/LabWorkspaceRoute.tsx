import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Box, Alert } from "@mui/material";
import { WorkspaceSkeleton } from "../../components/WorkspaceSkeleton";
import { useMyLabs } from "../../hooks/useMyLabs";
import { laboratorySectionService, LaboratorySection } from "../../services/laboratorySectionService";
import type { WorkspaceLab } from "./ReceivingTestingWorkspacePage";
import { AccessNotAvailable } from "../../pages/AccessNotAvailable";
import { FP_WORKSPACE_PATH, RMPM_WORKSPACE_PATH, firstWorkspacePath } from "../../routes/physchemWorkspacePath";
import { ReceiveService } from "../receiving/services/ReceiveService";
import { useTranslation } from "../../i18n";

// Checked in Microbiology-first order wherever "the first lab the user
// belongs to" matters (design.md §4 lists Microbiology first).
const LAB_CODES: WorkspaceLab["code"][] = ["MICRO", "FP"];

// Split out of the guard module so denied lab routes and the no-lab branch of
// FirstLabWorkspaceRedirect never invoke the workspace page loader.
export const labWorkspaceLazyLoaders = {
  page: () =>
    import("./ReceivingTestingWorkspacePage").then((m) => ({
      default: m.ReceivingTestingWorkspacePage
    }))
};

const ReceivingTestingWorkspacePage = lazy(() => labWorkspaceLazyLoaders.page());

interface LabWorkspaceRouteProps {
  code: WorkspaceLab["code"];
  area?: "fp" | "rmpm";
}

// Resolves one lab workspace route (/microbiology/workspace,
// /physicochemical/workspace, /physicochemical/rm-pm-workspace) to the caller's own
// section id + display name. Membership comes from useMyLabs (Task 11 - a System Administrator
// counts as a member of both labs); the id/name come from the full section
// list rather than useMyLabs's own `labs` array, because an administrator
// doesn't always carry a real membership row for a lab they administer.
export function LabWorkspaceRoute({ code, area }: LabWorkspaceRouteProps) {
  const { t } = useTranslation("receiving");
  const { codes, physchemAreas, loading: labsLoading } = useMyLabs();
  const [sections, setSections] = useState<LaboratorySection[] | null>(null);
  const [sectionsFailed, setSectionsFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    laboratorySectionService
      .getSections()
      .then((data) => {
        if (!cancelled) setSections(data ?? []);
      })
      .catch(() => {
        if (!cancelled) setSectionsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (labsLoading || (sections === null && !sectionsFailed)) {
    return <WorkspaceSkeleton />;
  }

  if (!codes.includes(code)) {
    return <AccessNotAvailable />;
  }

  if (code === "FP" && area && !physchemAreas.includes(area)) {
    return <AccessNotAvailable />;
  }

  const section = sections?.find((s) => s.sectionCode === code);
  if (!section) {
    return (
      <Box sx={{ p: 4, maxWidth: 800, mx: "auto" }}>
        <Alert severity="error">{t("workspace.labLoadFailed")}</Alert>
      </Box>
    );
  }

  const lab = { sectionId: section.sectionId, code, name: section.sectionName, area };
  const other = area === "fp" ? "rmpm" : "fp";
  if (code === "FP" && area && physchemAreas.includes(other)) {
    return <OtherAreaSampleGuard key={area} lab={lab} otherPath={other === "rmpm" ? RMPM_WORKSPACE_PATH : FP_WORKSPACE_PATH} />;
  }
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <ReceivingTestingWorkspacePage lab={lab} />
    </Suspense>
  );
}

// A per-sample deep link (notification, dashboard row) cannot tell which area its sample is in.
// When this area's workspace answers 404 for the requested sample and the user has the other
// area, send them there with the same query. The state flag stops a bounce between the two.
function OtherAreaSampleGuard({ lab, otherPath }: { lab: WorkspaceLab; otherPath: string }) {
  const location = useLocation();
  const sampleId = Number(new URLSearchParams(location.search).get("sampleId"));
  const alreadyRedirected = (location.state as { areaRedirected?: boolean } | null)?.areaRedirected === true;
  const check = sampleId > 0 && !alreadyRedirected;
  const [state, setState] = useState<"checking" | "stay" | "redirect">(check ? "checking" : "stay");

  useEffect(() => {
    if (!check) return;
    let cancelled = false;
    ReceiveService.getSample(sampleId, lab.sectionId, lab.area)
      .then(() => !cancelled && setState("stay"))
      .catch((err) => !cancelled && setState(err?.response?.status === 404 ? "redirect" : "stay"));
    return () => {
      cancelled = true;
    };
  }, [check, sampleId, lab.sectionId, lab.area]);

  if (state === "checking") return <WorkspaceSkeleton />;
  if (state === "redirect") return <Navigate to={`${otherPath}${location.search}`} replace state={{ areaRedirected: true }} />;
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <ReceivingTestingWorkspacePage lab={lab} />
    </Suspense>
  );
}

// /receiving-testing has no lab of its own any more - it lands on the
// first lab workspace the caller belongs to (Microbiology first),
// preserving the query string so deep links from notifications and
// dashboards still land on the right sample/filter.
export function FirstLabWorkspaceRedirect() {
  const { codes, physchemAreas, loading } = useMyLabs();
  const location = useLocation();

  if (loading) return <WorkspaceSkeleton />;

  const target = LAB_CODES.find((c) => codes.includes(c));
  if (!target) {
    return <AccessNotAvailable />;
  }

  const path = target === "MICRO" ? "/microbiology/workspace" : firstWorkspacePath(physchemAreas);
  return <Navigate to={`${path}${location.search}`} replace />;
}
