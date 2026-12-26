import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Paper, TextField, Button, Stack, Typography, Alert, Box, Stepper, Step, StepLabel,
  RadioGroup, FormControlLabel, Radio, Select, MenuItem, Divider
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { PageHeader } from "../../components/PageHeader";
import { DraftGuard } from "../../components/DraftGuard";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../components/SignatureDialog";
import { RoleService, RoleRecord, PermissionRecord, SodRules } from "./services/RoleService";
import { PermissionMatrix } from "./components/PermissionMatrix";
import { useLoadFailures } from "../../hooks/useLoadFailures";
import { Role as RoleType } from "../../contexts/AuthContext";
import { LoadErrorAlert, LoadFailuresAlert } from "../../components/LoadErrorAlert";
import { formatRoleName } from "../../utils/userDisplay";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { Trans } from "react-i18next";
import { Ltr } from "../../components/Ltr";
import { useTranslation } from "../../i18n";

const BASE_TYPES: RoleType[] = ["SystemAdministrator", "SectionHead", "Reviewer", "Analyst", "QcManager", "Qa", "RdManager"];
const STEP_KEYS = ["name", "baseType", "permissions", "review"] as const;

export function CreateRolePage() {
  const { t } = useTranslation("roles");
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  useBreadcrumb(t("create.breadcrumb"));

  const [existingRoles, setExistingRoles] = useState<RoleRecord[]>([]);
  const [allPermissions, setAllPermissions] = useState<PermissionRecord[]>([]);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [baseType, setBaseType] = useState<RoleType>("Analyst");
  const [checkedCodes, setCheckedCodes] = useState<Set<string>>(new Set());
  const [cloneFromRoleId, setCloneFromRoleId] = useState<number | "">("");

  const [sodRules, setSodRules] = useState<SodRules | null>(null);
  const [qaForbiddenCodes, setQaForbiddenCodes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [reason, setReason] = useState("");
  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(signing ? "RolePermissionsChanged" : null);
  // Kept so a refused password can be retried without creating the role twice.
  const [createdId, setCreatedId] = useState<number | null>(null);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [permissionsLoadError, setPermissionsLoadError] = useState<
    | { kind: "base"; type: RoleType; roleName: string }
    | { kind: "clone"; roleId: number; roleName: string }
    | null
  >(null);
  const [loadingPermissionsRole, setLoadingPermissionsRole] = useState<string | null>(null);
  const permissionsLoading = loadingPermissionsRole !== null;
  const permissionsLoadRequest = useRef(0);
  const qaForbiddenCodesRef = useRef<string[]>([]);
  qaForbiddenCodesRef.current = qaForbiddenCodes;

  const { failed: failedLists, fail } = useLoadFailures();

  const [rolesFailed, setRolesFailed] = useState(false);
  const loadRoles = useCallback(() => {
    setRolesFailed(false);
    RoleService.getAll().then(setExistingRoles).catch(() => setRolesFailed(true));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadRoles();
    RoleService.getAllPermissions().then(setAllPermissions).catch(fail("the permission list"));
    RoleService.getSodRules().then(setSodRules).catch(fail("the segregation-of-duties rules"));
    RoleService.getQaForbiddenCodes(controller.signal)
      .then((codes) => { if (!controller.signal.aborted) setQaForbiddenCodes(codes); })
      .catch(() => { if (!controller.signal.aborted) fail("the QA-restricted permissions")(); });
    return () => controller.abort();
  }, [fail, loadRoles]);

  const qaForbiddenSet = useMemo(
    () => ((baseType === "Qa" || baseType === "RdManager") ? new Set(qaForbiddenCodes) : undefined),
    [baseType, qaForbiddenCodes]
  );

  // Strip any forbidden permission if the QA forbidden list finishes loading after Qa was chosen.
  useEffect(() => {
    if (!qaForbiddenSet || qaForbiddenSet.size === 0) return;
    setCheckedCodes((prev) => {
      const hasForbidden = Array.from(prev).some((c) => qaForbiddenSet.has(c));
      if (!hasForbidden) return prev;
      return new Set(Array.from(prev).filter((c) => !qaForbiddenSet.has(c)));
    });
  }, [qaForbiddenSet]);

  const withoutQaForbidden = (codes: string[], type: RoleType): string[] => {
    const currentForbidden = qaForbiddenCodesRef.current;
    if ((type !== "Qa" && type !== "RdManager") || currentForbidden.length === 0) return codes;
    const forbidden = new Set(currentForbidden);
    return codes.filter((c) => !forbidden.has(c));
  };

  // Default-check the selected base type's current grants whenever it
  // changes, fetched live rather than hardcoded so this never drifts
  // from what the base role actually holds.
  const applyBaseTypeDefaults = async (type: RoleType) => {
    const baseRole = existingRoles.find((r) => r.isSystemRole && r.type === type);
    const request = ++permissionsLoadRequest.current;
    setPermissionsLoadError(null);
    if (!baseRole) {
      setLoadingPermissionsRole(null);
      return;
    }
    const roleName = formatRoleName(type, undefined, t);
    setLoadingPermissionsRole(roleName);
    try {
      const detail = await RoleService.getById(baseRole.id);
      if (request !== permissionsLoadRequest.current) return;
      setCheckedCodes(new Set(withoutQaForbidden(detail.permissionCodes, type)));
      setLoadingPermissionsRole(null);
    } catch {
      if (request !== permissionsLoadRequest.current) return;
      setPermissionsLoadError({ kind: "base", type, roleName });
      setLoadingPermissionsRole(null);
    }
  };

  const handleBaseTypeChange = (type: RoleType) => {
    setBaseType(type);
    setCloneFromRoleId("");
    if ((type === "Qa" || type === "RdManager") && qaForbiddenCodes.length > 0) {
      const forbidden = new Set(qaForbiddenCodes);
      setCheckedCodes((prev) => new Set(Array.from(prev).filter((c) => !forbidden.has(c))));
    }
    void applyBaseTypeDefaults(type);
  };

  const handleCloneFrom = async (rawValue: string | number) => {
    const request = ++permissionsLoadRequest.current;
    setPermissionsLoadError(null);
    if (rawValue === "" || rawValue === 0) {
      setCloneFromRoleId("");
      setLoadingPermissionsRole(null);
      return;
    }
    const roleId = Number(rawValue);
    setCloneFromRoleId(roleId);
    const roleName = existingRoles.find((r) => r.id === roleId)?.name ?? String(roleId);
    setLoadingPermissionsRole(roleName);
    try {
      const detail = await RoleService.getById(roleId);
      if (request !== permissionsLoadRequest.current) return;
      setCheckedCodes(new Set(withoutQaForbidden(detail.permissionCodes, baseType)));
      setLoadingPermissionsRole(null);
    } catch {
      if (request !== permissionsLoadRequest.current) return;
      setCloneFromRoleId("");
      setPermissionsLoadError({ kind: "clone", roleId, roleName });
      setLoadingPermissionsRole(null);
    }
  };

  const handleToggle = (code: string, checked: boolean) => {
    if (permissionsLoading || qaForbiddenSet?.has(code)) return;
    setCheckedCodes((prev) => {
      const next = new Set(prev);
      if (checked) next.add(code); else next.delete(code);
      return next;
    });
  };

  const canAdvanceFromStep = (s: number) => {
    if (s === 0) return name.trim().length > 0;
    return true;
  };

  // The permission grant is electronically signed, so creating opens the signature step.
  const handleSubmit = () => {
    if (permissionsLoading) return;
    if (!reason.trim()) {
      setError(t("create.reasonRequired"));
      return;
    }
    setError(null);
    setSigning(true);
  };

  // Errors are thrown back to the signature dialog, which shows them and stays open.
  const confirmSignature = async (password: string) => {
    setSubmitting(true);
    try {
      let id = createdId;
      if (id === null) {
        const created = await RoleService.create(name, description || null, baseType, reason.trim());
        id = created.id;
        setCreatedId(id);
      }
      const codesToSave = withoutQaForbidden(Array.from(checkedCodes), baseType);
      await RoleService.updatePermissions(id, codesToSave, reason.trim(), password);
      setSigning(false);
      setSavedId(id);
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (savedId !== null) navigate(`/roles/${savedId}`);
  }, [savedId, navigate]);

  const dirty = savedId === null && (name !== "" || description !== "" || reason !== "" || checkedCodes.size > 0);

  return (
    <>
      <Button startIcon={<ArrowBackIcon />} onClick={() => navigate("/roles")} sx={{ mb: 1 }}>
        {t("common.backToRoles")}
      </Button>
      <PageHeader title={t("create.title")} subtitle={t("create.subtitle")} />

      <Stepper activeStep={step} sx={{ mb: 3 }}>
        {STEP_KEYS.map((key) => <Step key={key}><StepLabel>{t(`create.steps.${key}`)}</StepLabel></Step>)}
      </Stepper>

      {rolesFailed && <LoadErrorAlert message={t("create.rolesLoadError")} onRetry={loadRoles} sx={{ mb: 2 }} />}
      <LoadFailuresAlert failed={failedLists} retryHint={t("common.retryHint")} sx={{ mb: 2 }} />
      {loadingPermissionsRole && (
        <Alert severity="info" role="status" sx={{ mb: 2 }}>
          {t("create.loadingPermissions", { role: loadingPermissionsRole })}
        </Alert>
      )}
      {permissionsLoadError && (
        <LoadErrorAlert
          message={
            permissionsLoadError.kind === "base"
              ? t("create.basePermissionsLoadError", { role: permissionsLoadError.roleName })
              : t("create.clonePermissionsLoadError", { role: permissionsLoadError.roleName })
          }
          onRetry={() => {
            if (permissionsLoadError.kind === "base") void applyBaseTypeDefaults(permissionsLoadError.type);
            else void handleCloneFrom(permissionsLoadError.roleId);
          }}
          sx={{ mb: 2 }}
        />
      )}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {step === 0 && (
        <Paper sx={{ p: 2.5 }}>
          <Stack spacing={2} sx={{ maxWidth: 480 }}>
            <TextField label={t("create.roleName")} size="small" value={name} onChange={(e) => setName(e.target.value)} autoFocus required fullWidth />
            <TextField label={t("create.description")} size="small" value={description} onChange={(e) => setDescription(e.target.value)} multiline rows={3} fullWidth />
          </Stack>
        </Paper>
      )}

      {step === 1 && (
        <Paper sx={{ p: 2.5 }}>
          <Alert severity="info" sx={{ mb: 2.5 }}>
            <Trans i18nKey="create.baseTypeInfo" ns="roles" values={{ role: formatRoleName(baseType, undefined, t) }} components={{ role: <strong /> }} />
          </Alert>
          <RadioGroup value={baseType} onChange={(e) => handleBaseTypeChange(e.target.value as RoleType)}>
            {BASE_TYPES.map((type) => (
              <FormControlLabel key={type} value={type} control={<Radio />} label={formatRoleName(type, undefined, t)} />
            ))}
          </RadioGroup>
        </Paper>
      )}

      {step === 2 && (
        <>
          <Paper sx={{ p: 2.5, mb: 2 }}>
            <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 1 }}>
              {t("create.startingPoint", { role: formatRoleName(baseType, undefined, t) })}
            </Typography>
            <Stack direction="row" spacing={1.5} sx={{
              alignItems: "center"
            }}>
              <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{t("create.cloneIntro")}</Typography>
              <Select
                size="small"
                displayEmpty
                value={cloneFromRoleId}
                onChange={(e) => { void handleCloneFrom(e.target.value); }}
                sx={{ minWidth: 220 }}
                inputProps={{ "aria-label": t("create.cloneAria") }}
              >
                <MenuItem value=""><em>{t("create.cloneSelect")}</em></MenuItem>
                {existingRoles.map((r) => <MenuItem key={r.id} value={r.id}>{r.name}</MenuItem>)}
              </Select>
            </Stack>
          </Paper>
          <PermissionMatrix
            permissions={allPermissions}
            checkedCodes={checkedCodes}
            onToggle={handleToggle}
            sodRules={sodRules}
            qaForbiddenCodes={qaForbiddenSet}
            disabled={permissionsLoading}
          />
        </>
      )}

      {step === 3 && (
        <Paper sx={{ p: 2.5 }}>
          <Stack spacing={2}>
            <Box>
              <Typography sx={{ fontSize: 12, color: "text.secondary", textTransform: "uppercase" }}>{t("create.reviewName")}</Typography>
              <Typography sx={{ fontSize: 15, fontWeight: 700 }}>{name}</Typography>
            </Box>
            {description && (
              <Box>
                <Typography sx={{ fontSize: 12, color: "text.secondary", textTransform: "uppercase" }}>{t("create.reviewDescription")}</Typography>
                <Typography sx={{ fontSize: 14 }}>{description}</Typography>
              </Box>
            )}
            <Box>
              <Typography sx={{ fontSize: 12, color: "text.secondary", textTransform: "uppercase" }}>{t("create.reviewBaseType")}</Typography>
              <Typography sx={{ fontSize: 14 }}>{formatRoleName(baseType, undefined, t)}</Typography>
            </Box>
            <Divider />
            <Box>
              <Typography sx={{ fontSize: 12, color: "text.secondary", textTransform: "uppercase", mb: 1 }}>
                {t("create.reviewPermissions", { count: checkedCodes.size })}
              </Typography>
              {checkedCodes.size === 0 ? (
                <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{t("create.noneSelected")}</Typography>
              ) : (
                <Stack component="ul" direction="row" spacing={1} useFlexGap sx={{ listStyle: "none", m: 0, p: 0, flexWrap: "wrap" }}>
                  {Array.from(checkedCodes).sort().map((c) => (
                    <Box
                      key={c}
                      component="li"
                      sx={{
                        px: 1,
                        py: 0.25,
                        border: 1,
                        borderColor: "divider",
                        borderRadius: 1,
                        fontFamily: "monospace",
                        fontSize: 12
                      }}
                    >
                      <Ltr>{c}</Ltr>
                    </Box>
                  ))}
                </Stack>
              )}
            </Box>
            <Divider />
            <TextField label={t("create.reasonLabel")} size="small" value={reason} onChange={(e) => setReason(e.target.value)} required fullWidth multiline rows={2} placeholder={t("common.reasonPlaceholder")} />
          </Stack>
        </Paper>
      )}

      <Stack direction="row" spacing={1.5} sx={{ mt: 3 }}>
        <Button disabled={step === 0} onClick={() => setStep((s) => s - 1)}>{t("create.back")}</Button>
        {step < STEP_KEYS.length - 1 ? (
          <Button variant="contained" disabled={permissionsLoading || !canAdvanceFromStep(step)} onClick={() => setStep((s) => s + 1)}>
            {t("create.next")}
          </Button>
        ) : (
          <Button variant="contained" color="primary" disabled={submitting || permissionsLoading || !reason.trim()} onClick={handleSubmit}>
            {submitting ? t("create.creating") : t("create.submit")}
          </Button>
        )}
      </Stack>

      <SignatureDialog
        open={signing}
        stepName={t("create.stepName")}
        confirmLabel={t("create.confirmLabel")}
        meaningStatement={meaning.text ?? ""}
        details={{
          facts: (() => {
            const added = withoutQaForbidden(Array.from(checkedCodes), baseType).sort();
            return [
              { label: t("create.reviewName"), value: name },
              { label: t("create.reviewBaseType"), value: formatRoleName(baseType, undefined, t) },
              {
                label: t("create.permissionsAdded"),
                value: added.length === 0
                  ? t("create.noneSelected")
                  : added.length <= 5
                    ? added.join("\n")
                    : t("detail.permissionsCount", { count: added.length })
              }
            ];
          })(),
          ...(reason.trim() ? { reason: { label: t("create.reasonLabel"), value: reason.trim() } } : {})
        }}
        onCancel={() => setSigning(false)}
        onConfirm={confirmSignature}
      />
      <DraftGuard dirty={dirty} />
    </>
  );
}
