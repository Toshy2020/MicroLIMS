// Mirrors MicroLIMS.Application.DTOs.Search.GlobalSearchItemDto.
export interface GlobalSearchItemDto {
  id: number;
  entityType: string;
  title: string;
  subtitle: string;
  status: string;
  matchedField: string;
  matchedValue: string;
  badgeColor: string;
  navigationTarget: string;
  metadata?: Record<string, string> | null;
}

export interface GlobalSearchCategoryDto {
  categoryName: string;
  count: number;
  items: GlobalSearchItemDto[];
}

export interface GlobalSearchResultDto {
  query: string;
  totalMatches: number;
  categories: GlobalSearchCategoryDto[];
  executionTimeMs: number;
}
