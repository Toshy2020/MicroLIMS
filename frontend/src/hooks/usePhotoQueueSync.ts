import { useEffect } from "react";
import { photoQueue } from "../services/photoQueue";

/**
 * Flushes queued offline evidence photos for the signed-in user whenever the
 * browser emits an "online" event (and once on mount if currently online).
 */
export function usePhotoQueueSync(userId: number | null): void {
  useEffect(() => {
    if (!userId || userId <= 0) return;

    const onOnline = () => {
      void photoQueue.flushForUser(userId).catch(() => {
        // Individual queue entries record their own retry/failed state.
      });
    };

    window.addEventListener("online", onOnline);
    if (typeof navigator === "undefined" || navigator.onLine !== false) {
      onOnline();
    }

    return () => {
      window.removeEventListener("online", onOnline);
    };
  }, [userId]);
}
