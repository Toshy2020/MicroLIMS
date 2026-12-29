import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  Box,
  Typography,
  Button,
  Chip,
  Stack,
  Tooltip,
  Link,
  Skeleton,
  ToggleButton,
  ToggleButtonGroup,
  useMediaQuery,
  useTheme
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import axios from "axios";
import { toast } from "sonner";
import {
  LabPage,
  FilterBar,
  RegisterTable,
  PartialOutageBanner,
  type RegisterColumn
} from "../../../components/lab";
import { StatusBadge } from "../../../components/StatusBadge";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { LabScopeSelect } from "../../../components/LabScopeSelect";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { Ltr } from "../../../components/Ltr";
import { monospaceFontFamily } from "../../../theme/palette";
import { useOptionalAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { useTranslation } from "../../../i18n";
import { getErrorMessage } from "../../../utils/errorMessage";
import { useLaboratorySections } from "../../../hooks/useLaboratorySections";
import { getMySections, type LaboratorySection } from "../../../services/laboratorySectionService";
import {
  ChromatographyColumnService,
  type ChromatographyColumnDto
} from "./services/ChromatographyColumnService";
import { EquipmentConfigurationService } from "./services/EquipmentConfigurationService";
import {
  ChromatographyColumnDialog,
  chromatographyTypeLabel,
  type ChromatographyEquipmentOption
} from "./ChromatographyColumnDialog";

export { chromatographyTypeLabel };
export type { ChromatographyEquipmentOption };

type StatusTab = "ALL" | "ACTIVE" | "INACTIVE";
const CHROMATOGRAPHY_TYPES = ["Hplc", "Gc"] as const;

export function ChromatographyColumnsPage() {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const auth = useOptionalAuth();
  const canManage = auth?.permissions.includes(PERMISSIONS.EQUIPMENT_MANAGE) ?? false;
  const canSeeHistory = auth?.permissions.includes(PERMISSIONS.AUDIT_VIEW) ?? false;
  const viewsEverySection = auth?.permissions.includes(PERMISSIONS.SECTIONS_VIEW_ALL) ?? false;

  const { sections, sectionName } = useLaboratorySections();

  const [columns, setColumns] = useState<ChromatographyColumnDto[] | null>(null);
  const [chromatographyEquipment, setChromatographyEquipment] = useState<ChromatographyEquipmentOption[]>([]);
  const [mySections, setMySections] = useState<LaboratorySection[]>([]);
  const [outageSources, setOutageSources] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusTab, setStatusTab] = useState<StatusTab>("ACTIVE");
  const [selectedLabCode, setSelectedLabCode] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingColumn, setEditingColumn] = useState<ChromatographyColumnDto | null>(null);
  const [columnToDeactivate, setColumnToDeactivate] = useState<ChromatographyColumnDto | null>(null);
  const [columnToReactivate, setColumnToReactivate] = useState<ChromatographyColumnDto | null>(null);
  const [statusChanging, setStatusChanging] = useState(false);
  const [historyFor, setHistoryFor] = useState<ChromatographyColumnDto | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  // After a confirmed action the row may leave the tab; focus then goes to the selected status tab.
  const statusTabsRef = useRef<HTMLDivElement | null>(null);
  const focusTabsRef = useRef(false);
  const focusTabsIfDone = () => {
    if (!focusTabsRef.current) return;
    focusTabsRef.current = false;
    statusTabsRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  };

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setLoadError(null);
    setOutageSources([]);
    const outages: string[] = [];

    try {
      const [colData, eqResults, mySecData] = await Promise.all([
        ChromatographyColumnService.getAll(undefined, controller.signal),
        Promise.all(
          CHROMATOGRAPHY_TYPES.map((type) =>
            EquipmentConfigurationService.getEquipmentList(type, controller.signal).catch((err: unknown) => {
              if (controller.signal.aborted || axios.isCancel(err)) return [] as ChromatographyEquipmentOption[];
              outages.push(t(type === "Hplc" ? "chromatographyColumns.outageHplc" : "chromatographyColumns.outageGc"));
              return [] as ChromatographyEquipmentOption[];
            })
          )
        ),
        getMySections(controller.signal).catch(() => {
          outages.push(t("chromatographyColumns.outageSections"));
          return [] as LaboratorySection[];
        })
      ]);

      if (controller.signal.aborted) return;
      setColumns(Array.isArray(colData) ? colData : []);
      setChromatographyEquipment(eqResults.flat());
      setMySections(Array.isArray(mySecData) ? mySecData : []);
      setOutageSources(outages);
    } catch (err: unknown) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      setLoadError(getErrorMessage(err, t("chromatographyColumns.loadError")));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [t]);

  useEffect(() => {
    void loadData();
    return () => abortRef.current?.abort();
  }, [loadData]);

  const scopeOptions = useMemo(
    () =>
      mySections
        .filter((s) => Boolean(s.sectionCode))
        .map((s) => ({ code: s.sectionCode, name: s.sectionName })),
    [mySections]
  );

  const selectedSectionId = useMemo(() => {
    if (!selectedLabCode) return null;
    return mySections.find((s) => s.sectionCode === selectedLabCode)?.sectionId ?? null;
  }, [selectedLabCode, mySections]);

  const scopedColumns = useMemo(() => {
    if (!columns) return [];
    if (selectedSectionId == null) return columns;
    return columns.filter((col) => col.sectionId === selectedSectionId);
  }, [columns, selectedSectionId]);

  const counts = useMemo(() => {
    const active = scopedColumns.filter((c) => c.isActive).length;
    const inactive = scopedColumns.length - active;
    return { all: scopedColumns.length, active, inactive };
  }, [scopedColumns]);

  const filteredColumns = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return scopedColumns.filter((col) => {
      if (statusTab === "ACTIVE" && !col.isActive) return false;
      if (statusTab === "INACTIVE" && col.isActive) return false;
      if (q) {
        const hit = [col.code, col.name, col.serialNumber, col.uspDesignation].some(
          (val) => val?.toLowerCase().includes(q)
        );
        if (!hit) return false;
      }
      return true;
    });
  }, [scopedColumns, statusTab, searchQuery]);

  const resolveSectionDisplay = useCallback(
    (sectionId: number, colSection?: ChromatographyColumnDto["section"]) => {
      const fromHook = sectionName(sectionId);
      if (fromHook) return fromHook;
      if (colSection?.name) return colSection.name;
      if (colSection?.sectionName) return colSection.sectionName;
      const foundSec = sections.find((s) => s.sectionId === sectionId);
      if (foundSec?.sectionName) return foundSec.sectionName;
      return t("chromatographyColumns.sectionFallback", { id: sectionId });
    },
    [sectionName, sections, t]
  );

  const handleOpenAdd = () => {
    setEditingColumn(null);
    setDialogOpen(true);
  };

  const handleOpenEdit = useCallback((col: ChromatographyColumnDto) => {
    setEditingColumn(col);
    setDialogOpen(true);
  }, []);

  const handleConfirmDeactivate = async () => {
    if (!columnToDeactivate || statusChanging) return;
    setStatusChanging(true);
    try {
      await ChromatographyColumnService.deactivate(columnToDeactivate.id, columnToDeactivate.version);
      toast.success(t("chromatographyColumns.deactivatedToast", { code: columnToDeactivate.code }));
      focusTabsRef.current = true;
      setColumnToDeactivate(null);
      await loadData();
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        focusTabsRef.current = true;
        setColumnToDeactivate(null);
        toast.error(t("chromatographyColumns.statusChangedConflict"));
        await loadData();
      } else {
        toast.error(getErrorMessage(err, t("chromatographyColumns.deactivateError")));
      }
    } finally {
      setStatusChanging(false);
    }
  };

  const handleConfirmReactivate = async () => {
    if (!columnToReactivate || statusChanging) return;
    setStatusChanging(true);
    try {
      await ChromatographyColumnService.update(
        columnToReactivate.id,
        {
          code: columnToReactivate.code,
          name: columnToReactivate.name,
          serialNumber: columnToReactivate.serialNumber ?? null,
          uspDesignation: columnToReactivate.uspDesignation ?? null,
          isActive: true,
          sectionId: columnToReactivate.sectionId,
          compatibleEquipmentIds: columnToReactivate.compatibleEquipment?.map((e) => e.id) ?? []
        },
        columnToReactivate.version
      );
      toast.success(t("chromatographyColumns.reactivatedToast", { code: columnToReactivate.code }));
      focusTabsRef.current = true;
      setColumnToReactivate(null);
      await loadData();
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        focusTabsRef.current = true;
        setColumnToReactivate(null);
        toast.error(t("chromatographyColumns.statusChangedConflict"));
        await loadData();
      } else {
        toast.error(getErrorMessage(err, t("chromatographyColumns.reactivateError")));
      }
    } finally {
      setStatusChanging(false);
    }
  };

  const showLaboratory = !selectedLabCode && scopeOptions.length > 1;

  const labSelect = scopeOptions.length > 1 ? (
    <LabScopeSelect
      value={selectedLabCode}
      options={scopeOptions}
      allLabel={t(viewsEverySection ? "scope.allLabs" : "scope.allAssigned", { ns: "common" })}
      onChange={(nextCode) => setSelectedLabCode(nextCode)}
    />
  ) : undefined;

  const addButton = canManage ? (
    <Button
      variant="contained"
      startIcon={<AddIcon />}
      onClick={handleOpenAdd}
      fullWidth={isPhone}
      sx={{ fontWeight: 600, textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined } }}
    >
      {t("chromatographyColumns.addColumn")}
    </Button>
  ) : null;

  const statusTabs = !(loadError && !columns) && (
    loading && !columns ? (
      <Skeleton variant="rounded" height={36} sx={{ maxWidth: 320 }} />
    ) : (
      <Box sx={{ overflowX: "auto", maxWidth: "100%" }}>
        <ToggleButtonGroup
          ref={statusTabsRef}
          size="small"
          exclusive
          value={statusTab}
          aria-label={t("chromatographyColumns.statusFilterAria")}
          onChange={(_, next: StatusTab | null) => {
            if (next) setStatusTab(next);
          }}
          sx={{
            bgcolor: "background.paper",
            "& .MuiToggleButton-root.Mui-selected": { fontWeight: 700, color: "primary.main" }
          }}
        >
          <ToggleButton value="ALL" sx={{ textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: 36 }, px: 1.75 }}>
            {t("chromatographyColumns.tabs.all")}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>
              {counts.all}
            </Box>
          </ToggleButton>
          <ToggleButton value="ACTIVE" sx={{ textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: 36 }, px: 1.75 }}>
            {t("chromatographyColumns.tabs.active")}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>
              {counts.active}
            </Box>
          </ToggleButton>
          <ToggleButton value="INACTIVE" sx={{ textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: 36 }, px: 1.75 }}>
            {t("chromatographyColumns.tabs.inactive")}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>
              {counts.inactive}
            </Box>
          </ToggleButton>
        </ToggleButtonGroup>
      </Box>
    )
  );

  const tableColumns: RegisterColumn<ChromatographyColumnDto>[] = [
    {
      key: "isActive",
      label: t("chromatographyColumns.columns.status"),
      sortable: true,
      width: "1%",
      nowrap: true,
      sortValue: (col) => (col.isActive ? 0 : 1),
      render: (col) => (
        <StatusBadge
          status={col.isActive ? "Active" : "Inactive"}
          label={col.isActive ? t("common.active") : t("common.inactive")}
        />
      )
    },
    {
      key: "code",
      label: t("chromatographyColumns.columns.code"),
      sortable: true,
      nowrap: true,
      render: (col) =>
        canManage ? (
          <Link
            component="button"
            type="button"
            underline="hover"
            onClick={(e) => {
              e.stopPropagation();
              handleOpenEdit(col);
            }}
            sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, fontSize: "0.875rem", textAlign: "start" }}
          >
            <Ltr>{col.code}</Ltr>
          </Link>
        ) : (
          <Typography component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, fontSize: "0.875rem" }}>
            <Ltr>{col.code}</Ltr>
          </Typography>
        )
    },
    {
      key: "name",
      label: t("chromatographyColumns.columns.name"),
      sortable: true,
      render: (col) => (
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{col.name}</Typography>
          {showLaboratory && (
            <Typography variant="caption" color="text.secondary">
              {resolveSectionDisplay(col.sectionId, col.section)}
            </Typography>
          )}
        </Box>
      )
    },
    {
      key: "uspDesignation",
      label: t("chromatographyColumns.columns.usp"),
      sortable: true,
      width: "1%",
      nowrap: true,
      render: (col) =>
        col.uspDesignation ? (
          <Chip label={col.uspDesignation} size="small" variant="outlined" sx={{ fontWeight: 600, fontSize: 12 }} />
        ) : (
          <Typography variant="body2" color="text.secondary">{t("common.dash")}</Typography>
        )
    },
    {
      key: "serialNumber",
      label: t("chromatographyColumns.columns.serialNumber"),
      sortable: true,
      nowrap: true,
      render: (col) =>
        col.serialNumber ? (
          <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontSize: "0.85rem" }}>
            <Ltr>{col.serialNumber}</Ltr>
          </Box>
        ) : (
          <Typography variant="body2" color="text.secondary">{t("common.dash")}</Typography>
        )
    },
    {
      key: "compatibleEquipment",
      label: t("chromatographyColumns.columns.compatibleEquipment"),
      render: (col) =>
        col.compatibleEquipment && col.compatibleEquipment.length > 0 ? (
          <Stack useFlexGap direction="row" spacing={0.5} sx={{ flexWrap: "wrap", gap: 0.5 }}>
            {col.compatibleEquipment.map((eq) => (
              <Tooltip key={eq.id} title={`${eq.code}: ${eq.name}`}>
                <Chip
                  label={eq.code}
                  size="small"
                  variant="outlined"
                  sx={{ fontSize: 12, height: 22, fontFamily: monospaceFontFamily }}
                />
              </Tooltip>
            ))}
          </Stack>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ fontStyle: "italic" }}>
            {t("chromatographyColumns.noneLinked")}
          </Typography>
        )
    }
  ];

  const filtersActive = (columns?.length ?? 0) > 0 && (Boolean(searchQuery.trim()) || statusTab !== "ALL" || selectedSectionId != null);

  const embeddedToolbar = (
    <Box sx={{ p: 1.5, borderBottom: "1px solid", borderColor: "divider", bgcolor: "background.paper" }}>
      <FilterBar
        embedded
        search={searchQuery}
        onSearch={setSearchQuery}
        placeholder={t("chromatographyColumns.searchPlaceholder")}
        resultCount={filteredColumns.length}
        loading={loading}
        onRefresh={() => void loadData()}
        refreshing={loading}
      />
    </Box>
  );

  return (
    <LabPage
      title={t("chromatographyColumns.title")}
      titleAside={labSelect}
      actions={addButton}
      kpis={statusTabs}
    >
      {outageSources.length > 0 && (
        <PartialOutageBanner sources={outageSources} onRetry={() => void loadData()} />
      )}

      {loadError && (
        <LoadErrorAlert message={loadError} onRetry={() => void loadData()} />
      )}

      {!(loadError && !columns) && (
        <RegisterTable
          toolbar={embeddedToolbar}
          columns={tableColumns}
          rows={filteredColumns}
          getRowId={(col) => col.id}
          rowActionsLabel={(col) => col.code}
          loading={loading && !columns}
          onRowClick={canManage ? handleOpenEdit : undefined}
          rowActions={(col) => [
            ...(canManage ? [{ label: t("common.edit"), onClick: () => handleOpenEdit(col) }] : []),
            ...(canSeeHistory ? [{ label: t("chromatographyColumns.historyAction"), onClick: () => setHistoryFor(col) }] : []),
            ...(canManage && col.isActive
              ? [{ label: t("common.deactivate"), onClick: () => setColumnToDeactivate(col), danger: true }]
              : []),
            ...(canManage && !col.isActive
              ? [{ label: t("chromatographyColumns.reactivate"), onClick: () => setColumnToReactivate(col) }]
              : [])
          ]}
          empty={
            filtersActive
              ? {
                  title: t("chromatographyColumns.emptyFilteredTitle"),
                  description: t("chromatographyColumns.emptyFilteredDesc")
                }
              : {
                  title: t("chromatographyColumns.emptyTitle"),
                  description: t("chromatographyColumns.emptyDesc"),
                  action: addButton ?? undefined
                }
          }
        />
      )}

      <ChromatographyColumnDialog
        open={dialogOpen}
        editingColumn={editingColumn}
        mySections={mySections}
        allSections={sections}
        chromatographyEquipment={chromatographyEquipment}
        defaultSectionId={selectedSectionId ?? ""}
        onClose={() => setDialogOpen(false)}
        onSaved={loadData}
        onReloaded={() => void loadData()}
      />

      <ConfirmationDialog
        open={Boolean(columnToDeactivate)}
        title={t("chromatographyColumns.deactivateTitle")}
        message={t("chromatographyColumns.deactivateMessage", {
          code: columnToDeactivate?.code ?? "",
          name: columnToDeactivate?.name ?? ""
        })}
        destructive
        loading={statusChanging}
        confirmText={statusChanging ? t("common.deactivating") : t("common.deactivate")}
        onConfirm={() => void handleConfirmDeactivate()}
        onCancel={() => {
          if (!statusChanging) setColumnToDeactivate(null);
        }}
        onClosed={focusTabsIfDone}
      />

      <ConfirmationDialog
        open={Boolean(columnToReactivate)}
        title={t("chromatographyColumns.reactivateTitle")}
        message={t("chromatographyColumns.reactivateMessage", {
          code: columnToReactivate?.code ?? "",
          name: columnToReactivate?.name ?? ""
        })}
        loading={statusChanging}
        confirmText={t("chromatographyColumns.reactivate")}
        onConfirm={() => void handleConfirmReactivate()}
        onCancel={() => {
          if (!statusChanging) setColumnToReactivate(null);
        }}
        onClosed={focusTabsIfDone}
      />

      <AuditHistoryDialog
        open={historyFor != null}
        onClose={() => setHistoryFor(null)}
        entityName="ChromatographyColumn"
        entityId={historyFor?.id ?? null}
        recordName={historyFor?.code}
      />
    </LabPage>
  );
}
