import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import type { ReactElement } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { apiClient } from "../../../services/apiClient";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";

// Real pages over their real services; only the HTTP boundary is replaced.

const adapter = apiClient.defaults.adapter;
const createObjectURL = window.URL.createObjectURL;
const revokeObjectURL = window.URL.revokeObjectURL;

export function restoreServer() {
  startNewLabsSession();
  apiClient.defaults.adapter = adapter;
  window.URL.createObjectURL = createObjectURL;
  window.URL.revokeObjectURL = revokeObjectURL;
  localStorage.clear();
  sessionStorage.clear();
}

interface Write { method: string; url: string; body: unknown; ifMatch: unknown }
type Reply = (params: Record<string, unknown> | undefined) => unknown;

export function server(gets: Record<string, Reply>) {
  const reads: { url: string; params: Record<string, unknown> | undefined }[] = [];
  const writes: Write[] = [];
  const state: { write: { status: number; message: string } | null } = { write: null };
  window.URL.createObjectURL = () => "blob:test";
  window.URL.revokeObjectURL = () => {};
  apiClient.defaults.adapter = async (config) => {
    const { method = "get", url = "" } = config;
    const response = (status: number, data: unknown): AxiosResponse => ({ config, status, statusText: String(status), headers: new AxiosHeaders(), data });
    const fail = (status: number, message: string) => new AxiosError("Request refused", undefined, config, undefined, response(status, { message }));
    if (method !== "get") {
      writes.push({ method, url, body: config.data ? JSON.parse(config.data as string) : undefined, ifMatch: config.headers.toJSON()["If-Match"] });
      if (state.write) throw fail(state.write.status, state.write.message);
      return response(200, { data: {} });
    }
    reads.push({ url, params: config.params });
    if (url.endsWith("/view")) return response(200, "%PDF");
    return response(200, { data: gets[url] ? gets[url](config.params) : [] });
  };
  return { reads, writes, state };
}

export function mount(element: ReactElement, path = "/", permissions: string[] = []) {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: permissions })}.x`);
  localStorage.setItem("microlims_user_id", "9");
  localStorage.setItem("microlims_full_name", "Karim TEST");
  const router = createMemoryRouter([{ path: "*", element }], { initialEntries: [path] });
  const user = userEvent.setup();
  render(
    <PinnedLightTheme>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </PinnedLightTheme>
  );
  return { user, router };
}
