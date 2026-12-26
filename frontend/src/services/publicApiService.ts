import { apiClient, ifMatch } from "./apiClient";
import { downloadServerCsv } from "./csvDownload";
import type { ApiResponse } from "./apiTypes";
import { toOutcome, type SignatureRequestOutcome } from "./signatureRequestService";

export const resources = ["Samples", "Results", "Certificates", "Items", "Quality", "Documents", "DocumentFiles", "Kpis"] as const;
export type Resource = typeof resources[number];
export type AccountType = "Internal" | "Customer";
export interface Scope { resource: Resource; sectionId: number | null }
export interface AccountSettings {
  name: string;
  owner: string;
  purpose: string;
  contact: string;
  accountType: AccountType;
  customerId: number | null;
  requestsPerMinute: number | null;
  scopes: Scope[];
}
export interface AccountKey {
  id: number;
  keyPrefix: string;
  createdAtUtc: string;
  createdByUserId: number;
  expiresAtUtc: string | null;
  supersededAtUtc: string | null;
  validUntilUtc: string | null;
  revokedAtUtc: string | null;
  lastSeenAtUtc: string | null;
  revokedByUserId: number | null;
  revokeReason: string | null;
}
export interface Account extends Omit<AccountSettings, "owner" | "purpose" | "contact" | "accountType"> {
  id: number;
  version: number;
  code: string;
  owner: string | null;
  purpose: string | null;
  contact: string | null;
  accountType: AccountType | null;
  isActive: boolean;
  createdAtUtc: string;
  createdByUserId: number;
  revokedAtUtc: string | null;
  revokedByUserId: number | null;
  revokeReason: string | null;
  keys: AccountKey[];
}
export interface IssuedKey { account: Account; keyId: number; plainKey: string }
export interface CustomerSettings { code: string; name: string; isActive: boolean }
export interface Customer extends CustomerSettings { id: number; version: number }
export interface AccessEntry {
  id: number;
  clientId: number;
  keyId: number;
  keyPrefix: string;
  method: string;
  path: string;
  queryParamsJson: string | null;
  statusCode: number;
  resultCount: number | null;
  durationMs: number;
  occurredAtUtc: string;
  clientIp: string | null;
  correlationId: string | null;
}

export const webhookEvents = [
  "sample.approved", "sample.rejected", "oos.opened", "oos.concluded", "document.revision.effective",
  "deviation.opened", "deviation.closed", "capa.opened", "capa.closed",
] as const;
export type WebhookEvent = typeof webhookEvents[number];
export interface WebhookSettings { url: string; events: WebhookEvent[]; isActive: boolean }
export interface WebhookSubscription extends WebhookSettings {
  id: number;
  accountId: number;
  pausedAtUtc: string | null;
  consecutiveFailuresSinceUtc: string | null;
}
export interface CreatedWebhook { subscription: WebhookSubscription; secret: string }
export interface Delivery {
  id: number;
  deliveryId: string;
  event: WebhookEvent;
  status: "Pending" | "Sending" | "Delivered" | "Failed" | "Held";
  attempts: number;
  createdAtUtc: string;
  deliveredAtUtc: string | null;
  lastError: string | null;
}

export const pageSize = 25;
const accounts = "/public-api/accounts";
const webhooks = "/public-api/webhooks";
const customers = "/customers";
type Response<T> = ApiResponse<T> & { data: T };

async function list<T>(url: string, params: object, signal: AbortSignal, size = pageSize): Promise<T[]> {
  const response = await apiClient.get<Response<T[]>>(url, { params: { ...params, pageSize: size }, signal });
  return response.data.data;
}
async function save<T>(url: string, payload?: object, version?: number): Promise<T> {
  return (await apiClient.post<Response<T>>(url, payload, ifMatch(version))).data.data;
}
async function update<T>(url: string, payload: object, version?: number): Promise<T> {
  return (await apiClient.put<Response<T>>(url, payload, ifMatch(version))).data.data;
}

export const publicApiService = {
  accounts: (afterId: number, signal: AbortSignal) => list<Account>(accounts, { afterId }, signal),
  createAccount: (code: string, settings: AccountSettings, expiresAtUtc: string | null) =>
    save<IssuedKey>(accounts, { code, settings, expiresAtUtc }),
  updateAccount: (account: Account, settings: AccountSettings) =>
    update<Account>(`${accounts}/${account.id}`, settings, account.version),
  issueKey: (id: number, expiresAtUtc: string | null) => save<IssuedKey>(`${accounts}/${id}/keys`, { expiresAtUtc }),
  rotateKey: (id: number, keyId: number, overlapDays: number, expiresAtUtc: string | null) =>
    save<IssuedKey>(`${accounts}/${id}/keys/${keyId}/rotate`, { overlapDays, expiresAtUtc }),
  revokeAccount: (id: number, reason: string) => apiClient.post(`${accounts}/${id}/revoke`, { reason }),
  revokeKey: (id: number, keyId: number, reason: string) => apiClient.post(`${accounts}/${id}/keys/${keyId}/revoke`, { reason }),
  accessLog: (clientId: number | undefined, beforeId: number, signal: AbortSignal) =>
    list<AccessEntry>("/public-api/access-log", { clientId, beforeId: beforeId || undefined }, signal),
  exportAccessLogCsv: (clientId: number | undefined) =>
    downloadServerCsv("/public-api/access-log/export", { clientId }, "microlims-api-access-log.csv"),
  customers: (afterId: number, signal: AbortSignal) => list<Customer>(customers, { afterId }, signal),
  async activeCustomers(signal: AbortSignal) {
    const rows: Customer[] = [];
    let afterId = 0;
    for (;;) {
      const page = await list<Customer>(`${customers}/active`, { afterId }, signal, 100);
      rows.push(...page);
      if (page.length < 100) return rows;
      afterId = page[page.length - 1].id;
    }
  },
  createCustomer: (settings: CustomerSettings) => save<Customer>(customers, settings),
  updateCustomer: (customer: Customer, settings: CustomerSettings, reason: string) =>
    update<Customer>(`${customers}/${customer.id}`, { ...settings, reason }, customer.version),
  changeSampleCustomer: async (
    id: number,
    version: number | undefined,
    customerId: number | null,
    reason: string,
    expectedQaRequired?: boolean | null
  ): Promise<SignatureRequestOutcome<{ sampleId: number; customerId: number | null; version: number }>> => {
    const res = await apiClient.put(
      `/samples/${id}/customer`,
      { customerId, reason, ...(expectedQaRequired !== undefined && expectedQaRequired !== null ? { expectedQaRequired } : {}) },
      ifMatch(version)
    );
    return toOutcome<{ sampleId: number; customerId: number | null; version: number }>(res);
  },
  subscriptions: (id: number, afterId: number, signal: AbortSignal) =>
    list<WebhookSubscription>(`${webhooks}/accounts/${id}`, { afterId }, signal),
  createSubscription: (id: number, settings: WebhookSettings) =>
    save<CreatedWebhook>(`${webhooks}/accounts/${id}`, settings),
  updateSubscription: (id: number, settings: WebhookSettings) =>
    update<WebhookSubscription>(`${webhooks}/${id}`, settings),
  resume: (id: number) => save<WebhookSubscription>(`${webhooks}/${id}/resume`),
  deliveries: (beforeId: number, signal: AbortSignal) => list<Delivery>(`${webhooks}/deliveries`, { beforeId }, signal),
  resend: (id: number) => apiClient.post(`${webhooks}/deliveries/${id}/resend`),
};
