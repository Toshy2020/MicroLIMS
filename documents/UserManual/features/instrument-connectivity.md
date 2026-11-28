# Instrument Connectivity User Guide

> **Draft — not approved.** Written from code on `2026-11-28`. No screenshots were made, and the application was not run to prepare it. Your laboratory's approved SOPs take precedence over this guide.

| Field | Value |
|---|---|
| Title | Instrument Connectivity User Guide |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from code |
| Reviewer | |
| Approver | |
| Effective date | |

## 1. What Instrument Connectivity does

Instrument Connectivity links laboratory instruments directly to MicroLIMS so measurements do not have to be re-typed from paper or copied by hand:

- **Balances and pH meters (browser Web Serial):** In supported desktop browsers (such as Chrome or Edge), you can connect a serial/USB-serial balance or pH meter directly from an entry field and press **Read** to bring a stable reading into MicroLIMS.
- **Balances, pH meters, and older/networked instruments (Local Agent):** A Windows background service (**MicroLIMS Local Agent**) on a bench or instrument PC can read serial or TCP lines from one or more instruments and send them to MicroLIMS even when the browser cannot use Web Serial.
- **HPLC, GC, and ICP export files:** The Local Agent can watch an instrument export folder, keep a hash-verified archive copy, upload CSV or XML export files to MicroLIMS, and let an analyst review and adopt rows onto an open HPLC or ICP run.
- **Traceable source badges:** Every connected field records whether a value came from an **Instrument**, from **Instrument (read from report image)** (ICP OCR), or **Manual** entry with a written reason.

## 2. Configuring formats and linking instruments (Section Head / Admin overview)

Before an instrument can send readings or export files, an authorised administrator or Section Head sets up its format and link:

1. **Instrument formats:** Formats define how MicroLIMS reads incoming messages (`Frame` for balances and pH meters using `mt-sics`, `sbi`, or `pattern`, and `ExportCsv` or `ExportXml` for `csv-map` or `xml-map` export files).
   - Every save creates a new version of the format; older versions remain unchanged for audit traceability.
   - Before saving or activating a format, use the sample tester to check real sample frames or export files.
   - Updating a format sends a notification to Section Heads of sections with equipment linked to that format.
2. **Linking to equipment:** Assign the active format to the balance, pH meter, HPLC, GC, or ICP-OES equipment record in Master Data. Once a section has at least one connected balance or pH meter with an active format, weight or pH fields in that section require either a captured reading or a manual entry with a reason.
3. **Registering a Local Agent:** An administrator registers an agent for one primary instrument (and optionally additional instruments on the same PC), sets the PC's IANA time zone (for example `Africa/Cairo`), and copies the generated key (`lims_agent_...`). The plain key is shown once; MicroLIMS stores only its SHA-256 hash.
4. **Daily balance check settings:** For each balance, a Section Head or authorised manager can turn **Daily check** on or off, define check weights with nominal mass and absolute or percent tolerance, and set the balance's **Minimum weight** and unit (`g`, `mg`, `µg`/`ug`).

## 3. Daily Balance Check and minimum-weight rules

When **Daily check** is enabled on a balance, MicroLIMS checks whether a **passing** verification record exists for the current laboratory date before accepting any weight from that balance (whether captured from the instrument or typed manually with a reason):

1. If no passing check has been recorded today, MicroLIMS refuses the weight with a message that the balance has no passed check today and shows **Perform daily balance check** on the field.
2. Open **Daily Balance Check**, select or capture a reading (or enter with a reason if permitted) for every configured check weight, enter your password as your electronic signature, and select **Sign & Record Check**.
3. MicroLIMS compares each measured weight against its nominal value and configured tolerance (`±limit` or `±limit%`):
   - **Pass:** All weights pass. You see *"Daily balance check passed. You may continue weighing."* and the balance is unlocked for the rest of the laboratory date.
   - **Fail:** One or more weights fail. You see *"Daily balance check failed. The balance remains blocked until a passing check is recorded."* and Section Heads in the laboratory are notified. Follow your laboratory SOP before re-checking or taking the balance out of service.

**Minimum weight:** If a balance has a configured **Minimum weight**, MicroLIMS converts the entered or captured weight to the minimum-weight unit and refuses any sample or standard weight below that limit (for example, *"4.5 mg is below the minimum weight of 10 mg for balance BAL-01."*). Use an appropriate balance or follow your laboratory SOP.

## 4. Capturing a reading in the browser (Web Serial)

On any connected weight or pH field (across HPLC/GC SST and replicates, ICP-OES sample weights, titration, UV spectrophotometry, weight variation, media preparation, and solution preparation):

