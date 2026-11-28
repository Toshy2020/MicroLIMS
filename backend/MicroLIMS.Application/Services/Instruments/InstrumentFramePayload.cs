using System.Text;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Instruments;

/// <summary>
/// Decodes browser or agent frame submission payloads (<c>FrameText</c> or <c>FrameBase64</c>) into raw bytes.
/// </summary>
public static class InstrumentFramePayload
{
    public static byte[] Decode(SubmitInstrumentFrameRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);

        var hasText = !string.IsNullOrEmpty(request.FrameText);
        var hasBase64 = !string.IsNullOrEmpty(request.FrameBase64);

        if (hasText && hasBase64)
            throw new BusinessRuleException(
                MessageCodes.InstrumentReadingFrameAmbiguous,
                "Provide either FrameText or FrameBase64, not both.");

        if (hasBase64)
        {
            try
            {
                return Convert.FromBase64String(request.FrameBase64!);
            }
            catch (FormatException)
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentReadingFrameBase64Invalid,
                    "FrameBase64 must be valid base64.");
            }
        }

        return request.FrameText is not null
            ? Encoding.UTF8.GetBytes(request.FrameText)
            : Array.Empty<byte>();
    }
}
