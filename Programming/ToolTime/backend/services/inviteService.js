import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '../adminFirebase.js';

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function inviteSecret() {
  const secret = process.env.INVITE_HMAC_SECRET;
  if (!secret || secret.length < 32) throw new Error('INVITE_HMAC_SECRET must contain at least 32 characters');
  return secret;
}

function hmac(value) {
  return crypto.createHmac('sha256', inviteSecret()).update(value).digest('hex');
}

function payloadKey() {
  return crypto.createHash('sha256').update(`invite-payload:${inviteSecret()}`).digest();
}

export function encryptInvitePayload({ shortCode, qrToken }) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', payloadKey(), iv);
  const plaintext = JSON.stringify({ shortCode, qrToken });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptInvitePayload(token) {
  if (typeof token !== 'string' || !token.startsWith('v1:')) return null;
  const parts = token.split(':');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const encrypted = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', payloadKey(), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext);
    if (!parsed?.shortCode || !parsed?.qrToken) return null;
    return { shortCode: String(parsed.shortCode), qrToken: String(parsed.qrToken) };
  } catch {
    return null;
  }
}

function randomCode() {
  const bytes = crypto.randomBytes(6);
  return Array.from(bytes, value => CODE_ALPHABET[value % CODE_ALPHABET.length]).join('');
}

function normalizeCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export async function inspectWebInvite({ code, qrToken, email, tenantSlug }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const normalizedCode = normalizeCode(code);
  if (!qrToken && (!normalizedEmail || normalizedCode.length !== 6)) return null;
  const isQr = Boolean(qrToken);
  const lookupHash = hmac(isQr ? `qr:${qrToken}` : `short:${normalizedCode}`);
  const indexCollection = isQr ? 'inviteQrIndex' : 'inviteCodeIndex';
  const indexSnap = await adminDb.doc(`${indexCollection}/${lookupHash}`).get();
  if (!indexSnap.exists) return null;
  const { tenantId, inviteId, generation } = indexSnap.data();
  const [tenantSnap, inviteSnap] = await Promise.all([
    adminDb.doc(`tenants/${tenantId}`).get(),
    adminDb.doc(`tenants/${tenantId}/invites/${inviteId}`).get(),
  ]);
  const invite = inviteSnap.data();
  if (tenantSlug && String(tenantSlug).toLowerCase() !== String(tenantSnap.get('publicSlug') || tenantSnap.get('slug') || tenantId).toLowerCase()) return null;
  if (!tenantSnap.exists || tenantSnap.get('status') !== 'active' || !inviteSnap.exists
    || invite.status !== 'pending' || invite.generation !== generation
    || invite.expiresAt.toDate() <= new Date() || invite.role === 'monteur'
    || (normalizedEmail && invite.emailNormalized !== normalizedEmail)) return null;
  try {
    await adminAuth.getUserByEmail(invite.emailNormalized);
    return { accountExists: true, email: invite.emailNormalized };
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
    return { accountExists: false, email: invite.emailNormalized };
  }
}

export function formatShortCode(code) {
  return `${code.slice(0, 2)}-${code.slice(2)}`;
}

export async function createInvite({ tenantId, actorUid, input }) {
  const inviteRef = adminDb.collection(`tenants/${tenantId}/invites`).doc();
  const shortCode = randomCode();
  const qrToken = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  const generation = 1;
  const lookupHash = hmac(`short:${shortCode}`);

  const assignedProjectIds = Array.isArray(input.assignedProjectIds)
    ? input.assignedProjectIds
    : (input.projectId ? [input.projectId] : []);

  let projectName = input.projectName || null;
  if (!projectName && assignedProjectIds[0]) {
    try {
      const pSnap = await adminDb.doc(`tenants/${tenantId}/projects/${assignedProjectIds[0]}`).get();
      if (pSnap.exists) projectName = pSnap.get('name') || null;
    } catch (_) {}
  }

  const formattedShortCode = formatShortCode(shortCode);

  const invite = {
    displayName: String(input.displayName || '').trim(),
    emailNormalized: input.email ? String(input.email).trim().toLowerCase() : null,
    role: input.role,
    defaultLanguage: input.defaultLanguage || 'de',
    assignedProjectIds,
    projectId: assignedProjectIds[0] || null,
    projectName,
    status: 'pending', generation, sendCount: 0,
    shortCodeHash: lookupHash,
    qrTokenHash: hmac(`qr:${qrToken}`),
    encryptedPayload: encryptInvitePayload({ shortCode: formattedShortCode, qrToken }),
    createdByUid: actorUid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    expiresAt,
  };

  const batch = adminDb.batch();
  batch.create(inviteRef, invite);
  batch.create(adminDb.doc(`inviteCodeIndex/${lookupHash}`), { tenantId, inviteId: inviteRef.id, generation });
  batch.create(adminDb.doc(`inviteQrIndex/${invite.qrTokenHash}`), { tenantId, inviteId: inviteRef.id, generation });
  await batch.commit();

  return { inviteId: inviteRef.id, shortCode: formattedShortCode, qrToken, expiresAt: expiresAt.toISOString() };
}

