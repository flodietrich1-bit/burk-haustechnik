import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  StyleSheet,
  View,
  SafeAreaView,
  StatusBar,
  Alert,
  ActivityIndicator,
} from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import * as Updates from 'expo-updates';
import { COLORS } from './src/constants/theme';
import { getLanguage, setLanguage } from './src/services/storageService';
import {
  getActiveMonteur,
  setActiveProjectId,
  restoreSession,
  loadTenantBranding,
  getTenantId,
  lockDevice,
  logoutDevice,
  loadAssignedProjects,
} from './src/services/authService';
import {
  getRooms,
  updateRoom,
  saveRooms,
  getMaterials,
  saveMaterials,
  getProjectInfo,
  getPendingBookings,
  enqueueBooking,
  enqueueAddendum,
  getLocalUnsyncedDelta,
  computeRoomPercentage,
  getCachedPlans,
  clearProjectCache,
  getLvCartDraft,
  saveLvCartDraft,
  clearLvCartDraft,
  enqueueSection,
} from './src/services/storageService';
import { syncBookings as runSyncBookings, checkOnlineStatus, subscribeToRoomLive } from './src/services/syncService';
import { syncAppIconForTenant } from './src/services/appIconService';
import { t } from './src/locales/i18n';

// Components
import Header from './src/components/Header';

// Screens
import ActivationScreen from './src/screens/ActivationScreen';
import LoginScreen from './src/screens/LoginScreen';
import SetupProfileScreen from './src/screens/SetupProfileScreen';
import PinLockScreen from './src/screens/PinLockScreen';
import ProjectSelectScreen from './src/screens/ProjectSelectScreen';
import SyncLoadingScreen from './src/screens/SyncLoadingScreen';
import RoomListScreen from './src/screens/RoomListScreen';
import BookingScreen from './src/screens/BookingScreen';
import PhotoCaptureScreen from './src/screens/PhotoCaptureScreen';
import DoneScreen from './src/screens/DoneScreen';
import LvOverviewScreen from './src/screens/LvOverviewScreen';
import LvPositionsScreen from './src/screens/LvPositionsScreen';
import LvCartScreen from './src/screens/LvCartScreen';
import { isLvProject } from './src/utils/projectMode';
import { DEFAULT_PROJECT, DEFAULT_PROJECT_ID } from './src/constants/initialData';

