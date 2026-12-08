using MicroLIMS.Infrastructure.Imaging;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using SkiaSharp;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

[Trait("Requirement", "FS-PHO-002")]
public sealed class PhotoDerivativesTests
{
    [Theory]
    [InlineData(SKEncodedOrigin.TopLeft)]
    [InlineData(SKEncodedOrigin.TopRight)]
    [InlineData(SKEncodedOrigin.BottomRight)]
    [InlineData(SKEncodedOrigin.BottomLeft)]
    [InlineData(SKEncodedOrigin.LeftTop)]
    [InlineData(SKEncodedOrigin.RightTop)]
    [InlineData(SKEncodedOrigin.RightBottom)]
    [InlineData(SKEncodedOrigin.LeftBottom)]
    public void Derivative_respects_exif_orientation_original_unchanged(SKEncodedOrigin origin)
    {
        // Build an upright 40x20 image with distinct corner colors:
        // TopLeft=Red, TopRight=Green, BottomLeft=Blue, BottomRight=Yellow
        // Then encode it in the raw pixel layout corresponding to `origin` with EXIF Orientation tag set.
        var original = CreateJpegWithExifOrientation(origin);
        var originalSnapshot = original.ToArray();

        var derivatives = new PhotoDerivatives();
        var (display, thumb) = derivatives.Create(original);

        // Original bytes must never be mutated.
        Assert.Equal(originalSnapshot, original);

        using var displayBitmap = SKBitmap.Decode(display);
        using var thumbBitmap = SKBitmap.Decode(thumb);
        Assert.NotNull(displayBitmap);
        Assert.NotNull(thumbBitmap);

        // Upright result must be 40x20 (landscape).
        Assert.Equal(40, displayBitmap.Width);
        Assert.Equal(20, displayBitmap.Height);
        Assert.Equal(40, thumbBitmap.Width);
        Assert.Equal(20, thumbBitmap.Height);

        AssertCornerColor(displayBitmap, 4, 4, SKColors.Red);
        AssertCornerColor(displayBitmap, 35, 4, SKColors.Green);
        AssertCornerColor(displayBitmap, 4, 15, SKColors.Blue);
        AssertCornerColor(displayBitmap, 35, 15, SKColors.Yellow);
    }

    [Fact]
    public void Derivatives_downscale_to_caps_and_never_upscale()
    {
        var derivatives = new PhotoDerivatives();

        var small = CreateSolidPng(200, 100);
        var (smallDisplay, smallThumb) = derivatives.Create(small);
        using (var d = SKBitmap.Decode(smallDisplay))
        using (var t = SKBitmap.Decode(smallThumb))
        {
            Assert.Equal(200, d.Width);
            Assert.Equal(100, d.Height);
            Assert.Equal(200, t.Width);
            Assert.Equal(100, t.Height);
        }

        var large = CreateSolidPng(2400, 1200);
        var (largeDisplay, largeThumb) = derivatives.Create(large);
        using (var d = SKBitmap.Decode(largeDisplay))
        using (var t = SKBitmap.Decode(largeThumb))
        {
            Assert.Equal(1600, d.Width);
            Assert.Equal(800, d.Height);
            Assert.Equal(320, t.Width);
            Assert.Equal(160, t.Height);
        }

        // Portrait orientation (height > width) scales by height.
        var portrait = CreateSolidPng(800, 2000);
        var (portraitDisplay, portraitThumb) = derivatives.Create(portrait);
        using (var d = SKBitmap.Decode(portraitDisplay))
        using (var t = SKBitmap.Decode(portraitThumb))
        {
            Assert.Equal(640, d.Width);
            Assert.Equal(1600, d.Height);
            Assert.Equal(128, t.Width);
            Assert.Equal(320, t.Height);
        }
    }

