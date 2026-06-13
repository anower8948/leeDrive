# leeDrive

A personal cloud drive — like Google Drive, but running on **your own Azure subscription**.

- **Sign in with Microsoft** — authentication via Microsoft Entra ID. You control who gets access by adding/assigning users in Entra ID. No passwords stored in the app.
- **Store anything** — images, videos, text files, zips… everything goes into **Azure Blob Storage** (the right choice for mixed media at any size; uploads stream directly so large videos work fine).
- **Drive features** — upload (button or drag & drop), download, preview-in-browser, create folders, rename, delete, filter.
- **Sharing** — two ways:
  1. **Share link**: a time-limited link (1 hour – 7 days, via SAS) anyone can use to download.
  2. **Share with a user**: enter a teammate's Microsoft email and the file appears in their "Shared with me".
- Each user's files are isolated under their own prefix (`users/<id>/…`) in one private blob container.

Tech: Node.js + Express, MSAL Node, @azure/storage-blob. Plain HTML/CSS/JS frontend — no build step, deploys anywhere Node runs.

---

## 1. Azure resources you need

You'll create three things in your subscription:

| Resource | Purpose |
|---|---|
| **Entra ID App registration** | Lets users sign in with Microsoft |
| **Storage account** | Holds all the files (Blob Storage) |
| **App Service (Web App, Linux, Node 20)** | Runs leeDrive |

### 1a. Entra ID App registration

1. Azure Portal → **Microsoft Entra ID** → **App registrations** → **New registration**.
2. Name: `leeDrive`.
3. Supported account types: **Accounts in this organizational directory only** (single tenant) — this is what lets *you* decide who can sign in.
4. Redirect URI: choose **Web**, value:
   - `http://localhost:3000/auth/callback` (for local testing)
   - After deployment, **add** `https://<your-app-name>.azurewebsites.net/auth/callback`.
5. Register, then note from the **Overview** page:
   - **Application (client) ID** → `ENTRA_CLIENT_ID`
   - **Directory (tenant) ID** → `ENTRA_TENANT_ID`
6. **Certificates & secrets** → **New client secret** → copy the **Value** immediately → `ENTRA_CLIENT_SECRET`.
7. **Token configuration** → **Add optional claim** → ID token → check **email** (recommended, used for share-with-user).

**Controlling who can sign in (adding users):**

1. Entra ID → **Enterprise applications** → `leeDrive` → **Properties** → set **Assignment required?** to **Yes** → Save.
2. **Users and groups** → **Add user/group** → pick the Microsoft accounts you want to allow.

Only assigned users can now sign in. To invite people outside your organization, add them first as **guest users** (Entra ID → Users → New user → Invite external user), then assign them to the app.

### 1b. Storage account

1. Portal → **Create resource** → **Storage account**.
2. Performance: Standard, Redundancy: LRS is fine to start.
3. After it's created, get credentials — pick ONE option:

**Option A — connection string (easiest):**
Storage account → **Access keys** → copy **Connection string** → `AZURE_STORAGE_CONNECTION_STRING`.

**Option B — managed identity (recommended for production):**
- Leave the connection string empty; set `AZURE_STORAGE_ACCOUNT_NAME` instead.
- Web App → **Identity** → System assigned → **On**.
- Storage account → **Access control (IAM)** → **Add role assignment** → role **Storage Blob Data Contributor** → assign to your Web App's managed identity.

The app auto-creates a private container named `leedrive` on first start.

### 1c. App Service

1. Portal → **Create resource** → **Web App**.
2. Publish: **Code**, Runtime: **Node 20 LTS**, OS: **Linux**.
3. After creation: **Settings → Environment variables (Application settings)** — add every variable from `.env.example`:

```
ENTRA_TENANT_ID            = <tenant id>
ENTRA_CLIENT_ID            = <client id>
ENTRA_CLIENT_SECRET        = <secret value>
REDIRECT_URI               = https://<your-app-name>.azurewebsites.net/auth/callback
POST_LOGOUT_REDIRECT_URI   = https://<your-app-name>.azurewebsites.net/
AZURE_STORAGE_CONNECTION_STRING = <connection string>   (Option A)
AZURE_STORAGE_ACCOUNT_NAME      = <account name>        (Option B)
AZURE_STORAGE_CONTAINER    = leedrive
SESSION_SECRET             = <long random string>
NODE_ENV                   = production
```

4. Make sure the Redirect URI above is also added to the App registration (step 1a.4).

---

## 2. Deploy from GitHub

1. Push this folder to a new GitHub repository.
2. Easiest path: Web App → **Deployment Center** → Source: **GitHub** → pick your repo/branch → Azure wires up CI/CD automatically.
3. Or use the included workflow at `.github/workflows/azure-deploy.yml`:
   - Web App → **Get publish profile** → download.
   - GitHub repo → Settings → Secrets → Actions → new secret `AZURE_WEBAPP_PUBLISH_PROFILE` with the file's content.
   - Edit `AZURE_WEBAPP_NAME` in the workflow to match your Web App.
   - Push to `main` — it deploys.

Open `https://<your-app-name>.azurewebsites.net` → you'll land on the leeDrive login page → **Continue with Microsoft**.

---

## 3. Run locally

```bash
npm install
cp .env.example .env     # fill in your values
npm start                # http://localhost:3000
```

(Keep `http://localhost:3000/auth/callback` as a Redirect URI on the App registration while testing.)

---

## 4. How data is organized

One private blob container (`leedrive`):

```
users/<user-object-id>/Photos/cat.jpg      ← a user's files
users/<user-object-id>/Photos/.keep        ← placeholder so empty folders exist
shares/<recipient-email>/<share-id>.json   ← "Shared with me" records
```

- Folders are virtual (blob name prefixes) — the standard pattern for Blob Storage.
- Share links are SAS tokens: read-only, time-boxed, revoke-proofed by expiry.
- "Share with user" streams the owner's blob through the server after checking the share record, so the container never needs public access.

## 5. Notes & ideas for later

- **Sessions** are in-memory: fine on one App Service instance; if you scale out to multiple instances, add a shared session store (e.g. `connect-redis` with Azure Cache for Redis).
- **Quota/usage meter**, file preview thumbnails, and folder sharing are natural next features.
- Blob Storage was the right call for your use case (mixed images/videos/text, large files, cheap at scale). Alternatives like Azure Files (SMB mounts) or Cosmos DB don't fit a drive app as well.
