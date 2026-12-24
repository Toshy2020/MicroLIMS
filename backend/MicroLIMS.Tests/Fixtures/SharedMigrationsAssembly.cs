using System.Collections.Concurrent;
using System.Reflection;
using System.Runtime.CompilerServices;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Internal;

#pragma warning disable EF1001 // Test-only use of EF's internal MigrationsAssembly; nothing in the application depends on it.

namespace MicroLIMS.Tests.Fixtures;

// Keeps the historical models of the migrations for the whole test run instead of rebuilding them for every database.
//
// Every migration carries a complete picture of the model at that point (its Designer file). EF builds all of them
// again each time a database is migrated, which is most of the time a migration run takes, for the same result
// every time; and a PostgreSQL run migrates some 90 databases. Only those finished, read-only models are shared.
// Every database still starts empty, and EF still runs every migration's own SQL against it, in order.
//
// Never share the Migration objects themselves: Npgsql's SQL generator reorders the column list inside a
// migration's operations, so two databases migrating at once would corrupt each other's CREATE TABLE.
internal sealed class SharedMigrationsAssembly(
    ICurrentDbContext currentContext,
    IDbContextOptions options,
    IMigrationsIdGenerator idGenerator,
    IDiagnosticsLogger<DbLoggerCategory.Migrations> logger)
    : MigrationsAssembly(currentContext, options, idGenerator, logger)
{
    private static readonly ConcurrentDictionary<(TypeInfo Type, string Provider), Lazy<IModel>> TargetModels = new();

    private readonly IModelRuntimeInitializer _initializer = currentContext.Context.GetService<IModelRuntimeInitializer>();

    public override Migration CreateMigration(TypeInfo migrationClass, string activeProvider)
    {
        var migration = base.CreateMigration(migrationClass, activeProvider);
        // Finished inside the Lazy, so that two databases migrating at once never build the same model together.
        TargetModel(migration) = TargetModels.GetOrAdd((migrationClass, activeProvider),
            _ => new Lazy<IModel>(() => _initializer.Initialize(migration.TargetModel, designTime: true, validationLogger: null))).Value;
        return migration;
    }

    // The field behind Migration.TargetModel, which EF fills on first use. Throws if a later EF version renames it.
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_targetModel")]
    private static extern ref IModel? TargetModel(Migration migration);
}

public static class SharedMigrationsExtensions
{
    public static DbContextOptionsBuilder<TContext> UseSharedMigrations<TContext>(this DbContextOptionsBuilder<TContext> builder)
        where TContext : DbContext =>
        builder.ReplaceService<IMigrationsAssembly, SharedMigrationsAssembly>();
}
