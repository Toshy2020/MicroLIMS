import { apiClient } from "./apiClient";

export interface LaboratorySection {
  sectionId: number;
  sectionCode: string;
  sectionName: string;
  departmentId: number;
  departmentCode: string;
  departmentName: string;
  physchemAreas?: ("fp" | "rmpm")[];
}

export type PhyschemArea = "FinishedProduct" | "RawPackaging" | "Both";

export interface UserMembership {
  departmentId: number;
  sectionId: number | null;
  physchemArea?: PhyschemArea | null;
}

export async function getSections(signal?: AbortSignal): Promise<LaboratorySection[]> {
  return (await apiClient.get("/org/sections", { signal })).data.data;
}

export async function getMySections(signal?: AbortSignal): Promise<LaboratorySection[]> {
  return (await apiClient.get("/org/my-sections", { signal })).data.data;
}

export async function getUserMemberships(userId: number): Promise<UserMembership[]> {
  return (await apiClient.get(`/org/users/${userId}/memberships`)).data.data;
}

// A membership change decides what laboratory data the user can see and act on, so the server requires the reason.
export async function replaceUserMemberships(
  userId: number,
  memberships: UserMembership[],
  reason: string
): Promise<UserMembership[]> {
  return (await apiClient.put(`/org/users/${userId}/memberships`, { memberships, reason })).data.data;
}

export const laboratorySectionService = {
  getSections,
  getMySections,
  getUserMemberships,
  replaceUserMemberships
};

