import axios, { AxiosError, InternalAxiosRequestConfig } from "axios";
import { MAINTENANCE_HEADER, notifyMaintenanceRefusal } from "./maintenanceSignal";
import { notifyNetworkFailure } from "./connectionSignal";
import { getApiBaseUrl } from "./apiBaseUrl";
import { isNetworkError } from "./networkError";
import { leaveForPage } from "./pageLeave";
import { translateServerErrorBody } from "../i18n/serverMessages";
import { readTokenClaims, readTokenUserId, TOKEN_REFRESHED_EVENT } from "../modules/authentication/tokenClaims";

// Single axios instance every module service goes through. No business
// logic here - it only attaches the auth token and handles 401s
// (Frozen Principle #3 - Frontend never implements laboratory rules).
const baseURL = getApiBaseUrl();

export { isNetworkError };

export const apiClient = axios.create({ baseURL });

// The backend stamps every response with X-Correlation-Id and exposes it
// via CORS. Holding on to the most recent failing one lets a client-side
// crash report attach to the same Incident as the backend error behind
// it, instead of the admin seeing two unrelated rows for one user action.
let lastCorrelationId: string | undefined;

// Stale ids are worse than none: attaching a fresh crash to an unrelated
// failure from ten minutes ago silently merges two incidents.
const CORRELATION_ID_TTL_MS = 30_000;
let lastCorrelationAt = 0;

export function getLastCorrelationId(): string | undefined {
  if (!lastCorrelationId) return undefined;
  return Date.now() - lastCorrelationAt <= CORRELATION_ID_TTL_MS ? lastCorrelationId : undefined;
}

function rememberCorrelationId(error: AxiosError): void {
  const header = error.response?.headers?.["x-correlation-id"];
  if (typeof header === "string" && header) {
    lastCorrelationId = header;
    lastCorrelationAt = Date.now();
  }
}

export interface UserBoundRequest {
  expectedUserId?: number;
}

function belongsToCurrentUser(config?: UserBoundRequest): boolean {
  return config?.expectedUserId === undefined
    || localStorage.getItem("microlims_user_id") === String(config.expectedUserId);
}

