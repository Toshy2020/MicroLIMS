import { Box, Chip, Link, Stack, Typography, useTheme } from "@mui/material";
import type { TFunction } from "i18next";
import { Link as RouterLink } from "react-router-dom";
import type { RegisterColumn } from "../../../components/lab";
import { Ltr } from "../../../components/Ltr";
import { CategoryBadge, StatusBadge } from "../../../components/StatusBadge";
import { monospaceFontFamily } from "../../../theme/palette";
import { countItemLimits, isLegacyItemCategory } from "./itemRegisterHelpers";
import type { Item } from "./services/ItemService";

const BASE_PATH = "/laboratory-configuration/items";

export function buildItemRegisterColumns(
  t: TFunction<"labConfig">,
  currentListUrl: string
): RegisterColumn<Item>[] {
  return [
    {
      key: "isActive",
      label: t("itemsRegister.columns.status"),
      sortable: true,
      width: "1%",
      nowrap: true,
      sortValue: (item) => (item.isActive ? "Active" : "Frozen"),
      render: (item) => <StatusBadge status={item.isActive ? "Active" : "Frozen"} />
    },
    {
      key: "code",
      label: t("itemsRegister.columns.code"),
      sortable: true,
      nowrap: true,
      render: (item) => (
        <Link
          component={RouterLink}
          to={`${BASE_PATH}/${item.id}`}
          state={{ from: currentListUrl }}
          underline="hover"
          onClick={(e) => e.stopPropagation()}
          sx={{
            fontFamily: monospaceFontFamily,
            fontWeight: 700,
            fontSize: "0.875rem",
            display: "inline-block",
            py: { xs: 0.5, sm: 0 }
          }}
        >
          <Ltr>{item.code}</Ltr>
        </Link>
      )
    },
    {
      key: "name",
      label: t("itemsRegister.columns.name"),
      sortable: true,
      render: (item) => (
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {item.name}
        </Typography>
      )
    },
    {
      key: "category",
      label: t("itemsRegister.columns.category"),
      sortable: true,
      sortValue: (item) => item.category,
      render: (item) => <ItemCategoryCell category={item.category} />
    },
    {
      key: "sopNumber",
      label: t("itemsRegister.columns.sop"),
      sortable: true,
      nowrap: true,
      render: (item) => (
        <Typography variant="body2" color={item.sopNumber ? "text.primary" : "text.secondary"} sx={{ fontFamily: item.sopNumber ? monospaceFontFamily : undefined }}>
          {item.sopNumber || "—"}
        </Typography>
      )
    },
    {
      key: "tests",
      label: t("itemsRegister.columns.tests"),
      sortable: true,
      nowrap: true,
      sortValue: (item) => item.assignedTests?.length ?? 0,
      render: (item) => (
        <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {item.assignedTests?.length ?? 0}
        </Typography>
      )
    },
    {
      key: "specs",
      label: t("itemsRegister.columns.specs"),
      sortable: true,
      nowrap: true,
      sortValue: (item) => countItemLimits(item),
      render: (item) => (
        <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {countItemLimits(item)}
        </Typography>
      )
    }
  ];
}

function ItemCategoryCell({ category }: { category: string }) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  return (
    <Stack direction="row" spacing={0.5} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
      <CategoryBadge category={category} />
      {isLegacyItemCategory(category) && (
        <Chip
          label={t("items.table.legacyCategory")}
          size="small"
          sx={{
            backgroundColor: theme.custom.status.inconclusive.bg,
            color: theme.custom.status.inconclusive.text,
            fontSize: 12,
            fontWeight: 600,
            height: 20
          }}
        />
      )}
    </Stack>
  );
}

import { useTranslation } from "../../../i18n";

export function ItemPhoneCard({
  item,
  menuButton,
  currentListUrl,
  t
}: {
  item: Item;
  menuButton: React.ReactNode;
  currentListUrl: string;
  t: TFunction<"labConfig">;
}) {
  return (
    <Stack spacing={0.75}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
        <StatusBadge status={item.isActive ? "Active" : "Frozen"} />
        {menuButton}
      </Box>
      <Link
        component={RouterLink}
        to={`${BASE_PATH}/${item.id}`}
        state={{ from: currentListUrl }}
        underline="hover"
        onClick={(e) => e.stopPropagation()}
        sx={{
          fontFamily: monospaceFontFamily,
          fontWeight: 700,
          fontSize: "0.95rem",
          alignSelf: "flex-start",
          display: "inline-flex",
          alignItems: "center",
          minHeight: 44
        }}
      >
        <Ltr>{item.code}</Ltr>
      </Link>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {item.name}
      </Typography>
      <Box
        component="dl"
        sx={{
          m: 0,
          pt: 0.5,
          display: "grid",
          gridTemplateColumns: "84px minmax(0, 1fr)",
          columnGap: 1.5,
          rowGap: 0.5,
          fontSize: 13
        }}
      >
        <Box component="dt" sx={{ color: "text.secondary" }}>
          {t("itemsRegister.columns.category")}
        </Box>
        <Box component="dd" sx={{ m: 0, minWidth: 0 }}>
          <ItemCategoryCell category={item.category} />
        </Box>
        <Box component="dt" sx={{ color: "text.secondary" }}>
          {t("itemsRegister.columns.sop")}
        </Box>
        <Box component="dd" sx={{ m: 0, fontFamily: item.sopNumber ? monospaceFontFamily : undefined }}>
          {item.sopNumber || "—"}
        </Box>
        <Box component="dt" sx={{ color: "text.secondary" }}>
          {t("itemsRegister.columns.tests")}
        </Box>
        <Box component="dd" sx={{ m: 0, fontVariantNumeric: "tabular-nums" }}>
          {item.assignedTests?.length ?? 0}
        </Box>
        <Box component="dt" sx={{ color: "text.secondary" }}>
          {t("itemsRegister.columns.specs")}
        </Box>
        <Box component="dd" sx={{ m: 0, fontVariantNumeric: "tabular-nums" }}>
          {countItemLimits(item)}
        </Box>
      </Box>
    </Stack>
  );
}
