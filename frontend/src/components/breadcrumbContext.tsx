import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

// The last crumb of the trail is the record the user is looking at: an item
// code, a document code, a run reference. Only the page knows it (and only once
// it has loaded), so the page supplies it and the layout shows it.
//   undefined = the page supplies no label (list pages and other menu pages)
//   null      = the page supplies one but is still loading it (shows a skeleton)
//   string    = the record's human identifier
export type PageCrumb = string | null | undefined;

interface BreadcrumbSetter {
  setLabel: (label: PageCrumb) => void;
  setStandalone: (standalone: boolean) => void;
}

const BreadcrumbLabelContext = createContext<PageCrumb>(undefined);
const BreadcrumbStandaloneContext = createContext<boolean>(false);
const BreadcrumbSetterContext = createContext<BreadcrumbSetter | null>(null);

export function BreadcrumbProvider({ children }: { children: ReactNode }) {
  const [label, setLabel] = useState<PageCrumb>(undefined);
  const [standalone, setStandalone] = useState<boolean>(false);
  const setter = useMemo(() => ({ setLabel, setStandalone }), []);
  return (
    <BreadcrumbSetterContext.Provider value={setter}>
      <BreadcrumbLabelContext.Provider value={label}>
        <BreadcrumbStandaloneContext.Provider value={standalone}>
          {children}
        </BreadcrumbStandaloneContext.Provider>
      </BreadcrumbLabelContext.Provider>
    </BreadcrumbSetterContext.Provider>
  );
}

export function usePageBreadcrumb(): PageCrumb {
  return useContext(BreadcrumbLabelContext);
}

export function useBreadcrumbStandalone(): boolean {
  return useContext(BreadcrumbStandaloneContext);
}

// Sets the last crumb for the lifetime of the calling page. Pass null while the
// record loads (never the raw id) and the human identifier once it has. The
// crumb is removed when the page unmounts. Outside a layout (isolated tests)
// it does nothing. When standalone is true, the active navigation trail is
// suppressed so only this label appears in the breadcrumb and document title.
export function useBreadcrumb(label: string | null, standalone = false): void {
  const setter = useContext(BreadcrumbSetterContext);
  useEffect(() => {
    if (!setter) return undefined;
    setter.setLabel(label);
    setter.setStandalone(standalone);
    return () => {
      setter.setLabel(undefined);
      setter.setStandalone(false);
    };
  }, [setter, label, standalone]);
}

// Memo helper for pages that build a label from several fields.
export function useBreadcrumbLabel(parts: ReadonlyArray<string | null | undefined>, ready: boolean): string | null {
  const text = parts.filter((p): p is string => !!p && p.trim().length > 0).join(" ");
  return useMemo(() => (ready && text ? text : null), [ready, text]);
}

// For pages that supply a crumb only in some states (a list at /help, a chapter
// at /help/:chapterId): render it where hooks cannot be called conditionally.
export function BreadcrumbLabel({ label, standalone = false }: { label: string | null; standalone?: boolean }) {
  useBreadcrumb(label, standalone);
  return null;
}