apiClient.interceptors.request.use((config: InternalAxiosRequestConfig & UserBoundRequest) => {
  const token = localStorage.getItem("microlims_token");
  if (config.expectedUserId !== undefined && (
    !belongsToCurrentUser(config) || readTokenUserId(token) !== String(config.expectedUserId)
  )) {
    throw new axios.CanceledError();
  }
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

const AUTH_STORAGE_KEYS = [
  "microlims_token",
  "microlims_refresh_token",
  "microlims_username",
  "microlims_role",
  "microlims_role_name",
  "microlims_permissions",
  "microlims_full_name",
  "microlims_user_id",
  "microlims_must_change_password"
];

function clearAuthStorageAndRedirect() {
  AUTH_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  leaveForPage("/login");
}

// Coalesce concurrent 401s into a single refresh call instead of firing
// one refresh request per failed request.
let refreshPromise: Promise<string | null> | null = null;

function refreshAccessToken(): Promise<string | null> {
  const storedRefreshToken = localStorage.getItem("microlims_refresh_token");
  if (!storedRefreshToken) return Promise.resolve(null);

  if (!refreshPromise) {
    refreshPromise = axios
      .post(`${baseURL}/auth/refresh`, { refreshToken: storedRefreshToken })
      .then((res) => {
        const { token, refreshToken, roleName } = res.data.data as { token: string; refreshToken: string; roleName?: string | null };
        localStorage.setItem("microlims_token", token);
        localStorage.setItem("microlims_refresh_token", refreshToken);
        // The new token carries the user's current role and permissions -
        // store them and tell AuthContext, so menus and page gates change
        // as soon as an administrator's change reaches this session.
        const { role, permissions } = readTokenClaims(token);
        if (role) localStorage.setItem("microlims_role", role);
        localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
        // Renaming a role does not invalidate tokens, so this is how an open
        // session learns the new name: on its next refresh.
        if (roleName) localStorage.setItem("microlims_role_name", roleName);
        window.dispatchEvent(new Event(TOKEN_REFRESHED_EVENT));
        return token;
      })
      .catch(() => null)
      .finally(() => {
        refreshPromise = null;
      });
  }

  return refreshPromise;
}

// File view and download requests use responseType "blob", so their error
// bodies arrive as Blobs too and every caller reading
// err.response.data.message sees nothing. Decode JSON error bodies back
// into objects so the backend's message reaches the UI.
async function decodeBlobErrorBody(error: AxiosError): Promise<void> {
  const response = error.response;
  const body = response?.data;
  if (!response || !(body instanceof Blob) || !body.type.includes("json")) return;
  try {
    response.data = JSON.parse(await body.text());
  } catch {
    // Not valid JSON - leave the original body in place.
  }
}

// A refusal the server sent with a message code is shown in the interface language:
// the sentence screens read (response.data.message) becomes the translated one.
// Uncoded responses are left exactly as they came.
// If the templates cannot be loaded the server's English sentence stays: the
// caller must still receive the original refusal, never a loading error.
async function translateCodedRefusal(error: AxiosError): Promise<void> {
  try {
    await translateServerErrorBody(error.response?.data);
  } catch (e) {
    console.warn("Server message templates could not be loaded; showing the server's sentence.", e);
  }
}

// What a laboratory user is told when the server gave no message of its own.
// Screens show `err.response?.data?.message ?? err.message`; without this,
// err.message was axios's own text - "Request failed with status code 500",
// "Network Error" - which tells an analyst nothing about what to do next.
function friendlyTransportMessage(error: AxiosError): string | null {
  const status = error.response?.status;
  if (!error.response) {
    if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
      return "The server took too long to respond. Check your connection and try again.";
    }
    return "Could not reach the MicroLIMS server. Check your network connection and try again.";
  }
  if (status === 400) return "The request could not be processed. Check the entered values and try again.";
  if (status === 401) return "Your sign-in is no longer valid. Please sign in again.";
  if (status === 403) return "You do not have permission to perform this action.";
  if (status === 404) return "The requested record could not be found. It may have been removed.";
  if (status === 409) return "This record was changed by someone else. Reload it and make your change again.";
  if (status === 413) return "The file is too large to upload.";
  if (status === 429) return "Too many requests in a short time. Wait a moment and try again.";
  if (status !== undefined && status >= 500) {
    return "The server could not complete the request. Try again; if it keeps happening, contact your system administrator.";
  }
  return null;
}

// Keeps the technical text for the error reporter and the browser console,
// and puts a readable explanation where screens look for one.
function humanizeError(error: AxiosError): void {
  if (axios.isCancel(error)) return;
  const friendly = friendlyTransportMessage(error);
  if (!friendly) return;
  (error as AxiosError & { technicalMessage?: string }).technicalMessage = error.message;
  error.message = friendly;
}

// While maintenance mode is on the API refuses writes with 503 + X-Maintenance-Mode.
// Surface the server's own message (screens read error.message / data.message)
// and let the status provider show it, rather than the generic "server error" text.
function handleMaintenanceRefusal(error: AxiosError): boolean {
  if (error.response?.status !== 503 || error.response.headers?.[MAINTENANCE_HEADER] !== "on") return false;
  const body = error.response.data as { message?: string } | undefined;
  const message = body?.message || "MicroLIMS is in maintenance mode. Your change was not saved.";
  error.message = message;
  notifyMaintenanceRefusal(message);
  return true;
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    rememberCorrelationId(error);
    if (isNetworkError(error)) notifyNetworkFailure();
    await decodeBlobErrorBody(error);
    await translateCodedRefusal(error);
    if (handleMaintenanceRefusal(error)) return Promise.reject(error);

    const config = error.config as RetryableRequestConfig | undefined;
    const isAuthEndpoint =
      config?.url?.includes("/auth/refresh") ||
      config?.url?.includes("/auth/login") ||
      config?.url?.includes("/auth/mfa/verify") ||
      config?.url?.includes("/auth/mfa/enrol/token/");

    if (error.response?.status !== 401 || !config || config._retry || isAuthEndpoint) {
      humanizeError(error);
      return Promise.reject(error);
    }

    config._retry = true;
    const newToken = await refreshAccessToken();
    if (!newToken) {
      clearAuthStorageAndRedirect();
      humanizeError(error);
      return Promise.reject(error);
    }

    config.headers.Authorization = `Bearer ${newToken}`;
    return apiClient(config);
  }
);

// Request config for an edit: sends the Version of the record the form was
// loaded with as If-Match, so the server refuses the save (409, "reload and
// make your change again") if someone else changed the record since.
export function ifMatch(version: number | null | undefined): { headers?: Record<string, string> } {
  return version == null ? {} : { headers: { "If-Match": `"${version}"` } };
}

export const CHANGE_REASON_HEADER = "X-Change-Reason";

export function withChangeReason(
  version?: number | null,
  reason?: string | null
): { headers?: Record<string, string> } {
  const headers: Record<string, string> = {};
  if (version != null) headers["If-Match"] = `"${version}"`;
  const trimmed = reason?.trim();
  if (trimmed) headers[CHANGE_REASON_HEADER] = encodeURIComponent(trimmed);
  return Object.keys(headers).length === 0 ? {} : { headers };
}

// The header an approved change control travels in (CONF-227). The backend accepts one value of
// letters, digits and hyphens, at most 20 characters, and ignores it when the laboratory's gate is off.
export const CHANGE_CONTROL_HEADER = "X-Change-Control";

// Adds the change-control header to a request config for ONE request. Other headers (If-Match, the
// change reason) are kept; the config passed in is never changed. No number leaves the config as it was.
export function withChangeControl(
  config: { headers?: Record<string, string> } | undefined,
  changeControlNumber: string | null | undefined
): { headers?: Record<string, string> } {
  const number = changeControlNumber?.trim();
  if (!number) return config ?? {};
  return { ...config, headers: { ...config?.headers, [CHANGE_CONTROL_HEADER]: number } };
}

export function isReasonRequiredError(err: unknown): boolean {
  const axiosError = err as {
    response?: { data?: { fieldErrors?: Array<{ field?: string; message?: string }> } };
  };
  const fieldErrors = axiosError?.response?.data?.fieldErrors;
  return Array.isArray(fieldErrors) && fieldErrors.some((f) => f.field?.toLowerCase() === "reason");
}
