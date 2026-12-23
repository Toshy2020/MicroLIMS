-- Read-only check for finding G76. It changes nothing; run it with psql against the laboratory database.
-- Do NOT correct the rows with the reporting backfill (Reporting administration): it also writes a result for
-- tests that are not finished yet (see query 2). Correction is decided by QA from this list.
BEGIN TRANSACTION READ ONLY;

-- Query 1 (G76): the report record says "Detected", the last recorded biochemical step says "not detected".
SELECT rr."Id" AS result_record_id, rr."TestOrderId" AS test_order_id, rr."ReferenceNumber" AS sample_reference,
       rr."BatchNumber" AS batch_number, rr."TestCode" AS test_code, rr."ReportedValue" AS reported_value,
       'NotDetected' AS recorded_result, last_step."Id" AS step_result_id, last_step."SubmittedAtUtc" AS submitted_at_utc,
       rr."SampleStatus" AS sample_status_number
FROM "ResultRecords" rr
JOIN LATERAL (
    SELECT s.* FROM "WorkflowStepResults" s WHERE s."TestOrderId" = rr."TestOrderId" ORDER BY s."Id" DESC LIMIT 1
) last_step ON TRUE
WHERE rr."SourceTable" = 'WorkflowStepResult'
  AND rr."ReportedValue" = 'Detected'
  AND last_step."BiochemicalOrganismDetected" IS FALSE
ORDER BY rr."Id";

-- Query 2 (G78): a report record states a result although the test is not finished (left behind by a backfill).
SELECT rr."Id" AS result_record_id, rr."TestOrderId" AS test_order_id, rr."ReferenceNumber" AS sample_reference,
       rr."TestCode" AS test_code, rr."ReportedValue" AS reported_value, orders."CurrentStep" AS workflow_step_number
FROM "ResultRecords" rr
JOIN "TestOrders" orders ON orders."Id" = rr."TestOrderId"
WHERE rr."SourceTable" = 'WorkflowStepResult'
  AND orders."CurrentStep" IN (0, 1, 2)
  AND rr."ReportedValue" <> 'Pending Confirmation'
ORDER BY rr."Id";

ROLLBACK;
