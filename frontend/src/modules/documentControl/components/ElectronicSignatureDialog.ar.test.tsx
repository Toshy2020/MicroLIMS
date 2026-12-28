import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { i18n } from "../../../i18n";
import { ElectronicSignatureDialog } from "./ElectronicSignatureDialog";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn(async () => ({
    Reviewed: "I have reviewed the test data and confirm it is complete and accurate.",
    "Approved:WorkingStandardQualification": "I approve this working standard qualification and release the standard for analytical testing.",
    "Rejected:WorkingStandardQualification": "I reject this working standard qualification.",
    "Approved:DocumentRevision": "I approve this document revision."
  }))
}));

describe("ElectronicSignatureDialog Arabic", () => {
  afterEach(async () => {
    cleanup();
    await i18n.changeLanguage("en");
  });

  it("renders signature dialog in Arabic while keeping English meaning", async () => {
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["documentControl"]);

    render(
      <PinnedLightTheme>
        <AuthProvider>
        <ElectronicSignatureDialog
          open
          onClose={vi.fn()}
          onConfirm={vi.fn()}
          documentCode="SOP-001"
          documentTitle="Sampling"
          revisionNumber="01"
        />
        </AuthProvider>
      </PinnedLightTheme>
    );

    // The recorded sentence stays English, marked as English and left to right.
    const sentence = await screen.findByText("I approve this document revision.");
    expect(sentence.getAttribute("lang")).toBe("en");
    expect(sentence.getAttribute("dir")).toBe("ltr");
  });

  it("lets password managers fill the approver's own password (WCAG 3.3.8)", async () => {
    await i18n.loadNamespaces(["documentControl"]);
    render(
      <PinnedLightTheme>
        <AuthProvider>
        <ElectronicSignatureDialog
          open
          onClose={vi.fn()}
          onConfirm={vi.fn()}
          documentCode="SOP-001"
          documentTitle="Sampling"
          revisionNumber="01"
        />
        </AuthProvider>
      </PinnedLightTheme>
    );
    const field = await screen.findByLabelText(/^كلمة المرور|^Password/);
    expect(field.getAttribute("autocomplete")).toBe("current-password");
  });
});
