import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Drawer, Box, List, ListItemButton, ListItemIcon, ListItemText, Typography,
  Collapse, Tooltip, IconButton, useMediaQuery, useTheme, MenuItem, MenuList, Divider,
  Popper, Paper, ClickAwayListener
} from "@mui/material";
import ExpandLess from "@mui/icons-material/ExpandLess";
import ExpandMore from "@mui/icons-material/ExpandMore";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { Link, useLocation } from "react-router-dom";
import { MenuGroup, MenuItem as MenuItemType } from "../routes/menuConfig";
import { groupHeadingElementId, NavTrail } from "../routes/navigation";
import { useLiveRefresh } from "../hooks/useLiveRefresh";
import { myWorkService } from "../modules/myWork/services/myWorkService";
import type { MyWorkSummary } from "../modules/myWork/myWorkTypes";
import { canonicalFavouritePath, LAB_FAVOURITE_PATHS } from "../modules/navigation/favourites";
import { useProvidedLabAccess } from "../modules/navigation/MenuGroupsContext";
import { SidebarFavourites } from "../modules/navigation/SidebarFavourites";
import { SidebarRecents } from "../modules/navigation/SidebarRecents";
import type { TFunction } from "i18next";
import { useTranslation } from "../i18n";
import { useMenuText } from "../routes/menuText";
import { DirectionalIcon } from "./DirectionalIcon";

const EXPANDED_SIDEBAR_WIDTH = 250;
const COLLAPSED_SIDEBAR_WIDTH = 68;
const MY_WORK_SUMMARY_INTERVAL_MS = 60_000;

const NAV_TOUR_TARGETS: Record<string, string> = {
  "/my-work": "nav-my-work",
  "/receiving": "nav-receiving",
  "/receiving/tracking": "nav-tracking",
  "/laboratory-configuration/items": "nav-items",
  "/document-control": "nav-document-control",
  "/reports": "nav-reports",
  "/oos-tracking": "nav-oos-tracking",
  "/admin/users": "nav-admin-users",
  "/audit-trail-reviews": "nav-audit-reviews",
  "/admin/settings": "nav-admin-settings",
  "/admin/access-review": "nav-access-review"
};

function formatMyWorkAccessibleName(t: TFunction, label: string, summary: MyWorkSummary): string {
  const tasks = t("sidebar.tasks", { count: summary.total ?? 0 });
  if (summary.overdue && summary.overdue > 0) {
    return t("sidebar.myWorkNameOverdue", { label, tasks, overdue: t("sidebar.overdue", { count: summary.overdue }) });
  }
  return t("sidebar.myWorkName", { label, tasks });
}

// How long to keep a flyout open after the pointer leaves it, so moving the
// mouse from the rail icon into the flyout panel itself doesn't close it
// mid-transit.
const FLYOUT_CLOSE_DELAY_MS = 200;

interface SidebarProps {
  mobileOpen: boolean;
  onMobileClose: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  // Built once in MainLayout from the user's permissions and labs, shared
  // with the breadcrumb so both describe the same location.
  groups: MenuGroup[];
  activeTrail: NavTrail | null;
}

