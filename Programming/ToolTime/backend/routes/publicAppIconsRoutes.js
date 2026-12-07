import { Router } from 'express';
import { adminDb, adminStorage } from '../adminFirebase.js';

export const publicAppIconsRouter = Router();

const HEX_COLOR_RE = /^#[0-9A-F]{6}$/i;

function resolveAppIconUrl(req, tenantId, rawUrl) {
  const value = String(rawUrl || '').trim();
  if (/^https?:\/\//i.test(value)) return value;
  return `${req.protocol}://${req.get('host')}/api/public/app-icons/${encodeURIComponent(tenantId)}/icon.png`;
}

publicAppIconsRouter.get('/', async (req, res) => {
  try {
    const snap = await adminDb.collection('tenants').where('status', '==', 'active').get();
    const icons = snap.docs
      .filter(doc => typeof doc.get('appIconUrl') === 'string' && doc.get('appIconUrl').trim().length > 0)
      .map(doc => {
        const bg = String(doc.get('appIconBackgroundColor') || '').trim();
        return {
          tenantId: doc.id,
          appIconUrl: resolveAppIconUrl(req, doc.id, doc.get('appIconUrl')),
          backgroundColor: HEX_COLOR_RE.test(bg) ? bg.toUpperCase() : '#FFFFFF',
        };
      });
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ icons });
  } catch (err) {
    console.error('Error fetching public app icons:', err?.message || err);
    res.status(500).json({ code: 'APP_ICONS_FETCH_FAILED' });
  }
});

publicAppIconsRouter.get('/:tenantId/icon.png', async (req, res) => {
  const tenantId = String(req.params.tenantId || '').trim();
  if (!tenantId || tenantId.includes('/') || tenantId.includes('..')) {
    return res.status(400).end();
  }
  try {
    const tenant = await adminDb.doc(`tenants/${tenantId}`).get();
    if (!tenant.exists || tenant.get('status') !== 'active') return res.status(404).end();
    const path = tenant.get('appIconPath') || `tenants/${tenant.id}/branding/app-icon.png`;
    if (!String(path).startsWith(`tenants/${tenant.id}/branding/`)) return res.status(404).end();
    const file = adminStorage.bucket().file(path);
    const [metadata] = await file.getMetadata();
    if (metadata.contentType !== 'image/png') return res.status(415).end();
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=300');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    file.createReadStream().on('error', () => {
      if (!res.headersSent) res.status(404);
      res.end();
    }).pipe(res);
  } catch {
    res.status(404).end();
  }
});
