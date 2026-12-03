using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Security;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Infrastructure.Erp;

public sealed class WebhookTransport(IMicroLimsDbContext db, ISecretProtector protector,
    IWebhookEndpointValidator endpoints, TimeProvider time, WebhookEventWriter events) : IChannelOutboxTransport
{
    public IntegrationOutboxChannel Channel => IntegrationOutboxChannel.Webhook;

    public async Task<DeliveryResult> SendAsync(IntegrationOutboxMessage message, Stream? attachment, CancellationToken ct = default)
    {
        var target = await db.WebhookSubscriptions.AsNoTracking()
            .Where(s => s.Id == message.WebhookSubscriptionId && s.IsActive && s.PausedAtUtc == null
                && s.Account.IsActive && s.Account.Kind == IntegrationClientKind.ServiceAccount
                && s.Events.Contains(message.Type))
            .Select(s => new { s.Url, s.SecretProtected, s.AccountId, s.Account.AccountType, s.Account.CustomerId })
            .SingleOrDefaultAsync(ct);
        if (target?.AccountType is not { } accountType)
            return new(false, ErrorMessage: MessageCodes.WebhookSubscriptionUnavailable, IsPermanentFailure: true);
        if (!await events.CanDeliverAsync(message, new(target.AccountId, 0, accountType, target.CustomerId), ct))
            return new(false, ErrorMessage: MessageCodes.WebhookScopeRefused, IsPermanentFailure: true);

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            var endpoint = await endpoints.ValidateAsync(target.Url, timeout.Token);
            if (endpoint is null)
                return new(false, ErrorMessage: MessageCodes.WebhookEndpointRefused);

            using var handler = new SocketsHttpHandler
            {
                AllowAutoRedirect = false,
                UseProxy = false,
                UseCookies = false,
                MaxResponseDrainSize = 0,
                MaxResponseHeadersLength = 16,
                ConnectCallback = ConnectAsync
            };
            using var client = new HttpClient(handler);
            var bodyBytes = Encoding.UTF8.GetBytes(message.PayloadJson);
            using var content = new ByteArrayContent(bodyBytes);
            content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json") { CharSet = "utf-8" };
            using var request = new HttpRequestMessage(HttpMethod.Post, endpoint) { Content = content };
            AddSignature(request, message, bodyBytes, target.SecretProtected);
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            var status = (int)response.StatusCode;
            return response.IsSuccessStatusCode
                ? new(true, status)
                : new(false, status, $"HTTP {status}");
        }
        catch (HttpRequestException ex) when (ex.InnerException is EndpointRefusedException)
        {
            return new(false, ErrorMessage: MessageCodes.WebhookEndpointRefused);
        }
        catch (HttpRequestException)
        {
            return new(false, ErrorMessage: MessageCodes.WebhookConnectionFailed);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return new(false, ErrorMessage: MessageCodes.WebhookTimeout);
        }
        catch (SecretProtectionException)
        {
            return new(false, ErrorMessage: MessageCodes.WebhookSecretUnavailable);
        }
    }

    internal void AddSignature(HttpRequestMessage request, IntegrationOutboxMessage message, string secretProtected) =>
        AddSignature(request, message, Encoding.UTF8.GetBytes(message.PayloadJson), secretProtected);

    internal void AddSignature(HttpRequestMessage request, IntegrationOutboxMessage message, byte[] bodyBytes, string secretProtected)
    {
        var timestamp = time.GetUtcNow().ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
        var secret = protector.Unprotect(secretProtected);
        try
        {
            var prefix = Encoding.UTF8.GetBytes($"{timestamp}.");
            var signedPayload = new byte[prefix.Length + bodyBytes.Length];
            Buffer.BlockCopy(prefix, 0, signedPayload, 0, prefix.Length);
            Buffer.BlockCopy(bodyBytes, 0, signedPayload, prefix.Length, bodyBytes.Length);
            var hash = HMACSHA256.HashData(secret, signedPayload);
            request.Headers.Add("X-MicroLIMS-Event", message.Type);
            request.Headers.Add("X-MicroLIMS-Delivery", message.MessageGuid.ToString("D"));
            request.Headers.Add("X-MicroLIMS-Timestamp", timestamp);
            request.Headers.Add("X-MicroLIMS-Signature", $"sha256={Convert.ToHexStringLower(hash)}");
        }
        finally
        {
            CryptographicOperations.ZeroMemory(secret);
        }
    }

    private static async ValueTask<Stream> ConnectAsync(SocketsHttpConnectionContext context, CancellationToken ct)
    {
        // Validate every answer and connect by IP so the socket cannot perform another DNS lookup.
        var addresses = await WebhookEndpointValidator.ResolveAsync(context.DnsEndPoint.Host, ct);
        if (addresses.Length == 0)
            throw new EndpointRefusedException();

        foreach (var address in addresses)
        {
            var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp);
            try
            {
                await socket.ConnectAsync(new IPEndPoint(address, context.DnsEndPoint.Port), ct);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch (SocketException)
            {
                socket.Dispose();
            }
            catch
            {
                socket.Dispose();
                throw;
            }
        }

        throw new SocketException((int)SocketError.HostUnreachable);
    }

    private sealed class EndpointRefusedException : Exception { }
}
