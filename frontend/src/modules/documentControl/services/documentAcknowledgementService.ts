import { apiClient } from "../../../services/apiClient";
import type {
  AcknowledgementPresentationDto,
  AcknowledgementSubmissionRequest,
  AcknowledgementResultDto
} from "../types/acknowledgementTypes";

export const documentAcknowledgementService = {
  getAcknowledgementContext: async (
    assignmentId: number
  ): Promise<AcknowledgementPresentationDto> => {
    const res = await apiClient.get(
      `/document-control/acknowledgements/assignments/${assignmentId}/context`
    );
    return res.data.data;
  },

  submitAcknowledgement: async (
    assignmentId: number,
    request: AcknowledgementSubmissionRequest
  ): Promise<AcknowledgementResultDto> => {
    const res = await apiClient.post(
      `/document-control/acknowledgements/assignments/${assignmentId}/submit`,
      request
    );
    return res.data.data;
  }
};
