import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trans } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";
import axios from "axios";
import AddOutlinedIcon from "@mui/icons-material/AddOutlined";
import {
  Alert,
  Box,
  Button,
  FormControl,
  InputLabel,
  Link as MuiLink,
  MenuItem,
  Paper,
  Select,
  Skeleton,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import { toast } from "sonner";
import { i18n, useTranslation } from "../../../i18n";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { LabPage, RegisterTable } from "../../../components/lab";
import type { RegisterColumn } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { StatusBadge } from "../../../components/StatusBadge";
import { useOptionalAuth } from "../../../contexts/AuthContext";
import { APP_ROUTES, PERMISSIONS } from "../../../routes/routes";
import { type LaboratorySection, getMySections } from "../../../services/laboratorySectionService";
import { getErrorMessage } from "../../../utils/errorMessage";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { formatRoleName } from "../../../utils/userDisplay";
import { EscalationRuleDialog } from "./EscalationRuleDialog";
import {
  type EscalationRuleDto,
  type EscalationTrigger,
  escalationRulesService
} from "./services/escalationRulesService";
import { type WorkingHoursDto, workingHoursService } from "./services/workingHoursService";

type StatusTab = "ALL" | "ACTIVE" | "RETIRED";

export function EscalationRulesPage() {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const auth = useOptionalAuth();
  const canSeeHistory = auth?.permissions.includes(PERMISSIONS.AUDIT_VIEW) ?? false;

  const triggerLabel = (trigger: EscalationTrigger) =>
    t(`escalation.triggers.${trigger}`, { defaultValue: trigger });

  const [sections, setSections] = useState<LaboratorySection[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<number | null>(null);
  const [workingHours, setWorkingHours] = useState<WorkingHoursDto | null>(null);
  const [bootstrapLoading, setBootstrapLoading] = useState(true);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [bootstrapReloadToken, setBootstrapReloadToken] = useState(0);

  const [statusTab, setStatusTab] = useState<StatusTab>("ACTIVE");
  const [rules, setRules] = useState<EscalationRuleDto[] | null>(null);
  const [rulesLoading, setRulesLoading] = useState(false);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [rulesReloadToken, setRulesReloadToken] = useState(0);

  const [dialogMode, setDialogMode] = useState<"create" | "replace" | null>(null);
  const [editingRule, setEditingRule] = useState<EscalationRuleDto | null>(null);
  const [retireTarget, setRetireTarget] = useState<EscalationRuleDto | null>(null);
  const [retiring, setRetiring] = useState(false);
  const [historyFor, setHistoryFor] = useState<EscalationRuleDto | null>(null);

  // After a confirmed action the row may leave the tab; focus then goes to the selected status tab.
  const statusTabsRef = useRef<HTMLDivElement | null>(null);
  const focusTabsRef = useRef(false);
  const focusTabsIfDone = () => {
    if (!focusTabsRef.current) return;
    focusTabsRef.current = false;
    statusTabsRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  };

  const loadBootstrap = useCallback((signal: AbortSignal) => {
    setBootstrapLoading(true);
    setBootstrapError(null);

    Promise.all([getMySections(signal), workingHoursService.get(signal)])
      .then(([loadedSections, loadedHours]) => {
        if (signal.aborted) return;
        setSections(loadedSections);
        setWorkingHours(loadedHours);
        setSelectedSectionId((prev) => {
          if (prev !== null && loadedSections.some((s) => s.sectionId === prev)) {
            return prev;
          }
          return loadedSections.length > 0 ? loadedSections[0].sectionId : null;
        });
        setBootstrapLoading(false);
      })
      .catch((err: unknown) => {
        if (signal.aborted || axios.isCancel(err)) return;
        const message = getErrorMessage(err, i18n.t("escalation.rules.loadError", { ns: "labConfig" }));
        setBootstrapError(message);
        setBootstrapLoading(false);
        toast.error(message);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadBootstrap(controller.signal);
    return () => controller.abort();
  }, [loadBootstrap, bootstrapReloadToken]);

  useEffect(() => {
    if (bootstrapLoading || bootstrapError || selectedSectionId === null) {
      setRules(null);
      setRulesLoading(false);
      setRulesError(null);
      return;
    }

    const controller = new AbortController();
    setRulesLoading(true);
    setRulesError(null);

    escalationRulesService
      .list({ sectionId: selectedSectionId, includeRetired: true }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setRules(data);
        setRulesLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        const message = getErrorMessage(err, i18n.t("escalation.rules.rulesLoadError", { ns: "labConfig" }));
        setRulesError(message);
        setRulesLoading(false);
        toast.error(message);
      });

    return () => controller.abort();
  }, [bootstrapLoading, bootstrapError, selectedSectionId, rulesReloadToken]);

  const selectedSection = useMemo(
    () => sections.find((s) => s.sectionId === selectedSectionId) ?? null,
    [sections, selectedSectionId]
  );

  const replacedRuleIds = useMemo(() => {
    const set = new Set<number>();
    for (const rule of rules ?? []) {
      if (rule.replacesRuleId !== null) {
        set.add(rule.replacesRuleId);
      }
    }
    return set;
  }, [rules]);

  const counts = useMemo(() => {
    const list = rules ?? [];
    const active = list.filter((r) => r.isActive && r.retiredAt === null).length;
    return { all: list.length, active, retired: list.length - active };
  }, [rules]);

  const visibleRules = useMemo(() => {
    if (!rules) return [];
    return rules.filter((rule) => {
      const isActive = rule.isActive && rule.retiredAt === null;
      if (statusTab === "ACTIVE") return isActive;
      if (statusTab === "RETIRED") return !isActive;
      return true;
    });
  }, [rules, statusTab]);

  const workingHoursConfigured = workingHours?.isConfigured ?? false;

  const handleConfirmRetire = async () => {
    if (!retireTarget || retiring) return;
    setRetiring(true);
    try {
      await escalationRulesService.retire(retireTarget.id, retireTarget.version);
      toast.success(t("escalation.rules.retired"));
      focusTabsRef.current = true;
      setRetireTarget(null);
      setRulesReloadToken((n) => n + 1);
    } catch (err: unknown) {
      const message =
        axios.isAxiosError(err) && err.response?.status === 409
          ? t("escalation.rules.retireConflict")
          : getErrorMessage(err, t("escalation.rules.retireError"));
      toast.error(message);
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        focusTabsRef.current = true;
        setRetireTarget(null);
        setRulesReloadToken((n) => n + 1);
      }
    } finally {
      setRetiring(false);
    }
  };

  const sectionSelect =
    sections.length > 1 ? (
      <FormControl size="small" sx={{ minWidth: { xs: 150, sm: 220 } }}>
        <InputLabel id="escalation-section-label">{t("escalation.rules.section")}</InputLabel>
        <Select
          labelId="escalation-section-label"
          label={t("escalation.rules.section")}
          value={selectedSectionId ?? ""}
          onChange={(e) => {
            // Never leave the previous section's rules on screen while, or after, the next ones fail to load.
            setRules(null);
            setSelectedSectionId(Number(e.target.value));
          }}
        >
          {sections.map((section) => (
            <MenuItem key={section.sectionId} value={section.sectionId}>
              {section.sectionName}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    ) : undefined;

  const statusTabs = !bootstrapLoading && !bootstrapError && sections.length > 0 && !(rulesError && !rules) && (
    rulesLoading && !rules ? (
      <Skeleton variant="rounded" height={36} sx={{ maxWidth: 320 }} />
    ) : (
      <Box sx={{ overflowX: "auto", maxWidth: "100%" }}>
        <ToggleButtonGroup
          ref={statusTabsRef}
          size="small"
          exclusive
          value={statusTab}
          aria-label={t("escalation.rules.statusFilterAria")}
          onChange={(_, next: StatusTab | null) => {
            if (next) setStatusTab(next);
          }}
          sx={{
            bgcolor: "background.paper",
            "& .MuiToggleButton-root.Mui-selected": { fontWeight: 700, color: "primary.main" }
          }}
        >
          <ToggleButton value="ALL" sx={{ textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: 36 }, px: 1.75 }}>
            {t("escalation.rules.tabs.all")}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>
              {counts.all}
            </Box>
          </ToggleButton>
          <ToggleButton value="ACTIVE" sx={{ textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: 36 }, px: 1.75 }}>
            {t("escalation.rules.tabs.active")}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>
              {counts.active}
            </Box>
          </ToggleButton>
          <ToggleButton value="RETIRED" sx={{ textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: 36 }, px: 1.75 }}>
            {t("escalation.rules.tabs.retired")}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>
              {counts.retired}
            </Box>
          </ToggleButton>
        </ToggleButtonGroup>
      </Box>
    )
  );

  const renderStatus = (rule: EscalationRuleDto) => {
    const isActive = rule.isActive && rule.retiredAt === null;
    if (isActive) return <StatusBadge status="Active" label={t("escalation.rules.statusActive")} />;
    if (replacedRuleIds.has(rule.id)) {
      return <StatusBadge status="Inactive" label={t("escalation.rules.statusReplaced")} />;
    }
    return <StatusBadge status="Inactive" label={t("escalation.rules.statusRetired")} />;
  };

  const renderMetaDate = (rule: EscalationRuleDto) =>
    rule.retiredAt
      ? rule.retiredByName
        ? t("escalation.rules.retiredOnBy", {
            date: formatDateTimeWithTimeZone(rule.retiredAt),
            name: rule.retiredByName
          })
        : t("escalation.rules.retiredOn", { date: formatDateTimeWithTimeZone(rule.retiredAt) })
      : t("escalation.rules.addedOn", { date: formatDateTimeWithTimeZone(rule.createdAt) });

  const isActiveRule = (rule: EscalationRuleDto) => rule.isActive && rule.retiredAt === null;

  const tableColumns: RegisterColumn<EscalationRuleDto>[] = [
    {
      key: "status",
      label: t("escalation.rules.columns.status"),
      sortable: true,
      width: "1%",
      nowrap: true,
      sortValue: (rule) => (isActiveRule(rule) ? 0 : replacedRuleIds.has(rule.id) ? 1 : 2),
      render: renderStatus
    },
    {
      key: "trigger",
      label: t("escalation.rules.columns.trigger"),
      sortable: true,
      sortValue: (rule) => triggerLabel(rule.trigger),
      render: (rule) => (
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{triggerLabel(rule.trigger)}</Typography>
          {rule.replacesRuleId !== null && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {t("escalation.rules.replacesEarlier")}
            </Typography>
          )}
        </Box>
      )
    },
    {
      key: "thresholdWorkingHours",
      label: t("escalation.rules.columns.threshold"),
      sortable: true,
      nowrap: true,
      render: (rule) => (
        <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {t("escalation.rules.thresholdValue", { hours: rule.thresholdWorkingHours })}
        </Box>
      )
    },
    {
      key: "notifyRoleType",
      label: t("escalation.rules.columns.notifyRole"),
      sortable: true,
      sortValue: (rule) => formatRoleName(rule.notifyRoleType, undefined, t),
      render: (rule) => formatRoleName(rule.notifyRoleType, undefined, t)
    },
    {
      key: "recorded",
      label: t("escalation.rules.columns.history"),
      sortable: true,
      sortValue: (rule) => rule.retiredAt ?? rule.createdAt,
      render: (rule) => (
        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {renderMetaDate(rule)}
        </Typography>
      )
    }
  ];

  const addButton =
    selectedSection && workingHoursConfigured ? (
      <Button
        variant="contained"
        startIcon={<AddOutlinedIcon />}
        fullWidth={isPhone}
        onClick={() => {
          setEditingRule(null);
          setDialogMode("create");
        }}
        sx={{ whiteSpace: "nowrap" }}
      >
        {t("escalation.rules.addRule")}
      </Button>
    ) : null;

  return (
    <LabPage
      title={t("escalation.rules.title")}
      subtitle={t("escalation.rules.subtitle")}
      titleAside={sectionSelect}
      actions={addButton}
      kpis={statusTabs}
    >
      {bootstrapLoading && (
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }} role="status" aria-live="polite">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {t("escalation.rules.loadingConfig")}
          </Typography>
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={38} sx={{ mb: 1, borderRadius: 1 }} />
          ))}
        </Paper>
      )}

      {!bootstrapLoading && bootstrapError && (
        <LoadErrorAlert
          message={bootstrapError}
          onRetry={() => setBootstrapReloadToken((n) => n + 1)}
        />
      )}

      {!bootstrapLoading && !bootstrapError && sections.length === 0 && (
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
          <Alert severity="info">
            {t("escalation.rules.noSections")}
          </Alert>
        </Paper>
      )}

      {!bootstrapLoading && !bootstrapError && sections.length > 0 && (
        <Stack spacing={2}>
          {!workingHoursConfigured && (
            <Alert severity="warning" role="alert">
              <Trans
                i18nKey="escalation.rules.workingHoursFirst"
                ns="labConfig"
                components={{ lnk: <MuiLink component={RouterLink} to={APP_ROUTES.WORKING_HOURS} underline="hover">{null}</MuiLink> }}
              />
            </Alert>
          )}

          {rulesError && (
            <LoadErrorAlert
              message={rulesError}
              onRetry={() => setRulesReloadToken((n) => n + 1)}
            />
          )}

          {!(rulesError && !rules) && (
            <RegisterTable
              label={t("escalation.rules.tableAria")}
              columns={tableColumns}
              rows={visibleRules}
              getRowId={(rule) => rule.id}
              loading={!rules}
              rowActionsLabel={(rule) =>
                t("escalation.rules.rowActionsLabel", {
                  trigger: triggerLabel(rule.trigger),
                  hours: rule.thresholdWorkingHours,
                  role: formatRoleName(rule.notifyRoleType, undefined, t)
                })
              }
              rowActions={(rule) => [
                ...(isActiveRule(rule)
                  ? [{
                      label: t("escalation.rules.edit"),
                      disabled: !workingHoursConfigured,
                      onClick: () => {
                        setEditingRule(rule);
                        setDialogMode("replace");
                      }
                    }]
                  : []),
                ...(canSeeHistory
                  ? [{ label: t("escalation.rules.historyAction"), onClick: () => setHistoryFor(rule) }]
                  : []),
                ...(isActiveRule(rule)
                  ? [{ label: t("escalation.rules.retire"), danger: true, onClick: () => setRetireTarget(rule) }]
                  : [])
              ]}
              empty={{
                title:
                  statusTab === "ACTIVE"
                    ? t("escalation.rules.emptyActive")
                    : statusTab === "RETIRED"
                      ? t("escalation.rules.emptyRetired")
                      : t("escalation.rules.emptyAll"),
                action: statusTab !== "RETIRED" ? addButton ?? undefined : undefined
              }}
            />
          )}
        </Stack>
      )}

      {selectedSection && (
        <EscalationRuleDialog
          open={dialogMode !== null}
          mode={dialogMode ?? "create"}
          sectionId={selectedSection.sectionId}
          sectionName={selectedSection.sectionName}
          existingRule={editingRule}
          onClose={() => {
            setDialogMode(null);
            setEditingRule(null);
          }}
          onSaved={() => {
            setDialogMode(null);
            setEditingRule(null);
            setRulesReloadToken((n) => n + 1);
          }}
          onRuleInactive={() => setRulesReloadToken((n) => n + 1)}
        />
      )}

      <ConfirmationDialog
        destructive
        open={retireTarget !== null}
        title={t("escalation.rules.retireTitle")}
        confirmText={t("escalation.rules.retireConfirmText")}
        cancelText={t("escalation.rules.cancel")}
        loading={retiring}
        message={
          retireTarget
            ? t("escalation.rules.retireMessage", {
                trigger: triggerLabel(retireTarget.trigger),
                hours: retireTarget.thresholdWorkingHours,
                role: formatRoleName(retireTarget.notifyRoleType, undefined, t)
              })
            : ""
        }
        onCancel={() => {
          if (!retiring) setRetireTarget(null);
        }}
        onClosed={focusTabsIfDone}
        onConfirm={() => void handleConfirmRetire()}
      />

      <AuditHistoryDialog
        open={historyFor != null}
        onClose={() => setHistoryFor(null)}
        entityName="EscalationRule"
        entityId={historyFor?.id ?? null}
        recordName={historyFor ? triggerLabel(historyFor.trigger) : undefined}
      />
    </LabPage>
  );
}
