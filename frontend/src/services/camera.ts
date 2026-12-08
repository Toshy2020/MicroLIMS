export type CameraErrorCode = "permission-denied" | "no-camera" | "unavailable";

export class CameraError extends Error {
  readonly code: CameraErrorCode;

  constructor(code: CameraErrorCode, message?: string) {
    super(message ?? code);
    this.name = "CameraError";
    this.code = code;
  }
}

function mapMediaError(err: unknown): CameraError {
  if (err instanceof CameraError) return err;
  const name = err instanceof Error ? err.name : (err as { name?: string } | null)?.name ?? "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return new CameraError("permission-denied", "Camera permission was denied.");
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return new CameraError("no-camera", "No camera device was found.");
  }
  return new CameraError("unavailable", err instanceof Error ? err.message : "Camera is unavailable.");
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === "videoinput");
  } catch {
    return [];
  }
}

export async function startCamera(
  videoEl: HTMLVideoElement,
  opts?: { deviceId?: string; facingMode?: "environment" | "user" }
): Promise<MediaStream> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new CameraError("unavailable", "Camera API is not available in this browser.");
  }

  const videoConstraints: MediaTrackConstraints = opts?.deviceId
    ? { deviceId: { exact: opts.deviceId } }
    : { facingMode: opts?.facingMode ?? "environment" };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
  } catch (err) {
    throw mapMediaError(err);
  }

  videoEl.srcObject = stream;
  if (typeof videoEl.play === "function") {
    try {
      await videoEl.play();
    } catch {
      // Autoplay policies or jsdom stubs may reject play() while stream is attached.
    }
  }
  return stream;
}

export async function captureFrame(videoEl: HTMLVideoElement): Promise<Blob> {
  const width = videoEl.videoWidth || 1280;
  const height = videoEl.videoHeight || 720;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new CameraError("unavailable", "Canvas 2D context is not available.");
  }
  ctx.drawImage(videoEl, 0, 0, width, height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new CameraError("unavailable", "Could not capture frame from camera."));
        }
      },
      "image/jpeg",
      0.92
    );
  });
}

export function stopCamera(
  stream: MediaStream | null | undefined,
  videoEl?: HTMLVideoElement | null
): void {
  if (stream) {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }
  if (videoEl && "srcObject" in videoEl) {
    videoEl.srcObject = null;
  }
}

export const cameraService = {
  listCameras,
  startCamera,
  captureFrame,
  stopCamera
};
