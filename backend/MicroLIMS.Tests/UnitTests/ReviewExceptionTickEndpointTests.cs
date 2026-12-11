using System.Reflection;
using System.Text.Json;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// The two tick endpoints and the coded 409 they rely on. No database: routes, policy and the error mapping only.
[Trait("URS", "URS-REV-016")]
[Trait("Requirement", "FS-REV-014")]
public class ReviewExceptionTickEndpointTests
{
    private sealed class NoCapture : IErrorCaptureService
    {
        public Task CaptureAsync(ErrorCaptureRequest request, CancellationToken cancellationToken = default) => Task.CompletedTask;
    }

    [Fact]
    public void Controller_is_under_the_review_policy_and_exposes_the_two_tick_routes()
    {
        var controller = typeof(SampleReviewController);
        Assert.Equal(PermissionConstants.SamplesReview, controller.GetCustomAttribute<AuthorizeAttribute>()!.Policy);

        var get = controller.GetMethod(nameof(SampleReviewController.GetExceptions))!;
        Assert.Equal("exceptions", get.GetCustomAttribute<HttpGetAttribute>()!.Template);

        var put = controller.GetMethod(nameof(SampleReviewController.SetExceptionTick))!;
        Assert.Equal("exceptions/{key}/tick", put.GetCustomAttribute<HttpPutAttribute>()!.Template);
        Assert.Equal(new[] { typeof(int), typeof(string), typeof(SetReviewExceptionTickRequest), typeof(CancellationToken) },
            put.GetParameters().Select(p => p.ParameterType));
        Assert.Contains("{id}", controller.GetCustomAttribute<RouteAttribute>()!.Template);
    }

    [Fact]
    public async Task Coded_conflict_is_409_with_code_and_english_message()
    {
        var middleware = new ExceptionMiddleware(
            _ => throw new CodedConflictException(MessageCodes.ReviewExceptionTickConflict, "Just ticked elsewhere."),
            NullLogger<ExceptionMiddleware>.Instance, new NoCapture());
        var context = new DefaultHttpContext();
        context.Response.Body = new MemoryStream();

        await middleware.InvokeAsync(context);

        Assert.Equal(409, context.Response.StatusCode);
        context.Response.Body.Position = 0;
        var body = JsonDocument.Parse(await new StreamReader(context.Response.Body).ReadToEndAsync()).RootElement;
        Assert.Equal("Just ticked elsewhere.", body.GetProperty("message").GetString());
        Assert.Equal("Review.ExceptionTickConflict", body.GetProperty("errorDetails")[0].GetProperty("code").GetString());
    }
}
