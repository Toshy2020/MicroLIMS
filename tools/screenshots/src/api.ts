import { localAddress, type Config } from "./config.ts";

export interface WriteOptions {
  ifMatch?: string;
  reason?: string;
}

interface Envelope<T> {
  success: boolean;
  data: T;
  errors?: string[];
  message?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly errors: string[];
  readonly path: string;

  constructor(status: number, errors: string[], path: string) {
    super("HTTP " + status + " " + path + ": " + errors.join("; "));
    this.status = status;
    this.errors = errors;
    this.path = path;
  }
}

export class ApiSession {
  private readonly base: URL;
  private readonly token?: string;

  private constructor(base: URL, token?: string) {
    this.base = base;
    this.token = token;
  }

  static async login(cfg: Config, username: string, password: string): Promise<ApiSession> {
    const base = localAddress(cfg.apiBaseUrl);
    const path = "/api/auth/login";
    const session = new ApiSession(base);
    const login = await session.post<{ token?: string; mfaRequired?: boolean; mfaEnrolmentRequired?: boolean }>(path, { username, password });
    if (!login.token || login.mfaRequired || login.mfaEnrolmentRequired) {
      throw new Error("Login did not issue an access token. Check the MFA requirements for " + username + ".");
    }
    return new ApiSession(base, login.token);
  }

  get<T>(path: string) { return this.request<T>("GET", path); }
  post<T>(path: string, body: unknown, options?: WriteOptions) { return this.request<T>("POST", path, body, options); }
  put<T>(path: string, body: unknown, options?: WriteOptions) { return this.request<T>("PUT", path, body, options); }

  private async request<T>(method: string, path: string, body?: unknown, options?: WriteOptions): Promise<T> {
    const url = new URL(path, this.base);
    if (url.origin !== this.base.origin || !url.pathname.startsWith("/api/")) throw new Error("Invalid demo API path.");
    const headers = new Headers({ Accept: "application/json" });
    if (this.token) headers.set("Authorization", "Bearer " + this.token);
    if (body !== undefined) headers.set("Content-Type", "application/json");
    if (options?.ifMatch) headers.set("If-Match", options.ifMatch);
    if (options?.reason) headers.set("X-Change-Reason", options.reason);
    const response = await fetch(url, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(15_000)
    });
    const envelope: Envelope<T> | undefined = await response.json().catch(() => undefined);
    if (!response.ok || !envelope?.success) {
      throw new ApiError(response.status, envelope?.errors?.length ? envelope.errors : [envelope?.message ?? response.statusText], path);
    }
    return envelope.data;
  }
}
