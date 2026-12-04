using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Controllers.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class RetentionControllerVersionTests
{
    [Fact]
    [Trait("Requirement", "FS-RET-002")]
    [Trait("Requirement", "FS-RET-004")]
    public async Task Every_existing_record_write_refuses_missing_if_match_before_calling_a_service()
    {
        var controller = new RetentionController(null!, null!, null!)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

        Func<Task>[] writes =
        [
            () => controller.UpdateLocation(1, new("CODE", "Name")),
            () => controller.DeactivateLocation(1),
            () => controller.ReactivateLocation(1),
            () => controller.PutAway(1, new(2)),
            () => controller.TakeOut(1),
            () => controller.ReturnSample(1),
            () => controller.Transfer(1, new(2, ToSectionId: 3)),
            () => controller.Withdraw(1, new(1, "Test")),
            () => controller.Correct(1, new(1, "Test", 2))
        ];

        foreach (var write in writes)
            Assert.Equal(MessageCodes.RetentionVersionRequired, (await Assert.ThrowsAsync<BusinessRuleException>(write)).Code);
    }

    [Fact]
    [Trait("Requirement", "FS-RET-005")]
    [Trait("Requirement", "FS-RET-006")]
    public async Task Rule_and_disposal_existing_record_writes_refuse_missing_if_match_before_calling_a_service()
    {
        var rules = new RetentionRulesController(null!)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        var disposal = new RetentionDisposalController(null!)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

        Func<Task>[] writes =
        [
            () => rules.Update(1, new(RetentionBasis.MonthsAfterReceipt, 12, true), CancellationToken.None),
            () => rules.Recalculate(1, new("Schedule update"), CancellationToken.None),
            () => disposal.AddItems(1, new([2]), CancellationToken.None),
            () => disposal.RemoveItem(1, 2, CancellationToken.None),
            () => disposal.RequestDisposal(1, new("pw", "Due"), CancellationToken.None),
            () => disposal.Approve(1, new("pw", "Approved"), CancellationToken.None),
            () => disposal.DisposeItem(1, new("Incineration", RetainedSampleId: 2), CancellationToken.None),
            () => disposal.Cancel(1, new("Hold"), CancellationToken.None)
        ];

        foreach (var write in writes)
            Assert.Equal(MessageCodes.RetentionVersionRequired, (await Assert.ThrowsAsync<BusinessRuleException>(write)).Code);
    }
}
