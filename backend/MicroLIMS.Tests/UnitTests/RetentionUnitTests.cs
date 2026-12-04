using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Labels;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class RetentionUnitTests
{
    [Theory]
    [Trait("Requirement", "FS-RET-002")]
    [InlineData("a1", 8, 10, "A1")]
    [InlineData(" Z30 ", 26, 30, "Z30")]
    [InlineData("b05", 4, 12, "B5")]
    [InlineData("A0", 8, 10, null)]
    [InlineData("C5", 2, 10, null)]
    [InlineData("A11", 8, 10, null)]
    [InlineData("", 8, 10, null)]
    public void Grid_position_normalization_enforces_bounds(string input, int rows, int cols, string? expected)
    {
        var actual = RetentionHelpers.NormalizeGridPosition(input, rows, cols);
        Assert.Equal(expected, actual);
    }

    [Fact]
    [Trait("Requirement", "FS-RET-004")]
    public void System_setting_RetainedSampleMaxOutHours_allows_empty()
    {
        var def = SystemSettingDefinitions.Get(SystemSettingKeys.RetainedSampleMaxOutHours);
        Assert.Equal(string.Empty, def.Normalize(string.Empty));
        Assert.Equal(string.Empty, def.Normalize("   "));
        Assert.Equal("24", def.Normalize("24"));
    }

    [Fact]
    [Trait("Requirement", "FS-RET-002")]
    [Trait("Requirement", "FS-RET-004")]
    public void Label_usability_and_navigation_support_retention_types()
    {
        Assert.Equal((true, null), LabelUsability.StorageLocation(true));
        Assert.Equal((false, "Inactive."), LabelUsability.StorageLocation(false));
        Assert.Equal((true, null), LabelUsability.RetainedSample(RetainedSampleStatus.InStorage));
        Assert.Equal((true, null), LabelUsability.RetainedSample(RetainedSampleStatus.Out));
        Assert.Equal((false, "Disposal requested."), LabelUsability.RetainedSample(RetainedSampleStatus.DisposalRequested));
        Assert.Equal((false, "Disposed."), LabelUsability.RetainedSample(RetainedSampleStatus.Disposed));

        Assert.Equal("/retention/locations?id=7", RecordNavigationTargets.ForLabelEntity(LabelEntityType.StorageLocation, 7));
        Assert.Equal("/retention/samples/12", RecordNavigationTargets.ForLabelEntity(LabelEntityType.RetainedSample, 12));
    }

}
