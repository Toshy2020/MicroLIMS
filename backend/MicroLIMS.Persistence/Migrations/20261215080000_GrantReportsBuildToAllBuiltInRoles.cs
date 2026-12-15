using Microsoft.EntityFrameworkCore.Migrations;

namespace MicroLIMS.Persistence.Migrations;

public partial class GrantReportsBuildToAllBuiltInRoles : Migration
{
    private const string Process = "Migration GrantReportsBuildToAllBuiltInRoles";
    private const string Reason = "CONF-252: report building for every built-in role";
    private static readonly string[] Codes = ["Reports.Build"];

    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql(RoleGrantSql.GrantToSystemAdministrator(Codes, Process, Reason));
        migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" = 6 AND ro."IsSystemRole" IS TRUE""", Codes, Process, Reason));
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Revoke what Up granted, and what the default seed grants under the same
        // decision (no Reports.Build audit row at all). A grant an administrator
        // made or reissued by hand has its own audit row and is kept.
        migrationBuilder.Sql(RoleGrantSql.Revoke(Codes, Process + " (Down)", "Roll back CONF-252 report building grants", $"""
            ro."Type" IN (0, 6) AND ro."IsSystemRole" IS TRUE AND COALESCE((
                SELECT a."SystemProcessName" FROM "AuditLogs" a
                WHERE a."EntityName" = 'Role' AND a."EntityId" = ro."Id"::text
                  AND a."Action" = 'ROLE_PERMISSIONS_UPDATED'
                  AND ((a."NewValue"::jsonb -> 'Granted') ? 'Reports.Build'
                    OR (a."NewValue"::jsonb -> 'Revoked') ? 'Reports.Build')
                ORDER BY a."Id" DESC LIMIT 1
            ), '{Process}') = '{Process}'
            """));
    }
}
