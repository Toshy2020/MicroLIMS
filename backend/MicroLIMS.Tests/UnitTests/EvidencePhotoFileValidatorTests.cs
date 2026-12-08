using MicroLIMS.Application.Services.EvidencePhotos;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

[Trait("Requirement", "FS-PHO-002")]
public sealed class EvidencePhotoFileValidatorTests
{
    private static readonly byte[] PngPrefix = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00];
    private static readonly byte[] JpegPrefix = [0xFF, 0xD8, 0xFF, 0xE0];
    private static readonly byte[] WebpPrefix = [0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50];

    [Fact]
    public void File_validator_rejects_unsupported_types_mismatches_and_oversized_files()
    {
        var validator = new EvidencePhotoFileValidator(maxFileSizeBytes: 1024 * 1024);

        Assert.Null(validator.ValidateCoded("plate.png", "image/png", 100, PngPrefix));
        Assert.Null(validator.ValidateCoded("plate.jpg", "image/jpeg", 100, JpegPrefix));
        Assert.Null(validator.ValidateCoded("plate.jpeg", "image/jpeg", 100, JpegPrefix));
        Assert.Null(validator.ValidateCoded("plate.webp", "image/webp", 100, WebpPrefix));

        var empty = validator.ValidateCoded("plate.png", "image/png", 0, Array.Empty<byte>());
        Assert.Equal(MessageCodes.EvidencePhotoFileEmpty, empty?.Code);

        var tooLarge = validator.ValidateCoded("plate.png", "image/png", 1024 * 1024 + 1, PngPrefix);
        Assert.Equal(MessageCodes.EvidencePhotoFileTooLarge, tooLarge?.Code);
        Assert.Equal("1", tooLarge?.Params?["maxMb"]);

        var pdf = validator.ValidateCoded("report.pdf", "application/pdf", 100, [0x25, 0x50, 0x44, 0x46]);
        Assert.Equal(MessageCodes.EvidencePhotoUnsupportedFileType, pdf?.Code);

        var tiff = validator.ValidateCoded("scan.tiff", "image/tiff", 100, [0x49, 0x49, 0x2A, 0x00]);
        Assert.Equal(MessageCodes.EvidencePhotoUnsupportedFileType, tiff?.Code);

        var mimeMismatch = validator.ValidateCoded("plate.png", "image/jpeg", 100, PngPrefix);
        Assert.Equal(MessageCodes.EvidencePhotoContentTypeMismatch, mimeMismatch?.Code);

        var spoofedContent = validator.ValidateCoded("plate.png", "image/png", 100, JpegPrefix);
        Assert.Equal(MessageCodes.EvidencePhotoInvalidContent, spoofedContent?.Code);

        var badWebp = validator.ValidateCoded("plate.webp", "image/webp", 100, PngPrefix);
        Assert.Equal(MessageCodes.EvidencePhotoInvalidContent, badWebp?.Code);

        // 12-byte RIFF container that is AVI, not WEBP.
        byte[] riffAvi = [0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x41, 0x56, 0x49, 0x20];
        var badRiffWebp = validator.ValidateCoded("plate.webp", "image/webp", 100, riffAvi);
        Assert.Equal(MessageCodes.EvidencePhotoInvalidContent, badRiffWebp?.Code);
    }
}
