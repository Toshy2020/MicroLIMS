import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it } from "vitest";
import { pinCredentialField, routeApi } from "../../components/credentialField.testUtils";
import { apiClient } from "../../services/apiClient";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { UsersPage } from "./UsersPage";

const originalAdapter = apiClient.defaults.adapter;

beforeEach(() => {
  startNewLabsSession();
  // Data loading at the HTTP boundary; the signature-meaning lookup stays real.
  routeApi({ "get /users": { data: [] }, "get /roles": { data: [] }, "get /signature-meanings": { data: {} } });
});
afterEach(() => { cleanup(); apiClient.defaults.adapter = originalAdapter; localStorage.clear(); sessionStorage.clear(); });

it("pins the local account-creation password at new-password and removes it for a company login", async () => {
  const user = userEvent.setup();
  localStorage.setItem("microlims_user_id", "1");
  localStorage.setItem("microlims_username", "admin");
  localStorage.setItem("microlims_role", "SystemAdministrator");
  render(<PinnedLightTheme><MemoryRouter><AuthProvider><UsersPage /></AuthProvider></MemoryRouter></PinnedLightTheme>);
  const field = await screen.findByLabelText(/^Password/) as HTMLInputElement;
  expect(screen.getByText("Min 8 chars")).toBeInstanceOf(HTMLElement);
  await pinCredentialField(user, field, {
    type: "password", autocomplete: "new-password", label: "Password", name: null, id: null, ariaLabel: null, required: true,
  });
  await user.click(screen.getByRole("combobox", { name: /Sign-in method/ }));
  await user.click(await screen.findByRole("option", { name: "Company login" }));
  expect(screen.queryByLabelText(/^Password/)).toBeNull();
});
