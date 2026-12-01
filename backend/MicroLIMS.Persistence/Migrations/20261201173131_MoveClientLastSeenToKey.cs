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
            migrationBuilder.DropColumn(
                name: "LastSeenAtUtc",
                table: "IntegrationClients");

            migrationBuilder.AddColumn<DateTime>(
                name: "LastSeenAtUtc",
                table: "IntegrationClientKeys",
                type: "timestamp with time zone",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "LastSeenAtUtc",
                table: "IntegrationClientKeys");

            migrationBuilder.AddColumn<DateTime>(
                name: "LastSeenAtUtc",
                table: "IntegrationClients",
                type: "timestamp with time zone",
                nullable: true);
        }
    }
}
