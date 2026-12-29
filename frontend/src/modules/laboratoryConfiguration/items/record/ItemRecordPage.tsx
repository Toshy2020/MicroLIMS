import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Box, Breadcrumbs, Divider, Link, Skeleton, Stack, Typography, useMediaQuery, useTheme } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { AuditHistoryList } from "../../../../components/AuditHistoryDialog";
import { useBreadcrumb } from "../../../../components/breadcrumbContext";
import { ChangeReasonDialog } from "../../../../components/config/ChangeReasonDialog";
import { ConfirmationDialog } from "../../../../components/ConfirmationDialog";
import { DirectionalIcon } from "../../../../components/DirectionalIcon";
import { DraftGuard } from "../../../../components/DraftGuard";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { LabPage, PartialOutageBanner } from "../../../../components/lab";
import { CategoryBadge, StatusBadge } from "../../../../components/StatusBadge";
import { useHasPermission } from "../../../../contexts/AuthContext";
import { useFocusPageHeading } from "../../../../hooks/useFocusHeading";
import { noteOwnSave } from "../../../../hooks/useRecordChanged";
import { useTranslation } from "../../../../i18n";
import { AccessNotAvailable } from "../../../../pages/AccessNotAvailable";
import { PERMISSIONS } from "../../../../routes/routes";
import { isReasonRequiredError } from "../../../../services/apiClient";
import { backTo, positiveInt } from "../../../retention/pageAddress";
import { useTrackRecent } from "../../../navigation/useTrackRecent";
import { AddItemDialog } from "../components/AddItemDialog";
import { ItemAssignedTestsSection } from "../components/ItemAssignedTestsSection";
import { ItemPreparationConfigurationSection } from "../components/ItemPreparationConfigurationSection";
import { ItemSpecificationsSection } from "../components/ItemSpecificationsSection";
import { NotApplicableTestsSection } from "../components/NotApplicableTestsSection";
import { SupplierAttributesSection } from "../components/SupplierAttributesSection";
import { UploadItemDocumentDialog } from "../components/UploadItemDocumentDialog";
import type { AddItemSavePayload } from "../components/useAddItemForm";
import { apiErrorMessage, countItemLimits, parseItemRecordTab, type ItemRecordTab } from "../itemRegisterHelpers";
import { ItemService, type Item, type ItemSaveRequest } from "../services/ItemService";
import { ItemDocumentsSection } from "./ItemDocumentsSection";
import { ItemOverviewSection } from "./ItemOverviewSection";
import { ItemRecordActions } from "./ItemRecordActions";
import { ItemRecordTabs } from "./ItemRecordTabs";
import { useItemRecordData } from "./useItemRecordData";

const LIST = "/laboratory-configuration/items";

type PendingItemReasonAction =
  | { kind: "delete"; item: Item }
  | { kind: "freeze"; item: Item }
  | { kind: "unfreeze"; item: Item }
  | { kind: "edit"; id: number; name: string; payload: ItemSaveRequest; version?: number };

export function ItemRecordPage() {
  const { id: rawId = "" } = useParams();
  const back = backTo(LIST, useLocation().state);
  const id = positiveInt(rawId);
  if (id === undefined) return <AccessNotAvailable />;
  return <ItemRecord key={id} id={id} back={back} />;
}

