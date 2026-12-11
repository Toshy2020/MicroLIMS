import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider, type Role } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { laboratorySectionService, type LaboratorySection } from "../../../services/laboratorySectionService";
import { reviewSettingsService, type ReviewSettingsDto } from "../../../services/reviewSettingsService";
import { ReviewSettingsCard } from "./ReviewSettingsCard";

// Network boundaries only: the section list and the review settings service.
vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getMySections: vi.fn() }
}));
vi.mock("../../../services/reviewSettingsService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../services/reviewSettingsService")>()),
  reviewSettingsService: { get: vi.fn(), setNearExpiryDays: vi.fn() }
}));

const getMySections = vi.mocked(laboratorySectionService.getMySections);
const get = vi.mocked(reviewSettingsService.get);
const save = vi.mocked(reviewSettingsService.setNearExpiryDays);

function seedAuth(permissions: string[], role: Role = "SectionHead") {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role, permission: permissions })}.x`);
  localStorage.setItem("microlims_full_name", "Sam Head");
  localStorage.setItem("microlims_username", "shead");
  localStorage.setItem("microlims_user_id", "7");
}

const section = (sectionId: number, sectionName: string): LaboratorySection => ({
  sectionId, sectionCode: sectionName.slice(0, 3).toUpperCase(), sectionName, departmentId: 1, departmentCode: "QC", departmentName: "QC"
});
const settings = (sectionId: number, nearExpiryDays: number | null, version = 3): ReviewSettingsDto => ({
  sectionId, nearExpiryDays, updatedAtUtc: nearExpiryDays == null ? null : "2026-12-01T09:00:00Z", updatedByName: "Sam Head", version
});

function mount() {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <ReviewSettingsCard />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  seedAuth([PERMISSIONS.REVIEW_CONFIGURE]);
  getMySections.mockReset();
  get.mockReset();
  save.mockReset();
  getMySections.mockResolvedValue([section(1, "Microbiology"), section(2, "Physicochemical")]);
  get.mockImplementation(async (id) => (id === 1 ? settings(1, 30) : settings(2, null, 0)));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const dialog = () => within(screen.getByRole("dialog"));

describe("ReviewSettingsCard", () => {
  it("shows nothing to a user without Review.Configure and asks the server for nothing", async () => {
    localStorage.clear();
    seedAuth([PERMISSIONS.SAMPLES_REVIEW]);
    mount();
    expect(screen.queryByRole("heading", { name: "Review exception settings" })).toBeNull();
    expect(getMySections).not.toHaveBeenCalled();
  });

  it("lists each section with its near-expiry window, or off", async () => {
    mount();
    expect(await screen.findByText("Near-expiry warning: 30 days before expiry")).toBeTruthy();
    expect(screen.getByText("Near-expiry warning: off")).toBeTruthy();
    expect(get).toHaveBeenCalledWith(1, expect.any(AbortSignal));
  });

  it("saves a window with the version it loaded, and shows the server's answer", async () => {
    const user = userEvent.setup();
    save.mockResolvedValue(settings(1, 45, 4));
    mount();

    await user.click(await screen.findByRole("button", { name: "Edit review settings for Microbiology" }));
    const days = dialog().getByLabelText(/Near-expiry window \(days\)/);
    expect((days as HTMLInputElement).value).toBe("30");
    await user.clear(days);
    await user.type(days, "45");
    await user.click(dialog().getByRole("button", { name: "Save" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith(1, 45, 3));
    expect(await screen.findByText("Near-expiry warning: 45 days before expiry")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("turns the window off by saving an empty value", async () => {
    const user = userEvent.setup();
    save.mockResolvedValue(settings(1, null, 4));
    mount();

    await user.click(await screen.findByRole("button", { name: "Edit review settings for Microbiology" }));
    await user.click(dialog().getByRole("checkbox", { name: /Off/ }));
    expect((dialog().getByLabelText(/Near-expiry window \(days\)/) as HTMLInputElement).disabled).toBe(true);
    await user.click(dialog().getByRole("button", { name: "Save" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith(1, null, 3));
  });

  it.each(["0", "366", "2.5", "-4", ""])("refuses %j inline, keeps the input and does not call the server", async (value) => {
    const user = userEvent.setup();
    mount();

    await user.click(await screen.findByRole("button", { name: "Edit review settings for Microbiology" }));
    const days = dialog().getByLabelText(/Near-expiry window \(days\)/);
    await user.clear(days);
    if (value) await user.type(days, value);
    await user.click(dialog().getByRole("button", { name: "Save" }));

    expect(await dialog().findByText("Enter a whole number of days from 1 to 365, or turn the setting off.")).toBeTruthy();
    expect((dialog().getByLabelText(/Near-expiry window \(days\)/) as HTMLInputElement).value).toBe(value);
    expect(days.getAttribute("aria-invalid")).toBe("true");
    expect(save).not.toHaveBeenCalled();
  });

  it("on a 409 keeps what was typed, asks for a reload and holds Save until then", async () => {
    const user = userEvent.setup();
    save.mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { message: "The review settings changed after they were loaded. Reload and try again." } }
    });
    mount();

    await user.click(await screen.findByRole("button", { name: "Edit review settings for Microbiology" }));
    const days = dialog().getByLabelText(/Near-expiry window \(days\)/);
    await user.clear(days);
    await user.type(days, "60");
    await user.click(dialog().getByRole("button", { name: "Save" }));

    expect(await dialog().findByText(/changed after they were loaded/)).toBeTruthy();
    expect((dialog().getByLabelText(/Near-expiry window \(days\)/) as HTMLInputElement).value).toBe("60");
    expect((dialog().getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);

    // Reloading shows the section's current setting and lets the reviewer try again.
    get.mockImplementation(async () => settings(1, 20, 5));
    await user.click(dialog().getByRole("button", { name: "Reload current settings" }));
    await waitFor(() => expect((dialog().getByLabelText(/Near-expiry window \(days\)/) as HTMLInputElement).value).toBe("20"));
    expect((dialog().getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the input and shows the message when saving fails for another reason", async () => {
    const user = userEvent.setup();
    save.mockRejectedValue({ isAxiosError: true, response: { status: 500, data: { message: "The server could not save." } } });
    mount();

    await user.click(await screen.findByRole("button", { name: "Edit review settings for Microbiology" }));
    const days = dialog().getByLabelText(/Near-expiry window \(days\)/);
    await user.clear(days);
    await user.type(days, "12");
    await user.click(dialog().getByRole("button", { name: "Save" }));

    expect(await dialog().findByText("The server could not save.")).toBeTruthy();
    expect((dialog().getByLabelText(/Near-expiry window \(days\)/) as HTMLInputElement).value).toBe("12");
  });

  it("asks before discarding an edit, and closes straight away when nothing changed", async () => {
    const user = userEvent.setup();
    mount();

    await user.click(await screen.findByRole("button", { name: "Edit review settings for Microbiology" }));
    await user.click(dialog().getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Edit review settings for Microbiology" }));
    const days = dialog().getByLabelText(/Near-expiry window \(days\)/);
    await user.clear(days);
    await user.type(days, "7");
    await user.click(dialog().getByRole("button", { name: "Cancel" }));

    expect(await screen.findByText("Discard changes?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByText("Discard changes?")).toBeNull());
    expect(save).not.toHaveBeenCalled();
  });

  it("shows an empty state when the user has no sections", async () => {
    getMySections.mockResolvedValue([]);
    mount();
    expect(await screen.findByText("No sections assigned")).toBeTruthy();
  });

  it("shows the failure with a retry when the sections cannot be loaded", async () => {
    const user = userEvent.setup();
    getMySections.mockRejectedValueOnce({ isAxiosError: true, message: "Network down", response: { status: 500, data: { message: "Sections are unavailable." } } });
    mount();
    expect(await screen.findByText("Sections are unavailable.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Near-expiry warning: 30 days before expiry")).toBeTruthy();
  });
});
