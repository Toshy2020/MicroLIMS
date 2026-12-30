import { useCallback, useEffect, useState, useMemo, useRef } from "react";
import { Box, Button, Alert, Grid, Typography, Stack } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { getErrorMessage } from "../../../utils/errorMessage";
import { MediaStatusTabs } from "./components/MediaStatusTabs";
import { PageHeader } from "../../../components/PageHeader";
import { useAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { OrganismOption } from "../../../hooks/useOrganisms";
import {
  MediaProductOption,
  MediaConfigurationItem,
  MediaIncubationConditionOption,
} from "./types/mediaConfigurationTypes";
import { MediaProductFilterBar } from "./components/MediaProductFilterBar";
import { MediaProductList } from "./components/MediaProductList";
import { MediaProductWorkspace, WORKSPACE_TABS } from "./components/MediaProductWorkspace";
import { MediaEvaluationPhotoSettingsCard } from "./components/MediaEvaluationPhotoSettingsCard";
import { AddMediaProductDialog } from "./dialogs/AddMediaProductDialog";
import { RenameMediaProductDialog } from "./dialogs/RenameMediaProductDialog";
import { ChangeMediaProductCodeDialog } from "./dialogs/ChangeMediaProductCodeDialog";
import { useTranslation } from "../../../i18n";

type StatusTab = "ALL" | "ACTIVE" | "INACTIVE";

export function MediaConfigurationPage({ embedded }: { embedded?: boolean } = {}) {
  const { t } = useTranslation("labConfig");
  const { role, permissions } = useAuth();
  const isManager = permissions.includes(PERMISSIONS.MASTER_DATA_MANAGE);
  const isSectionHead = role === "SectionHead";

  const [products, setProducts] = useState<MediaProductOption[]>([]);
  const [conditions, setConditions] = useState<MediaIncubationConditionOption[]>([]);
  const [configurations, setConfigurations] = useState<MediaConfigurationItem[]>([]);
  const [organisms, setOrganisms] = useState<OrganismOption[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<number>(WORKSPACE_TABS.overview);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  // Dialog states
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [renameProduct, setRenameProduct] = useState<MediaProductOption | null>(null);
  const [changeCodeProduct, setChangeCodeProduct] = useState<MediaProductOption | null>(null);

  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusTab, setStatusTab] = useState<StatusTab>("ACTIVE");
  const abortRef = useRef<AbortController | null>(null);

  // A failed load is never an empty list, and what was loaded before stays on screen.
  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    setLoadError(null);
    try {
      const [configs, prods, conditionList, orgList] = await Promise.all([
        masterDataOptions.getMediaConfigurations(signal),
        masterDataOptions.getMediaProducts(signal),
        masterDataOptions.getMediaIncubationConditions(undefined, signal),
        masterDataOptions.getOrganisms(signal),
      ]);
      if (signal.aborted) return;
      setConfigurations(configs);
      setProducts(prods);
      setConditions(conditionList);
      setOrganisms(orgList);
      setLoaded(true);
    } catch (err: unknown) {
      if (!signal.aborted) setLoadError(getErrorMessage(err, t("media.configPage.loadError")));
    }
  }, [t]);

  useEffect(() => {
    void loadData();
    return () => abortRef.current?.abort();
  }, [loadData]);

  const handleWorkspaceUpdated = (successMessage?: string) => {
    if (successMessage) setMessage({ text: successMessage, ok: true });
    void loadData();
  };

  const emptyListMessage = !loaded
    ? t("media.configPage.loading")
    : products.length === 0
      ? isManager
        ? t("media.configPage.emptyManager")
        : t("media.configPage.emptyViewer")
      : searchQuery.trim()
        ? t("media.configPage.emptySearch")
        : t("media.configPage.emptyStatus");

  // Client-side fast search by media name or code
  const searchedProducts = useMemo(() => {
    if (!searchQuery.trim()) return products;
    const q = searchQuery.toLowerCase().trim();
    return products.filter((p) => {
      const nameMatch = p.name?.toLowerCase().includes(q);
      const codeMatch = p.code?.toLowerCase().includes(q);
      return nameMatch || codeMatch;
    });
  }, [products, searchQuery]);

  const activeCount = searchedProducts.filter((p) => p.isActive !== false).length;
  const filteredProducts = searchedProducts.filter((p) => statusTab === "ALL" || (p.isActive !== false) === (statusTab === "ACTIVE"));
  const countOf = (n: number) => (loaded ? n : null);

  const selectedProduct = useMemo(() => {
    return products.find((p) => p.id === selectedProductId) || null;
  }, [products, selectedProductId]);

  const handleProductCreated = (newProduct: MediaProductOption) => {
    setMessage({ text: t("media.configPage.messages.created", { name: newProduct.name }), ok: true });
    setSelectedProductId(newProduct.id);
    // A new medium needs an incubation condition before it can be configured.
    setWorkspaceTab(WORKSPACE_TABS.conditions);
    void loadData();
  };

  const handleDeleteProduct = async (productToDelete: MediaProductOption) => {
    setMessage(null);
    try {
      await masterDataOptions.deleteMediaProduct(productToDelete.id);
      setMessage({ text: t("media.configPage.messages.deleted", { name: productToDelete.name }), ok: true });
      if (selectedProductId === productToDelete.id) {
        setSelectedProductId(null);
      }
      void loadData();
    } catch (err: unknown) {
      const text =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        t("media.configPage.messages.deleteError");
      setMessage({ text, ok: false });
    }
  };

  const handleSetProductActive = async (product: MediaProductOption, value: boolean) => {
    setMessage(null);
    try {
      await masterDataOptions.setMediaProductActive(product.id, value);
      setMessage({
        text: value
          ? t("media.configPage.messages.activated", { name: product.name })
          : t("media.configPage.messages.deactivated", { name: product.name }),
        ok: true
      });
      void loadData();
    } catch (err: unknown) {
      const text =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        t("media.configPage.messages.statusError");
      setMessage({ text, ok: false });
    }
  };

  const handleProductRenamed = () => {
    setMessage({ text: t("media.configPage.messages.renamed"), ok: true });
    void loadData();
  };

  const handleCodeChanged = () => {
    setMessage({ text: t("media.configPage.messages.codeChanged"), ok: true });
    void loadData();
  };

  return (
    <Box sx={{ pb: 4 }}>
      {/* Top Header with Add Media Product button */}
      <Box sx={{ display: "flex", justifyContent: embedded ? "flex-end" : "space-between", alignItems: "flex-start", mb: 2 }}>
        {!embedded && (
          <PageHeader
            title={t("media.configPage.title")}
            subtitle={t("media.configPage.subtitle")}
          />
        )}
        {isManager && (
          <Button
            variant="contained"
            color="primary"
            startIcon={<AddIcon />}
            onClick={() => setAddDialogOpen(true)}
            sx={{ textTransform: "none", fontWeight: 700, px: 2.5, py: 1, minHeight: { xs: 44, sm: undefined } }}
          >
            {t("media.configPage.addButton")}
          </Button>
        )}
      </Box>

      {message && (
        <Alert severity={message.ok ? "success" : "error"} sx={{ mb: 2 }} onClose={() => setMessage(null)}>
          {message.text}
        </Alert>
      )}

      {loadError && <LoadErrorAlert message={loadError} onRetry={() => void loadData()} sx={{ mb: 2 }} />}

      <Box sx={{ mb: 2 }}>
        <MediaStatusTabs<StatusTab>
          value={statusTab}
          onChange={setStatusTab}
          ariaLabel={t("media.configPage.tabs.aria")}
          selectAriaLabel={t("media.configPage.tabs.aria")}
          options={[
            { key: "ALL", label: t("media.configPage.tabs.all"), count: countOf(searchedProducts.length) },
            { key: "ACTIVE", label: t("media.configPage.tabs.active"), count: countOf(activeCount) },
            { key: "INACTIVE", label: t("media.configPage.tabs.inactive"), count: countOf(searchedProducts.length - activeCount) }
          ]}
        />
      </Box>

      {/* Search and Filters Bar */}
      <MediaProductFilterBar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onReset={() => setSearchQuery("")}
      />

      {/* Main Content Area: Split Workspace Layout */}
      {loadError && !loaded ? null : selectedProduct ? (
        <Grid container spacing={2.5}>
          {/* Left Panel: ~35-40% compact register */}
          <Grid
            size={{
              xs: 12,
              md: 4.5,
              lg: 4,
            }}
          >
            <Stack
              direction="row"
              sx={{
                justifyContent: "space-between",
                alignItems: "center",
                mb: 1,
              }}
            >
              <Typography variant="subtitle2" sx={{ fontWeight: 700, color: "text.primary" }}>
                {t("media.configPage.configuredCount", { count: filteredProducts.length })}
              </Typography>
            </Stack>
            <MediaProductList
              products={filteredProducts}
              selectedProductId={selectedProductId}
              onSelectProduct={(p) => setSelectedProductId(p.id)}
              onRename={(p) => setRenameProduct(p)}
              onDelete={handleDeleteProduct}
              onSetActive={handleSetProductActive}
              isManager={isManager}
              emptyMessage={emptyListMessage}
            />
          </Grid>

          {/* Right Workspace Panel: ~60-65% detailed workspace */}
          <Grid
            size={{
              xs: 12,
              md: 7.5,
              lg: 8,
            }}
          >
            <MediaProductWorkspace
              product={selectedProduct}
              conditions={conditions.filter((c) => c.mediaProductId === selectedProduct.id)}
              configurations={configurations.filter((c) => c.mediaProductId === selectedProduct.id)}
              organisms={organisms}
              onClose={() => setSelectedProductId(null)}
              onUpdated={handleWorkspaceUpdated}
              onChangeCode={() => setChangeCodeProduct(selectedProduct)}
              isManager={isManager}
              isSectionHead={isSectionHead}
              activeTab={workspaceTab}
              onTabChange={setWorkspaceTab}
            />
          </Grid>
        </Grid>
      ) : (
        /* Full width register when no media product is selected */
        <Box sx={{ mt: 1 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5, color: "text.primary" }}>
            {t("media.configPage.configuredCount", { count: filteredProducts.length })}
          </Typography>
          <MediaProductList
            products={filteredProducts}
            selectedProductId={selectedProductId}
            onSelectProduct={(p) => setSelectedProductId(p.id)}
            onRename={(p) => setRenameProduct(p)}
            onDelete={handleDeleteProduct}
            onSetActive={handleSetProductActive}
            isManager={isManager}
            emptyMessage={emptyListMessage}
          />
        </Box>
      )}

      <MediaEvaluationPhotoSettingsCard isManager={isManager} />

      {/* Add Media Product Dialog */}
      <AddMediaProductDialog
        open={addDialogOpen}
        onClose={() => setAddDialogOpen(false)}
        onSuccess={handleProductCreated}
      />

      {/* Rename Media Product Dialog */}
      <RenameMediaProductDialog
        open={renameProduct != null}
        product={renameProduct}
        onClose={() => setRenameProduct(null)}
        onSuccess={handleProductRenamed}
      />

      {/* Change Code Dialog */}
      <ChangeMediaProductCodeDialog
        open={changeCodeProduct != null}
        product={changeCodeProduct}
        onClose={() => setChangeCodeProduct(null)}
        onSuccess={handleCodeChanged}
      />
    </Box>
  );
}
