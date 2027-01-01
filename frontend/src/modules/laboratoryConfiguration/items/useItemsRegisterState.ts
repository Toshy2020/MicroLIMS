import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTableState } from "../../../components/lab/table/useTableState";
import { useHasPermission } from "../../../contexts/AuthContext";
import { noteOwnSave } from "../../../hooks/useRecordChanged";
import { useTranslation } from "../../../i18n";
import { isReasonRequiredError } from "../../../services/apiClient";
import { PERMISSIONS } from "../../../routes/routes";
import {
  apiErrorMessage,
  matchesItemStatusTab,
  parseItemRecordTab,
  parseItemStatusTab,
  type ItemStatusTab
} from "./itemRegisterHelpers";
import { ItemService, type CopyItemOptions, type Item, type ItemSaveRequest } from "./services/ItemService";

export const ITEMS_TABLE_KEY = "labConfig.items";
export const ITEMS_DEFAULT_COLUMNS = ["isActive", "code", "name", "category", "sopNumber", "tests", "specs"];
const ITEMS_TABLE_DEFAULTS = { columns: ITEMS_DEFAULT_COLUMNS, sort: { key: "code", direction: "asc" as const } };
const ITEMS_TABLE_OPTIONS = { ignoreParams: ["status", "item", "tab"] };
export const ITEMS_BASE_PATH = "/laboratory-configuration/items";

export type PendingItemReasonAction =
  | { kind: "delete"; item: Item }
  | { kind: "freeze"; item: Item }
  | { kind: "unfreeze"; item: Item }
  | { kind: "edit"; id: number; name: string; payload: ItemSaveRequest; version?: number };

