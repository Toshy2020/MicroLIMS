import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Box, Button, Chip, Paper, Skeleton, Typography } from "@mui/material";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";
import { SectionTitle } from "../../../components/SectionTitle";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { useAuth } from "../../../contexts/AuthContext";
import { useTranslation } from "../../../i18n";
import { formatLabCalendarDate } from "../../../utils/formatDate";
import { myWorkService } from "../../myWork/services/myWorkService";
import { documentReviewService } from "../services/documentReviewService";
import { documentApprovalService } from "../services/documentApprovalService";
import { trainingAssignmentService } from "../services/trainingAssignmentService";
import { periodicReviewService } from "../services/periodicReviewService";

type TaskKind = "read" | "review" | "approve" | "periodic";

interface DashboardTask {
  key: string;
  kind: TaskKind;
  code: string;
  title: string;
  revision: string;
  due: string | null;
  overdue: boolean;
  to: string;
}

const OPEN_READING = new Set(["Assigned", "Reading", "Overdue", "Failed"]);

async function loadTasks(userId: number): Promise<{ tasks: DashboardTask[]; failed: boolean }> {
  const settled = await Promise.allSettled([
    documentReviewService.getMyReviewTasks(),
    documentApprovalService.getApprovalTasks({ approverUserId: userId, status: "Pending" }),
    trainingAssignmentService.getMyAssignments(),
    periodicReviewService.getTasks({ reviewerUserId: userId }),
    myWorkService.get()
  ] as const);
  const [reviews, approvals, readings, periodic, myWork] = settled;
  const rows = <T,>(result: PromiseSettledResult<T[]>): T[] =>
    result.status === "fulfilled" && Array.isArray(result.value) ? result.value : [];

  // Whether a task is late is the server's answer (My Work), not a comparison with the browser's clock.
  const late = new Set(
    myWork.status === "fulfilled"
      ? (myWork.value?.groups ?? []).flatMap((g) => g.items).filter((i) => i.urgency === "Overdue").map((i) => i.key)
      : []
  );
  const documentTo = (id: number) => `/document-control/documents/${id}`;

  const tasks: DashboardTask[] = [
    ...rows(readings)
      .filter((a) => OPEN_READING.has(a.status))
      .map((a) => ({
        key: `training-assignment:${a.id}`, kind: "read" as const, code: a.companyDocumentCode, title: a.documentTitle,
        revision: a.revisionNumber, due: a.dueDateUtc, overdue: a.isOverdue, to: "/document-control/my-reading-list"
      })),
    ...rows(reviews)
      .filter((r) => r.status === "Pending" || r.status === "InProgress")
      .map((r) => ({
        key: `document-review:${r.id}`, kind: "review" as const, code: r.companyDocumentCode, title: r.documentTitle,
        revision: r.revisionNumber, due: r.dueDate ?? null, overdue: late.has(`document-review:${r.id}`), to: documentTo(r.documentMasterId)
      })),
    ...rows(approvals).map((a) => ({
      key: `document-approval:${a.id}`, kind: "approve" as const, code: a.companyDocumentCode, title: a.documentTitle,
      revision: a.revisionNumber, due: a.dueDate ?? null, overdue: late.has(`document-approval:${a.id}`), to: documentTo(a.documentMasterId)
    })),
    ...rows(periodic)
      .filter((p) => p.status === "Pending" || p.status === "InProgress")
      .map((p) => ({
        key: `periodic:${p.id}`, kind: "periodic" as const, code: p.companyDocumentCode, title: p.documentTitle,
        revision: p.revisionNumber, due: p.scheduledDueDate, overdue: p.isOverdue, to: documentTo(p.documentMasterId)
      }))
  ];
  tasks.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  return { tasks, failed: [reviews, approvals, readings, periodic].some((r) => r.status === "rejected") };
}

export function DashboardTasksCard() {
  const { t } = useTranslation("documentControl");
  const navigate = useNavigate();
  const { userId } = useAuth();
  const [state, setState] = useState<{ tasks: DashboardTask[]; failed: boolean } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (userId == null) return;
    let stale = false;
    setState(null);
    void loadTasks(userId).then((next) => {
      if (!stale) setState(next);
    });
    return () => {
      stale = true;
    };
  }, [userId, reloadKey]);

  return (
    <Paper component="section" aria-label={t("dashboard.tasks.title")} sx={{ p: 2.5, mb: 3 }}>
      <SectionTitle flush>{t("dashboard.tasks.title")}</SectionTitle>
      {state === null ? (
        <Skeleton variant="rounded" height={88} />
      ) : (
        <>
          {state.failed && <LoadErrorAlert message={t("dashboard.tasks.loadError")} onRetry={() => setReloadKey((k) => k + 1)} sx={{ mb: 1.5 }} />}
          {state.tasks.length === 0 && !state.failed && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("dashboard.tasks.empty")}</Typography>
          )}
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
            {state.tasks.map((task) => (
              <Box
                component="li"
                key={task.key}
                sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, alignItems: { sm: "center" }, gap: 1, py: 1, borderTop: "1px solid", borderColor: "divider" }}
              >
                <Chip label={t(`dashboard.tasks.kinds.${task.kind}`)} size="small" variant="outlined" sx={{ alignSelf: { xs: "flex-start", sm: "center" } }} />
                <Typography variant="body2" sx={{ flex: 1, fontWeight: 600 }}>
                  {[task.code, task.title, t("common.rev", { number: task.revision })].join(" · ")}
                </Typography>
                {task.due && (
                  <Typography variant="body2" sx={{ display: "flex", alignItems: "center", gap: 0.5, color: task.overdue ? "error.main" : "text.secondary", fontVariantNumeric: "tabular-nums" }}>
                    {task.overdue && <WarningAmberOutlinedIcon fontSize="small" aria-hidden="true" />}
                    {t(task.overdue ? "dashboard.tasks.overdueSince" : "dashboard.tasks.due", { date: formatLabCalendarDate(task.due) })}
                  </Typography>
                )}
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => navigate(task.to)}
                  aria-label={t("dashboard.tasks.openAria", { action: t(`dashboard.tasks.actions.${task.kind}`), code: task.code })}
                  sx={{ minHeight: { xs: 44, sm: 32 }, minWidth: 130 }}
                >
                  {t(`dashboard.tasks.actions.${task.kind}`)}
                </Button>
              </Box>
            ))}
          </Box>
        </>
      )}
    </Paper>
  );
}
