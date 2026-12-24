import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { MenuGroup, MenuItem } from "../../routes/menuConfig";
import type { LabAccess } from "./favourites";

// The signed-in user's visible menu, detached /sections/* landing pages, and
// laboratory scope, supplied once by MainLayout so favourites (star, search,
// sidebar) resolve against exactly what the user may open.
// Outside the layout (isolated tests) there is no menu and so no favourites.
const MenuGroupsContext = createContext<MenuGroup[] | null>(null);
const LandingSectionsContext = createContext<MenuItem[]>([]);
const LabAccessContext = createContext<LabAccess | undefined>(undefined);

export function MenuGroupsProvider({
  groups,
  landingSections = [],
  labCodes,
  viewsAllSections = false,
  children
}: {
  groups: MenuGroup[];
  landingSections?: MenuItem[];
  labCodes?: readonly string[];
  viewsAllSections?: boolean;
  children: ReactNode;
}) {
  const labAccess = useMemo<LabAccess | undefined>(
    () => (labCodes === undefined ? undefined : { labCodes, viewsAllSections }),
    [labCodes, viewsAllSections]
  );
  return (
    <MenuGroupsContext.Provider value={groups}>
      <LandingSectionsContext.Provider value={landingSections}>
        <LabAccessContext.Provider value={labAccess}>
          {children}
        </LabAccessContext.Provider>
      </LandingSectionsContext.Provider>
    </MenuGroupsContext.Provider>
  );
}

export function useProvidedMenuGroups(): MenuGroup[] | null {
  return useContext(MenuGroupsContext);
}

export function useProvidedLandingSections(): MenuItem[] {
  return useContext(LandingSectionsContext);
}

export function useProvidedLabAccess(): LabAccess | undefined {
  return useContext(LabAccessContext);
}
