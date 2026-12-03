# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.

# Hinjawadi_Grampanchayat_MyRoad_India
MyRoad India – A Digital Road &amp; Public Infrastructure Complaint Management System for Hinjawadi Gram Panchayat, enabling citizens to report, track, and manage road and public infrastructure issues efficiently.

## Web push notifications

Authenticated citizens, staff, verifiers, and administrators can enroll each browser/device independently. A subscription in Edge does not enroll Chrome, even on the same computer. Open the same site origin in each browser, sign in, and choose **Enable notifications** when prompted. Notifications are sent to enrolled devices when complaint events are recorded; email is not used. Push delivery requires the browser to support Firebase web messaging, service workers, and notifications, and the site must be served over HTTPS (localhost is allowed for development). Some mobile browsers require the site to be installed as a PWA.

Complaint creation and updates send a generic push alert to all enrolled account devices. Detailed in-app notifications remain scoped to administrators, the complainant, and assigned staff/verifiers.

Configure these values without committing secrets:

- Frontend: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, and `VITE_FIREBASE_VAPID_KEY`.
- Frontend API base URL: set `VITE_API_BASE_URL=https://backendhinjawadi.myroadindia.com/api` in `frontend/.env` for local builds and in the hosting project's build environment for production. Git ignores `.env`. If developing against the local backend, set `VITE_API_BASE_URL=http://localhost:3200/api` in `frontend/.env.development.local`. Restart Vite or rebuild after changing the URL.
- Backend: `JWT_SECRET`, `FIREBASE_SERVICE_ACCOUNT_PATH` (defaults to `backend/config/serviceAccountKey.json` when started from the backend directory), `FRONTEND_ORIGINS` (comma-separated frontend origins allowed by CORS), and `PENDING_COMPLAINT_ALERT_DAYS` (defaults to 7).

Keep the Firebase service-account JSON out of source control. The backend must be able to reach Firebase and MongoDB, and its CORS configuration must allow the deployed frontend origin. Login tokens expire after 30 days; users must sign in again after expiry.
