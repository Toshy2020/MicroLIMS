import {
  Box,
  Button,
  IconButton,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import { MetaBadge, ToneBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "react-i18next";
import { tableHeadSx } from "../../../../theme";
import {
  PHENOTYPIC_TEST_TYPE_LABELS,
  stage1Ranges,
  stepNeedsConfiguration
} from "./testMasterConstants";
import { stepTypeReadableLabel, type WorkflowStepItem } from "./workflowStepTypes";

interface WorkflowStepsTableProps {
  steps: WorkflowStepItem[];
  canManage?: boolean;
  onMove: (stepId: number, direction: "up" | "down", index: number) => void;
  onEdit: (step: WorkflowStepItem, index: number, trigger: HTMLElement | null) => void;
  onDuplicate: (step: WorkflowStepItem, trigger: HTMLElement | null) => void;
  onDelete: (stepId: number, trigger: HTMLElement | null) => void;
}

function MediaAndIncubationCell({ step }: { step: WorkflowStepItem }) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const stage2 = (step.incubationStages ?? []).find((x) => x.stageNumber === 2);
  const isTwoStage = step.stepType === "PlateCount" && !!step.requiresIncubationTransfer;

  if (step.stepType === "BiochemicalTest") {
    const types =
      step.phenotypicTestTypes && step.phenotypicTestTypes.length > 0
        ? step.phenotypicTestTypes
        : step.phenotypicTestType
          ? [step.phenotypicTestType]
          : [];
    const joined = types
      .map((pt) => t(`testMaster.constants.phenotypicTypes.${pt}`, { defaultValue: PHENOTYPIC_TEST_TYPE_LABELS[pt] ?? pt }))
      .join(", ");
    return (
      <Typography variant="body2" color={joined ? "text.primary" : "text.secondary"}>
        {joined ? t("testMasterSteps.noMediaList", { items: joined }) : t("testMasterSteps.noMediaNone")}
      </Typography>
    );
  }

  const media = step.stepMedia ?? [];
  if (media.length === 0) {
    return (
      <Stack spacing={0.5} sx={{ alignItems: "flex-start" }}>
        <Typography variant="body2" sx={{ fontWeight: 600, color: theme.custom.status.inconclusive.text }}>
          {t("testMasterSteps.mediumNotAssigned")}
        </Typography>
        {isTwoStage && <MetaBadge label={t("testMasterSteps.transfer")} />}
      </Stack>
    );
  }

  const mediaNames = media.map((m) => m.mediaProductName).filter(Boolean).join(", ");
  const hasRequired = media.some((m) => m.isRequired);
  const tempRange = stage1Ranges(media, "tempMin", "tempMax");
  const hourRange = stage1Ranges(media, "incubationMinHours", "incubationMaxHours");

  return (
    <Stack spacing={0.5} sx={{ alignItems: "flex-start" }}>
      <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
        {isTwoStage && stage2
          ? t("testMasterSteps.stage1Summary", { media: mediaNames, temp: tempRange, hours: hourRange })
          : t("testMasterSteps.mediaSummary", { media: mediaNames, temp: tempRange, hours: hourRange })}
      </Typography>
      {isTwoStage && stage2 ? (
        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {t("testMasterSteps.stage2Summary", {
            tempMin: stage2.tempMin,
            tempMax: stage2.tempMax,
            hoursMin: stage2.incubationMinHours,
            hoursMax: stage2.incubationMaxHours
          })}
        </Typography>
      ) : isTwoStage ? (
        <MetaBadge label={t("testMasterSteps.transfer")} />
      ) : null}
      {hasRequired && <MetaBadge label={t("testMaster.workflowSteps.form.required")} />}
    </Stack>
  );
}

function OptionsCell({ step }: { step: WorkflowStepItem }) {
  const { t } = useTranslation("masterData");
  const isTwoStage = step.stepType === "PlateCount" && !!step.requiresIncubationTransfer;
  const needsConfig = stepNeedsConfiguration(step);
  const items = [
    isTwoStage && <MetaBadge key="2s" label={t("testMaster.workflowSteps.table.twoStage")} />,
    step.photoRequired && <MetaBadge key="ph" label={t("testMaster.workflowSteps.table.photoRequiredBadge")} />,
    step.isFinalStep && <MetaBadge key="fn" label={t("testMasterSteps.finalStep")} />,
    needsConfig && (
      <Tooltip key="nc" title={t("testMaster.workflowSteps.table.needsConfigurationTooltip")}>
        <span>
          <ToneBadge tone="inconclusive" shape="warning" label={t("testMaster.workflowSteps.table.needsConfiguration")} />
        </span>
      </Tooltip>
    )
  ].filter(Boolean);

  if (items.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        —
      </Typography>
    );
  }
  return (
    <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
      {items}
    </Stack>
  );
}

