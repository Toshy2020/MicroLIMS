# QC Manager Role Guide

**Status** Draft. Complete site decisions and obtain approval before controlled use.

The default grants cover monitoring views, competency management, final not-applicable decisions and specified quality-event actions. The default role has no sample approval, Audit.View, Audit.Review or AccessReview grant.

### Read dashboards and KPIs
<!-- requirements: URS-RPT-001 -->

**When:** You are reviewing laboratory performance.

**Before you start:** Check which dashboard permissions
are assigned to your role.

1. Open the available dashboard.

2. Select the section and reporting period.

3. Check the metric definition and filters before
   recording a value.

**The system checks:** The KPI dashboard requires
`Kpi.View`, which the default QC Manager does not
receive. Ask [SITE TO DEFINE: KPI report owner] for
approved inputs when access is absent.

**What happens next:** Viewing metrics leaves laboratory
records unchanged.

**More detail:** [34. Reports kpis](../reference/34-reports-kpis.md)

> **Note for reviewers:** The seed does not give the QC
  Manager the Lab Overview or KPI dashboard grants.

#### Check access and context

If the KPI dashboard is available through a configured
role, use the period and section shown on the screen when
recording a metric.

For a cross-section report, identify which sections are
included and check that they match the request.

If the approved input comes from another authorised user,
ask for the period, scope, metric definition and source
report.

Keep the version of the output used for the review with
the site's supporting evidence.

If the record shows a live count, verify the underlying
records before relying on the number for a quality
decision.

#### Read a KPI input tied to a period

If a report gives totals for different laboratory
sections, check the filter and recorded period before
comparing them. Review the unit shown with the value
and confirm it matches the reporting question.

If the report is a turnaround report, distinguish the
whole-sample time from a laboratory stage time. A
sample can have work in multiple sections and the
figures answer different questions.

Self-service report previews and exports use the
caller's read access. Record the report identity and
filters alongside any value used in the site review.

### Make a decision reserved for the role
<!-- requirements: URS-MDM-001, URS-ADM-016 -->

**When:** A Section Head approved a not-applicable test
record that now needs final approval.

**Before you start:** Inspect the justification and the
prior decision.

1. Open the test's not-applicable record.

2. Check the reason, criticality and actions.

3. Select final approval.

4. Enter your own signature password and verify the final
   state.

**The system checks:** The endpoint requires the final
not-applicable approval grant. The service can refuse with
“Only a Section Head approved record can be given final
approval.”

**What happens next:** The approved record can be used by
the applicable specification workflow.

**More detail:** [31. Items test master specifications](../reference/31-items-test-master-specifications.md)

See also [13. Test orders and assignment](../reference/13-test-orders-assignment.md).

#### Check the prior signature

Open the item's **Not Applicable Tests** section. Check
the test and grade against the specific record selected
for final approval.

The service checks the signed Section Head approval and
requires a different person for final approval.

If the prior signature cannot be verified, the system says
“The Section Head approval could not be verified.”

A same-signer request is refused with “The QC Manager
approval must come from a different person than the
Section Head approval.”

Check the final record before relying on it in a
specification decision. A final not-applicable decision is
distinct from a sample's release decision.

#### Review a final approval request

Find the requested item and grade. Check the reason
and the immediate and long-term actions before signing
the record.

Check that the prior signature belongs to the Section
Head who approved the record. If the final action is
missing, confirm the status and permissions with the
Section Head or System Administrator.

If a record does not qualify, preserve the request and
its outstanding issues under the site's process. The
signed final approval is specific to the item, test
and grade in the record.

### Review trends
<!-- requirements: URS-EMA-003, URS-EMA-005, URS-EMA-007 -->

**When:** You are checking environmental monitoring
performance.

**Before you start:** Have the agreed reporting period and
scope.

1. Open **EM Analytics**.

2. Select the authorised section and period.

3. Inspect the displayed trend and source records.