    [Fact]
    public void Gray8_png_converts_upright_reliably()
    {
        var derivatives = new PhotoDerivatives();
        using var gray = new SKBitmap(new SKImageInfo(120, 60, SKColorType.Gray8, SKAlphaType.Opaque));
        using (var canvas = new SKCanvas(gray))
            canvas.Clear(new SKColor(128, 128, 128));
        using var img = SKImage.FromBitmap(gray);
        using var data = img.Encode(SKEncodedImageFormat.Png, 100);
        var original = data.ToArray();

        var (display, thumb) = derivatives.Create(original);
        using var d = SKBitmap.Decode(display);
        using var t = SKBitmap.Decode(thumb);
        Assert.NotNull(d);
        Assert.NotNull(t);
        Assert.Equal(120, d.Width);
        Assert.Equal(60, d.Height);
        Assert.Equal(120, t.Width);
        Assert.Equal(60, t.Height);
    }

    [Theory]
    [InlineData(20_000, 100)]     // exceeds MaxDimension (16,384)
    [InlineData(12_000, 12_000)]  // exceeds MaxPixels (100M) while each side <= 16,384
    public void Oversized_dimensions_or_pixel_count_rejected_before_decode(int width, int height)
    {
        var derivatives = new PhotoDerivatives();
        var pngHeaderBomb = CreateMinimalPngHeaderOnly(width, height);

        var ex = Assert.Throws<BusinessRuleException>(() => derivatives.Create(pngHeaderBomb));
        Assert.Equal(MessageCodes.EvidencePhotoInvalidImage, ex.Code);
    }

    [Fact]
    public void Corrupt_image_bytes_are_refused()
    {
        var derivatives = new PhotoDerivatives();
        // Valid PNG magic header followed by garbage.
        var corrupt = new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4 };