export function WorkflowStepsTable({
  steps,
  canManage = true,
  onMove,
  onEdit,
  onDuplicate,
  onDelete
}: WorkflowStepsTableProps) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));

  if (steps.length === 0) {
    return (
      <Typography variant="body2" sx={{ color: "text.secondary", mb: 1.5 }}>
        {t("testMaster.workflowSteps.table.empty")}
      </Typography>
    );
  }

  if (isPhone) {
    return (
      <Stack spacing={1.5} sx={{ mb: 1.5 }}>
        {steps.map((s, i) => {
          const isFirst = i === 0;
          const isLast = i === steps.length - 1;
          const moveUpLabel = t("testMasterSteps.actions.moveUpNamed", { name: s.stepName });
          const moveDownLabel = t("testMasterSteps.actions.moveDownNamed", { name: s.stepName });
          const duplicateLabel = t("testMasterSteps.actions.duplicateNamed", { name: s.stepName });
          const editLabel = t("testMasterSteps.actions.editNamed", { name: s.stepName });
          const deleteLabel = t("testMasterSteps.actions.deleteNamed", { name: s.stepName });
          return (
            <Paper key={s.id} variant="outlined" sx={{ p: 1.75 }}>
              <Stack spacing={1}>
                <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                    <Box component="span" sx={{ mr: 0.75 }}>{s.stepOrder}</Box>
                    <span>{s.stepName}</span>
                  </Typography>
                  <MetaBadge label={stepTypeReadableLabel(s.stepType, t)} />
                </Box>
                <Box component="dl" sx={{ m: 0, display: "grid", gridTemplateColumns: "92px minmax(0, 1fr)", columnGap: 1, rowGap: 0.75, fontSize: 13 }}>
                  <Box component="dt" sx={{ color: "text.secondary" }}>{t("testMasterSteps.phone.media")}</Box>
                  <Box component="dd" sx={{ m: 0, minWidth: 0, overflowWrap: "anywhere" }}><MediaAndIncubationCell step={s} /></Box>
                  <Box component="dt" sx={{ color: "text.secondary" }}>{t("testMasterSteps.phone.organism")}</Box>
                  <Box component="dd" sx={{ m: 0, minWidth: 0, overflowWrap: "anywhere" }}>
                    {s.targetOrganism?.name ? <em>{s.targetOrganism.name}</em> : "—"}
                  </Box>
                  <Box component="dt" sx={{ color: "text.secondary" }}>{t("testMasterSteps.phone.options")}</Box>
                  <Box component="dd" sx={{ m: 0, minWidth: 0 }}><OptionsCell step={s} /></Box>
                </Box>
                {canManage && (
                  <Stack direction="row" spacing={0.75} useFlexGap sx={{ pt: 0.5, alignItems: "center", flexWrap: "wrap" }}>
                    <IconButton size="small" disabled={isFirst} onClick={() => onMove(s.id, "up", i)} aria-label={moveUpLabel} sx={{ border: 1, borderColor: "divider", borderRadius: 1, minWidth: 44, minHeight: 44 }}>
                      <ArrowUpwardIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small" disabled={isLast} onClick={() => onMove(s.id, "down", i)} aria-label={moveDownLabel} sx={{ border: 1, borderColor: "divider", borderRadius: 1, minWidth: 44, minHeight: 44 }}>
                      <ArrowDownwardIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small" onClick={(e) => onDuplicate(s, e.currentTarget)} aria-label={duplicateLabel} sx={{ border: 1, borderColor: "divider", borderRadius: 1, minWidth: 44, minHeight: 44 }}>
                      <ContentCopyOutlinedIcon fontSize="small" />
                    </IconButton>
                    <Button variant="outlined" size="small" onClick={(e) => onEdit(s, i, e.currentTarget)} aria-label={editLabel} sx={{ textTransform: "none", minHeight: 44, flex: "1 1 76px" }}>
                      {t("testMasterSteps.actions.edit")}
                    </Button>
                    <Button variant="outlined" color="error" size="small" onClick={(e) => onDelete(s.id, e.currentTarget)} aria-label={deleteLabel} sx={{ textTransform: "none", minHeight: 44, flex: "1 1 76px" }}>
                      {t("testMasterSteps.actions.delete")}
                    </Button>
                  </Stack>
                )}
              </Stack>
            </Paper>
          );
        })}
      </Stack>
    );
  }

  return (
    <TableContainer component={Paper} variant="outlined" sx={{ mb: 1.5 }}>
      <Table size="small">
        <TableHead>
          <TableRow sx={tableHeadSx}>
            <TableCell>{t("testMasterSteps.columns.step")}</TableCell>
            <TableCell>{t("testMasterSteps.columns.type")}</TableCell>
            <TableCell>{t("testMasterSteps.columns.mediaAndIncubation")}</TableCell>
            <TableCell>{t("testMasterSteps.columns.targetOrganism")}</TableCell>
            <TableCell>{t("testMasterSteps.columns.statusOptions")}</TableCell>
            {canManage && <TableCell align="right">{t("testMasterSteps.columns.actions")}</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>
          {steps.map((s, i) => {
            const isFirst = i === 0;
            const isLast = i === steps.length - 1;
            const moveUpLabel = t("testMasterSteps.actions.moveUpNamed", { name: s.stepName });
            const moveDownLabel = t("testMasterSteps.actions.moveDownNamed", { name: s.stepName });
            const duplicateLabel = t("testMasterSteps.actions.duplicateNamed", { name: s.stepName });
            const editLabel = t("testMasterSteps.actions.editNamed", { name: s.stepName });
            const deleteLabel = t("testMasterSteps.actions.deleteNamed", { name: s.stepName });
            return (
              <TableRow key={s.id}>
                <TableCell sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                  <Box component="span" sx={{ mr: 0.75 }}>{s.stepOrder}</Box>
                  <span>{s.stepName}</span>
                </TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>
                  <MetaBadge label={stepTypeReadableLabel(s.stepType, t)} />
                </TableCell>
                <TableCell>
                  <MediaAndIncubationCell step={s} />
                </TableCell>
                <TableCell>
                  {s.targetOrganism?.name ? <em>{s.targetOrganism.name}</em> : <em>—</em>}
                </TableCell>
                <TableCell>
                  <OptionsCell step={s} />
                </TableCell>
                {canManage && (
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    <Stack direction="row" spacing={0.5} sx={{ justifyContent: "flex-end", alignItems: "center" }}>
                      <Tooltip title={moveUpLabel}>
                        <span>
                          <IconButton size="small" disabled={isFirst} onClick={() => onMove(s.id, "up", i)} aria-label={moveUpLabel} sx={{ border: 1, borderColor: "divider", borderRadius: 1 }}>
                            <ArrowUpwardIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                      <Tooltip title={moveDownLabel}>
                        <span>
                          <IconButton size="small" disabled={isLast} onClick={() => onMove(s.id, "down", i)} aria-label={moveDownLabel} sx={{ border: 1, borderColor: "divider", borderRadius: 1 }}>
                            <ArrowDownwardIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                      <Tooltip title={duplicateLabel}>
                        <IconButton size="small" onClick={(e) => onDuplicate(s, e.currentTarget)} aria-label={duplicateLabel} sx={{ border: 1, borderColor: "divider", borderRadius: 1 }}>
                          <ContentCopyOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Button size="small" variant="outlined" onClick={(e) => onEdit(s, i, e.currentTarget)} aria-label={editLabel} sx={{ textTransform: "none", minWidth: 0 }}>
                        {t("testMasterSteps.actions.edit")}
                      </Button>
                      <Button size="small" variant="outlined" color="error" onClick={(e) => onDelete(s.id, e.currentTarget)} aria-label={deleteLabel} sx={{ textTransform: "none", minWidth: 0 }}>
                        {t("testMasterSteps.actions.delete")}
                      </Button>
                    </Stack>
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