export function Sidebar({ mobileOpen, onMobileClose, collapsed, onToggleCollapse, groups, activeTrail }: SidebarProps) {
  const theme = useTheme();
  const groupIdPrefix = useId();
  const location = useLocation();
  const labAccess = useProvidedLabAccess();
  const { t } = useTranslation();
  const menu = useMenuText();
  const rtl = theme.direction === "rtl";
  const chrome = theme.custom.chrome;
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  // Compute canonical favourite path for the current address so ?lab= variants
  // highlight independently from the bare entry, and detached landing pages match too.
  const activeFavouritePath = LAB_FAVOURITE_PATHS.has(location.pathname)
    ? canonicalFavouritePath(location.pathname, location.search, labAccess)
    : location.pathname;

  // Rail (icon-only) mode only ever applies on desktop - the mobile temporary
  // Drawer always renders the full labeled nav regardless of the persisted
  // desktop collapse preference, since a narrow icon rail makes no sense
  // inside a full-width touch drawer.
  const effectiveCollapsed = collapsed && !isMobile;

  const [openSubmenus, setOpenSubmenus] = useState<Record<string, boolean>>({});
  const [myWorkSummary, setMyWorkSummary] = useState<MyWorkSummary | null>(null);
  const summaryControllerRef = useRef<AbortController | null>(null);
  const hasMyWorkBadge = groups.some((g) => g.items.some((item) => item.badge === "myWork"));

  const fetchMyWorkSummary = useCallback(() => {
    if (!hasMyWorkBadge) return;
    summaryControllerRef.current?.abort();
    const controller = new AbortController();
    summaryControllerRef.current = controller;
    myWorkService
      .summary(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setMyWorkSummary(data);
        }
      })
      .catch(() => {
        // Sidebar badge is best-effort; hide on error without blocking navigation.
      });
  }, [hasMyWorkBadge]);

  useEffect(() => {
    if (!hasMyWorkBadge) return;
    fetchMyWorkSummary();
    const onFocus = () => fetchMyWorkSummary();
    window.addEventListener("focus", onFocus);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchMyWorkSummary();
      }
    }, MY_WORK_SUMMARY_INTERVAL_MS);
    return () => {
      summaryControllerRef.current?.abort();
      window.removeEventListener("focus", onFocus);
      window.clearInterval(intervalId);
    };
  }, [hasMyWorkBadge, fetchMyWorkSummary]);

  // The server signals "mywork" when a task is added, finished or reassigned
  // for this user; the focus and interval refreshes above stay as the fallback.
  useLiveRefresh({
    kind: "mywork",
    refetch: fetchMyWorkSummary,
    fallbackMs: 0,
    enabled: hasMyWorkBadge
  });

  // Opening a deep link (or navigating from a notification) used to leave
  // the area holding the current page folded shut, so the active highlight
  // was invisible. Unfold it whenever the location moves into a new area;
  // areas the user opened or closed by hand are left as they are.
  // A section's own landing page counts as inside that section.
  const activeParentLabel = activeTrail?.parent?.label ?? (activeTrail?.item.children ? activeTrail.item.label : undefined);
  useEffect(() => {
    if (!activeParentLabel) return;
    setOpenSubmenus((prev) => (prev[activeParentLabel] ? prev : { ...prev, [activeParentLabel]: true }));
  }, [activeParentLabel]);

  // Which parent item's flyout submenu is open in rail mode, the icon element
  // it's anchored to, how it was opened, and whether keyboard focus should move
  // into it. Only one can be open at a time. Hover never moves keyboard focus.
  const [flyoutItem, setFlyoutItem] = useState<{
    label: string;
    anchorEl: HTMLElement;
    openedBy: "hover" | "click" | "keyboard";
    focusMenu: boolean;
  } | null>(null);
  const flyoutCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openFlyout = (label: string, el: HTMLElement, openedBy: "hover" | "click" | "keyboard") => {
    if (flyoutCloseTimer.current) {
      clearTimeout(flyoutCloseTimer.current);
      flyoutCloseTimer.current = null;
    }
    setFlyoutItem((prev) =>
      // A flyout pinned by click or keyboard stays until it is dismissed; the pointer never unpins or replaces it.
      openedBy === "hover" && prev && prev.openedBy !== "hover"
        ? prev
        : { label, anchorEl: el, openedBy, focusMenu: openedBy !== "hover" }
    );
  };
  const scheduleFlyoutClose = () => {
    flyoutCloseTimer.current = setTimeout(
      () => setFlyoutItem((prev) => (prev?.openedBy === "hover" ? null : prev)),
      FLYOUT_CLOSE_DELAY_MS
    );
  };
  const cancelFlyoutClose = () => {
    if (flyoutCloseTimer.current) {
      clearTimeout(flyoutCloseTimer.current);
      flyoutCloseTimer.current = null;
    }
  };

  useEffect(() => () => {
    if (flyoutCloseTimer.current) clearTimeout(flyoutCloseTimer.current);
  }, []);
  // Leaving rail mode drops the open flyout; its anchor belongs to the rail that is gone.
  if (!effectiveCollapsed && flyoutItem) setFlyoutItem(null);

  const toggleSubmenu = (label: string) => {
    setOpenSubmenus((prev) => ({ ...prev, [label]: !prev[label] }));
  };

  // A section with a landing page opens and navigates on first click, then folds
  // shut when already active; a collapsible parent with no path toggles directly.
  // In rail mode, clicking an open parent closes its flyout.
  const handleItemClick = (item: MenuItemType, anchorEl: HTMLElement) => {
    if (!item.children) return;
    if (effectiveCollapsed) {
      // Clicking a flyout already pinned by click/keyboard closes it; clicking
      // a hover-only preview pins and focuses it so a mouse hover-then-click
      // doesn't immediately dismiss the menu.
      if (flyoutItem?.label === item.label && flyoutItem.openedBy !== "hover") {
        setFlyoutItem(null);
      } else {
        openFlyout(item.label, anchorEl, "click");
      }
    } else if (!item.path || activeTrail?.item === item) {
      toggleSubmenu(item.label);
    } else {
      setOpenSubmenus((prev) => ({ ...prev, [item.label]: true }));
    }
    if (isMobile && item.path) onMobileClose();
  };

  // Active = the menu link that owns the current location (see
  // findNavTrail), so query-string links and pages below a link (a run, a
  // record) highlight too; a parent is active when it holds that link.
  const isLinkActive = (item: MenuItemType): boolean => activeTrail?.item === item;
  const isItemActive = (item: MenuItemType): boolean =>
    isLinkActive(item) || (!!item.children && activeTrail?.parent === item);

  const drawerContent = (
    <Box
      sx={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        bgcolor: chrome.sidebarBg,
        color: "common.white",
        overflow: "hidden"
      }}
    >
      <Box
        sx={{
          flex: 1,
          overflowY: "auto",
          overflowX: "hidden",
          py: 1,
          scrollPaddingTop: theme.spacing(2),
          scrollPaddingBottom: theme.spacing(2),
          "&::-webkit-scrollbar": { width: 5 },
          "&::-webkit-scrollbar-track": { bgcolor: "transparent" },
          "&::-webkit-scrollbar-thumb": { bgcolor: "rgba(255, 255, 255, 0.2)", borderRadius: 3 },
          "&::-webkit-scrollbar-thumb:hover": { bgcolor: "rgba(255, 255, 255, 0.4)" }
        }}
      >
        {groups.map((group, groupIdx) => {
          const groupHeadingId = groupHeadingElementId(groupIdPrefix, groupIdx);
          return (
          <Fragment key={group.groupName}>
          <Box sx={{ mb: 1 }}>
            {!effectiveCollapsed && (
              <Typography
                id={groupHeadingId}
                component="div"
                sx={{
                  px: 2.5,
                  pt: groupIdx === 0 ? 0.75 : 1.75,
                  pb: 0.5,
                  fontSize: 12,
                  fontWeight: 600,
                  letterSpacing: "0.08em",
                  color: "rgba(255, 255, 255, 0.72)",
                  textTransform: "uppercase"
                }}
              >
                {menu.group(group.groupName)}
              </Typography>
            )}

            <List disablePadding aria-labelledby={!effectiveCollapsed ? groupHeadingId : undefined}>
              {group.items.map((item) => {
                const active = isItemActive(item);
                const isSubOpen = Boolean(openSubmenus[item.label]);
                const hasChildren = Boolean(item.children);
                const flyoutOpen = effectiveCollapsed && hasChildren && flyoutItem?.label === item.label;
                const IconComponent = item.icon;
                const showMyWorkBadge =
                  item.badge === "myWork" &&
                  Boolean(myWorkSummary?.complete) &&
                  myWorkSummary?.total !== null &&
                  myWorkSummary?.total !== undefined &&
                  myWorkSummary.total > 0;
                const myWorkAriaLabel =
                  showMyWorkBadge && myWorkSummary ? formatMyWorkAccessibleName(t, menu.label(item.label), myWorkSummary) : undefined;
                const badgeTone = (myWorkSummary?.overdue ?? 0) > 0 ? theme.custom.status.detected : theme.custom.status.info;

                const childrenRendered = Boolean(hasChildren && ((!effectiveCollapsed && isSubOpen) || flyoutOpen));
                const ownTourTarget = item.path ? NAV_TOUR_TARGETS[item.path] : undefined;
                const childTourTargets =
                  hasChildren && !childrenRendered
                    ? Array.from(
                        new Set(
                          (item.children ?? [])
                            .map((child) => (child.path ? NAV_TOUR_TARGETS[child.path] : undefined))
                            .filter((target): target is string => Boolean(target))
                        )
                      )
                    : [];
                const parentTourTargets = [
                  ...(ownTourTarget ? [ownTourTarget] : []),
                  ...childTourTargets.filter((target) => target !== ownTourTarget)
                ];
                const primaryTourTarget = parentTourTargets[0];
                const extraTourTargets = parentTourTargets.slice(1);

                const button = (
                  <ListItemButton
                    data-tour={primaryTourTarget}
                    {...(hasChildren
                      ? {
                          ...(item.path ? { component: Link, to: item.path } : {}),
                          onClick: (e: React.MouseEvent<HTMLElement>) => handleItemClick(item, e.currentTarget),
                          "aria-expanded": effectiveCollapsed ? flyoutOpen : isSubOpen,
                          "aria-haspopup": effectiveCollapsed ? true : undefined,
                          "aria-label": effectiveCollapsed ? menu.label(item.label) : undefined
                        }
                      : {
                          component: Link,
                          to: item.path!,
                          "aria-current": active ? "page" : undefined,
                          "aria-label": myWorkAriaLabel ?? (effectiveCollapsed ? menu.label(item.label) : undefined),
                          onClick: () => {
                            if (isMobile) onMobileClose();
                          }
                        })}
                    onMouseEnter={(e) => {
                      if (effectiveCollapsed && hasChildren) openFlyout(item.label, e.currentTarget, "hover");
                    }}
                    onMouseLeave={() => {
                      if (effectiveCollapsed && hasChildren) scheduleFlyoutClose();
                    }}
                    onKeyDown={(e) => {
                      if (!effectiveCollapsed || !hasChildren) return;
                      if (e.key === "Escape" && flyoutOpen) {
                        e.preventDefault();
                        setFlyoutItem(null);
                      } else if (e.key === "Tab" && flyoutOpen) {
                        setFlyoutItem(null);
                      } else if (e.key === (rtl ? "ArrowLeft" : "ArrowRight")) {
                        e.preventDefault();
                        openFlyout(item.label, e.currentTarget, "keyboard");
                      }
                    }}
                    sx={{
                      minHeight: 40,
                      px: effectiveCollapsed ? 2.25 : 2,
                      py: 0.75,
                      mx: 1,
                      borderRadius: 1.5,
                      bgcolor: active ? chrome.sidebarActiveBg : "transparent",
                      color: active ? chrome.sidebarActiveText : chrome.sidebarText,
                      borderInlineStart: active ? `3px solid ${chrome.sidebarActiveBorder}` : "3px solid transparent",
                      "&:hover": {
                        bgcolor: "rgba(255, 255, 255, 0.1)",
                        color: "common.white"
                      },
                      justifyContent: effectiveCollapsed ? "center" : "flex-start"
                    }}
                  >
                    {IconComponent && (
                      <ListItemIcon
                        sx={{
                          minWidth: effectiveCollapsed ? 0 : 34,
                          color: active ? chrome.sidebarActiveText : "rgba(255, 255, 255, 0.75)",
                          justifyContent: "center"
                        }}
                      >
                        <IconComponent fontSize="small" />
                      </ListItemIcon>
                    )}
                    {!effectiveCollapsed && (
                      <ListItemText
                        primary={menu.label(item.label)}
                        slotProps={{
                          // Wraps rather than truncating: "Physicochemical
                          // Configuration" clipped to "Physicochemical Conf…".
                          primary: {
                            sx: { fontSize: 13.5, fontWeight: active ? 600 : 500, lineHeight: 1.3 }
                          }
                        }}
                      />
                    )}
                    {!effectiveCollapsed && showMyWorkBadge && (
                      <Box
                        component="span"
                        data-testid="my-work-badge"
                        aria-hidden="true"
                        sx={{
                          ml: 1,
                          px: 0.875,
                          py: 0.125,
                          borderRadius: 10,
                          fontSize: 11,
                          fontWeight: 700,
                          lineHeight: 1.4,
                          minWidth: 20,
                          textAlign: "center",
                          fontVariantNumeric: "tabular-nums",
                          bgcolor: badgeTone.bg,
                          color: badgeTone.text,
                          border: `1px solid ${badgeTone.border}`
                        }}
                      >
                        {myWorkSummary?.total}
                      </Box>
                    )}
                    {!effectiveCollapsed && hasChildren && (
                      isSubOpen ? <ExpandLess sx={{ fontSize: 18 }} /> : <ExpandMore sx={{ fontSize: 18 }} />
                    )}
                    {/* Further tour targets of a closed folder. Empty markers inside the button, not wrappers around
                        it: a wrapper that comes and goes would replace the button and drop keyboard focus. Not aria-hidden:
                        the tour skips hidden targets, and an empty span says nothing to a screen reader. */}
                    {extraTourTargets.map((target) => (
                      <Box
                        key={target}
                        component="span"
                        data-tour={target}
                        sx={{ position: "absolute", inset: 0, pointerEvents: "none" }}
                      />
                    ))}
                  </ListItemButton>
                );

                return (
                  <Box key={item.label} component="li" sx={{ listStyle: "none" }}>
                    {effectiveCollapsed && !hasChildren ? (
                      <Tooltip title={myWorkAriaLabel ?? menu.label(item.label)} placement={rtl ? "left" : "right"}>
                        {button}
                      </Tooltip>
                    ) : (
                      button
                    )}

                    {/* Expanded mode: children render as an inline collapsible list. */}
                    {!effectiveCollapsed && hasChildren && (
                      <Collapse in={isSubOpen} timeout="auto" unmountOnExit>
                        <List disablePadding sx={{ paddingInlineStart: 2.5 }}>
                          {item.children!.map((child) => {
                            const childActive = isLinkActive(child);
                            return (
                              <Box key={child.path} component="li" sx={{ listStyle: "none" }}>
                                <ListItemButton
                                  component={Link}
                                  to={child.path!}
                                  data-tour={child.path ? NAV_TOUR_TARGETS[child.path] : undefined}
                                  aria-current={childActive ? "page" : undefined}
                                  onClick={() => {
                                    if (isMobile) onMobileClose();
                                  }}
                                  sx={{
                                    minHeight: 34,
                                    py: 0.5,
                                    px: 1.75,
                                    my: 0.25,
                                    marginInlineEnd: 1,
                                    borderRadius: 1,
                                    bgcolor: childActive ? chrome.sidebarChildActiveBg : "transparent",
                                    color: childActive ? chrome.sidebarActiveText : "rgba(255, 255, 255, 0.85)",
                                    borderInlineStart: childActive ? `3px solid ${chrome.sidebarActiveBorder}` : "3px solid transparent",
                                    "&:hover": {
                                      bgcolor: "rgba(255, 255, 255, 0.1)",
                                      color: "common.white"
                                    }
                                  }}
                                >
                                  <ListItemText
                                    primary={menu.label(child.label)}
                                    slotProps={{
                                      primary: {
                                        sx: { fontSize: 13, fontWeight: childActive ? 600 : 400, lineHeight: 1.3 }
                                      }
                                    }}
                                  />
                                </ListItemButton>
                              </Box>
                            );
                          })}
                        </List>
                      </Collapse>
                    )}

                    {/* Rail mode: children render as a flyout panel towards the content area.
                        Popper (not Menu) deliberately - Menu's Popover/Modal base mounts an
                        invisible backdrop the instant it opens, which sits over the anchor
                        icon and steals its mouseleave, closing the flyout, which lets the
                        pointer "re-enter" the now-unhidden icon and reopen it - an open/close
                        loop that reads as flicker. Popper has no backdrop and no focus trap,
                        so hover state stays exactly where the mouse actually is. */}
                    {effectiveCollapsed && hasChildren && (
                      <Popper
                        open={flyoutOpen}
                        anchorEl={flyoutItem?.label === item.label ? flyoutItem.anchorEl : null}
                        placement={rtl ? "left-start" : "right-start"}
                        sx={{ zIndex: theme.zIndex.modal }}
                        modifiers={[
                          { name: "offset", options: { offset: [0, 8] } },
                          { name: "preventOverflow", options: { padding: 8, altBoundary: false, rootBoundary: "viewport" } }
                        ]}
                      >
                        <ClickAwayListener
                          onClickAway={(e) => {
                            if (flyoutItem?.anchorEl?.contains(e.target as Node)) return;
                            setFlyoutItem(null);
                          }}
                        >
                          <Paper
                            onMouseEnter={cancelFlyoutClose}
                            onMouseLeave={scheduleFlyoutClose}
                            onBlur={(e) => {
                              // No next focus = a press on the scrollbar or heading of this panel (keep it open) or
                              // outside it, which ClickAwayListener handles.
                              const nextFocus = e.relatedTarget as Node | null;
                              if (nextFocus && !e.currentTarget.contains(nextFocus) && nextFocus !== flyoutItem?.anchorEl) {
                                setFlyoutItem(null);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.stopPropagation();
                                const anchor = flyoutItem?.anchorEl;
                                setFlyoutItem(null);
                                anchor?.focus();
                              } else if (e.key === "Tab") {
                                // Focus goes back to the folder's button first, so the browser's own Tab
                                // continues from there to the next (or previous) entry of the rail.
                                flyoutItem?.anchorEl.focus();
                                setFlyoutItem(null);
                              }
                            }}
                            sx={{ minWidth: 210, maxHeight: "calc(100vh - 16px)", overflowY: "auto", py: 0.5 }}
                          >
                            <Typography
                              sx={{
                                px: 2, pt: 1, pb: 0.5,
                                fontSize: 12, fontWeight: 700, letterSpacing: 0.6,
                                color: "text.secondary", textTransform: "uppercase"
                              }}
                            >
                              {menu.label(item.label)}
                            </Typography>
                            <Divider sx={{ mb: 0.5 }} />
                            <MenuList dense autoFocusItem={Boolean(flyoutOpen && flyoutItem?.focusMenu)}>
                              {item.children!.map((child) => {
                                const childActive = isLinkActive(child);
                                const ChildIcon = child.icon;
                                return (
                                  <MenuItem
                                    key={child.path}
                                    component={Link}
                                    to={child.path!}
                                    data-tour={child.path ? NAV_TOUR_TARGETS[child.path] : undefined}
                                    selected={childActive}
                                    aria-current={childActive ? "page" : undefined}
                                    onClick={() => {
                                      setFlyoutItem(null);
                                    }}
                                    sx={{
                                      fontSize: 13,
                                      borderInlineStart: childActive ? `3px solid ${theme.palette.primary.main}` : "3px solid transparent",
                                      fontWeight: childActive ? 600 : 400
                                    }}
                                  >
                                    {ChildIcon && (
                                      <ListItemIcon sx={{ minWidth: 30 }}>
                                        <ChildIcon fontSize="small" />
                                      </ListItemIcon>
                                    )}
                                    <ListItemText primary={menu.label(child.label)} slotProps={{
                                      primary: { sx: { fontSize: 13, fontWeight: childActive ? 600 : 400 } }
                                    }} />
                                  </MenuItem>
                                );
                              })}
                            </MenuList>
                          </Paper>
                        </ClickAwayListener>
                      </Popper>
                    )}

                  </Box>
                );
              })}
            </List>
          </Box>
          {/* After the whole group that holds My Work, so the two sections never sit between
              two entries of one group (Dashboard would read like a favourite). */}
          {group.items.some((item) => item.badge === "myWork") && (
            <Box sx={{ mb: 1 }}>
              <SidebarFavourites
                groups={groups}
                collapsed={effectiveCollapsed}
                activePath={activeFavouritePath}
                onNavigate={() => {
                  if (isMobile) onMobileClose();
                }}
              />
              <SidebarRecents
                collapsed={effectiveCollapsed}
                onNavigate={() => {
                  if (isMobile) onMobileClose();
                }}
              />
            </Box>
          )}
          </Fragment>
          );
        })}
      </Box>

      {/* Collapse/Expand Toggle on Desktop */}
      {!isMobile && (
        <Box sx={{ p: 1, borderTop: "1px solid rgba(255, 255, 255, 0.12)", textAlign: "center", flexShrink: 0 }}>
          <Tooltip title={collapsed ? t("sidebar.expand") : t("sidebar.collapse")}>
            <IconButton
              onClick={onToggleCollapse}
              aria-label={collapsed ? t("sidebar.expand") : t("sidebar.collapse")}
              sx={{ color: "rgba(255, 255, 255, 0.8)", "&:hover": { color: "common.white" } }}
            >
              <DirectionalIcon>{collapsed ? <ChevronRightIcon /> : <ChevronLeftIcon />}</DirectionalIcon>
            </IconButton>
          </Tooltip>
        </Box>
      )}
    </Box>
  );

  return (
    <>
      {isMobile ? (
        <Drawer
          variant="temporary"
          open={mobileOpen}
          onClose={onMobileClose}
          ModalProps={{ keepMounted: true }}
          slotProps={{ paper: { "data-nav-drawer": "true" } as React.HTMLAttributes<HTMLDivElement> }}
          sx={{
            display: { xs: "block", md: "none" },
            "& .MuiDrawer-paper": {
              width: EXPANDED_SIDEBAR_WIDTH,
              boxSizing: "border-box",
              borderInlineEnd: "none",
              bgcolor: chrome.sidebarBg
            }
          }}
        >
          <Box component="nav" aria-label={t("sidebar.mainNavigation")} sx={{ height: "100%" }}>
            {drawerContent}
          </Box>
        </Drawer>
      ) : (
        <Box
          component="nav"
          aria-label={t("sidebar.mainNavigation")}
          className="no-print"
          sx={{
            width: collapsed ? COLLAPSED_SIDEBAR_WIDTH : EXPANDED_SIDEBAR_WIDTH,
            flexShrink: 0,
            height: "100%",
            bgcolor: chrome.sidebarBg,
            transition: theme.transitions.create("width", {
              easing: theme.transitions.easing.sharp,
              duration: theme.transitions.duration.enteringScreen
            }),
            overflow: "hidden",
            display: { xs: "none", md: "flex" },
            flexDirection: "column"
          }}
        >
          {drawerContent}
        </Box>
      )}
    </>
  );
}
