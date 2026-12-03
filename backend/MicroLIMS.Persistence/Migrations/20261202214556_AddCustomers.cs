using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddCustomers : Migration
    {
        private const string Process = "Migration 20261202214556_AddCustomers";
        private static readonly string[] Codes = ["Customers.Manage"];

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "CustomerId",
                table: "Samples",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "CustomerId",
                table: "ExpectedSamples",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "Customers",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Code = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Customers", x => x.Id);
                    table.CheckConstraint("CK_Customers_Code_Uppercase", " \"Code\" = upper(\"Code\") ");
                });

            migrationBuilder.CreateIndex(
                name: "IX_Samples_CustomerId",
                table: "Samples",
                column: "CustomerId");

            migrationBuilder.CreateIndex(
                name: "IX_IntegrationClients_CustomerId",
                table: "IntegrationClients",
                column: "CustomerId");

            migrationBuilder.CreateIndex(
                name: "IX_ExpectedSamples_CustomerId",
                table: "ExpectedSamples",
                column: "CustomerId");

            migrationBuilder.CreateIndex(
                name: "IX_Customers_Code",
                table: "Customers",
                column: "Code",
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "FK_ExpectedSamples_Customers_CustomerId",
                table: "ExpectedSamples",
                column: "CustomerId",
                principalTable: "Customers",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            // T1 allowed customer IDs before master data existed. Fail the migration if
            // such accounts are present so an unverified ID cannot become a customer grant.
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "IntegrationClients" WHERE "CustomerId" IS NOT NULL) THEN
                        RAISE EXCEPTION 'Clear or reconcile pre-AddCustomers integration client customer assignments before upgrading.';
                    END IF;
                END $$;
                """);

            migrationBuilder.AddForeignKey(
                name: "FK_IntegrationClients_Customers_CustomerId",
                table: "IntegrationClients",
                column: "CustomerId",
                principalTable: "Customers",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_Samples_Customers_CustomerId",
                table: "Samples",
                column: "CustomerId",
                principalTable: "Customers",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.Sql("""
                INSERT INTO "Permissions" ("Code", "Description", "IsEnforced")
                SELECT 'Customers.Manage', 'Manage customer master data.', TRUE
                WHERE NOT EXISTS (SELECT 1 FROM "Permissions" WHERE "Code" = 'Customers.Manage');

                UPDATE "Permissions"
                SET "Description" = 'Manage customer master data.', "IsEnforced" = TRUE
                WHERE "Code" = 'Customers.Manage'
                  AND ("Description" IS DISTINCT FROM 'Manage customer master data.' OR "IsEnforced" IS DISTINCT FROM TRUE);
                """);
            migrationBuilder.Sql(RoleGrantSql.GrantToSystemAdministrator(Codes, Process, "Provision customer master data permission"));
            migrationBuilder.Sql(RoleGrantSql.Grant(
                """ro."Type" = 1 AND ro."IsSystemRole" IS TRUE""",
                Codes, Process, "Provision customer master data permission"));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(RoleGrantSql.Revoke(Codes, Process + " (Down)", "Roll back customer master data permission"));
            migrationBuilder.Sql("""DELETE FROM "Permissions" WHERE "Code" = 'Customers.Manage';""");
            migrationBuilder.DropForeignKey(
                name: "FK_ExpectedSamples_Customers_CustomerId",
                table: "ExpectedSamples");

            migrationBuilder.DropForeignKey(
                name: "FK_IntegrationClients_Customers_CustomerId",
                table: "IntegrationClients");

            migrationBuilder.DropForeignKey(
                name: "FK_Samples_Customers_CustomerId",
                table: "Samples");

            migrationBuilder.DropTable(
                name: "Customers");

            migrationBuilder.DropIndex(
                name: "IX_Samples_CustomerId",
                table: "Samples");

            migrationBuilder.DropIndex(
                name: "IX_IntegrationClients_CustomerId",
                table: "IntegrationClients");

            migrationBuilder.DropIndex(
                name: "IX_ExpectedSamples_CustomerId",
                table: "ExpectedSamples");

            migrationBuilder.DropColumn(
                name: "CustomerId",
                table: "Samples");

            migrationBuilder.DropColumn(
                name: "CustomerId",
                table: "ExpectedSamples");
        }
    }
}
