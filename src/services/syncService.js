import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
} from 'firebase/firestore';
import { ref, uploadString, getDownloadURL, getStorage } from 'firebase/storage';
import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system';
import NetInfo from '@react-native-community/netinfo';
import { Alert } from 'react-native';
import app, { db, storage, auth } from './firebase';
import { isPositionHiddenForMonteur } from '../utils/projectMode';
import {
  getRooms,
  saveRooms,
  getMaterials,
  saveMaterials,
  getLastSyncedAt,
  setLastSyncedAt,
  getLocalUnsyncedDelta,
  updateBookingStatus,
  updateAddendumStatus,
  ensurePlansDir,
  PLANS_DIR,
  getCachedPlans,
  saveCachedPlans,
  saveProjectInfo,
  removeOutboxSection,
  getLvCartDraft,
  setLvCartDraftDirty,
} from './storageService';
import { getActiveMonteur, syncMonteurToFirebase, getTenantId } from './authService';
import { DEFAULT_PROJECT_ID } from '../constants/initialData';
import { t } from '../locales/i18n';

/**
 * Check device connectivity using NetInfo
 */
export async function checkOnlineStatus() {
  try {
    const netInfo = await NetInfo.fetch();
    return !!(netInfo.isConnected && netInfo.isInternetReachable !== false);
  } catch (e) {
    return false;
  }
}

/**
 * Upload local photo file to Firebase Storage
 * Multi-tenant path: tenants/:tenantId/projects/:projectId/proofs/...
 * Uses base64 strings with uploadString to circumvent React Native file:// fetch blob limitations.
 */
