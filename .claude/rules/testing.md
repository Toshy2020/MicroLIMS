---
paths:
  - "backend/MicroLIMS.Tests/**"
  - "agent/**/*Tests*/**"
  - "frontend/src/**/*.test.{ts,tsx}"
---

Part of the CLAUDE.md constitution and equally binding. Section and rule numbers are CLAUDE.md numbers: "CLAUDE.md Rule 4.5" means the rule here.

## 4. Mandatory Anti-Fake Testing Rules (CRITICAL)

AI agents frequently write "theater tests" designed to pass quickly rather than catch real defects. **Any test that violates the following rules (4.1-4.8) is considered a broken build:**

> **Scope for existing tests:** These rules bind every **new or modified** test. The suite predates them (many tests use `UseInMemoryDatabase`, `fireEvent`, or `vi.mock`). Do not mass-rewrite legacy tests as a side effect of another task; bring a test file into compliance when you change it, and never add new violations. On the frontend this is enforced by `npm run debt:check` (CI step "Test and typing debt ratchet"): `fireEvent` calls, `vi.mock()` of project components/hooks/contexts (anything other than a `services/` module, `apiClient`, or a package), and `any` are counted against `frontend/test-debt-baseline.json`, and the build fails if any count rises. After migrating files, run `npm run debt:update` to lower the baseline; it can never be raised.

### Rule 4.1 — Ban Shared `DbContext` Instances Across Arrange / Act / Assert
Never reuse the same `MicroLimsDbContext` instance to seed data (`Arrange`), execute a service (`Act`), and query results (`Assert`). Reusing a single `DbContext` reads from EF Core's in-memory change tracker and passes even if `.SaveChangesAsync()` was never called.
* **Required Pattern:** Always create separate `DbContext` instances for `Arrange`, `Act`, and `Assert`, and always query with `.AsNoTracking()` inside the `Assert` phase:
  ```csharp
  await using (var arrangeDb = CreateDbContext()) { /* seed data */ }
  await using (var actDb = CreateDbContext()) { /* invoke service under test */ }
  await using (var assertDb = CreateDbContext())
  {
      var persisted = await assertDb.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
      Assert.Equal(SampleStatus.Approved, persisted.Status);
  }
  ```

### Rule 4.2 — Ban Silent Test Skipping (`[PostgresFact]` Must Execute)
Never claim a `[PostgresFact]` integration test in `backend/MicroLIMS.Tests/IntegrationTests/` passed if `MICROLIMS_TEST_POSTGRES` was unset and xUnit reported `Skipped: 1`.
* A skipped test is **not** a passing test.
* Any test involving foreign keys, unique constraints, optimistic concurrency, raw SQL, migrations, or append-only audit triggers **must** run against a real PostgreSQL instance.

### Rule 4.3 — Risk-Based Database Selection (`PostgresFact` vs. `InMemory`)
`Microsoft.EntityFrameworkCore.InMemory` ignores foreign keys, unique indexes, check constraints, relational transactions, and PostgreSQL triggers.
* Never use `UseInMemoryDatabase` to test relational constraints, transactions, concurrency tokens, raw SQL, or database triggers.
* Reserve in-memory or pure unit tests strictly for isolated domain calculations, validators, and pure projection logic where relational storage behavior is not part of what is being proved.

### Rule 4.4 — Risk-Based GMP Triad Verification for Regulated State Mutations
Whenever a test exercises a regulated state mutation (sample lifecycle, test results, reviews, approvals, electronic signatures, inventory/media release, document control, or user/role security):
1. **Persisted State:** Query the entity from a fresh `DbContext` with `.AsNoTracking()` and verify all mutated fields (status, actor ID, UTC timestamp, version/concurrency state).
2. **Audit Trail Entry:** Query `assertDb.AuditLogs.AsNoTracking()` and assert that the corresponding audit record was persisted with the expected `UserId`, `Action`, `RecordId`, `OldValues`, and `NewValues`.
3. **Negative & Boundary Cases:** Include negative tests (`Assert.ThrowsAsync<...>`) covering the workflow's actual failure modes: unauthorized role/section scope, Segregation of Duties self-review/self-approval, stale concurrency version, invalid e-signature password, or out-of-order workflow transition.

### Rule 4.5 — Ban `vi.mock()` on Behavior Under Test & Child UI Components
In `frontend/src/**/*.test.tsx`, **never** mock the component, hook, or child tab under test with fake placeholder `<div>` strings (such as mocking `ControlChartTab`, `RecordSearchTab`, or `UserSectionsDialog` to return dummy text or `null` and then asserting `expect(screen.getByText("...")).toBeTruthy()`).
* Mount the real component tree inside `<PinnedLightTheme>` and `<MemoryRouter>`.
* Isolate only external network/HTTP boundaries (via `apiClient`/service-module boundary mocks; MSW is not installed — add it only as a deliberate change) rather than replacing child components or domain hooks with tautological stubs.
* **Narrow exception:** A thin wrapper around a heavy third-party renderer that cannot run in jsdom (e.g., a canvas/chart library wrapper) may be stubbed **only if** it is not the behavior under test, the stub preserves the props contract, and the test asserts on the props/data passed to it rather than on placeholder text. Document the reason in a comment above the `vi.mock()` call. Never use this exception for a project component, tab, dialog, or domain hook.

### Rule 4.6 — Use `@testing-library/user-event` Instead of `fireEvent`
In frontend interactive tests, use `const user = userEvent.setup()` (`await user.click(...)`, `await user.type(...)`) rather than `fireEvent.change` or `fireEvent.click`. `fireEvent` bypasses browser focus, pointer-events, and disabled/readOnly checks.

### Rule 4.7 — The Mutation Self-Check Before Completing Any Task
Before reporting that a test is finished, ask yourself:
> *"If I comment out `await _db.SaveChangesAsync()` or invert the core `if` condition in the production method I just wrote, will my test fail?"*
If the answer is **No**, your test is tautological and must be rewritten before finishing.

### Rule 4.8 — Unique Test Data in the Shared PostgreSQL Database
The classes in `PostgresDatabaseCollection` are split into 8 fixed parts by class name (`PostgresCollectionFactory`). The parts run side by side, each with its own database; inside a part, the classes run one after another and share that **one** database. Which classes share a database changes when a class is renamed or the number of parts changes, so treat every class as sharing with every other. Codes, names, user names, e-mails, lot and batch numbers are usually unique columns. A fixed literal (`Code = "LAB1"`) collides as soon as another test uses it, and the test then fails or passes depending on order.
* Create such values with `TestData.Unique("PREFIX")` (`backend/MicroLIMS.Tests/Fixtures/TestData.cs`) or an interpolated value with a per-test suffix.
* Never assert on a substring that a growing ID can match (e.g. `,4,` in a CSV export); assert on the real value.
* Never depend on rows another class left behind, and never assume a table is empty: filter by the IDs your test created.
* `FixedTestDataRatchetTests` enforces this: existing literals are counted per file in `fixed-test-data-baseline.txt`, and a file's count may only go down.
