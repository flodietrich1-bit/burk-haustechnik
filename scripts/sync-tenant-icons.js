/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');

const API_URL =
  process.env.TENANT_ICONS_API_URL || 'https://p12-aufmass.de/api/public/app-icons';
const OUT_DIR = path.resolve(__dirname, '..', 'assets', 'tenant-icons');
const MANIFEST_PATH = path.join(OUT_DIR, 'manifest.json');

/**
 * Convert a tenantId (e.g. "burk-haustechnik") into a valid PascalCase icon name
 * matching src/services/appIconService.js (`TenantBurkHaustechnik`).
 */
function toTenantIconName(tenantId) {
  const clean = String(tenantId || '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('');
  return clean ? `Tenant${clean}` : '';
}

function resolveIconUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) return rawUrl;
  const origin = new URL(API_URL).origin;
  return `${origin}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  let payload;
  try {
    const res = await fetch(API_URL, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    payload = await res.json();
  } catch (err) {
    console.warn(
      `[sync-tenant-icons] Could not fetch ${API_URL} (${err.message}). Keeping existing manifest.`
    );
    if (!fs.existsSync(MANIFEST_PATH)) {
      fs.writeFileSync(MANIFEST_PATH, JSON.stringify({ generatedAt: null, icons: [] }, null, 2));
    }
    return;
  }

  const items = Array.isArray(payload) ? payload : Array.isArray(payload?.icons) ? payload.icons : [];
  const icons = [];

  for (const item of items) {
    const tenantId = item?.tenantId;
    const iconName = toTenantIconName(tenantId);
    const iconUrl = resolveIconUrl(item?.appIconUrl);
    if (!tenantId || !iconName || !iconUrl) continue;

    const bgColor = /^#[0-9a-f]{6}$/i.test(item?.backgroundColor || '')
      ? item.backgroundColor
      : '#FFFFFF';

    try {
      const imgRes = await fetch(iconUrl);
      if (!imgRes.ok) {
        console.warn(`[sync-tenant-icons] Skipping ${tenantId}: HTTP ${imgRes.status}`);
        continue;
      }
      const buffer = Buffer.from(await imgRes.arrayBuffer());
      if (buffer.length < 100) {
        console.warn(`[sync-tenant-icons] Skipping ${tenantId}: empty/invalid image`);
        continue;
      }

      const fileName = `${iconName}.png`;
      const filePath = path.join(OUT_DIR, fileName);
      fs.writeFileSync(filePath, buffer);

      const relPath = `./assets/tenant-icons/${fileName}`;
      icons.push({
        tenantId,
        name: iconName,
        ios: relPath,
        android: {
          foregroundImage: relPath,
          backgroundColor: bgColor,
        },
      });
      console.log(`[sync-tenant-icons] Synced ${tenantId} -> ${iconName}`);
    } catch (err) {
      console.warn(`[sync-tenant-icons] Failed downloading icon for ${tenantId}: ${err.message}`);
    }
  }

  fs.writeFileSync(
    MANIFEST_PATH,
    JSON.stringify({ generatedAt: new Date().toISOString(), icons }, null, 2)
  );
  console.log(`[sync-tenant-icons] Done. ${icons.length} tenant icon(s) configured.`);
}

main().catch((err) => {
  console.warn('[sync-tenant-icons] Unexpected error:', err);
});