1. **Select the instrument:** Choose the **Balance** or **pH Meter** you are using from the drop-down list (if only one connected instrument is available in the section, it is selected automatically).
2. **Connect and read:**
   - Select **Connect** and choose the COM/USB-serial port in the browser prompt.
   - Place the sample or immerse the probe, wait until the instrument stabilizes, and select **Read**.
   - MicroLIMS sends the frame to the server, parses it, stores the raw frame and SHA-256 hash, and fills the field automatically with exact unit conversion (for example, `g` to `mg`).
   - Unstable, overload, underload, device-error, or unreadable frames are **not** accepted into the field; wait for stability or resolve the instrument error and read again.
3. **Re-read recent readings:** If a reading was already sent to MicroLIMS (for example, by the Local Agent or from a print button on the balance), open **Recent readings** and choose an unused **Ok** reading, or press **Refresh readings** to fetch the latest 20 readings for that instrument.
   - Each reading can be used **only once**. Readings marked *(Already used)* cannot be selected again.
   - To replace a selected reading before saving, click the delete icon on the reading chip (**Clear reading**) and capture a new one.
4. **When Web Serial is unavailable or offline (manual entry with reason):**
   - If your browser does not support Web Serial, the field displays *"Connect through the agent or type with a reason"*.
   - To type a value manually, select **Type with reason** (or type directly into the number box), ensure the **Balance** or **pH Meter** you used is selected, and enter a **Reason for manual entry** between **10 and 1,000 characters** explaining why the value was typed instead of captured.

## 5. Using the MicroLIMS Local Agent

The **MicroLIMS.Agent** Windows Service runs on the workstation connected to one or more instruments:

- **Listeners and courier:**
  - `SerialFrameListener` and `TcpFrameListener` collect line-delimited readings from RS-232/USB-serial or TCP instruments.
  - `FolderCourier` watches configured export folders, waits until a file stops changing and can be opened exclusively, archives a hash-verified copy without deleting the instrument's original file, and queues it for upload.
- **Offline outbox queue:** Every reading and export file is saved in a local SQLite **Outbox** before upload. If the network or MicroLIMS server is temporarily unreachable, items stay queued on disk and are retried automatically without losing data. Duplicate resends of the same file hash return the existing server receipt.
- **Key storage and revocation:** The agent encrypts its API key on the workstation using Windows DPAPI. If an administrator rotates or revokes the key (`401`/`403` from the server), the agent stops sending immediately while keeping all unsent items safe in its outbox until a new key is installed.
- **Health status on Integrations:** On the **Admin → Integrations** page, the **Instrument agents** table shows each agent's linked equipment, last heartbeat time, key prefix, and health badge:
  - **Online** (green): heartbeat received within the late threshold (default 5 minutes).
  - **Late** (amber): no heartbeat within the late threshold (up to 3× the threshold).
  - **Offline** (red): no heartbeat for longer than 3× the late threshold.
  - **Never seen** (amber): registered, but no heartbeat received yet.
  - **Revoked** (grey): key has been revoked with a recorded reason.
  - Authorised administrators can **Rotate key** (shown once in a pop-up dialog) or **Revoke** (requires a reason) from this table.

## 6. Reviewing and adopting HPLC/ICP export files (`InstrumentDataPanel`) and `SourceBadge`

When an export file arrives from an instrument agent and parses cleanly, it appears in the **Instrument data** panel on an open HPLC or ICP run for that instrument:

1. **Pending files:** Select **Refresh** if needed, then click **Review matches** on a pending file to inspect its parsed rows (sample name, batch, analyte/element, and numeric result).
2. **Candidate matching:** MicroLIMS compares each row against samples currently assigned to the open run. If a single sample matches cleanly, it is pre-selected; if more than one sample shares the same sample or batch number, MicroLIMS flags *"N candidate matches — choose carefully"* and requires you to choose the target sample.
3. **Confirm and sign:** Tick **Confirm** for each row you want to adopt, verify the target sample and **Replicate** number, enter your **Signing password**, and select **Adopt confirmed rows**.
   - MicroLIMS verifies your electronic signature, writes the values onto the run's sample entries, marks the export file **Adopted**, and records an audit event with the file's SHA-256 hash.
   - Files that fail parsing, fail manifest validation, or exceed the allowed agent clock drift (default 120 seconds) are held in **Quarantined** status on the server (raw bytes preserved) and do not appear as adoptable pending rows.
4. **Checking `SourceBadge` during entry, review, and summary:**
   - **Instrument** (teal/green sensor icon): captured directly from a browser/agent reading or adopted export file (tooltip shows route, reading ID, and equipment ID).
   - **Instrument (read from report image)** (blue scanner icon): auto-filled from an ICP PDF via OCR; requires analyst verification before saving.
   - **Manual** (amber edit icon): typed manually on a connected field (tooltip shows the analyst's manual-entry reason and equipment ID).
   - **Source not recorded** (grey help icon): legacy or unconnected value without provenance metadata.

## 7. What this draft does not cover

- Site-specific COM port settings, regex/CSV/XML mapping templates, balance check tolerances, minimum weights, and quarantine resolution procedures are governed by your laboratory's approved SOPs.
- No UI screenshots or live browser walkthroughs were executed for this draft.