export async function cleanupRedeemedInvites(tenantId) {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  try {
    const invitesRef = adminDb.collection(`tenants/${tenantId}/invites`);
    const snap = await invitesRef.where('status', '==', 'redeemed').get();
    if (snap.empty) return 0;

    let deleted = 0;
    const batch = adminDb.batch();
    for (const doc of snap.docs) {
      const data = doc.data();
      const redeemedDate = data.redeemedAt?.toDate ? data.redeemedAt.toDate() : (data.updatedAt?.toDate ? data.updatedAt.toDate() : null);
      if (redeemedDate && redeemedDate < thirtyDaysAgo) {
        batch.delete(doc.ref);
        if (data.shortCodeHash) batch.delete(adminDb.doc(`inviteCodeIndex/${data.shortCodeHash}`));
        if (data.qrTokenHash) batch.delete(adminDb.doc(`inviteQrIndex/${data.qrTokenHash}`));
        deleted++;
      }
    }
    if (deleted > 0) {
      await batch.commit();
    }
    return deleted;
  } catch (err) {
    console.warn(`cleanupRedeemedInvites error for tenant ${tenantId}:`, err?.message || err);
    return 0;
  }
}

export async function cleanupAllRedeemedInvites() {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  try {
    const tenantsSnap = await adminDb.collection('tenants').get();
    let totalDeleted = 0;
    for (const tenantDoc of tenantsSnap.docs) {
      const deleted = await cleanupRedeemedInvites(tenantDoc.id);
      totalDeleted += deleted;
    }
    return totalDeleted;
  } catch (err) {
    console.warn('cleanupAllRedeemedInvites error:', err?.message || err);
    return 0;
  }
}

