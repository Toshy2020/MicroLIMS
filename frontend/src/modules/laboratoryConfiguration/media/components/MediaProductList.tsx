import { useState } from "react";
import { Paper, Box, Typography, Stack, IconButton, Chip, useTheme } from "@mui/material";
import EditIcon from "@mui/icons-material/Edit";
import DeleteIcon from "@mui/icons-material/Delete";
import ToggleOnIcon from "@mui/icons-material/ToggleOn";
import ToggleOffIcon from "@mui/icons-material/ToggleOff";
import { MediaProductOption } from "../types/mediaConfigurationTypes";
import { ConfirmationDialog } from "../../../../components/ConfirmationDialog";
import { clickable } from "../../../../utils/clickable";
import { useTranslation } from "../../../../i18n";

interface MediaProductListProps {
  products: MediaProductOption[];
  selectedProductId: number | null;
  onSelectProduct: (product: MediaProductOption) => void;
  onRename: (product: MediaProductOption) => void;
  onDelete: (product: MediaProductOption) => void;
  onSetActive: (product: MediaProductOption, value: boolean) => void;
  isManager: boolean;
  emptyMessage: string;
}

export function MediaProductList({
  products,
  selectedProductId,
  onSelectProduct,
  onRename,
  onDelete,
  onSetActive,
  isManager,
  emptyMessage,
}: MediaProductListProps) {
  const { t } = useTranslation("labConfig");
  const [pendingDelete, setPendingDelete] = useState<MediaProductOption | null>(null);
  const [pendingOff, setPendingOff] = useState<MediaProductOption | null>(null);

  if (products.length === 0) {
    return (
      <Typography sx={{ color: "text.secondary", fontSize: 13, p: 2 }}>
        {emptyMessage}
      </Typography>
    );
  }

  return (
    <>
      <Stack spacing={1.5}>
        {products.map((product) => {
          const isSelected = selectedProductId === product.id;

          return (
            <MediaProductRowCard
              key={product.id}
              product={product}
              isSelected={isSelected}
              onSelectProduct={onSelectProduct}
              onRename={onRename}
              onDelete={(p) => setPendingDelete(p)}
              // Switching off asks first; switching on does not.
              onSetActive={(p, value) => (value ? onSetActive(p, value) : setPendingOff(p))}
              isManager={isManager}
            />
          );
        })}
      </Stack>

      <ConfirmationDialog
        open={pendingOff != null}
        destructive
        title={t("media.productList.deactivateConfirmTitle")}
        message={pendingOff ? t("media.productList.deactivateConfirm", { name: pendingOff.name, code: pendingOff.code }) : ""}
        confirmText={t("media.productList.deactivateTitle")}
        onCancel={() => setPendingOff(null)}
        onConfirm={() => {
          if (pendingOff) onSetActive(pendingOff, false);
          setPendingOff(null);
        }}
      />

      <ConfirmationDialog
        open={pendingDelete != null}
        destructive
        confirmText={t("media.productList.deleteTitle")}
        message={
          pendingDelete
            ? t("media.productList.deleteConfirm", { name: pendingDelete.name, code: pendingDelete.code })
            : ""
        }
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            onDelete(pendingDelete);
          }
          setPendingDelete(null);
        }}
      />
    </>
  );
}

function MediaProductRowCard({
  product,
  isSelected,
  onSelectProduct,
  onRename,
  onDelete,
  onSetActive,
  isManager,
}: {
  product: MediaProductOption;
  isSelected: boolean;
  onSelectProduct: (product: MediaProductOption) => void;
  onRename: (product: MediaProductOption) => void;
  onDelete: (product: MediaProductOption) => void;
  onSetActive: (product: MediaProductOption, value: boolean) => void;
  isManager: boolean;
}) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();

  return (
    <Paper
      onClick={() => onSelectProduct(product)}
      sx={{
        overflow: "hidden",
        border: "1px solid",
        borderColor: isSelected ? "primary.main" : "divider",
        borderRadius: 1.5,
        transition: "all 0.15s ease-in-out",
        cursor: "pointer",
        bgcolor: isSelected ? theme.custom.status.purple.bg : "background.paper",
        boxShadow: isSelected ? "0 0 0 2px rgba(124, 58, 237, 0.2)" : "none",
        "&:hover": {
          borderColor: isSelected ? "primary.main" : "primary.light",
          bgcolor: isSelected ? theme.custom.status.purple.bg : "action.hover",
        },
      }}
      {...clickable(() => onSelectProduct(product), { containsControls: true })}
    >
      <Box
        sx={{
          p: 2,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Box>
          <Typography sx={{ fontWeight: 700, fontSize: 14, color: "text.primary" }}>
            {product.name}{" "}
            <Typography component="span" sx={{ color: "text.secondary", fontWeight: 400, fontSize: 12 }}>
              ({product.code})
            </Typography>
          </Typography>

          <Stack useFlexGap
            direction="row"
            spacing={0.75}
            sx={{
              alignItems: "center",
              flexWrap: "wrap",
              mt: 0.5,
            }}
          >
            <Chip
              label={t("media.productList.configCount", { count: product.configurationCount })}
              size="small"
              sx={{
                fontSize: 12,
                fontWeight: 600,
                color: theme.custom.status.purple.text,
                bgcolor: theme.custom.status.purple.bg,
                height: 20,
              }}
            />

            <Chip
              label={t("media.productList.batchCount", { count: product.batchCount })}
              size="small"
              variant="outlined"
              sx={{
                fontSize: 12,
                fontWeight: 600,
                height: 20,
              }}
            />

            {product.isActive === false && (
              <Chip label={t("media.productList.inactive")} size="small" color="warning" variant="outlined" sx={{ fontSize: 12, fontWeight: 600, height: 20 }} />
            )}
          </Stack>
        </Box>

        {isManager && (
          <Stack direction="row" spacing={0.5} onClick={(e) => e.stopPropagation()}>
            <IconButton aria-label={t("media.productList.editNamed", { name: product.name })}
              size="small"
              sx={{ minWidth: { xs: 44, sm: undefined }, minHeight: { xs: 44, sm: undefined } }}
              onClick={(e) => {
                e.stopPropagation();
                onRename(product);
              }}
              title={t("media.productList.editTitle")}
            >
              <EditIcon fontSize="small" />
            </IconButton>
            <IconButton
              aria-label={product.isActive === false ? t("media.productList.activateNamed", { name: product.name }) : t("media.productList.deactivateNamed", { name: product.name })}
              size="small"
              sx={{ minWidth: { xs: 44, sm: undefined }, minHeight: { xs: 44, sm: undefined } }}
              onClick={(e) => {
                e.stopPropagation();
                onSetActive(product, product.isActive === false);
              }}
              title={product.isActive === false ? t("media.productList.activateTitle") : t("media.productList.deactivateTitle")}
            >
              {product.isActive === false ? <ToggleOffIcon fontSize="small" /> : <ToggleOnIcon fontSize="small" />}
            </IconButton>
            <IconButton aria-label={t("media.productList.deleteNamed", { name: product.name })}
              size="small"
              sx={{ minWidth: { xs: 44, sm: undefined }, minHeight: { xs: 44, sm: undefined } }}
              color="error"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(product);
              }}
              title={t("media.productList.deleteTitle")}
            >
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Stack>
        )}
      </Box>
    </Paper>
  );
}
