import { render } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { PERMISSIONS } from "../../routes/routes";

// A signed-in Section Head who may replace configured limits, on the real auth context.
export function signInSectionHead(permissions: string[] = [PERMISSIONS.MASTER_DATA_MANAGE]) {
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_full_name", "Head One");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

const Providers = ({ children }: { children: ReactNode }) =>
  <AuthProvider><PinnedLightTheme><MemoryRouter>{children}</MemoryRouter></PinnedLightTheme></AuthProvider>;

export const showReport = (ui: ReactElement) => render(ui, { wrapper: Providers });

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
