---
paths:
  - "backend/**"
---

Part of the CLAUDE.md constitution and equally binding. Section and rule numbers are CLAUDE.md numbers: "CLAUDE.md Rule 5.4" means the rule here.

## 5. .NET 10 Backend, Security & Concurrency Standards (`backend/`)

1. **SDK & Compiler Strictness:**
   - All backend projects target `net10.0` with `<Nullable>enable</Nullable>` and `<ImplicitUsings>enable</ImplicitUsings>`, set once in `backend/Directory.Build.props`. A `.csproj` states only what is specific to it.
   - Package versions are managed centrally in `backend/Directory.Packages.props` (`ManagePackageVersionsCentrally`). A `.csproj` references a package **without** a `Version`; add or bump versions only in `Directory.Packages.props`. The `backend/Dockerfile` copies both props files before `dotnet restore`; keep it that way.
   - Never suppress nullable compiler warnings with `!` (null-forgiving operator) in production code unless guarded by an explicit prior check.
   - **Exception — EF Core entity declarations:** The conventional `= null!;` initializer on required reference navigation properties and EF-materialized non-nullable properties in `MicroLIMS.Domain` / `MicroLIMS.Persistence` entity classes is permitted. Do not "fix" these by making them nullable or adding constructors unless the task requires it. The exception covers declarations only, never dereferences in logic.
2. **Resource- & Section-Scoped Authorization (Anti-IDOR):**
   - Role/permission attributes (`[Authorize(Policy = ...)]`) are necessary but not sufficient. Backend services must also verify **resource-level and laboratory-section scope** (e.g., verifying the user is assigned to the target `LaboratorySection` / `PhyschemArea` or holds `Sections.ViewAll`) before reading or mutating a record by ID.
3. **Optimistic Concurrency & Idempotency Protection:**
   - Critical state transitions (result entry, review, approval, document sign-off, stock deduction) must enforce optimistic concurrency (`RecordVersionMiddleware` / row version tokens) so two users submitting against the same record cannot silently overwrite each other or create duplicate approvals.
4. **EF Core 10 & PostgreSQL Discipline:**
   - **Current state:** `EnableRetryOnFailure` is **not** enabled (`Program.cs` calls plain `UseNpgsql`). Never enable it as a side effect of another task: doing so requires wrapping every existing `BeginTransaction` call site first (see `claude-md-adoption-plan.md` Phase 4). The next two rules apply in full once it is enabled; the no-nested-transaction rule applies now.
   - **Execution Strategy + Transactions:** When `EnableRetryOnFailure` (`NpgsqlRetryingExecutionStrategy`) is active, any manual `await Database.BeginTransactionAsync(ct)` call (including inside `MicroLimsDbContext.SaveChangesAsync`) **must** be wrapped inside `await Database.CreateExecutionStrategy().ExecuteAsync(async ct => { ... }, cancellationToken)`.
   - **No Nested Transactions:** Before beginning a transaction (including inside the `SaveChangesAsync` override), check `Database.CurrentTransaction`. If a transaction is already active, enlist in it and do **not** begin, commit, or roll back a new one — the outer owner controls commit/rollback. Beginning a second transaction on the same connection throws.
   - **Retry Replays the Whole Delegate:** The execution strategy re-runs the entire `ExecuteAsync` delegate on transient failure. Therefore the delegate must be idempotent and must contain **only** database work. Never place emails, S3/object-storage uploads, PDF generation, notifications, or other external side effects inside it; perform them after a successful commit (or via an outbox record written inside the transaction). Re-load or reset tracked state at the start of the delegate so a replay does not apply changes twice.
   - **Read Query Optimization:** Every read-only query in dashboards, reports, workspace listings, and search services **must** use `.AsNoTracking()` and project directly to DTOs via `.Select(...)` in SQL. Never materialize unbounded `.ToListAsync()` entity graphs into memory.
   - **Pagination Caps:** Clamp all list endpoint page sizes (`Math.Clamp(pageSize, 1, 100)`) before applying `.Skip(...).Take(...)`.
   - **Split Queries:** Avoid relying on global `QuerySplittingBehavior.SplitQuery` for single-collection queries; apply `.AsSplitQuery()` explicitly only where multi-collection `.Include()` Cartesian explosion would occur.
5. **Middleware & DI Lifetimes:**
   - Conventional middleware classes (`RequestDelegate _next`) are instantiated as **Singletons**. Never inject `Scoped` services (such as `MicroLimsDbContext` or `IErrorCaptureService`) into a middleware constructor; inject them into `InvokeAsync(HttpContext context, IMyScopedService service)` or implement `IExceptionHandler`.
   - **Rate Limiting Order & Partitioning:** `app.UseRateLimiter()` must run **after** `app.UseAuthentication()`. Partition rate limits by authenticated user ID (`ClaimTypes.NameIdentifier`) or fallback to client IP (`httpContext.Connection.RemoteIpAddress?.ToString()`), **never** by `httpContext.Request.Headers.Host`.
6. **Async & Deterministic Time:**
   - Every async controller action, application service method, and EF Core call (`ToListAsync`, `SingleOrDefaultAsync`, `SaveChangesAsync`) must accept and forward `CancellationToken cancellationToken = default`.
   - Never call `DateTime.Now`, `DateTime.UtcNow`, `DateTime.Today`, `DateTimeOffset.Now`, or `DateTimeOffset.UtcNow` directly in domain/application/persistence workflows; use the injected clock / `TimeProvider` abstraction so time-dependent incubation, expiry, and SLA rules are deterministically testable. `ClockUsageTests` enforces this for Application, Persistence (excluding `Seed/` and `Migrations/`), and Domain.
   - **Domain decisions take "now" as a parameter** from the caller's injected clock (e.g., `Incubation.IsIncubationCompleteAt(nowUtc)`, `Material.StatusAt(nowUtc)`, `User.IsLockedAt(nowUtc)`); response mappers whose fields depend on time take `DateTime nowUtc` the same way. The only remaining Domain clock reads are legacy property defaults (`{ get; set; } = DateTime.UtcNow;`), capped by a ratchet in `ClockUsageTests`: never add one; set the timestamp from the injected clock in the service.
   - **Audit timestamps** come from `MicroLimsDbContext`'s injected `TimeProvider` (the DI container supplies it); verified by `AuditClockPostgresTests`.
   - Persist all timestamps in UTC (`timestamp with time zone`). Convert to local time only at the presentation layer, and always display the time zone alongside regulated timestamps.
