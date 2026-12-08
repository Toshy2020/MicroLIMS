import { Stack } from "@mui/material";
import { PhotoStrip } from "../../../components/photos/PhotoStrip";
import { useOptionalAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import type { PhotoTarget } from "../../../services/evidencePhotoService";
import type { CurrentStepResponse } from "../types/testWorkflowTypes";

function completedTarget(step: CurrentStepResponse["completedSteps"][number]): PhotoTarget | undefined {
  switch (step.stepType) {
    case "PlateCount":
      return step.countReadingId == null ? undefined : { targetType: "CountReading", targetId: step.countReadingId };
    case "SelectivePlating":
    case "ConfirmatoryPlating":
    case "BiochemicalTest":
      return step.workflowStepResultId == null ? undefined : { targetType: "StepResult", targetId: step.workflowStepResultId };
    default:
      return undefined;
  }
}

export function CompletedStepPhotos({
  current,
  readOnly: lockedProp = false,
  timeZone
}: {
  current: CurrentStepResponse;
  readOnly?: boolean;
  timeZone?: string;
}) {
  const auth = useOptionalAuth();
  const canExecute = auth?.permissions.includes(PERMISSIONS.TEST_WORKFLOW_EXECUTE) ?? false;
  const readOnly = lockedProp || !canExecute || ["Approved", "Rejected", "Cancelled", "Voided"].includes(current.status ?? "");
  const completed = (current.completedSteps ?? []).flatMap((step) => {
    const target = completedTarget(step);
    return target ? [{ step, target }] : [];
  });
  if (!completed.length) return null;

  return (
    <Stack spacing={1} sx={{ my: 1.5 }}>
      {completed.map(({ step, target }) => (
        <PhotoStrip
          key={step.stepOrder}
          label={step.stepName}
          target={target}
          requireAddedLaterReason
          readOnly={readOnly}
          timeZone={timeZone}
        />
      ))}
    </Stack>
  );
}
