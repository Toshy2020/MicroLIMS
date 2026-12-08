using MicroLIMS.Application.Abstractions.Imaging;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using SkiaSharp;

namespace MicroLIMS.Infrastructure.Imaging;

// Generates upright display (<= 1600 px long side, JPEG ~85) and thumbnail
// (<= 320 px long side, JPEG ~80) copies using SkiaSharp without modifying the
// original bytes. Applies all 8 EXIF orientations from SKCodec.EncodedOrigin.
public sealed class PhotoDerivatives : IPhotoDerivatives
{
    public const int DisplayMaxLongSide = 1600;
    public const int DisplayJpegQuality = 85;
    public const int ThumbMaxLongSide = 320;
    public const int ThumbJpegQuality = 80;
    public const int MaxDimension = 16_384;
    public const long MaxPixels = 100_000_000L;

    public (byte[] Display, byte[] Thumb) Create(byte[] originalBytes)
    {
        if (originalBytes is null || originalBytes.Length == 0)
            throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidImage, "The uploaded file is not a valid readable image.");

        using var data = SKData.CreateCopy(originalBytes);
        using var codec = SKCodec.Create(data)
            ?? throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidImage, "The uploaded file is not a valid readable image.");

        if (codec.Info.Width <= 0
            || codec.Info.Height <= 0
            || codec.Info.Width > MaxDimension
            || codec.Info.Height > MaxDimension
            || (long)codec.Info.Width * codec.Info.Height > MaxPixels)
        {
            throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidImage, "The uploaded file is not a valid readable image.");
        }

        using var decoded = SKBitmap.Decode(codec)
            ?? throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidImage, "The uploaded file is not a valid readable image.");

        if (decoded.Width <= 0 || decoded.Height <= 0)
            throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidImage, "The uploaded file is not a valid readable image.");

        using var oriented = ApplyOrientation(decoded, codec.EncodedOrigin);
        var display = EncodeResizedJpeg(oriented, DisplayMaxLongSide, DisplayJpegQuality);
        var thumb = EncodeResizedJpeg(oriented, ThumbMaxLongSide, ThumbJpegQuality);
        return (display, thumb);
    }

    public byte[] ToPng(byte[] imageBytes)
    {
        if (imageBytes is null || imageBytes.Length == 0)
            throw new InvalidOperationException("Image bytes cannot be empty.");

        using var data = SKData.CreateCopy(imageBytes);
        using var codec = SKCodec.Create(data)
            ?? throw new InvalidOperationException("Failed to decode image codec for PNG conversion.");

        if (codec.Info.Width <= 0
            || codec.Info.Height <= 0
            || codec.Info.Width > MaxDimension
            || codec.Info.Height > MaxDimension
            || (long)codec.Info.Width * codec.Info.Height > MaxPixels)
        {
            throw new InvalidOperationException("Image dimensions are invalid or exceed allowed limits.");
        }

        using var decoded = SKBitmap.Decode(codec)
            ?? throw new InvalidOperationException("Failed to decode image bitmap for PNG conversion.");

        using var oriented = ApplyOrientation(decoded, codec.EncodedOrigin);
        using var image = SKImage.FromBitmap(oriented);
        using var encoded = image.Encode(SKEncodedImageFormat.Png, 100)
            ?? throw new InvalidOperationException("Failed to encode image as PNG.");
        return encoded.ToArray();
    }

    private static SKBitmap ApplyOrientation(SKBitmap source, SKEncodedOrigin origin)
    {
        var w = source.Width;
        var h = source.Height;
        var swapsDimensions = origin is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop
            or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;

        var destWidth = swapsDimensions ? h : w;
        var destHeight = swapsDimensions ? w : h;

        var result = new SKBitmap(destWidth, destHeight, SKColorType.Rgba8888, SKAlphaType.Opaque);
        using var canvas = new SKCanvas(result);
        canvas.Clear(SKColors.White);

        var matrix = origin switch
        {
            SKEncodedOrigin.TopRight => new SKMatrix(-1, 0, w, 0, 1, 0, 0, 0, 1),
            SKEncodedOrigin.BottomRight => new SKMatrix(-1, 0, w, 0, -1, h, 0, 0, 1),
            SKEncodedOrigin.BottomLeft => new SKMatrix(1, 0, 0, 0, -1, h, 0, 0, 1),
            SKEncodedOrigin.LeftTop => new SKMatrix(0, 1, 0, 1, 0, 0, 0, 0, 1),
            SKEncodedOrigin.RightTop => new SKMatrix(0, -1, h, 1, 0, 0, 0, 0, 1),
            SKEncodedOrigin.RightBottom => new SKMatrix(0, -1, h, -1, 0, w, 0, 0, 1),
            SKEncodedOrigin.LeftBottom => new SKMatrix(0, 1, 0, -1, 0, w, 0, 0, 1),
            _ => SKMatrix.Identity
        };

        canvas.SetMatrix(matrix);
        canvas.DrawBitmap(source, 0, 0);
        canvas.Flush();
        return result;
    }

    private static byte[] EncodeResizedJpeg(SKBitmap oriented, int maxLongSide, int quality)
    {
        var longSide = Math.Max(oriented.Width, oriented.Height);
        if (longSide <= maxLongSide)
        {
            using var image = SKImage.FromBitmap(oriented);
            using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, quality)
                ?? throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidImage, "The uploaded file is not a valid readable image.");
            return encoded.ToArray();
        }

        var scale = (double)maxLongSide / longSide;
        var targetWidth = Math.Max(1, (int)Math.Round(oriented.Width * scale));
        var targetHeight = Math.Max(1, (int)Math.Round(oriented.Height * scale));

        using var resized = oriented.Resize(new SKImageInfo(targetWidth, targetHeight, SKColorType.Rgba8888, SKAlphaType.Opaque), new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear))
            ?? throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidImage, "The uploaded file is not a valid readable image.");

        using var resizedImage = SKImage.FromBitmap(resized);
        using var data = resizedImage.Encode(SKEncodedImageFormat.Jpeg, quality)
            ?? throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidImage, "The uploaded file is not a valid readable image.");
        return data.ToArray();
    }
}
