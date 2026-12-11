import { apiClient } from "./apiClient";
import type { ApiResponse } from "./apiTypes";

// Review by exception: the shapes match ReviewExceptionTickService (ReviewExceptionListDto and its items).
// The backend computes every exception and the "seen" state; the screen only shows them.

export type ReviewExceptionGroup = "Values" | "Incubation" | "MaterialsEquipment" | "ResultsHistory";

export interface ReviewExceptionItemDto {
  key: string;
  group: ReviewExceptionGroup | string;
  kind: string;
  testOrderId: number;
  testCode: string;
  summary: string;
  details: Record<string, string>;
  evidenceRef: string | null;
  seen: boolean;
  comment: string | null;
  tickedAtUtc: string | null;
}

export interface ReviewExceptionListDto {
  exceptions: ReviewExceptionItemDto[];
  total: number;
  seen: number;
}

export interface ReviewExceptionTickDto {
  seen: boolean;
  comment: string | null;
  tickedAtUtc: string | null;
}

// Longest comment the server accepts (ReviewExceptionTickService.MaxCommentLength).
export const REVIEW_EXCEPTION_COMMENT_MAX = 1000;

export const reviewExceptionService = {
  async getExceptions(sampleId: number, sectionId: number, signal?: AbortSignal): Promise<ReviewExceptionListDto> {
    const res = await apiClient.get<ApiResponse<ReviewExceptionListDto>>(
      `/samples/${sampleId}/review/exceptions`,
      { params: { sectionId }, signal }
    );
    if (!res.data.data) throw new Error("The review exception list response was empty.");
    return res.data.data;
  },

  async setTick(
    sampleId: number,
    sectionId: number,
    key: string,
    seen: boolean,
    comment: string | null,
    signal?: AbortSignal
  ): Promise<ReviewExceptionTickDto> {
    const res = await apiClient.put<ApiResponse<ReviewExceptionTickDto>>(
      `/samples/${sampleId}/review/exceptions/${encodeURIComponent(key)}/tick`,
      { sectionId, seen, comment },
      { signal }
    );
    if (!res.data.data) throw new Error("The review exception tick response was empty.");
    return res.data.data;
  }
};
