import { apiClient } from "../services/apiClient";

import type { GlobalSearchResultDto } from "../services/globalSearchTypes";
export type { GlobalSearchItemDto, GlobalSearchCategoryDto, GlobalSearchResultDto } from "../services/globalSearchTypes";

export const globalSearchApi = {
  search: async (
    query: string,
    category?: string,
    limit: number = 5,
    signal?: AbortSignal
  ): Promise<GlobalSearchResultDto> => {
    const res = await apiClient.get<{ success: boolean; data: GlobalSearchResultDto }>("/search/global", {
      params: { q: query, category, limit },
      signal
    });
    return res.data?.data ?? { query, totalMatches: 0, categories: [], executionTimeMs: 0 };
  }
};