export default function App() {
  // App Phase: 'loading' | 'pin' | 'project_select' | 'app'
  const [appPhase, setAppPhase] = useState('loading');
  const [currentScreen, setCurrentScreen] = useState('rooms'); // 'rooms' | 'book' | 'photos' | 'done' | 'lv_overview' | 'lv_positions' | 'lv_cart'

  // LV-Aufmaß State (Dual Architecture)
  const [lvCart, setLvCart] = useState([]);
  const [selectedTrade, setSelectedTrade] = useState(null);
  const [previousLvScreen, setPreviousLvScreen] = useState('lv_overview');

  // User & Localization
  const [monteur, setMonteur] = useState(null);
  const [currentLang, setCurrentLang] = useState('de');
  const [tenantBranding, setTenantBranding] = useState(null);

  // Master Data & Project
  const [rooms, setRooms] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [plans, setPlans] = useState([]);
  const [project, setProject] = useState({});
  const [availableProjects, setAvailableProjects] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);

  // Network State
  const [isOnline, setIsOnline] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const activeSyncsRef = useRef(0);
  const [syncProgress, setSyncProgress] = useState({ visible: false, text: '', progress: 0 });

  // Reflect manual and background syncs in the same header indicator.
  const syncBookings = useCallback(async (options) => {
    activeSyncsRef.current += 1;
    setIsSyncing(true);
    try {
      return await runSyncBookings(options);
    } finally {
      activeSyncsRef.current -= 1;
      if (activeSyncsRef.current === 0) setIsSyncing(false);
    }
  }, []);

  // Active Booking Session State
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [sessionQuantities, setSessionQuantities] = useState({}); // { matId: delta }
  const [sessionPhotos, setSessionPhotos] = useState([]); // [localUri, ...]
  const [unclearItems, setUnclearItems] = useState([]);
  const [lastSummary, setLastSummary] = useState([]);

  // Refs for debounced auto-save & auto-sync
  const sessionQuantitiesRef = useRef(sessionQuantities);
  sessionQuantitiesRef.current = sessionQuantities;
  const selectedRoomRef = useRef(selectedRoom);
  selectedRoomRef.current = selectedRoom;
  const sessionPhotosRef = useRef(sessionPhotos);
  sessionPhotosRef.current = sessionPhotos;
  const unclearItemsRef = useRef(unclearItems);
  unclearItemsRef.current = unclearItems;
  const autoSaveTimerRef = useRef(null);

  // 1. Initial App Loading & Persistent Session Restore
  useEffect(() => {
    async function initApp() {
      let restoredSession = null;
      try {
        const savedLang = await getLanguage();
        setCurrentLang(savedLang);

        const session = await restoreSession();
        restoredSession = session;
        if (session.isUserDeleted) {
          Alert.alert(t('userDeletedTitle', savedLang), t('userDeletedMsg', savedLang));
          setAppPhase('activation');
          return;
        }
        const savedTenant = session?.tenantId || (await getTenantId()) || 'burk-haustechnik';
        loadTenantBranding(savedTenant).then(setTenantBranding).catch(() => {});

        if (!session.isActivated) {
          setAppPhase('activation');
          return;
        }

        const activeMonteur = session.monteur;
        setMonteur(activeMonteur);
        loadTenantBranding(session.tenantId).then(setTenantBranding);
        syncAppIconForTenant(session.tenantId).catch(() => {});
        if (activeMonteur?.defaultLanguage) {
          setCurrentLang(activeMonteur.defaultLanguage);
          await setLanguage(activeMonteur.defaultLanguage);
        }

        if (session.isLocked) {
          setAppPhase('login');
          return;
        }

        const assigned = Array.isArray(session.projects) ? session.projects : [];
        setAvailableProjects(assigned);

        // Check for latest EAS update in background and reload if available
        if (!__DEV__ && Updates.isEnabled) {
          Updates.checkForUpdateAsync()
            .then(async (update) => {
              if (update.isAvailable) {
                await Updates.fetchUpdateAsync();
                await Updates.reloadAsync();
              }
            })
            .catch(() => {});
        }

        if (assigned.length === 0) {
          setProject(null);
          setAppPhase('project_select');
        } else if (assigned.length > 1) {
          setAppPhase('project_select');
        } else {
          const targetProj = assigned[0];
          setProject(targetProj);
          const isLvMode = isLvProject(targetProj);
          if (targetProj?.id) {
            await setActiveProjectId(targetProj.id);
            await refreshData(targetProj.id);
            const cartDraft = await getLvCartDraft(targetProj.id);
            if (Array.isArray(cartDraft)) setLvCart(cartDraft);
          }
          setAppPhase('app');
          setCurrentScreen(isLvMode ? 'lv_overview' : 'rooms');

          // Trigger silent background sync
          syncBookings({ silent: true, projectId: targetProj?.id })
            .then((res) => handleSyncResult(res, targetProj?.id))
            .catch(() => {});
        }
      } catch (err) {
        console.error('Error during app initialization:', err);
        // A startup failure after activation must not demand a new one-time invite.
        const [savedMonteur, savedTenantId] = await Promise.all([
          getActiveMonteur(),
          getTenantId(),
        ]);
        if (savedMonteur && savedTenantId) {
          setMonteur(savedMonteur);
          setAvailableProjects(restoredSession?.projects || []);
          setAppPhase('project_select');
        } else {
          setAppPhase('activation');
        }
      }
    }

    initApp();
  }, []);

  const handleUserDeleted = useCallback(async () => {
    await logoutDevice();
    setMonteur(null);
    setProject(null);
    setAvailableProjects([]);
    setTenantBranding(null);
    Alert.alert(
      t('userDeletedTitle', currentLang),
      t('userDeletedMsg', currentLang)
    );
    setAppPhase('activation');
  }, [currentLang]);

  const handleProjectDeleted = useCallback(async (deletedProjectId) => {
    const pId = deletedProjectId || project?.id;
    if (!pId) return;

    await clearProjectCache(pId);

    const tenantId = await getTenantId();
    const updatedAssigned = await loadAssignedProjects(tenantId, monteur);
    const remaining = Array.isArray(updatedAssigned)
      ? updatedAssigned.filter((p) => p && p.id !== pId && p.status !== 'deleted' && !p.isDeleted)
      : [];

    setAvailableProjects(remaining);

    Alert.alert(
      t('projectDeletedTitle', currentLang),
      t('projectDeletedMsg', currentLang)
    );

    if (remaining.length === 0) {
      setProject(null);
      setAppPhase('project_select');
    } else if (remaining.length === 1) {
      const nextProj = remaining[0];
      setProject(nextProj);
      const isLvMode = isLvProject(nextProj);
      await setActiveProjectId(nextProj.id);
      await refreshData(nextProj.id);
      const cartDraft = await getLvCartDraft(nextProj.id);
      if (Array.isArray(cartDraft)) setLvCart(cartDraft);
      setAppPhase('app');
      setCurrentScreen(isLvMode ? 'lv_overview' : 'rooms');
    } else {
      setProject(null);
      setAppPhase('project_select');
    }
  }, [currentLang, monteur, project?.id]);

  const handleSyncResult = useCallback((res, pId) => {
    if (!res) return;
    if (res.isUserDeleted) {
      handleUserDeleted();
      return;
    }
    if (res.isProjectDeleted) {
      handleProjectDeleted(pId || res.projectId);
      return;
    }
    if (res.success) {
      refreshData(pId);
    }
  }, [handleUserDeleted, handleProjectDeleted]);

  const handleLogout = useCallback(async () => {
    await lockDevice();
    setAppPhase('login');
  }, []);

  const handleRefreshProjects = useCallback(async () => {
    try {
      const tenantId = await getTenantId();
      const updatedAssigned = await loadAssignedProjects(tenantId, monteur);
      const activeList = Array.isArray(updatedAssigned)
        ? updatedAssigned.filter((p) => p && p.status !== 'deleted' && !p.isDeleted)
        : [];
      setAvailableProjects(activeList);
      if (activeList.length === 1) {
        const targetProj = activeList[0];
        setProject(targetProj);
        const isLvMode = isLvProject(targetProj);
        if (targetProj?.id) {
          await setActiveProjectId(targetProj.id);
          await refreshData(targetProj.id);
          const cartDraft = await getLvCartDraft(targetProj.id);
          if (Array.isArray(cartDraft)) setLvCart(cartDraft);
        }
        setAppPhase('app');
        setCurrentScreen(isLvMode ? 'lv_overview' : 'rooms');
      }
    } catch (err) {
      console.warn('Error refreshing assigned projects:', err);
    }
  }, [monteur]);

  // 2. NetInfo Listener for real-time connectivity & background sync
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener(async (state) => {
      const online = !!(state.isConnected && state.isInternetReachable !== false);
      setIsOnline(online);

      // If reconnected and in main app with pending delta, trigger background sync
      const pId = project?.id;
      if (online && appPhase === 'app' && pId && activeSyncsRef.current === 0) {
        const delta = await getLocalUnsyncedDelta(pId);
        if (delta.hasLocalDelta && activeSyncsRef.current === 0) {
          syncBookings({ silent: true, projectId: pId }).then((res) => {
            handleSyncResult(res, pId);
          });
        }
      }
    });

    return () => unsubscribe();
  }, [appPhase, project?.id, syncBookings, handleSyncResult]);

  // 2b. Periodic Silent Background Sync (every 15 seconds, ONLY when local changes exist)
  useEffect(() => {
    if (appPhase !== 'app') return;

    const syncInterval = setInterval(async () => {
      try {
        const online = await checkOnlineStatus();
        setIsOnline(online);
        if (online && project?.id && activeSyncsRef.current === 0) {
          const pId = project.id;
          const delta = await getLocalUnsyncedDelta(pId);
          if (delta.hasLocalDelta && activeSyncsRef.current === 0) {
            const res = await syncBookings({ silent: true, projectId: pId });
            handleSyncResult(res, pId);
          }
        }
      } catch (err) {
        console.warn('Periodic 15s background sync warning:', err?.message);
      }
    }, 15000);

    return () => clearInterval(syncInterval);
  }, [appPhase, project?.id, syncBookings, handleSyncResult]);

  const refreshData = async (targetProjectId) => {
    const pId = targetProjectId || project?.id;
    const [r, m, delta, pInfo, cartDraft] = await Promise.all([
      getRooms(pId),
      getMaterials(pId),
      getLocalUnsyncedDelta(pId),
      getProjectInfo(pId),
      getLvCartDraft(pId),
    ]);
    setRooms(r);
    setMaterials(m);
    setPendingCount(delta.totalPendingCount);
    if (Array.isArray(cartDraft)) {
      setLvCart(cartDraft);
    }
    if (pInfo && Object.keys(pInfo).length > 0) {
      setProject((prev) => {
        const merged = { ...prev, ...pInfo };
        if (isLvProject(merged)) {
          setCurrentScreen((curr) => (curr === 'rooms' ? 'lv_overview' : curr));
        }
        return merged;
      });
    }
  };

  // Live onSnapshot listener for the active room (< 5s updates from Web Portal)
  useEffect(() => {
    if (!selectedRoom?.id || !project?.id || appPhase !== 'app') return;
    let unsubscribe = () => {};
    getTenantId().then((tId) => {
      if (!tId) return;
      unsubscribe = subscribeToRoomLive(tId, project.id, selectedRoom.id, (remoteRoom) => {
        if (remoteRoom) {
          setSelectedRoom((prev) => (prev ? { ...prev, ...remoteRoom } : remoteRoom));
        }
      });
    });
    return () => unsubscribe();
  }, [selectedRoom?.id, project?.id, appPhase]);

  // Handle successful device activation from ActivationScreen
  const handleActivationSuccess = async (activatedMonteur, assignedProjects = [], tenantId) => {
    setMonteur(activatedMonteur);
    loadTenantBranding(tenantId).then(setTenantBranding);
    syncAppIconForTenant(tenantId).catch(() => {});
    if (activatedMonteur?.defaultLanguage) {
      setCurrentLang(activatedMonteur.defaultLanguage);
      await setLanguage(activatedMonteur.defaultLanguage);
    }
    const projectsList = Array.isArray(assignedProjects) ? assignedProjects : [];
    setAvailableProjects(projectsList);

    if (projectsList.length === 0) {
      setProject(null);
      setAppPhase('project_select');
    } else if (projectsList.length > 1) {
      setAppPhase('project_select');
    } else {
      const targetProj = projectsList[0];
      setProject(targetProj);
      const isLvMode = isLvProject(targetProj);
      if (targetProj?.id) {
        await setActiveProjectId(targetProj.id);
        await refreshData(targetProj.id);
        const cartDraft = await getLvCartDraft(targetProj.id);
        if (Array.isArray(cartDraft)) setLvCart(cartDraft);
      }
      setAppPhase('app');
      setCurrentScreen(isLvMode ? 'lv_overview' : 'rooms');

      // Initial seamless sync
      setSyncProgress({
        visible: true,
        text: t('syncConnectingInit', activatedMonteur.defaultLanguage || currentLang),
        progress: 0.1,
      });

      try {
        await syncBookings({
          silent: true,
          projectId: targetProj.id,
          onProgress: (text, progress) => {
            setSyncProgress({ visible: true, text, progress });
          },
        });
        await refreshData(targetProj.id);
      } catch (err) {
        console.warn('Initial post-activation sync notice:', err);
      } finally {
        setSyncProgress({ visible: false, text: '', progress: 0 });
      }
    }
  };

  // 3. PIN Unlock, Sync & Multi-Project Routing
  const handleUnlockWithAutoSync = async (authenticatedMonteur, assignedProjects = []) => {
    if (authenticatedMonteur) {
      setMonteur(authenticatedMonteur);
      if (authenticatedMonteur.defaultLanguage) {
        setCurrentLang(authenticatedMonteur.defaultLanguage);
        await setLanguage(authenticatedMonteur.defaultLanguage);
      }
    }
    const projectsList = Array.isArray(assignedProjects) ? assignedProjects : [];
    setAvailableProjects(projectsList);

    const online = await checkOnlineStatus();
    setIsOnline(online);

    const proceedToAppOrSelect = async () => {
      if (projectsList.length === 0) {
        // No project assigned to this user in project settings
        setProject(null);
        setAppPhase('project_select');
      } else if (projectsList.length > 1) {
        setAppPhase('project_select');
      } else {
        const targetProj = projectsList[0];
        setProject(targetProj);
        const isLvMode = isLvProject(targetProj);
        // Persist project ID and load its cached data
        if (targetProj?.id) {
          await setActiveProjectId(targetProj.id);
          const [r, m, delta, pl, pInfo, cartDraft] = await Promise.all([
            getRooms(targetProj.id),
            getMaterials(targetProj.id),
            getLocalUnsyncedDelta(targetProj.id),
            getCachedPlans(targetProj.id),
            getProjectInfo(targetProj.id),
            getLvCartDraft(targetProj.id),
          ]);
          setRooms(r);
          setMaterials(m);
          setPendingCount(delta.totalPendingCount);
          if (Array.isArray(pl)) setPlans(pl);
          if (Array.isArray(cartDraft)) setLvCart(cartDraft);
          if (pInfo && Object.keys(pInfo).length > 0) {
            setProject((prev) => ({ ...prev, ...pInfo }));
          }
        }
        setAppPhase('app');
        setCurrentScreen(isLvMode ? 'lv_overview' : 'rooms');
      }
    };

    if (online && projectsList.length > 0) {
      // Show seamless sync overlay
      setSyncProgress({
        visible: true,
        text: t('syncConnectingInit', currentLang),
        progress: 0.1,
      });

      try {
        const targetPId = projectsList[0]?.id;
        await syncBookings({
          silent: true,
          projectId: targetPId,
          onProgress: (text, progress) => {
            setSyncProgress({ visible: true, text, progress });
          },
        });
        await refreshData(targetPId);
      } catch (err) {
        console.warn('Auto-sync notice:', err);
      } finally {
        setTimeout(async () => {
          setSyncProgress({ visible: false, text: '', progress: 1 });
          await proceedToAppOrSelect();
        }, 600);
      }
    } else {
      // Offline mode or no assigned projects
      await proceedToAppOrSelect();
    }
  };

  const handleSelectProject = async (chosenProject) => {
    setProject(chosenProject);
    const pId = chosenProject?.id;
    let isLvMode = isLvProject(chosenProject);
    // Persist chosen project ID and immediately load its rooms & positions
    if (pId) {
      await setActiveProjectId(pId);
      const [r, m, delta, pInfo, cartDraft] = await Promise.all([
        getRooms(pId),
        getMaterials(pId),
        getLocalUnsyncedDelta(pId),
        getProjectInfo(pId),
        getLvCartDraft(pId),
      ]);
      setRooms(r);
      setMaterials(m);
      setPendingCount(delta.totalPendingCount);
      if (Array.isArray(cartDraft)) setLvCart(cartDraft);
      if (pInfo && Object.keys(pInfo).length > 0) {
        setProject((prev) => {
          const merged = { ...prev, ...pInfo };
          if (isLvProject(merged)) isLvMode = true;
          return merged;
        });
      }
    }
    setAppPhase('app');
    setCurrentScreen(isLvMode ? 'lv_overview' : 'rooms');
    // Immediately sync data from cloud for the selected project
    setTimeout(async () => {
      try {
        await syncBookings({ silent: true, projectId: pId });
        await refreshData(pId);
      } catch (err) {
        console.warn('Post-project-select sync notice:', err);
      }
    }, 100);
  };

  const handleSwitchProject = () => {
    if (availableProjects.length > 1) {
      setAppPhase('project_select');
    }
  };

  // 4. Language Change
  const handleSelectLang = async (lang) => {
    setCurrentLang(lang);
    await setLanguage(lang);
  };

  // 6. Manual Sync Button
  const handleManualSync = async () => {
    if (activeSyncsRef.current > 0) return;
    const pId = project?.id;
    const res = await syncBookings({ silent: false, projectId: pId, currentLang });
    if (res.reason === 'offline') setIsOnline(false);
    if (res.success) setIsOnline(true);
    handleSyncResult(res, pId);
  };

  // 6b. LV-Aufmaß Handlers (Dual Architecture)
  const handleSelectTrade = useCallback((tradeName) => {
    setSelectedTrade(tradeName);
    setCurrentScreen('lv_positions');
  }, []);

  const handleOpenLvCart = useCallback(() => {
    setPreviousLvScreen(currentScreen === 'lv_positions' ? 'lv_positions' : 'lv_overview');
    setCurrentScreen('lv_cart');
  }, [currentScreen]);

  const handleLvQuantityChange = useCallback(async (position, newQty) => {
    const safeQty = Math.max(0, Number(newQty) || 0);
    const posId = position.id || position.lvItemId;
    const posCode = position.displayCode || position.posNr || position.pos || '';

    setLvCart((prevCart) => {
      let updatedCart;
      if (safeQty > 0) {
        const exists = prevCart.some((it) => it.lvItemId === posId || (posCode && it.posNr === posCode));
        const posMonteurInfo =
          position.monteurInfo ||
          position.containsHint ||
          position.notes ||
          position.note ||
          position.montagehinweis ||
          position.hinweis ||
          null;

        if (exists) {
          updatedCart = prevCart.map((it) =>
            it.lvItemId === posId || (posCode && it.posNr === posCode)
              ? {
                  ...it,
                  quantity: safeQty,
                  monteurInfo: it.monteurInfo || posMonteurInfo,
                }
              : it
          );
        } else {
          const newItem = {
            lvItemId: posId,
            posNr: posCode,
            shortText: position.aliasTitle || position.officialTitle || position.shortText || position.name || '',
            quantity: safeQty,
            qu: position.qu || 'Stk',
            isUnplannedMaterial: false,
            sourceType: position.sourceType || 'ORIGINAL_GAEB',
            monteurInfo: posMonteurInfo,
          };
          updatedCart = [...prevCart, newItem];
        }
      } else {
        updatedCart = prevCart.filter((it) => it.lvItemId !== posId && (!posCode || it.posNr !== posCode));
      }
      if (project?.id) {
        saveLvCartDraft(updatedCart, project.id).catch(() => {});
      }
      return updatedCart;
    });
  }, [project?.id]);

  const handleLvCartItemQuantityChange = useCallback(async (item, newQty) => {
    const safeQty = Math.max(0, Number(newQty) || 0);
    setLvCart((prevCart) => {
      let updatedCart;
      if (safeQty > 0) {
        updatedCart = prevCart.map((it) =>
          it.lvItemId === item.lvItemId ? { ...it, quantity: safeQty } : it
        );
      } else {
        updatedCart = prevCart.filter((it) => it.lvItemId !== item.lvItemId);
      }
      if (project?.id) {
        saveLvCartDraft(updatedCart, project.id).catch(() => {});
      }
      return updatedCart;
    });
  }, [project?.id]);

  const handleRemoveFromLvCart = useCallback(async (lvItemId) => {
    setLvCart((prevCart) => {
      const updatedCart = prevCart.filter((it) => it.lvItemId !== lvItemId);
      if (project?.id) {
        saveLvCartDraft(updatedCart, project.id).catch(() => {});
      }
      return updatedCart;
    });
  }, [project?.id]);

  const handleAddUnplannedToLvCart = useCallback(async (unplannedData) => {
    const newItem = {
      lvItemId: `unplanned_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      posNr: 'EXT',
      shortText: unplannedData.customDescription,
      quantity: Number(unplannedData.quantity) || 1,
      qu: unplannedData.qu || 'Stk',
      isUnplannedMaterial: true,
      customDescription: unplannedData.customDescription,
    };
    setLvCart((prevCart) => {
      const updatedCart = [...prevCart, newItem];
      if (project?.id) {
        saveLvCartDraft(updatedCart, project.id).catch(() => {});
      }
      return updatedCart;
    });
  }, [project?.id]);

  const handleSubmitSection = useCallback(async ({ sectionTitle, photos }) => {
    const pId = project?.id;
    if (!pId) return;

    const sectionId = `sec_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const currentUid = monteur?.id || 'monteur';

    const newSection = {
      id: sectionId,
      projectId: pId,
      sectionTitle: sectionTitle.trim(),
      createdAt: now,
      createdBy: monteur?.name || 'Monteur',
      createdByUid: currentUid,
      status: 'SUBMITTED',
      items: lvCart.map((item) => ({
        lvItemId: item.lvItemId,
        posNr: item.posNr,
        shortText: item.shortText,
        quantity: Number(item.quantity) || 0,
        qu: item.qu || 'Stk',
        isUnplannedMaterial: !!item.isUnplannedMaterial,
        ...(item.customDescription ? { customDescription: item.customDescription } : {}),
      })),
      photos: (photos || []).map((uri) => ({
        url: uri,
        timestamp: now,
        caption: '',
      })),
    };

    // 1. Enqueue to local outbox
    await enqueueSection(newSection, pId);

    // 2. Clear cart & local draft
    setLvCart([]);
    await clearLvCartDraft(pId);

    // 3. Navigate back to overview
    setCurrentScreen('lv_overview');

    // 4. Alert user
    Alert.alert(
      t('lvSuccessTitle', currentLang),
      t('lvSuccessMsg', currentLang)
    );

    // 5. Trigger immediate background sync
    syncBookings({ silent: true, projectId: pId })
      .then((res) => handleSyncResult(res, pId))
      .catch(() => {});

    // Refresh materials to show updated installedQty
    refreshData(pId);
  }, [project?.id, monteur, lvCart, currentLang, syncBookings, handleSyncResult]);

  // 7. Room Navigation & Draft Restoration
  const handleSelectRoom = (room) => {
    setSelectedRoom(room);
    setSessionQuantities(room.draftQuantities ? { ...room.draftQuantities } : {});
    setSessionPhotos(Array.isArray(room.photos) ? [...room.photos] : []);
    setUnclearItems(Array.isArray(room.draftUnclear) ? [...room.draftUnclear] : []);
    setCurrentScreen('book');
  };

  const handleQuantityChange = (matId, qty) => {
    const updated = {
      ...sessionQuantitiesRef.current,
      [matId]: qty,
    };
    sessionQuantitiesRef.current = updated;
    setSessionQuantities(updated);
    if (selectedRoom) {
      setSelectedRoom((r) => ({ ...r, draftQuantities: updated }));
    }

    // Debounced Auto-Save & Auto-Push (1.5 Sekunden nach letzter Mengenänderung)
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(async () => {
      const room = selectedRoomRef.current;
      if (!room) return;

      try {
        const pId = project?.id || DEFAULT_PROJECT_ID || 'hallenbad-weingarten';
        const currentRooms = Array.isArray(rooms) ? rooms : [];
        const now = new Date().toISOString();
        const updatedRooms = currentRooms.map((r) => {
          if (r && r.id === room.id) {
            const draft = {
              ...r,
              draftQuantities: { ...sessionQuantitiesRef.current },
              photos: [...(sessionPhotosRef.current || [])],
              draftUnclear: [...(unclearItemsRef.current || [])],
              lastUpdatedBy: monteur?.name || 'Monteur',
              lastMonteurLanguage: currentLang || 'de',
              updatedAt: now,
            };
            const pct = computeRoomPercentage(draft, materials);
            return {
              ...draft,
              pct,
              status: r.isCompleted ? 'completed' : (pct > 0 ? 'in_progress' : 'planned'),
            };
          }
          return r;
        });

        setRooms(updatedRooms);
        await saveRooms(updatedRooms, pId, materials);
        const delta = await getLocalUnsyncedDelta(pId);
        setPendingCount(delta.totalPendingCount);

        const online = await checkOnlineStatus();
        setIsOnline(online);
        if (online) {
          syncBookings({ silent: true, projectId: pId })
            .then(() => refreshData(pId))
            .catch(() => {});
        }
      } catch (saveErr) {
        console.warn('Auto-save debounced sync failed:', saveErr?.message);
      }
    }, 1500);
  };

  const handleLeaveRoomDraft = async () => {
    if (selectedRoom) {
      const pId = project?.id || DEFAULT_PROJECT_ID || 'hallenbad-weingarten';
      const currentRooms = Array.isArray(rooms) ? rooms : [];
      const now = new Date().toISOString();
      const updatedRooms = currentRooms.map((r) => {
        if (r && r.id === selectedRoom.id) {
          const draft = {
            ...r,
            draftQuantities: { ...sessionQuantities },
            photos: [...sessionPhotos],
            draftUnclear: [...unclearItems],
            lastUpdatedBy: monteur?.name || 'Monteur',
            lastMonteurLanguage: currentLang || 'de',
            updatedAt: now,
          };
          const pct = computeRoomPercentage(draft, materials);
          return {
            ...draft,
            pct,
            status: r.isCompleted ? 'completed' : (pct > 0 ? 'in_progress' : 'planned'),
          };
        }
        return r;
      });
      setRooms(updatedRooms);
      await saveRooms(updatedRooms, pId, materials);
      const delta = await getLocalUnsyncedDelta(pId);
      setPendingCount(delta.totalPendingCount);

      // Check online status and auto-push
      checkOnlineStatus().then((online) => {
        setIsOnline(online);
        if (online) {
          syncBookings({ silent: true, projectId: pId })
            .then(() => refreshData(pId))
            .catch(() => {});
        }
      });
    }
    setSelectedRoom(null);
    setCurrentScreen('rooms');
  };

  const handleSavePhotos = async (newPhotos) => {
    const pId = project?.id || DEFAULT_PROJECT_ID || 'hallenbad-weingarten';
    const photosToSave = Array.isArray(newPhotos) ? newPhotos : sessionPhotos;
    setSessionPhotos(photosToSave);
    if (selectedRoom) {
      const now = new Date().toISOString();
      const updatedRoom = {
        ...selectedRoom,
        photos: [...photosToSave],
        draftQuantities: { ...sessionQuantities },
        draftUnclear: [...unclearItems],
        lastUpdatedBy: monteur?.name || 'Monteur',
        lastMonteurLanguage: currentLang || 'de',
        updatedAt: now,
      };
      const pct = computeRoomPercentage(updatedRoom, materials);
      updatedRoom.pct = pct;
      updatedRoom.status = selectedRoom.isCompleted ? 'completed' : (pct > 0 ? 'in_progress' : 'planned');
      setSelectedRoom(updatedRoom);
      const currentRooms = Array.isArray(rooms) ? rooms : [];
      const updatedRooms = currentRooms.map((r) => (r && r.id === selectedRoom.id ? updatedRoom : r));
      setRooms(updatedRooms);
      await saveRooms(updatedRooms, pId, materials);
      const delta = await getLocalUnsyncedDelta(pId);
      setPendingCount(delta.totalPendingCount);

      // Check online status and auto-push
      checkOnlineStatus().then((online) => {
        setIsOnline(online);
        if (online) {
          syncBookings({ silent: true, projectId: pId })
            .then(() => refreshData(pId))
            .catch(() => {});
        }
      });
    }
    setCurrentScreen('book');
  };

  const handleAddPhoto = (uri) => {
    setSessionPhotos((prev) => {
      const updated = [...prev, uri];
      if (selectedRoom) {
        setSelectedRoom((r) => ({ ...r, photos: updated }));
      }
      return updated;
    });
  };

  const handleRemovePhoto = (index) => {
    setSessionPhotos((prev) => {
      const updated = prev.filter((_, i) => i !== index);
      if (selectedRoom) {
        setSelectedRoom((r) => ({ ...r, photos: updated }));
      }
      return updated;
    });
  };

  const handleAddUnclearItem = async (item) => {
    setUnclearItems((prev) => [...prev, item]);
    try {
      const pId = project?.id || DEFAULT_PROJECT_ID || 'hallenbad-weingarten';
      const matId = item.materialId || `extra_${Date.now()}`;
      const qtyNum = parseFloat(item.qty) || 1;
      const unit = item.qu || (String(item.qty).includes('m') ? 'm' : 'Stk');

      // 1. Ensure material exists in global materials catalog
      let updatedMaterialsList = [...materials];
      const matExists = updatedMaterialsList.some((m) => m.id === matId || (item.pos && m.pos === item.pos));
      if (!matExists) {
        const newCatMat = {
          id: matId,
          pos: item.pos || 'ZUSATZ',
          posNr: item.pos || 'ZUSATZ',
          name: item.txt,
          cleanName: item.txt,
          shortText: item.txt,
          group: item.group || 'Zusatz / Außerplanmäßig',
          qu: unit,
          deliveredQty: qtyNum,
          installedQty: qtyNum,
          isUnplanned: true,
        };
        updatedMaterialsList = [newCatMat, ...updatedMaterialsList];
        setMaterials(updatedMaterialsList);
        await saveMaterials(updatedMaterialsList, pId);
      }

      // 2. Add or update material inside selectedRoom and rooms state
      if (selectedRoom) {
        const extraRoomMat = {
          id: matId,
          positionId: matId,
          posNr: item.pos || 'ZUSATZ',
          pos: item.pos || 'ZUSATZ',
          name: item.txt,
          shortText: item.txt,
          cleanName: item.txt,
          group: item.group || 'Zusatz / Außerplanmäßig',
          qu: unit,
          plannedQty: 0,
          installedQty: qtyNum,
          isUnplanned: true,
        };

        const existingRoomMats = Array.isArray(selectedRoom.materials) ? [...selectedRoom.materials] : [];
        const existingIdx = existingRoomMats.findIndex((m) => (m.positionId || m.id) === matId);
        if (existingIdx >= 0) {
          existingRoomMats[existingIdx] = {
            ...existingRoomMats[existingIdx],
            installedQty: (Number(existingRoomMats[existingIdx].installedQty) || 0) + qtyNum,
            isUnplanned: true,
          };
        } else {
          existingRoomMats.unshift(extraRoomMat);
        }

        const now = new Date().toISOString();
        const updatedSelectedRoom = {
          ...selectedRoom,
          materials: existingRoomMats,
          draftUnclear: [...(selectedRoom.draftUnclear || []), item],
          lastUpdatedBy: monteur?.name || 'Monteur',
          lastMonteurLanguage: currentLang || 'de',
          updatedAt: now,
        };
        setSelectedRoom(updatedSelectedRoom);

        const currentRooms = Array.isArray(rooms) ? rooms : [];
        const updatedRooms = currentRooms.map((r) => (r.id === selectedRoom.id ? updatedSelectedRoom : r));
        setRooms(updatedRooms);
        await saveRooms(updatedRooms, pId, updatedMaterialsList);
      }

      // 3. Enqueue addendum for cloud sync
      await enqueueAddendum({
        projectId: pId,
        roomId: selectedRoom?.id || 'allgemein',
        roomName: selectedRoom?.name || 'Baustelle',
        type: 'ausserplanmaessig',
        title: item.txt || 'Außerplanmäßig verbautes Material',
        quantity: `${item.qty} ${unit}`,
        qu: unit,
        requestedBy: item.requestedBy || monteur?.name || 'Monteur',
        reason: item.reason || '',
        note: item.reason || (item.isOrdered
          ? `Bereits bestelltes Material (Pos: ${item.pos || item.itemOz || '–'}) verbaut, aber nicht im Raumplan hinterlegt.`
          : 'Außerplanmäßig im Raum verbaut.'),
        signature: item.signature || null,
        itemOz: item.itemOz || item.pos || 'ZUSATZ',
        materialId: matId,
        isOrdered: !!item.isOrdered,
        status: 'pending',
      });

      const delta = await getLocalUnsyncedDelta(pId);
      setPendingCount(delta.totalPendingCount);

      checkOnlineStatus().then((online) => {
        setIsOnline(online);
        if (online) {
          syncBookings({ silent: true, projectId: pId })
            .then(() => refreshData(pId))
            .catch(() => {});
        }
      });
    } catch (e) {
      console.warn('Error saving unplanned item as addendum:', e);
    }
  };

  const handleAddNachtrag = async (nachtragData) => {
    try {
      const pId = project?.id || DEFAULT_PROJECT_ID || 'hallenbad-weingarten';
      await enqueueAddendum({ ...nachtragData, projectId: pId });
      const delta = await getLocalUnsyncedDelta(pId);
      setPendingCount(delta.totalPendingCount);

      checkOnlineStatus().then((online) => {
        setIsOnline(online);
        if (online) {
          syncBookings({ silent: true, projectId: pId })
            .then(() => refreshData(pId))
            .catch(() => {});
        }
      });
    } catch (e) {
      console.warn('Error saving addendum:', e);
    }
  };

  const handleCompleteRoom = async (roomId, deltaSummary, quantities = sessionQuantities, photos = sessionPhotos) => {
    try {
      const pId = project?.id || DEFAULT_PROJECT_ID || 'hallenbad-weingarten';
      const calWeek = project?.calendarWeek || 27;
      const summary = [];
      const effectivePhotos = Array.isArray(photos) && photos.length > 0 ? photos : (Array.isArray(selectedRoom?.photos) ? selectedRoom.photos : []);
      if (selectedRoom?.id !== roomId || effectivePhotos.length === 0) {
        Alert.alert(t('photosRequiredTitle', currentLang), t('photosRequiredMsg', currentLang));
        return;
      }
      const currentQuantities = quantities && typeof quantities === 'object' ? quantities : {};
      const currentMats = Array.isArray(materials) ? materials : [];
      const currentRooms = Array.isArray(rooms) ? rooms : [];

      // 1. Enqueue each material delta into outbox queue
      for (const [matId, delta] of Object.entries(currentQuantities)) {
        if (Number(delta) > 0) {
          const mat = currentMats.find((m) => m && (m.id === matId || m.pos === matId || m.posNr === matId));
          const roomPlan = selectedRoom?.plannedItems?.[matId] || (Array.isArray(selectedRoom?.materials) ? selectedRoom.materials.find(m => m && ((m.positionId || m.id) === matId || m.posNr === matId)) : null);
          const matName = mat?.cleanName || mat?.shortText || roomPlan?.shortText || roomPlan?.name || 'Material';
          const posNr = mat?.pos || mat?.posNr || roomPlan?.posNr || '–';
          const qu = mat?.qu || roomPlan?.qu || 'Stk';

          await enqueueBooking({
            projectId: pId,
            roomId,
            roomName: selectedRoom?.name || 'Raum',
            itemId: matId,
            itemOz: posNr,
            itemText: matName,
            quantity: Number(delta) || 0,
            qu,
            photoUris: effectivePhotos,
            createdBy: monteur?.name || 'Monteur',
            calendarWeek: calWeek,
          });

          summary.push({
            name: matName,
            quantity: Number(delta) || 0,
            qu,
          });
        }
      }

      // 2. If only photos taken without material delta (or proof inspection)
      if (summary.length === 0 && effectivePhotos.length > 0) {
        await enqueueBooking({
          projectId: pId,
          roomId,
          roomName: selectedRoom?.name || 'Raum',
          itemId: 'photo_doc',
          itemOz: 'DOKU',
          itemText: 'Foto-Belegdokumentation',
          quantity: effectivePhotos.length,
          qu: 'Fotos',
          photoUris: effectivePhotos,
          createdBy: monteur?.name || 'Monteur',
          calendarWeek: calWeek,
        });

        summary.push({
          name: 'Foto-Belegdokumentation',
          quantity: effectivePhotos.length,
          qu: 'Fotos',
        });
      }

      // 3. Save unclear items if any
      for (const u of (Array.isArray(unclearItems) ? unclearItems : [])) {
        if (u) {
          await enqueueBooking({
            projectId: pId,
            roomId,
            roomName: selectedRoom?.name || 'Raum',
            itemId: u.materialId || `unclear_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            itemOz: u.itemOz || u.pos || 'UNKLAR',
            itemText: u.txt || 'Unklares Material',
            quantity: u.qty,
            qu: u.qu || (String(u.qty).includes('m') ? 'm' : 'Stk'),
            photoUris: effectivePhotos,
            createdBy: monteur?.name || 'Monteur',
            calendarWeek: calWeek,
            isUnclear: true,
            status: 'pending_assignment',
          });

          summary.push({
            name: `${u.txt || 'Unklares Material'} (Zuordnung offen)`,
            quantity: u.qty,
            qu: '',
          });
        }
      }

      // 4. Enqueue room completion event
      await enqueueBooking({
        projectId: pId,
        roomId,
        roomName: selectedRoom?.name || 'Raum',
        type: 'room_completion',
        itemId: 'room_completion',
        itemOz: 'FERTIG',
        itemText: `Raum ${selectedRoom?.name || roomId} zu 100% fertiggestellt`,
        quantity: 1,
        qu: 'Raum',
        deltaSummary: Array.isArray(deltaSummary) ? deltaSummary : [],
        photoUris: effectivePhotos,
        createdBy: monteur?.name || 'Monteur',
        calendarWeek: calWeek,
        isCompleted: true,
      });

      // 5. Update local materials installedQty
      const updatedMaterials = currentMats.map((m) => {
        if (!m) return m;
        const delta = Number(currentQuantities[m.id]) || 0;
        if (delta > 0) {
          return {
            ...m,
            installedQty: (Number(m.installedQty) || 0) + delta,
          };
        }
        return m;
      });
      setMaterials(updatedMaterials);
      await saveMaterials(updatedMaterials, pId);

      // 6. Update local room (marked 100% completed, photos attached, draft cleared)
      const updatedRooms = currentRooms.map((r) => {
        if (r && r.id === roomId) {
          return {
            ...r,
            pct: 100,
            isCompleted: true,
            status: 'completed',
            photos: effectivePhotos,
            completedAt: new Date().toISOString(),
            completedBy: monteur?.name || 'Monteur',
            completionDelta: Array.isArray(deltaSummary) ? deltaSummary : [],
            draftQuantities: {},
            draftUnclear: [],
          };
        }
        return r;
      });
      setRooms(updatedRooms);
      await saveRooms(updatedRooms, pId);

      if (selectedRoom && selectedRoom.id === roomId) {
        setSelectedRoom({
          ...selectedRoom,
          pct: 100,
          isCompleted: true,
          status: 'completed',
          photos: effectivePhotos,
          completedAt: new Date().toISOString(),
          completedBy: monteur?.name || 'Monteur',
          completionDelta: Array.isArray(deltaSummary) ? deltaSummary : [],
          draftQuantities: {},
          draftUnclear: [],
        });
      }

      // 7. Update pending delta count
      const delta = await getLocalUnsyncedDelta(pId);
      setPendingCount(delta.totalPendingCount);

      // 8. Auto-sync if online
      checkOnlineStatus().then((online) => {
        setIsOnline(online);
        if (online) {
          syncBookings({ silent: true, projectId: pId })
            .then(() => refreshData(pId))
            .catch((err) => console.warn('Sync after complete room notice:', err));
        }
      });

      // 9. Navigate to DoneScreen
      setLastSummary(summary);
      setSessionQuantities({});
      setSessionPhotos([]);
      setUnclearItems([]);
      setCurrentScreen('done');
    } catch (e) {
      console.warn('Error completing room:', e);
      Alert.alert(
        t('errorTitle', currentLang),
        t('errorRoomCompleteFailed', currentLang, { msg: e?.message || e })
      );
    }
  };

  const handleReopenRoomWithoutPhotos = (roomId) => {
    if (selectedRoom?.id !== roomId || (selectedRoom.photos || []).length > 0) return;
    Alert.alert(
      t('reopenRoomMissingPhotos', currentLang),
      t('reopenRoomConfirm', currentLang),
      [
        { text: t('cancel', currentLang), style: 'cancel' },
        {
          text: t('reopenRoomMissingPhotos', currentLang),
          onPress: async () => {
            try {
              const pId = project?.id;
              if (!pId) return;
              const reopened = {
                ...selectedRoom,
                isCompleted: false,
                status: 'in_progress',
                completedAt: null,
                completedBy: null,
                completionDelta: [],
              };
              reopened.pct = computeRoomPercentage(reopened, materials);
              const updatedRooms = await updateRoom(reopened, pId);
              const savedRoom = updatedRooms.find((r) => r.id === roomId);
              if (!savedRoom) throw new Error('ROOM_REOPEN_SAVE_FAILED');
              setRooms(updatedRooms);
              setSelectedRoom(savedRoom);
              const delta = await getLocalUnsyncedDelta(pId);
              setPendingCount(delta.totalPendingCount);
              const online = await checkOnlineStatus();
              if (online) {
                syncBookings({ silent: true, projectId: pId })
                  .then(() => refreshData(pId))
                  .catch((err) => console.warn('Sync after reopening room:', err));
              }
            } catch (error) {
              console.warn('Could not reopen room:', error);
              Alert.alert(t('errorTitle', currentLang), t('errorRoomCompleteFailed', currentLang, { msg: error?.message || error }));
            }
          },
        },
      ]
    );
  };

  const handleOverConsumptionAlert = async (alertData) => {
    try {
      const pId = project?.id || DEFAULT_PROJECT_ID || 'hallenbad-weingarten';
      await enqueueBooking({
        projectId: pId,
        type: 'over_consumption_alert',
        roomId: alertData.roomId,
        roomName: alertData.roomName,
        itemId: alertData.materialId,
        itemOz: alertData.materialPos,
        itemText: alertData.materialName,
        quantity: alertData.exceededBy,
        qu: alertData.qu,
        plannedQty: alertData.plannedQty,
        requestedTotal: alertData.requestedTotal,
        reason: alertData.reason,
        createdBy: alertData.monteurName,
        calendarWeek: project?.calendarWeek || 27,
        needsReorder: true,
        isAlert: true,
      });

      const delta = await getLocalUnsyncedDelta(pId);
      setPendingCount(delta.totalPendingCount);

      checkOnlineStatus().then((online) => {
        setIsOnline(online);
        if (online) {
          syncBookings({ silent: true, projectId: pId })
            .then(() => refreshData(pId))
            .catch(() => {});
        }
      });
    } catch (e) {
      console.warn('Error queuing over-consumption alert:', e);
    }
  };

  // 8. Commit Booking & Outbox Queueing
  const handleFinishBooking = async () => {
    if (!selectedRoom) return;

    try {
      const summary = [];

      // Save each material delta into the outbox queue
      for (const [matId, delta] of Object.entries(sessionQuantities)) {
        if (Number(delta) > 0) {
          const mat = materials.find((m) => m.id === matId);
          if (mat) {
            await enqueueBooking({
              projectId: project.id || 'hallenbad-weingarten',
              roomId: selectedRoom.id,
              roomName: selectedRoom.name,
              itemId: mat.id,
              itemOz: mat.pos,
              itemText: mat.cleanName,
              quantity: delta,
              qu: mat.qu,
              photoUris: sessionPhotos,
              createdBy: monteur?.name || 'Monteur',
              calendarWeek: project.calendarWeek || 27,
            });

            summary.push({
              name: mat.cleanName,
              quantity: delta,
              qu: mat.qu,
            });
          }
        }
      }

      // If only photos were taken without material delta (e.g. proof inspection)
      if (summary.length === 0 && sessionPhotos.length > 0) {
        await enqueueBooking({
          projectId: project.id || 'hallenbad-weingarten',
          roomId: selectedRoom.id,
          roomName: selectedRoom.name,
          itemId: 'photo_doc',
          itemOz: 'DOKU',
          itemText: 'Foto-Belegdokumentation',
          quantity: sessionPhotos.length,
          qu: 'Fotos',
          photoUris: sessionPhotos,
          createdBy: monteur?.name || 'Monteur',
          calendarWeek: project.calendarWeek || 27,
        });

        summary.push({
          name: 'Foto-Belegdokumentation',
          quantity: sessionPhotos.length,
          qu: 'Fotos',
        });
      }

      // Save unclear / unassigned items if any
      for (const u of unclearItems) {
        await enqueueBooking({
          projectId: project.id || 'hallenbad-weingarten',
          roomId: selectedRoom.id,
          roomName: selectedRoom.name,
          itemId: u.materialId || `unclear_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          itemOz: u.itemOz || u.pos || 'UNKLAR',
          itemText: u.txt,
          quantity: u.qty,
          qu: u.qu || (String(u.qty).includes('m') ? 'm' : 'Stk'),
          photoUris: sessionPhotos,
          createdBy: monteur?.name || 'Monteur',
          calendarWeek: project.calendarWeek || 27,
          isUnclear: true,
          status: 'pending_assignment',
        });

        summary.push({
          name: `${u.txt} (Zuordnung offen)`,
          quantity: u.qty,
          qu: '',
        });
      }

      setLastSummary(summary);
      setUnclearItems([]);
      await refreshData();
      setCurrentScreen('done');
    } catch (error) {
      Alert.alert(t('errorTitle', currentLang), t('errorBookingFailed', currentLang));
    }
  };

  // -------------------------------------------------------------
  // Render Phases
  // -------------------------------------------------------------

  if (appPhase === 'loading') {
    return (
      <View style={styles.centerLoading}>
        <ActivityIndicator size="large" color={COLORS.amber} />
      </View>
    );
  }

  if (appPhase === 'activation') {
    return (
      <ActivationScreen
        currentLang={currentLang}
        branding={tenantBranding}
        onActivationSuccess={handleActivationSuccess}
        onSelectLang={handleSelectLang}
      />
    );
  }

  if (appPhase === 'login') {
    return (
      <LoginScreen
        monteur={monteur}
        branding={tenantBranding}
        currentLang={currentLang}
        onLoginSuccess={handleUnlockWithAutoSync}
        onResetDevice={() => {
          setMonteur(null);
          setProject(null);
          setAvailableProjects([]);
          setTenantBranding(null);
          setAppPhase('activation');
        }}
      />
    );
  }

  if (appPhase === 'pin') {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar barStyle="dark-content" backgroundColor={COLORS.bg} />
        <PinLockScreen
          currentLang={currentLang}
          onUnlockSuccess={handleUnlockWithAutoSync}
        />
        <SyncLoadingScreen
          visible={syncProgress.visible}
          statusText={syncProgress.text}
          progress={syncProgress.progress}
          currentLang={currentLang}
        />
      </SafeAreaView>
    );
  }

  if (appPhase === 'project_select') {
    return (
      <ProjectSelectScreen
        monteur={monteur}
        projects={availableProjects}
        currentLang={currentLang}
        onSelectLang={handleSelectLang}
        onSelectProject={handleSelectProject}
        onLogout={handleLogout}
        onRefresh={handleRefreshProjects}
      />
    );
  }

  // Main Authenticated App Flow
  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor="#F7F8FA" />

      {/* Persistent Global Header */}
      <Header
        projectName={project?.name || ''}
        subTitle={
          isLvProject(project)
            ? currentScreen === 'lv_cart'
              ? t('lvCartTitle', currentLang)
              : [project?.projectNumber, t('lvTitle', currentLang)].filter(Boolean).join(' · ')
            : [project?.projectNumber, selectedRoom?.name || project?.client].filter(Boolean).join(' · ')
        }
        branding={tenantBranding}
        isOnline={isOnline}
        currentLang={currentLang}
        onSelectLang={handleSelectLang}
        onSyncPress={handleManualSync}
        isSyncing={isSyncing}
        onSwitchProject={availableProjects.length > 1 ? handleSwitchProject : null}
        onBackToRooms={
          isLvProject(project)
            ? currentScreen === 'lv_cart'
              ? () => setCurrentScreen('lv_overview')
              : null
            : currentScreen === 'book'
            ? handleLeaveRoomDraft
            : null
        }
        onLogout={handleLogout}
      />

      {/* Screen Router */}
      <View style={styles.body}>
        {isLvProject(project) ? (
          <>
            {(currentScreen === 'lv_overview' ||
              currentScreen === 'rooms' ||
              currentScreen === 'book' ||
              currentScreen === 'photos' ||
              currentScreen === 'done') && (
              <LvOverviewScreen
                positions={materials}
                cart={lvCart}
                project={project}
                currentLang={currentLang}
                onSelectTrade={handleSelectTrade}
                onOpenCart={handleOpenLvCart}
                onQuantityChange={handleLvQuantityChange}
                onAddUnplannedItem={handleAddUnplannedToLvCart}
              />
            )}

            {currentScreen === 'lv_positions' && (
              <LvPositionsScreen
                tradeName={selectedTrade}
                positions={materials}
                cart={lvCart}
                currentLang={currentLang}
                onBack={() => setCurrentScreen('lv_overview')}
                onOpenCart={handleOpenLvCart}
                onQuantityChange={handleLvQuantityChange}
                onAddUnplannedItem={handleAddUnplannedToLvCart}
              />
            )}

            {currentScreen === 'lv_cart' && (
              <LvCartScreen
                cart={lvCart}
                project={project}
                monteur={monteur}
                currentLang={currentLang}
                onBack={() => setCurrentScreen(previousLvScreen || 'lv_overview')}
                onQuantityChange={handleLvCartItemQuantityChange}
                onRemoveItem={handleRemoveFromLvCart}
                onAddUnplannedItem={handleAddUnplannedToLvCart}
                onSubmitSection={handleSubmitSection}
              />
            )}
          </>
        ) : (
          <>
            {currentScreen === 'rooms' && (
              <RoomListScreen
                rooms={rooms}
                materials={materials}
                plans={plans}
                project={project}
                currentLang={currentLang}
                onSelectRoom={handleSelectRoom}
              />
            )}

            {currentScreen === 'book' && selectedRoom && (
              <BookingScreen
                room={selectedRoom}
                materials={materials}
                plans={plans}
                project={project}
                monteur={monteur}
                currentLang={currentLang}
                sessionQuantities={sessionQuantities}
                sessionPhotos={sessionPhotos}
                onQuantityChange={handleQuantityChange}
                photoCount={sessionPhotos.length || (selectedRoom.photos?.length || 0)}
                onGoToPhotos={() => setCurrentScreen('photos')}
                unclearItems={unclearItems}
                onAddUnclearItem={handleAddUnclearItem}
                onAddNachtrag={handleAddNachtrag}
                onCompleteRoom={handleCompleteRoom}
                onReopenRoom={handleReopenRoomWithoutPhotos}
                onOverConsumptionAlert={handleOverConsumptionAlert}
              />
            )}

            {currentScreen === 'photos' && selectedRoom && (
              <PhotoCaptureScreen
                room={selectedRoom}
                photos={sessionPhotos.length > 0 ? sessionPhotos : (selectedRoom.photos || [])}
                onAddPhoto={handleAddPhoto}
                onRemovePhoto={handleRemovePhoto}
                onSavePhotos={handleSavePhotos}
                onBackToBook={() => setCurrentScreen('book')}
                currentLang={currentLang}
              />
            )}

            {currentScreen === 'done' && (
              <DoneScreen
                room={selectedRoom}
                summaryItems={lastSummary}
                photoCount={sessionPhotos.length}
                onBackToRooms={() => {
                  setCurrentScreen('rooms');
                  setSelectedRoom(null);
                }}
                currentLang={currentLang}
              />
            )}
          </>
        )}
      </View>

      {/* Auto-Sync Overlay if triggered */}
      <SyncLoadingScreen
        visible={syncProgress.visible}
        statusText={syncProgress.text}
        progress={syncProgress.progress}
        currentLang={currentLang}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.ink,
  },
  body: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  centerLoading: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: COLORS.bg,
  },
});
