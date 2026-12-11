# URS-REV User Requirements Specification

| Field | Value |
|---|---|
| Document number | URS-REV |
| Title | Sample review, approval and segregation of duties user requirements |
| Version | 0.6 |
| Status | Draft — pending approval |
| Author | Claude (AI agent), draft from code |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-11-12 | Claude (AI agent), draft from code | First draft, written from the code as built. |
| 0.2 | 2026-11-18 | AI coding agent, draft from code | Required segregation of duties when returning a test to the analyst (URS-REV-004). |
| 0.3 | 2026-11-25 | AI coding agent, draft from code | Added OOS investigation approval gate and non-propagation requirement (URS-REV-013; Draft — pending approval). |
| 0.4 | 2026-12-11 | AI coding agent, draft from F6 | Added review exception requirements: server-computed exceptions in the Values, Incubation and Results and history groups (URS-REV-014), and materials and equipment judged at the time of use with an optional near-expiry warning (URS-REV-015; Draft — pending approval). |
| 0.5 | 2026-12-11 | AI coding agent, draft from F6 | Added per-reviewer "Seen" marks on review exceptions, the check that refuses completion until every current exception is marked, and the stored list bound to the review signature (URS-REV-016; Draft — pending approval). |
| 0.6 | 2026-12-11 | AI coding agent, draft from F6 | Added review exceptions for manual values on instrument fields, competency overrides and photos added later (URS-REV-017), and the grouped review screen with its marks and counter, the queue counts and paging, and the per-section near-expiry setting (URS-REV-018; Draft — pending approval). |

## Requirements

Each requirement below is a need that the code as built serves. Gaps found in the code are not written as requirements here; they are recorded as conflicts (see `documents/_conflicts/CONF-task3.md`).

### URS-REV-001
**Requirement:** The system shall let a reviewer complete the review of a laboratory section only for a section to which the reviewer is assigned, only when the section is under review and all its tests have results recorded, and only after the reviewer has entered the user password as an electronic signature with the meaning "Reviewed".
**GxP:** Yes
**Serves:** 21 CFR 11.50, 11.200(a); EU GMP Annex 11 clause 14 (to be confirmed by QA)
**Status:** Active

### URS-REV-002
**Requirement:** The system shall refuse a review by a user who performed the test, where performed means being the assigned analyst, preparing the sample, or entering or submitting a result, observation or analysis for the test.
**GxP:** Yes
**Serves:** 21 CFR 11.10(d); EU GMP Annex 11 clause 12 (to be confirmed by QA)
**Status:** Active

### URS-REV-003
**Requirement:** The system shall put the tests of a laboratory section under review automatically when all current tests of that section have results recorded.
**GxP:** Yes
**Serves:** EU GMP Annex 11 clause 5 (to be confirmed by QA)
**Status:** Active

### URS-REV-004
**Requirement:** The system shall let a reviewer who did not perform the test (decided 2026-11-18) return a count test or an analysis test to the analyst before the section is reviewed, shall keep the superseded results, and shall record the reviewer, the analyst, the time and the reason given.
**GxP:** Yes
**Serves:** 21 CFR 11.10(e) (to be confirmed by QA)
**Status:** Active

### URS-REV-005
**Requirement:** The system shall let a Section Head decide the approval of a laboratory section (approve, reject, retest the retained sample, or request new samples) only for a section to which the Section Head is assigned, only when the section is under approval, and only after the Section Head has entered the user password as an electronic signature whose meaning follows the decision.
**GxP:** Yes
**Serves:** 21 CFR 11.50, 11.200(a); EU GMP Annex 11 clause 14 (to be confirmed by QA)
**Status:** Active

### URS-REV-006
**Requirement:** The system shall refuse an approval decision by the user who reviewed the section and by any user who performed a test of the section.
**GxP:** Yes
**Serves:** 21 CFR 11.10(d); EU GMP Annex 11 clause 12 (to be confirmed by QA)
**Status:** Active

### URS-REV-007
**Requirement:** The system shall refuse to approve a section when a test that requires system suitability has no linked chromatography run with a passed system suitability, or when a test that uses an analysis entry has no active entry or has a stage still pending.
**GxP:** Yes
**Serves:** USP <621> system suitability (to be confirmed by QA)
**Status:** Active

### URS-REV-008
**Requirement:** The system shall create retest samples, linked to the original sample, for the tests the Section Head selects; for a request for new samples it shall require two different analysts, neither of whom tested the original sample.
**GxP:** Yes
**Serves:** FDA guidance on investigating out-of-specification results (to be confirmed by QA)
**Status:** Active

### URS-REV-009
**Requirement:** The system shall carry the outcome of a closed retest sample back to the section of the original sample that was waiting for it.
**GxP:** Yes
**Serves:** FDA guidance on investigating out-of-specification results (to be confirmed by QA)
**Status:** Active

