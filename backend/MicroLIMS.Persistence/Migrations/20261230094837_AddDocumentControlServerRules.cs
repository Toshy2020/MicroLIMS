using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddDocumentControlServerRules : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "OriginatingPeriodicReviewFindingId",
                table: "RevisionChangeItems",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "OpenedAtUtc",
                table: "DocumentTrainingAssignments",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "Purpose",
                table: "DocumentApprovalTasks",
                type: "integer",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.CreateIndex(
                name: "IX_RevisionChangeItems_OriginatingPeriodicReviewFindingId",
                table: "RevisionChangeItems",
                column: "OriginatingPeriodicReviewFindingId");

            migrationBuilder.CreateIndex(
                name: "IX_DocumentApprovalTasks_OpenObsolescence",
                table: "DocumentApprovalTasks",
                column: "DocumentRevisionId",
                unique: true,
                filter: "\"Status\" = 1 AND \"Purpose\" = 2");

            migrationBuilder.AddForeignKey(
                name: "FK_RevisionChangeItems_PeriodicReviewFindings_OriginatingPerio~",
                table: "RevisionChangeItems",
                column: "OriginatingPeriodicReviewFindingId",
                principalTable: "PeriodicReviewFindings",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_RevisionChangeItems_PeriodicReviewFindings_OriginatingPerio~",
                table: "RevisionChangeItems");

            migrationBuilder.DropIndex(
                name: "IX_RevisionChangeItems_OriginatingPeriodicReviewFindingId",
                table: "RevisionChangeItems");

            migrationBuilder.DropIndex(
                name: "IX_DocumentApprovalTasks_OpenObsolescence",
                table: "DocumentApprovalTasks");

            migrationBuilder.DropColumn(
                name: "OriginatingPeriodicReviewFindingId",
                table: "RevisionChangeItems");

            migrationBuilder.DropColumn(
                name: "OpenedAtUtc",
                table: "DocumentTrainingAssignments");

            migrationBuilder.DropColumn(
                name: "Purpose",
                table: "DocumentApprovalTasks");
        }
    }
}
