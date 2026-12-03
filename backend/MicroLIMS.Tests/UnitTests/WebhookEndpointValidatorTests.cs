using MicroLIMS.Infrastructure.Erp;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class WebhookEndpointValidatorTests
{
    [Theory]
    [InlineData("http://93.184.215.14")]
    [InlineData("https://0.0.0.0")]
    [InlineData("https://127.42.1.1")]
    [InlineData("https://10.0.0.1")]
    [InlineData("https://172.31.0.1")]
    [InlineData("https://192.168.1.1")]
    [InlineData("https://169.254.169.254")]
    [InlineData("https://224.0.0.1")]
    [InlineData("https://[::]")]
    [InlineData("https://[::1]")]
    [InlineData("https://[::ffff:127.0.0.1]")]
    [InlineData("https://[fc00::1]")]
    [InlineData("https://[fe80::1]")]
    [InlineData("https://[ff00::1]")]
    [InlineData("https://user:password@93.184.215.14")]
    public async Task Invalid_endpoints_are_refused(string url) =>
        Assert.Null(await new WebhookEndpointValidator().ValidateAsync(url));

    [Theory]
    [InlineData("https://93.184.215.14")]
    [InlineData("https://[2606:4700:4700::1111]")]
    public async Task Public_https_endpoints_are_permitted(string url) =>
        Assert.NotNull(await new WebhookEndpointValidator().ValidateAsync(url));
}
