import { useEffect, useRef, useState } from "react";
import { Trans } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";
import axios from "axios";
import {
  Alert,
  Button,
  InputAdornment,
  Link as MuiLink,
  MenuItem,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { toast } from "sonner";
import { useTranslation } from "../../../i18n";
import { FormDialog } from "../../../components/lab";
import { DraftGuard } from "../../../components/DraftGuard";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import { APP_ROUTES } from "../../../routes/routes";
import { mergeReloadedFields } from "../conflictMerge";
import { getErrorMessage } from "../../../utils/errorMessage";
import { errorsByField } from "../../../utils/fieldErrors";
import { formatRoleName } from "../../../utils/userDisplay";
import {
  type EscalationNotifyRole,
  type EscalationRuleDto,
  type EscalationTrigger,
  NOTIFY_ROLE_OPTIONS,
  TRIGGER_OPTIONS,
  escalationRulesService
} from "./services/escalationRulesService";

export interface EscalationRuleDialogProps {
  open: boolean;
  mode: "create" | "replace";
  sectionId: number;
  sectionName: string;
  existingRule?: EscalationRuleDto | null;
  onClose: () => void;
  onSaved: () => void;
  onRuleInactive?: () => void;
}

const MIN_HOURS = 1;
const MAX_HOURS = 999;

interface RuleFormState {
  trigger: EscalationTrigger;
  thresholdInput: string;
  notifyRole: EscalationNotifyRole;
}

export function EscalationRuleDialog({
  open,
  mode,
  sectionId,
  sectionName,
  existingRule = null,
  onClose,
  onSaved,
  onRuleInactive
}: EscalationRuleDialogProps) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const [form, setForm] = useState<RuleFormState>({
    trigger: "ReviewWaiting",
    thresholdInput: "8",
    notifyRole: "SectionHead"
  });
  const [currentRule, setCurrentRule] = useState<EscalationRuleDto | null>(existingRule);
  const [saving, setSaving] = useState(false);
  // The window cannot be closed while a reload runs, so a late answer never lands in another rule's form.
  const [reloading, setReloading] = useState(false);
  const formRef = useRef(form);
  formRef.current = form;
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloadedNote, setReloadedNote] = useState(false);
  const [fieldConflicts, setFieldConflicts] = useState<Partial<Record<keyof RuleFormState, string>>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const initialSnapshotRef = useRef<string>("");
  const wasOpenRef = useRef(false);
  const lastIdRef = useRef<number | null>(null);
  const reloadAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => reloadAbortRef.current?.abort(), []);

  useEffect(() => {
    const ruleId = existingRule?.id ?? null;
    const justOpened = open && !wasOpenRef.current;
    const switchedRule = open && ruleId !== lastIdRef.current;
    wasOpenRef.current = open;
    lastIdRef.current = ruleId;

    if (!justOpened && !switchedRule) return;

    const next: RuleFormState =
      mode === "replace" && existingRule
        ? {
            trigger: existingRule.trigger,
            thresholdInput: String(existingRule.thresholdWorkingHours),
            notifyRole: existingRule.notifyRoleType
          }
        : {
            trigger: "ReviewWaiting",
            thresholdInput: "8",
            notifyRole: "SectionHead"
          };
    setForm(next);
    setCurrentRule(existingRule);
    initialSnapshotRef.current = JSON.stringify(next);
    setFormError(null);
    setConflict(false);
    setReloadedNote(false);
    setFieldConflicts({});
    setFieldErrors({});
  }, [open, mode, existingRule]);

  const ruleInactive = mode === "replace" && currentRule !== null && (!currentRule.isActive || currentRule.retiredAt !== null);
  const isDirty = open && !ruleInactive && JSON.stringify(form) !== initialSnapshotRef.current;
  const guard = useDiscardGuard(isDirty, onClose);

  const handleReloadLatest = async () => {
    if (!currentRule) return;
    reloadAbortRef.current?.abort();
    const controller = new AbortController();
    reloadAbortRef.current = controller;
    setReloading(true);
    try {
      const list = await escalationRulesService.list({ sectionId, includeRetired: true }, controller.signal);
      if (controller.signal.aborted) return;
      const fresh = list.find((r) => r.id === currentRule.id);
      if (!fresh) {
        setFormError(t("escalation.ruleDialog.ruleMissing"));
        onRuleInactive?.();
        return;
      }
      if (!fresh.isActive || fresh.retiredAt !== null) {
        setFormError(t("escalation.ruleDialog.ruleNoLongerActive"));
        setCurrentRule(fresh);
        setConflict(false);
        setFieldConflicts({});
        onRuleInactive?.();
        return;
      }
      const before = JSON.parse(initialSnapshotRef.current) as RuleFormState;
      const freshForm: RuleFormState = {
        trigger: fresh.trigger,
        thresholdInput: String(fresh.thresholdWorkingHours),
        notifyRole: fresh.notifyRoleType
      };
      const { merged, conflicts } = mergeReloadedFields(formRef.current, before, freshForm, ["thresholdInput", "notifyRole"]);
      const nextConflicts: Partial<Record<keyof RuleFormState, string>> = {};
      for (const c of conflicts) {
        const valueText =
          c.field === "notifyRole"
            ? formatRoleName(String(c.savedValue), undefined, t)
            : String(c.savedValue);
        nextConflicts[c.field] = t("escalation.ruleDialog.savedByOther", { value: valueText });
      }
      setForm(merged);
      setFieldConflicts(nextConflicts);
      initialSnapshotRef.current = JSON.stringify(freshForm);
      setCurrentRule(fresh);
      setConflict(false);
      setFormError(null);
      setReloadedNote(true);
    } catch (err: unknown) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      setFormError(getErrorMessage(err, t("escalation.rules.rulesLoadError")));
    } finally {
      if (!controller.signal.aborted) setReloading(false);
    }
  };

  const handleSubmit = async () => {
    if (saving || conflict) return;

    const trimmed = form.thresholdInput.trim();
    const parsedHours = trimmed.length > 0 ? Number(trimmed) : Number.NaN;
    const nextFieldErrors: Record<string, string> = {};

    if (!Number.isFinite(parsedHours) || parsedHours < MIN_HOURS || parsedHours > MAX_HOURS) {
      nextFieldErrors.thresholdWorkingHours = t("escalation.ruleDialog.thresholdRange");
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setFormError(null);
      return;
    }

    setSaving(true);
    setFormError(null);
    setConflict(false);
    setReloadedNote(false);
    setFieldConflicts({});
    setFieldErrors({});

    try {
      if (mode === "replace" && currentRule) {
        await escalationRulesService.replace(
          currentRule.id,
          {
            thresholdWorkingHours: parsedHours,
            notifyRoleType: form.notifyRole
          },
          currentRule.version
        );
        toast.success(t("escalation.ruleDialog.replaced"));
      } else {
        await escalationRulesService.create({
          sectionId,
          trigger: form.trigger,
          thresholdWorkingHours: parsedHours,
          notifyRoleType: form.notifyRole
        });
        toast.success(t("escalation.ruleDialog.created"));
      }
      onSaved();
    } catch (err: unknown) {
      if (mode === "replace" && axios.isAxiosError(err) && err.response?.status === 409) {
        setConflict(true);
        toast.error(t("escalation.ruleDialog.conflictTitle"));
      } else {
        const byField = errorsByField(err);
        setFieldErrors(byField);
        const message = getErrorMessage(err, t("escalation.ruleDialog.saveError"));
        if (Object.keys(byField).length === 0) {
          setFormError(message);
        }
        toast.error(message);
      }
    } finally {
      setSaving(false);
    }
  };

  const title = mode === "replace" ? t("escalation.ruleDialog.titleReplace") : t("escalation.ruleDialog.titleAdd");

  return (
    <>
      <DraftGuard dirty={isDirty} />
      <FormDialog
        open={open}
        title={title}
        onClose={guard.requestClose}
        onSubmit={() => void handleSubmit()}
        submitLabel={
          saving
            ? t("escalation.ruleDialog.saving")
            : mode === "replace"
              ? t("escalation.ruleDialog.replaceRule")
              : t("escalation.ruleDialog.createRule")
        }
        submitDisabled={conflict || ruleInactive}
        submitting={saving || reloading}
        error={formError}
      >
        <Typography variant="body2" color="text.secondary">
          <Trans
            i18nKey="escalation.ruleDialog.sectionLine"
            ns="labConfig"
            values={{ name: sectionName }}
            components={{ bold: <strong /> }}
          />
        </Typography>

        {mode === "replace" && (
          <Alert severity="info">
            {t("escalation.ruleDialog.replaceNote")}
          </Alert>
        )}

        {conflict && (
          <Alert
            severity="warning"
            icon={<WarningAmberIcon fontSize="small" />}
            role="alert"
            sx={{
              bgcolor: theme.custom.status.inconclusive.bg,
              color: theme.custom.status.inconclusive.text,
              border: `1px solid ${theme.custom.status.inconclusive.border}`
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {t("escalation.ruleDialog.conflictTitle")}
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {t("escalation.ruleDialog.conflictDesc")}
            </Typography>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              disabled={reloading}
              onClick={() => void handleReloadLatest()}
              sx={{ mt: 1, minHeight: { xs: 44, sm: 0 }, borderColor: theme.custom.status.inconclusive.border, fontWeight: 600 }}
            >
              {t("escalation.ruleDialog.reloadLatest")}
            </Button>
          </Alert>
        )}

        {reloadedNote && (
          <Alert severity={Object.keys(fieldConflicts).length > 0 ? "warning" : "info"} role="status">
            {Object.keys(fieldConflicts).length > 0
              ? t("escalation.ruleDialog.reloadedConflictNote")
              : t("escalation.ruleDialog.reloadedNote")}
          </Alert>
        )}

        <TextField
          select
          size="small"
          label={t("escalation.ruleDialog.trigger")}
          value={form.trigger}
          disabled={mode === "replace" || saving}
          error={Boolean(fieldErrors.trigger)}
          helperText={fieldErrors.trigger}
          onChange={(e) => {
            setForm((prev) => ({ ...prev, trigger: e.target.value as EscalationTrigger }));
            setFieldErrors((prev) => ({ ...prev, trigger: "" }));
          }}
          fullWidth
        >
          {TRIGGER_OPTIONS.map((opt) => (
            <MenuItem key={opt.value} value={opt.value}>
              {t(`escalation.triggers.${opt.value}`, { defaultValue: opt.label })}
            </MenuItem>
          ))}
        </TextField>

        <TextField
          size="small"
          label={t("escalation.ruleDialog.threshold")}
          type="number"
          value={form.thresholdInput}
          disabled={saving}
          error={Boolean(fieldErrors.thresholdWorkingHours)}
          helperText={
            fieldErrors.thresholdWorkingHours || fieldConflicts.thresholdInput || (
              <Trans
                i18nKey="escalation.ruleDialog.thresholdHelper"
                ns="labConfig"
                components={{ lnk: <MuiLink component={RouterLink} to={APP_ROUTES.WORKING_HOURS} underline="hover">{null}</MuiLink> }}
              />
            )
          }
          onChange={(e) => {
            setForm((prev) => ({ ...prev, thresholdInput: e.target.value }));
            setFieldErrors((prev) => ({ ...prev, thresholdWorkingHours: "" }));
          }}
          slotProps={{
            htmlInput: { min: MIN_HOURS, max: MAX_HOURS, step: "any" },
            input: {
              endAdornment: <InputAdornment position="end">{t("escalation.ruleDialog.workingHours")}</InputAdornment>
            }
          }}
          fullWidth
        />

        <TextField
          select
          size="small"
          label={t("escalation.ruleDialog.notifyRole")}
          value={form.notifyRole}
          disabled={saving}
          error={Boolean(fieldErrors.notifyRole || fieldErrors.notifyRoleType)}
          helperText={fieldErrors.notifyRole || fieldErrors.notifyRoleType || fieldConflicts.notifyRole}
          onChange={(e) => {
            setForm((prev) => ({ ...prev, notifyRole: e.target.value as EscalationNotifyRole }));
            setFieldErrors((prev) => ({ ...prev, notifyRole: "", notifyRoleType: "" }));
          }}
          fullWidth
        >
          {NOTIFY_ROLE_OPTIONS.map((roleValue) => (
            <MenuItem key={roleValue} value={roleValue}>
              {formatRoleName(roleValue, undefined, t)}
            </MenuItem>
          ))}
        </TextField>
      </FormDialog>
      {guard.confirmation}
    </>
  );
}
