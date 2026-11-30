export type PlanLevel = 'UG' | 'EG' | 'OG' | 'DG' | 'Strangschema' | 'Sonstiges';

export interface CadVectorWall {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  strokeWidth?: number;
  layer?: string;
}

export interface CadVectorRoom {
  id?: string;
  code?: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
}

export interface CadVectorPipe {
  id?: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  type: 'cold_water' | 'warm_water' | 'drainage' | 'heating';
  color: string;
  strokeWidth: number;
  dn?: string;
  label?: string;
  layer?: string;
}

export interface CadVectorLabel {
  text: string;
  x: number;
  y: number;
  size?: number;
  color?: string;
  bold?: boolean;
}

export interface CadVectorDevice {
  type: 'wc' | 'verteiler' | 'waschtisch' | 'pumpe' | 'zähler' | string;
  x: number;
  y: number;
  label?: string;
}

export interface CadVectorData {
  viewBox: { minX: number; minY: number; width: number; height: number };
  walls: CadVectorWall[];
  rooms: CadVectorRoom[];
  pipes: CadVectorPipe[];
  labels: CadVectorLabel[];
  devices?: CadVectorDevice[];
}

export interface PlanDocument {
  id: string;
  projectId?: string;
  name: string;                    // z. B. "Montageplan UG Modell 1"
  title?: string;
  fileName: string;
  sourceFileName?: string;
  floor: PlanLevel;                // 'UG' | 'EG' | 'OG' | 'DG' | 'Strangschema' | 'Sonstiges'
  level?: PlanLevel;               // Backwards compatibility alias
  dwgUrl: string;
  pdfUrl: string;
  downloadUrl?: string;            // Backwards compatibility alias
  storagePath?: string;
  status: 'ready' | 'processing' | 'error';
  createdAt: string | any;
  uploadedAt?: string;
  originalFileName?: string;
  fileType?: 'dwg' | 'dxf' | 'pdf' | string;
  size?: number;
  pdfSize?: number;
  dwgSize?: number;
  detectedRoomsCount?: number;
  detectedLayers?: string[];
  vectorData?: CadVectorData;
  apsUrn?: string;
  notes?: string;
}

export interface Project {
  id: string;
  name: string;
  projectNumber: string;
  client: string;
  location: string;
  address?: string;
  startDate?: string;
  endDate?: string;
  trade?: string; // e.g. "Sanitär", "Heizung", "Lüftung"
  projectManagerId?: string;
  projectManager?: string; // e.g. "Florian Buck"
  projectManagerEmail?: string;
  deputyProjectManagerId?: string;
  deputyProjectManager?: string; // Vertretung Projektleiter, z. B. "Michael Weber"
  deputyProjectManagerEmail?: string;
  commercialManagerId?: string;
  commercialManager?: string; // e.g. "Sabine Müller"
  commercialManagerEmail?: string;
  deputyCommercialManagerId?: string;
  deputyCommercialManager?: string; // Vertretung Kaufmann / Kauffrau, z. B. "Andreas Schmidt"
  deputyCommercialManagerEmail?: string;
  assignedMonteurIds?: string[]; // IDs of assigned installers
  status: 'draft' | 'in_progress' | 'completed' | 'archived' | 'deleted';
  measurementMode?: 'ROOM_BASED' | 'LV_BASED';
  currency: string;
  totalPositions: number;
  totalDeliveredPercentage?: number;
  hasDwg?: boolean;
  dwgFileName?: string;
  plansCount?: number;
  plans?: PlanDocument[];
  createdAt: string;
  updatedAt?: string;
}

export interface Position {
  id: string;
  posNr: string;
  group: string;
  shortText: string;
  longText?: string;
  qty: number;
  qu: string; // unit e.g. 'm', 'Stk', 'qm', 'Paar'
  deliveredQty: number;
  installedQty?: number;
  unitPrice?: number;
  isCutMaterial?: boolean;
  status?: 'open' | 'partial' | 'completed' | 'overdelivered' | 'cancelled';
  assignedRoomNames?: string[];
  projectId?: string;
  updatedAt?: string;
  isAddendum?: boolean;
  addendumId?: string;

  // Storniert / Gestrichen (entfällt für Monteure)
  isCancelled?: boolean;
  cancelledAt?: string | null;
  cancelledBy?: string | null;

  // Für Monteur-App ausblenden (z. B. Dokumentation, Pauschalen)
  hiddenForMonteur?: boolean;

