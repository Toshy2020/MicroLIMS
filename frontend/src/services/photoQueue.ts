import axios from "axios";
import { photoQueueStore, type QueuedPhotoEntry } from "./drafts/draftStore";
import { evidencePhotoService, type EvidencePhotoItem, type PhotoTarget } from "./evidencePhotoService";
import { isNetworkError } from "./networkError";
import { serverMessage } from "../utils/errorMessage";

export type { QueuedPhotoEntry };

export function targetKeyOf(target: PhotoTarget): string {
  switch (target.targetType) {
    case "CountReading":
      return `CountReading:${target.targetId}`;
    case "StepResult":
      return `StepResult:${target.targetId}`;
    case "Location":
      return `Location:${target.targetId}:${target.stepName?.trim() ?? ""}`;
    case "MediaChallenge":
      return `MediaChallenge:${target.targetId}`;
    case "Pending":
      return `Pending:${target.testOrderId}:${target.stepName.trim()}:${target.sampleLocationId ?? 0}:${target.plateKey?.trim() ?? ""}`;
  }
}

export function isNetworkUploadError(err: unknown): boolean {
  return isNetworkError(err);
}

function makeQueueId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `pq-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function extractRejectReason(err: unknown): string {
  const srv = serverMessage(err);
  if (srv && srv.trim()) return srv.trim();
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return "Upload refused by server.";
}

function isSignedInAs(userId: number): boolean {
  return localStorage.getItem("microlims_user_id") === String(userId)
    && Boolean(localStorage.getItem("microlims_token"));
}

interface QueuedPhotoUpload {
  userId: number;
  target: PhotoTarget;
  photo: EvidencePhotoItem;
}

const uploadChannelName = "microlims-photo-uploads";

export function createPhotoQueue() {
  const uploadListeners = new Set<(event: QueuedPhotoUpload) => void>();
  let uploadChannel: BroadcastChannel | undefined;

  function notifyUpload(event: QueuedPhotoUpload) {
    for (const listener of uploadListeners) listener(event);
  }

  function broadcastUpload(event: QueuedPhotoUpload) {
    notifyUpload(event);
    if (typeof BroadcastChannel === "undefined") return;
    if (uploadChannel) {
      uploadChannel.postMessage(event);
    } else {
      const channel = new BroadcastChannel(uploadChannelName);
      channel.postMessage(event);
      channel.close();
    }
  }

  const inflightItems = new Set<string>();
  const inflightFlushes = new Map<number, Promise<void>>();

  async function uploadItem(item: QueuedPhotoEntry): Promise<"uploaded" | "pending" | "failed"> {
    try {
      const photo = await evidencePhotoService.upload({
        target: item.target,
        file: item.file,
        fileName: item.fileName,
        expectedUserId: item.userId,
        caption: item.caption,
        deviceCapturedAtText: item.deviceCapturedAtText,
        addedLaterReason: item.addedLaterReason
      });
      await photoQueueStore.remove(item.userId, item.id);
      broadcastUpload({ userId: item.userId, target: item.target, photo });
      return "uploaded";
    } catch (err) {
      if (!isSignedInAs(item.userId) || axios.isCancel(err)) {
        return item.state;
      }
      if (isNetworkUploadError(err)) {
        return item.state;
      }
      const rejectReason = extractRejectReason(err);
      await photoQueueStore.update({
        ...item,
        state: "failed",
        rejectReason
      });
      return "failed";
    }
  }

  const queue = {
    subscribeToUploads(listener: (event: QueuedPhotoUpload) => void): () => void {
      uploadListeners.add(listener);
      if (!uploadChannel && typeof BroadcastChannel !== "undefined") {
        uploadChannel = new BroadcastChannel(uploadChannelName);
        uploadChannel.onmessage = (message: MessageEvent<QueuedPhotoUpload>) => notifyUpload(message.data);
      }
      return () => {
        uploadListeners.delete(listener);
        if (uploadListeners.size === 0) {
          uploadChannel?.close();
          uploadChannel = undefined;
        }
      };
    },
    subscribe(listener: () => void): () => void {
      return photoQueueStore.subscribe(listener);
    },

    async enqueue(
      entry: Omit<QueuedPhotoEntry, "id" | "state" | "queuedAtDevice" | "targetKey" | "rejectReason"> & {
        targetKey?: string;
      }
    ): Promise<QueuedPhotoEntry> {
      const item: QueuedPhotoEntry = {
        ...entry,
        id: makeQueueId(),
        targetKey: entry.targetKey ?? targetKeyOf(entry.target),
        queuedAtDevice: new Date().toISOString(),
        state: "pending"
      };
      await photoQueueStore.put(item);
      return item;
    },

    async retryItem(userId: number, id: string, pendingOnly = false): Promise<"uploaded" | "pending" | "failed"> {
      if (!isSignedInAs(userId) || inflightItems.has(id)) return "pending";
      inflightItems.add(id);

      const uploadClaimed = async () => {
        const item = await photoQueueStore.get(userId, id);
        if (!item) return "failed";
        if (!isSignedInAs(userId)) return "pending";

        if (pendingOnly && item.state !== "pending") return item.state;
        return uploadItem(item);
      };

      try {
        if (navigator.locks) {
          return await navigator.locks.request("microlims-photo-queue:" + id, { ifAvailable: true },
            (lock) => lock ? uploadClaimed() : Promise.resolve("pending" as const));
        }
        return await uploadClaimed();
      } finally {
        inflightItems.delete(id);
      }
    },
    async flushForUser(userId: number): Promise<void> {
      if (!isSignedInAs(userId)) return;
      const existing = inflightFlushes.get(userId);
      if (existing) return existing;

      const promise = (async () => {
        const items = await photoQueueStore.listForUser(userId);
        const pending = items.filter((i) => i.state === "pending");
        for (const item of pending) {
          await queue.retryItem(userId, item.id, true);
        }
      })().finally(() => {
        inflightFlushes.delete(userId);
      });

      inflightFlushes.set(userId, promise);
      return promise;
    },

    async discardItem(userId: number, id: string): Promise<void> {
      if (isSignedInAs(userId)) await photoQueueStore.remove(userId, id);
    },

    async listForUser(userId: number): Promise<QueuedPhotoEntry[]> {
      if (!isSignedInAs(userId)) return [];
      const entries = await photoQueueStore.listForUser(userId);
      return isSignedInAs(userId) ? entries : [];
    },

    async listForTarget(userId: number, target: PhotoTarget): Promise<QueuedPhotoEntry[]> {
      const key = targetKeyOf(target);
      const items = await queue.listForUser(userId);
      return items.filter((i) => i.targetKey === key);
    }
  };
  return queue;
}

export const photoQueue = createPhotoQueue();
