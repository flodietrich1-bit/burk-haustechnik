import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInvitationArtifacts, prepareInvitationDelivery } from '../services/invitationDeliveryService.js';
import { encryptInvitePayload, decryptInvitePayload } from '../services/inviteService.js';

test('invitation includes branded link and generated PDF in the outgoing email', async () => {
  let outgoing;
  const invitation = await prepareInvitationDelivery({
    tenantName: 'Burk Haustechnik', tenantSlug: 'burk', webBaseUrl: 'http://localhost:5173',
    displayName: 'Anna Beispiel', email: 'anna@example.com', role: 'admin', invitedByName: 'P12 Aufmaß',
    shortCode: 'AB-C234', qrToken: 'sample-token', inviteId: 'test-invite',
  }, {
    sendEmailImpl: async message => { outgoing = message; return { sent: true }; },
  });
  assert.equal(invitation.emailSent, true);
  assert.equal(invitation.webInviteUrl, 'http://localhost:5173/BURK/invite?token=sample-token&Firma=BURK');
  assert.match(outgoing.text, /http:\/\/localhost:5173\/BURK\/invite\?token=sample-token&Firma=BURK/);
  assert.match(outgoing.text, /Du wurdest von P12 Aufmaß als Administrator/);
  assert.doesNotMatch(outgoing.text, /AB-C234/);
  assert.match(outgoing.html, /Aktivierung/);
  assert.equal(outgoing.idempotencyKey, 'invitation-test-invite');
  assert.equal(outgoing.attachments[0].filename, 'P12-Aufmass-Einladung.pdf');
  assert.equal(outgoing.attachments[0].content.subarray(0, 4).toString(), '%PDF');
  assert.equal(invitation.pdfBase64, outgoing.attachments[0].content.toString('base64'));
});

test('installer invitation includes the activation code and company inviter', async () => {
  let outgoing;
  await prepareInvitationDelivery({
    tenantName: 'Burk Haustechnik', tenantSlug: 'burk', webBaseUrl: 'http://localhost:5173',
    displayName: 'Max Monteur', email: 'max@example.com', role: 'monteur', invitedByName: 'Florian Burk',
    shortCode: 'AB-C234', qrToken: 'sample-token', inviteId: 'installer-invite',
  }, { sendEmailImpl: async message => { outgoing = message; return { sent: true }; } });
  assert.match(outgoing.text, /Du wurdest von Burk Haustechnik als Monteur zu P12 Aufmaß eingeladen\./);
  assert.match(outgoing.text, /Erfolgreiches Aufmessen,\nDein P12 Aufmaßteam/);
  assert.match(outgoing.html, /Erfolgreiches Aufmessen,<br>Dein P12 Aufmaßteam/);
  assert.match(outgoing.text, /AB-C234/);
});

test('failed email leaves invitation details available for manual delivery', async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    const invitation = await prepareInvitationDelivery({
      tenantName: 'Burk Haustechnik', tenantSlug: 'burk', webBaseUrl: 'http://localhost:5173',
      displayName: 'Anna Beispiel', email: 'anna@example.com', role: 'admin',
      shortCode: 'AB-C234', qrToken: 'sample-token', inviteId: 'test-invite',
    }, {
      sendEmailImpl: async () => { throw new Error('RESEND_HTTP_403'); },
    });
    assert.equal(invitation.emailSent, false);
    assert.equal(invitation.emailError, 'SEND_FAILED');
    assert.ok(invitation.pdfBase64);
    assert.ok(invitation.webInviteUrl);
  } finally {
    console.error = originalError;
  }
});

test('buildInvitationArtifacts generates QR code and PDF without sending email', async () => {
  const artifacts = await buildInvitationArtifacts({
    tenantName: 'Burk Haustechnik',
    tenantSlug: 'burk',
    webBaseUrl: 'http://localhost:5173',
    displayName: 'Apple Tester',
    role: 'monteur',
    shortCode: 'AB-C234',
    qrToken: 'sample-token',
  });
  assert.ok(artifacts.qrDataUrl.startsWith('data:image/png;base64,'));
  assert.equal(artifacts.webInviteUrl, null);
  assert.equal(artifacts.pdf.subarray(0, 4).toString(), '%PDF');
  assert.equal(artifacts.pdfBase64, artifacts.pdf.toString('base64'));
});

test('encryptInvitePayload and decryptInvitePayload round-trip and reject tampering', () => {
  const previous = process.env.INVITE_HMAC_SECRET;
  process.env.INVITE_HMAC_SECRET = 'test-secret-with-more-than-thirty-two-characters';
  try {
    const encrypted = encryptInvitePayload({ shortCode: 'AB-C234', qrToken: 'qr-token-123' });
    assert.ok(encrypted.startsWith('v1:'));
    assert.deepEqual(decryptInvitePayload(encrypted), { shortCode: 'AB-C234', qrToken: 'qr-token-123' });
    assert.equal(decryptInvitePayload(`${encrypted}tampered`), null);
    assert.equal(decryptInvitePayload(null), null);
  } finally {
    if (previous === undefined) delete process.env.INVITE_HMAC_SECRET;
    else process.env.INVITE_HMAC_SECRET = previous;
  }
});
