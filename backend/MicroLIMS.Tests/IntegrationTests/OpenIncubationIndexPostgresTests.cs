using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.Configurations;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G45: at most one open incubation per test order and step, enforced by a partial unique index, and the migration that
// creates it refuses to run over existing duplicates instead of choosing which record to remove.
[Collection("PostgresDatabaseCollection")]
public class OpenIncubationIndexPostgresTests(PostgresTestFixture fixture)
{
    private const string IndexName = IncubationConfiguration.OpenPerOrderStepIndex;
    private const string MigrationName = "OneOpenIncubationPerOrderStep";

    // The tests below put rows on test orders that do not exist, so the foreign key to TestOrders is dropped in the
    // scratch database. Nothing else about the table changes.
    private static async Task DropTestOrderForeignKeyAsync(string cs)
    {
        await using var c = new NpgsqlConnection(cs);
        await c.OpenAsync();
        await using var cmd = new NpgsqlCommand("""
            DO $$ DECLARE n text; BEGIN
              FOR n IN SELECT conname FROM pg_constraint WHERE conrelid = '"Incubations"'::regclass AND contype = 'f'
                       AND confrelid = '"TestOrders"'::regclass LOOP
                EXECUTE format('ALTER TABLE "Incubations" DROP CONSTRAINT %I', n);
              END LOOP; END $$;
            """, c);
        await cmd.ExecuteNonQueryAsync();
    }

