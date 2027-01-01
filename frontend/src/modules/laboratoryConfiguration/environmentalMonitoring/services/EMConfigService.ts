import { apiClient, ifMatch } from "../../../../services/apiClient";
import type {
  CreateRoomPayload,
  CreateRoomTestConfigPayload,
  EmGradeOptionsResponse,
  EmRoom,
  RoomTestConfig
} from "../emConfigTypes";

export const EMConfigService = {
  getDepartments: (signal?: AbortSignal) =>
    apiClient.get("/masterdata/departments", { signal }).then((r) => r.data.data),
  createDepartment: (name: string, cls: string, frequency: string, rule?: object) =>
    apiClient.post("/masterdata/departments", { name, class: cls, testingFrequency: frequency, frequency: rule }).then((r) => r.data.data),
  updateDepartment: (id: number, name: string, cls: string, frequency: string, version?: number, rule?: object) =>
    apiClient.put(`/masterdata/departments/${id}`, { name, class: cls, testingFrequency: frequency, frequency: rule }, ifMatch(version)).then((r) => r.data.data),
  deleteDepartment: (id: number) => apiClient.delete(`/masterdata/departments/${id}`),

  getRooms: (signal?: AbortSignal) =>
    apiClient.get("/masterdata/rooms", { signal }).then((r) => r.data.data),
  getEmGradeOptions: (signal?: AbortSignal): Promise<EmGradeOptionsResponse> =>
    apiClient.get("/masterdata/em-grade-options", { signal }).then((r) => r.data.data),
  createRoom: (name: string, departmentId: number, gradeClassification: string, extra?: { kind?: string; parentRoomId?: number | null; frequency?: object; gradeId?: number | null }) =>
    apiClient.post("/masterdata/rooms", { name, departmentId, gradeClassification, ...extra }).then((r) => r.data.data),
  createRoomsBatch: (rooms: CreateRoomPayload[]): Promise<EmRoom[]> =>
    apiClient.post("/masterdata/rooms/batch", rooms).then((r) => r.data.data),
  updateRoom: (id: number, name: string, departmentId: number, gradeClassification: string, version?: number, extra?: { kind?: string; parentRoomId?: number | null; frequency?: object; gradeId?: number | null }) =>
    apiClient.put(`/masterdata/rooms/${id}`, { name, departmentId, gradeClassification, ...extra }, ifMatch(version)).then((r) => r.data.data),
  deleteRoom: (id: number) => apiClient.delete(`/masterdata/rooms/${id}`),

  getRoomTestConfigurations: (roomId: number, signal?: AbortSignal) =>
    apiClient.get("/masterdata/room-test-configurations", { params: { roomId }, signal }).then((r) => r.data.data),
  createRoomTestConfiguration: (roomId: number, testType: string, testCode: string, alertLimit: string, actionLimit: string, specLimit: string, unit?: string) =>
    apiClient.post("/masterdata/room-test-configurations", { roomId, testType, testCode, alertLimit, actionLimit, specLimit, unit }).then((r) => r.data.data),
  createRoomTestConfigurationsBatch: (configs: CreateRoomTestConfigPayload[]): Promise<RoomTestConfig[]> =>
    apiClient.post("/masterdata/room-test-configurations/batch", configs).then((r) => r.data.data),
  updateRoomTestConfiguration: (id: number, testType: string, testCode: string, alertLimit: string, actionLimit: string, specLimit: string, unit?: string, version?: number) =>
    apiClient.put(`/masterdata/room-test-configurations/${id}`, { testType, testCode, alertLimit, actionLimit, specLimit, unit }, ifMatch(version)).then((r) => r.data.data),
  deleteRoomTestConfiguration: (id: number) => apiClient.delete(`/masterdata/room-test-configurations/${id}`)
};
