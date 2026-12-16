# Fieldwork Staff Management

React/Vite frontend with a FastAPI backend. The API stores staff records in Supabase PostgreSQL and uploaded documents in a private Supabase Storage bucket.

## Run locally

Requirements: Node.js 20.19 or newer, Python 3.10 or newer, and a Supabase project.

1. Install dependencies:

   ```powershell
   npm install
   py -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   ```

2. Create `.env` from `.env.example`. Set `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, and `SUPABASE_BUCKET` from your Supabase project. Keep the secret key private. Change the admin password and session secret before real use.

3. Start the API:

   ```powershell
   .\.venv\Scripts\python.exe -m uvicorn api.main:app --host 127.0.0.1 --port 8001
   ```

4. In a second terminal, start the frontend:

   ```powershell
   npm run dev
   ```

5. Open the Vite URL printed in the terminal. Vite proxies `/api` requests to FastAPI on port `8001`.

Without `.env`, the local demo login is `admin@fieldwork.in` / `admin123`, but database features require valid Supabase settings. In local development, uploads are stored under `api/private_uploads` if Supabase Storage is not configured.

## Deploy to Vercel

Vercel deploys the React frontend and Python API. Supabase provides the hosted PostgreSQL database and private file storage.

1. **Create the Supabase schema and bucket.** Use the PostgreSQL schema in `api/setup.sql` in the Supabase SQL Editor. Create a private Storage bucket named `staff-documents`. Do not make Aadhaar documents public.

2. **Configure environment variables.** Add these to the Vercel project for Production (and Preview only if needed):

   - `SUPABASE_URL`
   - `SUPABASE_SECRET_KEY` (server-side only; never expose it in the React app)
   - `SUPABASE_BUCKET`: `staff-documents`
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD`: the admin sign-in
   - `SESSION_SECRET`: a long, random secret

   Do not commit these secrets to GitHub or include them in frontend code. The backend secret key bypasses RLS, so the FastAPI admin checks must remain in place.

3. **Deploy the project.** Push this folder to a GitHub repository, import it from the Vercel dashboard, and select the FastAPI framework preset if Vercel does not detect it automatically. Keep the project root as the root directory. `vercel.json` runs `npm ci --include=dev && npm run build` to install frontend dependencies and build the React app; `app.py` exposes FastAPI, which serves the built app from `dist`.

4. **Verify the deployment.** Open `/api/health`, then sign in and test listing, adding, editing, and deleting with non-sensitive sample data. Confirm private document previews require admin sign-in. Do not use real Aadhaar files until access, retention, and privacy controls have been reviewed.

Existing MariaDB records and local uploads are not transferred automatically. Migrate the records separately and re-upload needed documents to the private bucket before relying on them in production.
For Vercel Hobby deployments, push commits using the GitHub account connected to this project.