    private static Incubation Row(int? orderId, string step, bool open = true, int number = 1) => new()
    {
        TestOrderId = orderId, StepName = step, StepNumber = number, StageNumber = 1,
        StartedAt = new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc),
        CompletedAt = open ? null : new DateTime(2026, 12, 2, 8, 0, 0, DateTimeKind.Utc)
    };

    private static async Task<int> CountAsync(string cs, int orderId, string step)
    {
        await using var db = ScratchPostgresDatabase.NewContext(cs);
        return await db.Incubations.AsNoTracking().CountAsync(i => i.TestOrderId == orderId && i.StepName == step);
    }

    private static async Task<string?> IndexDefinitionAsync(string cs)
    {
        await using var c = new NpgsqlConnection(cs);
        await c.OpenAsync();
        await using var cmd = new NpgsqlCommand("SELECT indexdef FROM pg_indexes WHERE tablename = 'Incubations' AND indexname = @n", c);
        cmd.Parameters.AddWithValue("n", IndexName);
        return await cmd.ExecuteScalarAsync() as string;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task Open_incubations_are_unique_per_order_and_step_and_nothing_else_is()
    {
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            await using (var migrate = ScratchPostgresDatabase.NewContext(cs)) await migrate.Database.MigrateAsync();
            await DropTestOrderForeignKeyAsync(cs);

            var definition = await IndexDefinitionAsync(cs);
            Assert.NotNull(definition);
            Assert.Contains("UNIQUE", definition);
            Assert.Contains("(\"TestOrderId\", \"StepName\")", definition);
            Assert.Contains("\"TestOrderId\" IS NOT NULL", definition);
            Assert.Contains("\"CompletedAt\" IS NULL", definition);

            await using (var arrange = ScratchPostgresDatabase.NewContext(cs))
            {
                arrange.Incubations.Add(Row(1, "Selective Broth"));
                await arrange.SaveChangesAsync();
            }

            // A second open row for the same order and step is refused by the index, as a conflict the caller can act on.
            await using (var act = ScratchPostgresDatabase.NewContext(cs))
            {
                act.Incubations.Add(Row(1, "Selective Broth"));
                var refused = await Assert.ThrowsAsync<CodedConflictException>(() => act.SaveChangesAsync());
                Assert.Equal(MessageCodes.IncubationStartedByAnotherRequest, refused.Code);
                var db = Assert.IsType<DbUpdateException>(refused.InnerException);
                var pg = Assert.IsType<PostgresException>(db.InnerException);
                Assert.Equal(PostgresErrorCodes.UniqueViolation, pg.SqlState);
                Assert.Equal(IndexName, pg.ConstraintName);
            }
            Assert.Equal(1, await CountAsync(cs, 1, "Selective Broth"));

            // The same raw statement is refused by the database itself, not only by EF.
            await using (var c = new NpgsqlConnection(cs))
            {
                await c.OpenAsync();
                await using var cmd = new NpgsqlCommand("""
                    INSERT INTO "Incubations" ("TestOrderId","StepName","StepNumber","StageNumber","StartedAt") VALUES (1,'Selective Broth',1,1, now())
                    """, c);
                var ex = await Assert.ThrowsAsync<PostgresException>(() => cmd.ExecuteNonQueryAsync());
                Assert.Equal(IndexName, ex.ConstraintName);
            }

            // Outside the invariant and still allowed: another step, another order, completed rows, rows with no test order.
            await using (var allowed = ScratchPostgresDatabase.NewContext(cs))
            {
                allowed.Incubations.AddRange(
                    Row(1, "Selective Plating"),
                    Row(2, "Selective Broth"),
                    Row(1, "Selective Broth", open: false),
                    Row(1, "Selective Broth", open: false),
                    Row(null, "Selective Broth"),
                    Row(null, "Selective Broth"));
                await allowed.SaveChangesAsync();
            }
            Assert.Equal(3, await CountAsync(cs, 1, "Selective Broth"));

            // Stage 2 shape: the open stage 1 row is closed and an open stage 2 row is added by the same save.
            await using (var stage2 = ScratchPostgresDatabase.NewContext(cs))
            {
                var stage1 = await stage2.Incubations.SingleAsync(i => i.TestOrderId == 2 && i.StepName == "Selective Broth" && i.CompletedAt == null);
                stage1.CompletedAt = new DateTime(2026, 12, 3, 8, 0, 0, DateTimeKind.Utc);
                stage2.Incubations.Add(Row(2, "Selective Broth", number: 1));
                await stage2.SaveChangesAsync();
            }
            Assert.Equal(2, await CountAsync(cs, 2, "Selective Broth"));

            // Shared enrichment restart shape: the open row is deleted and a new open row added by the same save.
            await using (var restart = ScratchPostgresDatabase.NewContext(cs))
            {
                var open = await restart.Incubations.SingleAsync(i => i.TestOrderId == 1 && i.StepName == "Selective Plating" && i.CompletedAt == null);
                restart.Incubations.Remove(open);
                restart.Incubations.Add(Row(1, "Selective Plating"));
                await restart.SaveChangesAsync();
            }
            Assert.Equal(1, await CountAsync(cs, 1, "Selective Plating"));
        });
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task Migration_refuses_existing_duplicates_naming_them_and_changes_nothing()
    {
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            string before;
            await using (var db = ScratchPostgresDatabase.NewContext(cs))
            {
                var all = db.Database.GetMigrations().ToList();
                var target = all.Single(m => m.EndsWith("_" + MigrationName));
                before = all[all.IndexOf(target) - 1];
                await db.GetService<IMigrator>().MigrateAsync(before);
            }
            await DropTestOrderForeignKeyAsync(cs);

            await using (var seed = ScratchPostgresDatabase.NewContext(cs))
            {
                seed.Incubations.AddRange(
                    Row(41, "Selective Broth"), Row(41, "Selective Broth"),
                    Row(42, "Confirmatory Plating"), Row(42, "Confirmatory Plating"), Row(42, "Confirmatory Plating"),
                    Row(43, "Selective Broth"),
                    Row(44, "Selective Broth", open: false), Row(44, "Selective Broth", open: false));
                await seed.SaveChangesAsync();
            }

            var failure = await Assert.ThrowsAnyAsync<Exception>(async () =>
            {
                await using var db = ScratchPostgresDatabase.NewContext(cs);
                await db.GetService<IMigrator>().MigrateAsync();
            });
            var message = string.Join(" | ", Chain(failure).Select(e => e.Message));
            Assert.Contains("2 test order step(s)", message);
            Assert.Contains("test order 41 step \"Selective Broth\" (2 open incubations", message);
            Assert.Contains("test order 42 step \"Confirmatory Plating\" (3 open incubations", message);
            Assert.DoesNotContain("test order 43", message);
            Assert.DoesNotContain("test order 44", message);
            Assert.Contains("does not delete or change any record", message);

            // Nothing was removed or changed, and the index was not created.
            Assert.Null(await IndexDefinitionAsync(cs));
            Assert.Equal(2, await CountAsync(cs, 41, "Selective Broth"));
            Assert.Equal(3, await CountAsync(cs, 42, "Confirmatory Plating"));
            await using (var db = ScratchPostgresDatabase.NewContext(cs))
            {
                Assert.Equal(8, await db.Incubations.AsNoTracking().CountAsync());
                Assert.Equal(6, await db.Incubations.AsNoTracking().CountAsync(i => i.CompletedAt == null));
                var applied = await db.Database.GetAppliedMigrationsAsync();
                Assert.DoesNotContain(applied, m => m.EndsWith("_" + MigrationName));
            }

            // Once the laboratory has resolved the duplicates (here by closing the extra rows) the migration runs; Down and Up both work.
            await using (var c = new NpgsqlConnection(cs))
            {
                await c.OpenAsync();
                await using var cmd = new NpgsqlCommand("""
                    UPDATE "Incubations" SET "CompletedAt" = now()
                    WHERE "Id" NOT IN (SELECT min("Id") FROM "Incubations" WHERE "CompletedAt" IS NULL GROUP BY "TestOrderId", "StepName")
                      AND "CompletedAt" IS NULL
                    """, c);
                await cmd.ExecuteNonQueryAsync();
            }
            await using (var db = ScratchPostgresDatabase.NewContext(cs))
                await db.GetService<IMigrator>().MigrateAsync();
            Assert.NotNull(await IndexDefinitionAsync(cs));

            await using (var db = ScratchPostgresDatabase.NewContext(cs))
                await db.GetService<IMigrator>().MigrateAsync(before);
            Assert.Null(await IndexDefinitionAsync(cs));

            await using (var db = ScratchPostgresDatabase.NewContext(cs))
                await db.GetService<IMigrator>().MigrateAsync();
            Assert.NotNull(await IndexDefinitionAsync(cs));
        });
    }

    // Only the open-incubation index is turned into a conflict. A violation of any other unique index stays the
    // EF exception the callers and the exception middleware already handle.
    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task A_violation_of_another_unique_index_stays_a_database_update_exception()
    {
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.MediaEvaluationPhotoSettings.Add(new MediaEvaluationPhotoSetting { SectionId = fixture.SeededSectionId, EvaluationType = EvaluationType.GrowthPromotion, PhotoRequired = true });
            await arrange.SaveChangesAsync();
        }

        await using var act = fixture.CreateDbContext();
        act.MediaEvaluationPhotoSettings.Add(new MediaEvaluationPhotoSetting { SectionId = fixture.SeededSectionId, EvaluationType = EvaluationType.GrowthPromotion, PhotoRequired = false });
        var ex = await Assert.ThrowsAsync<DbUpdateException>(() => act.SaveChangesAsync());

        Assert.IsNotType<CodedConflictException>(ex);
        var pg = Assert.IsType<PostgresException>(ex.InnerException);
        Assert.Equal(PostgresErrorCodes.UniqueViolation, pg.SqlState);
        Assert.NotEqual(IndexName, pg.ConstraintName);
    }

    private static IEnumerable<Exception> Chain(Exception e)
    {
        for (var x = e; x is not null; x = x.InnerException) yield return x;
    }
}
