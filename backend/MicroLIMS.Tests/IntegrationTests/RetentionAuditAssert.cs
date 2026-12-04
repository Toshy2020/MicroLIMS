using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

internal static class RetentionAuditAssert
{
    internal static async Task CreatedAsync(MicroLimsDbContext db, string entity, int id, int user, string field, object? value)
    {
        var row = await FindAsync(db, entity, id, user, "Create");
        Assert.Null(row.PreviousValue);
        using var after = JsonDocument.Parse(Assert.IsType<string>(row.NewValue));
        EqualValue(value, after.RootElement.GetProperty(field));
    }

    internal static async Task UpdatedAsync(MicroLimsDbContext db, string entity, int id, int user, string field, object? oldValue, object? newValue) =>
        Values(await FindAsync(db, entity, id, user, "Update"), field, oldValue, newValue);

    private static async Task<AuditLog> FindAsync(MicroLimsDbContext db, string entity, int id, int user, string action)
    {
        var row = Assert.Single(await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == entity && a.EntityId == id.ToString() && a.Action == action).ToListAsync());
        Assert.Equal(user, row.UserId);
        return row;
    }

    internal static void Values(AuditLog row, string field, object? oldValue, object? newValue)
    {
        using var before = JsonDocument.Parse(Assert.IsType<string>(row.PreviousValue));
        using var after = JsonDocument.Parse(Assert.IsType<string>(row.NewValue));
        EqualValue(oldValue, before.RootElement.GetProperty(field));
        EqualValue(newValue, after.RootElement.GetProperty(field));
    }
    private static void EqualValue(object? expected, JsonElement actual)
    {
        if (expected is int or decimal)
            Assert.Equal(Convert.ToDecimal(expected), actual.GetDecimal());
        else
            Assert.Equal(JsonSerializer.Serialize(expected), actual.GetRawText());
    }
}