4. Record any follow-up under
   [SITE TO DEFINE: adverse-trend criteria and owner] .

**The system checks:** `EmAnalytics.View` is seeded.
Configuration uses a separate permission. The service
applies scope and selected filters.

**What happens next:** Reading a trend leaves sample
decisions unchanged.

**More detail:** [50. EM analytics](../reference/50-em-analytics.md)

#### Record trend evidence

Keep the laboratory section, point and period with the
trend you review. A changed filter changes the population
included.

Trace a point of concern back to the source result and its
monitoring location before reporting it.

Check the unit and configured limits on the underlying
monitoring record when comparing values.

Record the evidence for the deviation or other quality
follow-up using the site's approved criteria.

A proposed change to a monitoring limit is a separate
controlled decision. Refer it to the person authorised to
configure the applicable record.

### Use audit trail review evidence
<!-- requirements: URS-AUD-005, URS-AUD-009 -->

**When:** You need audited evidence to assess a quality or
performance issue.

**Before you start:** Identify the record and period and
check your actual permissions.

1. Gather the sample or other source record identifiers.

2. Request the relevant audit trail or signed audit review
   from [SITE TO DEFINE: QA audit reviewer] .

3. Compare the evidence with the quality issue being
   investigated.

**The system checks:** The default QC Manager lacks
`Audit.View` and `Audit.Review`. A signed audit review
requires the review action and permission.

**What happens next:** The QA review and any follow-up
remain separate records.

**More detail:** [35. Audit trail](../reference/35-audit-trail.md)

#### Trace the issue to the signed outcome

Record which laboratory record, period and issue the audit
request covers so its scope can be reproduced.

If the review includes several sections, identify their
record references in the request to QA.

Keep a reference to the audit review or extract with the
quality record.

Keep the technical evidence and the audit evidence linked
by record identity and time.

If the audit finding requires formal closure, route the
finding ID to the authorised person rather than treating a
management note as a signature.

#### Prepare evidence for a finding

Collect the trend or source record, period and
laboratory scope. Identify the question that the audit
evidence needs to answer and send the record
references to the audit reviewer.

Use the signed review or the approved extract in the
evidence pack. If it includes an open finding, carry
the finding reference and responsible owner into
periodic review.

Check with the reviewer before updating the finding
status in a quality record. A system review decision
and a formal audit finding each keep their own record.

### Assemble periodic review inputs
<!-- requirements: URS-QLT-001, URS-EMA-005 -->

**When:** The site is preparing a periodic system review.

**Before you start:** Have the approved period and review
scope.

1. Gather relevant quality events and monitoring trends.

2. Request signed access review and audit findings from
   their responsible roles.

3. Request the incident and change records for the same
   period.

4. Submit the evidence pack under
   [SITE TO DEFINE: periodic system review owner and decision record]
   .

**The system checks:** The default role's grants determine
which inputs it can read directly. Document Control
periodic review concerns controlled documents.

**What happens next:** The site records the system review
and its decisions in its approved record.

**More detail:** [46. Quality events](../reference/46-quality-events.md)

#### Reconcile the evidence pack

Check the version and environment for alerts, incidents
and releases. Confirm the period is the same across each
source.

List open quality actions and their current owners. Link
the related deviation, change control or CAPA rather than
creating duplicate evidence.

Use signed access and audit reviews where the site
requires them. Include unresolved findings in the pack.

Record the source of any KPI or trend used to justify the
review decision.

Track the site's actions and sign-off under the approved
periodic review procedure.

#### Check completion of periodic review inputs

A status summary is easiest to evaluate when it names
the underlying records. List the change control,
deviation and incident references and identify records
that are still open.

Check the review period against the report dates. If a
finding from an earlier period is still open, carry it
into the current review evidence and retain its
original reference.

Confirm any missing input with its owner and record
the gap in the site review. The approved system review
record is where the reviewer records the decision and
follow-up.
