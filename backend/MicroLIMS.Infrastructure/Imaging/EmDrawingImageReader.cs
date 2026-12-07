using MicroLIMS.Application.Services.EmAnalytics;
using SkiaSharp;

namespace MicroLIMS.Infrastructure.Imaging;

public sealed class EmDrawingImageReader : IEmDrawingImageReader
{
    public (int Width, int Height)? ReadSize(byte[] bytes)
    {
        using var data = SKData.CreateCopy(bytes);
        using var codec = SKCodec.Create(data);
        return codec is null || codec.Info.Width <= 0 || codec.Info.Height <= 0
            ? null : (codec.Info.Width, codec.Info.Height);
    }
}