function ItemRecord({ id, back }: { id: number; back: string }) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const canManageItem = useHasPermission(PERMISSIONS.ITEMS_MANAGE);
  const canManageSpecs = useHasPermission(PERMISSIONS.MASTER_DATA_MANAGE);
  const canUploadDocs = useHasPermission(PERMISSIONS.ITEMS_DOCUMENT_UPLOAD);
  const canSeeHistory = useHasPermission(PERMISSIONS.AUDIT_VIEW);

  useTrackRecent("item", id);

  const {
    items, documents, docsError, prepConfig, prepError, naRecords,
    outageSources, loading, loadError, loadAll, reloadDocuments, reloadPrep, reloadNa
  } = useItemRecordData(id);

  const item = useMemo(() => items?.find((x) => x.id === id) ?? null, [items, id]);
  const tab = parseItemRecordTab(searchParams.get("tab"));
  const [loadedSpecsCount, setLoadedSpecsCount] = useState<number | null>(null);
  const [pendingTab, setPendingTab] = useState<ItemRecordTab | null>(null);

  const applyTab = useCallback(
    (next: ItemRecordTab) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          params.set("tab", next);
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  useBreadcrumb(item ? item.code : null, false, true);

  const focusedOnceRef = useRef(false);
  const focusPageHeading = useFocusPageHeading(loading ? "loading" : item ? `ready-${item.id}` : "missing");
  useEffect(() => {
    if (!focusedOnceRef.current) {
      focusedOnceRef.current = true;
      focusPageHeading();
    }
  }, [focusPageHeading]);

  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [startFromExisting, setStartFromExisting] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pendingReasonAction, setPendingReasonAction] = useState<PendingItemReasonAction | null>(null);
  const [reasonSubmitting, setReasonSubmitting] = useState(false);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [createdCopyId, setCreatedCopyId] = useState<number | null>(null);
  const [deletedItemName, setDeletedItemName] = useState<string | null>(null);

  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const dirtySetter = useCallback(
    (name: string) => (value: boolean) =>
      setDirty((prev) => (Boolean(prev[name]) === value ? prev : { ...prev, [name]: value })),
    []
  );
  const [dirtyFor] = useState(() => ({
    dialog: dirtySetter("dialog"),
    reason: dirtySetter("reason"),
    tests: dirtySetter("tests"),
    specs: dirtySetter("specs"),
    na: dirtySetter("na"),
    attrs: dirtySetter("attrs"),
    upload: dirtySetter("upload"),
    prep: dirtySetter("prep")
  }));
  const anyDirty = Object.values(dirty).some(Boolean);

  const setTab = useCallback(
    (next: ItemRecordTab) => {
      if (next === tab) return;
      if (anyDirty) {
        setPendingTab(next);
        return;
      }
      applyTab(next);
    },
    [tab, anyDirty, applyTab]
  );

  useEffect(() => {
    if (createdCopyId === null || addDialogOpen || anyDirty) return;
    const nextId = createdCopyId;
    setCreatedCopyId(null);
    navigate(`${LIST}/${nextId}`, { state: { from: back } });
  }, [createdCopyId, addDialogOpen, anyDirty, navigate, back]);

  useEffect(() => {
    if (deletedItemName === null || pendingReasonAction !== null || anyDirty) return;
    const name = deletedItemName;
    setDeletedItemName(null);
    toast.success(t("items.page.messages.deleted", { name }));
    navigate(back, { replace: true });
  }, [deletedItemName, pendingReasonAction, anyDirty, navigate, back, t]);

  const restoreFocus = useCallback(() => {
    const el = restoreFocusRef.current;
    restoreFocusRef.current = null;
    window.setTimeout(() => {
      if (el && document.contains(el)) el.focus();
      else editButtonRef.current?.focus();
    }, 0);
  }, []);

  const grades = useMemo(() => {
    if (!item) return [];
    const declaredGrades = (item as Item & { grades?: unknown }).grades;
    if (Array.isArray(declaredGrades)) return declaredGrades as string[];
    const set = new Set<string>();
    for (const s of item.specifications || []) {
      if (s.grade && s.grade.trim()) set.add(s.grade.trim());
    }
    return Array.from(set).sort();
  }, [item]);

  const approvedNaRecords = useMemo(
    () => naRecords.filter((r) => r.status === "Approved").map((r) => ({ testCode: r.testCode, grade: r.grade })),
    [naRecords]
  );

  const handleSaveItem = async (itemData: AddItemSavePayload): Promise<void | "reasonRequired"> => {
    setMessage(null);
    const basePayload: ItemSaveRequest = {
      name: itemData.name,
      code: itemData.code,
      category: itemData.category,
      sopNumber: itemData.sopNumber,
      assignedTests: itemData.testCodes.map((tc) => ({ testCode: tc, displayName: tc })),
      minSampleQuantity: itemData.minSampleQuantity,
      minRetestSampleQuantity: itemData.minRetestSampleQuantity,
      minSampleQuantityUnit: itemData.minSampleQuantityUnit
    };

    if (editingItem) {
      const targetVersion = itemData.version ?? editingItem.version;
      try {
        await ItemService.update(editingItem.id, basePayload, targetVersion);
        noteOwnSave("item", editingItem.id);
        setMessage({ text: t("items.page.messages.updated", { name: itemData.name }), ok: true });
      } catch (e: unknown) {
        if (isReasonRequiredError(e)) {
          setReasonError(null);
          setPendingReasonAction({ kind: "edit", id: editingItem.id, name: itemData.name, payload: basePayload, version: targetVersion });
          return "reasonRequired";
        }
        throw e;
      }
    } else {
      const created = await ItemService.create(itemData.copyFrom ? { ...basePayload, copyFrom: itemData.copyFrom } : basePayload);
      setMessage({ text: t("items.page.messages.created", { name: itemData.name }), ok: true });
      setCreatedCopyId(created.id);
    }
    await loadAll();
  };

  const handleConfirmReasonAction = async (reason: string) => {
    if (!pendingReasonAction) return;
    setReasonSubmitting(true);
    setReasonError(null);
    try {
      if (pendingReasonAction.kind === "delete") {
        await ItemService.remove(pendingReasonAction.item.id, reason);
        setDeletedItemName(pendingReasonAction.item.name);
        setPendingReasonAction(null);
        return;
      }
      if (pendingReasonAction.kind === "freeze") {
        await ItemService.freeze(pendingReasonAction.item.id, reason);
        setMessage({ text: t("items.page.messages.frozen", { name: pendingReasonAction.item.name }), ok: true });
      } else if (pendingReasonAction.kind === "unfreeze") {
        await ItemService.unfreeze(pendingReasonAction.item.id, reason);
        setMessage({ text: t("items.page.messages.unfrozen", { name: pendingReasonAction.item.name }), ok: true });
      } else {
        await ItemService.update(pendingReasonAction.id, pendingReasonAction.payload, pendingReasonAction.version, reason);
        noteOwnSave("item", pendingReasonAction.id);
        setMessage({ text: t("items.page.messages.updated", { name: pendingReasonAction.name }), ok: true });
        setAddDialogOpen(false);
        setAddFromExistingReset();
      }
      setPendingReasonAction(null);
      restoreFocus();
      await loadAll();
    } catch (e: unknown) {
      setReasonError(apiErrorMessage(e, t("items.page.actionError")));
    } finally {
      setReasonSubmitting(false);
    }
  };

  const setAddFromExistingReset = () => setStartFromExisting(false);

  const backLink = (crumb?: string) => (
    <Breadcrumbs
      aria-label={t("breadcrumb.label", { ns: "common" })}
      separator={<DirectionalIcon><ChevronRightIcon sx={{ fontSize: 16 }} /></DirectionalIcon>}
      sx={{ fontSize: 13 }}
    >
      <Link component={RouterLink} to={back} sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, py: 0.5, minHeight: { xs: 44, sm: 24 } }}>
        <DirectionalIcon><ArrowBackIcon sx={{ fontSize: 16 }} /></DirectionalIcon>
        {t("itemsRecord.breadcrumbBack")}
      </Link>
      <Box component="span" aria-current="page" sx={{ color: "text.secondary" }}>
        {crumb ?? t("itemsRecord.breadcrumbBack")}
      </Box>
    </Breadcrumbs>
  );

  if (loading && !items) {
    return (
      <LabPage title={t("itemsRecord.breadcrumbBack")} lead={backLink()}>
        <Skeleton variant="rounded" height={110} />
        <Skeleton variant="rounded" height={260} />
      </LabPage>
    );
  }
  if (loadError && !items) {
    return (
      <LabPage title={t("itemsRecord.breadcrumbBack")} lead={backLink()}>
        <LoadErrorAlert message={loadError} onRetry={() => void loadAll()} />
      </LabPage>
    );
  }
  if (!item) return <AccessNotAvailable />;

  const assignedCount = item.assignedTests?.length ?? 0;
  const specsCount = loadedSpecsCount ?? countItemLimits(item);

  return (
    <LabPage
      title={`${item.code} · ${item.name}`}
      lead={backLink(item.code)}
      actions={
        <ItemRecordActions
          item={item}
          canManage={canManageItem}
          editButtonRef={editButtonRef}
          moreButtonRef={moreButtonRef}
          restoreFocusRef={restoreFocusRef}
          onEdit={() => { setEditingItem(item); setStartFromExisting(false); setAddDialogOpen(true); }}
          onCopy={() => { setEditingItem(null); setStartFromExisting(true); setAddDialogOpen(true); }}
          onFreezeToggle={() => { setReasonError(null); setPendingReasonAction({ kind: item.isActive ? "freeze" : "unfreeze", item }); }}
          onDelete={() => { setReasonError(null); setPendingReasonAction({ kind: "delete", item }); }}
        />
      }
    >
      <DraftGuard dirty={anyDirty && deletedItemName === null} guardSearch={false} />
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", mt: -1 }}>
        <StatusBadge status={item.isActive ? "Active" : "Frozen"} />
        <CategoryBadge category={item.category} />
        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {[item.sopNumber || null, t("itemsRecord.assignedTestsMeta", { count: assignedCount })].filter(Boolean).join(" · ")}
        </Typography>
      </Stack>

      {outageSources.length > 0 && <PartialOutageBanner sources={outageSources} onRetry={() => void loadAll()} />}
      {loadError && <LoadErrorAlert message={loadError} onRetry={() => void loadAll()} />}
      {message && <Alert severity={message.ok ? "success" : "error"} onClose={() => setMessage(null)}>{message.text}</Alert>}

      <ItemRecordTabs
        tab={tab}
        isPhone={isPhone}
        testsCount={assignedCount}
        specsCount={specsCount}
        docsCount={documents.length}
        docsFailed={docsError}
        onChange={setTab}
      />

      {tab === "overview" && (
        <ItemOverviewSection item={item} specsCount={specsCount} documents={documents} docsError={docsError} prepConfig={prepConfig} prepError={prepError} onNavigateTab={setTab} />
      )}
      {tab === "tests" && (
        <ItemAssignedTestsSection key={item.id} item={item} readOnly={!canManageItem} onDirtyChange={dirtyFor.tests} onSaved={() => void loadAll()} />
      )}
      {tab === "specifications" && (
        <ItemSpecificationsSection
          item={item}
          readOnly={!canManageSpecs}
          approvedNaRecords={approvedNaRecords}
          onSpecsCountChange={setLoadedSpecsCount}
          onDirtyChange={dirtyFor.specs}
          onSpecsChanged={() => { void loadAll(); void reloadNa(); }}
        />
      )}
      {tab === "records" && (
        <Stack spacing={4}>
          <NotApplicableTestsSection
            itemId={item.id}
            itemCode={item.code}
            itemName={item.name}
            assignedTests={item.assignedTests || []}
            grades={grades}
            onDirtyChange={dirtyFor.na}
            onChanged={() => void reloadNa()}
          />
          <Divider />
          <SupplierAttributesSection itemId={item.id} grades={grades} onDirtyChange={dirtyFor.attrs} />
        </Stack>
      )}
      {tab === "documents" && (
        <ItemDocumentsSection itemId={item.id} documents={documents} docsError={docsError} canUpload={canUploadDocs} onRetry={() => void reloadDocuments()} onUploadClick={() => setUploadOpen(true)} />
      )}
      {tab === "preparation" && (
        <ItemPreparationConfigurationSection itemId={item.id} itemName={item.name} onDirtyChange={dirtyFor.prep} onChanged={() => void reloadPrep()} />
      )}
      {tab === "audit" && (
        canSeeHistory ? (
          <AuditHistoryList entityName="Item" entityId={item.id} note={t("itemsRecord.historySpecNote")} />
        ) : (
          <Alert severity="info">{t("itemsRecord.historyNoPermission")}</Alert>
        )
      )}

      <AddItemDialog
        open={addDialogOpen}
        itemToEdit={editingItem}
        onItemReloaded={setEditingItem}
        existingItems={items ?? []}
        startFromExisting={startFromExisting}
        onDirtyChange={dirtyFor.dialog}
        onExited={() => { if (!pendingReasonAction) restoreFocus(); }}
        onClose={() => { setAddDialogOpen(false); setStartFromExisting(false); }}
        onSave={handleSaveItem}
      />

      <UploadItemDocumentDialog open={uploadOpen} itemId={item.id} itemName={item.name} onDirtyChange={dirtyFor.upload} onClose={() => setUploadOpen(false)} onSuccess={() => void reloadDocuments()} />

      <ChangeReasonDialog
        open={pendingReasonAction !== null}
        title={
          pendingReasonAction?.kind === "delete"
            ? t("items.page.reasonDialog.deleteTitle", { name: pendingReasonAction.item.name })
            : pendingReasonAction?.kind === "freeze"
              ? t("items.page.reasonDialog.freezeTitle", { name: pendingReasonAction.item.name })
              : pendingReasonAction?.kind === "unfreeze"
                ? t("items.page.reasonDialog.unfreezeTitle", { name: pendingReasonAction.item.name })
                : pendingReasonAction
                  ? t("items.page.reasonDialog.editTitle", { name: pendingReasonAction.name })
                  : t("items.page.reasonDialog.defaultTitle")
        }
        message={
          pendingReasonAction?.kind === "delete"
            ? t("items.page.reasonDialog.deleteMessage")
            : pendingReasonAction?.kind === "freeze"
              ? t("items.page.reasonDialog.freezeMessage")
              : pendingReasonAction?.kind === "unfreeze"
                ? t("items.page.reasonDialog.unfreezeMessage")
                : t("items.page.reasonDialog.editMessage")
        }
        confirmText={
          pendingReasonAction?.kind === "delete"
            ? t("items.page.reasonDialog.confirmDelete")
            : pendingReasonAction?.kind === "freeze"
              ? t("items.page.reasonDialog.confirmFreeze")
              : pendingReasonAction?.kind === "unfreeze"
                ? t("items.page.reasonDialog.confirmUnfreeze")
                : t("items.page.reasonDialog.confirmEdit")
        }
        loading={reasonSubmitting}
        error={reasonError}
        onDirtyChange={dirtyFor.reason}
        onCancel={() => {
          if (!reasonSubmitting) {
            const wasEdit = pendingReasonAction?.kind === "edit";
            setPendingReasonAction(null);
            setReasonError(null);
            if (!wasEdit) restoreFocus();
          }
        }}
        onConfirm={handleConfirmReasonAction}
      />

      <ConfirmationDialog
        open={pendingTab !== null}
        destructive
        title={t("components.benchDialog.discardTitle", { ns: "common" })}
        message={t("components.benchDialog.discardMessage", { ns: "common" })}
        confirmText={t("components.benchDialog.discardConfirm", { ns: "common" })}
        onCancel={() => setPendingTab(null)}
        onConfirm={() => {
          const next = pendingTab;
          setPendingTab(null);
          if (next) {
            setDirty({});
            applyTab(next);
          }
        }}
      />
    </LabPage>
  );
}
