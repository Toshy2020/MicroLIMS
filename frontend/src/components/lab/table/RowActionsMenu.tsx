import { ListItemText, Menu, MenuItem, useTheme } from "@mui/material";
import type { RegisterRowAction, RowActionsMenuState } from "./registerTypes";

function reasonIdOf(menuId: string, index: number): string {
  return `${menuId}-reason-${index}`;
}

function gatedItemProps(reason: string | undefined, menuId: string, index: number) {
  return reason ? { "aria-disabled": true, "aria-describedby": reasonIdOf(menuId, index) } : {};
}

export interface RowActionsMenuProps<T> {
  menu: RowActionsMenuState<T> | null;
  menuId: string;
  actions: RegisterRowAction[];
  onClose: () => void;
}

export function RowActionsMenu<T>({ menu, menuId, actions, onClose }: RowActionsMenuProps<T>) {
  const theme = useTheme();
  return (
    <Menu anchorEl={menu?.anchor} open={!!menu} onClose={onClose} onClick={(e) => e.stopPropagation()}>
      {actions.map((a, i) => (
        <MenuItem
          key={a.label}
          disabled={a.disabled}
          {...gatedItemProps(a.reason, menuId, i)}
          onClick={() => {
            if (a.reason) return;
            const anchor = menu?.anchor;
            onClose();
            a.onClick(anchor);
          }}
          sx={[
            a.danger ? { color: "error.main" } : {},
            a.reason ? { cursor: "not-allowed", alignItems: "flex-start", whiteSpace: "normal" } : {},
          ]}
        >
          <ListItemText
            primary={a.label}
            secondary={a.reason}
            slotProps={{
              primary: a.reason ? { sx: { opacity: 0.65 } } : undefined,
              secondary: {
                id: reasonIdOf(menuId, i),
                sx: { color: theme.custom.status.pending.text, fontSize: 12 },
              },
            }}
          />
        </MenuItem>
      ))}
    </Menu>
  );
}
