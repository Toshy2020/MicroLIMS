using System.Globalization;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Application.Services.EvidencePhotos;

// Server-side file validation for evidence photos. Strictly allows only
// .jpg, .jpeg, .png, and .webp, checking size, extension, declared MIME type,
// and magic-byte signature independently.
public sealed class EvidencePhotoFileValidator
{
    public const long DefaultMaxFileSizeBytes = 26_214_400L; // 25 MB

    private readonly long _maxFileSizeBytes;

    private static readonly Dictionary<string, (string MimeType, byte[]? Signature)> AllowedFormats = new()
    {
        [".jpg"] = ("image/jpeg", [0xFF, 0xD8, 0xFF]),
        [".jpeg"] = ("image/jpeg", [0xFF, 0xD8, 0xFF]),
        [".png"] = ("image/png", [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
        [".webp"] = ("image/webp", null) // RIFF....WEBP checked explicitly
    };

    public EvidencePhotoFileValidator(long maxFileSizeBytes = DefaultMaxFileSizeBytes)
    {
        _maxFileSizeBytes = maxFileSizeBytes > 0 ? maxFileSizeBytes : DefaultMaxFileSizeBytes;
    }

    public ApiError? ValidateCoded(string originalFileName, string declaredContentType, long sizeBytes, byte[] contentPrefix)
    {
        var maxMb = Math.Max(1, _maxFileSizeBytes / 1024 / 1024).ToString(CultureInfo.InvariantCulture);

        if (sizeBytes <= 0)
        {
            return new ApiError(
                MessageCodes.EvidencePhotoFileEmpty,
                null,
                "The uploaded photo file is empty.");
        }

        if (sizeBytes > _maxFileSizeBytes)
        {
            return new ApiError(
                MessageCodes.EvidencePhotoFileTooLarge,
                new Dictionary<string, string> { ["maxMb"] = maxMb },
                $"Photo exceeds the maximum allowed size of {maxMb} MB.");
        }

        var ext = Path.GetExtension(originalFileName ?? string.Empty).ToLowerInvariant();
        if (string.IsNullOrEmpty(ext) || !AllowedFormats.TryGetValue(ext, out var spec))
        {
            return new ApiError(
                MessageCodes.EvidencePhotoUnsupportedFileType,
                new Dictionary<string, string> { ["extension"] = ext },
                $"File type '{ext}' is not supported. Supported types: JPG, JPEG, PNG, WEBP.");
        }

        var normalizedMime = (declaredContentType ?? string.Empty).Split(';')[0].Trim().ToLowerInvariant();
        if (!string.Equals(normalizedMime, spec.MimeType, StringComparison.Ordinal))
        {
            return new ApiError(
                MessageCodes.EvidencePhotoContentTypeMismatch,
                new Dictionary<string, string> { ["contentType"] = normalizedMime, ["extension"] = ext },
                $"The declared content type '{normalizedMime}' does not match the file extension '{ext}'. Supported types: JPG, JPEG, PNG, WEBP.");
        }

        if (ext == ".webp")
        {
            if (contentPrefix.Length < 12 ||
                contentPrefix[0] != 0x52 || contentPrefix[1] != 0x49 || contentPrefix[2] != 0x46 || contentPrefix[3] != 0x46 ||
                contentPrefix[8] != 0x57 || contentPrefix[9] != 0x45 || contentPrefix[10] != 0x42 || contentPrefix[11] != 0x50)
            {
                return new ApiError(
                    MessageCodes.EvidencePhotoInvalidContent,
                    null,
                    "The file content does not match a supported image format (JPG, JPEG, PNG, WEBP).");
            }
            return null;
        }

        var sig = spec.Signature!;
        if (contentPrefix.Length < sig.Length || !sig.SequenceEqual(contentPrefix.Take(sig.Length)))
        {
            return new ApiError(
                MessageCodes.EvidencePhotoInvalidContent,
                null,
                "The file content does not match a supported image format (JPG, JPEG, PNG, WEBP).");
        }

        return null;
    }

    public static string NormalizeExtension(string originalFileName)
    {
        var ext = Path.GetExtension(originalFileName ?? string.Empty).ToLowerInvariant();
        return ext == ".jpeg" ? ".jpeg" : ext;
    }

    public static string NormalizeContentType(string declaredContentType) =>
        (declaredContentType ?? string.Empty).Split(';')[0].Trim().ToLowerInvariant();
}
