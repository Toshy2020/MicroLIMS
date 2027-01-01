// Shared setup of the batch 5b request fixtures (cryovials, testing materials,
// biological waste): the pages run on the real services, only the HTTP adapter
// is replaced, and every request is captured as it would leave the browser.
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";

export interface Captured {
  method: string;
  url: string;
  params: unknown;
  ifMatch: unknown;
  body: unknown;
}

export const originalAdapter = apiClient.defaults.adapter;

export class Refusal {
  constructor(readonly status: number, readonly message: string) {}
}

export function installAdapter(handler: (url: string, method: string, request: Captured) => unknown) {
  const captured: Captured[] = [];
  apiClient.defaults.adapter = async (config) => {
    const headers = config.headers.toJSON() as Record<string, unknown>;
    const request: Captured = {
      method: (config.method ?? "get").toLowerCase(),
      url: config.url ?? "",
      params: config.params,
      ifMatch: headers["If-Match"],
      body: config.data ? (JSON.parse(String(config.data)) as unknown) : undefined
    };
    captured.push(request);
    const data = await handler(request.url, request.method, request);
    const response: AxiosResponse = {
      config,
      data: { success: true, data },
      status: 200,
      statusText: "OK",
      headers: new AxiosHeaders()
    };
    if (data instanceof Refusal) {
      response.status = data.status;
      response.data = { success: false, message: data.message };
      throw new AxiosError(data.message, "ERR_BAD_REQUEST", config, null, response);
    }
    return response;
  };
  return captured;
}

// The label status lookup is a POST that changes nothing.
export const writes = (captured: Captured[]) => captured.filter((r) => r.method !== "get" && r.url !== "/labels/status");

export function signInWith(permissions: string[], role = "SectionHead") {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role, permission: permissions })}.x`);
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  localStorage.setItem("microlims_role", role);
}

export function renderAt(element: React.ReactElement, url = "/") {
  const router = createMemoryRouter([{ path: "*", element }], { initialEntries: [url] });
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </PinnedLightTheme>
  );
}
