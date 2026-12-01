using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class MoveClientLastSeenToKey : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "LastSeenAtUtc",
                table: "IntegrationClientKeys",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.Sql(
                """
                UPDATE "IntegrationClientKeys" k
                SET "LastSeenAtUtc" = c."LastSeenAtUtc"
                FROM "IntegrationClients" c
                WHERE k."ClientId" = c."Id"
                  AND c."LastSeenAtUtc" IS NOT NULL;
                """);

            migrationBuilder.DropColumn(
                name: "LastSeenAtUtc",
                table: "IntegrationClients");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "LastSeenAtUtc",
                table: "IntegrationClients",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.Sql(
                """
                UPDATE "IntegrationClients" c
                SET "LastSeenAtUtc" = sub."MaxLastSeen"
                FROM (
                    SELECT "ClientId", MAX("LastSeenAtUtc") AS "MaxLastSeen"
                    FROM "IntegrationClientKeys"
                    WHERE "LastSeenAtUtc" IS NOT NULL
                    GROUP BY "ClientId"
                ) sub
                WHERE c."Id" = sub."ClientId";
                """);

            migrationBuilder.DropColumn(
                name: "LastSeenAtUtc",
                table: "IntegrationClientKeys");
        }
    }
}
