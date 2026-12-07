# ToolTime / P12 Aufmaß – Handover

## Repository & Deployment
- **GitHub Repository:** https://github.com/flodietrich1-bit/burk-haustechnik
- **Standard-Branch:** `main`
- **Lokaler Git-Root:** `/home/oem` (Unterverzeichnis `Programming/ToolTime`, Befehle mit `git -C /home/oem ...` ausführen)
- **Web-Admin-Version:** `v46` (`admin-web/src/version.ts`)

---

## Last Updated

### 2026-12-07
- **Ziel / Anlass:** Unterstützung für dynamische Alternate App Icons (`expo-alternate-app-icons` in TTApp) im Root-Admin-Panel und Backend ergänzt sowie GitHub-Remote dokumentiert.
- **Änderungen:**
  - `admin-web/src/utils/appIcon.ts`: PNG-Validierung (`image/png`, 1:1, mind. 512×512 px, Hinweis 1024×1024 px) und Firebase Storage Upload (`tenants/{tenantId}/branding/app-icon.png`).
  - `admin-web/src/pages/TenantAdminPage.tsx` & `admin-web/src/pages/TenantDetailPage.tsx`: Zweiter Upload-Button „App-Icon (Homescreen)“ inkl. Hinweistext, optionalem Farbfeld „Android Icon-Hintergrundfarbe“ (Standard `#FFFFFF`) sowie Speicherung von `appIconUrl`, `appIconPath` und `appIconBackgroundColor` am Mandanten-Dokument.
  - `backend/routes/publicAppIconsRoutes.js` & `backend/server.js`: Öffentlicher Endpoint `GET /api/public/app-icons` (plus Proxy-Route `GET /api/public/app-icons/:tenantId/icon.png`).
  - `backend/routes/tenantRoutes.js`: `POST /api/tenants` und `PATCH /api/tenants/:tenantId` um `appIconUrl`, `appIconPath` und `appIconBackgroundColor` erweitert.
  - `admin-web/src/version.ts`: Version von `v45` auf `v46` erhöht.
- **Verifikation:** `admin-web` (`npm run lint` mit 0 Fehlern, `npm run build` erfolgreich), `backend` (`node --check` auf geänderten Dateien fehlerfrei).