export async function redeemInvite({ code, qrToken, installationId, password, webUid, tenantSlug }) {
  const normalized = normalizeCode(code);
  const isQr = Boolean(qrToken);
  const lookupHash = isQr ? hmac(`qr:${qrToken}`) : hmac(`short:${normalized}`);
  const indexCollection = isQr ? 'inviteQrIndex' : 'inviteCodeIndex';
  const indexSnap = await adminDb.doc(`${indexCollection}/${lookupHash}`).get();
  if (!indexSnap.exists) return null;

  const { tenantId, inviteId, generation } = indexSnap.data();
  const inviteRef = adminDb.doc(`tenants/${tenantId}/invites/${inviteId}`);
  if (tenantSlug) {
    const tenant = await adminDb.doc(`tenants/${tenantId}`).get();
    if (String(tenantSlug).toLowerCase() !== String(tenant.get('publicSlug') || tenant.get('slug') || tenantId).toLowerCase()) return null;
  }
  if (webUid && (await adminDb.doc(`tenants/${tenantId}`).get()).get('status') !== 'active') return null;
  const webUser = webUid ? await adminAuth.getUser(webUid) : null;
  const reservationId = crypto.randomUUID();
  let inviteData;

  await adminDb.runTransaction(async tx => {
    const snap = await tx.get(inviteRef);
    const invite = snap.data();
    if (!snap.exists || invite.status !== 'pending' || invite.generation !== generation || invite.expiresAt.toDate() <= new Date()) {
      throw Object.assign(new Error('INVITE_INVALID'), { publicCode: 'INVITE_INVALID' });
    }
    if (webUid && (!invite.emailNormalized || invite.role === 'monteur')) throw Object.assign(new Error('INVITE_INVALID'), { publicCode: 'INVITE_INVALID' });
    if (webUser && webUser.email?.toLowerCase() !== invite.emailNormalized) throw Object.assign(new Error('INVITE_EMAIL_MISMATCH'), { publicCode: 'INVITE_EMAIL_MISMATCH' });
    inviteData = invite;
    tx.update(inviteRef, { status: 'redeeming', reservationId, ...(installationId ? { installationId } : {}), updatedAt: FieldValue.serverTimestamp() });
  });

  try {
    let user;
    if (webUid) {
      user = webUser;
    } else if (inviteData.emailNormalized) {
      try { user = await adminAuth.getUserByEmail(inviteData.emailNormalized); }
      catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
        user = await adminAuth.createUser({ email: inviteData.emailNormalized, displayName: inviteData.displayName, emailVerified: false });
      }
    } else {
      const deterministicUid = `invite_${inviteId}`;
      try { user = await adminAuth.getUser(deterministicUid); }
      catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
        user = await adminAuth.createUser({ uid: deterministicUid, displayName: inviteData.displayName });
      }
    }

    const memberRef = adminDb.doc(`tenants/${tenantId}/members/${user.uid}`);
    const deviceRef = installationId ? memberRef.collection('devices').doc(installationId) : null;
    const passwordHash = password ? crypto.createHash('sha256').update(`${password}:${user.uid}`).digest('hex') : null;
    const batch = adminDb.batch();
    batch.set(adminDb.doc(`users/${user.uid}`), {
      email: inviteData.emailNormalized || null,
      displayName: inviteData.displayName,
      defaultLanguage: inviteData.defaultLanguage || 'de',
      tenantIds: FieldValue.arrayUnion(tenantId),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    batch.set(memberRef, {
      displayName: inviteData.displayName, email: inviteData.emailNormalized, role: inviteData.role,
      defaultLanguage: inviteData.defaultLanguage, assignedProjectIds: inviteData.assignedProjectIds,
      status: 'active',
      ...(passwordHash ? { passwordHash } : {}),
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    if (deviceRef) batch.set(deviceRef, { status: 'active', activatedAt: FieldValue.serverTimestamp(), lastSeenAt: FieldValue.serverTimestamp() });
    batch.update(inviteRef, { status: 'redeemed', redeemedAt: FieldValue.serverTimestamp(), redeemedByUid: user.uid, encryptedPayload: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
    batch.delete(adminDb.doc(`inviteCodeIndex/${inviteData.shortCodeHash}`));
    batch.delete(adminDb.doc(`inviteQrIndex/${inviteData.qrTokenHash}`));
    await batch.commit();

    return webUid ? { tenantId } : { customToken: await adminAuth.createCustomToken(user.uid), tenantId, requiresLocalPinSetup: true };
  } catch (error) {
    await inviteRef.update({ status: 'pending', reservationId: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }).catch(() => {});
    throw error;
  }
}

export async function loginMonteur({ tenantId, monteurId, password }) {
  if (!tenantId || !monteurId || !password) return null;
  const memberRef = adminDb.doc(`tenants/${tenantId}/members/${monteurId}`);
  const snap = await memberRef.get();
  if (!snap.exists || snap.get('status') !== 'active') {
    const error = new Error('MEMBER_NOT_FOUND');
    error.publicCode = 'MEMBER_NOT_FOUND';
    throw error;
  }
  const memberData = snap.data();
  const expectedHash = memberData.passwordHash;
  if (!expectedHash) {
    const error = new Error('PASSWORD_NOT_SET');
    error.publicCode = 'PASSWORD_NOT_SET';
    throw error;
  }
  const inputHash = crypto.createHash('sha256').update(`${password}:${monteurId}`).digest('hex');
  if (inputHash !== expectedHash) {
    const error = new Error('INVALID_PASSWORD');
    error.publicCode = 'INVALID_PASSWORD';
    throw error;
  }
  const customToken = await adminAuth.createCustomToken(monteurId);
  return {
    success: true,
    customToken,
    tenantId,
    monteur: {
      id: monteurId,
      name: memberData.displayName || 'Monteur',
      email: memberData.email || '',
      role: memberData.role || 'monteur',
      defaultLanguage: memberData.defaultLanguage || 'de',
      assignedProjectIds: memberData.assignedProjectIds || [],
      tenantId,
    },
  };
}
