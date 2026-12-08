import { AxiosError } from "axios";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "../../i18n";
import { CameraError, cameraService } from "../../services/camera";
import { evidencePhotoService, type PhotoTarget } from "../../services/evidencePhotoService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { CameraCaptureDialog } from "./CameraCaptureDialog";
import { evidencePhotoFixture } from "./photoTestFixture";

const target: PhotoTarget = { targetType: "CountReading", targetId: 6 };
const plate = new File(["photo"], "plate.jpg", { type: "image/jpeg" });

function renderCapture(requireAddedLaterReason = false) {
  const onClose = vi.fn();
  const onUploaded = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter>
          <CameraCaptureDialog open onClose={onClose} onUploaded={onUploaded} target={target} requireAddedLaterReason={requireAddedLaterReason} />
        </MemoryRouter>
      </PinnedLightTheme>
    </I18nextProvider>
  );
  return { onClose, onUploaded };
}

beforeEach(() => {
  vi.spyOn(cameraService, "listCameras").mockResolvedValue([]);
  vi.spyOn(cameraService, "startCamera").mockResolvedValue(new EventTarget() as MediaStream);
  vi.spyOn(cameraService, "stopCamera").mockImplementation(() => {});
  vi.spyOn(cameraService, "captureFrame").mockResolvedValue(plate);
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:plate");
    static revokeObjectURL = vi.fn();
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("captures with the keyboard, previews, limits the caption and uploads", async () => {
  const user = userEvent.setup();
  const upload = vi.spyOn(evidencePhotoService, "upload").mockImplementation(async () => {
    throw Object.assign(new AxiosError("Conflict"), {
      response: { status: 409, data: { message: "Section already approved." } }
    });
  });
  const { onClose } = renderCapture();
  const dialog = await screen.findByRole("dialog", { name: "Take or add plate photo" });
  const take = await screen.findByRole("button", { name: "Take photo" });
  await waitFor(() => expect(take).toHaveProperty("disabled", false));
  for (let tab = 0; tab < 12 && document.activeElement !== take; tab++) await user.tab();
  expect(document.activeElement).toBe(take);
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("img", { name: "Captured plate photo preview" })).toBeTruthy();
  const caption = screen.getByRole("textbox", { name: "Caption (optional)" });
  await user.click(caption);
  await user.paste("x".repeat(201));
  expect(caption).toHaveProperty("value", "x".repeat(200));
  expect(screen.getByText("200/200")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Use & upload" }));
  expect(upload).toHaveBeenCalledWith(expect.objectContaining({ target, file: plate, caption: "x".repeat(200) }));
  expect(await screen.findByText("Section already approved.")).toBeTruthy();
  expect(dialog).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledOnce();
});

it("provides the file fallback after camera permission is denied and validates files and the later reason", async () => {
  const user = userEvent.setup({ applyAccept: false });
  vi.mocked(cameraService.startCamera).mockRejectedValue(new CameraError("permission-denied"));
  const upload = vi.spyOn(evidencePhotoService, "upload").mockResolvedValue(evidencePhotoFixture);
  const { onClose } = renderCapture(true);
  expect(await screen.findByText(/Camera permission was denied/)).toBeTruthy();
  const chooser = screen.getByLabelText("Choose file instead", { selector: "input" });
  await user.upload(chooser, new File(["text"], "notes.txt", { type: "text/plain" }));
  expect(await screen.findByText(/File type is not supported/)).toBeTruthy();
  const oversized = new File(["photo"], "large.jpg", { type: "image/jpeg" });
  Object.defineProperty(oversized, "size", { value: 26_214_401 });
  await user.upload(chooser, oversized);
  expect(await screen.findByText(/exceeds the 25 MB/)).toBeTruthy();
  await user.upload(chooser, plate);
  const submit = await screen.findByRole("button", { name: "Use & upload" });
  const reason = screen.getByRole("textbox", { name: "Reason for adding photo later" });
  await user.type(reason, "short");
  await user.click(submit);
  expect(await screen.findByText("Enter a reason of 10 to 1000 characters.")).toBeTruthy();
  expect(upload).not.toHaveBeenCalled();
  await user.clear(reason);
  await user.type(reason, "Camera access restored");
  await user.click(submit);
  expect(upload).toHaveBeenCalledWith(expect.objectContaining({ target, file: plate, fileName: "plate.jpg", addedLaterReason: "Camera access restored" }));
  expect(onClose).toHaveBeenCalledOnce();
});

it("submits a successful camera capture, publishes the recorded photo, and closes", async () => {
  const user = userEvent.setup();
  const upload = vi.spyOn(evidencePhotoService, "upload").mockResolvedValue(evidencePhotoFixture);
  const { onClose, onUploaded } = renderCapture();
  const take = await screen.findByRole("button", { name: "Take photo" });
  await waitFor(() => expect(take).toHaveProperty("disabled", false));
  await user.click(take);
  await user.click(await screen.findByRole("button", { name: "Use & upload" }));
  expect(upload).toHaveBeenCalledWith(expect.objectContaining({ target, file: plate }));
  expect(onUploaded).toHaveBeenCalledExactlyOnceWith(evidencePhotoFixture);
  expect(onClose).toHaveBeenCalledOnce();
});
