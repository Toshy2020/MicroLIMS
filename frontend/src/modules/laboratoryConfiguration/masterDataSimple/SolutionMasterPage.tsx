import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Box,
  Typography,
  Button,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  Chip,
  Stack,
  Tooltip,
  Alert,
  AlertTitle
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import WavesOutlinedIcon from "@mui/icons-material/WavesOutlined";
import OpacityOutlinedIcon from "@mui/icons-material/OpacityOutlined";
import ScaleOutlinedIcon from "@mui/icons-material/ScaleOutlined";
import { LabPage, FilterBar, RegisterTable, RegisterColumn } from "../../../components/lab";
import { LabScopeIndicator } from "../../../components/LabScopeIndicator";
import { LabScopeNotice } from "../../../components/LabScopeNotice";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { StatusBadge } from "../../../components/StatusBadge";
import { useAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { serverMessage } from "../../../utils/errorMessage";
import { toast } from "sonner";
import { useTranslation } from "../../../i18n";
import {
  SolutionMasterService,
  SolutionMaster,
  SolutionType
} from "./services/SolutionMasterService";
import {
  MaterialMasterService,
  MaterialMasterEntry
} from "./services/MaterialMasterService";
import { useLaboratorySections } from "../../../hooks/useLaboratorySections";
import { useMyLabs } from "../../../hooks/useMyLabs";
import { useLabSwitchGuard } from "../../../hooks/useLabSwitchGuard";
import { useFocusPageHeading } from "../../../hooks/useFocusHeading";
import { SolutionMasterDialog } from "./solutionMaster/SolutionMasterDialog";
import { ReasonDialog } from "./solutionMaster/ReasonDialog";
import { formatCount } from "../../../utils/formatCount";

export function SolutionMasterPage() {
  const { t } = useTranslation("masterData");
  const { permissions } = useAuth();
  const viewsEverySection = permissions.includes(PERMISSIONS.SECTIONS_VIEW_ALL);
  const canConfigureAll = permissions.includes(PERMISSIONS.SECTIONS_CONFIGURE_ALL);
  const { sections, sectionName, loading: sectionsLoading, error: sectionsError, refreshError: sectionsRefreshError, reload: reloadSections } = useLaboratorySections();
  const myLabs = useMyLabs();

  const [solutions, setSolutions] = useState<SolutionMaster[] | null>(null);
  const [materialMasters, setMaterialMasters] = useState<MaterialMasterEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scopeRefused, setScopeRefused] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | SolutionType>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");
  const [sectionFilter, setSectionFilter] = useState<string>("ALL");

  // Create / Edit Dialog State
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<SolutionMaster | null>(null);
  const [dialogDirty, setDialogDirty] = useState(false);

  // Activate / Deactivate Toggle Dialog with Reason
  const [solutionToToggle, setSolutionToToggle] = useState<SolutionMaster | null>(null);
  const [toggleReason, setToggleReason] = useState("");
  const [togglingActive, setTogglingActive] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);

  const closeDialog = useCallback(() => {
    setDialogOpen(false);
    setEditingEntry(null);
    setDialogDirty(false);
  }, []);

  const closeToggleDialog = useCallback(() => {
    setSolutionToToggle(null);
    setToggleReason("");
    setToggleError(null);
  }, []);

  const closeAllDialogs = useCallback(() => {
    closeDialog();
    closeToggleDialog();
  }, [closeDialog, closeToggleDialog]);

  const toggleDirty = Boolean(solutionToToggle) && toggleReason.length > 0;
  const anyDialogOpen = dialogOpen || Boolean(solutionToToggle);
  const anyDialogDirty = (dialogOpen && dialogDirty) || toggleDirty;

  // Menu links from a laboratory area append ?lab=MICRO to preselect that lab's section.
  // An explicit ?lab= that is not in the caller's authorised sections shows an unavailable
  // notice and fetches nothing for another scope.
  const [searchParams, setSearchParams] = useSearchParams();
  const rawLabParam = searchParams.get("lab")?.trim() ?? "";
  const urlRequestedLab = rawLabParam.length > 0 ? rawLabParam.toUpperCase() : null;

  const switchGuard = useLabSwitchGuard({
    requestedLab: urlRequestedLab,
    dialogOpen: anyDialogOpen,
    dialogDirty: anyDialogDirty,
    onCloseDialog: closeAllDialogs,
    setSearchParams
  });
  const requestedLab = switchGuard.effectiveRequestedLab;

  const mySections = myLabs.labs;
  const availableCodes = useMemo(() => {
    if (viewsEverySection || canConfigureAll) {
      return Array.from(new Set([...myLabs.codes, ...sections.map((s) => s.sectionCode)]));
    }
    return myLabs.codes;
  }, [viewsEverySection, canConfigureAll, myLabs.codes, sections]);

  const scopeLoading = myLabs.loading || sectionsLoading;
  const scopeError = myLabs.error || sectionsError;
  const scopeRefreshError = myLabs.refreshError || sectionsRefreshError;
  const labParam = requestedLab && availableCodes.some((c) => c.toUpperCase() === requestedLab)
    ? availableCodes.find((c) => c.toUpperCase() === requestedLab) ?? null
    : null;
  const scopeUnavailable = !scopeLoading && !scopeError && availableCodes.length > 0 && requestedLab !== null && labParam === null;
  const scopeEmpty = !scopeLoading && !scopeError && availableCodes.length === 0 && !canConfigureAll && !viewsEverySection;
  const scopeReady = !scopeLoading && !scopeError && !scopeUnavailable && !scopeEmpty;
  const showScopeNotice = !anyDialogDirty && (scopeError || scopeUnavailable || scopeEmpty);

  const focusKey = scopeLoading
    ? "loading"
    : scopeError
      ? "error"
      : scopeUnavailable
        ? `unavailable:${requestedLab ?? ""}`
        : scopeEmpty
          ? "empty"
          : `ready:${labParam ?? "all"}`;
  const requestFocusHeading = useFocusPageHeading(focusKey);

  const prevLabParamRef = useRef<string | null>(null);
  useEffect(() => {
    if (labParam === null && prevLabParamRef.current !== null) {
      setSectionFilter("ALL");
      prevLabParamRef.current = null;
      return;
    }
    if (!labParam || sections.length === 0) return;
    if (prevLabParamRef.current !== labParam) {
      const found = sections.find((s) => s.sectionCode === labParam);
      if (found) setSectionFilter(String(found.sectionId));
      prevLabParamRef.current = labParam;
    }
  }, [labParam, sections]);

  const scopeOptions = useMemo(
    () => availableCodes.map((code) => ({
      code,
      name: sections.find((s) => s.sectionCode === code)?.sectionName
        ?? mySections.find((s) => s.sectionCode === code)?.sectionName
        ?? code
    })),
    [availableCodes, sections, mySections]
  );

  // Label comes from the section filter only so it always matches the visible rows.
  const activeScopeName = useMemo(() => {
    if (sectionFilter !== "ALL") {
      const sec = sections.find((s) => String(s.sectionId) === sectionFilter)
        ?? mySections.find((s) => String(s.sectionId) === sectionFilter);
      if (sec?.sectionName) return sec.sectionName;
    }
    if (viewsEverySection) {
      return t("scope.allLabs", { ns: "common" });
    }
    return t("scope.allAssigned", { ns: "common" });
  }, [sectionFilter, sections, mySections, viewsEverySection, t]);

  const activeScopeCode = useMemo(() => {
    if (sectionFilter === "ALL") return undefined;
    return sections.find((s) => String(s.sectionId) === sectionFilter)?.sectionCode
      ?? mySections.find((s) => String(s.sectionId) === sectionFilter)?.sectionCode;
  }, [sectionFilter, sections, mySections]);

  const selectScope = (nextCode: string) => {
    requestFocusHeading();
    setSearchParams((prev) => {
      const copy = new URLSearchParams(prev);
      copy.set("lab", nextCode);
      return copy;
    }, { replace: true });
  };
  const retryScope = () => {
    requestFocusHeading();
    if (myLabs.error) myLabs.reload();
    if (sectionsError) reloadSections();
  };

  const loadControllerRef = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const [solutionData, materialData] = await Promise.all([
        SolutionMasterService.getAll(),
        MaterialMasterService.getAll(undefined, true)
      ]);
      if (controller.signal.aborted) return;
      setScopeRefused(null);
      setSolutions(Array.isArray(solutionData) ? solutionData : []);
      setMaterialMasters(Array.isArray(materialData) ? materialData : []);
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 403) {
        setScopeRefused(serverMessage(err) || t("scope.refusedFallback", { ns: "common" }));
        setSolutions([]);
        setMaterialMasters([]);
        setSolutionToToggle(null);
      } else {
        console.error("Failed to load solution masters:", err);
        const errorObj = err as { response?: { data?: { message?: string } }; message?: string };
        setError(errorObj.response?.data?.message ?? errorObj.message ?? t("solutionMasterPage.loadError"));
        // A failed first load ends the loading rows; a failed refresh keeps the rows already shown.
        setSolutions((shown) => shown ?? []);
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [t]);

  const handleRefresh = () => {
    myLabs.reload({ silent: true });
    reloadSections({ silent: true });
    void loadData();
  };

  useEffect(() => {
    if (!scopeReady) {
      loadControllerRef.current?.abort();
      if (!scopeLoading) {
        if (!anyDialogDirty) {
          setSolutions(null);
          setMaterialMasters([]);
        }
        if (dialogOpen && !dialogDirty) closeDialog();
        if (solutionToToggle && !toggleDirty) closeToggleDialog();
      }
      return;
    }
    setSolutions(null);
    setScopeRefused(null);
    void loadData();
    return () => {
      loadControllerRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeReady, scopeLoading, labParam, loadData]);

  const handleOpenAdd = () => {
    setEditingEntry(null);
    setDialogOpen(true);
  };

  const handleOpenEdit = (entry: SolutionMaster) => {
    setEditingEntry(entry);
    setDialogOpen(true);
  };

  const handleOpenToggleActive = (solution: SolutionMaster) => {
    setSolutionToToggle(solution);
    setToggleReason("");
    setToggleError(null);
  };

  const handleConfirmToggleActive = async () => {
    if (!solutionToToggle) return;
    const trimmedReason = toggleReason.trim();
    if (!trimmedReason) {
      setToggleError(t("solutionMasterPage.toggleReasonRequired"));
      return;
    }

    const nextActive = !solutionToToggle.isActive;
    setTogglingActive(true);
    setToggleError(null);
    try {
      await SolutionMasterService.setActive(
        solutionToToggle.id,
        nextActive,
        trimmedReason,
        solutionToToggle.version
      );
      toast.success(
        nextActive
          ? t("solutionMasterPage.toggledToast_activated", { name: solutionToToggle.name })
          : t("solutionMasterPage.toggledToast_deactivated", { name: solutionToToggle.name })
      );
      setSolutionToToggle(null);
      await loadData();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { message?: string } }; message?: string };
      setToggleError(errorObj.response?.data?.message ?? errorObj.message ?? t("solutionMasterPage.toggleError"));
    } finally {
      setTogglingActive(false);
    }
  };

  const filteredSolutions = useMemo(() => {
    if (!solutions) return [];
    return solutions.filter((sol) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const match =
          sol.name.toLowerCase().includes(q) ||
          (sol.instructions && sol.instructions.toLowerCase().includes(q)) ||
          (sol.storageCondition && sol.storageCondition.toLowerCase().includes(q)) ||
          sol.components.some(
            (c) =>
              (c.entryCode ?? "").toLowerCase().includes(q) ||
              (c.entryName ?? "").toLowerCase().includes(q) ||
              (c.sourceSolutionName ?? "").toLowerCase().includes(q) ||
              (c.text ?? "").toLowerCase().includes(q)
          );
        if (!match) return false;
      }
      if (typeFilter !== "ALL" && sol.type !== typeFilter) return false;
      if (statusFilter === "ACTIVE" && !sol.isActive) return false;
      if (statusFilter === "INACTIVE" && sol.isActive) return false;
      if (sectionFilter !== "ALL" && String(sol.sectionId) !== sectionFilter) return false;
      return true;
    });
  }, [solutions, searchQuery, typeFilter, statusFilter, sectionFilter]);

  const resolveSectionDisplay = (secId: number, secNameProp?: string) => {
    if (secNameProp) return secNameProp;
    const fromHook = sectionName(secId);
    if (fromHook) return fromHook;
    const foundSec = sections.find((s) => s.sectionId === secId);
    return foundSec?.sectionName ?? t("solutionMasterPage.sectionFallback", { id: secId });
  };

  const renderTypeChip = (type: SolutionType) => {
    switch (type) {
      case "MobilePhase":
        return <Chip icon={<WavesOutlinedIcon fontSize="small" />} label={t("solutionMasterPage.types.MobilePhase")} size="small" color="primary" variant="outlined" sx={{ fontSize: 12, fontWeight: 600 }} />;
      case "Diluent":
        return <Chip icon={<OpacityOutlinedIcon fontSize="small" />} label={t("solutionMasterPage.types.Diluent")} size="small" color="secondary" variant="outlined" sx={{ fontSize: 12, fontWeight: 600 }} />;
      case "Titrant":
        return <Chip icon={<ScaleOutlinedIcon fontSize="small" />} label={t("solutionMasterPage.types.Titrant")} size="small" color="info" variant="outlined" sx={{ fontSize: 12, fontWeight: 600 }} />;
      case "Reagent":
      case "Neutralizer":
        return <Chip icon={<OpacityOutlinedIcon fontSize="small" />} label={t(`solutionMasterPage.types.${type}`)} size="small" color="secondary" variant="outlined" sx={{ fontSize: 12, fontWeight: 600 }} />;
      default:
        return <Chip label={type} size="small" variant="outlined" sx={{ fontSize: 12 }} />;
    }
  };

  const addButton = (
    <Button variant="contained" startIcon={<AddIcon />} disabled={!scopeReady || Boolean(scopeRefused)} onClick={handleOpenAdd} sx={{ fontWeight: 600, textTransform: "none" }}>
      {t("solutionMasterPage.addSolution")}
    </Button>
  );

  const tableColumns: RegisterColumn<SolutionMaster>[] = [
    {
      key: "name",
      label: t("solutionMasterPage.columns.name"),
      sortable: true,
      render: (sol) => (
        <>
          <Typography sx={{ fontWeight: 600, fontSize: "0.875rem" }}>{sol.name}</Typography>
          <Stack useFlexGap direction="row" spacing={1} sx={{ mt: 0.5, flexWrap: "wrap" }}>
            {sol.phTarget != null && (
              <Typography variant="caption" color="text.secondary">
                {sol.phTolerance != null
                  ? t("solutionMasterPage.phSpecTolerance", { target: sol.phTarget, tolerance: sol.phTolerance })
                  : t("solutionMasterPage.phSpec", { target: sol.phTarget })}
              </Typography>
            )}
            {sol.type === "Titrant" && sol.nominalStrength != null && (
              <Typography variant="caption" color="text.secondary">
                • {sol.nominalStrength} {sol.strengthUnit === "Molar" ? "M" : sol.strengthUnit === "MgWaterPerMl" ? "mg H2O/mL" : "N"} ({sol.standardizationMode === "PrimaryStandard" ? t("solutionMasterPage.primaryStandard") : t("solutionMasterPage.vsVolumetricSolution")})
              </Typography>
            )}
          </Stack>
          {(sol.sterilizationRequired || sol.releaseRequired) && (
            <Stack useFlexGap direction="row" spacing={0.5} sx={{ mt: 0.5, flexWrap: "wrap" }}>
              {sol.sterilizationRequired && (
                <Chip label={t("solutionMasterPage.autoclaveBadge")} size="small" variant="outlined" sx={{ fontSize: 11, height: 20 }} />
              )}
              {sol.releaseRequired && (
                <Chip label={t("solutionMasterPage.releaseBadge")} size="small" variant="outlined" sx={{ fontSize: 11, height: 20 }} />
              )}
            </Stack>
          )}
        </>
      )
    },
    { key: "type", label: t("solutionMasterPage.columns.type"), sortable: true, render: (sol) => renderTypeChip(sol.type) },
    {
      key: "shelfLife",
      label: t("solutionMasterPage.columns.shelfLife"),
      render: (sol) => (
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          {sol.shelfLifeValue} {sol.shelfLifeUnit}
        </Typography>
      )
    },
    {
      key: "finalVolumeMl",
      label: t("solutionMasterPage.columns.finalVolume"),
      sortable: true,
      sortValue: (sol) => Number(sol.finalVolumeMl),
      render: (sol) => (
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          {t("solutionMasterPage.finalVolumeValue", { value: formatCount(Number(sol.finalVolumeMl)) })}
        </Typography>
      )
    },
    {
      key: "components",
      label: t("solutionMasterPage.columns.components"),
      sortValue: (sol) => sol.components.length,
      render: (sol) => (
        <Tooltip
          arrow
          title={
            <Box sx={{ p: 0.5 }}>
              <Typography variant="caption" sx={{ fontWeight: 700, display: "block", mb: 0.5 }}>
                {t("solutionMasterPage.recipeBreakdown")}
              </Typography>
              {sol.components.map((c, i) => (
                <Typography key={c.id ?? i} variant="caption" sx={{ display: "block" }}>
                  {c.kind === "Text"
                    ? `• ${c.text}`
                    : c.kind === "PreparedSolution"
                      ? t("solutionMasterPage.preparedComponent", { name: c.sourceSolutionName, quantity: c.quantity, unit: c.unit })
                      : `• ${c.entryCode} - ${c.entryName}: ${c.quantity} ${c.unit}`}
                </Typography>
              ))}
            </Box>
          }
        >
          <Chip
            label={t("solutionMasterPage.componentsCount", { count: sol.components.length })}
            size="small"
            variant="outlined"
            sx={{ fontSize: 12, cursor: "pointer" }}
          />
        </Tooltip>
      )
    },
    {
      key: "section",
      label: t("solutionMasterPage.columns.section"),
      sortable: true,
      sortValue: (sol) => resolveSectionDisplay(sol.sectionId, sol.sectionName),
      render: (sol) => (
        <Chip label={resolveSectionDisplay(sol.sectionId, sol.sectionName)} size="small" variant="outlined" sx={{ fontSize: 12 }} />
      )
    },
    {
      key: "isActive",
      label: t("solutionMasterPage.columns.status"),
      sortable: true,
      sortValue: (sol) => (sol.isActive ? 0 : 1),
      render: (sol) => <StatusBadge status={sol.isActive ? "Active" : "Inactive"} label={sol.isActive ? t("common.active") : t("common.inactive")} />
    }
  ];

  const filtersActive =
    Boolean(searchQuery.trim()) || typeFilter !== "ALL" || statusFilter !== "ALL" || sectionFilter !== "ALL";

  if (showScopeNotice) {
    return (
      <LabPage title={t("solutionMasterPage.title")} subtitle={t("solutionMasterPage.subtitle")}>
        {scopeError && <LabScopeNotice kind="error" onRetry={retryScope} />}
        {scopeUnavailable && requestedLab && (
          <LabScopeNotice kind="unavailable" requestedCode={requestedLab} options={scopeOptions} onSelect={selectScope} />
        )}
        {scopeEmpty && <LabScopeNotice kind="empty" />}
      </LabPage>
    );
  }

  return (
    <LabPage
      title={t("solutionMasterPage.title")}
      subtitle={t("solutionMasterPage.subtitle")}
      actions={addButton}
      kpis={
        scopeReady ? (
          <Box>
            <LabScopeIndicator laboratoryName={activeScopeName} code={activeScopeCode} />
          </Box>
        ) : undefined
      }
      filters={
        <FilterBar
          search={searchQuery}
          onSearch={setSearchQuery}
          placeholder={t("solutionMasterPage.searchPlaceholder")}
          resultCount={filteredSolutions.length}
          onRefresh={handleRefresh}
          refreshing={loading}
        >
          <FormControl size="small" sx={{ minWidth: 160 }}>
            <InputLabel id="solution-type-filter-label">{t("solutionMasterPage.typeLabel")}</InputLabel>
            <Select
              labelId="solution-type-filter-label"
              label={t("solutionMasterPage.typeLabel")}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as "ALL" | SolutionType)}
            >
              <MenuItem value="ALL">{t("solutionMasterPage.allTypes")}</MenuItem>
              <MenuItem value="MobilePhase">{t("solutionMasterPage.types.MobilePhase")}</MenuItem>
              <MenuItem value="Diluent">{t("solutionMasterPage.types.Diluent")}</MenuItem>
              <MenuItem value="Reagent">{t("solutionMasterPage.types.Reagent")}</MenuItem>
              <MenuItem value="Neutralizer">{t("solutionMasterPage.types.Neutralizer")}</MenuItem>
              <MenuItem value="Titrant">{t("solutionMasterPage.types.Titrant")}</MenuItem>
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel id="solution-status-filter-label">{t("common.status")}</InputLabel>
            <Select
              labelId="solution-status-filter-label"
              label={t("common.status")}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "ALL" | "ACTIVE" | "INACTIVE")}
            >
              <MenuItem value="ALL">{t("common.allStatuses")}</MenuItem>
              <MenuItem value="ACTIVE">{t("common.activeOnly")}</MenuItem>
              <MenuItem value="INACTIVE">{t("common.inactiveOnly")}</MenuItem>
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 180 }}>
            <InputLabel id="solution-section-filter-label">{t("common.section")}</InputLabel>
            <Select
              labelId="solution-section-filter-label"
              label={t("common.section")}
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
            >
              <MenuItem value="ALL">{t("common.allSections")}</MenuItem>
              {sections.map((sec) => (
                <MenuItem key={sec.sectionId} value={String(sec.sectionId)}>
                  {sec.sectionName}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </FilterBar>
      }
    >
      {scopeRefreshError && !scopeRefused && (
        <Alert severity="error">
          {t("scope.refreshError", { ns: "common" })}
        </Alert>
      )}
      {scopeRefused && (
        <Alert severity="error">
          <AlertTitle>{t("scope.refusedTitle", { ns: "common" })}</AlertTitle>
          {scopeRefused}
        </Alert>
      )}
      {error && <Alert severity="error">{error}</Alert>}

      <RegisterTable
        columns={tableColumns}
        rows={filteredSolutions}
        getRowId={(sol) => sol.id}
        loading={loading || solutions === null}
        onRowClick={handleOpenEdit}
        rowActions={(sol) => [
          { label: t("common.edit"), onClick: () => handleOpenEdit(sol) },
          sol.isActive
            ? { label: t("common.deactivate"), onClick: () => handleOpenToggleActive(sol), danger: true }
            : { label: t("common.activate"), onClick: () => handleOpenToggleActive(sol) }
        ]}
        empty={
          filtersActive
            ? { title: t("solutionMasterPage.emptyFilteredTitle"), description: t("solutionMasterPage.emptyFilteredDesc") }
            : {
                title: t("solutionMasterPage.emptyTitle"),
                description: t("solutionMasterPage.emptyDesc"),
                action: addButton
              }
        }
      />

      {/* Add / Edit Floating Dialog */}
      <SolutionMasterDialog
        open={dialogOpen}
        editingEntry={editingEntry}
        solutions={solutions ?? []}
        materialMasters={materialMasters}
        sections={sections}
        mySections={mySections}
        onClose={closeDialog}
        onSuccess={loadData}
        resolveSectionDisplay={resolveSectionDisplay}
        onDirtyChange={setDialogDirty}
        guardSearch={false}
      />

      <ConfirmationDialog
        open={switchGuard.confirmDiscardOpen}
        onCancel={switchGuard.cancelSwitch}
        onConfirm={switchGuard.confirmSwitch}
        title={t("scope.discardTitle", { ns: "common" })}
        message={t("scope.discardMessage", { ns: "common" })}
        confirmText={t("scope.discardConfirm", { ns: "common" })}
        destructive
      />

      {/* Activate / Deactivate Confirmation Dialog with Reason */}
      <ReasonDialog
        open={Boolean(solutionToToggle)}
        title={solutionToToggle?.isActive ? t("solutionMasterPage.deactivateTitle") : t("solutionMasterPage.activateTitle")}
        onClose={() => { if (!togglingActive) setSolutionToToggle(null); }}
        onConfirm={handleConfirmToggleActive}
        confirmText={solutionToToggle?.isActive ? t("solutionMasterPage.deactivateConfirm") : t("solutionMasterPage.activateConfirm")}
        confirmColor={solutionToToggle?.isActive ? "error" : "success"}
        loading={togglingActive}
        loadingText={t("common.updating")}
        error={toggleError}
        reason={toggleReason}
        onReasonChange={setToggleReason}
        label={t("solutionMasterPage.reasonLabel")}
        placeholder={solutionToToggle?.isActive ? t("solutionMasterPage.deactivatePlaceholder") : t("solutionMasterPage.activatePlaceholder")}
        disabled={!toggleReason.trim() || togglingActive}
      >
        <Alert severity={solutionToToggle?.isActive ? "warning" : "info"} sx={{ fontSize: 13 }}>
          {solutionToToggle?.isActive
            ? t("solutionMasterPage.deactivateMessage", { name: solutionToToggle?.name ?? "" })
            : t("solutionMasterPage.activateMessage", { name: solutionToToggle?.name ?? "" })}
        </Alert>
      </ReasonDialog>
    </LabPage>
  );
}