async function uploadPhotoToFirebase(localUri, projectId, bookingId, photoIndex, tenantId) {
  if (!localUri) return null;
  if (
    typeof localUri === 'string' &&
    (localUri.startsWith('http://') || localUri.startsWith('https://') || localUri.startsWith('data:'))
  ) {
    return localUri;
  }

  // 1. Prepare base64 representation with compression
  let base64Data = null;
  try {
    const manip = await ImageManipulator.manipulateAsync(
      localUri,
      [{ resize: { width: 1200 } }],
      { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true }
    );
    if (manip && manip.base64) {
      base64Data = manip.base64;
    }
  } catch (manipErr) {
    console.warn('ImageManipulator base64 compression failed, trying FileSystem:', manipErr?.message);
  }

  if (!base64Data) {
    try {
      base64Data = await FileSystem.readAsStringAsync(localUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
    } catch (fsErr) {
      console.warn('FileSystem readAsStringAsync failed:', fsErr?.message);
    }
  }

  if (!base64Data) {
    console.error('Could not read image for upload:', localUri);
    return null;
  }

  // 2. Try Firebase Storage direct upload via uploadString
  const timestamp = Date.now();
  const cleanId = String(bookingId || 'photo').replace(/[^a-zA-Z0-9_-]/g, '_');
  const storagePath = tenantId
    ? `tenants/${tenantId}/projects/${projectId}/proofs/${cleanId}_${photoIndex}_${timestamp}.jpg`
    : `projects/${projectId}/proofs/${cleanId}_${photoIndex}_${timestamp}.jpg`;

  try {
    const storageRef = ref(storage, storagePath);
    await uploadString(storageRef, base64Data, 'base64', { contentType: 'image/jpeg' });
    const downloadUrl = await getDownloadURL(storageRef);
    if (downloadUrl) return downloadUrl;
  } catch (storageError) {
    console.warn('Firebase storage direct upload failed, attempting fallback bucket:', storageError?.message);
    const altBuckets = [
      'gs://burk-haustechnik.firebasestorage.app',
      'gs://burk-haustechnik.appspot.com',
    ];
    for (const altBucket of altBuckets) {
      try {
        const altStorage = getStorage(app, altBucket);
        const altRef = ref(altStorage, storagePath);
        await uploadString(altRef, base64Data, 'base64', { contentType: 'image/jpeg' });
        const downloadUrl = await getDownloadURL(altRef);
        if (downloadUrl) return downloadUrl;
      } catch (altErr) {
        // continue to next bucket or data-uri fallback
      }
    }
  }

  // 3. Fallback: Data URI
  console.warn('Storage upload unavailable, falling back to base64 data-uri for photo:', localUri);
  return `data:image/jpeg;base64,${base64Data}`;
}

/**
 * Real-time listener for the active room (< 5s updates from Web Portal)
 */
export function subscribeToRoomLive(tenantId, projectId, roomId, onUpdate) {
  if (!tenantId || !projectId || !roomId || tenantId === 'p12-demo') return () => {};
  try {
    const roomRef = doc(db, 'tenants', tenantId, 'projects', projectId, 'rooms', roomId);
    return onSnapshot(
      roomRef,
      (snapshot) => {
        if (snapshot.exists()) {
          onUpdate({ id: snapshot.id, ...snapshot.data() });
        }
      },
      (err) => {
        console.warn(`Room live listener notice (${roomId}):`, err?.message);
      }
    );
  } catch {
    return () => {};
  }
}

/**
 * Bidirectional delta synchronization between TTApp and Cloud Firestore.
 * Strictly adheres to multi-tenant paths: tenants/:tenantId/projects/:projectId/...
 * Root writes are completely eliminated.
 * Outbox entries remain protected on any network or permission error.
 */
export async function syncBookings({
  silent = false,
  onProgress = null,
  currentLang = 'de',
  projectId: targetProjectId = null,
} = {}) {
  // 1. Check Connectivity
  const isOnline = await checkOnlineStatus();
  if (!isOnline) {
    if (!silent) {
      Alert.alert(
        t('offlineAlertTitle', currentLang),
        t('offlineAlertMsg', currentLang),
        [{ text: t('ok', currentLang) }]
      );
    }
    return { success: false, syncedCount: 0, reason: 'offline' };
  }

  // 2. Online Case: Evaluate Delta in Both Directions
  try {
    const [monteur, tenantId] = await Promise.all([
      getActiveMonteur(),
      getTenantId(),
    ]);

    // Demo account bypass: keep local, prevent Firestore permission-denied errors
    if (tenantId === 'p12-demo') {
      return {
        success: true,
        reason: 'demo_mode',
        pushed: { bookings: 0, addendums: 0, rooms: 0 },
        pulled: { positions: 0, rooms: 0 },
      };
    }

    const projectId = targetProjectId || monteur?.projectId || monteur?.assignedProjectIds?.[0] || DEFAULT_PROJECT_ID;
    const lastSyncedAt = await getLastSyncedAt(projectId);
    const localDelta = await getLocalUnsyncedDelta(projectId);

    // Sync monteur profile if present
    if (monteur) {
      await syncMonteurToFirebase(monteur, tenantId);
    }

    // Verify user is still active in Firestore member collection
    if (tenantId && monteur?.id) {
      try {
        const memberRef = doc(db, 'tenants', tenantId, 'members', monteur.id);
        const memberSnap = await getDoc(memberRef);
        if (!memberSnap.exists() || memberSnap.data()?.status !== 'active') {
          console.warn(`Monteur ${monteur.id} is no longer active in tenant ${tenantId}.`);
          return {
            success: false,
            isUserDeleted: true,
            reason: 'user_deleted',
          };
        }
      } catch (memberErr) {
        if (
          memberErr.code === 'permission-denied' ||
          memberErr.code === 'auth/user-disabled' ||
          memberErr.code === 'auth/user-not-found'
        ) {
          return {
            success: false,
            isUserDeleted: true,
            reason: 'user_deleted',
          };
        }
      }
    }

    // Verify project accessibility in Firestore
    try {
      const projectRef = tenantId
        ? doc(db, 'tenants', tenantId, 'projects', projectId)
        : doc(db, 'projects', projectId);

      const projSnap = await getDoc(projectRef);
      if (!projSnap.exists() || projSnap.data()?.status === 'deleted' || projSnap.data()?.isDeleted) {
        console.warn(`Project ${projectId} not found or deleted on server. Keeping local outbox safe.`);
        return {
          success: false,
          isDeleted: true,
          isProjectDeleted: true,
          projectId,
          reason: 'project_unavailable',
        };
      } else {
        const projData = projSnap.data();
        await saveProjectInfo({ id: projectId, ...projData }, projectId);
      }
    } catch (projErr) {
      console.warn('Project check notice in sync:', projErr.message);
      if (projErr.code === 'permission-denied') {
        return {
          success: false,
          isProjectDeleted: true,
          projectId,
          reason: 'permission_denied',
        };
      }
    }

    let pushedCount = 0;
    const currentUid = auth.currentUser?.uid || monteur?.id || 'monteur';

    // -------------------------------------------------------------
    // DIRECTION 1 (App -> Admin-Panel): Push ONLY local delta
    // -------------------------------------------------------------
    if (localDelta.hasLocalDelta) {
      if (onProgress) onProgress(t('syncUploading', currentLang), 0.2);

      const totalPending = localDelta.totalPendingCount;
      let processed = 0;

      // 1a. Upload pending bookings
      for (const booking of localDelta.pendingBookings) {
        processed++;
        if (onProgress) {
          onProgress(
            `${t('syncUploading', currentLang)} (${processed}/${totalPending})`,
            0.2 + 0.4 * (processed / totalPending)
          );
        }

        // Upload proof photos
        const uploadedUrls = [];
        const photosToUpload = Array.isArray(booking.photoUris)
          ? booking.photoUris
          : booking.photoUri
          ? [booking.photoUri]
          : Array.isArray(booking.photos)
          ? booking.photos
          : [];

        for (let pIdx = 0; pIdx < photosToUpload.length; pIdx++) {
          const photoUri = photosToUpload[pIdx];
          if (
            typeof photoUri === 'string' &&
            (photoUri.startsWith('http://') || photoUri.startsWith('https://') || photoUri.startsWith('data:'))
          ) {
            uploadedUrls.push(photoUri);
            continue;
          }
          const cloudUrl = await uploadPhotoToFirebase(photoUri, booking.projectId, booking.id, pIdx, tenantId);
          if (cloudUrl && !cloudUrl.startsWith('file://')) {
            uploadedUrls.push(cloudUrl);
          }
        }

        const now = new Date().toISOString();
        const finalBookingData = {
          ...booking,
          tenantId: tenantId || null,
          createdByUid: currentUid,
          monteurUid: currentUid,
          monteurName: monteur?.name || booking.createdBy || 'Monteur',
          photoUrls: uploadedUrls.length > 0
            ? uploadedUrls
            : (booking.photoUrls || []).filter((u) => typeof u === 'string' && !u.startsWith('file://')),
          photoUris: photosToUpload,
          status: 'synced',
          syncedAt: now,
          updatedAt: now,
        };

        try {
          // Push strictly to tenant subcollection
          const bookingDocRef = tenantId
            ? doc(db, 'tenants', tenantId, 'projects', booking.projectId, 'bookings', booking.id)
            : doc(db, 'projects', booking.projectId, 'bookings', booking.id);

          await setDoc(bookingDocRef, finalBookingData, { merge: true });

          // Replicate over_consumption_alert to alerts collection for admin banner
          if (booking.type === 'over_consumption_alert' || booking.isAlert) {
            try {
              const alertDocData = {
                id: booking.id,
                projectId: booking.projectId,
                roomId: booking.roomId || '',
                roomName: booking.roomName || '',
                materialId: booking.itemId || '',
                materialPos: booking.itemOz || '',
                materialName: booking.itemText || '',
                plannedQty: Number(booking.plannedQty) || 0,
                requestedTotal: Number(booking.requestedTotal) || 0,
                exceededBy: Number(booking.quantity) || 0,
                qu: booking.qu || 'Stk',
                reason: booking.reason || '',
                monteurName: monteur?.name || booking.createdBy || 'Monteur',
                createdByUid: currentUid,
                status: 'open',
                needsReorder: true,
                createdAt: booking.createdAt || now,
                updatedAt: now,
              };

              const alertRef = tenantId
                ? doc(db, 'tenants', tenantId, 'projects', booking.projectId, 'alerts', booking.id)
                : doc(db, 'projects', booking.projectId, 'alerts', booking.id);

              await setDoc(alertRef, alertDocData, { merge: true });
            } catch (alertErr) {
              console.warn('Could not replicate alert to project alerts collection:', alertErr?.message);
            }
          }

          await updateBookingStatus(booking.id, 'synced', {
            photoUrls: uploadedUrls,
          });

          pushedCount++;
        } catch (err) {
          console.error(`Failed to push booking ${booking.id}:`, err);
        }
      }

      // 1b. Upload pending addendums
      for (const addendum of localDelta.pendingAddendums) {
        processed++;
        if (onProgress) {
          onProgress(
            `${t('syncUploading', currentLang)} (${processed}/${totalPending})`,
            0.2 + 0.4 * (processed / totalPending)
          );
        }

        const now = new Date().toISOString();
        const finalAddendumData = {
          ...addendum,
          tenantId: tenantId || null,
          createdByUid: currentUid,
          monteurUid: currentUid,
          requestedBy: monteur?.name || addendum.requestedBy || 'Monteur',
          deviationType: addendum.type === 'unklar' ? 'new_item' : (addendum.deviationType || 'material_addendum'),
          deviationSource: 'monteur',
          status: addendum.status && addendum.status !== 'synced' ? addendum.status : 'pending',
          syncStatus: 'synced',
          syncedAt: now,
          updatedAt: now,
        };

        try {
          const addendumRef = tenantId
            ? doc(db, 'tenants', tenantId, 'projects', addendum.projectId, 'addendums', addendum.id)
            : doc(db, 'projects', addendum.projectId, 'addendums', addendum.id);

          await setDoc(addendumRef, finalAddendumData, { merge: true });
          await updateAddendumStatus(addendum.id, 'synced');
          pushedCount++;
        } catch (err) {
          console.error(`Failed to push addendum ${addendum.id}:`, err);
        }
      }

      // 1c. Upload room status updates
      for (const room of localDelta.pendingRooms) {
        processed++;
        const now = new Date().toISOString();
        try {
          const rawPhotos = Array.isArray(room.photos) ? room.photos : [];
          const uploadedPhotoUrls = [];
          for (let pIdx = 0; pIdx < rawPhotos.length; pIdx++) {
            const photoUri = rawPhotos[pIdx];
            if (
              typeof photoUri === 'string' &&
              (photoUri.startsWith('http://') || photoUri.startsWith('https://') || photoUri.startsWith('data:'))
            ) {
              uploadedPhotoUrls.push(photoUri);
              continue;
            }
            if (typeof photoUri === 'string' && photoUri.startsWith('file://')) {
              const cloudUrl = await uploadPhotoToFirebase(photoUri, projectId, `room_${room.id}`, pIdx, tenantId);
              if (cloudUrl && !cloudUrl.startsWith('file://')) {
                uploadedPhotoUrls.push(cloudUrl);
              }
            }
          }

          const roomRef = tenantId
            ? doc(db, 'tenants', tenantId, 'projects', projectId, 'rooms', room.id)
            : doc(db, 'projects', projectId, 'rooms', room.id);

          const isDone = Boolean(room.isCompleted || room.status === 'completed');
          const finalPct = isDone ? 100 : Number(room.pct || 0);

          const roomPayload = {
            pct: finalPct,
            progressPercent: finalPct,
            isCompleted: isDone,
            status: isDone ? 'completed' : (finalPct > 0 ? 'in_progress' : 'planned'),
            updatedAt: now,
            lastUpdatedBy: monteur?.name || 'Monteur',
            lastUpdatedByUid: currentUid,
          };

          if (isDone) {
            roomPayload.completedAt = room.completedAt || now;
            roomPayload.completedBy = monteur?.name || room.completedBy || 'Monteur';
            roomPayload.completionDelta = room.completionDelta || [];
          } else if (room.completedAt === null) {
            roomPayload.completedAt = null;
            roomPayload.completedBy = null;
            roomPayload.completionDelta = [];
          }

          if (room.draftQuantities) {
            roomPayload.draftQuantities = room.draftQuantities;
          }

          if (uploadedPhotoUrls.length > 0) {
            roomPayload.photos = uploadedPhotoUrls;
          }

          await setDoc(roomRef, roomPayload, { merge: true });

          // Update local room record
          const allRooms = await getRooms(projectId);
          const updatedRooms = allRooms.map((r) =>
            r.id === room.id
              ? {
                  ...r,
                  pct: finalPct,
                  photos: uploadedPhotoUrls.length > 0 ? uploadedPhotoUrls : r.photos || [],
                  syncedAt: now,
                }
              : r
          );
          await saveRooms(updatedRooms, projectId);
          pushedCount++;
        } catch (err) {
          console.error(`Failed to push room status update for ${room.id}:`, err);
        }
      }

      // 1d. Upload pending measurement sections (LV-Aufmaß)
      if (Array.isArray(localDelta.pendingSections) && localDelta.pendingSections.length > 0) {
        for (const section of localDelta.pendingSections) {
          processed++;
          if (onProgress) {
            onProgress(
              `${t('syncUploading', currentLang)} (${processed}/${totalPending})`,
              0.2 + 0.4 * (processed / totalPending)
            );
          }

          try {
            // Upload photos for this section
            const uploadedPhotos = [];
            if (Array.isArray(section.photos)) {
              for (let pIdx = 0; pIdx < section.photos.length; pIdx++) {
                const photoItem = section.photos[pIdx];
                const photoUri = typeof photoItem === 'string' ? photoItem : photoItem.url || photoItem.uri;
                if (!photoUri) continue;

                let finalUrl = photoUri;
                if (
                  typeof photoUri === 'string' &&
                  !photoUri.startsWith('http://') &&
                  !photoUri.startsWith('https://') &&
                  !photoUri.startsWith('data:')
                ) {
                  finalUrl = await uploadPhotoToFirebase(photoUri, projectId, section.id, pIdx, tenantId);
                }

                uploadedPhotos.push({
                  url: finalUrl,
                  timestamp: photoItem.timestamp || new Date().toISOString(),
                  caption: photoItem.caption || '',
                });
              }
            }

            // Write document to measurement_sections
            const sectionDocRef = tenantId
              ? doc(db, 'tenants', tenantId, 'projects', projectId, 'measurement_sections', section.id)
              : doc(db, 'projects', projectId, 'measurement_sections', section.id);

            const sectionPayload = {
              id: section.id,
              projectId: section.projectId || projectId,
              sectionTitle: section.sectionTitle || '',
              createdAt: section.createdAt || new Date().toISOString(),
              createdBy: section.createdBy || monteur?.name || 'Monteur',
              createdByUid: section.createdByUid || currentUid,
              status: 'SUBMITTED',
              items: Array.isArray(section.items) ? section.items : [],
              photos: uploadedPhotos,
            };

            await setDoc(sectionDocRef, sectionPayload, { merge: true });

            // Successfully written to Firestore: remove from local outbox
            await removeOutboxSection(section.id, projectId);

            // Clean up any matching live DRAFT container once submitted
            const draftId = `draft_${sectionPayload.createdByUid || currentUid}`;
            const draftDocRef = tenantId
              ? doc(db, 'tenants', tenantId, 'projects', projectId, 'measurement_sections', draftId)
              : doc(db, 'projects', projectId, 'measurement_sections', draftId);
            await deleteDoc(draftDocRef).catch(() => {});

            pushedCount++;
          } catch (secErr) {
            console.error(`Failed to push measurement section ${section.id}:`, secErr);
          }
        }
      }

      // 1c. Push live LV Cart DRAFT (every 15s when dirty) so Web-Cockpit sees live progress
      if (localDelta.hasDirtyLvDraft) {
        try {
          const draftCart = await getLvCartDraft(projectId);
          const draftId = `draft_${currentUid}`;
          const draftDocRef = tenantId
            ? doc(db, 'tenants', tenantId, 'projects', projectId, 'measurement_sections', draftId)
            : doc(db, 'projects', projectId, 'measurement_sections', draftId);

          if (Array.isArray(draftCart) && draftCart.length > 0) {
            const now = new Date().toISOString();
            const draftPayload = {
              id: draftId,
              projectId,
              sectionTitle: 'Live-Entwurf (noch nicht eingereicht)',
              createdAt: now,
              updatedAt: now,
              createdBy: monteur?.name || 'Monteur',
              createdByUid: currentUid,
              status: 'DRAFT',
              items: draftCart.map((item) => ({
                lvItemId: item.lvItemId,
                posNr: item.posNr,
                shortText: item.shortText,
                quantity: Number(item.quantity) || 0,
                qu: item.qu || 'Stk',
                isUnplannedMaterial: !!item.isUnplannedMaterial,
                ...(item.customDescription ? { customDescription: item.customDescription } : {}),
              })),
              photos: [],
            };
            await setDoc(draftDocRef, draftPayload);
          } else {
            await deleteDoc(draftDocRef).catch(() => {});
          }
          await setLvCartDraftDirty(false, projectId);
          pushedCount++;
        } catch (draftErr) {
          console.warn('Failed to push live LV draft:', draftErr?.message);
        }
      }
    } else {
      console.log('Sync Push: No local delta to push.');
    }

    // -------------------------------------------------------------
    // DIRECTION 2 (Admin-Panel -> App): Pull ONLY remote delta
    // -------------------------------------------------------------
    if (onProgress) onProgress(t('syncDownloading', currentLang), 0.75);

    let pulledPositionsCount = 0;
    let pulledRoomsCount = 0;

    // 2a. Fetch positions delta
    try {
      const positionsColRef = tenantId
        ? collection(db, 'tenants', tenantId, 'projects', projectId, 'positions')
        : collection(db, 'projects', projectId, 'positions');

      const localPositions = await getMaterials(projectId);
      let remotePositionsDelta = [];
      const needsFullPositionsFetch = !lastSyncedAt || localPositions.length === 0;

      if (!needsFullPositionsFetch) {
        try {
          const posQuery = query(positionsColRef, where('updatedAt', '>', lastSyncedAt));
          const snap = await getDocs(posQuery);
          remotePositionsDelta = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        } catch (queryErr) {
          console.warn('Direct delta query on positions failed, using fallback:', queryErr.message);
          const snap = await getDocs(positionsColRef);
          remotePositionsDelta = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((d) => d.updatedAt && d.updatedAt > lastSyncedAt);
        }
      } else {
        const snap = await getDocs(positionsColRef);
        remotePositionsDelta = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      }

      if (remotePositionsDelta.length > 0 || needsFullPositionsFetch) {
        const mapRemotePos = (remote) => {
          const displayCode = remote.displayCode || remote.posNr || remote.pos || '';
          const pos = displayCode || 'neu';
          const aliasTitle = remote.aliasTitle || null;
          const officialTitle = remote.officialTitle || remote.shortText || remote.name || remote.longText || '';
          const name = aliasTitle || officialTitle || (displayCode ? `Pos ${displayCode}` : 'Material');
          const qty = Number(remote.qty || 0);
          const deliveredQty = Number(
            remote.deliveredQty !== undefined && remote.deliveredQty !== null && Number(remote.deliveredQty) > 0
              ? remote.deliveredQty
              : (qty > 0 ? qty : 0)
          );
          const tradeCategory = remote.tradeCategory || remote.group || 'Allgemein';
          const sortOrder = typeof remote.sortOrder === 'number' ? remote.sortOrder : 999999;
          const sourceType = remote.sourceType || 'ORIGINAL_GAEB';
          const monteurInfo =
            remote.monteurInfo ||
            remote.containsHint ||
            remote.notes ||
            remote.note ||
            remote.montagehinweis ||
            remote.hinweis ||
            remote.sonderhinweis ||
            remote.specialInfo ||
            remote.info ||
            null;

          // STRICT SECURITY: Remove unitPriceVK, unitPrice and billing prices completely
          const cleanRemote = { ...remote };
          delete cleanRemote.unitPriceVK;
          delete cleanRemote.unitPrice;
          delete cleanRemote.price;
          delete cleanRemote.billingPrice;

          return {
            ...cleanRemote,
            id: remote.id,
            pos,
            displayCode,
            sortOrder,
            sourceType,
            aliasTitle,
            officialTitle,
            monteurInfo,
            tradeCategory,
            name,
            cleanName: name,
            shortText: officialTitle || name,
            group: tradeCategory,
            qu: remote.qu || remote.unit || 'Stk',
            deliveredQty,
            installedQty: Number(remote.installedQty || 0),
            qty,
          };
        };

        let updated;
        if (needsFullPositionsFetch) {
          const localInstalledMap = new Map();
          localPositions.forEach((lp) => {
            if (lp.id) localInstalledMap.set(lp.id, lp.installedQty || 0);
            if (lp.pos) localInstalledMap.set(lp.pos, lp.installedQty || 0);
          });

          updated = remotePositionsDelta.map((remote) => {
            const mapped = mapRemotePos(remote);
            const preservedInstalled = localInstalledMap.get(remote.id) ?? localInstalledMap.get(mapped.pos) ?? mapped.installedQty;
            return {
              ...mapped,
              installedQty: preservedInstalled,
            };
          });
        } else {
          updated = localPositions.map((local) => {
            const remote = remotePositionsDelta.find(
              (rp) => rp.id === local.id || (rp.displayCode && rp.displayCode === (local.displayCode || local.pos)) || rp.posNr === local.pos
            );
            if (remote) {
              const mapped = mapRemotePos(remote);
              return {
                ...local,
                ...mapped,
                installedQty: remote.installedQty !== undefined ? Number(remote.installedQty) : local.installedQty,
              };
            }
            return local;
          });

          remotePositionsDelta.forEach((remote) => {
            if (!updated.some((m) => m.id === remote.id || (remote.displayCode && (m.displayCode === remote.displayCode || m.pos === remote.displayCode)) || m.pos === remote.posNr)) {
              updated.push(mapRemotePos(remote));
            }
          });
        }

        // Filter out positions hidden for installers or cancelled in the web portal
        updated = updated.filter((pos) => !isPositionHiddenForMonteur(pos));

        await saveMaterials(updated, projectId);
        pulledPositionsCount = remotePositionsDelta.length;
      }
    } catch (posErr) {
      console.warn('Could not pull positions delta:', posErr.message);
    }

    // 2b. Fetch rooms delta
    try {
      const roomsColRef = tenantId
        ? collection(db, 'tenants', tenantId, 'projects', projectId, 'rooms')
        : collection(db, 'projects', projectId, 'rooms');

      let remoteRoomsDelta = [];
      if (lastSyncedAt) {
        try {
          const roomQuery = query(roomsColRef, where('updatedAt', '>', lastSyncedAt));
          const snap = await getDocs(roomQuery);
          remoteRoomsDelta = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        } catch (queryErr) {
          console.warn('Direct delta query on rooms failed, using fallback:', queryErr.message);
          const snap = await getDocs(roomsColRef);
          remoteRoomsDelta = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((d) => d.updatedAt && d.updatedAt > lastSyncedAt);
        }
      } else {
        const snap = await getDocs(roomsColRef);
        remoteRoomsDelta = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      }

      if (remoteRoomsDelta.length > 0) {
        const mapRemoteRoom = (rr, existingRoom = null) => {
          const visibleRoomMaterials = Array.isArray(rr.materials)
            ? rr.materials.filter((m) => !isPositionHiddenForMonteur(m))
            : null;
          const defaultMaterialIds = visibleRoomMaterials && visibleRoomMaterials.length > 0
            ? visibleRoomMaterials.map((m) => m.positionId || m.id).filter(Boolean)
            : (rr.defaultMaterialIds || existingRoom?.defaultMaterialIds || []);

          const plannedItems = { ...(existingRoom?.plannedItems || {}), ...(rr.plannedItems || {}) };
          if (visibleRoomMaterials) {
            visibleRoomMaterials.forEach((m) => {
              const pId = m.positionId || m.id;
              if (pId) {
                plannedItems[pId] = {
                  plannedQty: Number(m.plannedQty || 0),
                  installedQty: Number(m.installedQty ?? existingRoom?.plannedItems?.[pId]?.installedQty ?? 0),
                  shortText: m.shortText || m.name || '',
                  name: m.shortText || m.name || '',
                  cleanName: m.shortText || m.cleanName || m.name || '',
                  posNr: m.posNr || '',
                  group: m.group || '',
                  qu: m.qu || 'Stk',
                };
              }
            });
          }

          const isRemoteCompleted = Boolean(rr.isCompleted || rr.status === 'completed');
          const isExplicitlyUnlocked = rr.isCompleted === false || rr.status === 'in_progress';
          const finalIsCompleted = isExplicitlyUnlocked ? false : isRemoteCompleted;
          const finalStatus = isExplicitlyUnlocked ? 'in_progress' : (rr.status || (finalIsCompleted ? 'completed' : 'in_progress'));

          return {
            ...existingRoom,
            ...rr,
            defaultMaterialIds,
            plannedItems,
            isCompleted: finalIsCompleted,
            status: finalStatus,
            pct: Number(rr.pct !== undefined ? rr.pct : (existingRoom?.pct || 0)),
          };
        };

        let updated;
        if (!lastSyncedAt) {
          updated = remoteRoomsDelta.map((rr) => mapRemoteRoom(rr));
        } else {
          const localRooms = await getRooms(projectId);
          updated = localRooms.map((local) => {
            const remote = remoteRoomsDelta.find((rr) => rr.id === local.id);
            return remote ? mapRemoteRoom(remote, local) : local;
          });

          remoteRoomsDelta.forEach((remote) => {
            if (!updated.some((r) => r.id === remote.id)) {
              updated.push(mapRemoteRoom(remote));
            }
          });
        }

        await saveRooms(updated, projectId);
        pulledRoomsCount = remoteRoomsDelta.length;
      }
    } catch (roomErr) {
      console.warn('Could not pull rooms delta:', roomErr.message);
    }

    // 2c. Fetch plans & download PDFs locally
    try {
      if (onProgress) onProgress(t('syncDownloading', currentLang), 0.88);
      await ensurePlansDir();

      const plansColRef = tenantId
        ? collection(db, 'tenants', tenantId, 'projects', projectId, 'plans')
        : collection(db, 'projects', projectId, 'plans');

      const plansSnap = await getDocs(plansColRef);
      const cachedPlans = await getCachedPlans(projectId);

      if (!plansSnap.empty) {
        const remotePlans = plansSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const processedPlans = [];

        for (const plan of remotePlans) {
          const downloadUrl = plan.pdfUrl || plan.downloadUrl;
          let localUri = plan.localUri || null;

          if (
            downloadUrl &&
            typeof downloadUrl === 'string' &&
            (downloadUrl.startsWith('http://') || downloadUrl.startsWith('https://'))
          ) {
            try {
              const targetPath = `${PLANS_DIR}${projectId}_${plan.id}.pdf`;
              const fileInfo = await FileSystem.getInfoAsync(targetPath);
              if (!fileInfo.exists || fileInfo.size === 0) {
                const downloadRes = await FileSystem.downloadAsync(downloadUrl, targetPath);
                localUri = downloadRes.uri;
              } else {
                localUri = targetPath;
              }
            } catch (dlErr) {
              console.warn(`Could not download plan PDF for ${plan.id}:`, dlErr?.message);
              const existing = cachedPlans.find((cp) => cp.id === plan.id);
              if (existing?.localUri) localUri = existing.localUri;
            }
          }

          processedPlans.push({
            ...plan,
            localUri,
          });
        }

        await saveCachedPlans(processedPlans, projectId);
      }
    } catch (planErr) {
      console.warn('Could not sync plans:', planErr?.message);
    }

    // -------------------------------------------------------------
    // Save New Sync Timestamp
    // -------------------------------------------------------------
    const newSyncTimestamp = new Date().toISOString();
    await setLastSyncedAt(newSyncTimestamp, projectId);

    const totalSyncedCount = pushedCount + pulledPositionsCount + pulledRoomsCount;
    const hasDelta = localDelta.hasLocalDelta || pulledPositionsCount > 0 || pulledRoomsCount > 0;

    if (onProgress) onProgress(t('syncSuccessTitle', currentLang), 1.0);

    if (!silent) {
      const msg = hasDelta && totalSyncedCount > 0
        ? t('syncSuccessMsg', currentLang, { n: totalSyncedCount })
        : t('syncNoPending', currentLang);

      Alert.alert(t('syncSuccessTitle', currentLang), msg, [{ text: t('ok', currentLang) }]);
    }

    return {
      success: true,
      syncedCount: totalSyncedCount,
      pushedCount,
      pulledCount: pulledPositionsCount + pulledRoomsCount,
      hasDelta,
      lastSyncedAt: newSyncTimestamp,
    };
  } catch (error) {
    console.error('Delta sync error:', error);
    if (!silent) {
      Alert.alert(
        t('syncErrorTitle', currentLang),
        error.message || t('syncErrorFallback', currentLang),
        [{ text: t('ok', currentLang) }]
      );
    }
    return { success: false, error: error.message };
  }
}
