import { AxiosError } from "axios";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { usePhotoQueueSync } from "../../hooks/usePhotoQueueSync";
import { i18n } from "../../i18n";
import { CameraError, cameraService } from "../../services/camera";
import { resetDraftDb } from "../../services/drafts/draftTestUtils";
import { evidencePhotoService, type PhotoTarget } from "../../services/evidencePhotoService";
import { photoQueue } from "../../services/photoQueue";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { PhotoStrip } from "./PhotoStrip";
import { evidencePhotoFixture as photo } from "./photoTestFixture";

const target: PhotoTarget = { targetType: "CountReading", targetId: 14 };
const plate = new File(["plate"], "plate.jpg", { type: "image/jpeg" });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function QueueSync() {
  usePhotoQueueSync(7);
  return null;
}

function renderStrip({
  controlled = false,
  readOnly = false,
  sync = false,
  onPhotosChanged
}: {
  controlled?: boolean;
  readOnly?: boolean;
  sync?: boolean;
  onPhotosChanged?: (photos: (typeof photo)[]) => void;
} = {}) {
  return render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            {sync && <QueueSync />}
            <PhotoStrip
              target={target}
              photos={controlled ? [] : undefined}
              readOnly={readOnly}
              photoRequired
              onPhotosChanged={onPhotosChanged}
              timeZone="UTC"
            />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    </I18nextProvider>
  );
}

beforeEach(async () => {
  await resetDraftDb();
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_token", "test-session");
  localStorage.setItem("microlims_permissions", JSON.stringify(["TestWorkflow.Execute"]));
  vi.spyOn(evidencePhotoService, "listByTarget").mockResolvedValue([photo]);
  vi.spyOn(evidencePhotoService, "fetchThumbBlob").mockResolvedValue(plate);
  vi.spyOn(evidencePhotoService, "fetchDisplayBlob").mockResolvedValue(plate);
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:plate");
    static revokeObjectURL = vi.fn();
  });
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shows later evidence and original metadata, zooms, and reports download failure", async () => {
  const user = userEvent.setup();
  const download = vi.spyOn(evidencePhotoService, "downloadOriginal").mockRejectedValue(new Error("download failed"));
  renderStrip();
  expect(screen.getByText("Photo required")).toBeTruthy();
  expect(await screen.findByText("Added later")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "View photo Reference plate" }));
  const dialog = await screen.findByRole("dialog");
  const viewer = within(dialog);
  const image = await viewer.findByRole("img", { name: "Reference plate" });
  expect(viewer.getByText(/Avery Analyst/)).toBeTruthy();
  expect(viewer.getByText(/UTC/)).toBeTruthy();
  expect(viewer.getByText(photo.sha256)).toBeTruthy();
  await user.click(viewer.getByRole("button", { name: "Zoom in" }));
  expect(getComputedStyle(image).transform).toBe("scale(1.5)");
  await user.click(viewer.getByRole("button", { name: "Zoom out" }));
  expect(getComputedStyle(image).transform).toBe("scale(1)");
  await user.click(viewer.getByRole("button", { name: "Zoom in" }));
  await user.click(viewer.getByRole("button", { name: "Reset (100%)" }));
  expect(getComputedStyle(image).transform).toBe("scale(1)");
  await user.click(viewer.getByRole("button", { name: "Download original" }));
  expect(download).toHaveBeenCalledWith(5);
  expect((await viewer.findByRole("alert")).textContent).toContain("Could not download the original photo.");
});

it("validates a void reason and displays the returned voided photo and reason", async () => {
  const user = userEvent.setup();
  const reason = "Wrong plate photographed";
  const voidPhoto = vi.spyOn(evidencePhotoService, "voidPhoto").mockResolvedValue({
    ...photo, voidReason: reason, voidedAtUtc: "2030-05-10T15:00:00Z", voidedByName: "Avery Analyst"
  });
  renderStrip();
  await user.click(await screen.findByRole("button", { name: "Void photo" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Void plate photo" }));
  const field = dialog.getByRole("textbox", { name: "Reason for voiding" });
  expect(field).toHaveProperty("maxLength", 1000);
  await user.type(field, "short");
  const confirm = dialog.getByRole("button", { name: "Void photo" });
  await user.click(confirm);
  expect((await dialog.findByRole("alert")).textContent).toContain("Enter a void reason of 10 to 1000 characters.");
  expect(voidPhoto).not.toHaveBeenCalled();
  await user.clear(field);
  await user.type(field, reason);
  await user.click(confirm);
  expect(voidPhoto).toHaveBeenCalledWith(5, reason);
  expect(await screen.findByText("Voided")).toBeTruthy();
  await user.click(await screen.findByRole("button", { name: "View photo Reference plate" }));
  expect(await screen.findByText(/Wrong plate photographed/)).toBeTruthy();
});

it("shows a queued network upload and keeps a server refusal visible until discard", async () => {
  const user = userEvent.setup();
  vi.spyOn(cameraService, "listCameras").mockResolvedValue([]);
  vi.spyOn(cameraService, "startCamera").mockRejectedValue(new CameraError("no-camera"));
  vi.spyOn(evidencePhotoService, "upload")
    .mockRejectedValueOnce(new AxiosError("offline", "ERR_NETWORK"))
    .mockRejectedValueOnce(Object.assign(new AxiosError("Conflict"), {
      response: { status: 409, data: { message: "Section already approved." } }
    }));
  renderStrip();
  await user.click(screen.getByRole("button", { name: "Take / add photo" }));
  await user.upload(screen.getByLabelText("Choose file instead", { selector: "input" }), plate);
  await user.click(await screen.findByRole("button", { name: "Use & upload" }));
  expect(await screen.findByText("Not yet recorded")).toBeTruthy();
  await user.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/Upload failed: Section already approved/)).toBeTruthy();
  expect(await photoQueue.listForUser(7)).toMatchObject([{ state: "failed" }]);
  await user.click(screen.getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByText(/Upload failed: Section already approved/)).toBeNull());
});

