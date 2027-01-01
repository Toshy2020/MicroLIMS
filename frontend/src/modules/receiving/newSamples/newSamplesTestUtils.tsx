import { render, screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { AxiosError, AxiosHeaders } from "axios";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { PERMISSIONS } from "../../../routes/routes";
import { NewSamplesPage } from "./NewSamplesPage";

// A signed-in receiver. The token carries the permissions, as the real one does.
export function signIn(permissions: string[] = [PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]) {
  const encode = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, "");
  localStorage.setItem(
    "microlims_token",
    `${encode({ alg: "none" })}.${encode({ "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "Analyst", permission: permissions })}.s`
  );
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_username", "receiver");
}

function Landing({ name }: { name: string }) {
  const state = useLocation().state as { received?: { samples: Array<{ referenceNumber: string; warnings: string[] }> } } | null;
  return (
    <div>
      <h1>{name}</h1>
      <pre data-testid="received">{JSON.stringify(state?.received ?? null)}</pre>
    </div>
  );
}

export function renderPage(url = "/receiving/new") {
  const router = createMemoryRouter(
    [
      { path: "/receiving/new", element: <NewSamplesPage /> },
      { path: "/receiving", element: <Landing name="Register" /> },
      { path: "/microbiology/workspace", element: <Landing name="Micro workspace" /> },
      { path: "*", element: <Landing name="Elsewhere" /> }
    ],
    { initialEntries: [url] }
  );
  return {
    router,
    ...render(
      <PinnedLightTheme>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </PinnedLightTheme>
    )
  };
}

export const field = (name: string, number = 1) => screen.getByRole("textbox", { name: `${name}, sample ${number}` });

export async function choose(user: UserEvent, control: string | HTMLElement, option: string) {
  await user.click(typeof control === "string" ? await screen.findByRole("combobox", { name: control }) : control);
  await user.click(await screen.findByRole("option", { name: option }));
}

export function refusal(fieldErrors: Array<{ field: string; message: string; row?: number | null }>) {
  return new AxiosError("Some rows need correction.", "ERR_BAD_REQUEST", undefined, undefined, {
    status: 400,
    statusText: "Bad Request",
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
    data: {
      success: false,
      message: "Some rows need correction.",
      errors: fieldErrors.map((e) => e.message),
      fieldErrors
    }
  });
}
