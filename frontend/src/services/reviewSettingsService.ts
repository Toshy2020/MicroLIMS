import { apiClient, ifMatch } from "./apiClient";
import type { ApiResponse } from "./apiTypes";

// Matches ReviewSettingsDto (ReviewSettingsService): nearExpiryDays null means the near-expiry warning is off.
export interface ReviewSettingsDto {
  sectionId: number;
  nearExpiryDays: number | null;
  updatedAtUtc: string | null;
  updatedByName: string | null;
  version: number;
}

export const NEAR_EXPIRY_DAYS_MIN = 1;
export const NEAR_EXPIRY_DAYS_MAX = 365;

export interface ConfigurableReviewSection {
  sectionId: number;
  sectionName: string;
}

export const reviewSettingsService = {
  async getSections(signal?: AbortSignal): Promise<ConfigurableReviewSection[]> {
    const res = await apiClient.get<ApiResponse<ConfigurableReviewSection[]>>("/review/settings/sections", { signal });
    if (!res.data.data) throw new Error("The review sections response was empty.");
    return res.data.data;
  },

  async get(sectionId: number, signal?: AbortSignal): Promise<ReviewSettingsDto> {
    const res = await apiClient.get<ApiResponse<ReviewSettingsDto>>(`/review/settings/${sectionId}`, { signal });
    if (!res.data.data) throw new Error("The review settings response was empty.");
    return res.data.data;
  },

  // The version the form was loaded with travels as If-Match; a stale one is refused with 409.
  async setNearExpiryDays(sectionId: number, nearExpiryDays: number | null, version: number): Promise<ReviewSettingsDto> {
    const res = await apiClient.put<ApiResponse<ReviewSettingsDto>>(
      `/review/settings/${sectionId}`,
      { nearExpiryDays },
      ifMatch(version)
    );
    if (!res.data.data) throw new Error("The review settings response was empty.");
    return res.data.data;
  }
};