it.each([false, true])("adds a reconnected upload to the open gallery (controlled %s)", async (controlled) => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  vi.mocked(evidencePhotoService.listByTarget).mockResolvedValue([]);
  const upload = vi.spyOn(evidencePhotoService, "upload").mockResolvedValue(photo);
  const onPhotosChanged = vi.fn();
  await photoQueue.enqueue({ userId: 7, target, file: plate, fileName: plate.name, contentType: plate.type });
  renderStrip({ controlled, sync: true, onPhotosChanged });
  expect(await screen.findByText("Not yet recorded")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "View photo Reference plate" })).toBeNull();
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(await screen.findByRole("button", { name: "View photo Reference plate" })).toBeTruthy();
  expect(screen.getByText("1 photo")).toBeTruthy();
  expect(onPhotosChanged).toHaveBeenCalledWith([photo]);
  await waitFor(() => expect(screen.queryByText("Not yet recorded")).toBeNull());
  expect(upload).toHaveBeenCalledOnce();
});

it("disables Retry and preserves Discard on a locked strip", async () => {
  const user = userEvent.setup();
  const upload = vi.spyOn(evidencePhotoService, "upload");
  await photoQueue.enqueue({ userId: 7, target, file: plate, fileName: plate.name, contentType: plate.type });
  renderStrip({ readOnly: true });
  const retry = await screen.findByRole("button", { name: "Retry" });
  expect(retry).toHaveProperty("disabled", true);
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
  await expect(user.click(retry)).rejects.toThrow(/pointer-events/);
  expect(upload).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByText("Not yet recorded")).toBeNull());
});

it("clears the old gallery and its open viewer when the target changes and the next list fails", async () => {
  const user = userEvent.setup();
  const nextList = deferred<typeof photo[]>();
  vi.mocked(evidencePhotoService.listByTarget).mockResolvedValueOnce([photo]).mockReturnValueOnce(nextList.promise);
  const view = (targetId: number) => <PinnedLightTheme><MemoryRouter><AuthProvider>
    <PhotoStrip target={{ targetType: "CountReading", targetId }} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>;
  const { rerender } = render(view(14));
  await user.click(await screen.findByRole("button", { name: "View photo Reference plate" }));
  expect(await screen.findByRole("dialog")).toBeTruthy();
  rerender(view(15));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Void photo" })).toBeNull();
  nextList.reject(new Error("list unavailable"));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /View photo/ })).toBeNull();
});

it("clears the void dialog and fetched list when the target changes", async () => {
  const user = userEvent.setup();
  const nextList = deferred<typeof photo[]>();
  vi.mocked(evidencePhotoService.listByTarget).mockResolvedValueOnce([photo]).mockReturnValueOnce(nextList.promise);
  const view = (targetId: number) => <I18nextProvider i18n={i18n}><PinnedLightTheme><MemoryRouter><AuthProvider>
    <PhotoStrip target={{ targetType: "CountReading", targetId }} />
  </AuthProvider></MemoryRouter></PinnedLightTheme></I18nextProvider>;
  const { rerender } = render(view(14));
  await user.click(await screen.findByRole("button", { name: "Void photo" }));
  expect(await screen.findByRole("dialog", { name: "Void plate photo" })).toBeTruthy();
  rerender(view(15));
  expect(screen.queryByRole("dialog", { name: "Void plate photo" })).toBeNull();
  expect(screen.queryByRole("button", { name: /View photo/ })).toBeNull();
  nextList.resolve([]);
  await waitFor(() => expect(evidencePhotoService.listByTarget).toHaveBeenCalledTimes(2));
});

it("labels an unavailable thumbnail and isolates its ID", async () => {
  vi.mocked(evidencePhotoService.fetchThumbBlob).mockRejectedValue(new Error("thumbnail unavailable"));
  renderStrip();
  const fallback = await screen.findByText("Thumbnail unavailable");
  expect(fallback.querySelector("bdi[dir=ltr]")?.textContent).toBe("#5");
});
