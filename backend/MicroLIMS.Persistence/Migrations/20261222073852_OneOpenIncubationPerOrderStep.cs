using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class OneOpenIncubationPerOrderStep : Migration
    {
        // Read-only check to run before deploying (returns no rows when the index can be created):
        //   SELECT "TestOrderId", "StepName", count(*) AS "OpenIncubations", array_agg("Id" ORDER BY "Id") AS "IncubationIds"
        //   FROM "Incubations"
        //   WHERE "TestOrderId" IS NOT NULL AND "CompletedAt" IS NULL
        //   GROUP BY "TestOrderId", "StepName" HAVING count(*) > 1 ORDER BY "TestOrderId", "StepName";
        // The migration runs the same query and stops, naming the rows. It never deletes or changes a record: which of
        // the open rows is the real one is a decision for the laboratory, recorded with a reason.
        private const string RefuseIfDuplicatesSql = """
            DO $$
            DECLARE
                duplicate_count integer;
                duplicate_list text;
            BEGIN
                SELECT count(*) INTO duplicate_count FROM (
                    SELECT 1 FROM "Incubations"
                    WHERE "TestOrderId" IS NOT NULL AND "CompletedAt" IS NULL
                    GROUP BY "TestOrderId", "StepName" HAVING count(*) > 1) d;

                IF duplicate_count > 0 THEN
                    SELECT string_agg(format('test order %s step "%s" (%s open incubations, ids %s)', "TestOrderId", "StepName", n, ids),
                                      '; ' ORDER BY "TestOrderId", "StepName")
                    INTO duplicate_list FROM (
                        SELECT "TestOrderId", "StepName", count(*) AS n, string_agg("Id"::text, ',' ORDER BY "Id") AS ids
                        FROM "Incubations"
                        WHERE "TestOrderId" IS NOT NULL AND "CompletedAt" IS NULL
                        GROUP BY "TestOrderId", "StepName" HAVING count(*) > 1
                        ORDER BY "TestOrderId", "StepName" LIMIT 100) first_hundred;

                    RAISE EXCEPTION 'Cannot create IX_Incubations_OpenPerOrderStep: % test order step(s) have more than one open incubation (first 100 listed): %. Resolve them first; this migration does not delete or change any record.',
                        duplicate_count, duplicate_list;
                END IF;
            END $$;
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(RefuseIfDuplicatesSql);

            migrationBuilder.CreateIndex(
                name: "IX_Incubations_OpenPerOrderStep",
                table: "Incubations",
                columns: new[] { "TestOrderId", "StepName" },
                unique: true,
                filter: "\"TestOrderId\" IS NOT NULL AND \"CompletedAt\" IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Incubations_OpenPerOrderStep",
                table: "Incubations");
        }
    }
}
