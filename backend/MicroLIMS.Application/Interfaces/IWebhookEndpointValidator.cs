namespace MicroLIMS.Application.Interfaces;

public interface IWebhookEndpointValidator
{
    Task<Uri?> ValidateAsync(string url, CancellationToken ct = default);
}