### URS-REV-010
**Requirement:** The system shall build and archive the report document of a sample when the sample is approved or rejected.
**GxP:** Yes
**Serves:** 21 CFR 11.10(b), 11.10(c) (to be confirmed by QA)
**Status:** Active

### URS-REV-011
**Requirement:** The system shall require, at the physicochemical review of a raw material, the quantity of retention sample kept with a unit of g, mg, kg, mL or L, and shall refuse a retention quantity at any other review.
**GxP:** Yes
**Serves:** 21 CFR 211.170 reserve samples (to be confirmed by QA)
**Status:** Active

### URS-REV-012
**Requirement:** The system shall identify a role that holds both a system-administration permission and a GxP execution or approval permission, so that such a role can be refused.
**GxP:** Yes
**Serves:** 21 CFR 11.10(d), 11.10(g); EU GMP Annex 11 clause 12 (to be confirmed by QA)
**Status:** Active


### URS-REV-013
*(Draft — pending approval)*
**Requirement:** The system shall block section approval and rejection while a covering OOS investigation is open or when a failing reviewed test order lacks an investigation; shall block approval when an OOS investigation is concluded as `Confirmed`, when a failing test order belongs to a signed retest plan, or when an `Invalidated` investigation's planned retest samples are not all approved; shall refuse direct retest decisions when an OOS investigation covers the section; and shall skip automatic retest outcome propagation when an OOS investigation exists for the origin sample and section.
**GxP:** Yes
**Serves:** 21 CFR 211.192; EU GMP Annex 11 clause 9 (to be confirmed by QA)
**Status:** Active

### URS-REV-014
*(Draft — pending approval)*
**Requirement:** The system shall compute the review exceptions of a laboratory section on the server, in the Values, Incubation and Results and history groups. It shall give each exception a stable key built from its facts, so that a changed fact asks the reviewer to confirm the exception again. It shall let a superseded test contribute only its return history. It shall show "Could not be checked" where a fact needed to judge a test cannot be determined.
**GxP:** Yes
**Serves:** F6 review by exception design and R6 decision 1
**Status:** Active

### URS-REV-015
*(Draft — pending approval)*
**Requirement:** The system shall judge each lot, solution and instrument that a test used against the expiry or calibration due date that was in force at the recorded time of use, by lab calendar date. It shall let a laboratory section set a near-expiry period, and shall warn the reviewer of a lot used within that period before its expiry.
**GxP:** Yes
**Serves:** F6 review by exception design and R6 decision 1
**Status:** Active

### URS-REV-016
*(Draft — pending approval)*
**Requirement:** The system shall let each reviewer mark each review exception of a laboratory section as "Seen", with an optional comment, and shall let that reviewer remove the mark. Removing a mark shall keep the earlier mark on record. The system shall allow a reviewer to mark or unmark an exception only when that reviewer could complete the review of the section. The system shall refuse to complete the review while any current exception of the section lacks a "Seen" mark from the reviewer who completes it, and shall make that check before the reviewer's password is checked. The system shall store, with the review signature, the list of exceptions checked at signing: a header for every completed review, even when the section has no exceptions, and one record for each exception with the reviewer's mark and comment. The stored list shall not be changed or deleted.
**GxP:** Yes
**Serves:** 21 CFR 11.10(e), 11.50; EU GMP Annex 11 clauses 9 and 14 (to be confirmed by QA)
**Status:** Active

### URS-REV-017
*(Draft — pending approval)*
**Requirement:** The system shall show as review exceptions, for the current tests of a laboratory section, each value typed by hand on a field of the sample's own records that an instrument can supply (for example HPLC and ICP weights, and weight-variation, UV and titration weights), each competency override granted on a test, and each photo added after its record was locked. It shall show none of these for a superseded test order, and shall not show as typed by hand a value that came from an instrument.
**GxP:** Yes
**Serves:** F6 review by exception design, R6 decision 1, and the user decision on the scope of manual values (2026-12-11)
**Status:** Active

### URS-REV-018
*(Draft — pending approval)*
**Requirement:** The system shall show the review exceptions of a laboratory section grouped by group, each with a "Seen" mark and an optional comment, and shall show a counter of the marks. It shall keep the completion of the review disabled, with the reason given, until every exception is marked. It shall show in the reviewer queue, for each section, the number of its exceptions and the groups they fall in, and shall page that queue. It shall show the approver, in words, each tested result whose test has no specification limits. It shall let a user who holds the review-configuration permission set the near-expiry period of a laboratory section that the user may configure, as a whole number of days from 1 to 365, or turn it off.
**GxP:** Yes
**Serves:** F6 review by exception design, R6 decision 1, and the user decision on the reviewer queue paging (2026-12-11)
**Status:** Active
