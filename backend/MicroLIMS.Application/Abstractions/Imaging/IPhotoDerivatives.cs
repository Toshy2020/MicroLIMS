namespace MicroLIMS.Application.Abstractions.Imaging;

public interface IPhotoDerivatives
{
    (byte[] Display, byte[] Thumb) Create(byte[] originalBytes);
    byte[] ToPng(byte[] imageBytes);
}
