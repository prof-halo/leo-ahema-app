# Leo-Ahema business app

Finance recording and attendance for LeoPrints, LeoNet Wifi and Ahema Aqua.

- Web app (PWA): React + Vite, hosted on Netlify. `npm run build` → `dist/`.
- Backend: Supabase (Postgres with row-level security, RPC functions, Edge Function `admin-users`).
- Android staff app: Capacitor 7 with a native geofence plugin (`android/app/src/main/java/app/leoahema/staff/`).
  Built by GitHub Actions (`.github/workflows/android.yml`); download the APK from the run's artifacts.

Settings come from environment variables (see `.env.example`). Only the Supabase URL and the
publishable key are used in the app; no secret keys are stored in this repository.