        var ex = Assert.Throws<BusinessRuleException>(() => derivatives.Create(corrupt));
        Assert.Equal(MessageCodes.EvidencePhotoInvalidImage, ex.Code);
    }

    [Fact]
    public void ToPng_encodes_oriented_png_and_rejects_invalid_bytes()
    {
        var derivatives = new PhotoDerivatives();
        var orientedJpeg = CreateJpegWithExifOrientation(SKEncodedOrigin.RightTop);
        var pngBytes = derivatives.ToPng(orientedJpeg);

        Assert.True(pngBytes.Length > 8);
        Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }, pngBytes[..8]);
        using var decoded = SKBitmap.Decode(pngBytes);
        Assert.NotNull(decoded);
        Assert.Equal(40, decoded.Width);
        Assert.Equal(20, decoded.Height);
        AssertCornerColor(decoded, 4, 4, SKColors.Red);

        Assert.Throws<InvalidOperationException>(() => derivatives.ToPng([]));
        Assert.Throws<InvalidOperationException>(() => derivatives.ToPng([1, 2, 3, 4]));
    }

    private static byte[] CreateMinimalPngHeaderOnly(int width, int height)
    {
        // PNG signature + IHDR chunk + IEND chunk (no IDAT needed for SKCodec header inspection).
        using var ms = new MemoryStream();
        ms.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        var ihdrData = new byte[13];
        System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(ihdrData.AsSpan(0, 4), width);
        System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(ihdrData.AsSpan(4, 4), height);
        ihdrData[8] = 8; // bit depth
        ihdrData[9] = 2; // RGB
        WritePngChunk(ms, "IHDR"u8, ihdrData);
        WritePngChunk(ms, "IEND"u8, []);
        return ms.ToArray();
    }

    private static void WritePngChunk(Stream s, ReadOnlySpan<byte> type, ReadOnlySpan<byte> payload)
    {
        Span<byte> len = stackalloc byte[4];
        System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(len, payload.Length);
        s.Write(len);
        s.Write(type);
        s.Write(payload);

        var crcInput = new byte[4 + payload.Length];
        type.CopyTo(crcInput);
        payload.CopyTo(crcInput.AsSpan(4));
        var crc = Crc32(crcInput);
        Span<byte> crcBytes = stackalloc byte[4];
        System.Buffers.Binary.BinaryPrimitives.WriteUInt32BigEndian(crcBytes, crc);
        s.Write(crcBytes);
    }

    private static uint Crc32(ReadOnlySpan<byte> bytes)
    {
        var crc = 0xFFFFFFFFu;
        foreach (var b in bytes)
        {
            crc ^= b;
            for (var i = 0; i < 8; i++)
                crc = (crc & 1) != 0 ? (crc >> 1) ^ 0xEDB88320u : crc >> 1;
        }
        return ~crc;
    }

    private static byte[] CreateSolidPng(int width, int height)
    {
        using var bmp = new SKBitmap(width, height);
        using var canvas = new SKCanvas(bmp);
        canvas.Clear(SKColors.SteelBlue);
        using var image = SKImage.FromBitmap(bmp);
        using var data = image.Encode(SKEncodedImageFormat.Png, 100);
        return data.ToArray();
    }

    private static byte[] CreateJpegWithExifOrientation(SKEncodedOrigin origin)
    {
        using var upright = new SKBitmap(40, 20);
        using (var canvas = new SKCanvas(upright))
        {
            canvas.DrawRect(0, 0, 20, 10, new SKPaint { Color = SKColors.Red });
            canvas.DrawRect(20, 0, 20, 10, new SKPaint { Color = SKColors.Green });
            canvas.DrawRect(0, 10, 20, 10, new SKPaint { Color = SKColors.Blue });
            canvas.DrawRect(20, 10, 20, 10, new SKPaint { Color = SKColors.Yellow });
        }

        // Inverse of ApplyOrientation: transform upright -> raw sensor layout.
        var swaps = origin is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop
            or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;
        var rawW = swaps ? 20 : 40;
        var rawH = swaps ? 40 : 20;

        using var raw = new SKBitmap(rawW, rawH);
        using (var canvas = new SKCanvas(raw))
        {
            var inverse = origin switch
            {
                SKEncodedOrigin.TopRight => new SKMatrix(-1, 0, 40, 0, 1, 0, 0, 0, 1),
                SKEncodedOrigin.BottomRight => new SKMatrix(-1, 0, 40, 0, -1, 20, 0, 0, 1),
                SKEncodedOrigin.BottomLeft => new SKMatrix(1, 0, 0, 0, -1, 20, 0, 0, 1),
                SKEncodedOrigin.LeftTop => new SKMatrix(0, 1, 0, 1, 0, 0, 0, 0, 1),
                SKEncodedOrigin.RightTop => new SKMatrix(0, 1, 0, -1, 0, 40, 0, 0, 1),
                SKEncodedOrigin.RightBottom => new SKMatrix(0, -1, 20, -1, 0, 40, 0, 0, 1),
                SKEncodedOrigin.LeftBottom => new SKMatrix(0, -1, 20, 1, 0, 0, 0, 0, 1),
                _ => SKMatrix.Identity
            };
            canvas.SetMatrix(inverse);
            canvas.DrawBitmap(upright, 0, 0);
        }

        using var image = SKImage.FromBitmap(raw);
        using var data = image.Encode(SKEncodedImageFormat.Jpeg, 95);
        var jpeg = data.ToArray();

        // Inject EXIF APP1 segment right after SOI (0xFF 0xD8).
        var app1 = new byte[]
        {
            0xFF, 0xE1, 0x00, 0x22,
            0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // Exif\0\0
            0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, // TIFF II header, IFD0 @ 8
            0x01, 0x00, // 1 tag
            0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, (byte)origin, 0x00, 0x00, 0x00, // Orientation
            0x00, 0x00, 0x00, 0x00 // next IFD = 0
        };

        var result = new byte[jpeg.Length + app1.Length];
        result[0] = jpeg[0];
        result[1] = jpeg[1];
        Buffer.BlockCopy(app1, 0, result, 2, app1.Length);
        Buffer.BlockCopy(jpeg, 2, result, 2 + app1.Length, jpeg.Length - 2);
        return result;
    }

    private static void AssertCornerColor(SKBitmap bitmap, int x, int y, SKColor expected)
    {
        var actual = bitmap.GetPixel(x, y);
        Assert.True(
            Math.Abs(actual.Red - expected.Red) < 40 &&
            Math.Abs(actual.Green - expected.Green) < 40 &&
            Math.Abs(actual.Blue - expected.Blue) < 40,
            $"At ({x},{y}) expected ~{expected}, got {actual}.");
    }
}