export function useItemsRegisterState() {
  const { t } = useTranslation("labConfig");
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const canManage = useHasPermission(PERMISSIONS.ITEMS_MANAGE);
  const tableState = useTableState(ITEMS_TABLE_KEY, ITEMS_TABLE_DEFAULTS, ITEMS_TABLE_OPTIONS);

  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const loadedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const loadItems = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setRefreshFailed(false);
    if (!loadedRef.current) setLoadError(null);
    ItemService.getAll(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        loadedRef.current = true;
        setItems(data);
        setHasLoaded(true);
        setLoadError(null);
        setRefreshFailed(false);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted || axios.isCancel(e)) return;
        if (loadedRef.current) {
          setRefreshFailed(true);
        } else {
          setLoadError(apiErrorMessage(e, t("items.page.loadError")));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
  }, [t]);

  useEffect(() => {
    loadItems();
    return () => abortRef.current?.abort();
  }, [loadItems]);

  // Redirect legacy ?item=<id>&tab=<tab> straight to /laboratory-configuration/items/:id keeping remaining query in state.from.
  const itemParam = searchParams.get("item");
  useEffect(() => {
    if (itemParam === null || !/^\d+$/.test(itemParam)) return;
    const id = Number(itemParam);
    if (!Number.isInteger(id) || id <= 0) return;
    const next = new URLSearchParams(searchParams);
    const rawTab = next.get("tab");
    next.delete("item");
    next.delete("tab");
    const backQuery = next.toString();
    const from = `${ITEMS_BASE_PATH}${backQuery ? `?${backQuery}` : ""}`;
    const targetTab = rawTab ? `?tab=${encodeURIComponent(parseItemRecordTab(rawTab))}` : "";
    navigate(`${ITEMS_BASE_PATH}/${id}${targetTab}`, { replace: true, state: { from } });
  }, [itemParam, searchParams, navigate]);

  const statusTab: ItemStatusTab = parseItemStatusTab(searchParams.get("status"));
  const searchQuery = tableState.state.search;
  const categoryFilter = typeof tableState.state.filters.category === "string" ? tableState.state.filters.category : "ALL";

  const counts = useMemo<Record<ItemStatusTab, number>>(
    () => ({
      all: items.length,
      active: items.filter((i) => i.isActive).length,
      frozen: items.filter((i) => !i.isActive).length
    }),
    [items]
  );

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (!matchesItemStatusTab(item, statusTab)) return false;
      if (categoryFilter !== "ALL" && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.name?.toLowerCase().includes(q) ||
        item.code?.toLowerCase().includes(q) ||
        item.sopNumber?.toLowerCase().includes(q)
      );
    });
  }, [items, statusTab, categoryFilter, searchQuery]);

  const setStatusTab = useCallback(
    (nextStatus: ItemStatusTab) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (nextStatus === "all") next.delete("status");
          else next.set("status", nextStatus);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const clearFilters = useCallback(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("status");
        next.delete("q");
        next.delete("f.category");
        next.delete("page");
        return next;
      },
      { replace: true }
    );
  }, [setSearchParams]);

  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addFromExisting, setAddFromExisting] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [pendingReasonAction, setPendingReasonAction] = useState<PendingItemReasonAction | null>(null);
  const [reasonSubmitting, setReasonSubmitting] = useState(false);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [openCreatedId, setOpenCreatedId] = useState<number | null>(null);

  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const dirtySetter = useCallback(
    (name: string) => (value: boolean) =>
      setDirty((prev) => (Boolean(prev[name]) === value ? prev : { ...prev, [name]: value })),
    []
  );
  const [dirtyFor] = useState(() => ({
    dialog: dirtySetter("dialog"),
    reason: dirtySetter("reason")
  }));
  const anyDirty = Object.values(dirty).some(Boolean);
  const currentListUrl = `${location.pathname}${location.search}`;

  useEffect(() => {
    if (openCreatedId === null || addDialogOpen || anyDirty) return;
    const nextId = openCreatedId;
    setOpenCreatedId(null);
    navigate(`${ITEMS_BASE_PATH}/${nextId}`, { state: { from: currentListUrl } });
  }, [openCreatedId, addDialogOpen, anyDirty, navigate, currentListUrl]);

  const statusTabsRef = useRef<HTMLDivElement | null>(null);
  const focusTabsRef = useRef(false);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const newFromExistingRef = useRef<HTMLButtonElement | null>(null);

  const restoreFocusAfterClose = useCallback(() => {
    if (focusTabsRef.current) {
      focusTabsRef.current = false;
      const container = statusTabsRef.current;
      const target =
        container?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        container?.querySelector<HTMLElement>('[role="combobox"]');
      window.setTimeout(() => target?.focus(), 0);
      return;
    }
    const trigger = restoreFocusRef.current;
    restoreFocusRef.current = null;
    window.setTimeout(() => {
      if (trigger && document.contains(trigger)) trigger.focus();
      else addButtonRef.current?.focus();
    }, 0);
  }, []);

  const captureAnchor = (id: number, anchor?: HTMLElement) => {
    if (anchor) {
      restoreFocusRef.current = anchor;
      return;
    }
    const rowEl = document.querySelector<HTMLElement>(`[data-row-id="${id}"] button`);
    if (rowEl) restoreFocusRef.current = rowEl;
  };

  const handleOpenAdd = () => {
    restoreFocusRef.current = addButtonRef.current;
    setEditingItem(null);
    setAddFromExisting(false);
    setAddDialogOpen(true);
  };

  const handleOpenAddFromExisting = () => {
    restoreFocusRef.current = newFromExistingRef.current;
    setEditingItem(null);
    setAddFromExisting(true);
    setAddDialogOpen(true);
  };

  const handleOpenEdit = (item: Item, anchor?: HTMLElement) => {
    captureAnchor(item.id, anchor);
    setEditingItem(item);
    setAddFromExisting(false);
    setAddDialogOpen(true);
  };

  const handleDeleteItem = (item: Item, anchor?: HTMLElement) => {
    setMessage(null);
    setReasonError(null);
    captureAnchor(item.id, anchor);
    setPendingReasonAction({ kind: "delete", item });
  };

  const handleToggleFreezeItem = (item: Item, anchor?: HTMLElement) => {
    setMessage(null);
    setReasonError(null);
    captureAnchor(item.id, anchor);
    setPendingReasonAction({ kind: item.isActive ? "freeze" : "unfreeze", item });
  };

  const handleSaveItem = async (itemData: {
    name: string;
    code: string;
    category: string;
    sopNumber: string;
    testCodes: string[];
    minSampleQuantity?: number | null;
    minRetestSampleQuantity?: number | null;
    minSampleQuantityUnit?: string | null;
    copyFrom?: CopyItemOptions | null;
    version?: number;
  }): Promise<void | "reasonRequired"> => {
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
          setPendingReasonAction({
            kind: "edit",
            id: editingItem.id,
            name: itemData.name,
            payload: basePayload,
            version: targetVersion
          });
          return "reasonRequired";
        }
        throw e;
      }
    } else {
      const createPayload: ItemSaveRequest = itemData.copyFrom
        ? { ...basePayload, copyFrom: itemData.copyFrom }
        : basePayload;
      const created = await ItemService.create(createPayload);
      setMessage({ text: t("items.page.messages.created", { name: itemData.name }), ok: true });
      setOpenCreatedId(created.id);
    }
    loadItems();
  };

  const handleConfirmReasonAction = async (reason: string) => {
    if (!pendingReasonAction) return;
    setReasonSubmitting(true);
    setReasonError(null);
    try {
      if (pendingReasonAction.kind === "delete") {
        await ItemService.remove(pendingReasonAction.item.id, reason);
        setMessage({ text: t("items.page.messages.deleted", { name: pendingReasonAction.item.name }), ok: true });
        if (statusTab !== "all") focusTabsRef.current = true;
      } else if (pendingReasonAction.kind === "freeze") {
        await ItemService.freeze(pendingReasonAction.item.id, reason);
        setMessage({ text: t("items.page.messages.frozen", { name: pendingReasonAction.item.name }), ok: true });
        if (statusTab !== "all") focusTabsRef.current = true;
      } else if (pendingReasonAction.kind === "unfreeze") {
        await ItemService.unfreeze(pendingReasonAction.item.id, reason);
        setMessage({ text: t("items.page.messages.unfrozen", { name: pendingReasonAction.item.name }), ok: true });
        if (statusTab !== "all") focusTabsRef.current = true;
      } else {
        await ItemService.update(
          pendingReasonAction.id,
          pendingReasonAction.payload,
          pendingReasonAction.version,
          reason
        );
        noteOwnSave("item", pendingReasonAction.id);
        setMessage({ text: t("items.page.messages.updated", { name: pendingReasonAction.name }), ok: true });
        setAddDialogOpen(false);
        setAddFromExisting(false);
      }
      setPendingReasonAction(null);
      restoreFocusAfterClose();
      loadItems();
    } catch (e: unknown) {
      setReasonError(apiErrorMessage(e, t("items.page.actionError")));
    } finally {
      setReasonSubmitting(false);
    }
  };

  const openRecord = useCallback(
    (item: Item, tab?: string) => {
      navigate(`${ITEMS_BASE_PATH}/${item.id}${tab ? `?tab=${tab}` : ""}`, { state: { from: currentListUrl } });
    },
    [navigate, currentListUrl]
  );

  return {
    canManage,
    tableState,
    items,
    loading,
    hasLoaded,
    loadError,
    refreshFailed,
    loadItems,
    statusTab,
    setStatusTab,
    clearFilters,
    searchQuery,
    categoryFilter,
    counts,
    visibleItems,
    editingItem,
    setEditingItem,
    addDialogOpen,
    setAddDialogOpen,
    addFromExisting,
    setAddFromExisting,
    message,
    setMessage,
    pendingReasonAction,
    setPendingReasonAction,
    reasonSubmitting,
    reasonError,
    setReasonError,
    dirtyFor,
    anyDirty,
    currentListUrl,
    statusTabsRef,
    addButtonRef,
    newFromExistingRef,
    restoreFocusAfterClose,
    handleOpenAdd,
    handleOpenAddFromExisting,
    handleOpenEdit,
    handleDeleteItem,
    handleToggleFreezeItem,
    handleSaveItem,
    handleConfirmReasonAction,
    openRecord
  };
}