  // Erweiterungen für duale Projekt-Architektur & LV-Editor
  originalCode?: string; // Unveränderliche Positionsnummer aus GAEB (z. B. "04.07")
  displayCode?: string; // Frei editierbare Positionsnummer für Sortierung (z. B. "04.07.1")
  sortOrder?: number; // Numerischer Index für Reihenfolge
  sourceType?: 'ORIGINAL_GAEB' | 'CUSTOM_ADDED'; // Original oder manuell ergänzt
  officialTitle?: string; // Exakter Kurztext für 1:1 Rechnungsstellung
  aliasTitle?: string | null; // Anzeigename für Monteur
  monteurInfo?: string | null; // Montagehinweis für App
  tradeCategory?: string; // Gewerk / Haupttitel
  unitPriceVK?: number | null; // Verkaufspreis (nur für KAUFMANN/PROJEKTLEITER)
  orderStatus?: 'OPEN' | 'ORDERED' | 'DELIVERED'; // Bestell-/Lieferstatus
}

export interface MeasurementSectionItem {
  lvItemId: string;
  quantity: number;
  isUnplannedMaterial?: boolean;
  customDescription?: string;
  qu?: string;
  posNr?: string;
  shortText?: string;
  unitPriceVK?: number;
}

export interface MeasurementSectionPhoto {
  url: string;
  timestamp: string;
  caption?: string;
}

export interface MeasurementSection {
  id: string;
  projectId: string;
  createdAt: string;
  updatedAt?: string;
  createdBy: string;
  createdByUid?: string;
  sectionTitle: string; // z. B. "KW 48 UG Trinkwasserbereitung"
  items: MeasurementSectionItem[];
  photos: MeasurementSectionPhoto[];
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED';
  approvedAt?: string;
  approvedBy?: string;
  notes?: string;
}

export interface CatalogArticle {
  id: string;
  tenantId?: string;
  title: string;
  aliasTitle?: string | null;
  monteurInfo?: string | null;
  tradeCategory?: string;
  qu?: string;
  defaultUnitPriceVK?: number;
  usageCount?: number;
  lastUsedAt?: string;
}

export interface RoomMaterialRequirement {
  positionId: string;
  posNr: string;
  shortText: string;
  plannedQty: number;
  actualQty?: number; // tatsächlich verbaute Menge
  unitPrice?: number; // Einheitspreis aus GAEB-LV für Kosten-Delta
  qu: string;
  group?: string;
  notes?: string;
}

export interface RoomTranslations {
  ro?: string;
  pl?: string;
  hr?: string;
  [key: string]: string | undefined;
}

export interface Room {
  id: string;
  name: string;
  code: string;
  floor: 'UG' | 'EG' | 'OG' | 'DG' | string;
  areaSqm?: number;
  translations: RoomTranslations;
  source?: 'dwg' | 'manual';
  status?: 'planned' | 'in_progress' | 'completed';
  progressPercent?: number; // 0 bis 100%
  pct?: number;
  isCompleted?: boolean;
  completedAt?: string;
  completedBy?: string;
  materials?: RoomMaterialRequirement[];
  photos?: string[];
  draftQuantities?: Record<string, number>;
  completionDelta?: any[];
  sourcePlanId?: string;
  sourcePlanFileName?: string;
  updatedAt?: string;
}

export interface Alert {
  id: string;
  projectId?: string;
  roomId: string;
  roomName: string;
  materialId?: string;
  materialPos: string;
  materialName: string;
  plannedQty: number;
  requestedTotal: number;
  exceededBy: number;
  qu: string;
  reason: string;
  monteurName: string;
  status: 'open' | 'reordered' | 'billed' | 'acknowledged';
  needsReorder?: boolean;
  reorderedAt?: string;
  reorderEmailSentTo?: string;
  createdAt: string;
  updatedAt?: string;
  actionNote?: string;
}

export interface Booking {
  id: string;
  projectId: string;
  projectName?: string;
  roomId: string;
  positionId?: string;
  itemId?: string;
  positionNr?: string;
  itemOz?: string;
  positionName?: string;
  itemText?: string;
  roomName?: string;
  quantity: number;
  qu?: string;
  note?: string;
  reason?: string;
  photoUrls?: string[];
  photoUris?: string[];
  signatureUrl?: string;
  createdBy: string; // installer name or ID
  createdAt?: string;
  timestamp?: string;
  calendarWeek?: number;
  type?: string;
}

