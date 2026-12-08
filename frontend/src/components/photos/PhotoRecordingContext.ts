import { createContext } from "react";

export const PhotoRecordingContext = createContext<{ locked?: boolean; timeZone?: string }>({});
