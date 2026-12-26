# URS-SIG User Requirements Specification

| Field | Value |
|---|---|
| Document number | URS-SIG |
| Title | Electronic signatures user requirements |
| Version | 0.2 |
| Status | Draft |
| Author | Claude (AI agent), draft from code |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-11-12 | Claude (AI agent), draft from code | First draft, written from the code as built. |
| 0.2 | 2026-12-26 | AI coding agent | Added URS-SIG-005: a change that needs a second person is signed by that person on their own screen (user decision 2026-12-26). |

## Requirements

Each requirement below is a need that the code as built serves. Gaps found in the code are not written as requirements here; they are recorded as conflicts (see `documents/_conflicts/CONF-task4.md`).

### URS-SIG-001
**Requirement:** The system shall apply an electronic signature only after the signer has entered their own password at the moment of signing, and shall not apply the signature when the password check fails.
**GxP:** Yes
**Serves:** 21 CFR 11.200(a)(1); EU GMP Annex 11 clause 14 (to be confirmed by QA)
**Status:** Active

### URS-SIG-002
**Requirement:** The system shall store with each signature the signer's printed name, user name, role, the meaning of the signature, the signed record, the date and time of signing and an optional comment, and shall keep the name and role as they were at signing even if the user is later renamed or moved to another role.
**GxP:** Yes
**Serves:** 21 CFR 11.50, 11.70 (to be confirmed by QA)
**Status:** Active

### URS-SIG-003
**Requirement:** The system shall refuse further signature attempts by a user after a configured number of failed attempts within a configured time window, without locking the user's login account, and shall record every failed and every refused attempt.
**GxP:** Yes
**Serves:** 21 CFR 11.300(d); EU GMP Annex 11 clause 12 (to be confirmed by QA)
**Status:** Active

### URS-SIG-004
**Requirement:** The system shall let an authorised user view the signatures recorded for a record, oldest first, and shall provide no way to change or delete a recorded signature.
**GxP:** Yes
**Serves:** 21 CFR 11.10(e), 11.70; EU GMP Annex 11 clause 9 (to be confirmed by QA)
**Status:** Active

### URS-SIG-005
**Requirement:** The system shall not let two people sign in one window. Where a change needs a second person, the person making the change shall submit it as a request with a reason, signing it where that change requires the requester's signature, and the change shall take effect only when a different, eligible person signs the request in their own session with their own password. The second person may instead refuse the request, and the requester may withdraw it, each with a reason and without a password; a request whose record changed shall not be applied. Requests, decisions and signatures shall be kept and shall not be altered or deleted. This covers, for a SAP-linked sample after its final decision, voiding, changing the customer, adding a laboratory and replacing a final identity (the identity also once its laboratory section review is signed), signed second by QA; and, in every case, changing a monitoring window or target date and closing monitoring deviations, signed second by another person who holds the monitoring plan approve permission. Source: user decision 2026-12-26.
**GxP:** Yes
**Serves:** 21 CFR 11.50, 11.70, 11.200(a) (to be confirmed by QA)
**Status:** Active