export interface Addendum {
  id: string;
  createdByUid?: string;
  projectId: string;
  roomId: string;
  roomName?: string;
  type?: 'material' | 'stunden' | 'unklar' | string;
  title: string;
  description?: string;
  quantity: number | string;
  qu?: string;
  requestedBy: string;
  status: 'pending' | 'approved' | 'rejected' | 'synced' | 'requested' | 'needs_discussion';
  note?: string;
  signature?: string | null;
  signatureUrl?: string;
  photoUrls?: string[];
  photoUris?: string[];
  itemOz?: string;
  materialId?: string;
  isOrdered?: boolean;
  isUnclear?: boolean;
  createdAt: string;
  syncedAt?: string;
  updatedAt?: string;
  rejectionReason?: string;
  approvalType?: 'in_stock' | 'reordered';
  reorderedQty?: number;
  requestedAt?: string;
  requestedTo?: string;
  requestedToEmail?: string;
  commercialApprovedBy?: string;
  commercialApprovedAt?: string;
  commercialNote?: string;
  discussionHistory?: { author: string; role: string; note: string; at: string }[];
  isNewMaterial?: boolean;
  createdByRole?: 'bauleiter' | 'monteur' | 'admin' | string;
  deviationSource?: 'gaeb_vs_dwg' | 'monteur' | 'manual' | string;
  unitPrice?: number;
  totalPrice?: number;
  lvPositionId?: string;
  lvPosNr?: string;
  isLvPosition?: boolean;
  targetRoomId?: string;
  targetRoomName?: string;
  isHidden?: boolean;
}

export interface PlanDeviationItem {
  id: string;
  roomId: string;
  roomName: string;
  roomCode?: string;
  floor?: string;
  positionId?: string;
  posNr: string;
  materialName: string;
  qu: string;
  unitPrice: number;
  plannedQty: number;
  actualQty: number;
  deltaQty: number; // >0 Mehrverbrauch, <0 Minderverbrauch
  deviationType: 'overconsumption' | 'underconsumption';
  isRoomCompleted: boolean;
  status: 'open' | 'reordered' | 'acknowledged' | 'billed';
  reorderedAt?: string;
  actionNote?: string;
}

export type UserRole = 'admin' | 'projektleiter' | 'bauleiter' | 'kaufmaennisch' | 'monteur';

export interface User {
  id: string;
  name: string;
  role: UserRole;
  email?: string;
  password?: string;
  phone?: string;
  pin?: string; // 4-digit PIN for installer app
  assignedProjectIds?: string[];
  defaultLanguage?: 'de' | 'ro' | 'pl' | 'hr';
  status?: 'active' | 'inactive';
  createdAt?: string;
}

// -------------------------------------------------------------
// AUFMASS ERSTELLEN & HISTORIE (Unveränderliche Snapshots)
// -------------------------------------------------------------

export interface AufmassMaterialItem {
  positionId: string;
  posNr: string;
  shortText: string;
  group?: string;
  qu: string;
  unitPrice: number;
  plannedQty: number;              // Geplant laut Projekt
  totalInstalledUpToDate: number;  // Kumuliert bis Stichtag verbaut
  periodInstalledQty: number;      // Delta in diesem Zeitraum verbaut
  totalCost: number;               // periodInstalledQty * unitPrice
}

export interface AufmassRoomPosition {
  positionId: string;
  posNr: string;
  shortText: string;
  group?: string;
  qu: string;
  unitPrice: number;
  plannedQty: number;
  installedInPeriod: number;
  totalInstalledToDate: number;
  isOverconsumption: boolean;
  excessQty: number;
  reason?: string;                 // Begründung aus Alert / Monteurbuchung
  isExtraPosition?: boolean;       // Zusatzposition (außerplanmäßig)
  causedBy?: string;               // Verursacher: "Monteur" | "Kunde" | "Architekt" | "Bauleitung"
  specialType?: 'mehrverbrauch' | 'zusatzmaterial' | 'planabweichung';
}

export interface AufmassRoomData {
  roomId: string;
  roomName: string;
  roomCode: string;
  floor: string;
  isCompleted: boolean;
  progressPercent?: number; // 0 bis 100%
  positions: AufmassRoomPosition[];
  plannedPositions?: AufmassRoomPosition[]; // Planmäßig verbaut (laut Plan)
  specialPositions?: AufmassRoomPosition[]; // Sonderposten (Zusätzlich verbaut)
}

export interface AufmassDocument {
  id: string;
  projectId: string;
  projectName: string;
  aufmassNumber: string;           // z. B. "AUF-2026-001"
  dateFrom: string;                // YYYY-MM-DD
  dateTo: string;                  // YYYY-MM-DD (Stichtag)
  createdAt: string;               // ISO Timestamp
  createdBy: string;               // Name des Erstellers
  notes?: string;
  totalItemsCount: number;
  totalPeriodVolume: number;       // Abrechnungswert im Zeitraum (€)
  summaryItems: AufmassMaterialItem[];
  roomsData: AufmassRoomData[];
}
