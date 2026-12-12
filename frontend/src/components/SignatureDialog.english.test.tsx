import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { AuthProvider } from "../contexts/AuthContext";
import { SignatureDialog } from "./SignatureDialog";

afterEach(() => localStorage.clear());

describe("SignatureDialog in English", () => {
  it("shows no translation and no note, whatever translation a screen supplies", () => {
    const payload = btoa(JSON.stringify({ "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "SectionHead" }));
    localStorage.setItem("microlims_token", `h.${payload}.s`);
    localStorage.setItem("microlims_username", "head");
    render(
      <PinnedLightTheme><MemoryRouter><AuthProvider>
        <SignatureDialog open requireSecondSigner meaningStatement="I approve." meaningStatementTranslation="أوافق." onCancel={() => {}} onConfirm={async () => {}} />
      </AuthProvider></MemoryRouter></PinnedLightTheme>
    );
    expect(screen.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
    expect(screen.getByLabelText(/^Second signer password/).getAttribute("autocomplete")).toBe("off");
    expect(screen.getByText("I approve.")).toBeTruthy();
    expect(screen.queryByText("أوافق.")).toBeNull();
    expect(screen.queryByText("The English statement is recorded.")).toBeNull();
  });

  // When a named other person signs (signerUsername), the browser must not
  // offer the signed-in user's own saved password for that person's field.
  it("blocks password autofill when another named person signs", () => {
    const payload = btoa(JSON.stringify({ "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "Analyst" }));
    localStorage.setItem("microlims_token", `h.${payload}.s`);
    localStorage.setItem("microlims_username", "analyst");
    render(
      <PinnedLightTheme><MemoryRouter><AuthProvider>
        <SignatureDialog open meaningStatement="I approve." onCancel={() => {}} onConfirm={async () => {}}
          signerUsername={{ label: "Section Head username", value: "", onChange: () => {} }} />
      </AuthProvider></MemoryRouter></PinnedLightTheme>
    );
    expect(screen.getByLabelText(/^Section Head username/).getAttribute("autocomplete")).toBe("off");
    expect(screen.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("off");
  });
});
