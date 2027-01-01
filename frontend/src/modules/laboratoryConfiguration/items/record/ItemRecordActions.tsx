import { useState, type RefObject } from "react";
import { Button, Menu, MenuItem, Stack, useMediaQuery, useTheme } from "@mui/material";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { useTranslation } from "../../../../i18n";
import type { Item } from "../services/ItemService";

interface ItemRecordActionsProps {
  item: Item;
  canManage: boolean;
  editButtonRef: RefObject<HTMLButtonElement | null>;
  moreButtonRef: RefObject<HTMLButtonElement | null>;
  restoreFocusRef: RefObject<HTMLElement | null>;
  onEdit: () => void;
  onCopy: () => void;
  onFreezeToggle: () => void;
  onDelete: () => void;
}

export function ItemRecordActions({
  item,
  canManage,
  editButtonRef,
  moreButtonRef,
  restoreFocusRef,
  onEdit,
  onCopy,
  onFreezeToggle,
  onDelete
}: ItemRecordActionsProps) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);

  if (!canManage) return null;

  const openMenuAction = (fn: () => void) => {
    restoreFocusRef.current = moreButtonRef.current;
    setMoreAnchor(null);
    fn();
  };

  return (
    <Stack direction="row" spacing={1} sx={{ width: { xs: "100%", sm: "auto" } }}>
      <Button
        ref={editButtonRef}
        variant="contained"
        fullWidth={isPhone}
        onClick={() => {
          restoreFocusRef.current = editButtonRef.current;
          onEdit();
        }}
        sx={{ fontWeight: 600, textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined } }}
      >
        {t("itemsRecord.editItem")}
      </Button>
      <Button
        ref={moreButtonRef}
        variant="outlined"
        startIcon={isPhone ? <MoreVertIcon /> : undefined}
        endIcon={!isPhone ? <KeyboardArrowDownIcon /> : undefined}
        onClick={(e) => setMoreAnchor(e.currentTarget)}
        sx={{ textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined }, flexShrink: 0 }}
      >
        {t("itemsRecord.moreActions")}
      </Button>
      <Menu
        anchorEl={moreAnchor}
        open={Boolean(moreAnchor)}
        onClose={() => {
          setMoreAnchor(null);
          moreButtonRef.current?.focus();
        }}
      >
        <MenuItem sx={{ minHeight: { xs: 44, sm: undefined } }} onClick={() => openMenuAction(onCopy)}>
          {t("itemsRecord.copyItem")}
        </MenuItem>
        <MenuItem
          sx={{ minHeight: { xs: 44, sm: undefined }, color: item.isActive ? "error.main" : undefined }}
          onClick={() => openMenuAction(onFreezeToggle)}
        >
          {item.isActive ? t("itemsRecord.freezeItem") : t("itemsRecord.unfreezeItem")}
        </MenuItem>
        <MenuItem sx={{ minHeight: { xs: 44, sm: undefined }, color: "error.main" }} onClick={() => openMenuAction(onDelete)}>
          {t("itemsRecord.deleteItem")}
        </MenuItem>
      </Menu>
    </Stack>
  );
}
