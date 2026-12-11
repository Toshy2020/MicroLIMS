# MicroLIMS Deployment & Operations Guide

This guide explains how to deploy the **MicroLIMS** application online for development/testing using free-tier cloud services, and how to maintain the local development environment.

---

## 1. System Architecture

```
                                GitHub Repository
                                       │
                   ┌───────────────────┴───────────────────┐
                   ▼                                       ▼
     Cloudflare Workers / Pages                 Render (Backend API)
    ┌───────────────────────────┐           ┌───────────────────────────┐
    │ React 18 + Vite + MUI     │           │ ASP.NET Core 10 Web API   │
    │ Client-Side SPA (HTTPS)   │──HTTPS───▶│ Container (Docker Linux)  │
    │ (Workers Static Assets)   │           │                           │
    └───────────────────────────┘           └─────────────┬─────────────┘
                                                          │
                                                          │ ConnectionStrings__Default
                                                          ▼
                                                  Neon PostgreSQL
                                            ┌───────────────────────────┐
                                            │ Serverless PostgreSQL 16+ │
                                            │ SSL-Encrypted Database    │
                                            └───────────────────────────┘
```

| Component | Platform | Service Type | Free Tier Specs |
| :--- | :--- | :--- | :--- |
| **Frontend** | [Cloudflare](https://dash.cloudflare.com) | Workers Static Assets / Pages (SPA) | Unlimited bandwidth & requests, Global CDN, `wrangler.jsonc` |
| **Backend** | [Render](https://render.com) | Web Service (Docker Container) | 512 MB RAM, 0.1 CPU, Auto-sleep after 15m inactivity |
| **Database** | [Neon](https://neon.tech) | Serverless PostgreSQL | 0.5 GB storage, SSL connection, Automated branching |
| **File Storage** | [Backblaze B2](https://www.backblaze.com/cloud-storage) | S3-compatible object storage | 10 GB storage, no credit card required |

---

## 2. Local Development vs. Online Deployment

| Setting | Local Development | Online Production / Demo |
| :--- | :--- | :--- |
| **Frontend URL** | `http://localhost:5173` | `https://<your-subdomain>.pages.dev` |
| **API URL** | `http://localhost:5000/api` | `https://<your-render-app>.onrender.com/api` |
| **Database** | Local PostgreSQL (`LIMSV2` on `localhost:5432`) | Cloud PostgreSQL on Neon (`ep-xyz...neon.tech`) |
| **Config Location**| `frontend/.env.local`, `appsettings.Development.json` | Cloudflare Environment Variables, Render Environment Variables |

---

## 3. Step-by-Step Online Deployment

### Step 1: Provision Neon PostgreSQL Database
1. Go to [Neon.tech](https://neon.tech) and sign up / log in with GitHub.
2. Click **Create Project**:
   - **Project name**: `microlims-db` (or any name)
   - **Region**: Choose the region closest to your Render service (e.g. Frankfurt or Oregon).
3. Once created, copy the **Connection string** from the dashboard.
   - Format: `postgresql://user:password@ep-sample-12345.eu-central-1.aws.neon.tech/neondb?sslmode=require`
   - Convert to standard ADO.NET / Npgsql format for ASP.NET Core:
     ```
     Host=ep-sample-12345.eu-central-1.aws.neon.tech;Database=neondb;Username=user;Password=your_password;SSL Mode=Require;Trust Server Certificate=true;
     ```

---

### Step 1b: Create File Storage on Backblaze B2 (free)
Uploaded documents, discussion attachments and archived record PDFs must not live on the Render container's disk: it is wiped on every restart, redeploy and free-tier sleep, while the database rows pointing at the files survive. The API stores them in a Backblaze B2 bucket instead (10 GB free, no credit card).

1. Sign up at [Backblaze](https://www.backblaze.com/sign-up/cloud-storage) and open **B2 Cloud Storage**.
2. **Buckets** → **Create a Bucket**:
   - **Bucket Unique Name**: e.g. `microlims-files`
   - **Files in Bucket are**: **Private**
   - **Default Encryption**: Enable
   - Keep the lifecycle setting at **Keep all versions of the file**, so an overwritten file stays recoverable.
3. Note the bucket's **Endpoint**, e.g. `s3.us-west-004.backblazeb2.com`. The region is the part after `s3.` — here `us-west-004`.
4. **Application Keys** → **Add a New Application Key**:
   - **Allow access to Bucket(s)**: only the bucket above
   - **Type of Access**: **Read and Write**
   - Copy the **keyID** and **applicationKey** straight away — the application key is shown only once.
5. Under **Caps & Alerts**, set daily caps so the account cannot run up charges beyond the free allowance.
6. Add the `Storage__*` variables listed in Step 2 to Render.

---

### Step 2: Deploy Backend API on Render

> **Render does not build the API.** Compiling `MicroLIMS.Persistence` (hundreds of EF
> migrations, over 100 MB of generated C#) needs several GB of memory, more than
> Render's builder gives a free service: the build is killed partway through
> `dotnet publish` with no compiler error. The image is built on GitHub instead by
> `.github/workflows/deploy-backend.yml`, and Render only pulls and runs it.
>
> For every push to `main` whose **CI** run passes, the workflow:
> 1. builds `backend/Dockerfile` for the commit CI tested;
> 2. runs `scripts/Deployment/docker-smoke-test.sh`, which starts the image in Production
>    mode against an empty PostgreSQL 18 database, applies every migration and requires
>    `/health/ready` to answer `200` (a startup crash fails here, not on Render);
> 3. pushes `ghcr.io/toshy2020/microlims-api:<commit sha>` and `:latest`;
> 4. warns in the run summary if the deploy adds migrations (see `APPLY_MIGRATIONS` below);
> 5. calls Render's deploy hook with that exact image.
>
> If any step fails, nothing reaches Render. Pull requests run the same build and smoke
> test in CI (**API image build and startup smoke test**) before they can be merged.

1. Go to [Render.com](https://render.com) and log in with GitHub.
2. Click **New +** → **Web Service** → **Existing Image**.
3. Image URL: `ghcr.io/toshy2020/microlims-api:latest`.
   The package is created by the first run of **Deploy backend** (run it once from the
   Actions tab with **Run workflow**; it fails at the last step until step 7 is done, which
   is expected). On GitHub → your profile → **Packages** → `microlims-api` →
   **Package settings**, either make it **Public**, or keep it private and add a
   Render registry credential (GitHub username + a classic personal access token with
   only `read:packages`).
4. Fill in the service details:
   - **Name**: `microlims-api` (or your chosen name)
   - **Region**: Same region as Neon if available.
   - **Instance Type**: **Free**
   - **Health Check Path**: `/health/ready` — see [Health Check Endpoints](#41-health-check-endpoints) before setting this.
5. Scroll down to **Environment Variables** and add the following keys:

| Environment Variable Key | Value Example | Description |
| :--- | :--- | :--- |
| `ConnectionStrings__Default` | `Host=ep-...neon.tech;Database=neondb;...` | Your full Neon PostgreSQL connection string |
| `Jwt__Key` | `A_VERY_LONG_RANDOM_SECRET_KEY_AT_LEAST_32_CHARS_LONG!` | Random secure signing key for JWT tokens |
| `Mfa__ActiveKeyId` | `k1` | **Required.** Name of the key that encrypts enrolled MFA (authenticator) secrets. The default MFA policy is `RequiredForRoles`, and the API **refuses to start** without a valid key. Any short name without `:`. |
| `Mfa__EncryptionKeys__k1` | *(output of `openssl rand -base64 32`)* | **Required.** The key itself: base64 of exactly 32 random bytes; the suffix after `EncryptionKeys__` must match `Mfa__ActiveKeyId`. Never committed to git. **Never delete or change it** while users are enrolled: their authenticators can no longer be read. To rotate, add a second key (`Mfa__EncryptionKeys__k2`), point `Mfa__ActiveKeyId` at it, and keep the old one. |
| `ForwardedHeaders__KnownNetworks` | `10.0.0.0/8` | *(Recommended)* CIDR range(s) of the reverse proxy in front of the API, comma-separated. When set, `X-Forwarded-For` is believed only from these addresses, so a request that bypasses the proxy cannot choose the client IP recorded in login history, on electronic signatures and in rate limits. Unset, it is accepted from any source (a startup warning says so). `ForwardedHeaders__KnownProxies` takes individual addresses the same way. |
| `RateLimiting__Authentication__PermitLimit` | `20` | *(Optional)* Login, password-reset and admin-recovery requests allowed per client IP per `RateLimiting__Authentication__WindowSeconds` (default `60`). `RateLimiting__TokenRefresh__*` (default 60 per 60 s per IP) and `RateLimiting__PasswordChange__*` (default 5 per 900 s per user) work the same way. `RateLimiting__AgentPreAuth__*` (default 30 per 60 s per client IP) limits requests that carry an `X-Agent-Key` before the key is checked; `RateLimiting__Agent__*` (default 120 per 60 s) is the per-agent limit after it. |
| `Jwt__AccessTokenMinutes` | `15` | *(Optional)* Access-token lifetime in minutes, 1–480 (default: `15`). The frontend refreshes expired tokens silently. Disabling, locking, re-roling or a password change takes effect on the next request regardless. |
| `Frontend__Origin` | `http://localhost:5173,https://<your-pages-name>.pages.dev,https://<your-project>.vercel.app` | Allowed CORS origins (comma-separated, exact match, no trailing slash) - every URL the frontend is served from |
| `APPLY_MIGRATIONS` | `true` *(First deployment only)* | Tells the API to run EF Core migrations and initialize tables |
| `Workers__MinimumIntervalMinutes` | `60` | *(Optional, demo or free-tier databases)* Every background worker waits at least this many minutes between passes (default `0` = each worker's own interval: 30 s for the integration outbox, 1 min for `ReportScheduleWorker`, instrument health and database health, 5 min for notifications/emails, EM trends and solution expiry, 60 min for the overdue workers, 24 h for `ScheduledReportSnapshotRetentionWorker`). Neon bills compute while the database is awake and suspends it after a few idle minutes, so short intervals keep it awake around the clock. With `60`, notifications, emails and overdue checks run hourly. Also consider `ErrorMonitoring__DatabaseHealth__Enabled=false` and, without webhook subscribers, `Webhooks__Enabled=false`. Leave unset in production. |
| `ReportSchedules__Enabled` | `true` | *(Optional)* Enable or disable `ReportScheduleWorker`, which runs due scheduled saved reports and writes `ScheduledReportSnapshots` and link-only notifications/emails (default `true`). After downtime, any schedule with missed passes runs once on catch-up and advances `NextRunAtUtc` to the next future slot. |
| `ReportSchedules__IntervalSeconds` | `60` | *(Optional)* Poll interval in seconds for `ReportScheduleWorker` (positive integer, default `60`; floor raised to `Workers__MinimumIntervalMinutes` when set). |
| `Reports__SnapshotRetentionEnabled` | `true` | *(Optional)* Enable or disable `ScheduledReportSnapshotRetentionWorker`, which purges expired `ScheduledReportSnapshots` with a per-snapshot summary audit entry (default `true`). |
| `Reports__SnapshotRetentionIntervalHours` | `24` | *(Optional)* Interval in hours for `ScheduledReportSnapshotRetentionWorker` (positive integer, default `24`; floor raised to `Workers__MinimumIntervalMinutes` when set). |
| `Reports__SnapshotRetentionDays` | `90` | *(Optional)* Retention period in days before `ScheduledReportSnapshotRetentionWorker` deletes old `ScheduledReportSnapshots` (positive integer, default `90`). |
| `Seed__InitialAdminPassword` | *(a unique password you generate)* | **First deployment only.** Password for the initial `admin` account, which is forced to change it at first sign-in. Without it no administrator is created. Delete this variable once the first sign-in has completed. |
| `Smtp__Host` | `smtp.sendgrid.net` | *(Optional)* SMTP host for password-reset and alert emails. If omitted or empty, delivery is disabled (safe no-op). |
| `Smtp__Port` | `587` | *(Optional)* SMTP port (default: `587`). |
| `Smtp__Username` | `apikey` | *(Optional)* SMTP username. |
| `Smtp__Password` | *(your SMTP password / API key)* | *(Optional)* SMTP password or token (never committed to git). |
| `Smtp__FromAddress` | `no-reply@yourdomain.com` | *(Optional)* From address on outgoing system emails (default: `no-reply@microlims.local`). |
| `Smtp__EnableSsl` | `true` | *(Optional)* Enable SSL/TLS (default: `true`). |
| `Storage__Provider` | `S3` | **Required in production.** Where uploaded files are stored. The default, `Local`, writes to the container disk, which Render wipes on every restart and redeploy. |
| `Storage__S3__ServiceUrl` | `https://s3.us-west-004.backblazeb2.com` | B2 bucket endpoint from Step 1b, with `https://`. |
| `Storage__S3__Region` | `us-west-004` | Region part of the endpoint. |
| `Storage__S3__BucketName` | `microlims-files` | The private bucket from Step 1b. |
| `Storage__S3__AccessKeyId` | *(B2 keyID)* | Application key ID from Step 1b. |
| `Storage__S3__SecretAccessKey` | *(B2 applicationKey)* | Application key secret (never committed to git). |

6. Click **Create Web Service**.
7. **Connect GitHub to the service:** in Render → `microlims-api` → **Settings** →
   **Deploy Hook**, copy the URL. In GitHub → repository **Settings** →
   **Secrets and variables** → **Actions**, add it as the secret
   `RENDER_DEPLOY_HOOK_URL` (it is a credential: anyone with it can trigger a deploy).
   Also set Render's **Auto-Deploy** to **No**, so only the workflow deploys.
8. Once deployment finishes, your API URL will be: `https://microlims-api.onrender.com`.
9. Verify by opening `https://microlims-api.onrender.com/health` in your browser. It should return `{"status":"Healthy",...}`.
10. Also open `https://microlims-api.onrender.com/health/ready`. It should return `{"status":"Healthy","checks":[{"name":"postgresql",...}]}` with HTTP 200. A `503` here means the API is running but cannot serve requests — see [Health Check Endpoints](#41-health-check-endpoints).
11. **After first successful startup**: Edit `APPLY_MIGRATIONS` to `false` in Render Environment Variables so migrations do not run on every regular restart.

---

### Step 3: Deploy Frontend on Cloudflare (Workers Static Assets / Pages)

#### Option A: Deploy via Wrangler CLI (Workers Static Assets)
1. Build the frontend locally or via CI:
   ```bash
   cd frontend
   npm run build
   ```
2. Deploy to Cloudflare using the root `wrangler.jsonc` configuration:
   ```bash
   npx wrangler deploy
   ```
3. Cloudflare will deploy the static assets with SPA routing handled natively via `"not_found_handling": "single-page-application"`.

#### Option B: Deploy via Cloudflare Dashboard (Git-connected Pages / Workers)
1. Go to [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create application** → **Connect to Git**.
2. Select your **MicroLIMS** repository.
3. Configure the build settings:
   - **Project name**: `microlims`
   - **Production branch**: `main`
   - **Framework preset**: `Vite`
   - **Root directory**: `frontend`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. Expand **Environment variables** and add:

| Variable Name | Value |
| :--- | :--- |
| `VITE_API_BASE_URL` | `https://<your-render-api-name>.onrender.com/api` |

5. Click **Save and Deploy**.
6. Cloudflare will build the frontend and provide your public URL (e.g. `https://microlims.toshy2020.workers.dev` or `https://microlims.pages.dev`).
7. **Important**: Copy your Cloudflare URL, go back to **Render** → `microlims-api` → **Environment**, and ensure `Frontend__Origin` contains your Cloudflare URL.

#### Option C: Deploy via Vercel (Git-connected)
1. Go to [Vercel](https://vercel.com) → **Add New** → **Project** and import the **MicroLIMS** repository.
2. **Settings** → **Build and Deployment** → **Root Directory**: `frontend`. The rest comes from `frontend/vercel.json`: Vite, `npm ci`, `npm run build`, output `dist`, and a rewrite that serves `index.html` for every route that is not a built file - without it, refreshing a page or opening a link such as `/receiving-testing?sampleId=…` returns 404.
3. The API URL is already built in from `frontend/.env.production` (`VITE_API_BASE_URL`). Set it under **Settings** → **Environment Variables** only if the API moves.
4. **Important**: add the Vercel production URL (e.g. `https://micro-lims-microlab.vercel.app`) to `Frontend__Origin` on **Render**, then let the API restart. Origins are matched exactly, so preview deployment URLs are not allowed and previews cannot sign in - by design, since they would otherwise work against production data.
5. **Settings** → **Deployment Protection**: with **Vercel Authentication** covering production, users are sent to a Vercel sign-in before the app loads. Turn it off for production (or serve production from a custom domain) so users only see the MicroLIMS sign-in.

---

## 4. EF Core Migrations & `APPLY_MIGRATIONS`

The backend contains 52 Code-First migrations that manage the database schema.

- **First-time database initialization**:
  Set `APPLY_MIGRATIONS=true` in Render **and** set `Seed__InitialAdminPassword` to a unique, randomly generated password that meets the password policy. During container startup the application runs `db.Database.Migrate()`, initializes default roles, and creates the initial `admin` account using that password with a **forced password change** on first sign-in.

  > There is no built-in default password. If `Seed__InitialAdminPassword` is not set, **no administrator is created** and the startup log says so - a fresh deployment that nobody can sign into is recoverable, one that strangers can sign into is not. Remove the variable from Render once the first sign-in has completed.
- **Normal Operation**:
  Set `APPLY_MIGRATIONS=false` in Render. The API will start quickly without checking migration status.
- **Applying New Migrations in the Future**:
  When you add new database features, push your changes to GitHub, temporarily set `APPLY_MIGRATIONS=true` in Render, redeploy, and then set it back to `false`. The **Deploy backend** workflow tells you when this is needed: its run summary lists the new migrations and shows a warning.

> **Important once the health check path is set to `/health/ready`:** deploying code that
> contains a new migration while `APPLY_MIGRATIONS=false` will now **fail the deploy**.
> The container starts, but readiness reports `503 — PostgreSQL schema is behind the
> application`, so Render never routes traffic to it and rolls back to the previous
> version. This is deliberate: the alternative is a live instance throwing errors on
> the first query against a missing column. Set `APPLY_MIGRATIONS=true` for the deploy
> that ships the migration, then set it back to `false`.

---

### 4.1 Health Check Endpoints

The API exposes two probes. They are anonymous, cheap, and expose no configuration,
credentials, SQL or stack traces.

| Endpoint | Question | Fails when |
| :--- | :--- | :--- |
| `/health` | Is the process alive? | Only if the application is not running at all. Runs **no** dependency checks, so a database outage can never make it fail. |
| `/health/ready` | Can this instance serve requests? | PostgreSQL is unreachable, **or** the database schema is behind the deployed code. Returns `503`. |

**Set Render's Health Check Path to `/health/ready`** (Dashboard → your service →
**Settings** → **Health Check Path**). Render uses this path both to gate a new deploy
before shifting traffic to it and to monitor the running service, so an instance that
cannot reach its database is never put into rotation.

Use `/health` for anything that should only ask "is the process up?" — an uptime pinger,
or checking whether a free-tier service has woken from sleep. Do **not** point Render's
health check at `/health`: it returns `200` even when the database is unreachable, which
would let a non-functional instance receive traffic.

Two notes for the free tier and Neon:

- A cold start (service asleep, or Neon scaled to zero) makes the first readiness probe
  slower than later ones, because it opens a real database connection. If Render reports
  a health check timeout on a service that is otherwise fine, this is the usual cause.
- Readiness performs two lightweight read-only operations — a connection test and a read
  of the EF migrations history table. It never writes, and never applies a migration.

---

## 5. Security Checklist & Rules

### What Must NEVER Be Committed to GitHub:
- ❌ **Neon database passwords or production connection strings**
- ❌ **Real JWT secret signing keys**
- ❌ **SMTP / email passwords**
- ❌ **`.env` or `.env.local` files containing production secrets**
- ❌ **`appsettings.Production.json`**

### What to Do If Credentials Were Previously Committed:
- If a password or key was committed to Git history in the past, consider it compromised.
- Change the database password directly in the database provider (e.g. Neon Dashboard or local PostgreSQL).
- Generate a new, strong random string for `Jwt__Key` in Render.

---

## 6. Troubleshooting Common Issues

### Issue 1: Render Web Service Sleeping (Cold Start)
- **Symptom**: The first request after 15+ minutes takes 30–50 seconds to respond.
- **Cause**: Render's free tier suspends idle web services.
- **Resolution**: This is normal for the free tier. Once awake, requests respond immediately. You can test if the API is awake by opening `https://<app>.onrender.com/health`.

### Issue 1b: Deploy Fails the Health Check / Rolls Back
- **Symptom**: Render marks the deploy as failed and keeps the previous version live. `https://<app>.onrender.com/health` returns `200`, but `/health/ready` returns `503`.
- **Cause**: The instance is running but not ready. Open `/health/ready` and read the `description` field:
  - `PostgreSQL schema is behind the application` — the deploy contains a migration that has not been applied. Set `APPLY_MIGRATIONS=true` and redeploy, then set it back to `false`.
  - `PostgreSQL is not reachable` — `ConnectionStrings__Default` is wrong or missing, or the database provider is unreachable (see Issue 4).
- **Resolution**: Fix the cause above. Do **not** work around it by pointing the health check at `/health` — that would let a broken instance take traffic.

### Issue 2: CORS Error in Browser Console (`Access-Control-Allow-Origin`)
- **Symptom**: Login or API requests fail in the browser with a CORS error.
- **Cause**: The Cloudflare Pages URL is not listed in Render's `Frontend__Origin` environment variable.
- **Resolution**: In Render Dashboard → Environment Variables → `Frontend__Origin`, ensure your exact Cloudflare URL (e.g. `https://microlims.pages.dev`, without trailing slash) is included in the comma-separated list.

### Issue 3: Page Reload on Cloudflare Pages / Workers
- **Symptom**: Navigating to a client-side route and refreshing gives a 404 Not Found.
- **Cause**: Single Page Application routes need SPA not-found handling.
- **Resolution**: Handled natively by Cloudflare Workers Static Assets via `"not_found_handling": "single-page-application"` in `wrangler.jsonc`. Do not add a `/* /index.html 200` rule to `_redirects` as that triggers a Cloudflare infinite loop validator error.

### Issue 4: Database Connection Failed
- **Symptom**: Render logs show `Npgsql.NpgsqlException: Connection to ... failed`.
- **Cause**: Incorrect connection string or missing SSL mode parameter.
- **Resolution**: Make sure the connection string ends with `SSL Mode=Require;Trust Server Certificate=true;` (or the format provided by Neon).

---

## 7. How to Update the Application

1. **Local Changes**:
   Make and test your code changes locally.
   ```bash
   # Run frontend locally:
   cd frontend
   npm run dev

   # Run backend locally:
   cd backend/MicroLIMS.API
   dotnet run
   ```
2. **Build Verification**:
   ```bash
   # Frontend build check:
   cd frontend
   npm run build

   # Backend build check:
   cd backend/MicroLIMS.API
   dotnet build
   ```
3. **Deploy**:
   Commit and push your changes to GitHub `main` branch.
   ```bash
   git push origin main
   ```
   - Render will automatically detect the push and redeploy the backend container.
   - Cloudflare Pages will automatically detect the push and rebuild the frontend.
