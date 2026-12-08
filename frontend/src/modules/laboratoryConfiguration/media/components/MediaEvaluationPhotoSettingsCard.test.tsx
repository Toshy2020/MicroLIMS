import { AxiosError } from "axios";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "../../../../i18n";
import { apiClient } from "../../../../services/apiClient";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { MediaEvaluationPhotoSettingsCard } from "./MediaEvaluationPhotoSettingsCard";

const settings = ["GrowthPromotion", "IndicationInhibition", "EnrichmentCharacteristics"].map((evaluationType, i) => ({
  sectionId: 12, sectionName: "Media Lab", evaluationType, photoRequired: false, version: i + 20
}));
const labels = ["Growth Promotion", "Indication / Inhibition", "Enrichment Characteristics"];
const endpoint = "/masterdata/media-evaluation-photo-settings";

function mount(isManager: boolean) {
  render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter><MediaEvaluationPhotoSettingsCard isManager={isManager} /></MemoryRouter>
      </PinnedLightTheme>
    </I18nextProvider>
  );
}

beforeEach(() => {
  vi.spyOn(apiClient, "get").mockResolvedValue({ data: { data: settings } });
});
afterEach(() => vi.restoreAllMocks());

it("saves all three requirements for the laboratory with their loaded versions", async () => {
  const user = userEvent.setup();
  const put = vi.spyOn(apiClient, "put");
  mount(true);
  for (const [index, label] of labels.entries()) {
    const { sectionId, evaluationType, version } = settings[index];
    put.mockResolvedValueOnce({ data: { data: { ...settings[index], photoRequired: true, version: version + 1 } } });
    const toggle = await screen.findByLabelText(`Media Lab — ${label}`);
    expect(toggle).toHaveProperty("checked", false);
    await user.click(toggle);
    await waitFor(() => expect(toggle).toHaveProperty("checked", true));
    expect(put).toHaveBeenNthCalledWith(index + 1, endpoint, { sectionId, evaluationType, photoRequired: true }, {
      headers: { "If-Match": `"${version}"` }
    });
  }
});

it("disables every requirement for non-managers", async () => {
  const put = vi.spyOn(apiClient, "put");
  mount(false);
  for (const label of labels) {
    const toggle = await screen.findByLabelText(`Media Lab — ${label}`);
    expect(toggle).toHaveProperty("disabled", true);
  }
  expect(put).not.toHaveBeenCalled();
});

it("shows the server refusal and preserves the prior setting", async () => {
  const user = userEvent.setup();
  const message = "Reload this laboratory's settings.";
  vi.spyOn(apiClient, "put").mockRejectedValue(Object.assign(new AxiosError("Conflict"), {
    response: { status: 409, data: { message } }
  }));
  mount(true);
  const toggle = await screen.findByLabelText("Media Lab — Growth Promotion");
  await user.click(toggle);
  expect((await screen.findByRole("alert")).textContent).toContain(message);
  expect(toggle).toHaveProperty("checked", false);
});

it("groups exactly three switches inside each named laboratory card", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [
    ...settings, ...settings.map((setting) => ({ ...setting, sectionId: 13, sectionName: "Second Lab" }))
  ] } });
  mount(true);
  for (const name of ["Media Lab", "Second Lab"]) {
    const card = within(await screen.findByRole("region", { name }));
    expect(card.getAllByRole("switch")).toHaveLength(3);
    for (const label of labels) expect(card.getByLabelText(new RegExp(name + " .* " + label))).toBeTruthy();
  }
});
