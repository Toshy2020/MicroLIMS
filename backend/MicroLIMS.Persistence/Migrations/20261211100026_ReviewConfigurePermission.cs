using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ReviewConfigurePermission : Migration
    {
        private const string Process = "Migration ReviewConfigurePermission";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // No schema change: the permission row, and its grant to the Section Head role only (never the
            // System Administrator: laboratory configuration is not system administration).
            migrationBuilder.Sql("""
                INSERT INTO "Permissions" ("Code", "Description", "IsEnforced")
                SELECT 'Review.Configure', 'Set the review settings of a laboratory section (near-expiry window for the review exception list).', TRUE
                WHERE NOT EXISTS (SELECT 1 FROM "Permissions" p WHERE p."Code" = 'Review.Configure');

                UPDATE "Permissions"
                SET "Description" = 'Set the review settings of a laboratory section (near-expiry window for the review exception list).', "IsEnforced" = TRUE
                WHERE "Code" = 'Review.Configure'
                  AND ("Description" IS DISTINCT FROM 'Set the review settings of a laboratory section (near-expiry window for the review exception list).' OR "IsEnforced" IS DISTINCT FROM TRUE);
                """);

            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" = 1 AND ro."IsSystemRole" """,
                ["Review.Configure"], Process, "Section Head review settings grant"));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(RoleGrantSql.Revoke(
                ["Review.Configure"],
                Process + " (Down)",
                "Review.Configure rolled back (migration Down)"));

            migrationBuilder.Sql("""
                DELETE FROM "Permissions" WHERE "Code" = 'Review.Configure';
                """);
        }
    }
}
