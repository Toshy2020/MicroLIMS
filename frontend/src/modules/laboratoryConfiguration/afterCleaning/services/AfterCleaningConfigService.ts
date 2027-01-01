import { apiClient, ifMatch } from "../../../../services/apiClient";

export const AfterCleaningConfigService = {
  getMachines: (signal?: AbortSignal) =>
    apiClient.get("/masterdata/machines", { signal }).then((r) => r.data.data),
  createMachine: (name: string) => apiClient.post("/masterdata/machines", { name }).then((r) => r.data.data),
  updateMachine: (id: number, name: string, version?: number) => apiClient.put(`/masterdata/machines/${id}`, { name }, ifMatch(version)).then((r) => r.data.data),
  deleteMachine: (id: number) => apiClient.delete(`/masterdata/machines/${id}`),

  createMachinePart: (name: string, machineId: number) =>
    apiClient.post("/masterdata/machine-parts", { name, machineId }).then((r) => r.data.data),
  updateMachinePart: (id: number, name: string, machineId: number, version?: number) =>
    apiClient.put(`/masterdata/machine-parts/${id}`, { name, machineId }, ifMatch(version)).then((r) => r.data.data),
  deleteMachinePart: (id: number) => apiClient.delete(`/masterdata/machine-parts/${id}`),

  getPartConfigurations: (machinePartId: number, signal?: AbortSignal) =>
    apiClient.get("/masterdata/machine-part-configurations", { params: { machinePartId }, signal }).then((r) => r.data.data),
  createPartConfiguration: (
    machinePartId: number,
    testType: string,
    testCode: string,
    alertLimit: string,
    actionLimit: string,
    specLimit: string,
    isPathogenTest: boolean,
    unit?: string,
    extra?: {
      limitType?: "Range" | "NotMoreThan" | "NotLessThan" | "Qualitative" | null;
      lowerLimit?: number | null;
      upperLimit?: number | null;
      lowerInclusive?: boolean;
      upperInclusive?: boolean;
      expectedResultText?: string | null;
    }
  ) =>
    apiClient
      .post("/masterdata/machine-part-configurations", {
        machinePartId,
        testType,
        testCode,
        alertLimit: alertLimit || null,
        actionLimit: actionLimit || null,
        specLimit: specLimit || null,
        isPathogenTest,
        unit: unit || null,
        ...extra
      })
      .then((r) => r.data.data),
  updatePartConfiguration: (
    id: number,
    testType: string,
    testCode: string,
    alertLimit: string,
    actionLimit: string,
    specLimit: string,
    isPathogenTest: boolean,
    unit?: string,
    version?: number,
    extra?: {
      limitType?: "Range" | "NotMoreThan" | "NotLessThan" | "Qualitative" | null;
      lowerLimit?: number | null;
      upperLimit?: number | null;
      lowerInclusive?: boolean;
      upperInclusive?: boolean;
      expectedResultText?: string | null;
    }
  ) =>
    apiClient
      .put(
        `/masterdata/machine-part-configurations/${id}`,
        {
          testType,
          testCode,
          alertLimit: alertLimit || null,
          actionLimit: actionLimit || null,
          specLimit: specLimit || null,
          isPathogenTest,
          unit: unit || null,
          ...extra
        },
        ifMatch(version)
      )
      .then((r) => r.data.data),
  deletePartConfiguration: (id: number) => apiClient.delete(`/masterdata/machine-part-configurations/${id}`)
};
