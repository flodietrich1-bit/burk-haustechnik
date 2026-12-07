import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import {
  processAndStorePlan,
  convertCadToPdf,
  detectLevelFromFilename,
  generatePlanName,
  PLAN_LEVELS
} from './cadConverterService.js';
import {
  getViewerToken,
  getManifest,
  uploadAndTranslateDwg
} from './apsService.js';
import { generateAufmassPdf } from './aufmassPdfService.js';
import { tenantRouter } from './routes/tenantRoutes.js';
import { publicInviteRouter } from './routes/publicInviteRoutes.js';
import { publicBrandingRouter } from './routes/publicBrandingRoutes.js';
import { publicAppIconsRouter } from './routes/publicAppIconsRoutes.js';
import { publicContactRouter } from './routes/publicContactRoutes.js';
import { cleanupAllRedeemedInvites } from './services/inviteService.js';
import { authenticateFirebaseUser, requireTenantRole } from './middleware/auth.js';

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3001;

// CORS setup to allow admin-web (localhost:5173 / localhost:8080)
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173,http://localhost:8080').split(',').map(origin => origin.trim());
app.use(cors({
  origin(origin, callback) {
    const localDevOrigin = process.env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(origin || '');
    if (!origin || allowedOrigins.includes(origin) || localDevOrigin) return callback(null, true);
    callback(new Error('Origin not allowed'));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
}));

app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ extended: true, limit: '100mb' }));
app.use('/api/tenants', tenantRouter);
app.use('/api/public/invites', publicInviteRouter);
app.use('/api/public/branding', publicBrandingRouter);
app.use('/api/public/app-icons', publicAppIconsRouter);
app.use('/api/public/contact', publicContactRouter);

// Multer in-memory storage for high-speed streaming
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 } // 100 MB max
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'ToolTime CAD Backend Engine',
    timestamp: new Date().toISOString()
  });
});

// Automated Invite Cleanup Endpoint (Cronjob / Cloud Scheduler trigger)
app.post('/api/cron/cleanup-invites', async (req, res) => {
  try {
    const cleaned = await cleanupAllRedeemedInvites();
    res.json({ status: 'ok', cleanedCount: cleaned, timestamp: new Date().toISOString() });
  } catch (err) {
    console.error('Cron cleanup-invites error:', err?.message || err);
    res.status(500).json({ error: err?.message || 'CLEANUP_FAILED' });
  }
});

// 24h periodic background invite cleanup
setInterval(async () => {
  try {
    const count = await cleanupAllRedeemedInvites();
    if (count > 0) console.log(`[CLEANUP] Deleted ${count} redeemed invitations older than 30 days.`);
  } catch (err) {
    console.error('[CLEANUP] Periodic invite cleanup error:', err?.message || err);
  }
}, 24 * 60 * 60 * 1000);

/**
 * 0. Endpoint: Autodesk Platform Services (APS) Viewer Token
 * GET /api/aps/token
 */
app.get('/api/aps/token', async (req, res) => {
  try {
    const tokenData = await getViewerToken();
    res.json(tokenData);
  } catch (err) {
    console.error('Error fetching APS token:', err.message);
    res.status(500).json({ error: err.message || 'Failed to get APS token' });
  }
});

/**
 * Endpoint: Get APS Manifest for a URN
 * GET /api/aps/manifest/:urn
 */
app.get('/api/aps/manifest/:urn', async (req, res) => {
  try {
    const manifest = await getManifest(req.params.urn);
    res.json(manifest);
  } catch (err) {
    console.error('Error fetching APS manifest:', err.message);
    res.status(500).json({ error: err.message || 'Failed to get manifest' });
  }
});

/**
 * 1. Endpoint: Convert CAD directly to vector PDF (Preview / Download)
 * POST /api/convert-cad
 */
app.post('/api/convert-cad', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const fileName = req.file.originalname || 'plan.dwg';
    const floor = req.body.floor || detectLevelFromFilename(fileName);
    const projectName = req.body.projectName || 'Bauvorhaben';
    const planName = req.body.planName || generatePlanName(fileName, floor);

    const pdfBuffer = await convertCadToPdf({
      inputBuffer: req.file.buffer,
      fileName,
      floor,
      projectName,
      planName
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(fileName, path.extname(fileName))}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Error in /api/convert-cad:', err);
    res.status(500).json({ error: err.message || 'CAD conversion failed' });
  }
});

/**
 * 1b. Endpoint: Generate Aufmaß DIN A4 PDF binary
 * POST /api/aufmass-pdf
 */
app.post('/api/aufmass-pdf', async (req, res) => {
  try {
    const aufmass = req.body;
    if (!aufmass || !aufmass.aufmassNumber) {
      return res.status(400).json({ error: 'Aufmass data is required' });
    }
    const pdfBuffer = await generateAufmassPdf(aufmass);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Aufmass_${aufmass.aufmassNumber}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Error in /api/aufmass-pdf:', err);
    res.status(500).json({ error: err.message || 'PDF generation failed' });
  }
});

/**
 * 2. Endpoint: Convert CAD and start optional APS translation for a tenant project.
 * The authenticated browser stores the plan in tenant Firestore and Storage.
 */
app.post('/api/tenants/:tenantId/projects/:projectId/plans/upload-and-convert', authenticateFirebaseUser, requireTenantRole('admin', 'bauleiter'), upload.single('file'), async (req, res) => {
  try {
    const { projectId } = req.params;
    if (!projectId) {
      return res.status(400).json({ error: 'projectId is required' });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const fileName = req.file.originalname || 'plan.dwg';
    const planId = req.body.planId || `plan_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const floorOverride = req.body.floor && PLAN_LEVELS.includes(req.body.floor) ? req.body.floor : null;
    const nameOverride = req.body.name ? req.body.name.trim() : null;
    const projectName = req.body.projectName ? req.body.projectName.trim() : 'Bauvorhaben';

    console.log(`[CAD Backend] Processing plan ${planId} (${fileName}) for project ${projectId}...`);

    const result = await processAndStorePlan({
      projectId,
      planId,
      fileBuffer: req.file.buffer,
      fileName,
      floorOverride,
      nameOverride,
      projectName
    });

    res.json({
      success: true,
      plan: result.plan
    });
  } catch (err) {
    console.error('Error in /api/projects/:projectId/plans/upload-and-convert:', err);
    res.status(500).json({
      error: err.message || 'Plan processing failed',
      planId: req.body?.planId,
      status: 'error'
    });
  }
});

// Auto-start server if executed directly
if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 ToolTime CAD Backend Server running on http://0.0.0.0:${PORT}`);
  });
}

export default app;
