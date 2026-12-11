import { apiClient, ifMatch } from "../../../services/apiClient";
import type { ApiResponse } from "../../../services/apiTypes";
import type { DayOfWeekName } from "../../laboratoryConfiguration/escalation/services/workingHoursService";

export type Frequency = "Daily" | "Weekly" | "Monthly";

export interface ScheduleRequest {
  frequency: Frequency;
  weekday: DayOfWeekName | null;
  dayOfMonth: number | null;
  localTime: string;
  recipientUserIds: number[];
  recipientSectionIds: number[];
}

export interface ReportSchedule extends ScheduleRequest {
  id: number;
  version: number;
  reportId: number;
  recipientUsers: { id: number; fullName: string; username: string }[];
  recipientSections: { id: number; name: string }[];
  isActive: boolean;
  consecutiveFailures: number;
  pausedAtUtc: string | null;
  nextRunAtUtc: string;
  lastRunAtUtc: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export const schedulePath = (reportId: number) => `/reports/saved/${reportId}/schedules`;

export const scheduleService = {
  async create(reportId: number, request: ScheduleRequest) {
    return (await apiClient.post<ApiResponse<ReportSchedule>>(schedulePath(reportId), request)).data.data;
  },
  async resume(reportId: number, schedule: ReportSchedule) {
    return (await apiClient.post<ApiResponse<ReportSchedule>>(
      `${schedulePath(reportId)}/${schedule.id}/resume`, undefined, ifMatch(schedule.version)
    )).data.data;
  },
  async delete(reportId: number, schedule: ReportSchedule) {
    await apiClient.delete(`${schedulePath(reportId)}/${schedule.id}`, ifMatch(schedule.version));
  }
};
