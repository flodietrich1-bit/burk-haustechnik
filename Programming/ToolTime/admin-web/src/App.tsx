import { useState, useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { FolderPlus, Plus } from 'lucide-react';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import type { TabType } from './components/Sidebar';
import { MaterialTable } from './components/MaterialTable';
import { GaebVsDwgView } from './components/GaebVsDwgView';
import { RoomManager } from './components/RoomManager';
import { LiveFeed } from './components/LiveFeed';
import { AddendumsView } from './components/AddendumsView';
import { AnalyticsView } from './components/AnalyticsView';
import { UnifiedDeviationsView } from './components/deviations/UnifiedDeviationsView';
import { MeasurementSectionsView } from './components/sections/MeasurementSectionsView';
import { AufmassView } from './components/AufmassView';
import { ProjectSettingsView } from './components/ProjectSettingsView';
import { TenantMembersView } from './components/TenantMembersView';
import { GaebUploader } from './components/GaebUploader';
import { NewProjectModal } from './components/NewProjectModal';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { DeleteProjectConfirmModal } from './components/DeleteProjectConfirmModal';
import { exportMaterialReportToExcel } from './services/excelExporter';
import { 
  DEFAULT_PROJECT_ID,
  listenToProjects,
  listenToProject,
  listenToPositions,
  listenToRooms,
  listenToBookings,
  listenToAddendums,
  listenToAlerts,
  listenToUsers,
  getLocalUsers,
  getLocalProjects,
  getMaterialActualQty,
  deleteProject
} from './services/firestoreService';
import { subscribeMeasurementSections } from './services/measurementSectionService';
import type { Project, Position, Room, Booking, Addendum, Alert, User, MeasurementSection } from './types';
import { brandBackgroundColor, brandTextAccentColor, readableTextColor, type TenantBranding } from './types/branding';
import { api } from './services/apiClient';
import { isAddendumTodoForRole } from './utils/addendumWorkflow';

function pickLatestProject(list: Project[]): Project | null {
  if (!list || list.length === 0) return null;
  return [...list].sort((a, b) => {
    const timeA = Math.max(new Date(a.updatedAt || 0).getTime() || 0, new Date(a.createdAt || 0).getTime() || 0);
    const timeB = Math.max(new Date(b.updatedAt || 0).getTime() || 0, new Date(b.createdAt || 0).getTime() || 0);
    return timeB - timeA;
  })[0];
}

interface AppProps { authenticatedUser: User; tenantId: string; branding: TenantBranding | null; onLogout: () => void; }

export function App({ authenticatedUser: currentUser, tenantId, branding, onLogout }: AppProps) {
  const activeProjectStorageKey = `tooltime_${tenantId}_active_project_id`;
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState<boolean>(false);
  const [projects, setProjects] = useState<Project[]>(() => getLocalProjects());
  const [projectsLoaded, setProjectsLoaded] = useState<boolean>(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(() => {
    const saved = localStorage.getItem(activeProjectStorageKey);
    if (saved) return saved;
    const initial = getLocalProjects();
    return pickLatestProject(initial)?.id || DEFAULT_PROJECT_ID;
  });

  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [measurementSections, setMeasurementSections] = useState<MeasurementSection[]>([]);
  const [tenantMaterialEvents, setTenantMaterialEvents] = useState<Booking[]>([]);
  const [addendums, setAddendums] = useState<Addendum[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [users, setUsers] = useState<User[]>(() => getLocalUsers());

  const [activeTab, setActiveTab] = useState<TabType>('positions');
  const deepLink = useMemo(() => new URLSearchParams(window.location.search), []);
  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (deepLinkApplied.current) return;
    const requestedProject = deepLink.get('project');
    if (requestedProject && !projects.some(project => project.id === requestedProject)) return;
    if (requestedProject) setSelectedProjectId(requestedProject);
    if (deepLink.get('tab') === 'addendums') setActiveTab('addendums');
    deepLinkApplied.current = true;
  }, [deepLink, projects]);
  const [searchTerm] = useState<string>('');
  const [isImportOpen, setIsImportOpen] = useState<boolean>(false);
  const [isNewProjectOpen, setIsNewProjectOpen] = useState<boolean>(false);
  const [projectPromptShake, setProjectPromptShake] = useState(0);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState<boolean>(false);
  const [isDeletingProject, setIsDeletingProject] = useState<boolean>(false);
  const [focusedAddendumId, setFocusedAddendumId] = useState<string | null>(null);

  const handleNavigateToAddendum = (addendumId: string) => {
    setFocusedAddendumId(addendumId);
    setActiveTab('addendums');
  };

  // 1. Listen to all projects & users
  useEffect(() => {
    const unsubProjects = listenToProjects((list, isLoaded) => {
      setProjects(list);
      if (isLoaded !== false) {
        setProjectsLoaded(true);
      }
    }, currentUser.role);

    const unsubUsers = listenToUsers((list) => {
      setUsers(list);
    });

    return () => {
      unsubProjects();
      unsubUsers();
    };
  }, [tenantId, currentUser.id, currentUser.role]);

  useEffect(() => {
    if (currentUser.role !== 'admin' || !selectedProjectId) {
      setTenantMaterialEvents([]);
      return;
    }
    let active = true;
    const refresh = () => {
      void api<Booking[]>(`/tenants/${tenantId}/material-events?projectId=${encodeURIComponent(selectedProjectId)}`)
        .then(events => { if (active) setTenantMaterialEvents(events); })
        .catch(() => {});
    };
    refresh();
    const interval = window.setInterval(refresh, 30000);
    return () => { active = false; window.clearInterval(interval); };
  }, [tenantId, currentUser.role, selectedProjectId]);

  // The tenant API returns only projects the signed-in member may access.
  const accessibleProjects = projects;

  // Keep selected project aligned with accessible projects (wait until projectsLoaded to avoid wiping localStorage on F5)
  useEffect(() => {
    if (!currentUser || !projectsLoaded) return;
    if (accessibleProjects.length > 0) {
      if (!selectedProjectId || !accessibleProjects.some(p => p.id === selectedProjectId)) {
        const saved = localStorage.getItem(activeProjectStorageKey);
        if (saved && accessibleProjects.some(p => p.id === saved)) {
          setSelectedProjectId(saved);
        } else {
          const latest = pickLatestProject(accessibleProjects);
          if (latest) {
            setSelectedProjectId(latest.id);
          }
        }
      }
    } else {
      localStorage.removeItem(activeProjectStorageKey);
      setSelectedProjectId('');
      setActiveProject(null);
    }
  }, [accessibleProjects, selectedProjectId, currentUser, projectsLoaded, activeProjectStorageKey]);

  // Guard against non-admin accessing 'users' tab
  useEffect(() => {
    if (currentUser && currentUser.role !== 'admin' && activeTab === 'users') {
      setActiveTab('positions');
    }
  }, [currentUser, activeTab]);

  // 2. Listen to active project data whenever selectedProjectId changes
  useEffect(() => {
    if (!selectedProjectId) {
      setActiveProject(null);
      setPositions([]);
      setRooms([]);
      setBookings([]);
      setMeasurementSections([]);
      setAddendums([]);
      setAlerts([]);
      return;
    }

    localStorage.setItem(activeProjectStorageKey, selectedProjectId);

    const unsubProject = listenToProject(selectedProjectId, setActiveProject);
    const unsubPositions = listenToPositions(selectedProjectId, setPositions);
    const unsubRooms = listenToRooms(selectedProjectId, setRooms);
    const unsubBookings = listenToBookings(selectedProjectId, setBookings);
    const unsubSections = subscribeMeasurementSections(selectedProjectId, setMeasurementSections);
    const unsubAddendums = listenToAddendums(selectedProjectId, setAddendums);
    const unsubAlerts = listenToAlerts(selectedProjectId, setAlerts);

    return () => {
      unsubProject();
      unsubPositions();
      unsubRooms();
      unsubBookings();
      unsubSections();
      unsubAddendums();
      unsubAlerts();
    };
  }, [selectedProjectId, activeProjectStorageKey]);

  const handleSelectProject = (id: string) => {
    setSelectedProjectId(id);
  };

  const handleProjectCreated = (newProjectId: string) => {
    setSelectedProjectId(newProjectId);
    setActiveTab('positions');
  };

  const handleExport = () => {
    exportMaterialReportToExcel(
      activeProject?.name || 'Bauvorhaben',
      positions,
      bookings,
      rooms,
      alerts,
      addendums
    );
  };

  const handleRequestDeleteProject = () => {
    if (!activeProject) return;
    setIsDeleteModalOpen(true);
  };

  const handleConfirmDeleteProject = async () => {
    if (!activeProject) return;
    setIsDeletingProject(true);
    const deletedId = activeProject.id;
    try {
      // 1. Immediate optimistic UI update
      setProjects(prev => prev.filter(p => p.id !== deletedId));
      setIsDeleteModalOpen(false);

      const remaining = accessibleProjects.filter(p => p.id !== deletedId);
      if (remaining.length > 0) {
        setSelectedProjectId(remaining[0].id);
        setActiveProject(remaining[0]);
      } else {
        setSelectedProjectId('');
        setActiveProject(null);
      }

      // 2. Perform background delete in Firestore & local caches
      await deleteProject(deletedId);
    } catch (err: any) {
      console.error('Fehler beim Löschen des Projekts:', err);
      alert('Fehler beim Löschen des Projekts: ' + (err?.message || err));
    } finally {
      setIsDeletingProject(false);
    }
  };

  const openAddendumsCount = useMemo(() => {
    return addendums.filter(a => currentUser && isAddendumTodoForRole(a, currentUser.role)).length;
  }, [addendums, currentUser?.role]);
  
  // Reorders and deviation count (distinct positions with genuine deviation or active alert)
  const reordersCount = useMemo(() => {
    const posDeltaMap = new Map<string, number>();

    rooms.forEach(room => {
      const isExplicitlyUnlocked = room.isCompleted === false || room.status === 'in_progress';
      const isCompleted = !isExplicitlyUnlocked && (room.status === 'completed' || room.isCompleted === true || ((room as any).pct === 100));

      (room.materials || []).forEach(m => {
        let actual = getMaterialActualQty(m, room, bookings);
        const planned = Number(m.plannedQty) || 0;

        const roomAlert = alerts.find(a => 
          ((a.roomId && (a.roomId === room.id || a.roomId === room.code)) || (a.roomName && room.name && a.roomName.toLowerCase() === room.name.toLowerCase())) &&
          ((a.materialPos && a.materialPos === m.posNr) || (a.materialId && a.materialId === m.positionId) || (a.materialName && m.shortText && a.materialName.toLowerCase() === m.shortText.toLowerCase()))
        );

        if (roomAlert && (roomAlert.status === 'open' || roomAlert.status === 'reordered')) {
          if (roomAlert.requestedTotal && Number(roomAlert.requestedTotal) > actual) {
            actual = Number(roomAlert.requestedTotal);
          } else if (roomAlert.exceededBy && actual <= planned) {
            actual = planned + Number(roomAlert.exceededBy);
          }
        }

        const diff = actual - planned;
        const isOver = diff > 0;
        const isUnderCompleted = diff < 0 && isCompleted;

        if (isOver || isUnderCompleted) {
          const key = m.posNr || m.positionId || m.shortText;
          posDeltaMap.set(key, (posDeltaMap.get(key) || 0) + diff);
        }
      });
    });

    const activePositions = new Set<string>();
    posDeltaMap.forEach((netDelta, key) => {
      if (netDelta !== 0) {
        activePositions.add(key);
      }
    });

    alerts.forEach(a => {
      if (a.status === 'open' || a.status === 'reordered') {
        activePositions.add(a.materialPos || a.materialId || a.materialName);
      }
    });

    if (activeProject?.measurementMode === 'LV_BASED' || (measurementSections.length > 0 && rooms.length === 0)) {
      measurementSections.forEach(sec => {
        (sec.items || []).forEach((item, idx) => {
          if (item.isUnplannedMaterial && (Number(item.quantity) || 0) > 0) {
            activePositions.add(`unplanned_${sec.id}_${idx}`);
          }
        });
      });

      positions.forEach(pos => {
        if (pos.isCancelled || pos.status === 'cancelled') return;
        const planned = Number(pos.qty) || 0;
        let submittedSectionQty = 0;
        let draftQty = 0;
        measurementSections.forEach(sec => {
          const isDraft = sec.status === 'DRAFT';
          (sec.items || []).forEach(item => {
            if (item.isUnplannedMaterial) return;
            const matchesPos = (item.lvItemId && item.lvItemId === pos.id) || (item.posNr && item.posNr === pos.posNr);
            if (matchesPos) {
              const q = Number(item.quantity) || 0;
              if (q > 0) {
                if (isDraft) draftQty += q;
                else submittedSectionQty += q;
              }
            }
          });
        });
        let standaloneBookingQty = 0;
        bookings.forEach(b => {
          const posId = b.positionId || (b as any).itemId;
          const posNr = b.positionNr || (b as any).itemOz;
          if (posId === pos.id || (posNr && posNr === pos.posNr)) {
            standaloneBookingQty += Number(b.quantity) || 0;
          }
        });
        const totalActual = Math.max(Number(pos.installedQty) || 0, standaloneBookingQty, submittedSectionQty) + draftQty;
        if (totalActual > planned) {
          activePositions.add(pos.posNr || pos.id);
        }
      });
    }

    return activePositions.size;
  }, [rooms, bookings, alerts, positions, measurementSections, activeProject?.measurementMode]);

  // GAEB vs DWG deviations count (positions where verplante Menge in Räumen != GAEB LV-Menge)
  const gaebVsDwgDeviationsCount = useMemo(() => {
    let count = 0;
    positions.forEach(pos => {
      const gaebQty = Number(pos.qty) || 0;
      let dwgQty = 0;
      rooms.forEach(r => {
        (r.materials || []).forEach(m => {
          const isMatch = 
            (m.positionId && m.positionId === pos.id) ||
            (m.posNr && m.posNr === pos.posNr) ||
            (m.shortText && pos.shortText && m.shortText.trim().toLowerCase() === pos.shortText.trim().toLowerCase());
          if (isMatch) {
            dwgQty += Number(m.plannedQty) || 0;
          }
        });
      });
      // Wenn in den Räumen verplant und es weicht vom GAEB-Soll ab
      if (dwgQty > 0 && dwgQty !== gaebQty) {
        count++;
      }
    });
    return count;
  }, [positions, rooms]);

  return (
    <div className="tenant-cockpit min-h-screen bg-white flex flex-col antialiased" style={{ '--tenant-primary': branding?.primaryColor || '#7437D9', '--tenant-primary-surface': brandBackgroundColor(branding?.primaryColor || '#7437D9'), '--tenant-primary-text': readableTextColor(branding?.primaryColor || '#7437D9'), '--tenant-secondary': brandTextAccentColor(branding?.secondaryColor || '#1F1A4D') } as CSSProperties}>
      {/* Top Navigation: Streamlined with Project Switcher, New Project & Alerts */}
      <Header
        branding={branding}
        projects={accessibleProjects}
        activeProject={activeProject}
        currentUser={currentUser}
        alerts={alerts}
        addendums={addendums}
        onSelectProject={handleSelectProject}
        onOpenNewProject={() => setIsNewProjectOpen(true)}
        onOpenChangePassword={() => setIsChangePasswordOpen(true)}
        onLogout={() => {
          onLogout();
        }}
        onNavigateToAddendum={handleNavigateToAddendum}
      />

      {/* Main Layout */}
      <div className="flex-1 flex overflow-hidden max-w-[1920px] w-full mx-auto">
        {/* Sidebar with PROJEKT and ACCOUNT categories */}
        <Sidebar
          branding={branding}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          onProjectTabWithoutProject={() => setProjectPromptShake((count) => count + 1)}
          openAddendumsCount={openAddendumsCount}
          totalPositionsCount={positions.length}
          totalRoomsCount={rooms.length}
          reordersCount={reordersCount}
          gaebVsDwgDeviationsCount={gaebVsDwgDeviationsCount}
          currentUser={currentUser}
          onExport={handleExport}
          hasActiveProject={Boolean(activeProject)}
          onDeleteProject={currentUser.role === 'admin' ? handleRequestDeleteProject : undefined}
          measurementMode={activeProject?.measurementMode}
        />

        {/* Content Area */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 md:py-8">
          <div className="w-full space-y-6">
            
            {/* If no project is selected and not on User-Admin tab */}
            {!activeProject && activeTab !== 'users' ? (
              <div className="bg-white rounded-3xl border border-slate-200 p-8 sm:p-14 text-center max-w-2xl mx-auto shadow-sm space-y-6 my-8 animate-in fade-in zoom-in-95 duration-200">
                <div className="w-16 h-16 rounded-2xl bg-blue-50 text-[#3B82C4] flex items-center justify-center mx-auto shadow-inner">
                  <FolderPlus className="w-8 h-8" />
                </div>
                <div className="space-y-2">
                  <h2 className="text-2xl font-black text-slate-900 tracking-tight">
                    Kein aktives Bauvorhaben
                  </h2>
                  <p className="text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                    {currentUser.role === 'admin'
                      ? 'Alle Testdaten wurden geleert. Sie können jetzt ein komplett frisches Projekt (z. B. das Einfamilienhaus) in 3 einfachen Schritten anlegen.'
                      : 'Aktuell ist Ihnen kein Bauvorhaben zugewiesen. Bitte wenden Sie sich an einen Administrator.'}
                  </p>
                </div>

                {currentUser.role === 'admin' && (
                  <div className="pt-2">
                    <button
                      key={projectPromptShake}
                      onClick={() => setIsNewProjectOpen(true)}
                      className={`inline-flex items-center space-x-2 bg-[#3B82C4] hover:bg-[#2B6EB0] text-white px-7 py-3.5 rounded-2xl text-sm font-bold shadow-lg shadow-blue-500/25 transition-all hover:scale-[1.02] active:scale-[0.98] ${projectPromptShake ? 'project-create-shake' : ''}`}
                    >
                      <Plus className="w-5 h-5" />
                      <span>Neues Projekt anlegen (3 Schritte)</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>

                {/* TAB: Positions */}
                {activeTab === 'positions' && (
                  <MaterialTable
                    positions={positions}
                    bookings={bookings}
                    rooms={rooms}
                    searchTerm={searchTerm}
                    projectId={selectedProjectId}
                    currentUser={currentUser}
                    project={activeProject}
                    sections={measurementSections}
                  />
                )}

                {/* TAB: GAEB vs DWG (Planungsvergleich - only ROOM_BASED) */}
                {activeTab === 'gaeb_vs_dwg' && activeProject?.measurementMode !== 'LV_BASED' && (
                  <GaebVsDwgView
                    projectId={selectedProjectId}
                    projectName={activeProject?.name}
                    positions={positions}
                    rooms={rooms}
                    addendums={addendums}
                    currentUser={currentUser}
                    onNavigateToAddendums={() => setActiveTab('addendums')}
                  />
                )}

                {/* TAB: Rooms & Floors - only ROOM_BASED */}
                {activeTab === 'rooms' && activeProject?.measurementMode !== 'LV_BASED' && (
                  <RoomManager
                    projectId={selectedProjectId}
                    projectName={activeProject?.name}
                    rooms={rooms}
                    positions={positions}
                    bookings={bookings}
                  />
                )}

                {/* TAB: Eingereichte Aufmaß-Abschnitte (LV_BASED Mode) */}
                {activeTab === 'sections' && (
                  <MeasurementSectionsView
                    projectId={selectedProjectId}
                    projectName={activeProject?.name}
                    positions={positions}
                    currentUser={currentUser}
                  />
                )}

                {/* TAB: Bookings Live Feed */}
                {activeTab === 'bookings' && (
                  <LiveFeed
                    bookings={bookings}
                    globalMaterialEvents={tenantMaterialEvents.filter(e => !selectedProjectId || !e.projectId || e.projectId === selectedProjectId)}
                    projectId={selectedProjectId}
                    rooms={rooms}
                    positions={positions}
                    sections={measurementSections}
                  />
                )}

                {/* TAB: Addendums */}
                {activeTab === 'addendums' && (
                  <AddendumsView
                    addendums={addendums}
                    projectId={selectedProjectId}
                    project={activeProject}
                    rooms={rooms}
                    positions={positions}
                    bookings={bookings}
                    currentUser={currentUser}
                    focusedItemId={focusedAddendumId || deepLink.get('item')}
                  />
                )}

                {/* TAB: Abweichungen (Zentraler Abweichungs-Pool) */}
                {activeTab === 'reorders' && (
                  <UnifiedDeviationsView
                    projectId={selectedProjectId}
                    project={activeProject}
                    positions={positions}
                    rooms={rooms}
                    bookings={bookings}
                    alerts={alerts}
                    sections={measurementSections}
                    currentUser={currentUser}
                  />
                )}

                {/* TAB: Aufmaß erstellen (NEW) */}
                {activeTab === 'aufmass' && (
                  <AufmassView
                    projectId={selectedProjectId}
                    project={activeProject}
                    positions={positions}
                    rooms={rooms}
                    bookings={bookings}
                    alerts={alerts}
                    addendums={addendums}
                    currentUser={currentUser}
                  />
                )}

                {/* TAB: Analytics */}
                {activeTab === 'analytics' && (
                  <AnalyticsView
                    positions={positions}
                    bookings={bookings}
                    sections={measurementSections}
                  />
                )}

                {/* TAB: Project Settings (NEW) */}
                {activeTab === 'project_settings' && (
                  <ProjectSettingsView
                    project={activeProject}
                    users={users}
                    currentUser={currentUser}
                    onDeleteProject={currentUser.role === 'admin' ? handleRequestDeleteProject : undefined}
                  />
                )}
              </>
            )}

            {/* TAB: User & Role Admin (Admin only) */}
            {activeTab === 'users' && currentUser.role === 'admin' && (
              <TenantMembersView tenantId={tenantId} projects={projects} />
            )}

          </div>
        </main>
      </div>

      {/* GAEB Upload Modal (to existing project) */}
      <GaebUploader
        projectId={selectedProjectId}
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onSuccess={() => setActiveTab('positions')}
      />

      {/* New Project Wizard Modal (3 Steps) - Admin only */}
      {currentUser.role === 'admin' && (
        <NewProjectModal
          isOpen={isNewProjectOpen}
          onClose={() => setIsNewProjectOpen(false)}
          onProjectCreated={handleProjectCreated}
          users={users}
        />
      )}

      {/* Change Password Modal (for all logged in users, including Bauleiter) */}
      <ChangePasswordModal
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
        currentUser={currentUser}
      />

      {/* Delete Project Confirmation Modal */}
      <DeleteProjectConfirmModal
        isOpen={isDeleteModalOpen}
        projectName={activeProject?.name || ''}
        isDeleting={isDeletingProject}
        onConfirm={handleConfirmDeleteProject}
        onCancel={() => setIsDeleteModalOpen(false)}
      />
    </div>
  );
}

export default App;
