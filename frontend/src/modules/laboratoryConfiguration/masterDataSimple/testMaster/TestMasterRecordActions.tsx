import { useState, type RefObject } from "react";
import { Button, Menu, MenuItem, Stack, useMediaQuery, useTheme } from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { useTranslation } from "react-i18next";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";

interface TestMasterRecordActionsProps {
  test: TestDefinitionOption;
  canManage: boolean;
  editButtonRef: RefObject<HTMLButtonElement | null>;
  duplicateButtonRef: RefObject<HTMLButtonElement | null>;
  freezeButtonRef: RefObject<HTMLButtonElement | null>;
  moreButtonRef: RefObject<HTMLButtonElement | null>;
  restoreFocusRef: RefObject<HTMLElement | null>;
  onEdit: () => void;
  onDuplicate: () => void;
  onFreezeToggle: () => void;
}

export function TestMasterRecordActions({
  test,
  canManage,
  editButtonRef,
  duplicateButtonRef,
  freezeButtonRef,
  moreButtonRef,
  restoreFocusRef,
  onEdit,
  onDuplicate,
  onFreezeToggle
}: TestMasterRecordActionsProps) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);

  if (!canManage) return null;

  if (isPhone) {
    return (
      <Stack direction="row" spacing={1} sx={{ width: "100%" }}>
        <Button
          ref={editButtonRef}
          variant="contained"
          fullWidth
          onClick={() => {
            restoreFocusRef.current = editButtonRef.current;
            onEdit();
          }}
          sx={{ fontWeight: 600, textTransform: "none", minHeight: 44 }}
        >
          {t("testMasterRecord.editTest")}
        </Button>
        <Button
          ref={moreButtonRef}
          variant="outlined"
          startIcon={<MoreVertIcon />}
          onClick={(e) => setMoreAnchor(e.currentTarget)}
          sx={{ textTransform: "none", minHeight: 44, flexShrink: 0 }}
        >
          {t("testMasterRecord.moreActions")}
        </Button>
        <Menu anchorEl={moreAnchor} open={Boolean(moreAnchor)} onClose={() => { setMoreAnchor(null); moreButtonRef.current?.focus(); }}>
          <MenuItem
            sx={{ minHeight: 44 }}
            onClick={() => {
              restoreFocusRef.current = moreButtonRef.current;
              setMoreAnchor(null);
              onDuplicate();
            }}
          >
            {t("testMasterPage.rowActions.newFromExisting")}
          </MenuItem>
          <MenuItem
            sx={{ minHeight: 44, color: test.isActive ? "error.main" : undefined }}
            onClick={() => {
              restoreFocusRef.current = moreButtonRef.current;
              setMoreAnchor(null);
              onFreezeToggle();
            }}
          >
            {test.isActive ? t("testMasterRecord.freezeTest") : t("testMasterRecord.unfreezeTest")}
          </MenuItem>
        </Menu>
      </Stack>
    );
  }

  return (
    <Stack direction="row" spacing={1}>
      <Button
        ref={editButtonRef}
        variant="contained"
        onClick={() => {
          restoreFocusRef.current = editButtonRef.current;
          onEdit();
        }}
        sx={{ fontWeight: 600, textTransform: "none", whiteSpace: "nowrap" }}
      >
        {t("testMasterRecord.editTest")}
      </Button>
      <Button
        ref={duplicateButtonRef}
        variant="outlined"
        onClick={() => {
          restoreFocusRef.current = duplicateButtonRef.current;
          onDuplicate();
        }}
        sx={{ textTransform: "none", whiteSpace: "nowrap" }}
      >
        {t("testMasterPage.rowActions.newFromExisting")}
      </Button>
      <Button
        ref={freezeButtonRef}
        variant="outlined"
        color={test.isActive ? "error" : "primary"}
        onClick={() => {
          restoreFocusRef.current = freezeButtonRef.current;
          onFreezeToggle();
        }}
        sx={{ textTransform: "none", whiteSpace: "nowrap" }}
      >
        {test.isActive ? t("testMasterRecord.freezeTest") : t("testMasterRecord.unfreezeTest")}
      </Button>
    </Stack>
  );
}
