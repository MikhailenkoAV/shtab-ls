"use client";

import dynamic from "next/dynamic";
import { ChangeEvent, FormEvent, useEffect, useCallback, useMemo, useRef, useState } from "react";
import { activityUsesTime as usesTime, isRestNeutralActivity, normalizeActivityTiming } from "./activity-rules";
import { AIRCRAFT_OPERATORS, AircraftConfig, AircraftOperator, aircraftNumbersByType, canonicalAircraftType, DEFAULT_AIRCRAFT_FLEET, normalizeAircraftOperators, toggleAircraftOperator } from "./aircraft-rules";
import { normalizeTrainingRecord } from "./training-record-rules";
import {
  downloadEmploymentReport,
  downloadFlightReport,
  downloadMonthlyFlightReport,
  downloadSummaryFlightReport,
} from "./monthly-report";
import {
  CUMULATIVE_APPEND_START,
  SourceWorkbookData,
  downloadCumulativeFlightExcel,
} from "./cumulative-flight-report";
import type { PlanEditRequest } from "./monthly-plan";
import { DEFAULT_AUTO_PLAN_OPTIONS, normalizeAutoPlanOptions } from "./monthly-auto-plan-rules";
import type { AutoPlanOptions } from "./monthly-auto-plan-rules";

import {
  aircraftTypeForNumber,
  planBusyLabels,
  planRoleLabels,
  PlanAssignment,
  PlanBusyEntry,
} from "./monthly-plan-rules";
import type { CertificationRecord, ImportPayload } from "./personal-files";
const ImportAviabitModal = dynamic(() => import("./personal-files").then((module) => module.ImportAviabitModal), { loading: () => <Loading /> });

import {
  AWAY_FROM_BASE_DAILY_REST_MINUTES,
  calculateRestIssues,
  calculateWeeklyRestWarnings,
  isSundayDate,
  restMinutesAroundDate,
  RestDayInput,
  RestIntervalInput,
  RestIssue,
  WeeklyRestWarning,
} from "./rest-rules";
import { groupedDateCells } from "./journal-rules";

import { ImportedWorkTimeShift, mergeImportedWorkTime } from "./work-time-import-rules";


import {
  buildControlRows,
  compareAttentionDates,
  isControlAttention,
} from "./control-journal-rules";
import { crewSeats, expandLinkedCrewShifts, linkedCrewPersonId, linkedCrewSeat } from "./crew-rules";
import type { CrewSeat } from "./crew-rules";
import { dashboardRows, isCurrentMonthDate } from "./dashboard-rules";
import { aircraftUsageSummary, readinessSummary, workloadSummary } from "./dashboard-infographics";
import { WorkTimeDashboard } from "./work-time-dashboard";
import type { WorkTimeDashboardInput } from "./work-time-dashboard-rules";
import { backupFileName } from "./backup-rules";
import {
  backupChecksum,
  changedDataSections,
  RecoveryCheckpoint,
  TrashEntry,
  TrashKind,
  validateBackupEnvelope,
} from "./recovery-rules";
import { mergeWorkspaceWithConflicts, resolveWorkspaceConflicts, WorkspaceConflict, workspaceChanged } from "./cloud-sync";
import { workspaceSaveStatus } from "./save-status-rules";
import { BackupPreviewDialog, SyncConflictDialog } from "./workspace-safety-dialogs";
import { MobileNavigation } from "./mobile-navigation";
import { TrainingHome } from "./training-home";
import { workspaceKey } from "./workspace-storage-rules";
import { appendMissingRecords, restorePersonShifts } from "./person-recovery-rules";
import { externalFlightsForReport } from "./external-flight-rules";
import { ResizableJournalTable } from "./resizable-journal-table";
import { changeEmploymentStatus, EmploymentEvent } from "./employment-rules";
import { EmploymentHistory, EmploymentStatusDialog } from "./employment-status";

import { AircraftDocumentRecord, normalizeAircraftDocument } from "./aircraft-documents-rules";
import {
  DocumentPersonProfile,
  DocumentRegistryRecord,
  DocumentSettings,
  EMPTY_DOCUMENT_PROFILE,
  EMPTY_DOCUMENT_SETTINGS,
  normalizeDocumentSettings,
  MedicalReferralRecord,
} from "./documentation-rules";
import { ExternalFlightRecord, FlightBookBaseline } from "./flight-book-rules";
import { employeeReadiness, EmployeeReadiness, readinessBlockReason, readinessForOperator } from "./readiness-rules";




import type { Session } from "@supabase/supabase-js";
import { supabase } from "./cloud-client";
import { CloudLogin, CloudMigration } from "./cloud-access";
import {
  DEFAULT_PERSONAL_DOCUMENT_DEFINITIONS,
  migratePersonalDocumentDefinitions,
  normalizePilotPersonalProfile,
  PERSONAL_DOCUMENT_DEFINITIONS_VERSION,
  PersonalDocumentDefinition,
  PilotPersonalProfile,
} from "./pilot-profile-rules";

const MonthlyPlanView = dynamic(() => import("./monthly-plan").then((module) => module.MonthlyPlanView), { loading: () => <Loading /> });

const ActualPlanView = dynamic(() => import("./actual-plan").then((module) => module.ActualPlanView), { loading: () => <Loading /> });

const PersonalFilesView = dynamic(() => import("./personal-overview").then((module) => module.PersonalFilesView), { loading: () => <Loading /> });

const WorkTimeImportModal = dynamic(() => import("./work-time-import").then((module) => module.WorkTimeImportModal), { loading: () => <Loading /> });

const FlightTaskImportModal = dynamic(() => import("./flight-task-import").then((module) => module.FlightTaskImportModal), { loading: () => <Loading /> });

const ControlJournalView = dynamic(() => import("./control-journal").then((module) => module.ControlJournalView), { loading: () => <Loading /> });

const DocumentationView = dynamic(() => import("./documentation").then((module) => module.DocumentationView), { loading: () => <Loading /> });

const CrewDeploymentView = dynamic(() => import("./crew-deployment").then((module) => module.CrewDeploymentView), { loading: () => <Loading /> });

const TrainingMatrixView = dynamic(() => import("./training-matrix").then((module) => module.TrainingMatrixView), { loading: () => <Loading /> });

const ImportCenterView = dynamic(() => import("./import-center").then((module) => module.ImportCenterView), { loading: () => <Loading /> });

const AnalyticsView = dynamic(() => import("./analytics").then((module) => module.AnalyticsView), { loading: () => <Loading /> });

type View = "dashboard" | "shifts" | "people" | "personal" | "control" | "crew" | "training" | "import" | "analytics" | "planning" | "actual" | "documentation" | "settings";
type Activity = "flight" | "trip" | "office" | "periodic_training" | "ground_training" | "standby" | "vacation" | "dayoff";
type Seat = CrewSeat;

type Qualification = {
  id: string;
  operators: string[];
  aircraftTypes: string[];
  seats: string[];
  nightAircraftTypes: string[];
};
type Person = { id: string; name: string; position: string; permissions: string[]; aircraftTypes: string[]; qualifications: Qualification[]; active: boolean; monthlyPlanEnabled?: boolean; employmentHistory?: EmploymentEvent[] };
type Segment = {
  id: string; aircraft: string; aircraftType?: string; seat: Seat; purpose: string;
  dutyStart: string; dutyEnd: string; flightMinutes: number; nightMinutes: number; splitShift: boolean;
  dayLandings?: number; nightLandings?: number;
  excludedWorkMinutes?: number;
  splitGroupId?: string; splitPart?: 1 | 2;
  commanderPersonId?: string;
  crewSeat?: Seat;
  crewPairing?: "instructor_commander" | "pic_pilot";
};
type Shift = {
  id: string; personId: string; date: string; activity: Activity; start: string; workMinutes: number;
  segments: Segment[]; note: string; createdAt: string;
  periodId?: string; periodStart?: string; periodEnd?: string;
  periodActivity?: Activity; periodNote?: string;
  linkedSourceShiftId?: string; linkedPrimaryPersonId?: string;
  awayFromBase?: boolean;
};
type ShiftDraft = Omit<Shift, "id" | "createdAt" | "periodId" | "periodStart" | "periodEnd" | "periodActivity" | "periodNote"> & { dateTo?: string };
type CompanySettings = {
  fullName: string;
  shortName: string;
  inn: string;
  kpp: string;
  ogrn: string;
  legalAddress: string;
  actualAddress: string;
  chiefOfStaff: string;
  deputyFlightOperations: string;
  generalDirector: string;
};
type DashboardAlert = {
  id: string;
  severity: "danger" | "warning";
  title: string;
  detail: string;
  sortDate: string;
};
type AppData = {
  autoPlanOptions: AutoPlanOptions;
  people: Person[];
  shifts: Shift[];
  certifications: CertificationRecord[];
  planAssignments: PlanAssignment[];
  planBusyEntries: PlanBusyEntry[];
  settings: CompanySettings;
  documentRegistry: DocumentRegistryRecord[];
  medicalReferrals: MedicalReferralRecord[];
  documentProfiles: Record<string, DocumentPersonProfile>;
  documentSettings: DocumentSettings;
  flightBookBaselines: FlightBookBaseline[];
  externalFlightRecords: ExternalFlightRecord[];
  aircraftDocuments: AircraftDocumentRecord[];
  aircraftFleet: AircraftConfig[];
  cumulativeFlightSource: SourceWorkbookData | null;
  personalProfiles: Record<string, PilotPersonalProfile>;
  personalDocumentDefinitions: PersonalDocumentDefinition[];
  personalDocumentDefinitionsVersion: number;
  trash: TrashEntry[];
};

const EMPTY_SETTINGS: CompanySettings = {
  fullName: "",
  shortName: "",
  inn: "",
  kpp: "",
  ogrn: "",
  legalAddress: "",
  actualAddress: "",
  chiefOfStaff: "",
  deputyFlightOperations: "",
  generalDirector: "",
};
const EMPTY_DATA: AppData = {
  autoPlanOptions: DEFAULT_AUTO_PLAN_OPTIONS,
  people: [],
  shifts: [],
  certifications: [],
  planAssignments: [],
  planBusyEntries: [],
  settings: EMPTY_SETTINGS,
  documentRegistry: [],
  medicalReferrals: [],
  documentProfiles: {},
  documentSettings: EMPTY_DOCUMENT_SETTINGS,
  flightBookBaselines: [],
  externalFlightRecords: [],
  aircraftDocuments: [],
  aircraftFleet: DEFAULT_AIRCRAFT_FLEET,
  cumulativeFlightSource: null,
  personalProfiles: {},
  personalDocumentDefinitions: DEFAULT_PERSONAL_DOCUMENT_DEFINITIONS,
  personalDocumentDefinitionsVersion: PERSONAL_DOCUMENT_DEFINITIONS_VERSION,
  trash: [],
};
const DB_NAME = "shtab-ls";
const STORE_NAME = "workspace";
const STATE_KEY = "primary";
const RECOVERY_KEY = "recovery-checkpoints-v1";
const CLOUD_SYNC_KEY = "cloud-sync-state-v1";
const MAX_CHECKPOINTS = 20;

type CloudSyncState = {
  version: number;
  data: AppData;
  savedAt?: string;
};
const activityLabels: Record<Activity, string> = {
  flight: "Полётная смена",
  trip: "Командировка",
  office: "Работа в офисе",
  periodic_training: "Периодическая подготовка",
  ground_training: "Наземная подготовка",
  standby: "Ожидание полёта",
  vacation: "Отпуск",
  dayoff: "Выходной",
};
const multiDayActivities: Activity[] = ["trip", "vacation", "periodic_training"];
const flightPurposes = ["КВП", "АОН", "АР", "АОН (УТП)"];
const seatOptions = crewSeats;
const positionOptions = ["Командир ВС", "Пилот-инструктор", "Пилот", "Экзаменатор"];
const operatorOptions = ["КВП", "АОН", "АР"];
const aircraftTypeOptions = ["A109", "AW109", "AW139", "AS350", "EC130", "R44", "R66", "BO105", "Bell407"];
const PERIODIC_SUNDAY_NOTE = "Воскресенье в периоде периодической подготовки";
const operationalClocks = [
  { label: "UTC", timeZone: "UTC" },
  { label: "Сочи", timeZone: "Europe/Moscow" },
  { label: "Пермь", timeZone: "Asia/Yekaterinburg" },
  { label: "Магадан", timeZone: "Asia/Magadan" },
].map((clock) => ({
  ...clock,
  format: new Intl.DateTimeFormat("ru-RU", { timeZone: clock.timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }),
}));
const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

function normalizeActivity(value: string): Activity {
  if (value === "duty") return "standby";
  if (value === "training") return "periodic_training";
  return value in activityLabels ? value as Activity : "office";
}

function normalizeShift(shift: Shift): Shift {
  const storedActivity = normalizeActivity(shift.activity);
  const periodActivity = shift.periodActivity
    ? normalizeActivity(shift.periodActivity)
    : shift.periodId || storedActivity === "periodic_training"
      ? storedActivity
      : undefined;
  const periodicTraining = periodActivity === "periodic_training";
  const sundayOff = periodicTraining && isSundayDate(shift.date);
  const periodNote = shift.periodNote ?? (periodActivity ? shift.note.replace(PERIODIC_SUNDAY_NOTE, "").trim() : undefined);
  const activity = sundayOff ? "dayoff" : storedActivity;
  const timing = normalizeActivityTiming(periodicTraining ? "periodic_training" : activity, sundayOff ? "" : shift.start, sundayOff ? 0 : shift.workMinutes);
  const legacyDutyEnd = shift.start && shift.workMinutes ? clockAfterMinutes(shift.start, shift.workMinutes) : "";
  const segments: Segment[] = (shift.segments ?? []).map((segment) => ({
    ...segment,
    seat: segment.seat ?? "КВС",
    dutyStart: segment.dutyStart ?? shift.start ?? "",
    dutyEnd: segment.dutyEnd ?? legacyDutyEnd,
    excludedWorkMinutes: Math.max(0, segment.excludedWorkMinutes ?? 0),
    dayLandings: Math.max(0, Math.floor(segment.dayLandings ?? 0)),
    nightLandings: Math.max(0, Math.floor(segment.nightLandings ?? 0)),
    splitShift: Boolean(segment.splitShift),
    splitPart: segment.splitPart === 1 || segment.splitPart === 2 ? segment.splitPart : undefined,
    commanderPersonId: linkedCrewPersonId(segment),
    crewPairing: !segment.crewSeat && segment.seat?.toLocaleLowerCase("ru-RU").includes("инструктор")
      ? "instructor_commander"
      : !segment.crewSeat && segment.crewPairing === "pic_pilot" ? "pic_pilot" : undefined,
  }));
  const normalized: Shift = {
    ...shift,
    activity,
    start: timing.start,
    workMinutes: timing.workMinutes,
    segments: sundayOff || periodicTraining ? [] : segments,
    note: sundayOff ? [periodNote, PERIODIC_SUNDAY_NOTE].filter(Boolean).join(" · ") : shift.note,
    awayFromBase: storedActivity === "flight" && Boolean(shift.awayFromBase),
    periodActivity,
    periodNote,
  };
  delete (normalized as Shift & { status?: unknown }).status;
  return deriveFlightTiming(normalized);
}

function parseStoredPositions(value: string): { selected: string[]; other: string } {
  const selected = new Set<string>();
  const other: string[] = [];
  value.split(",").map((item) => item.trim()).filter(Boolean).forEach((item) => {
    const normalized = item.toLocaleLowerCase("ru-RU");
    if (normalized === "квс" || normalized.includes("командир воздушного") || normalized === "командир вс") selected.add("Командир ВС");
    else if (normalized.includes("инструктор")) selected.add("Пилот-инструктор");
    else if (normalized.includes("экзаменатор")) selected.add("Экзаменатор");
    else if (/^(пилот|2-й пилот|второй пилот|2п)$/.test(normalized)) selected.add("Пилот");
    else other.push(item);
  });
  return { selected: [...selected], other: other.join(", ") };
}

function orderedUnique(values: string[], preferredOrder: string[]): string[] {
  const unique = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  return [...preferredOrder.filter((value) => unique.includes(value)), ...unique.filter((value) => !preferredOrder.includes(value))];
}

function normalizePerson(person: Person): Person {
  const legacySeats = parseStoredPositions(person.position ?? "").selected;
  const qualifications = person.qualifications?.length ? person.qualifications.map((qualification, index) => ({
    id: qualification.id || `${person.id}-qualification-${index + 1}`,
    operators: orderedUnique(qualification.operators ?? [], operatorOptions),
    aircraftTypes: orderedUnique((qualification.aircraftTypes ?? []).map(canonicalAircraftType), aircraftTypeOptions),
    seats: orderedUnique(qualification.seats ?? [], positionOptions),
    nightAircraftTypes: orderedUnique(
      (qualification.nightAircraftTypes ?? []).map(canonicalAircraftType)
        .filter((aircraftType) => (qualification.aircraftTypes ?? []).map(canonicalAircraftType).includes(aircraftType)),
      aircraftTypeOptions,
    ),
  })) : ((person.permissions?.length || person.aircraftTypes?.length || legacySeats.length) ? [{
    id: `${person.id}-legacy-qualification`,
    operators: orderedUnique(person.permissions ?? [], operatorOptions),
    aircraftTypes: orderedUnique((person.aircraftTypes ?? []).map(canonicalAircraftType), aircraftTypeOptions),
    seats: orderedUnique(legacySeats, positionOptions),
    nightAircraftTypes: [],
  }] : []);
  const operators = orderedUnique(qualifications.flatMap((qualification) => qualification.operators), operatorOptions);
  const aircraftTypes = orderedUnique(qualifications.flatMap((qualification) => qualification.aircraftTypes), aircraftTypeOptions);
  const seats = orderedUnique(qualifications.flatMap((qualification) => qualification.seats), positionOptions);
  const surname = person.name.trim().split(/\s+/)[0]?.toLocaleLowerCase("ru-RU") ?? "";
  const defaultMonthlyPlanEnabled = !["волков", "левочкин", "герасимов", "болдырев", "мареев", "ганжа", "гаврин", "ильин", "серебренников", "ярощук"].includes(surname);
  return { ...person, position: seats.join(", "), permissions: operators, aircraftTypes, qualifications, monthlyPlanEnabled: person.monthlyPlanEnabled ?? defaultMonthlyPlanEnabled };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function normalizeAppData(stored?: Partial<AppData>): AppData {
  return {
        autoPlanOptions: normalizeAutoPlanOptions(stored?.autoPlanOptions),
        people: (stored?.people ?? []).map(normalizePerson),
        shifts: (stored?.shifts ?? []).map(normalizeShift),
        certifications: (stored?.certifications ?? []).map(normalizeTrainingRecord),
        planAssignments: stored?.planAssignments ?? [],
        planBusyEntries: stored?.planBusyEntries ?? [],
        settings: { ...EMPTY_SETTINGS, ...(stored?.settings ?? {}) },
        documentRegistry: stored?.documentRegistry ?? [],
        medicalReferrals: stored?.medicalReferrals ?? [],
        documentProfiles: stored?.documentProfiles ?? {},
        documentSettings: normalizeDocumentSettings(stored?.documentSettings),
        flightBookBaselines: stored?.flightBookBaselines ?? [],
        externalFlightRecords: stored?.externalFlightRecords ?? [],
        cumulativeFlightSource: stored?.cumulativeFlightSource ?? null,
        aircraftDocuments: (stored?.aircraftDocuments ?? []).map(normalizeAircraftDocument),
        aircraftFleet: (stored?.aircraftFleet ?? DEFAULT_AIRCRAFT_FLEET).map((aircraft) => {
          const operators = normalizeAircraftOperators(aircraft.operators, aircraft.operator);
          return {
            ...aircraft,
            type: canonicalAircraftType(aircraft.type),
            number: aircraft.number.trim().toUpperCase(),
            operator: operators[0],
            operators,
            monthlyPlanEnabled: aircraft.monthlyPlanEnabled !== false,
          };
        }),
        personalProfiles: Object.fromEntries(Object.entries(stored?.personalProfiles ?? {})
          .map(([personId, profile]) => [personId, normalizePilotPersonalProfile(profile)])),
        personalDocumentDefinitions: migratePersonalDocumentDefinitions(
          stored?.personalDocumentDefinitions,
          stored?.personalDocumentDefinitionsVersion,
        ),
        personalDocumentDefinitionsVersion: PERSONAL_DOCUMENT_DEFINITIONS_VERSION,
        trash: stored?.trash ?? [],
  };
}

async function readLegacyWorkspace(): Promise<Partial<AppData> | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const request = tx.objectStore(STORE_NAME).get(STATE_KEY);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
  });
}

async function loadData(userId: string): Promise<AppData> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const request = tx.objectStore(STORE_NAME).get(workspaceKey(userId, STATE_KEY));
    request.onsuccess = () => {
      resolve(normalizeAppData(request.result as Partial<AppData> | undefined));
    };
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
  });
}

async function loadCheckpoints(userId: string): Promise<RecoveryCheckpoint<AppData>[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const request = tx.objectStore(STORE_NAME).get(workspaceKey(userId, RECOVERY_KEY));
    request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
  });
}

async function saveCheckpoints(checkpoints: RecoveryCheckpoint<AppData>[], userId: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(checkpoints, workspaceKey(userId, RECOVERY_KEY));
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}

async function loadCloudSyncState(userId: string): Promise<CloudSyncState | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const request = tx.objectStore(STORE_NAME).get(workspaceKey(userId, CLOUD_SYNC_KEY));
    request.onsuccess = () => resolve(request.result?.data ? request.result as CloudSyncState : null);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
  });
}

async function saveCloudSyncState(state: CloudSyncState, userId: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(state, workspaceKey(userId, CLOUD_SYNC_KEY));
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}

async function saveData(data: AppData, userId: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(data, workspaceKey(userId, STATE_KEY));
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}

function parseDuration(value: string): number {
  const [hours = "0", minutes = "0"] = value.split(":");
  return Math.max(0, Number(hours) * 60 + Number(minutes));
}
function compactTime(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 5);
  return digits.length <= 2 ? digits : `${digits.slice(0, -2)}:${digits.slice(-2)}`;
}
function normalizeTime(value: string, clock = false): string {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  const hours = digits.length <= 2 ? digits : digits.slice(0, -2);
  const minutes = digits.length <= 2 ? "00" : digits.slice(-2);
  const hoursNumber = Number(hours); const minutesNumber = Number(minutes);
  if (!Number.isFinite(hoursNumber) || minutesNumber > 59 || (clock && hoursNumber > 23)) return "";
  return `${String(hoursNumber).padStart(2, "0")}:${String(minutesNumber).padStart(2, "0")}`;
}
function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes)) return "—";
  const sign = minutes < 0 ? "−" : "";
  const absolute = Math.abs(Math.round(minutes));
  return `${sign}${Math.floor(absolute / 60)} ч ${String(absolute % 60).padStart(2, "0")} мин`;
}
function durationValue(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
function clockMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]); const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
}
function clockAfterMinutes(value: string, minutesToAdd: number): string {
  const start = clockMinutes(value);
  if (start === null) return "";
  const result = ((start + Math.max(0, minutesToAdd)) % 1_440 + 1_440) % 1_440;
  return `${String(Math.floor(result / 60)).padStart(2, "0")}:${String(result % 60).padStart(2, "0")}`;
}
function segmentMinuteRanges(segments: Segment[]): { segment: Segment; start: number; end: number }[] {
  let dayOffset = 0; let previousClock: number | null = null;
  return segments.flatMap((segment) => {
    const startClock = clockMinutes(segment.dutyStart); const endClock = clockMinutes(segment.dutyEnd);
    if (startClock === null || endClock === null || startClock === endClock) return [];
    if (previousClock !== null && startClock < previousClock) dayOffset += 1;
    const start = dayOffset * 1_440 + startClock;
    const end = dayOffset * 1_440 + endClock + (endClock < startClock ? 1_440 : 0);
    previousClock = startClock;
    return [{ segment, start, end }];
  });
}
function flightDutyIntervals(segments: Segment[]): { start: number; end: number; split: boolean }[] {
  const grouped = new Map<string, { start: number; end: number; split: boolean }>();
  segmentMinuteRanges(segments).forEach(({ segment, start, end }) => {
    const key = segment.splitShift && segment.splitGroupId ? `split:${segment.splitGroupId}` : `segment:${segment.id}`;
    const current = grouped.get(key);
    grouped.set(key, current
      ? { start: Math.min(current.start, start), end: Math.max(current.end, end), split: current.split || segment.splitShift }
      : { start, end, split: segment.splitShift });
  });
  return [...grouped.values()].sort((left, right) => left.start - right.start);
}
function segmentDutyMinutes(segment: Segment): number {
  const start = clockMinutes(segment.dutyStart); const end = clockMinutes(segment.dutyEnd);
  if (start === null || end === null || start === end) return 0;
  return end >= start ? end - start : 1_440 - start + end;
}
function segmentCountedWorkMinutes(segment: Segment): number {
  return Math.max(0, segmentDutyMinutes(segment) - Math.max(0, segment.excludedWorkMinutes ?? 0));
}
function flightWorkMinutes(segments: Segment[]): number {
  const ranges = segmentMinuteRanges(segments).map(({ start, end }) => ({ start, end })).sort((left, right) => left.start - right.start);
  if (!ranges.length) return 0;
  let total = 0; let currentStart = ranges[0].start; let currentEnd = ranges[0].end;
  ranges.slice(1).forEach((range) => {
    if (range.start <= currentEnd) currentEnd = Math.max(currentEnd, range.end);
    else { total += currentEnd - currentStart; currentStart = range.start; currentEnd = range.end; }
  });
  const dutyMinutes = total + currentEnd - currentStart;
  const excludedMinutes = segments.reduce(
    (sum, segment) => sum + Math.max(0, segment.excludedWorkMinutes ?? 0),
    0,
  );
  return Math.max(0, dutyMinutes - excludedMinutes);
}
function deriveFlightTiming(shift: Shift): Shift {
  if (shift.activity !== "flight" || !shift.segments.length) return shift;
  const ranges = segmentMinuteRanges(shift.segments);
  const first = ranges[0];
  return {
    ...shift,
    start: first?.segment.dutyStart ?? shift.start,
    workMinutes: flightWorkMinutes(shift.segments),
  };
}
function shiftStart(shift: Shift): Date | null {
  const firstFlightRange = shift.activity === "flight" ? segmentMinuteRanges(shift.segments)[0] : null;
  const startValue = firstFlightRange?.segment.dutyStart ?? shift.start;
  if (!startValue || !shift.date || (!shift.workMinutes && !firstFlightRange)) return null;
  const date = new Date(`${shift.date}T${startValue}:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}
function shiftEnd(shift: Shift): Date | null {
  if (shift.activity === "flight") {
    const ranges = segmentMinuteRanges(shift.segments);
    if (!ranges.length || !shift.date) return null;
    const latestEnd = Math.max(...ranges.map((range) => range.end));
    const base = new Date(`${shift.date}T00:00:00`);
    return Number.isNaN(base.getTime()) ? null : new Date(base.getTime() + latestEnd * 60_000);
  }
  const start = shiftStart(shift);
  return start ? new Date(start.getTime() + shift.workMinutes * 60_000) : null;
}
function formatDate(value: string): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "short", year: "numeric" })
    .format(new Date(`${value}T12:00:00`)).replace(" г.", "");
}
function localIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function enumerateDates(dateFrom: string, dateTo: string): string[] {
  const result: string[] = [];
  const current = new Date(`${dateFrom}T12:00:00`);
  const end = new Date(`${dateTo}T12:00:00`);
  while (current <= end) {
    result.push(localIsoDate(current));
    current.setDate(current.getDate() + 1);
  }
  return result;
}
function isWorkActivity(activity: Activity): boolean { return !["vacation", "dayoff"].includes(activity); }

type WorkDay = { date: string; items: Shift[]; start: number; end: number };

function getWorkDays(shifts: Shift[]): Map<string, WorkDay[]> {
  const groups = new Map<string, Map<string, Shift[]>>();
  shifts.filter((shift) => isWorkActivity(shift.activity) && !isRestNeutralActivity(shift.activity) && shiftStart(shift)).forEach((shift) => {
    const personDays = groups.get(shift.personId) ?? new Map<string, Shift[]>();
    // The calendar date is the boundary for daily-rest control. Older imports
    // can contain an ISO date-time here, so group by YYYY-MM-DD instead of the
    // complete stored value. Otherwise two records displayed on the same date
    // may incorrectly be treated as consecutive work days.
    const calendarDate = shift.date.slice(0, 10);
    personDays.set(calendarDate, [...(personDays.get(calendarDate) ?? []), shift]);
    groups.set(shift.personId, personDays);
  });
  const result = new Map<string, WorkDay[]>();
  groups.forEach((personDays) => {
    const days = [...personDays.entries()].map(([date, items]) => ({
      date,
      items: [...items].sort((left, right) => (shiftStart(left)?.getTime() ?? 0) - (shiftStart(right)?.getTime() ?? 0)),
      start: Math.min(...items.map((shift) => shiftStart(shift)?.getTime() ?? Number.POSITIVE_INFINITY)),
      end: Math.max(...items.map((shift) => shiftEnd(shift)?.getTime() ?? Number.NEGATIVE_INFINITY)),
    })).sort((a, b) => a.start - b.start);
    const personId = days[0]?.items[0]?.personId;
    if (personId) result.set(personId, days);
  });
  return result;
}

function isFirstWorkShiftOfDay(shift: Shift, shifts: Shift[]): boolean {
  const day = (getWorkDays(shifts).get(shift.personId) ?? [])
    .find((item) => item.date === shift.date.slice(0, 10));
  return day?.items[0]?.id === shift.id;
}

function getRestMap(shifts: Shift[]): Map<string, number> {
  const map = new Map<string, number>();
  const workDays = getWorkDays(shifts);
  workDays.forEach((days) => {
    days.forEach((day, index) => {
      if (!index) return;
      const rest = (day.start - days[index - 1].end) / 60_000;
      day.items.forEach((shift) => map.set(shift.id, rest));
    });
  });
  shifts.filter((shift) => shift.activity === "dayoff").forEach((shift) => {
    const rest = restMinutesAroundDate(shift.date, workDays.get(shift.personId) ?? []);
    if (rest !== undefined) map.set(shift.id, rest);
  });
  return map;
}

function restBoundaries(shift: Shift, shifts: Shift[]): { from: number; to: number } | null {
  const days = getWorkDays(shifts).get(shift.personId) ?? [];
  if (shift.activity === "dayoff") {
    const previous = days.filter((day) => day.date < shift.date).at(-1);
    const next = days.find((day) => day.date > shift.date);
    return previous && next ? { from: previous.end, to: next.start } : null;
  }
  const currentIndex = days.findIndex((day) => day.items.some((item) => item.id === shift.id));
  if (currentIndex <= 0) return null;
  return { from: days[currentIndex - 1].end, to: days[currentIndex].start };
}

function formatRestBoundary(value: number): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value)).replace(",", "");
}

function getRestInputs(shifts: Shift[]): { days: RestDayInput[]; intervals: RestIntervalInput[] } {
  const dayInputs: RestDayInput[] = [...getWorkDays(shifts).entries()].flatMap(([personId, days]) => days.map((day) => ({
    shiftId: day.items[0].id,
    personId,
    date: day.date,
    start: day.start,
    end: day.end,
    dailyRestMinutesAfter: day.items.some((shift) => shift.awayFromBase && shiftEnd(shift)?.getTime() === day.end)
      ? AWAY_FROM_BASE_DAILY_REST_MINUTES
      : undefined,
  })));
  const intervalInputs: RestIntervalInput[] = [];
  shifts.filter((shift) => isWorkActivity(shift.activity)).forEach((shift) => {
    if (isRestNeutralActivity(shift.activity)) {
      const marker = new Date(`${shift.date}T00:00:00`).getTime();
      if (!Number.isNaN(marker)) {
        dayInputs.push({ shiftId: shift.id, personId: shift.personId, date: shift.date, start: marker, end: marker, assumedCompliant: true });
        intervalInputs.push({ shiftId: shift.id, personId: shift.personId, date: shift.date, start: marker, end: marker, split: false, assumedCompliant: true });
      }
      return;
    }
    if (shift.activity === "flight") {
      const base = new Date(`${shift.date}T00:00:00`).getTime();
      if (!Number.isNaN(base)) {
        flightDutyIntervals(shift.segments).forEach(({ start, end, split }) => {
          intervalInputs.push({ shiftId: shift.id, personId: shift.personId, date: shift.date, start: base + start * 60_000, end: base + end * 60_000, split });
        });
      }
    } else {
      const start = shiftStart(shift); const end = shiftEnd(shift);
      if (start && end) intervalInputs.push({ shiftId: shift.id, personId: shift.personId, date: shift.date, start: start.getTime(), end: end.getTime(), split: false });
    }
  });
  return { days: dayInputs, intervals: intervalInputs };
}

function getWeeklyRestWarnings(shifts: Shift[], todayIso: string): WeeklyRestWarning[] {
  const dayInputs: RestDayInput[] = [...getWorkDays(shifts).entries()].flatMap(([personId, days]) => days.map((day) => ({
    shiftId: day.items[0].id,
    personId,
    date: day.date,
    start: day.start,
    end: day.end,
  })));
  const today = new Date(`${todayIso}T12:00:00`);
  return calculateWeeklyRestWarnings(dayInputs, today);
}

function getAssumedCompliantRestIds(shifts: Shift[]): Set<string> {
  const result = new Set<string>();
  const neutralDates = new Map<string, string[]>();
  shifts.filter((shift) => isRestNeutralActivity(shift.activity)).forEach((shift) => {
    result.add(shift.id);
    neutralDates.set(shift.personId, [...(neutralDates.get(shift.personId) ?? []), shift.date]);
  });
  getWorkDays(shifts).forEach((days, personId) => {
    const personNeutralDates = [...new Set(neutralDates.get(personId) ?? [])].sort();
    let previousTimedDate: string | null = null;
    days.forEach((day) => {
      const hasNeutralBoundary = personNeutralDates.some((date) =>
        (!previousTimedDate || date >= previousTimedDate) && date <= day.date);
      if (hasNeutralBoundary) day.items.forEach((shift) => result.add(shift.id));
      previousTimedDate = day.date;
    });
  });
  return result;
}

function restIssueTitle(issue: RestIssue, personName: string): string {
  if (issue.kind === "weekly") return `${personName}: еженедельный отдых менее 42 часов`;
  if (issue.kind === "split") return `${personName}: после двух разделённых смен отдых менее 48 часов`;
  return `${personName}: ежедневный отдых менее ${formatDuration(issue.requiredMinutes)}`;
}

function restIssueDetail(issue: RestIssue): string {
  const standard = issue.kind === "daily" ? "ежедневная норма" : issue.kind === "weekly" ? "еженедельная норма" : "отдых после разделённых смен";
  return `${formatDate(issue.date)} · рассчитано ${formatDuration(issue.actualMinutes)} · ${standard} ${formatDuration(issue.requiredMinutes)}`;
}

function download(filename: string, text: string) {
  const blob = new Blob([text], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
}

/*
 * Отрицательный интервал означает пересечение. Такие интервалы намеренно не
 * попадают в контроль: пересечения смен могут быть производственной необходимостью.
 */
function isRestIssueVisible(issue: RestIssue): boolean {
  return issue.actualMinutes >= 0;
}

export default function Home() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => { if (active) setSession(data.session); }).catch(() => { if (active) setSession(null); });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      // Remount the complete workspace when its authenticated owner changes.
      setSession(next);
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, []);
  if (session === undefined) return <Loading />;
  if (!session) return <CloudLogin />;
  return <Workspace key={session.user.id} session={session} />;
}

function Workspace({ session }: { session: Session }) {
  const [view, setView] = useState<View>("dashboard");
  const [controlFocus, setControlFocus] = useState("");
  const [journalFilters, setJournalFilters] = useState(() => {
    const date = localIsoDate(new Date());
    return { dateFrom: date, dateTo: date, personId: "" };
  });
  function navigateView(next: View) {
    setControlFocus("");
    if (next === "documentation") setDocumentsEntry("registry");
    if (next === "personal") setPersonalEntry({ from: view, mode: "overview" });
    setView(next);
  }
  const [documentsEntry, setDocumentsEntry] = useState<"registry" | "forms">("registry");
  const [personalEntry, setPersonalEntry] = useState<{ from: View; mode: "overview" | "flightbook" }>({ from: "people", mode: "overview" });
  const [rosterFilters, setRosterFilters] = useState<{ tab: "active" | "archive"; query: string; aircraft: string }>({ tab: "active", query: "", aircraft: "" });
  const [selectedPlanMonth, setSelectedPlanMonth] = useState(() => localIsoDate(new Date()).slice(0, 7));
  const [selectedPlanDate, setSelectedPlanDate] = useState("");
  const openPersonal = (id: string, from: View, mode: "overview" | "flightbook" = "overview") => {
    setPersonalTargetId(id);
    setPersonalEntry({ from, mode });
    setView("personal");
  };
  const openForms = () => { setDocumentsEntry("forms"); setView("documentation"); };
  const [data, setData] = useState<AppData>(EMPTY_DATA);
  const [hydrated, setHydrated] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [localSavedData, setLocalSavedData] = useState<AppData | null>(null);
  const [lastCloudData, setLastCloudData] = useState<AppData | null>(null);
  const [lastCloudSavedAt, setLastCloudSavedAt] = useState<string | null>(null);
  const [cloudSaving, setCloudSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [backupPreview, setBackupPreview] = useState<{ filename: string; data: AppData } | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const [syncConflict, setSyncConflict] = useState<{ conflicts: WorkspaceConflict[]; base: AppData | undefined; remote: AppData; version: number } | null>(null);
  const [personModal, setPersonModal] = useState<Person | "new" | null>(null);
  const [employmentPerson, setEmploymentPerson] = useState<Person | null>(null);
  const [shiftModal, setShiftModal] = useState<Shift | "new" | null>(null);
  const [reportFromNav, setReportFromNav] = useState(false);
  const [newShiftDefaults, setNewShiftDefaults] = useState<{ personId: string; date: string } | null>(null);
  const [aviabitModal, setAviabitModal] = useState(false);
  const [workTimeImportModal, setWorkTimeImportModal] = useState(false);
  const [planEditRequest, setPlanEditRequest] = useState<PlanEditRequest | null>(null);
  const [personalTargetId, setPersonalTargetId] = useState("");
  const [toast, setToast] = useState("");
  const [checkpoints, setCheckpoints] = useState<RecoveryCheckpoint<AppData>[]>([]);
  const [cloudPhase, setCloudPhase] = useState<"checking"|"migration"|"ready"|"offline"|"conflict"|"error">("checking");
  const [cloudError, setCloudError] = useState("");
  const [cloudBusy, setCloudBusy] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const previousDataRef = useRef<AppData | null>(null);
  const cloudVersionRef = useRef(0);
  const cloudBaseRef = useRef<AppData | null>(null);
  const pendingCloudDataRef = useRef<AppData | null>(null);
  const cloudSaveRunningRef = useRef(false);
  const cloudReadRunningRef = useRef(false);
  const restoreRunningRef = useRef(false);
  const cloudPhaseRef = useRef(cloudPhase);
  const dataRef = useRef(data);
  const activeWorkspaceRef = useRef(true);
  useEffect(() => { activeWorkspaceRef.current = true; return () => { activeWorkspaceRef.current = false; pendingCloudDataRef.current = null; }; }, []);
  useEffect(() => { cloudPhaseRef.current = cloudPhase; }, [cloudPhase]);
  useEffect(() => { dataRef.current = data; }, [data]);

  const flushCloudQueue = useCallback(async (userId: string) => {
    if(!activeWorkspaceRef.current || cloudReadRunningRef.current || cloudSaveRunningRef.current || restoreRunningRef.current || cloudPhaseRef.current === "conflict")return;
    cloudSaveRunningRef.current=true;
    setCloudSaving(true);
    let inFlight: AppData | null = null;
    try{
      while(pendingCloudDataRef.current && activeWorkspaceRef.current){
        let payload=pendingCloudDataRef.current;
        inFlight=payload;
        pendingCloudDataRef.current=null;
        let saved=false;
        for(let attempt=0;attempt<3&&!saved;attempt+=1){
          const expected=cloudVersionRef.current;
          if (!activeWorkspaceRef.current) return;
          const {data:updated,error}=await supabase.from("shtab_workspace").update({data:payload}).eq("user_id",userId).eq("version",expected).select("version").maybeSingle();
          if(error){pendingCloudDataRef.current=pendingCloudDataRef.current??payload;setCloudPhase(navigator.onLine?"error":"offline");setCloudError("Изменения сохранены на устройстве и ожидают синхронизации.");return;}
          if(updated){
            cloudVersionRef.current=Number(updated.version)||expected+1;
            cloudBaseRef.current=structuredClone(payload);
            const savedAt=new Date().toISOString();
            setLastCloudData(payload);setLastCloudSavedAt(savedAt);
            await saveCloudSyncState({version:cloudVersionRef.current,data:structuredClone(payload),savedAt}, userId);
            saved=true;setCloudPhase("ready");setCloudError("");
            continue;
          }
          const {data:remote,error:readError}=await supabase.from("shtab_workspace").select("data,version").eq("user_id",userId).single();
          if(readError||!remote){pendingCloudDataRef.current=pendingCloudDataRef.current??payload;setCloudPhase(navigator.onLine?"error":"offline");setCloudError("Не удалось согласовать версии. Локальные данные сохранены.");return;}
          const remoteData=normalizeAppData(remote.data as Partial<AppData>);
          const base=cloudBaseRef.current??undefined;
          const merge=mergeWorkspaceWithConflicts(base,dataRef.current,remoteData);
          if(merge.conflicts.length){
            pendingCloudDataRef.current=null;
            setSyncConflict({conflicts:merge.conflicts,base,remote:remoteData,version:Number(remote.version)||expected});
            cloudPhaseRef.current="conflict";setCloudPhase("conflict");setCloudError("");return;
          }
          payload=normalizeAppData(merge.data);
          inFlight=payload;
          pendingCloudDataRef.current=null;
          cloudVersionRef.current=Number(remote.version)||expected;
          cloudBaseRef.current=structuredClone(remoteData);
          dataRef.current=payload;setData(payload);
          setToast("Локальные и облачные изменения объединены без удаления новых записей");
        }
        if(!saved){pendingCloudDataRef.current=pendingCloudDataRef.current??payload;setCloudPhase("error");setCloudError("Синхронизация будет повторена. Локальные данные не потеряны.");return;}
        inFlight=null;
      }
    }catch{
      pendingCloudDataRef.current=pendingCloudDataRef.current??inFlight;
      setCloudPhase(navigator.onLine?"error":"offline");setCloudError("Отправка не завершена. Проверьте локальное сохранение и повторите синхронизацию.");
    }finally{cloudSaveRunningRef.current=false;setCloudSaving(false);}
  }, [setCloudSaving, setLastCloudData, setLastCloudSavedAt, setSyncConflict, setData]);
  const [legacyAvailable, setLegacyAvailable] = useState(false);
  const [todayIso, setTodayIso] = useState(() => localIsoDate(new Date()));
  useEffect(() => {
    const update = () => setTodayIso(localIsoDate(new Date()));
    const timer = window.setInterval(update, 30_000);
    window.addEventListener("focus", update);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", update); };
  }, []);
  useEffect(() => {
    Promise.all([loadData(session.user.id), loadCheckpoints(session.user.id), loadCloudSyncState(session.user.id)]).then(([loadedData, loadedCheckpoints, syncState]) => {
      previousDataRef.current = structuredClone(loadedData);
      dataRef.current = loadedData;
      if (syncState) {
        cloudVersionRef.current = syncState.version;
        cloudBaseRef.current = normalizeAppData(syncState.data);
      }
      setData(loadedData);
      setLocalSavedData(loadedData);
      setCheckpoints(loadedCheckpoints);
    }).catch(() => setLoadError("Не удалось прочитать локальную базу. Автосохранение остановлено, чтобы не заменить данные пустой базой.")).finally(() => setHydrated(true));
    void readLegacyWorkspace().then((legacy) => setLegacyAvailable(Boolean(legacy && (legacy.people?.length || legacy.shifts?.length)))).catch(() => undefined);
    if ("serviceWorker" in navigator) navigator.serviceWorker.register(new URL("sw.js", window.location.href).pathname).catch(() => undefined);
  }, [session.user.id]);
  useEffect(() => {
    if (!hydrated || loadError) return;
    let active = true;
    let reading = false;
    async function refresh() {
      if (!active || reading || cloudSaveRunningRef.current || restoreRunningRef.current || cloudPhaseRef.current === "conflict") return;
      reading = true; cloudReadRunningRef.current = true;
      try {
        if (cloudBaseRef.current && cloudPhaseRef.current !== "checking") {
          const { data: head, error: headError } = await supabase.from("shtab_workspace").select("version").eq("user_id", session.user.id).maybeSingle();
          if (!active) return;
          if (headError) throw headError;
          if (head && Number(head.version) === cloudVersionRef.current) {
            cloudPhaseRef.current = "ready"; setCloudPhase("ready"); setCloudError("");
            return;
          }
        }
        const { data: remote, error } = await supabase.from("shtab_workspace").select("data,version").eq("user_id", session.user.id).maybeSingle();
        if (!active) return;
        if (error) throw error;
        if (!remote) { cloudPhaseRef.current = "migration"; setCloudPhase("migration"); return; }
        const remoteData = normalizeAppData(remote.data as Partial<AppData>);
        const base = cloudBaseRef.current ?? undefined;
        const local = dataRef.current;
        const hasRecords = local.people.length || local.shifts.length || local.certifications.length;
        const merge = base || hasRecords ? mergeWorkspaceWithConflicts(base, local, remoteData) : { data: remoteData, conflicts: [] };
        setLastCloudData(remoteData);
        setLastCloudSavedAt(new Date().toISOString());
        if (merge.conflicts.length) {
          pendingCloudDataRef.current = null;
          setSyncConflict({ conflicts: merge.conflicts, base, remote: remoteData, version: Number(remote.version) || 1 });
          cloudPhaseRef.current = "conflict"; setCloudPhase("conflict"); return;
        }
        const merged = normalizeAppData(merge.data);
        cloudVersionRef.current = Number(remote.version) || 1;
        cloudBaseRef.current = structuredClone(remoteData);
        pendingCloudDataRef.current = workspaceChanged(merged, remoteData) ? structuredClone(merged) : null;
        await saveCloudSyncState({ version: cloudVersionRef.current, data: remoteData, savedAt: new Date().toISOString() }, session.user.id);
        if (!active) return;
        if (workspaceChanged(merged, dataRef.current)) { dataRef.current = merged; setData(merged); }
        cloudPhaseRef.current = "ready"; setCloudPhase("ready"); setCloudError("");

      } catch {
        if (active) { cloudPhaseRef.current = navigator.onLine ? "error" : "offline"; setCloudPhase(cloudPhaseRef.current); setCloudError("Не удалось проверить облачную базу. Локальные изменения сохранены на устройстве."); }
      } finally { reading = false; cloudReadRunningRef.current = false; if (active && pendingCloudDataRef.current && cloudPhaseRef.current === "ready") void flushCloudQueue(session.user.id); }
    }
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    void refresh();
    const interval = window.setInterval(onVisible, 30_000);
    window.addEventListener("focus", onVisible); document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; window.clearInterval(interval); window.removeEventListener("focus", onVisible); document.removeEventListener("visibilitychange", onVisible); };
  }, [hydrated, session.user.id, loadError, flushCloudQueue]);
  useEffect(() => {
    if (!hydrated || loadError) return;
    const timer = window.setTimeout(() => {
      setSaveState("saving");
      saveData(data, session.user.id).then(() => { setLocalSavedData(data); setSaveState("saved"); }).catch(() => setSaveState("error"));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [data, hydrated, loadError, session.user.id]);

  useEffect(() => {
    if(!hydrated||!session||loadError||restoreBusy||cloudPhaseRef.current!=="ready")return;
    if(cloudBaseRef.current&&!workspaceChanged(data,cloudBaseRef.current))return;
    pendingCloudDataRef.current=structuredClone(data);
    const userId=session.user.id;
    const timer=window.setTimeout(()=>{void flushCloudQueue(userId)},900);
    return()=>window.clearTimeout(timer);
  },[data,hydrated,session,loadError,restoreBusy,flushCloudQueue]);
  useEffect(()=>{
    const online=()=>{if((cloudPhaseRef.current==="offline"||cloudPhaseRef.current==="error")&&session){cloudPhaseRef.current="ready";setCloudPhase("ready");pendingCloudDataRef.current=structuredClone(dataRef.current);void flushCloudQueue(session.user.id);}};
    const offline=()=>{if(cloudPhaseRef.current==="ready"){cloudPhaseRef.current="offline";setCloudPhase("offline");}};
    window.addEventListener("online",online);window.addEventListener("offline",offline);
    return()=>{window.removeEventListener("online",online);window.removeEventListener("offline",offline);};
  },[session,flushCloudQueue]);
  useEffect(()=>{
    if(!hydrated||loadError||localSavedData===data)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};
    window.addEventListener("beforeunload",warn);
    return()=>window.removeEventListener("beforeunload",warn);
  },[data,hydrated,loadError,localSavedData]);

  async function migrateToCloud(){
    if(!session||cloudBusy)return;
    setCloudBusy(true);setCloudError("");
    let uploaded=false;
    try{
      const {data:row,error}=await supabase.from("shtab_workspace").insert({user_id:session.user.id,data}).select("version").single();
      if(error){setCloudError("Перенос не выполнен: "+error.message);return;}
      uploaded=true;cloudVersionRef.current=Number(row.version)||1;cloudBaseRef.current=structuredClone(data);
      const savedAt=new Date().toISOString();setLastCloudData(data);setLastCloudSavedAt(savedAt);
      cloudPhaseRef.current="ready";setCloudPhase("ready");
      await saveCloudSyncState({version:cloudVersionRef.current,data:structuredClone(data),savedAt}, session.user.id);
      setToast("Локальная база перенесена в облако");
    }catch{
      setCloudError(uploaded?"Облако подтвердило перенос, но состояние синхронизации не сохранено на устройстве.":"Не удалось завершить перенос. Локальная база не удалена.");
      if(uploaded){cloudPhaseRef.current="error";setCloudPhase("error");}
    }finally{setCloudBusy(false);}
  }
  async function reloadCloud(){if(!session||cloudPhaseRef.current==="conflict")return;pendingCloudDataRef.current=structuredClone(dataRef.current);cloudPhaseRef.current="ready";setCloudPhase("ready");setCloudError("");await flushCloudQueue(session.user.id);}
  function confirmSyncChoices(choices: Record<string,"local"|"remote">) {
    if(!syncConflict)return;
    const merge=mergeWorkspaceWithConflicts(syncConflict.base,dataRef.current,syncConflict.remote);
    if(merge.conflicts.some((conflict)=>!choices[conflict.id])){setSyncConflict({...syncConflict,conflicts:merge.conflicts});return;}
    const resolved=normalizeAppData(resolveWorkspaceConflicts(merge.data,merge.conflicts,choices));
    cloudVersionRef.current=syncConflict.version;
    cloudBaseRef.current=structuredClone(syncConflict.remote);
    setLastCloudData(syncConflict.remote);
    setLastCloudSavedAt(new Date().toISOString());
    void saveCloudSyncState({version:syncConflict.version,data:structuredClone(syncConflict.remote),savedAt:new Date().toISOString()}, session.user.id).catch(()=>{setCloudError("Не удалось сохранить состояние синхронизации на устройстве.");setCloudPhase("error");});
    dataRef.current=resolved;setData(resolved);setSyncConflict(null);
    cloudPhaseRef.current="ready";setCloudPhase("ready");setCloudError("");
    pendingCloudDataRef.current=workspaceChanged(resolved,syncConflict.remote)?structuredClone(resolved):null;
    setToast("Выбранные версии применены. Ожидается подтверждение облака.");
  }
  useEffect(() => {
    if (!hydrated || !previousDataRef.current) return;
    const previous = previousDataRef.current;
    const sections = changedDataSections(previous as unknown as Record<string, unknown>, data as unknown as Record<string, unknown>);
    if (!sections.length) return;
    previousDataRef.current = structuredClone(data);
    const checkpoint: RecoveryCheckpoint<AppData> = {
      id: uid(),
      createdAt: new Date().toISOString(),
      sections,
      snapshot: structuredClone(previous),
    };
    setCheckpoints((current) => {
      const recent = current[0];
      const coalesce = recent && checkpoint.sections.join("|") === recent.sections.join("|") && Date.parse(checkpoint.createdAt) - Date.parse(recent.createdAt) < 2000;
      const next = coalesce ? [{ ...recent, createdAt: checkpoint.createdAt }, ...current.slice(1)] : [checkpoint, ...current].slice(0, MAX_CHECKPOINTS);
      void saveCheckpoints(next, session.user.id);
      return next;
    });
  }, [data, hydrated, session.user.id]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const expandedShifts = useMemo(() => expandLinkedCrewShifts(data.shifts), [data.shifts]);
  const restMap = useMemo(() => getRestMap(expandedShifts), [expandedShifts]);
  const assumedCompliantRestIds = useMemo(() => getAssumedCompliantRestIds(expandedShifts), [expandedShifts]);
  const restInputs = useMemo(() => getRestInputs(expandedShifts), [expandedShifts]);
  const restIssues = useMemo(() => calculateRestIssues(restInputs.days, restInputs.intervals), [restInputs]);
  const workTimeInput = useMemo<WorkTimeDashboardInput>(() => ({
    ...restInputs,
    records: expandedShifts.map((shift) => ({ id: shift.id, personId: shift.personId, date: shift.date,
      activity: shift.activity, workMinutes: shift.workMinutes, startTime: shiftStart(shift)?.getTime() ?? null })),
  }), [expandedShifts, restInputs]);
  const weeklyRestWarnings = useMemo(() => getWeeklyRestWarnings(expandedShifts, todayIso), [expandedShifts, todayIso]);
  const monthKey = todayIso.slice(0, 7);
  const monthShifts = useMemo(() => data.shifts.filter((shift) => shift.date.startsWith(monthKey)), [data.shifts, monthKey]);
  const controlRows = useMemo(
    () => buildControlRows(data.people, expandedShifts, data.certifications, todayIso, data.personalProfiles),
    [data.people, expandedShifts, data.certifications, todayIso, data.personalProfiles],
  );
  const readinessByPerson = useMemo(() => Object.fromEntries(data.people.map((person) => [
    person.id,
    employeeReadiness(
      data.certifications.filter((record) => record.personId === person.id),
      normalizePilotPersonalProfile(data.personalProfiles[person.id]),
      new Date(`${todayIso}T12:00:00`),
    ),
  ])), [data.certifications, data.people, data.personalProfiles, todayIso]);
  const planningContext = useMemo(() => {
    const shifts = new Map<string, typeof expandedShifts>();
    const records = new Map<string, CertificationRecord[]>();
    expandedShifts.forEach(s => { const list=shifts.get(s.personId); if(list)list.push(s);else shifts.set(s.personId,[s]); });
    data.certifications.forEach(r => { const list=records.get(r.personId);if(list)list.push(r);else records.set(r.personId,[r]); });
    return { shifts, records, people: new Map(data.people.map(p=>[p.id,p])) };
  }, [expandedShifts,data.certifications,data.people]);
  const autoPlanEligibility = useCallback((personId: string, date: string, operator: AircraftOperator, aircraftType: string): string | null => {
    const profile=normalizePilotPersonalProfile(data.personalProfiles[personId]);
    if(profile.medical.examinationDate>date)profile.medical={...profile.medical,examinationDate:"",expiryDate:""};
    const records=(planningContext.records.get(personId)??[]).filter(r=>!(r.issuedDate||r.startDate)||(r.issuedDate||r.startDate)<=date);
    const ready=readinessForOperator(employeeReadiness(records,profile,new Date(`${date}T12:00:00`)),operator,aircraftType);
    if(!ready || ready.status==="undetermined")return "Нет подтверждённой готовности по документам";
    if(ready.status==="not_allowed")return readinessBlockReason(ready)??"Нет допуска по документам";
    const person=planningContext.people.get(personId);
    if(!person)return "Нет карточки сотрудника";
    const rows=buildControlRows([person],(planningContext.shifts.get(personId)??[]).filter(s=>s.date.slice(0,10)<=date),[],date);
    const expired=rows.find(r=>r.aircraftType===aircraftType&&r.status==="expired"&&(r.kind==="type"||(data.autoPlanOptions.night&&r.kind==="night")));
    return expired ? `${expired.subject}: ${expired.statusLabel}` : null;
  },[planningContext,data.personalProfiles,data.autoPlanOptions.night]);
  const alerts = useMemo(() => {
    const result: DashboardAlert[] = [];
    restIssues.filter((issue) => isCurrentMonthDate(issue.date, todayIso) && isRestIssueVisible(issue)).forEach((issue) => {
      const person = data.people.find((item) => item.id === issue.personId);
      if (!person?.active) return;
      result.push({
        id: issue.id,
        severity: "danger",
        title: restIssueTitle(issue, person?.name ?? "Сотрудник"),
        detail: restIssueDetail(issue),
        sortDate: issue.date,
      });
    });
    const weeklyViolationPeople = new Set(restIssues
      .filter((issue) => issue.kind === "weekly" && isCurrentMonthDate(issue.date, todayIso) && isRestIssueVisible(issue))
      .map((issue) => issue.personId));
    weeklyRestWarnings.filter((warning) => !weeklyViolationPeople.has(warning.personId)).forEach((warning) => {
      const person = data.people.find((item) => item.id === warning.personId);
      if (!person?.active) return;
      result.push({
        id: warning.id,
        severity: "warning",
        title: `${person?.name ?? "Сотрудник"}: приближается еженедельный отдых`,
        detail: warning.daysRemaining > 0
          ? `Отработано дней: ${warning.workDays} · до еженедельного отдыха ${warning.daysRemaining} дн.`
          : `Отработано 6 дней · еженедельный отдых продолжительностью не менее 42 часов требуется сейчас`,
        sortDate: warning.date,
      });
    });
    controlRows.filter(isControlAttention).forEach((row) => {
      const title = row.kind === "type"
        ? `${row.personName}: срок полёта на ${row.aircraftType}`
        : row.kind === "night"
          ? `${row.personName}: ночной допуск ${row.aircraftType}`
          : `${row.personName}: ${row.subject}`;
      const detail = row.dueDate
        ? `${formatDate(row.dueDate)} · ${row.statusLabel.toLocaleLowerCase("ru-RU")}`
        : `${row.aircraftType ? `${row.aircraftType} · ` : ""}${row.statusLabel}`;
      result.push({
        id: row.id,
        severity: row.status === "expired" || row.status === "alert14" || row.status === "incomplete" ? "danger" : "warning",
        title,
        detail,
        sortDate: row.dueDate,
      });
    });
    return result.sort((left, right) =>
      compareAttentionDates(left.sortDate, right.sortDate, todayIso)
      || left.title.localeCompare(right.title, "ru-RU"));
  }, [controlRows, data.people, restIssues, todayIso, weeklyRestWarnings]);
  const sortedShifts = useMemo(() => [...data.shifts].sort((a, b) => `${b.date}${b.start}`.localeCompare(`${a.date}${a.start}`)), [data.shifts]);
  const monthSortedShifts = useMemo(() => [...monthShifts].sort((a, b) => `${b.date}${b.start}`.localeCompare(`${a.date}${a.start}`)), [monthShifts]);
  const totalFlight = monthShifts.reduce((sum, shift) => sum + shift.segments.reduce((inner, segment) => inner + segment.flightMinutes, 0), 0);

  function openNewShift(defaults?: { personId: string; date: string }) {
    setNewShiftDefaults(defaults ?? null);
    setShiftModal("new");
  }
  function openShiftForEdit(shift: Shift) {
    setNewShiftDefaults(null);
    setShiftModal(shift);
  }
  function closeShiftModal() {
    setShiftModal(null);
    setNewShiftDefaults(null);
  }
  function trashEntry(kind: TrashKind, label: string, payload: unknown): TrashEntry {
    return { id: uid(), kind, label, deletedAt: new Date().toISOString(), payload: structuredClone(payload) };
  }
  function restoreTrashItem(entry: TrashEntry) {
    setData((current) => {
      const next = { ...current, trash: current.trash.filter((item) => item.id !== entry.id) };
      if (entry.kind === "person") {
        const bundle = entry.payload as { person: Person; shifts: Shift[]; certifications: CertificationRecord[]; planAssignments: PlanAssignment[]; planBusyEntries: PlanBusyEntry[]; baselines: FlightBookBaseline[]; externalFlightRecords?: ExternalFlightRecord[]; documentProfile?: DocumentPersonProfile; personalProfile?: PilotPersonalProfile };
        return {
          ...next,
          people: next.people.some((item) => item.id === bundle.person.id) ? next.people : [...next.people, bundle.person],
          shifts: restorePersonShifts(next.shifts, bundle.shifts, bundle.person.id),
          certifications: appendMissingRecords(next.certifications, bundle.certifications.map(normalizeTrainingRecord)),
          planAssignments: appendMissingRecords(next.planAssignments, bundle.planAssignments),
          planBusyEntries: appendMissingRecords(next.planBusyEntries, bundle.planBusyEntries),
          flightBookBaselines: appendMissingRecords(next.flightBookBaselines, bundle.baselines),
          externalFlightRecords: appendMissingRecords(next.externalFlightRecords, bundle.externalFlightRecords ?? []),
          documentProfiles: bundle.documentProfile && !next.documentProfiles[bundle.person.id] ? { ...next.documentProfiles, [bundle.person.id]: bundle.documentProfile } : next.documentProfiles,
          personalProfiles: bundle.personalProfile && !next.personalProfiles[bundle.person.id] ? { ...next.personalProfiles, [bundle.person.id]: bundle.personalProfile } : next.personalProfiles,
        };
      }
      if (entry.kind === "shift") {
        const items = entry.payload as Shift[];
        return { ...next, shifts: [...next.shifts.filter((item) => !items.some((saved) => saved.id === item.id)), ...items] };
      }
      if (entry.kind === "shiftSnapshot") {
        const item = entry.payload as Shift;
        return { ...next, shifts: [...next.shifts.filter((currentShift) => currentShift.id !== item.id), item] };
      }
      if (entry.kind === "certification") return { ...next, certifications: [...next.certifications.filter((item) => item.id !== (entry.payload as CertificationRecord).id), normalizeTrainingRecord(entry.payload as CertificationRecord)] };
      if (entry.kind === "baseline") return { ...next, flightBookBaselines: [...next.flightBookBaselines.filter((item) => item.id !== (entry.payload as FlightBookBaseline).id), entry.payload as FlightBookBaseline] };
      if (entry.kind === "externalFlight") return { ...next, externalFlightRecords: [...next.externalFlightRecords.filter((item) => item.id !== (entry.payload as ExternalFlightRecord).id), entry.payload as ExternalFlightRecord] };
      if (entry.kind === "registry") return { ...next, documentRegistry: [...next.documentRegistry.filter((item) => item.id !== (entry.payload as DocumentRegistryRecord).id), entry.payload as DocumentRegistryRecord] };
      if (entry.kind === "medicalReferral") return { ...next, medicalReferrals: [...next.medicalReferrals.filter((item) => item.id !== (entry.payload as MedicalReferralRecord).id), entry.payload as MedicalReferralRecord] };
      if (entry.kind === "planAssignment") return { ...next, planAssignments: [...next.planAssignments.filter((item) => item.id !== (entry.payload as PlanAssignment).id), entry.payload as PlanAssignment] };
      if (entry.kind === "planBusy") return { ...next, planBusyEntries: [...next.planBusyEntries.filter((item) => item.id !== (entry.payload as PlanBusyEntry).id), entry.payload as PlanBusyEntry] };
      return next;
    });
    setToast("Запись восстановлена из корзины");
  }
  function permanentlyDeleteTrashItem(entryId: string) {
    if (!window.confirm("Удалить запись из корзины без возможности восстановления?")) return;
    setData((current) => ({ ...current, trash: current.trash.filter((item) => item.id !== entryId) }));
    setToast("Запись окончательно удалена");
  }
  function restoreCheckpoint(checkpoint: RecoveryCheckpoint<AppData>) {
    if (!window.confirm(`Восстановить состояние до изменения «${checkpoint.sections.join(", ")}»?`)) return;
    previousDataRef.current = structuredClone(checkpoint.snapshot);
    setData(normalizeAppData(checkpoint.snapshot));
    setToast("Контрольная точка восстановлена");
  }
  function undoLastChange() {
    const checkpoint = checkpoints[0];
    if (!checkpoint) { setToast("Нет изменений для отмены"); return; }
    previousDataRef.current = structuredClone(checkpoint.snapshot);
    setData(normalizeAppData(checkpoint.snapshot));
    setCheckpoints((current) => {
      const next = current.slice(1);
      void saveCheckpoints(next, session.user.id);
      return next;
    });
    setToast("Последнее изменение отменено");
  }

  function savePerson(person: Omit<Person, "id" | "active">) {
    if (personModal && personModal !== "new") setData((current) => ({ ...current, people: current.people.map((item) => item.id === personModal.id ? { ...item, ...person } : item) }));
    else setData((current) => ({ ...current, people: [...current.people, { ...person, id: uid(), active: true }] }));
    setPersonModal(null); setToast(personModal === "new" ? "Сотрудник добавлен" : "Данные сотрудника обновлены");
  }
  function saveEmploymentChange(event: Omit<EmploymentEvent, "id" | "recordedAt">) {
    const person = dataRef.current.people.find((item) => item.id === employmentPerson?.id);
    if (!person) throw new Error("Карточка сотрудника не найдена. Откройте список заново.");
    const changed = changeEmploymentStatus(person, { ...event, id: uid(), recordedAt: new Date().toISOString() }, localIsoDate(new Date()));
    setData((current) => ({ ...current, people: current.people.map((item) => item.id === person.id ? { ...item, active: changed.active, employmentHistory: changed.employmentHistory } : item) }));
    setEmploymentPerson(null); setPersonModal(null);
    setToast(changed.active ? "Сотрудник принят повторно. Проверьте документы и допуски." : "Сотрудник переведён в архив. Все связанные данные сохранены.");
  }
  function deletePerson(person: Person) {
    const related = expandedShifts.filter((shift) => shift.personId === person.id).length
      + data.certifications.filter((record) => record.personId === person.id).length
      + data.planAssignments.filter((assignment) => assignment.personId === person.id).length
      + data.planBusyEntries.filter((entry) => entry.personId === person.id).length;
    if (!window.confirm(related ? `Удалить ${person.name} вместе со связанными записями (${related})?` : `Удалить ${person.name} из состава?`)) return;
    setData((current) => ({
      ...current,
      trash: [trashEntry("person", person.name, {
        person,
        shifts: current.shifts.filter((shift) => shift.personId === person.id || shift.segments.some((segment) => segment.commanderPersonId === person.id)),
        certifications: current.certifications.filter((record) => record.personId === person.id),
        planAssignments: current.planAssignments.filter((assignment) => assignment.personId === person.id),
        planBusyEntries: current.planBusyEntries.filter((entry) => entry.personId === person.id),
        baselines: current.flightBookBaselines.filter((baseline) => baseline.personId === person.id),
        externalFlightRecords: current.externalFlightRecords.filter((record) => record.personId === person.id),
        documentProfile: current.documentProfiles[person.id],
        personalProfile: current.personalProfiles[person.id],
      }), ...current.trash],
      people: current.people.filter((item) => item.id !== person.id),
      shifts: current.shifts
        .filter((shift) => shift.personId !== person.id)
        .map((shift) => ({
          ...shift,
          segments: shift.segments.map((segment) =>
            segment.commanderPersonId === person.id ? { ...segment, commanderPersonId: undefined } : segment),
        })),
      certifications: current.certifications.filter((record) => record.personId !== person.id),
      planAssignments: current.planAssignments.filter((assignment) => assignment.personId !== person.id),
      planBusyEntries: current.planBusyEntries.filter((entry) => entry.personId !== person.id),
      documentProfiles: Object.fromEntries(Object.entries(current.documentProfiles).filter(([personId]) => personId !== person.id)),
      flightBookBaselines: current.flightBookBaselines.filter((baseline) => baseline.personId !== person.id),
      externalFlightRecords: current.externalFlightRecords.filter((record) => record.personId !== person.id),
      personalProfiles: Object.fromEntries(Object.entries(current.personalProfiles).filter(([personId]) => personId !== person.id)),
    }));
    setPersonModal(null); setToast("Сотрудник удалён");
  }
  function saveShift(shift: ShiftDraft) {
    const editing = shiftModal && shiftModal !== "new" ? shiftModal : null;
    const { dateTo, ...base } = shift;
    const hasPeriod = multiDayActivities.includes(shift.activity) && Boolean(dateTo && dateTo > shift.date);
    const dates = hasPeriod ? enumerateDates(shift.date, dateTo!) : [shift.date];
    // Месячный план — ориентир, а не ограничение для фактических данных.
    // Факт всегда сохраняется в журнал и автоматически появляется в фактическом плане.
    const periodId = hasPeriod ? editing?.periodId ?? uid() : undefined;
    const createdAt = editing?.createdAt ?? new Date().toISOString();
    const records: Shift[] = dates.map((date) => {
      const sundayOff = base.activity === "periodic_training" && isSundayDate(date);
      const timing = normalizeActivityTiming(base.activity, sundayOff ? "" : base.start, sundayOff ? 0 : base.workMinutes);
      return {
        ...base,
        id: dates.length === 1 && editing ? editing.id : uid(),
        date,
        activity: sundayOff ? "dayoff" : base.activity,
        start: timing.start,
        workMinutes: timing.workMinutes,
        segments: sundayOff || base.activity === "periodic_training" ? [] : base.segments,
        note: sundayOff ? [base.note, PERIODIC_SUNDAY_NOTE].filter(Boolean).join(" · ") : base.note,
        createdAt,
        periodId,
        periodStart: periodId ? dates[0] : undefined,
        periodEnd: periodId ? dates.at(-1) : undefined,
        periodActivity: periodId || base.activity === "periodic_training" ? base.activity : undefined,
        periodNote: periodId || base.activity === "periodic_training" ? base.note : undefined,
      };
    });
    setData((current) => {
      const kept = editing ? current.shifts.filter((item) => editing.periodId ? item.periodId !== editing.periodId : item.id !== editing.id) : current.shifts;
      return {
        ...current,
        shifts: [...kept, ...records],
      };
    });
    if (!editing && view === "shifts" && journalFilters.dateFrom === journalFilters.dateTo) {
      setJournalFilters({ dateFrom: shift.date, dateTo: shift.date, personId: journalFilters.personId === shift.personId ? journalFilters.personId : "" });
    }
    closeShiftModal(); setToast(hasPeriod ? `Период сохранён: ${dates.length} дн.` : "Запись сохранена");
  }
  function deleteShift(shift: Shift) {
    const periodText = shift.periodId && shift.periodStart && shift.periodEnd ? ` весь период ${formatDate(shift.periodStart)} — ${formatDate(shift.periodEnd)}` : ` запись ${formatDate(shift.date)}`;
    if (!window.confirm(`Удалить${periodText}?`)) return;
    setData((current) => {
      const removed = current.shifts.filter((item) => shift.periodId ? item.periodId === shift.periodId : item.id === shift.id);
      return { ...current, shifts: current.shifts.filter((item) => shift.periodId ? item.periodId !== shift.periodId : item.id !== shift.id), trash: [trashEntry("shift", shift.periodId ? `Период с ${formatDate(shift.periodStart ?? shift.date)}` : `Смена ${formatDate(shift.date)}`, removed), ...current.trash] };
    }); closeShiftModal(); setToast(shift.periodId ? "Период перемещён в корзину" : "Запись перемещена в корзину");
  }
  function deleteFlight(shift: Shift, segmentId: string) {
    const selectedSegment = shift.segments.find((segment) => segment.id === segmentId);
    const removedIds = new Set(shift.segments
      .filter((segment) => selectedSegment?.splitGroupId ? segment.splitGroupId === selectedSegment.splitGroupId : segment.id === segmentId)
      .map((segment) => segment.id));
    const remaining = shift.segments.filter((segment) => !removedIds.has(segment.id));
    if (!remaining.length) { deleteShift(shift); return; }
    if (!window.confirm(`${selectedSegment?.splitGroupId ? "Удалить обе части разделённой смены" : "Удалить выбранный полёт"} за ${formatDate(shift.date)}?`)) return;
    setData((current) => ({
      ...current,
      trash: [trashEntry("shiftSnapshot", `Полёт ${formatDate(shift.date)}`, current.shifts.find((item) => item.id === shift.id) ?? shift), ...current.trash],
      shifts: current.shifts.map((item) => item.id === shift.id
        ? deriveFlightTiming({ ...item, segments: item.segments.filter((segment) => !removedIds.has(segment.id)) })
        : item),
    }));
    setToast(selectedSegment?.splitGroupId ? "Разделённая смена удалена" : "Полёт удалён");
  }
  function importAviabit(payload: ImportPayload) {
    setData((current) => {
      const personId = payload.targetPersonId ?? uid();
      const aircraftTypes = [...new Set(payload.records.map((record) => record.aircraftType).filter(Boolean))];
      const people = payload.targetPersonId ? current.people : [...current.people, {
        id: personId,
        name: payload.personName,
        position: "Командир ВС",
        permissions: [],
        aircraftTypes,
        qualifications: aircraftTypes.length ? [{ id: uid(), operators: [], aircraftTypes, seats: ["Командир ВС"], nightAircraftTypes: [] }] : [],
        active: true,
      }];
      const kept = current.certifications.filter((record) => !(record.personId === personId && record.source === "aviabit"));
      return { ...current, people, certifications: [...kept, ...payload.records.map((record) => normalizeTrainingRecord({ ...record, personId }))] };
    });
    setAviabitModal(false); setView("personal"); setToast(`Импортировано записей: ${payload.records.length}`);
  }
  function importWorkTime(records: ImportedWorkTimeShift[]) {
    const preview = mergeImportedWorkTime(data.shifts, records);
    setData((current) => {
      const merged = mergeImportedWorkTime(current.shifts, records);
      return { ...current, shifts: merged.shifts.map((shift) => normalizeShift(shift as Shift)) };
    });
    setToast(`Импорт завершён: добавлено ${preview.addedRows}, пропущено дублей ${preview.duplicateRows}`);
  }
  function upsertCertification(record: CertificationRecord) {
    const normalizedRecord = normalizeTrainingRecord(record);
    setData((current) => ({ ...current, certifications: current.certifications.some((item) => item.id === normalizedRecord.id) ? current.certifications.map((item) => item.id === normalizedRecord.id ? normalizedRecord : item) : [...current.certifications, normalizedRecord] })); setToast("Запись личного дела сохранена");
  }
  function deleteCertification(recordId: string) { setData((current) => { const record = current.certifications.find((item) => item.id === recordId); return { ...current, certifications: current.certifications.filter((item) => item.id !== recordId), trash: record ? [trashEntry("certification", record.certificationType || record.category || "Документ", record), ...current.trash] : current.trash }; }); setToast("Запись перемещена в корзину"); }
  function upsertFlightBookBaseline(baseline: FlightBookBaseline) {
    setData((current) => ({
      ...current,
      flightBookBaselines: current.flightBookBaselines.some((item) => item.id === baseline.id)
        ? current.flightBookBaselines.map((item) => item.id === baseline.id ? baseline : item)
        : [...current.flightBookBaselines, baseline],
    }));
    setToast("Исходный налёт сохранён");
  }
  function deleteFlightBookBaseline(baselineId: string) {
    setData((current) => { const baseline = current.flightBookBaselines.find((item) => item.id === baselineId); return {
      ...current,
      flightBookBaselines: current.flightBookBaselines.filter((item) => item.id !== baselineId),
      trash: baseline ? [trashEntry("baseline", `Исходный налёт ${baseline.date}`, baseline), ...current.trash] : current.trash,
    }; });
    setToast("Контрольная точка перемещена в корзину");
  }
  function upsertExternalFlight(record: ExternalFlightRecord) {
    setData((current) => ({ ...current, externalFlightRecords: current.externalFlightRecords.some((item) => item.id === record.id)
      ? current.externalFlightRecords.map((item) => item.id === record.id ? record : item)
      : [...current.externalFlightRecords, record] }));
    setToast("Налёт по справке сохранён");
  }
  function deleteExternalFlight(recordId: string) {
    setData((current) => { const record = current.externalFlightRecords.find((item) => item.id === recordId); return {
      ...current,
      externalFlightRecords: current.externalFlightRecords.filter((item) => item.id !== recordId),
      trash: record ? [trashEntry("externalFlight", `Налёт по справке за ${record.month}`, record), ...current.trash] : current.trash,
    }; });
    setToast("Налёт по справке перемещён в корзину");
  }
  function savePilotPersonalProfile(personId: string, profile: PilotPersonalProfile) {
    const passportParts = profile.personalInfo.passportSeriesNumber.trim().split(/\s+/);
    const educationParts = profile.personalInfo.educationSeriesNumber.trim().split(/\s+/);
    setData((current) => ({
      ...current,
      personalProfiles: { ...current.personalProfiles, [personId]: profile },
      documentProfiles: {
        ...current.documentProfiles,
        [personId]: {
          ...EMPTY_DOCUMENT_PROFILE,
          ...(current.documentProfiles[personId] ?? {}),
          birthDate: profile.birthDate,
          snils: profile.personalInfo.snils,
          passportSeries: passportParts[0] ?? "",
          passportNumber: passportParts.slice(1).join(" "),
          educationDocumentSeries: educationParts[0] ?? "",
          educationDocumentNumber: educationParts.slice(1).join(" "),
          educationQualification: profile.personalInfo.specialty,
          educationLevel: profile.personalInfo.educationLevel,
          email: profile.email,
          phone: profile.phone,
        },
      },
    }));
    setToast("Личное дело обновлено");
  }
  function upsertRegistryRecord(record: DocumentRegistryRecord) {
    setData((current) => ({
      ...current,
      documentRegistry: current.documentRegistry.some((item) => item.id === record.id)
        ? current.documentRegistry.map((item) => item.id === record.id ? record : item)
        : [...current.documentRegistry, record],
    }));
    setToast("Запись реестра сохранена");
  }
  function deleteRegistryRecord(recordId: string) {
    setData((current) => { const record = current.documentRegistry.find((item) => item.id === recordId); return { ...current, documentRegistry: current.documentRegistry.filter((item) => item.id !== recordId), trash: record ? [trashEntry("registry", `Реестр ${record.number}`, record), ...current.trash] : current.trash }; });
    setToast("Запись реестра перемещена в корзину");
  }
  function upsertMedicalReferral(record: MedicalReferralRecord) {
    setData((current) => ({ ...current, medicalReferrals: current.medicalReferrals.some((item) => item.id === record.id) ? current.medicalReferrals.map((item) => item.id === record.id ? record : item) : [...current.medicalReferrals, record] }));
    setToast("Медицинское направление сохранено");
  }
  function deleteMedicalReferral(recordId: string) {
    setData((current) => { const record = current.medicalReferrals.find((item) => item.id === recordId); return { ...current, medicalReferrals: current.medicalReferrals.filter((item) => item.id !== recordId), trash: record ? [trashEntry("medicalReferral", `Направление № ${record.number}`, record), ...current.trash] : current.trash }; });
    setToast("Медицинское направление перемещено в корзину");
  }
  function saveAircraftDocument(record: AircraftDocumentRecord, replaceId?: string) {
    setData((current) => ({
      ...current,
      aircraftDocuments: [
        ...current.aircraftDocuments.map((item) => item.id === replaceId ? { ...item, archivedAt: new Date().toISOString() } : item),
        record,
      ],
    }));
    setToast(replaceId ? "Новая версия документа сохранена, прежняя перенесена в историю" : "Судовой документ добавлен");
  }
  function deleteAircraftDocument(recordId: string) {
    setData((current) => ({
      ...current,
      aircraftDocuments: current.aircraftDocuments.map((item) => item.id === recordId ? { ...item, archivedAt: new Date().toISOString() } : item),
    }));
    setToast("Документ перенесён в историю");
  }
  function savePlanAssignment(assignment: PlanAssignment) {
    setData((current) => ({
      ...current,
      planAssignments: current.planAssignments.some((item) => item.id === assignment.id)
        ? current.planAssignments.map((item) => item.id === assignment.id ? assignment : item)
        : [...current.planAssignments.filter((item) => !(item.date === assignment.date && item.aircraft === assignment.aircraft && item.role === assignment.role)), assignment],
    }));
    setToast("Назначение сохранено");
  }
  function savePlanAssignments(assignments: PlanAssignment[]) {
    setData((current) => {
      const slotKeys = new Set(assignments.map((item) => `${item.date}|${item.aircraft}|${item.role}`));
      return {
        ...current,
        planAssignments: [
          ...current.planAssignments.filter((item) => !slotKeys.has(`${item.date}|${item.aircraft}|${item.role}`)),
          ...assignments,
        ],
      };
    });
    setToast(`Назначения сохранены: ${assignments.length}`);
  }
  function deletePlanAssignment(assignmentId: string) {
    setData((current) => { const record = current.planAssignments.find((item) => item.id === assignmentId); return { ...current, planAssignments: current.planAssignments.filter((item) => item.id !== assignmentId), trash: record ? [trashEntry("planAssignment", `Назначение ${record.aircraft} · ${formatDate(record.date)}`, record), ...current.trash] : current.trash }; });
    setToast("Назначение перемещено в корзину");
  }
  function savePlanBusy(entry: PlanBusyEntry) {
    setData((current) => ({
      ...current,
      planBusyEntries: current.planBusyEntries.some((item) => item.id === entry.id)
        ? current.planBusyEntries.map((item) => item.id === entry.id ? entry : item)
        : [...current.planBusyEntries, entry],
    }));
    setToast("Занятость сохранена");
  }
  function savePlanBusyEntries(entries: PlanBusyEntry[]) {
    setData((current) => ({ ...current, planBusyEntries: [...current.planBusyEntries, ...entries] }));
    setToast(`Дни занятости сохранены: ${entries.length}`);
  }
  function deletePlanBusy(entryId: string) {
    setData((current) => { const record = current.planBusyEntries.find((item) => item.id === entryId); return { ...current, planBusyEntries: current.planBusyEntries.filter((item) => item.id !== entryId), trash: record ? [trashEntry("planBusy", `${planBusyLabels[record.activity]} · ${formatDate(record.dateFrom)}`, record), ...current.trash] : current.trash }; });
    setToast("Занятость перемещена в корзину");
  }
  function exportBackup() {
    const now = new Date();
    download(backupFileName(now), JSON.stringify({ version: 16, exportedAt: now.toISOString(), checksum: backupChecksum(data), data }, null, 2));
    setToast("Проверенная резервная копия сохранена");
  }
  function importBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; if (!file) return;
    file.text().then((text) => {
      const parsed = JSON.parse(text) as unknown;
      const validation = validateBackupEnvelope(parsed);
      if (!validation.valid) throw new Error(validation.error);
      const restored = normalizeAppData({ ...validation.data, cumulativeFlightSource: validation.data.cumulativeFlightSource ?? dataRef.current.cumulativeFlightSource } as Partial<AppData>);
      setRestoreError("");
      setBackupPreview({ filename: file.name, data: restored });
    }).catch((caught) => setToast(caught instanceof Error ? caught.message : "Не удалось прочитать резервную копию"));
    event.target.value = "";
  }
  async function confirmBackupRestore() {
    if(!backupPreview || restoreBusy)return;
    if(cloudSaveRunningRef.current){setRestoreError("Дождитесь завершения текущей отправки в облако, затем подтвердите восстановление ещё раз.");return;}
    restoreRunningRef.current=true;
    setRestoreBusy(true);setRestoreError("");
    try {
      const previous=structuredClone(dataRef.current);
      const checkpoint: RecoveryCheckpoint<AppData>={id:uid(),createdAt:new Date().toISOString(),sections:["До восстановления базы из файла"],snapshot:previous};
      const nextCheckpoints=[checkpoint,...checkpoints].slice(0,MAX_CHECKPOINTS);
      await saveCheckpoints(nextCheckpoints, session.user.id);
      const restored=backupPreview.data;
      await saveData(restored, session.user.id);
      setCheckpoints(nextCheckpoints);previousDataRef.current=structuredClone(restored);
      dataRef.current=restored;setData(restored);setLocalSavedData(restored);setSaveState("saved");setBackupPreview(null);
      setToast("База восстановлена. Предыдущее состояние сохранено в истории.");
    }catch{setRestoreError("Восстановление не завершено. Не удалось сохранить контрольную точку или новую базу. Текущие данные в интерфейсе не заменены.");}
    finally{restoreRunningRef.current=false;setRestoreBusy(false);}
  }
  const cloudPending=useMemo(()=>!lastCloudData||workspaceChanged(data,lastCloudData),[data,lastCloudData]);
  const saveStatus=workspaceSaveStatus({localSaved:localSavedData===data,localError:saveState==="error",cloudPhase,cloudPending,cloudSaving,lastCloudSavedAt});
  const rosterReadiness = view === "dashboard" ? readinessSummary(data.people, readinessByPerson) : null;

  if(!hydrated)return <Loading/>;
  if(loadError)return <div className="loading"><p role="alert">{loadError}</p><button className="secondary-button" onClick={()=>window.location.reload()}>Повторить открытие</button></div>;
  if(cloudPhase==="checking")return <Loading/>;
  if(cloudPhase==="migration")return <CloudMigration counts={{people:data.people.length,shifts:data.shifts.length,documents:data.certifications.length}} onUpload={()=>void migrateToCloud()} onSignOut={()=>void supabase.auth.signOut()} loading={cloudBusy} error={cloudError}/>;
  return <div className="app-shell flight-board" data-section={view}>
    <header className="app-header">
      <div className="brand"><div className="brand-mark">
        {/* The public asset must stay relative so it also works under the GitHub Pages repository path. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="sidebar-icon.png" alt="" />
      </div><div><strong>Штаб ЛС</strong><span>Лётная служба</span></div></div>
      <div className={`header-status ${saveStatus.tone}`}><span className="status-dot" /><div role="status" aria-live="polite" title={cloudError||undefined}><strong>{cloudPhase==="conflict"?"Конфликт версий":"Рабочая база"}</strong><strong className="compact-sync-label">{saveStatus.tone === "error" ? "Проверь сохранение" : cloudPhase === "offline" ? "Без связи" : saveStatus.tone === "saving" ? "Сохраняю…" : "Сохранено"}</strong><span className="save-state">{saveStatus.local}</span><span className="save-state">{saveStatus.cloud}{!cloudPending&&!cloudSaving&&lastCloudSavedAt&&cloudPhase==="ready"?` · ${new Intl.DateTimeFormat("ru-RU",{hour:"2-digit",minute:"2-digit"}).format(new Date(lastCloudSavedAt))}`:""}</span></div>{["offline","error"].includes(cloudPhase)&&<button className="row-action" disabled={cloudSaving} onClick={()=>void reloadCloud()}>Повторить</button>}<button className="row-action" onClick={()=>void supabase.auth.signOut()}>Выйти</button></div>
      <input ref={importRef} hidden type="file" accept="application/json,.json" onChange={importBackup} />
      <MobileNavigation<View> active={view} onNavigate={navigateView} primary={[
        { id: "dashboard", label: "Главная", glyph: "⌂" }, { id: "shifts", label: "Смены", glyph: "▤" },
        { id: "people", label: "Состав", glyph: "♙" }, { id: "analytics", label: "Отчёты", glyph: "▥" },
      ]} secondary={[
        { id: "planning", label: "Месячный план", detail: "Назначения по бортам и ролям", glyph: "▦", group: "Планирование" },
        { id: "actual", label: "Фактический план", detail: "Занятость по людям за месяц", glyph: "▦", group: "Планирование" },
        { id: "crew", label: "Расстановка экипажей", glyph: "◎", group: "Планирование" },
        { id: "training", label: "Подготовки", detail: "Периодические и лётные по сотрудникам", glyph: "▣", group: "Контроль" },
        { id: "control", label: "Контрольный журнал", detail: "Сроки, рабочее время и отдых", glyph: "✓", group: "Контроль" },
        { id: "personal", label: "Личные дела", glyph: "▣", group: "Контроль" },
        { id: "documentation", label: "Документация и формы", glyph: "▤", group: "Служебное" },
        { id: "import", label: "Импорт", glyph: "⇩", group: "Служебное" },
        { id: "settings", label: "Настройки", glyph: "⚙", group: "Служебное" },
      ]} />
    </header>
    <main className={`workspace ${view === "dashboard" || view === "shifts" ? "workspace-flight-desk" : ""} ${view === "dashboard" && data.people.length ? "workspace-training" : ""}`}>
      <header className="topbar flight-board-top">
        <WorldClocks />
        <div className="topbar-title"><p className="eyebrow current-date">{new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date())}</p><h1>{view === "dashboard" ? "Лётная доска" : viewTitle(view)}</h1></div>
        <div className="top-actions">{view === "dashboard"
          ? <button className="primary-button flight-board-top-add" disabled={!data.people.some((person) => person.active)} onClick={() => openNewShift()}>+ Записать смену</button>
          : <button className="secondary-button" onClick={() => navigateView("dashboard")}>‹ На главную</button>}</div>
      </header>
      {legacyAvailable && <details className="legacy-disclosure">
        <summary>Прежняя копия на устройстве</summary>
        <div className="report-scope-note">Эта копия не привязана к аккаунту. Скачайте её, чтобы сохранить отдельно. При необходимости копию можно проверить и импортировать.
          <div className="legacy-actions"><button type="button" className="row-action" onClick={() => void readLegacyWorkspace().then((legacy) => { if (legacy) download("BaseShtab-before-account-separation.json", JSON.stringify(legacy, null, 2)); })}>Скачать копию</button><button type="button" className="row-action" onClick={() => setLegacyAvailable(false)}>Скрыть</button></div>
        </div>
      </details>}
      {!hydrated ? <Loading /> : view === "dashboard"
        ? <>
          {data.people.length > 0 && <div className="flight-board-brief">
          {rosterReadiness && <aside className="dashboard-status-strip" aria-label="Рабочие показатели">
            <h2>По базе</h2>
            <button type="button" onClick={() => navigateView("people")}><span>Допущены</span><strong>{rosterReadiness.allowed} / {rosterReadiness.total}</strong></button>
            <button type="button" onClick={() => navigateView("control")}><span>Замечания</span><strong className={alerts.length ? "dashboard-status-warning" : undefined}>{alerts.length}</strong></button>
            <button type="button" onClick={() => navigateView("analytics")}><span>Налёт за месяц</span><strong>{formatDuration(totalFlight)}</strong></button>
          </aside>}
          <TrainingHome people={data.people} records={data.certifications} definitions={data.personalDocumentDefinitions} todayIso={todayIso}
            onOpenPerson={(id) => openPersonal(id, "dashboard")} onOpenTraining={() => navigateView("training")} />
          </div>}
          <section className="dashboard-operational" aria-label="Рабочие показатели и предупреждения">
          <Dashboard
          people={data.people}
          shifts={monthSortedShifts}
          alerts={alerts}
          workTimeInput={workTimeInput}
          totalFlight={totalFlight}
          restMap={restMap}
          assumedCompliantRestIds={assumedCompliantRestIds}
          readinessByPerson={readinessByPerson}
          onAddShift={() => openNewShift()}
          onRestore={() => importRef.current?.click()}
          onNavigate={navigateView}
          onOpenAlert={(alert) => { setControlFocus(alert.title); setView("control"); }}
        />
          </section>
        </>
        : view === "analytics"
          ? <>
            <section className="report-entry-links" aria-label="Отчёты и формы">
              <button type="button" className="primary-button" disabled={!data.people.length} onClick={() => setReportFromNav(true)}>Отчёты по сменам и налёту</button>
              <button type="button" className="secondary-button" onClick={openForms}>Формы и шаблоны</button>
            </section>
            <AnalyticsView people={data.people} shifts={expandedShifts} busyEntries={data.planBusyEntries} alerts={alerts} onNavigate={navigateView} />
          </>
        : view === "import"
          ? <ImportCenterView counts={{ people: data.people.length, shifts: data.shifts.length, documents: data.certifications.length, baselines: data.flightBookBaselines.length }} onStart={(kind) => {
            if (kind === "backup") importRef.current?.click();
            else if (kind === "worktime") setWorkTimeImportModal(true);
            else if (kind === "aviabit") setAviabitModal(true);
            else { openPersonal("", "import", "flightbook"); }
          }} />
        : view === "documentation"
          ? <DocumentationView
            initialTab={documentsEntry}
            onBackToReports={documentsEntry === "forms" ? () => navigateView("analytics") : undefined}
            people={data.people.map((person) => ({ ...person, division: data.personalProfiles[person.id]?.division ?? "" }))}
            certifications={data.certifications}
            shifts={data.shifts}
            baselines={data.flightBookBaselines}
            registry={data.documentRegistry}
            medicalReferrals={data.medicalReferrals}
            profiles={data.documentProfiles}
            settings={data.documentSettings}
            company={data.settings}
            aircraftDocuments={data.aircraftDocuments}
            onUpsertRegistry={upsertRegistryRecord}
            onDeleteRegistry={deleteRegistryRecord}
            onUpsertMedicalReferral={upsertMedicalReferral}
            onDeleteMedicalReferral={deleteMedicalReferral}
            onSettingsChange={(patch) => setData((current) => ({ ...current, documentSettings: { ...current.documentSettings, ...patch } }))}
            onSaveAircraftDocument={saveAircraftDocument}
            onDeleteAircraftDocument={deleteAircraftDocument}
            onNotify={setToast}
          />
          : view === "settings"
            ? <SettingsView
              settings={data.settings}
              fleet={data.aircraftFleet}
              checkpoints={checkpoints}
              trash={data.trash}
              onChange={(patch) => setData((current) => ({ ...current, settings: { ...current.settings, ...patch } }))}
              onFleetChange={(aircraftFleet) => setData((current) => ({ ...current, aircraftFleet }))}
              onExport={exportBackup}
              onRestore={() => importRef.current?.click()}
              onUndo={undoLastChange}
              onRestoreCheckpoint={restoreCheckpoint}
              onRestoreTrash={restoreTrashItem}
              onDeleteTrash={permanentlyDeleteTrashItem}
            />
        : view === "shifts"
          ? <>
          <ShiftsView
            people={data.people}
            shifts={sortedShifts}
            assignments={data.planAssignments}
            busyEntries={data.planBusyEntries}
            externalFlights={data.externalFlightRecords}
            cumulativeFlightSource={data.cumulativeFlightSource}
            restMap={restMap}
            assumedCompliantRestIds={assumedCompliantRestIds}
            filters={journalFilters}
            onFiltersChange={setJournalFilters}
            onAdd={(date) => openNewShift({ personId: "", date })}
            onOpenPlan={() => navigateView("planning")}
            onEdit={openShiftForEdit}
            onDelete={deleteShift}
            onDeleteFlight={deleteFlight}
            onEditPlan={(request) => { setPlanEditRequest(request); setView("planning"); }}
            onDeletePlanAssignment={deletePlanAssignment}
            onDeletePlanBusy={deletePlanBusy}
            onImport={importWorkTime}
            onNotify={setToast}
          />
          </>
          : view === "crew"
            ? <CrewDeploymentView people={data.people} assignments={data.planAssignments} shifts={expandedShifts} readiness={readinessByPerson} fleet={data.aircraftFleet} onOpenPlan={(cell, assignment) => { setSelectedPlanMonth(cell.date.slice(0, 7)); setSelectedPlanDate(cell.date); setPlanEditRequest(assignment ? { kind: "assignment", id: assignment.id } : { kind: "cell", ...cell }); setView("planning"); }} />
          : view === "training"
            ? <TrainingMatrixView people={data.people} records={data.certifications} definitions={data.personalDocumentDefinitions} busyEntries={data.planBusyEntries} onOpenPerson={(personId) => openPersonal(personId, "training")} onPlan={savePlanBusy} onNotify={setToast} />
          : view === "people"
            ? <PeopleView people={data.people} shifts={expandedShifts} readinessByPerson={readinessByPerson} filters={rosterFilters} onFiltersChange={setRosterFilters} onAdd={() => setPersonModal("new")} onEdit={setPersonModal} onEmploymentChange={setEmploymentPerson} onOpenPersonal={(personId) => openPersonal(personId, "people")} />
            : view === "personal"
              ? <PersonalFilesView
                people={data.people}
                shifts={expandedShifts}
                records={data.certifications}
                baselines={data.flightBookBaselines}
                externalFlights={data.externalFlightRecords}
                profiles={data.personalProfiles}
                documentDefinitions={data.personalDocumentDefinitions}
                onImportClick={() => setAviabitModal(true)}
                onUpsert={upsertCertification}
                onDelete={deleteCertification}
                onUpsertBaseline={upsertFlightBookBaseline}
                onDeleteBaseline={deleteFlightBookBaseline}
                onUpsertExternalFlight={upsertExternalFlight}
                onDeleteExternalFlight={deleteExternalFlight}
                onProfileChange={savePilotPersonalProfile}
                onDefinitionsChange={(definitions) => setData((current) => ({ ...current, personalDocumentDefinitions: definitions }))}
                onNotify={setToast}
                initialPersonId={personalTargetId}
                initialMode={personalEntry.mode}
                backLabel={personalEntry.from === "import" ? "К импорту" : personalEntry.from === "training" ? "К подготовкам" : personalEntry.from === "dashboard" ? "На главную" : "К составу"}
                onBack={() => navigateView(personalEntry.from === "personal" ? "people" : personalEntry.from)}
                onPersonChange={setPersonalTargetId}
              />
              : view === "control"
                ? <ControlJournalView key={controlFocus} initialQuery={controlFocus} rows={controlRows} alerts={alerts} onNotify={setToast} />
                : view === "actual"
                  ? <ActualPlanView
                    selectedMonth={selectedPlanMonth} onMonthChange={setSelectedPlanMonth} initialDate={selectedPlanDate} onDateChange={setSelectedPlanDate} onOpenPlanned={() => navigateView("planning")}
                    people={data.people}
                    shifts={expandedShifts}
                    onNotify={setToast}
                    onAdd={(personId, date) => openNewShift({ personId, date })}
                    onEdit={(selected) => {
                      const source = data.shifts.find((item) => item.id === selected.linkedSourceShiftId);
                      openShiftForEdit(source ?? selected as Shift);
                    }}
                  />
                  : <MonthlyPlanView
                selectedMonth={selectedPlanMonth} onMonthChange={setSelectedPlanMonth} initialDate={selectedPlanDate} onDateChange={setSelectedPlanDate} onOpenFact={() => navigateView("actual")}
                people={data.people.map((person) => ({ ...person, readiness: readinessByPerson[person.id], readinessStatus: readinessByPerson[person.id]?.status, readinessReason: readinessBlockReason(readinessByPerson[person.id]) ?? readinessByPerson[person.id]?.reasons[0]?.detail ?? "" }))}
                shifts={expandedShifts}
                autoOptions={data.autoPlanOptions}
                onAutoOptionsChange={(autoPlanOptions) => setData(current => ({...current, autoPlanOptions}))}
                eligibility={autoPlanEligibility}
                assignments={data.planAssignments}
                busyEntries={data.planBusyEntries}
                fleet={data.aircraftFleet}
                onSaveAssignment={savePlanAssignment}
                onSaveAssignments={savePlanAssignments}
                onDeleteAssignment={deletePlanAssignment}
                onSaveBusy={savePlanBusy}
                onSaveBusyEntries={savePlanBusyEntries}
                onDeleteBusy={deletePlanBusy}
                onNotify={setToast}
                editRequest={planEditRequest}
                onEditRequestHandled={() => setPlanEditRequest(null)}
              />}
    </main>
    {personModal && <PersonModal person={personModal === "new" ? null : personModal} availableAircraftTypes={orderedUnique(data.aircraftFleet.map((aircraft) => canonicalAircraftType(aircraft.type)), aircraftTypeOptions)} onClose={() => setPersonModal(null)} onSubmit={savePerson} onDelete={personModal === "new" ? undefined : () => deletePerson(personModal)} />}
    {employmentPerson && <EmploymentStatusDialog person={employmentPerson} onClose={() => setEmploymentPerson(null)} onConfirm={saveEmploymentChange} />}
    {shiftModal && <ShiftModal
      people={data.people}
      fleet={data.aircraftFleet}
      readinessByPerson={readinessByPerson}
      shift={shiftModal === "new" ? null : shiftModal}
      initialPersonId={shiftModal === "new" ? newShiftDefaults?.personId : undefined}
      initialDate={shiftModal === "new" ? newShiftDefaults?.date : undefined}
      onClose={closeShiftModal}
      onSubmit={saveShift}
      onDelete={shiftModal === "new" ? undefined : () => deleteShift(shiftModal)}
    />}
    {reportFromNav && <FlightReportModal people={data.people} shifts={data.shifts} externalFlights={data.externalFlightRecords} cumulativeFlightSource={data.cumulativeFlightSource} assignments={data.planAssignments} busyEntries={data.planBusyEntries} onClose={() => setReportFromNav(false)} onNotify={setToast} />}
    {aviabitModal && <ImportAviabitModal people={data.people} onClose={() => setAviabitModal(false)} onSubmit={importAviabit} />}
    {workTimeImportModal && <WorkTimeImportModal people={data.people} shifts={data.shifts} onClose={() => setWorkTimeImportModal(false)} onSubmit={(records) => { importWorkTime(records); setWorkTimeImportModal(false); }} />}
    {backupPreview&&!syncConflict&&<BackupPreviewDialog filename={backupPreview.filename} current={data as unknown as Record<string,unknown>} restored={backupPreview.data as unknown as Record<string,unknown>} busy={restoreBusy} error={restoreError} onCancel={()=>setBackupPreview(null)} onConfirm={()=>void confirmBackupRestore()}/>}
    {syncConflict&&<SyncConflictDialog key={`${syncConflict.version}-${syncConflict.conflicts.map((conflict)=>conflict.id).join(";")}`} conflicts={syncConflict.conflicts} workspace={data as unknown as Record<string,unknown>} onConfirm={confirmSyncChoices}/>}
    {toast && <div className="toast" role="status">{toast}</div>}
  </div>;
}

function viewTitle(view: View): string {
  return {
    dashboard: "Лётная доска",
    shifts: "Смены",
    people: "Сотрудники",
    personal: "Личные дела",
    control: "Контрольный журнал",
    crew: "Расстановка экипажей",
    training: "Матрица подготовки",
    import: "Единый центр импорта",
    analytics: "Отчёты",
    planning: "Месячный план",
    actual: "Фактический план",
    documentation: "Документация",
    settings: "Настройки",
  }[view];
}
function Loading() { return <div className="loading"><span /><p>Открываю локальную базу…</p></div>; }

function WorldClocks() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const update = () => setNow(new Date());
    update();
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return <div className="world-clocks" aria-label="Мировые часы">{operationalClocks.map((clock) => {
    const value = now ? clock.format.format(now) : "––:––:––";
    return <div className="clock-card" key={clock.timeZone} data-local={clock.label === "Сочи" || undefined}>
      <span className="clock-city">{clock.label}</span>
      <time dateTime={now?.toISOString()} className="clock-value">{value.slice(0, 5)}<small className="clock-seconds">{value.slice(5)}</small></time>
    </div>;
  })}</div>;
}

function Dashboard({
  people,
  shifts,
  alerts,
  workTimeInput,
  totalFlight,
  restMap,
  assumedCompliantRestIds,
  readinessByPerson,
  onAddShift,
  onRestore,
  onNavigate,
  onOpenAlert,
}: {
  people: Person[];
  shifts: Shift[];
  alerts: DashboardAlert[];
  workTimeInput: WorkTimeDashboardInput;
  totalFlight: number;
  restMap: Map<string, number>;
  assumedCompliantRestIds: Set<string>;
  readinessByPerson: Record<string, EmployeeReadiness>;
  onAddShift: () => void;
  onRestore: () => void;
  onNavigate: (view: View) => void;
  onOpenAlert: (alert: DashboardAlert) => void;
}) {
  if (!people.length) return <section className="empty-start"><div className="empty-visual"><span>01</span><i /></div><p className="eyebrow">Новая или пустая база</p><h2>Восстановите рабочую базу из резервной копии</h2><p>Выберите ранее сохранённый файл BaseShtab. Сотрудники, смены, планы, личные дела и настройки предприятия будут восстановлены на этом устройстве.</p><button className="primary-button" onClick={onRestore}>Восстановить базу из файла</button></section>;
  const readiness = readinessSummary(people, readinessByPerson);
  const workload = workloadSummary(people, shifts);
  const aircraftUsage = aircraftUsageSummary(shifts);
  const readinessTotal = Math.max(1, readiness.total);
  const maxWorkload = Math.max(1, ...workload.map((row) => row.workMinutes));
  const maxAircraftFlight = Math.max(1, ...aircraftUsage.map((row) => row.flightMinutes));
  return <><section className="metric-grid dashboard-metrics"><Metric label="Готовы к работе" value={`${readiness.allowed} из ${readiness.total}`} detail="полностью допущены" tone="green" /><Metric label="С ограничениями" value={String(readiness.restricted)} detail="требуют контроля" tone="violet" /><Metric label="Не допущены" value={String(readiness.notAllowed)} detail="есть критические замечания" tone={readiness.notAllowed ? "red" : "green"} /><Metric label="Полётное время" value={formatDuration(totalFlight)} detail="в текущем месяце" tone="teal" /><Metric label="Предупреждения" value={String(alerts.length)} detail={alerts.length ? "открытых замечаний" : "замечаний нет"} tone={alerts.length ? "red" : "green"} /></section>
    <section className="dashboard-insights">
      <article className="panel readiness-card"><div className="insight-heading"><div><p className="eyebrow">Готовность состава</p><h2>Допуски и документы</h2></div><button className="link-button" onClick={() => onNavigate("control")}>Открыть контроль →</button></div><div className="readiness-content"><div className="readiness-donut" style={{ background: `conic-gradient(#317a5f 0 ${(readiness.allowed/readinessTotal)*100}%, #d5a34e 0 ${((readiness.allowed+readiness.restricted)/readinessTotal)*100}%, #c84c4c 0 ${((readiness.allowed+readiness.restricted+readiness.notAllowed)/readinessTotal)*100}%, #dce4e8 0 100%)` }}><div><strong>{Math.round(readiness.allowed/readinessTotal*100)}%</strong><span>готовы</span></div></div><div className="readiness-legend"><span><i className="good" />Допущены <strong>{readiness.allowed}</strong></span><span><i className="warning" />С ограничениями <strong>{readiness.restricted}</strong></span><span><i className="danger" />Не допущены <strong>{readiness.notAllowed}</strong></span><span><i className="neutral" />Не определено <strong>{readiness.undetermined}</strong></span></div></div></article>
      <article className="panel deadlines-card"><div className="insight-heading"><div><p className="eyebrow">Ближайшие события</p><h2>Что требует внимания</h2></div><span className="count-badge">{alerts.length}</span></div><div className="deadline-list">{!alerts.length ? <div className="good-state"><span>✓</span><div><strong>Критических замечаний нет</strong><p>Сроки и режим труда находятся под контролем.</p></div></div> : dashboardRows(alerts).map((alert) => <button type="button" className={`deadline-row ${alert.severity}`} key={alert.id} onClick={() => onOpenAlert(alert)}><i>!</i><span><strong>{alert.title}</strong><small>{alert.detail}</small></span><b>→</b></button>)}</div></article>
      <WorkTimeDashboard people={people} input={workTimeInput} onOpenJournal={() => onNavigate("shifts")} />
      <article className="panel chart-card workload-card"><div className="insight-heading"><div><p className="eyebrow">Текущий месяц</p><h2>Загрузка сотрудников</h2></div><button className="link-button" onClick={() => onNavigate("analytics")}>Вся аналитика →</button></div><div className="bar-chart">{workload.length ? workload.map((row) => <div className="bar-row" key={row.id}><span title={row.name}>{row.name}</span><div><i style={{ width: `${Math.max(3,row.workMinutes/maxWorkload*100)}%` }} /><em style={{ width: `${Math.max(0,row.flightMinutes/maxWorkload*100)}%` }} /></div><strong>{formatDuration(row.workMinutes)}<small> · налёт {formatDuration(row.flightMinutes)}</small></strong></div>) : <div className="panel-empty">В текущем месяце смен пока нет</div>}</div><div className="chart-legend"><span><i />Рабочее время</span><span><i className="flight" />Полётное время</span></div></article>
      <article className="panel chart-card aircraft-usage-card"><div className="insight-heading"><div><p className="eyebrow">Текущий месяц</p><h2>Использование воздушных судов</h2></div><button className="link-button" onClick={() => onNavigate("shifts")}>Открыть журнал →</button></div><div className="aircraft-bars">{aircraftUsage.length ? aircraftUsage.map((row) => <div className="aircraft-bar" key={row.aircraft}><div><strong>{row.aircraft}</strong><small>{row.shiftCount} смен</small></div><span><i style={{ width: `${Math.max(4,row.flightMinutes/maxAircraftFlight*100)}%` }} /></span><b>{formatDuration(row.flightMinutes)}</b></div>) : <div className="panel-empty">Нет полётных смен с указанными бортами</div>}</div></article>
    </section>
    <section className="dashboard-main-grid">
      <div className="dashboard-area dashboard-work">
      <DashboardBlock eyebrow="Рабочий контур" title="Личный состав">
        <DashboardShortcut glyph="◷" title="Полётные смены" detail="Единый журнал, импорт и отчёты" onClick={() => onNavigate("shifts")} />
        <DashboardShortcut glyph="◎" title="Сотрудники" detail="Состав, допуски, кресла и типы ВС" onClick={() => onNavigate("people")} />
        <DashboardShortcut glyph="▤" title="Личные дела" detail="Документы и контроль сроков" onClick={() => onNavigate("personal")} />
      </DashboardBlock>
      </div>
      <article className="panel alerts-panel dashboard-area dashboard-control"><div className="panel-heading"><div><p className="eyebrow">Нормативный контроль</p><h2>Режим труда и отдыха</h2></div></div><div className="control-rules"><strong>ФАП-128 / приказ № 381</strong><span>12 ч ежедневно · 10 ч после смены вне базы · 42 ч после 6 рабочих дней · 48 ч после двух разделённых смен</span></div><DashboardShortcut glyph="✓" title="Контрольный журнал" detail="Отдых, сроки, ночные допуски и документы" onClick={() => onNavigate("control")} /></article>
      <div className="dashboard-area dashboard-crews">
      <DashboardBlock eyebrow="Планирование" title="Планы и занятость">
        <DashboardShortcut glyph="▦" title="Месячный план" detail="Борта, экипажи и занятость" onClick={() => onNavigate("planning")} />
        <DashboardShortcut glyph="▦" title="Фактический план" detail="Фактическая занятость по дням" onClick={() => onNavigate("actual")} />
      </DashboardBlock>
      </div>
      <article className="panel recent-panel dashboard-area dashboard-recent"><div className="panel-heading"><div><p className="eyebrow">Последние записи</p><h2>Недавние смены</h2></div><button className="link-button" onClick={onAddShift}>Добавить</button></div>{!shifts.length ? <div className="panel-empty">Смен пока нет</div> : dashboardRows(shifts).map((shift) => { const person = people.find((item) => item.id === shift.personId); const rest = restMap.get(shift.id); const assumedCompliant = assumedCompliantRestIds.has(shift.id); return <div className="shift-row" key={shift.id}><div className="date-tile"><strong>{shift.date.slice(8, 10)}</strong><span>{new Intl.DateTimeFormat("ru-RU", { month: "short" }).format(new Date(`${shift.date}T12:00:00`)).replace(".", "")}</span></div><div className="shift-main"><strong>{person?.name ?? "Сотрудник"}</strong><span>{activityLabels[shift.activity]} · {shift.start || "без времени"}</span></div><div className="shift-meta"><strong>{shift.workMinutes ? formatDuration(shift.workMinutes) : "—"}</strong><span>{shift.activity === "dayoff" ? "отдых 24 ч" : assumedCompliant ? "отдых по норме" : rest === undefined ? "первая смена" : `отдых ${formatDuration(rest)}`}</span></div></div>; })}</article>
      <div className="dashboard-area dashboard-expiry">
      <details className="panel dashboard-tools"><summary><span><b>Дополнительные инструменты</b><small>Расстановка экипажей и матрица подготовки</small></span><i>⌄</i></summary><div><DashboardShortcut glyph="✈" title="Расстановка экипажей" detail="Суточный состав и готовность" onClick={() => onNavigate("crew")} /><DashboardShortcut glyph="✓" title="Матрица подготовки" detail="Подробный контроль по каждому сотруднику" onClick={() => onNavigate("training")} /></div></details>
      </div>
    </section></>;
}
function Metric({ label, value, detail, tone }: { label: string; value: string; detail: string; tone: string }) { return <article className={`metric ${tone}`}><p>{label}</p><strong>{value}</strong><span>{detail}</span></article>; }

function DashboardBlock({ eyebrow, title, children }: { eyebrow: string; title: string; children: React.ReactNode }) {
  return <section className="panel dashboard-block"><div className="panel-heading"><div><p className="eyebrow">{eyebrow}</p><h2>{title}</h2></div></div><div className="dashboard-shortcuts">{children}</div></section>;
}

function DashboardShortcut({ glyph, title, detail, onClick }: { glyph: string; title: string; detail: string; onClick: () => void }) {
  return <button type="button" className="dashboard-shortcut" onClick={onClick}><span>{glyph}</span><div><strong>{title}</strong><small>{detail}</small></div><i>→</i></button>;
}

function SettingsView({
  settings,
  fleet,
  checkpoints,
  trash,
  onChange,
  onFleetChange,
  onExport,
  onRestore,
  onUndo,
  onRestoreCheckpoint,
  onRestoreTrash,
  onDeleteTrash,
}: {
  settings: CompanySettings;
  fleet: AircraftConfig[];
  checkpoints: RecoveryCheckpoint<AppData>[];
  trash: TrashEntry[];
  onChange: (patch: Partial<CompanySettings>) => void;
  onFleetChange: (fleet: AircraftConfig[]) => void;
  onExport: () => void;
  onRestore: () => void;
  onUndo: () => void;
  onRestoreCheckpoint: (checkpoint: RecoveryCheckpoint<AppData>) => void;
  onRestoreTrash: (entry: TrashEntry) => void;
  onDeleteTrash: (entryId: string) => void;
}) {
  const [newAircraftType, setNewAircraftType] = useState("");
  const [newAircraftNumber, setNewAircraftNumber] = useState("");
  const [newAircraftOperators, setNewAircraftOperators] = useState<AircraftOperator[]>(["АОН"]);
  const [fleetError, setFleetError] = useState("");
  function addAircraft() {
    const type = canonicalAircraftType(newAircraftType);
    const number = newAircraftNumber.trim().toUpperCase();
    if (!type || !number) { setFleetError("Укажите тип ВС и бортовой номер."); return; }
    if (fleet.some((aircraft) => aircraft.number === number)) { setFleetError("Такой бортовой номер уже добавлен."); return; }
    onFleetChange([...fleet, { id: uid(), type, number, operator: newAircraftOperators[0], operators: newAircraftOperators, monthlyPlanEnabled: true }]);
    setNewAircraftType(""); setNewAircraftNumber(""); setNewAircraftOperators(["АОН"]); setFleetError("");
  }
  return <><nav className="workspace-section-links" aria-label="Разделы настроек">
    <a href="#settings-company">Предприятие</a><a href="#settings-officers">Подписанты</a>
    <a href="#settings-fleet">Парк ВС</a><a href="#settings-backup">Резервная копия</a>
    <a href="#settings-history">История</a><a href="#settings-trash">Корзина</a>
  </nav><section className="settings-layout">
    <article id="settings-company" className="panel settings-card settings-company-card"><div className="panel-heading"><div><p className="eyebrow">Реквизиты</p><h2>Карточка предприятия</h2></div><span className="settings-auto-save">Сохраняется автоматически</span></div><div className="settings-form form-stack">
      <Field label="Полное наименование"><input value={settings.fullName} onChange={(event) => onChange({ fullName: event.target.value })} placeholder="Общество с ограниченной ответственностью…" /></Field>
      <Field label="Сокращённое наименование"><input value={settings.shortName} onChange={(event) => onChange({ shortName: event.target.value })} placeholder="ООО «…»" /></Field>
      <div className="form-grid three">
        <Field label="ИНН"><input inputMode="numeric" value={settings.inn} onChange={(event) => onChange({ inn: event.target.value.replace(/\D/g, "").slice(0, 12) })} /></Field>
        <Field label="КПП"><input inputMode="numeric" value={settings.kpp} onChange={(event) => onChange({ kpp: event.target.value.replace(/\D/g, "").slice(0, 9) })} /></Field>
        <Field label="ОГРН"><input inputMode="numeric" value={settings.ogrn} onChange={(event) => onChange({ ogrn: event.target.value.replace(/\D/g, "").slice(0, 15) })} /></Field>
      </div>
      <Field label="Юридический адрес"><textarea value={settings.legalAddress} onChange={(event) => onChange({ legalAddress: event.target.value })} /></Field>
      <Field label="Фактический адрес"><textarea value={settings.actualAddress} onChange={(event) => onChange({ actualAddress: event.target.value })} /></Field>
    </div></article>
    <article id="settings-officers" className="panel settings-card settings-people-card"><div className="panel-heading"><div><p className="eyebrow">Ответственные лица</p><h2>Подписанты и руководство</h2></div></div><div className="settings-form form-stack">
      <Field label="Начальник штаба"><input value={settings.chiefOfStaff} onChange={(event) => onChange({ chiefOfStaff: event.target.value })} placeholder="Фамилия Имя Отчество" /></Field>
      <Field label="ЗГД по ОЛР"><input value={settings.deputyFlightOperations} onChange={(event) => onChange({ deputyFlightOperations: event.target.value })} placeholder="Фамилия Имя Отчество" /></Field>
      <Field label="Генеральный директор"><input value={settings.generalDirector} onChange={(event) => onChange({ generalDirector: event.target.value })} placeholder="Фамилия Имя Отчество" /></Field>
      <div className="report-scope-note">Эти данные подготовлены для будущего автоматического заполнения Word-форм, приказов, заявок и приложений.</div>
    </div></article>
    <article id="settings-fleet" className="panel settings-card fleet-settings-card"><div className="panel-heading"><div><p className="eyebrow">Парк ВС</p><h2>Воздушные суда и планирование</h2></div><span className="settings-auto-save">{fleet.length} бортов</span></div>
      <div className="fleet-settings-list">{fleet.map((aircraft) => <div className="fleet-settings-row" key={aircraft.id}>
        <FleetTextInput key={`${aircraft.id}-type-${aircraft.type}`} label="Тип ВС" value={aircraft.type} validate={(value) => value ? "" : "Укажите тип ВС."} onCommit={(value) => onFleetChange(fleet.map((item) => item.id === aircraft.id ? { ...item, type: canonicalAircraftType(value) } : item))} />
        <FleetTextInput key={`${aircraft.id}-number-${aircraft.number}`} label="Бортовой номер" value={aircraft.number} validate={(value) => !value ? "Укажите бортовой номер." : fleet.some((item) => item.id !== aircraft.id && item.number.toUpperCase() === value.toUpperCase()) ? "Такой бортовой номер уже добавлен." : ""} onCommit={(value) => onFleetChange(fleet.map((item) => item.id === aircraft.id ? { ...item, number: value.toUpperCase() } : item))} />
        <div className="fleet-operator-options" aria-label={`Эксплуатант ${aircraft.number}`}>{AIRCRAFT_OPERATORS.map((operator) => <label key={operator}><input type="checkbox" checked={normalizeAircraftOperators(aircraft.operators, aircraft.operator).includes(operator)} onChange={() => onFleetChange(fleet.map((item) => { if (item.id !== aircraft.id) return item; const operators = toggleAircraftOperator(normalizeAircraftOperators(item.operators, item.operator), operator); return { ...item, operator: operators[0], operators }; }))} /><span>{operator}</span></label>)}</div>
        <label className="fleet-plan-toggle" title="Показывать в месячном плане"><input type="checkbox" checked={aircraft.monthlyPlanEnabled} onChange={(event) => onFleetChange(fleet.map((item) => item.id === aircraft.id ? { ...item, monthlyPlanEnabled: event.target.checked } : item))} /><span>В плане</span></label>
        <button type="button" className="delete" onClick={() => { if (window.confirm(`Удалить ${aircraft.number} из справочника ВС? Фактические записи сохранятся.`)) onFleetChange(fleet.filter((item) => item.id !== aircraft.id)); }}>Удалить</button>
      </div>)}</div>
      <div className="fleet-add-row"><input aria-label="Тип нового ВС" placeholder="Тип ВС" value={newAircraftType} onChange={(event) => setNewAircraftType(event.target.value)} /><input aria-label="Бортовой номер нового ВС" placeholder="RA-00000" value={newAircraftNumber} onChange={(event) => setNewAircraftNumber(event.target.value.toUpperCase())} /><div className="fleet-operator-options" aria-label="Эксплуатант нового ВС">{AIRCRAFT_OPERATORS.map((operator) => <label key={operator}><input type="checkbox" checked={newAircraftOperators.includes(operator)} onChange={() => setNewAircraftOperators(toggleAircraftOperator(newAircraftOperators, operator))} /><span>{operator}</span></label>)}</div><button type="button" className="secondary-button" onClick={addAircraft}>+ Добавить ВС</button></div>
      {fleetError && <div className="form-error">{fleetError}</div>}
      <div className="report-scope-note">Отключённый борт сохраняется в журнале и отчётах, но не выводится в месячном планировании и его Excel-выгрузке.</div>
    </article>
    <article id="settings-backup" className="panel settings-card backup-card"><div className="panel-heading"><div><p className="eyebrow">Локальная база</p><h2>Резервное копирование</h2></div></div><div className="backup-card-content"><p>Новая копия содержит контрольную сумму. Перед восстановлением сайт автоматически проверяет целостность файла.</p><div><button type="button" className="primary-button" onClick={onExport}>Скачать проверенную копию</button><button type="button" className="secondary-button restore-action" onClick={onRestore}>Восстановить базу из файла</button></div></div></article>
    <article id="settings-history" className="panel settings-card recovery-card"><div className="panel-heading"><div><p className="eyebrow">Автоматическое сохранение</p><h2>История изменений</h2></div><button className="secondary-button compact" disabled={!checkpoints.length} onClick={onUndo}>↶ Отменить последнее</button></div>
      {!checkpoints.length ? <div className="panel-empty">Контрольные точки появятся после первого изменения данных.</div> : <div className="recovery-list">{checkpoints.slice(0, 10).map((checkpoint) => <div key={checkpoint.id}><span><strong>{checkpoint.sections.join(", ")}</strong><small>{new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(checkpoint.createdAt))}</small></span><button className="row-action" onClick={() => onRestoreCheckpoint(checkpoint)}>Восстановить</button></div>)}</div>}
      <div className="report-scope-note">Хранится до {MAX_CHECKPOINTS} последних состояний базы. Восстановление применяется только после вашего подтверждения.</div>
    </article>
    <article id="settings-trash" className="panel settings-card recovery-card"><div className="panel-heading"><div><p className="eyebrow">Защита от удаления</p><h2>Корзина</h2></div><span className="settings-auto-save">{trash.length} записей</span></div>
      {!trash.length ? <div className="panel-empty">Удалённые сотрудники, смены, документы и записи планов будут временно храниться здесь.</div> : <div className="recovery-list">{trash.map((entry) => <div key={entry.id}><span><strong>{entry.label}</strong><small>{new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(entry.deletedAt))}</small></span><div className="row-actions"><button onClick={() => onRestoreTrash(entry)}>Восстановить</button><button className="delete" onClick={() => onDeleteTrash(entry.id)}>Удалить навсегда</button></div></div>)}</div>}
    </article>
  </section></>;
}

function ShiftsView({
  people,
  shifts,
  assignments,
  busyEntries,
  externalFlights,
  cumulativeFlightSource,
  restMap,
  assumedCompliantRestIds,
  filters,
  onFiltersChange,
  onOpenPlan,
  onAdd,
  onEdit,
  onDelete,
  onDeleteFlight,
  onEditPlan,
  onDeletePlanAssignment,
  onDeletePlanBusy,
  onImport,
  onNotify,
}: {
  people: Person[];
  shifts: Shift[];
  assignments: PlanAssignment[];
  busyEntries: PlanBusyEntry[];
  externalFlights: ExternalFlightRecord[];
  cumulativeFlightSource: SourceWorkbookData | null;
  restMap: Map<string, number>;
  assumedCompliantRestIds: Set<string>;
  filters: { dateFrom: string; dateTo: string; personId: string };
  onFiltersChange: (filters: { dateFrom: string; dateTo: string; personId: string }) => void;
  onOpenPlan: () => void;
  onAdd: (date: string) => void;
  onEdit: (shift: Shift) => void;
  onDelete: (shift: Shift) => void;
  onDeleteFlight: (shift: Shift, segmentId: string) => void;
  onEditPlan: (request: PlanEditRequest) => void;
  onDeletePlanAssignment: (assignmentId: string) => void;
  onDeletePlanBusy: (entryId: string) => void;
  onImport: (records: ImportedWorkTimeShift[]) => void;
  onNotify: (message: string) => void;
}) {
  const today = new Date();
  const { dateFrom, dateTo, personId } = filters;
  const setDateFrom = (value: string) => onFiltersChange({ ...filters, dateFrom: value });
  const setDateTo = (value: string) => onFiltersChange({ ...filters, dateTo: value });
  const setPersonId = (value: string) => onFiltersChange({ ...filters, personId: value });
  const todayDate = localIsoDate(today);
  const day = dateFrom && dateFrom === dateTo ? dateFrom : "";
  const weekAnchor = new Date(`${day || todayDate}T12:00:00`);
  const weekMonday = new Date(weekAnchor);
  weekMonday.setDate(weekMonday.getDate() - (weekMonday.getDay() + 6) % 7);
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(weekMonday);
    date.setDate(weekMonday.getDate() + index);
    return date;
  });
  const [showTable, setShowTable] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [flightTaskImportOpen, setFlightTaskImportOpen] = useState(false);
  const expandedActualShifts = useMemo(() => expandLinkedCrewShifts(shifts), [shifts]);
  const sourceShifts = useMemo(() => new Map(shifts.map((shift) => [shift.id, shift])), [shifts]);
  const filtered = expandedActualShifts.filter((shift) => (!dateFrom || shift.date >= dateFrom) && (!dateTo || shift.date <= dateTo) && (!personId || shift.personId === personId));
  const actualRows = filtered.flatMap<{ kind: "actual"; date: string; personId: string; shift: Shift; sourceShift: Shift; segment: Segment | null; segmentIndex: number }>((shift) => {
    const sourceShift = sourceShifts.get(shift.linkedSourceShiftId ?? shift.id) ?? shift;
    return shift.activity === "flight" && shift.segments.length
      ? shift.segments.map((segment, segmentIndex) => ({ kind: "actual" as const, date: shift.date, personId: shift.personId, shift, sourceShift, segment, segmentIndex }))
      : [{ kind: "actual" as const, date: shift.date, personId: shift.personId, shift, sourceShift, segment: null, segmentIndex: 0 }];
  });
  const journalRows: Array<
    (typeof actualRows)[number]
    | { kind: "assignment"; date: string; personId: string; assignment: PlanAssignment }
    | { kind: "busy"; date: string; personId: string; entry: PlanBusyEntry }
  > = [...actualRows].sort((left, right) => right.date.localeCompare(left.date)
    || people.find((item) => item.id === left.personId)?.name.localeCompare(people.find((item) => item.id === right.personId)?.name ?? "", "ru-RU") || 0
  );
  const dateCells = groupedDateCells(journalRows.map((row) => ({ date: row.date })));
  const dailySources = day ? [...new Map(filtered.map((shift) => {
    const source = sourceShifts.get(shift.linkedSourceShiftId ?? shift.id) ?? shift;
    return [source.id, source] as const;
  })).values()].sort((left, right) => (left.start || "99:99").localeCompare(right.start || "99:99")) : [];
  const dailyFlights = dailySources.filter((shift) => shift.activity === "flight").length;
  function showDay(date: string) {
    onFiltersChange({ ...filters, dateFrom: date, dateTo: date });
    setShowTable(false);
  }
  function showCurrentMonth() {
    onFiltersChange({ ...filters, dateFrom: localIsoDate(new Date(today.getFullYear(), today.getMonth(), 1)), dateTo: localIsoDate(new Date(today.getFullYear(), today.getMonth() + 1, 0)) });
  }
  function showAdjacentWeek(offset: number) {
    const date = new Date(weekAnchor);
    date.setDate(date.getDate() + 7 * offset);
    showDay(localIsoDate(date));
  }
  const addButton = <button className="primary-button journal-add" disabled={!people.some((person) => person.active)} onClick={() => onAdd(day || todayDate)}>+ Добавить запись</button>;
  return <><section className="roster-journal panel table-panel"><div className="panel-heading"><div><p className="eyebrow">Единый журнал</p><h2>{day ? `${formatDate(day)} · факт` : "Смены за выбранный период"}</h2></div><div className="journal-heading-actions"><button type="button" className="secondary-button" onClick={onOpenPlan}>Месячный план</button>{addButton}</div></div>
    <div className="journal-week" aria-label="Смены по дням">
      <button type="button" aria-label="Предыдущая неделя" onClick={() => showAdjacentWeek(-1)}>‹</button>
      {week.map((date) => {
        const iso = localIsoDate(date);
        return <button key={iso} type="button" aria-label={formatDate(iso)} aria-pressed={day === iso} onClick={() => showDay(iso)}><span>{new Intl.DateTimeFormat("ru-RU", { weekday: "short" }).format(date)}</span><strong>{date.getDate()}</strong></button>;
      })}
      <button type="button" aria-label="Следующая неделя" onClick={() => showAdjacentWeek(1)}>›</button>
    </div>
    <details className="journal-options"><summary>Фильтры, отчёты и импорт</summary>
      <div className="journal-filters"><Field label="Период с"><input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></Field><Field label="Период по"><input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></Field><Field label="Сотрудник"><select value={personId} onChange={(event) => setPersonId(event.target.value)}><option value="">Все сотрудники</option>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></Field><div className="journal-options-actions"><button className="secondary-button" onClick={() => showDay(todayDate)}>Сегодня</button><button className="secondary-button" onClick={showCurrentMonth}>Текущий месяц</button><button className="secondary-button pdf-button" disabled={!people.length} onClick={() => setReportOpen(true)}>Отчёт PDF</button><button className="secondary-button" disabled={!people.length} onClick={() => setFlightTaskImportOpen(true)}>Импорт полётного задания</button><button className="secondary-button" disabled={!people.length} onClick={() => setImportOpen(true)}>Импорт рабочего времени</button></div></div>
    </details>
    {day ? <>
      <div className="journal-summary">Полётные смены: <strong>{dailyFlights}</strong> · Другие записи: <strong>{dailySources.length - dailyFlights}</strong></div>
      {dailySources.length > 0 && <ul className="journal-day-list">{dailySources.map((shift) => {
        const primary = people.find((person) => person.id === shift.personId);
        const linked = [...new Set(shift.segments.flatMap((segment) => segment.commanderPersonId ? [segment.commanderPersonId] : []))]
          .map((id) => people.find((person) => person.id === id)?.name).filter(Boolean);
        const aircraft = [...new Set(shift.segments.map((seg) => [seg.aircraftType, seg.aircraft].filter(Boolean).join(" · ")).filter(Boolean))].join(" / ");
        const flight = shift.segments.reduce((sum, segment) => sum + segment.flightMinutes, 0);
        const isSplit = shift.segments.some((segment) => segment.splitShift);
        return <li key={shift.id}><button type="button" aria-label={`Изменить: ${primary?.name ?? "сотрудник"}, ${activityLabels[shift.activity]}`} onClick={() => onEdit(shift)}><span className="journal-row-clock">{shift.start || "—"}</span><span className="journal-row-person"><strong>{primary?.name ?? "Сотрудник не найден"}</strong><span>{[activityLabels[shift.activity], aircraft, isSplit ? "Разделённая смена" : ""].filter(Boolean).join(" · ")}</span>{linked.length > 0 && <small>Экипаж: {linked.join(", ")} · одна смена</small>}</span>{shift.activity === "flight" && <span className="journal-day-flight"><strong>{formatDuration(flight)}</strong><small>Налёт</small></span>}</button></li>;
      })}</ul>}
      {dailySources.length > 0 && <button className="secondary-button journal-full-toggle" type="button" aria-expanded={showTable} onClick={() => setShowTable((value) => !value)}>{showTable ? "Скрыть подробную таблицу" : "Подробная таблица"}</button>}
      {!dailySources.length && <div className="panel-empty tall">За выбранный день записей нет.</div>}
    </> : <div className="journal-summary">Показано строк: <strong>{journalRows.length}</strong> · {formatDate(dateFrom)} — {formatDate(dateTo)}</div>}
    {(!day || showTable) && (!journalRows.length ? <div className="panel-empty tall">За выбранный период смен нет.</div> : <ResizableJournalTable><tbody>{journalRows.map((row, rowIndex) => {
      const person = people.find((item) => item.id === row.personId);
      if (row.kind === "actual") {
        const { shift, sourceShift, segment, segmentIndex } = row;
        const rest = segmentIndex === 0 ? restMap.get(shift.id) : undefined;
        const assumedCompliant = segmentIndex === 0 && assumedCompliantRestIds.has(shift.id);
        const flight = segment?.flightMinutes ?? 0; const night = segment?.nightMinutes ?? 0;
        const linkedPerson = shift.linkedPrimaryPersonId
          ? people.find((item) => item.id === shift.linkedPrimaryPersonId)
          : segment?.commanderPersonId
            ? people.find((item) => item.id === segment.commanderPersonId)
            : null;
        const counterpartSeat = shift.linkedPrimaryPersonId
          ? sourceShift.segments.find((candidate) => candidate.id === segment?.id)?.seat
          : segment ? linkedCrewSeat(segment) : undefined;
        const crewLabel = linkedPerson ? `${counterpartSeat ?? "Член экипажа"}: ${linkedPerson.name}` : "";
        return <tr data-date={formatDate(row.date)} key={segment ? `${shift.id}-${segment.id}` : shift.id}>{dateCells[rowIndex].showDate && <td className="journal-date-cell" rowSpan={dateCells[rowIndex].rowSpan}>{formatDate(row.date)}</td>}<td data-label="Сотрудник"><strong>{person?.name ?? "—"}</strong></td><td data-label="Занятость"><span className="journal-activity">{activityLabels[shift.activity]}{shift.awayFromBase && <span className="source-pill">Вне базы</span>}{crewLabel && <span className="source-pill">Одна смена · {crewLabel}</span>}{segment?.splitShift && <span className="split-pill active">Разделённая · часть {segment.splitPart ?? 1}</span>}</span></td><td data-label="Полётное время"><strong>{flight ? formatDuration(flight) : "—"}</strong></td><td data-label="ВС / кресло">{segment ? <span className="aircraft-cell"><strong>{[segment.aircraftType, segment.aircraft].filter(Boolean).join(" · ") || "—"}</strong><small>{segment.seat}</small></span> : "—"}</td><td data-label="Цель">{segment?.purpose || "—"}</td><td data-label="Рабочее время">{segment ? <span className="flight-cell"><strong>{formatDuration(segmentCountedWorkMinutes(segment))}</strong>{Boolean(segment.excludedWorkMinutes) && <small>не учитывается {formatDuration(segment.excludedWorkMinutes ?? 0)}</small>}</span> : shift.workMinutes ? formatDuration(shift.workMinutes) : "—"}</td><td className="journal-night-col" data-label="Ночь / посадки">{segment ? <span className="flight-cell"><strong>{night > 0 ? formatDuration(night) : "—"}</strong><small>посадки Д/Н: {segment.dayLandings ?? 0}/{segment.nightLandings ?? 0}</small></span> : "—"}</td><td data-label="Отдых"><RestCell shift={shift} rest={rest} assumedCompliant={assumedCompliant} allShifts={expandedActualShifts} /></td><td className="note-cell journal-note-col" data-label="Примечание">{shift.note || "—"}</td><td className="journal-actions-col" data-label="Действия"><div className="row-actions"><button onClick={() => onEdit(sourceShift)}>Изменить</button><button className="delete" onClick={() => segment ? onDeleteFlight(sourceShift, segment.id) : onDelete(sourceShift)}>Удалить</button></div></td></tr>;
      }
      if (row.kind === "assignment") {
        const aircraftType = aircraftTypeForNumber(row.assignment.aircraft, aircraftNumbersByType);
        const plannedActivity = row.assignment.activity === "standby" ? "Ожидание полёта" : "Полётная смена";
        return <tr data-date={formatDate(row.date)} className="planned-row" key={`assignment-${row.assignment.id}`}>{dateCells[rowIndex].showDate && <td className="journal-date-cell" rowSpan={dateCells[rowIndex].rowSpan}>{formatDate(row.date)}</td>}<td data-label="Сотрудник"><strong>{person?.name ?? "—"}</strong></td><td data-label="Занятость"><span className="journal-activity">{plannedActivity}<span className="source-pill">Из месячного плана</span></span></td><td data-label="Полётное время">—</td><td data-label="ВС / кресло"><span className="aircraft-cell"><strong>{[aircraftType, row.assignment.aircraft].filter(Boolean).join(" · ")}</strong><small>{planRoleLabels[row.assignment.role]}</small></span></td><td data-label="Цель">—</td><td data-label="Рабочее время">—</td><td data-label="Ночь / посадки">—</td><td data-label="Отдых">—</td><td className="note-cell journal-note-col" data-label="Примечание">{plannedActivity} · месячный план</td><td className="journal-actions-col" data-label="Действия"><div className="row-actions"><button onClick={() => onEditPlan({ kind: "assignment", id: row.assignment.id })}>Изменить</button><button className="delete" onClick={() => { if (window.confirm(`Удалить назначение ${person?.name ?? "сотрудника"} на ${row.assignment.aircraft} за ${formatDate(row.date)}?`)) onDeletePlanAssignment(row.assignment.id); }}>Удалить</button></div></td></tr>;
      }
      return <tr data-date={formatDate(row.date)} className="planned-row" key={`busy-${row.entry.id}-${row.date}`}>{dateCells[rowIndex].showDate && <td className="journal-date-cell" rowSpan={dateCells[rowIndex].rowSpan}>{formatDate(row.date)}</td>}<td data-label="Сотрудник"><strong>{person?.name ?? "—"}</strong></td><td data-label="Занятость"><span className="journal-activity">{planBusyLabels[row.entry.activity]}<span className="source-pill">Из месячного плана</span></span></td><td data-label="Полётное время">—</td><td data-label="ВС / кресло">—</td><td data-label="Цель">—</td><td data-label="Рабочее время">—</td><td data-label="Ночь / посадки">—</td><td data-label="Отдых">—</td><td className="note-cell journal-note-col" data-label="Примечание">{row.entry.note || "Из месячного плана"}</td><td className="journal-actions-col" data-label="Действия"><div className="row-actions"><button onClick={() => onEditPlan({ kind: "busy", id: row.entry.id })}>Изменить</button><button className="delete" onClick={() => { if (window.confirm(`Удалить занятость «${planBusyLabels[row.entry.activity]}» за ${formatDate(row.date)}?`)) onDeletePlanBusy(row.entry.id); }}>Удалить</button></div></td></tr>;
    })}</tbody></ResizableJournalTable>)}
  </section>{reportOpen && <FlightReportModal people={people} shifts={shifts} externalFlights={externalFlights} cumulativeFlightSource={cumulativeFlightSource} assignments={assignments} busyEntries={busyEntries} onClose={() => setReportOpen(false)} onNotify={onNotify} />}{importOpen && <WorkTimeImportModal people={people} shifts={shifts} onClose={() => setImportOpen(false)} onSubmit={(records) => { onImport(records); setImportOpen(false); }} />}{flightTaskImportOpen && <FlightTaskImportModal people={people} onClose={() => setFlightTaskImportOpen(false)} onSubmit={(records) => { onImport(records); setFlightTaskImportOpen(false); onNotify("Полётное задание проверено и добавлено в Единый журнал."); }} />}</>;
}

function RestCell({
  shift,
  rest,
  assumedCompliant,
  allShifts,
}: {
  shift: Shift;
  rest?: number;
  assumedCompliant: boolean;
  allShifts: Shift[];
}) {
  if (assumedCompliant) return <span className="success-text">по норме</span>;
  if (isWorkActivity(shift.activity) && !isRestNeutralActivity(shift.activity) && !isFirstWorkShiftOfDay(shift, allShifts)) {
    return <span className="rest-cell"><strong>учтено за день</strong><small>отдых указан у первой смены</small></span>;
  }
  const boundaries = restBoundaries(shift, allShifts);
  const explanation = boundaries
    ? `${formatRestBoundary(boundaries.from)} → ${formatRestBoundary(boundaries.to)}`
    : "";
  const weeklyTone = rest !== undefined && rest >= 0
    ? rest >= 2_520 ? "success-text" : "danger-text"
    : "";
  if (shift.activity === "dayoff") {
    return <span className="rest-cell" title={explanation ? `Непрерывный отдых: ${explanation}` : "Для полного периода нужна следующая рабочая смена"}>
      <strong>24 ч 00 мин</strong>
      <small className={`weekly-rest ${weeklyTone}`}>{rest !== undefined && rest >= 0 ? `непрерывно ${formatDuration(rest)}` : "выходной день"}</small>
      {explanation && <small>{explanation}</small>}
    </span>;
  }
  return <span className={`rest-cell ${weeklyTone}`}>
    <strong>{rest === undefined ? "—" : rest < 0 ? "пересечение" : formatDuration(rest)}</strong>
    {explanation && <small>{explanation}</small>}
  </span>;
}

function FlightReportModal({ people, shifts, externalFlights, cumulativeFlightSource, assignments, busyEntries, onClose, onNotify }: { people: Person[]; shifts: Shift[]; externalFlights: ExternalFlightRecord[]; cumulativeFlightSource: SourceWorkbookData | null; assignments: PlanAssignment[]; busyEntries: PlanBusyEntry[]; onClose: () => void; onNotify: (message: string) => void }) {
  const today = new Date();
  const reportShifts = useMemo(() => expandLinkedCrewShifts(shifts), [shifts]);

  type ReportType = "flight" | "monthly" | "employment" | "cumulative" | "summary";
  const [reportType, setReportType] = useState<ReportType>("flight");
  const [dateFrom, setDateFrom] = useState(localIsoDate(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [dateTo, setDateTo] = useState(localIsoDate(new Date(today.getFullYear(), today.getMonth() + 1, 0)));
  const [personId, setPersonId] = useState("");
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!dateTo || (reportType !== "cumulative" && (!dateFrom || dateFrom > dateTo))) { setError("Проверьте даты периода отчёта."); return; }
    setExporting(true); setError("");
    try {
      const flightReportShifts = reportType === "employment" ? reportShifts : [...reportShifts, ...externalFlightsForReport(externalFlights, reportType === "cumulative" ? CUMULATIVE_APPEND_START : dateFrom, dateTo, personId || null)];
      if (reportType === "flight") await downloadFlightReport(dateFrom, dateTo, people, flightReportShifts, personId || null);
      else if (reportType === "monthly") await downloadMonthlyFlightReport(dateFrom, dateTo, people, flightReportShifts, personId || null);
      else if (reportType === "employment") await downloadEmploymentReport(dateFrom, dateTo, people, reportShifts, personId || null, assignments, busyEntries);
      else if (reportType === "cumulative") await downloadCumulativeFlightExcel(dateTo, people, flightReportShifts, cumulativeFlightSource);
      else await downloadSummaryFlightReport(dateFrom, dateTo, people, flightReportShifts, personId || null);
      onNotify(reportType === "cumulative" ? "Excel-отчёт сформирован" : "PDF-отчёт сформирован"); onClose();
    } catch (cause) {
      if (cause instanceof Error && cause.message.startsWith("Справка")) { setError(cause.message); return; }
      setError(`Не удалось сформировать ${reportType === "cumulative" ? "Excel" : "PDF"}. Попробуйте ещё раз.`);
    } finally {
      setExporting(false);
    }
  }
  const reportHint = reportType === "flight"
    ? "Справка показывает налёт по креслу, типу ВС и цели полёта, объединяя все борта одного типа и отмечает разделённые смены."
    : reportType === "monthly"
      ? "Налёт по каждому месяцу: кресло, тип ВС, цель, общий и ночной налёт. Итоги за месяц и весь период, включая дополнительный налёт по справкам. Борта одного типа объединяются; месяцы без налёта показываются с нулём."
    : reportType === "employment"
      ? "Только фактические записи: смены, командировки, отпуск, обучение и другая внесённая занятость. Месячный план не подставляется; дни без записи отмечаются отдельно."
      : reportType === "cumulative"
        ? "Общий Excel-отчёт включает исходные данные из файла «Баркову С.В.» за январь–июнь 2026 года и дополняет листы «ВС» и «КВС» всеми полётами сайта с 01.07.2026 по выбранную дату."
        : "Итоговая справка: пилот, тип ВС, общий налёт, ночь и инструкторский налёт — без разделения по эксплуатантам.";
  return <Modal title="Формирование отчёта" subtitle="Произвольный период и состав отчёта" onClose={onClose}><form className="form-stack" onSubmit={submit}><Field label="Вид отчёта"><select value={reportType} onChange={(event) => {
    const next = event.target.value as ReportType;
    setReportType(next);
    if (next === "cumulative") {
      setDateFrom(CUMULATIVE_APPEND_START);
      setPersonId("");
    }
    setError("");
  }}><option value="flight">Справка о налёте</option><option value="monthly">Справка о налёте по месяцам</option><option value="employment">Отчёт о занятости</option><option value="cumulative">Отчёт по нарастающему налёту</option><option value="summary">Итоговая справка о налёте</option></select></Field>{reportType === "cumulative" ? <Field label="Дополнить исходный отчёт по дату"><input required min={CUMULATIVE_APPEND_START} type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></Field> : <><div className="form-grid two"><Field label="Период с"><input required type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></Field><Field label="Период по"><input required type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></Field></div><Field label="Состав отчёта"><select value={personId} onChange={(event) => setPersonId(event.target.value)}><option value="">Все сотрудники — общий отчёт</option>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></Field></>}<div className="report-scope-note">{reportHint}</div>{error && <div className="form-error">{error}</div>}<div className="form-actions"><button type="button" className="secondary-button" onClick={onClose}>Отмена</button><button type="submit" className="primary-button" disabled={exporting}>{exporting ? "Формирую…" : reportType === "cumulative" ? "Скачать Excel" : "Скачать PDF"}</button></div></form></Modal>;
}

function PeopleView({ people, shifts, readinessByPerson, filters, onFiltersChange, onAdd, onEdit, onOpenPersonal, onEmploymentChange }: { people: Person[]; shifts: Shift[]; readinessByPerson: Record<string, EmployeeReadiness>; filters: {tab: "active" | "archive"; query: string; aircraft: string}; onFiltersChange: (filters: {tab: "active" | "archive"; query: string; aircraft: string}) => void; onAdd: () => void; onEdit: (person: Person) => void; onOpenPersonal: (personId: string) => void; onEmploymentChange: (person: Person) => void }) {
  const {tab, query, aircraft} = filters;
  const setTab = (next: "active" | "archive") => onFiltersChange({...filters, tab: next});
  const knownAircraft = orderedUnique(people.flatMap((person) => person.aircraftTypes), []);
  const shiftCounts = new Map<string, number>();
  for (const shift of shifts) shiftCounts.set(shift.personId, (shiftCounts.get(shift.personId) ?? 0) + 1);
  const search = (value: string) => value.toLocaleLowerCase("ru-RU").replaceAll("ё", "е").trim();
  const archived = tab === "archive";
  const visiblePeople = people.filter((person) => person.active !== archived && search(person.name).includes(search(query)) && (!aircraft || person.aircraftTypes.includes(aircraft))).sort((a,b) => a.name.localeCompare(b.name,"ru-RU"));
  return <section className="panel people-panel">
    <div className="panel-heading"><div><p className="eyebrow">Реестр</p><h2>Сотрудники</h2></div><button className="primary-button" onClick={onAdd}>+ Добавить</button></div>
    <div className="employment-toolbar"><div className="filter-buttons" role="group" aria-label="Состав сотрудников"><button aria-pressed={!archived} className={!archived ? "active" : ""} onClick={() => setTab("active")}>Работающие · {people.filter((person) => person.active).length}</button><button aria-pressed={archived} className={archived ? "active" : ""} onClick={() => setTab("archive")}>Архив · {people.filter((person) => !person.active).length}</button></div><input aria-label="Поиск сотрудника" placeholder="Поиск по Ф. И. О." value={query} onChange={(event) => onFiltersChange({...filters, query: event.target.value})} /><select aria-label="Тип ВС в составе" value={aircraft} onChange={(event) => onFiltersChange({...filters, aircraft: event.target.value})}><option value="">Все типы ВС</option>{knownAircraft.map((item) => <option key={item}>{item}</option>)}</select></div>
    <div className="journal-summary" role="status">Найдено: <strong>{visiblePeople.length}</strong>{(query || aircraft) && <button className="link-button" onClick={() => onFiltersChange({...filters, query: "", aircraft: ""})}>Сбросить фильтры</button>}</div>
    {!visiblePeople.length ? <div className="panel-empty tall">{(query || aircraft) ? "Сотрудники по фильтрам не найдены." : archived ? "В архиве пока нет сотрудников." : "Нет работающих сотрудников. При повторном приёме откройте «Архив» и восстановите прежнюю карточку."}</div> : <div className="people-grid">{visiblePeople.map((person) => {
      const readiness = readinessByPerson[person.id];
      return <article className="person-card" key={person.id}>
        <div className="person-avatar">{person.name.split(" ").slice(0, 2).map((part) => part[0]).join("")}</div>
        <div className="person-body">
          <strong>{person.name}</strong>
          <span>{person.position || "Кресла не указаны"}</span>
          {archived ? <div className="employment-archived">В архиве{person.employmentHistory?.at(-1)?.kind === "dismissed" ? ` · уволен ${formatDate(person.employmentHistory.at(-1)!.date)}` : ""}</div> : readiness && <div className={`readiness-badge ${readiness.status}`}><span>{readiness.label}</span>{readiness.reasons[0] && <small>{readiness.reasons[0].label}: {readiness.reasons[0].detail}</small>}</div>}
          <details className="workspace-disclosure person-qualifications"><summary>Допуски и история</summary><div className="person-qualification-list">{person.qualifications.length ? person.qualifications.map((qualification) => <div key={qualification.id}>
            <b>{qualification.operators.join(", ") || "Эксплуатант не указан"}</b>
            <span>{qualification.aircraftTypes.join(", ") || "Тип ВС не указан"}</span>
            <small>{qualification.seats.join(", ") || "Кресла не указаны"}</small>
            {qualification.nightAircraftTypes.length > 0 && <small>Ночь: {qualification.nightAircraftTypes.join(", ")}</small>}
          </div>) : <div><span>Наборы допуска не указаны</span></div>}</div>
          <EmploymentHistory history={person.employmentHistory} /></details>
          <div className="person-card-actions"><button onClick={() => onOpenPersonal(person.id)}>Личное дело</button><details className="workspace-disclosure person-secondary-actions"><summary>Действия</summary><div><button onClick={() => onEdit(person)}>Изменить</button><button className={archived ? "" : "delete"} onClick={() => onEmploymentChange(person)}>{archived ? "Принять повторно" : "Уволить / В архив"}</button></div></details></div>
        </div>
        <div className="person-stat"><strong>{shiftCounts.get(person.id) ?? 0}</strong><span>смен</span></div>
      </article>;
    })}</div>}
  </section>;
}

function PersonModal({ person, availableAircraftTypes, onClose, onSubmit, onDelete }: { person: Person | null; availableAircraftTypes: string[]; onClose: () => void; onSubmit: (person: Omit<Person, "id" | "active">) => void; onDelete?: () => void }) {
  const [name, setName] = useState(person?.name ?? "");
  const [monthlyPlanEnabled, setMonthlyPlanEnabled] = useState(person?.monthlyPlanEnabled ?? true);
  const [qualifications, setQualifications] = useState<Qualification[]>(person?.qualifications ?? []);
  const [operators, setOperators] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [seats, setSeats] = useState<string[]>([]);
  const [nightTypes, setNightTypes] = useState<string[]>([]);
  const [editingQualificationId, setEditingQualificationId] = useState<string | null>(null);
  const [error, setError] = useState("");

  function resetQualificationDraft() {
    setOperators([]); setTypes([]); setSeats([]); setNightTypes([]); setEditingQualificationId(null); setError("");
  }

  function saveQualification() {
    if (!operators.length || !types.length || !seats.length) {
      setError("Для набора выберите эксплуатанта, тип ВС и хотя бы одно занимаемое кресло.");
      return;
    }
    const qualification: Qualification = {
      id: editingQualificationId ?? uid(),
      operators: orderedUnique(operators, operatorOptions),
      aircraftTypes: orderedUnique(types, availableAircraftTypes),
      seats: orderedUnique(seats, positionOptions),
      nightAircraftTypes: orderedUnique(nightTypes.filter((aircraftType) => types.includes(aircraftType)), availableAircraftTypes),
    };
    setQualifications((current) => editingQualificationId
      ? current.map((item) => item.id === editingQualificationId ? qualification : item)
      : [...current, qualification]);
    resetQualificationDraft();
  }

  function editQualification(qualification: Qualification) {
    setOperators(qualification.operators); setTypes(qualification.aircraftTypes); setSeats(qualification.seats);
    setNightTypes(qualification.nightAircraftTypes ?? []);
    setEditingQualificationId(qualification.id); setError("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) { setError("Укажите Ф. И. О. сотрудника."); return; }
    if (operators.length || types.length || seats.length || nightTypes.length || editingQualificationId) { setError("Сначала добавьте или сохраните заполненный набор допуска."); return; }
    if (!qualifications.length) { setError("Добавьте хотя бы один набор допуска сотрудника."); return; }
    if (qualifications.some((qualification) => !qualification.operators.length || !qualification.aircraftTypes.length || !qualification.seats.length)) {
      setError("Отредактируйте неполный набор: эксплуатант, тип ВС и кресла обязательны."); return;
    }
    const permissions = orderedUnique(qualifications.flatMap((qualification) => qualification.operators), operatorOptions);
    const aircraftTypes = orderedUnique(qualifications.flatMap((qualification) => qualification.aircraftTypes), availableAircraftTypes);
    const position = orderedUnique(qualifications.flatMap((qualification) => qualification.seats), positionOptions).join(", ");
    onSubmit({ name: name.trim(), position, permissions, aircraftTypes, qualifications, monthlyPlanEnabled });
  }
  return <Modal title={person ? "Редактирование сотрудника" : "Новый сотрудник"} subtitle="Эксплуатант → тип ВС → занимаемые кресла → ночной допуск" onClose={onClose} wide>
    <form onSubmit={submit} className="form-stack person-form">
      <Field label="Ф. И. О."><input autoFocus required value={name} onChange={(event) => setName(event.target.value)} placeholder="Иванов Иван Иванович" /></Field>
      {person && <><div className="report-scope-note">{person.active ? "Работающий сотрудник" : "Сотрудник в архиве. Изменение карточки не восстанавливает его в составе."}</div><EmploymentHistory history={person.employmentHistory} /></>}
      <label className="split-shift-checkbox"><input type="checkbox" checked={monthlyPlanEnabled} onChange={(event) => setMonthlyPlanEnabled(event.target.checked)} /><span>Включать сотрудника в месячное планирование</span><small>Отключение не удаляет смены, документы и прежние назначения.</small></label>
      <section className="qualification-builder">
        <div className="qualification-builder-heading"><div><strong>{editingQualificationId ? "Изменение набора допуска" : "Новый набор допуска"}</strong><span>Последовательно выберите данные и добавьте набор в карточку сотрудника.</span></div>{editingQualificationId && <button type="button" className="link-button" onClick={resetQualificationDraft}>Отменить изменение набора</button>}</div>
        <div className="qualification-step"><span>1</span><CheckboxGroup label="Эксплуатант" options={operatorOptions} values={operators} onChange={setOperators} /></div>
        <div className="qualification-step"><span>2</span><CheckboxGroup label="Тип ВС" options={availableAircraftTypes} values={types} onChange={(values) => { setTypes(values); setNightTypes((current) => current.filter((aircraftType) => values.includes(aircraftType))); }} columns={4} /></div>
        <div className="qualification-step"><span>3</span><CheckboxGroup label="Занимаемые кресла" options={positionOptions} values={seats} onChange={setSeats} /></div>
        <div className="qualification-step"><span>4</span>{types.length
          ? <CheckboxGroup label="Допуск к полётам ночью — выберите типы ВС" options={types} values={nightTypes} onChange={setNightTypes} columns={4} />
          : <div className="qualification-night-empty"><strong>Допуск к полётам ночью</strong><span>Сначала выберите хотя бы один тип ВС на шаге 2.</span></div>}</div>
        <div className="qualification-add"><button type="button" className="secondary-button" onClick={saveQualification}>{editingQualificationId ? "Сохранить набор" : "+ Добавить набор"}</button></div>
      </section>
      {qualifications.length > 0 && <section className="qualification-list"><div className="section-label"><strong>Добавленные наборы</strong><span>{qualifications.length}</span></div>{qualifications.map((qualification, index) => <article className={editingQualificationId === qualification.id ? "editing" : ""} key={qualification.id}>
        <div className="qualification-index">{index + 1}</div>
        <div><small>Эксплуатант</small><strong>{qualification.operators.join(", ") || "Не указан"}</strong></div>
        <div><small>Тип ВС</small><strong>{qualification.aircraftTypes.join(", ") || "Не указан"}</strong></div>
        <div><small>Кресла</small><strong>{qualification.seats.join(", ") || "Не указаны"}</strong></div>
        <div><small>Ночь</small><strong>{qualification.nightAircraftTypes.length ? qualification.nightAircraftTypes.join(", ") : "Нет допуска"}</strong></div>
        <div className="qualification-actions"><button type="button" onClick={() => editQualification(qualification)}>Изменить</button><button type="button" className="delete" onClick={() => { setQualifications((current) => current.filter((item) => item.id !== qualification.id)); if (editingQualificationId === qualification.id) resetQualificationDraft(); }}>Удалить</button></div>
      </article>)}</section>}
      {error && <div className="form-error">{error}</div>}
      <div className="form-actions split">{onDelete && <button type="button" className="danger-button" onClick={onDelete}>Удалить сотрудника</button>}<span /><button type="button" className="secondary-button" onClick={onClose}>Отмена</button><button type="submit" className="primary-button">{person ? "Подтвердить изменения" : "Добавить сотрудника"}</button></div>
    </form>
  </Modal>;
}

type SegmentDraft = {
  id: string;
  aircraft: string;
  aircraftType: string;
  seat: Seat;
  commanderPersonId?: string;
  crewSeat?: Seat;
  crewPairing?: "instructor_commander" | "pic_pilot";
  purpose: string;
  dutyStart: string;
  dutyEnd: string;
  flight: string;
  night: string;
  dayLandings: string;
  nightLandings: string;
  excludeFromWork: boolean;
  excludedWork: string;
  splitShift: boolean;
  splitGroupId?: string;
  splitPart?: 1 | 2;
};

function createSegmentDraft(aircraftType: string, dutyStart = "08:00"): SegmentDraft {
  return {
    id: uid(),
    aircraft: "",
    aircraftType,
    seat: "КВС",
    commanderPersonId: undefined,
    crewPairing: undefined,
    purpose: "АОН",
    dutyStart,
    dutyEnd: clockAfterMinutes(dutyStart, 480),
    flight: "00:00",
    night: "00:00",
    dayLandings: "0",
    nightLandings: "0",
    excludeFromWork: false,
    excludedWork: "00:00",
    splitShift: false,
  };
}

function splitSecondPart(first: SegmentDraft, groupId: string): SegmentDraft {
  const dutyStart = clockAfterMinutes(first.dutyEnd, 240) || first.dutyEnd;
  return {
    ...first,
    id: uid(),
    dutyStart,
    dutyEnd: clockAfterMinutes(dutyStart, 240),
    flight: "00:00",
    night: "00:00",
    dayLandings: "0",
    nightLandings: "0",
    excludeFromWork: false,
    excludedWork: "00:00",
    splitShift: true,
    splitGroupId: groupId,
    splitPart: 2,
  };
}

function initializeSegmentDrafts(shift: Shift | null, defaultAircraftType: string): SegmentDraft[] {
  if (!shift?.segments.length) return [createSegmentDraft(defaultAircraftType)];
  const drafts: SegmentDraft[] = shift.segments.map((item) => ({
    id: item.id,
    aircraft: item.aircraft,
    aircraftType: item.aircraftType ?? defaultAircraftType,
    seat: item.seat ?? "КВС",
    commanderPersonId: item.commanderPersonId,
    crewPairing: item.crewPairing,
    crewSeat: linkedCrewSeat(item),
    purpose: item.purpose || "АОН",
    dutyStart: item.dutyStart || shift.start || "08:00",
    dutyEnd: item.dutyEnd || clockAfterMinutes(shift.start || "08:00", shift.workMinutes || 480),
    flight: durationValue(item.flightMinutes),
    night: durationValue(item.nightMinutes),
    dayLandings: String(Math.max(0, Math.floor(item.dayLandings ?? 0))),
    nightLandings: String(Math.max(0, Math.floor(item.nightLandings ?? 0))),
    excludeFromWork: Boolean(item.excludedWorkMinutes),
    excludedWork: durationValue(item.excludedWorkMinutes ?? 0),
    splitShift: Boolean(item.splitShift),
    splitGroupId: item.splitGroupId,
    splitPart: item.splitPart,
  }));
  const result: SegmentDraft[] = [];
  const handledGroups = new Set<string>();
  drafts.forEach((draft) => {
    if (!draft.splitShift) {
      result.push({ ...draft, splitGroupId: undefined, splitPart: undefined });
      return;
    }
    const groupId = draft.splitGroupId ?? uid();
    if (handledGroups.has(groupId)) return;
    handledGroups.add(groupId);
    const storedParts = draft.splitGroupId
      ? drafts.filter((item) => item.splitGroupId === draft.splitGroupId).sort((left, right) => (left.splitPart ?? 1) - (right.splitPart ?? 1))
      : [draft];
    const first = { ...storedParts[0], splitShift: true, splitGroupId: groupId, splitPart: 1 as const };
    const second = storedParts[1]
      ? { ...storedParts[1], splitShift: true, splitGroupId: groupId, splitPart: 2 as const }
      : splitSecondPart(first, groupId);
    result.push(first, second);
  });
  return result;
}

function groupSegmentDrafts(segments: SegmentDraft[]): SegmentDraft[][] {
  const result: SegmentDraft[][] = [];
  const handledGroups = new Set<string>();
  segments.forEach((segment) => {
    if (!segment.splitGroupId) {
      result.push([segment]);
      return;
    }
    if (handledGroups.has(segment.splitGroupId)) return;
    handledGroups.add(segment.splitGroupId);
    result.push(segments
      .filter((item) => item.splitGroupId === segment.splitGroupId)
      .sort((left, right) => (left.splitPart ?? 1) - (right.splitPart ?? 1)));
  });
  return result;
}

function ShiftModal({
  people,
  fleet,
  readinessByPerson,
  shift,
  initialPersonId,
  initialDate,
  onClose,
  onSubmit,
  onDelete,
}: {
  people: Person[];
  fleet: AircraftConfig[];
  readinessByPerson: Record<string, EmployeeReadiness>;
  shift: Shift | null;
  initialPersonId?: string;
  initialDate?: string;
  onClose: () => void;
  onSubmit: (shift: ShiftDraft) => void;
  onDelete?: () => void;
}) {
  const resolvedInitialDate = shift?.periodStart ?? shift?.date ?? initialDate ?? localIsoDate(new Date());
  const [personId, setPersonId] = useState(shift?.personId ?? initialPersonId ?? "");
  const [date, setDate] = useState(resolvedInitialDate);
  const [dateTo, setDateTo] = useState(shift?.periodEnd ?? resolvedInitialDate);
  const [activity, setActivity] = useState<Activity>(shift?.periodActivity ?? shift?.activity ?? "flight");
  const [start, setStart] = useState(shift?.start ?? "08:00");
  const [work, setWork] = useState(shift ? durationValue(shift.workMinutes) : "08:00");
  const [note, setNote] = useState(shift?.periodNote ?? shift?.note ?? "");
  const [awayFromBase, setAwayFromBase] = useState(Boolean(shift?.awayFromBase));
  const [error, setError] = useState("");
  const selectedAircraftTypes = people.find((person) => person.id === personId)?.aircraftTypes ?? [];
  const defaultAircraftType = selectedAircraftTypes.length === 1 ? selectedAircraftTypes[0] : "";
  const [segments, setSegments] = useState<SegmentDraft[]>(() => initializeSegmentDrafts(shift, defaultAircraftType));
  const supportsPeriod = multiDayActivities.includes(activity);
  const segmentGroups = groupSegmentDrafts(segments);
  const factualReadinessNotices = activity === "flight" && personId
    ? segments.flatMap((item) => {
      const operator = item.purpose.startsWith("АОН") ? "АОН" : item.purpose;
      return [personId, item.commanderPersonId].filter((id): id is string => Boolean(id)).flatMap((id) => {
        const scoped = readinessForOperator(readinessByPerson[id], operator, item.aircraftType);
        return scoped && (scoped.status === "restricted" || scoped.status === "not_allowed") ? scoped.reasons.map((reason) => ({
          ...reason, id: `${id}:${reason.id}`, label: `${people.find((person) => person.id === id)?.name ?? "Сотрудник"}: ${reason.label}`,
        })) : [];
      });
    }).filter((item, index, all) => all.findIndex((candidate) => candidate.id === item.id) === index)
    : [];

  function changePerson(nextPersonId: string) {
    const availableTypes = people.find((person) => person.id === nextPersonId)?.aircraftTypes ?? [];
    const nextAircraftType = availableTypes.length === 1 ? availableTypes[0] : "";
    setPersonId(nextPersonId);
    setSegments((current) => current.map((item) => ({ ...item, aircraftType: nextAircraftType, aircraft: "", commanderPersonId: undefined, crewSeat: undefined, crewPairing: undefined })));
    setError("");
  }

  function updateSegment(segmentId: string, patch: Partial<SegmentDraft>) {
    setSegments((current) => current.map((item) => item.id === segmentId ? { ...item, ...patch } : item));
  }

  function toggleSplit(segmentId: string, checked: boolean) {
    setSegments((current) => {
      const segment = current.find((item) => item.id === segmentId);
      if (!segment) return current;
      if (checked && !segment.splitShift) {
        const groupId = uid();
        const first = { ...segment, splitShift: true, splitGroupId: groupId, splitPart: 1 as const };
        const second = splitSecondPart(first, groupId);
        const index = current.findIndex((item) => item.id === segmentId);
        return [...current.slice(0, index), first, second, ...current.slice(index + 1)];
      }
      if (!checked && segment.splitShift) {
        const groupId = segment.splitGroupId;
        const parts = groupId ? current.filter((item) => item.splitGroupId === groupId) : [segment];
        const first = { ...(parts.find((item) => item.splitPart === 1) ?? parts[0]), splitShift: false, splitGroupId: undefined, splitPart: undefined };
        const firstIndex = Math.min(...parts.map((part) => current.findIndex((item) => item.id === part.id)));
        const kept = current.filter((item) => !parts.some((part) => part.id === item.id));
        return [...kept.slice(0, firstIndex), first, ...kept.slice(firstIndex)];
      }
      return current;
    });
  }

  function removeSegmentGroup(segment: SegmentDraft) {
    setSegments((current) => current.filter((item) =>
      segment.splitGroupId ? item.splitGroupId !== segment.splitGroupId : item.id !== segment.id));
  }

  const normalizedDraftSegments: Segment[] = activity === "flight" ? segments.map((item) => ({
      id: item.id,
      aircraft: item.aircraft.trim(),
      aircraftType: item.aircraftType.trim(),
      seat: item.seat,
      commanderPersonId: item.commanderPersonId || undefined,
      crewSeat: item.commanderPersonId ? linkedCrewSeat(item) ?? defaultCrewSeat(item) : undefined,
      purpose: item.purpose,
      dutyStart: normalizeTime(item.dutyStart, true),
      dutyEnd: normalizeTime(item.dutyEnd, true),
      flightMinutes: parseDuration(normalizeTime(item.flight) || "00:00"),
      nightMinutes: parseDuration(normalizeTime(item.night) || "00:00"),
      dayLandings: Math.max(0, Math.floor(Number(item.dayLandings) || 0)),
      nightLandings: Math.max(0, Math.floor(Number(item.nightLandings) || 0)),
      excludedWorkMinutes: item.excludeFromWork
        ? parseDuration(normalizeTime(item.excludedWork) || "00:00")
        : 0,
      splitShift: item.splitShift,
      splitGroupId: item.splitGroupId,
      splitPart: item.splitPart,
    })) : [];
  const hasDraftTime = normalizedDraftSegments.length > 0
    && normalizedDraftSegments.every((segment) => segment.dutyStart && segment.dutyEnd && segment.dutyStart !== segment.dutyEnd
      && (segment.excludedWorkMinutes ?? 0) <= segmentDutyMinutes(segment))
    && !segments.some((segment) => (segment.flight && !normalizeTime(segment.flight)) || (segment.excludeFromWork && segment.excludedWork && !normalizeTime(segment.excludedWork)));
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!personId) { setError("Выберите сотрудника."); return; }
    if (supportsPeriod && (!dateTo || dateTo < date)) { setError("Дата окончания периода не может быть раньше даты начала."); return; }
    const safeStart = usesTime(activity) && activity !== "flight" ? normalizeTime(start, true) : "";
    const safeWork = usesTime(activity) && activity !== "flight" ? normalizeTime(work) : "";
    if (usesTime(activity) && activity !== "flight" && (!safeStart || !safeWork)) { setError("Проверьте время: минуты должны быть от 00 до 59."); return; }
    if (activity === "flight" && !selectedAircraftTypes.length) { setError("Сначала укажите типы ВС в карточке выбранного сотрудника."); return; }
    if (activity === "flight" && segments.some((item) => !item.aircraftType || !selectedAircraftTypes.includes(item.aircraftType))) { setError("Выберите тип ВС из допусков выбранного сотрудника."); return; }
    if (activity === "flight" && segments.some((item) => {
      const requiredOperator = item.purpose.startsWith("АОН") ? "АОН" : item.purpose;
      if (!requiredOperator || !["КВП", "АОН", "АР"].includes(requiredOperator)) return false;
      const person = people.find((candidate) => candidate.id === personId);
      return !person?.qualifications.some((qualification) => qualification.aircraftTypes.includes(item.aircraftType) && qualification.operators.includes(requiredOperator));
    })) { setError("Цель полёта не соответствует эксплуатанту в допуске сотрудника на выбранный тип ВС."); return; }
    if (activity === "flight" && segments.some((item) => {
      const night = parseDuration(normalizeTime(item.night) || "00:00");
      if (!night) return false;
      const person = people.find((candidate) => candidate.id === personId);
      return !person?.qualifications.some((qualification) => qualification.aircraftTypes.includes(item.aircraftType) && qualification.nightAircraftTypes.includes(item.aircraftType));
    })) { setError("Для внесения ночного налёта нужен ночной допуск на выбранный тип ВС."); return; }
    if (activity === "flight" && segments.some((item) => {
      const availableNumbers = fleet.filter((aircraft) => canonicalAircraftType(aircraft.type) === canonicalAircraftType(item.aircraftType)).map((aircraft) => aircraft.number);
      return availableNumbers.length > 0 && !availableNumbers.includes(item.aircraft);
    })) { setError("Выберите бортовой номер из списка для указанного типа ВС."); return; }
    if (activity === "flight" && segments.some((item) => {
      const dutyStart = normalizeTime(item.dutyStart, true); const dutyEnd = normalizeTime(item.dutyEnd, true);
      return !dutyStart || !dutyEnd || dutyStart === dutyEnd;
    })) { setError("Проверьте начало и окончание каждой смены: время должно быть заполнено и отличаться."); return; }
    if (activity === "flight" && segments.some((item) => item.aircraftType === "AW139" && item.aircraft === "RA-01697" && !item.commanderPersonId)) {
      setError("Для RA-01697 укажите второго члена экипажа.");
      return;
    }
    if (activity === "flight" && segments.some((item) => {
      if (!item.commanderPersonId) return false;
      const member = people.find((person) => person.id === item.commanderPersonId);
      return item.commanderPersonId === personId || !member
        || !hasCrewQualification(member, item.aircraftType, linkedCrewSeat(item) ?? defaultCrewSeat(item));
    })) { setError("Второй член экипажа должен быть другим сотрудником с допуском на выбранный тип и кресло."); return; }
    if (activity === "flight" && segments.some((item) => (item.flight && !normalizeTime(item.flight)) || (item.night && !normalizeTime(item.night)))) { setError("Проверьте полётное и ночное время."); return; }
    if (activity === "flight" && segments.some((item) => !/^\d*$/.test(item.dayLandings) || !/^\d*$/.test(item.nightLandings))) { setError("Количество посадок указывается целым неотрицательным числом."); return; }
    if (activity === "flight" && segments.some((item) => item.excludeFromWork && item.excludedWork && !normalizeTime(item.excludedWork))) { setError("Проверьте время, которое не учитывается в рабочем времени."); return; }
    const safeSegments = normalizedDraftSegments;
    if (activity === "flight" && safeSegments.some((item) => (item.excludedWorkMinutes ?? 0) > segmentDutyMinutes(item))) {
      setError("Неучитываемое время не может превышать продолжительность соответствующей части смены.");
      return;
    }
    if (activity === "flight") {
      const splitGroupIds = [...new Set(safeSegments.filter((item) => item.splitShift).map((item) => item.splitGroupId).filter(Boolean))] as string[];
      const invalidSplit = splitGroupIds.some((groupId) => {
        const parts = safeSegments.filter((item) => item.splitGroupId === groupId).sort((left, right) => (left.splitPart ?? 1) - (right.splitPart ?? 1));
        const ranges = segmentMinuteRanges(parts);
        return parts.length !== 2 || ranges.length !== 2 || ranges[1].start <= ranges[0].end;
      });
      if (invalidSplit) { setError("Во второй части разделённой смены начало должно быть позже окончания первой части."); return; }
    }
    onSubmit({
      personId,
      date,
      dateTo: supportsPeriod ? dateTo : date,
      activity,
      start: activity === "flight" ? safeSegments[0]?.dutyStart ?? "" : safeStart,
      workMinutes: activity === "flight" ? flightWorkMinutes(safeSegments) : safeWork ? parseDuration(safeWork) : 0,
      segments: safeSegments,
      awayFromBase: activity === "flight" && awayFromBase,
      note,
    });
  }

  return <Modal title={shift ? "Редактирование записи" : "Новая запись"} subtitle={shift?.periodId ? "Изменения применятся ко всему связанному периоду" : "Данные о выполненной занятости"} onClose={onClose} wide>
    <form onSubmit={submit} className="form-stack compact-shift-form">
      <div className="form-grid two shift-form-basics">
        <Field label="Вид занятости"><select value={activity} onChange={(event) => { setActivity(event.target.value as Activity); setError(""); }}>{Object.entries(activityLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></Field>
        <Field label="Сотрудник"><select required value={personId} onChange={(event) => changePerson(event.target.value)}><option value="">Выберите сотрудника</option>{people.filter((person) => person.active || person.id === shift?.personId).map((person) => <option key={person.id} value={person.id}>{person.name}{!person.active ? " · архив" : ""}</option>)}</select></Field>
      </div>
      {supportsPeriod ? <div className="form-grid two"><Field label="Период с"><input required type="date" value={date} onChange={(event) => { setDate(event.target.value); if (dateTo < event.target.value) setDateTo(event.target.value); }} /></Field><Field label="Период по" hint="Каждый календарный день"><input required type="date" min={date} value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></Field></div> : <Field label="Дата"><input required type="date" value={date} onChange={(event) => { setDate(event.target.value); setDateTo(event.target.value); }} /></Field>}
      {usesTime(activity) && activity !== "flight" && <div className="form-grid two"><Field label="Начало" hint="Например, 0830 → 08:30"><TimeEntry required clock value={start} onChange={setStart} /></Field><Field label="Рабочее время" hint="Например, 800 → 08:00"><TimeEntry required value={work} onChange={setWork} /></Field></div>}
      {activity === "flight" && <div className="segments">
        <label className="split-shift-checkbox away-from-base-checkbox"><input type="checkbox" checked={awayFromBase} onChange={(event) => setAwayFromBase(event.target.checked)} /><span>Вне базы</span><small>Минимальный ежедневный отдых после этой смены — 10 часов</small></label>
        <div className="section-label"><strong>Полёты внутри смены</strong><button type="button" className="link-button" onClick={() => setSegments((current) => {
          const dutyStart = current.at(-1)?.dutyEnd || "08:00";
          return [...current, createSegmentDraft(defaultAircraftType, dutyStart)];
        })}>+ Добавить полёт</button></div>
        {segmentGroups.map((group, index) => {
          const first = group[0];
          return <div className={`segment-row ${first.splitShift ? "split-entry" : ""}`} key={first.splitGroupId ?? first.id}>
            <span className="segment-number">{index + 1}</span>
            <div className="segment-content">
              <div className="flight-entry-heading">
                <div><strong>Полёт {index + 1}</strong>{first.splitShift && <span>две части с раздельным вводом данных</span>}</div>
                <label className="split-shift-checkbox"><input type="checkbox" checked={first.splitShift} onChange={(event) => toggleSplit(first.id, event.target.checked)} /><span>Разделённая смена</span></label>
              </div>
              <div className={first.splitShift ? "split-parts-grid" : ""}>
                {group.map((segment) => <SegmentDraftFields
                  key={segment.id}
                  segment={segment}
                  partLabel={first.splitShift ? `${segment.splitPart === 2 ? "2-я" : "1-я"} часть смены` : undefined}
                  personSelected={Boolean(personId)}
                  people={people}
                  fleet={fleet}
                  primaryPersonId={personId}
                  selectedAircraftTypes={selectedAircraftTypes}
                  onChange={(patch) => updateSegment(segment.id, patch)}
                />)}
              </div>
            </div>
            {segmentGroups.length > 1 && <button type="button" className="remove-segment" aria-label="Удалить полёт" onClick={() => removeSegmentGroup(first)}>×</button>}
          </div>;
        })}
      </div>}
      {activity === "flight" && factualReadinessNotices.length > 0 && <div className="precheck-warning"><strong>Требуется проверка допуска</strong><span>{factualReadinessNotices.map((item) => `${item.label}: ${item.detail}`).join("; ")}. Фактическую смену можно сохранить — предупреждение останется в контроле.</span></div>}
      {supportsPeriod && <div className="report-scope-note">{activity === "periodic_training" ? "Время начала и рабочее время не указываются. Отдых между периодической подготовкой и полётной сменой принимается соответствующим установленным нормам. Каждое воскресенье внутри периода будет автоматически отмечено как «Выходной». " : ""}Запись будет показана отдельно за каждый календарный день периода. Редактирование или удаление одного дня откроет весь связанный период.</div>}
      {error && <div className="form-error">{error}</div>}
      <details className="shift-field-details" open={Boolean(shift?.note || shift?.periodNote) || undefined}><summary>Примечание</summary><Field label="Примечание к записи"><textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Проверка, тренаж, особые обстоятельства…" /></Field></details>
      {activity === "flight" && <div className="draft-shift-totals" aria-label="Итого по записи"><span>Рабочее: <strong>{hasDraftTime ? formatDuration(flightWorkMinutes(normalizedDraftSegments)) : "—"}</strong></span><span>Полётное: <strong>{hasDraftTime ? formatDuration(normalizedDraftSegments.reduce((sum, segment) => sum + segment.flightMinutes, 0)) : "—"}</strong></span></div>}
      <div className="form-actions split">{onDelete && <button type="button" className="danger-button" onClick={onDelete}>{shift?.periodId ? "Удалить период" : "Удалить запись"}</button>}<span /><button type="button" className="secondary-button" onClick={onClose}>Отмена</button><button type="submit" className="primary-button">{supportsPeriod ? "Сохранить период" : "Сохранить в журнал"}</button></div>
    </form>
  </Modal>;
}

function defaultCrewSeat(segment: Pick<SegmentDraft, "seat" | "aircraftType" | "aircraft">): Seat {
  return segment.seat !== "КВС" || (segment.aircraftType === "AW139" && segment.aircraft === "RA-01697") ? "КВС" : "Пилот";
}

function hasCrewQualification(person: Person, aircraftType: string, seat: Seat): boolean {
  return person.aircraftTypes.includes(aircraftType) && person.qualifications.some((qualification) =>
    qualification.aircraftTypes.includes(aircraftType) && qualification.seats.some((value) => {
      const role = value.toLocaleLowerCase("ru-RU");
      const commander = role === "квс" || role === "командир вс";
      const instructor = role.includes("инструктор");
      return seat === "КВС" ? commander : seat === "Пилот-инструктор" ? instructor
        : commander || instructor || /^(пилот|2-й пилот|второй пилот|2п)$/.test(role);
    }));
}

function SegmentDraftFields({
  segment,
  partLabel,
  personSelected,
  people,
  fleet,
  primaryPersonId,
  selectedAircraftTypes,
  onChange,
}: {
  segment: SegmentDraft;
  partLabel?: string;
  personSelected: boolean;
  people: Person[];
  fleet: AircraftConfig[];
  primaryPersonId: string;
  selectedAircraftTypes: string[];
  onChange: (patch: Partial<SegmentDraft>) => void;
}) {
  const otherSeat = linkedCrewSeat(segment) ?? defaultCrewSeat(segment);
  const memberOptions = people.filter((person) =>
    person.id !== primaryPersonId
    && (person.active || person.id === segment.commanderPersonId)
    && hasCrewQualification(person, segment.aircraftType, otherSeat))
    .sort((left, right) => left.name.localeCompare(right.name, "ru-RU"));
  const isAw139Crew = segment.aircraftType === "AW139" && segment.aircraft === "RA-01697";
  return <section className={partLabel ? "split-part-card" : ""}>
    {partLabel && <div className="split-part-heading"><strong>{partLabel}</strong><span>{segment.splitPart === 1 ? "до перерыва" : "после перерыва"}</span></div>}
    <div className="segment-field-grid">
      <Field label="Тип ВС"><select required disabled={!personSelected || !selectedAircraftTypes.length} value={segment.aircraftType} onChange={(event) => onChange({ aircraftType: event.target.value, aircraft: "", commanderPersonId: undefined, crewSeat: undefined, crewPairing: undefined })}><option value="">{!personSelected ? "Сначала выберите сотрудника" : selectedAircraftTypes.length ? "Выберите тип ВС" : "Нет указанных типов ВС"}</option>{selectedAircraftTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select></Field>
      <Field label="Бортовой №"><AircraftNumberSelect fleet={fleet} aircraftType={segment.aircraftType} value={segment.aircraft} onChange={(value) => onChange({ aircraft: value })} /></Field>
      <Field label="Кресло"><select value={segment.seat} onChange={(event) => onChange({ seat: event.target.value as Seat, crewSeat: segment.commanderPersonId ? otherSeat : undefined, crewPairing: undefined })}>{seatOptions.map((seat) => <option key={seat}>{seat}</option>)}</select></Field>
      <Field label="Кресло второго сотрудника"><select value={otherSeat} onChange={(event) => {
        const crewSeat = event.target.value as Seat;
        const selected = people.find((person) => person.id === segment.commanderPersonId);
        onChange({ crewSeat, crewPairing: undefined, commanderPersonId: selected && hasCrewQualification(selected, segment.aircraftType, crewSeat) ? selected.id : undefined });
      }}>{seatOptions.map((seat) => <option key={seat}>{seat}</option>)}</select></Field>
      <Field label="Второй член экипажа" hint="Одна запись для обоих сотрудников"><select required={isAw139Crew} disabled={!personSelected || !segment.aircraftType} value={segment.commanderPersonId ?? ""} onChange={(event) => onChange({ commanderPersonId: event.target.value || undefined, crewSeat: otherSeat, crewPairing: undefined })}><option value="">{isAw139Crew ? "Выберите сотрудника" : "Без второго сотрудника"}</option>{memberOptions.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}{segment.commanderPersonId && !memberOptions.some((person) => person.id === segment.commanderPersonId) && <option value={segment.commanderPersonId} disabled>{people.find((person) => person.id === segment.commanderPersonId)?.name ?? "Сотрудник не найден"} · проверьте допуск</option>}</select></Field>
      <Field label="Начало смены" hint="0830 → 08:30"><TimeEntry required clock value={segment.dutyStart} onChange={(value) => onChange({ dutyStart: value })} /></Field>
      <Field label="Конец смены" hint="1630 → 16:30"><TimeEntry required clock value={segment.dutyEnd} onChange={(value) => onChange({ dutyEnd: value })} /></Field>
      <Field label="Полётное" hint="0130 → 01:30"><TimeEntry value={segment.flight} onChange={(value) => onChange({ flight: value })} /></Field>
      <Field label="Цель"><select value={segment.purpose} onChange={(event) => onChange({ purpose: event.target.value })}>{flightPurposes.map((purpose) => <option key={purpose}>{purpose}</option>)}</select></Field>
      <details className="shift-field-details segment-details" open={Boolean((segment.night && segment.night !== "00:00") || Number(segment.dayLandings) || Number(segment.nightLandings) || segment.excludeFromWork) || undefined}>
        <summary>Ночь, посадки и неучитываемое время</summary>
        <div className="segment-field-grid segment-extra-fields">
      <Field label="Ночь" hint="0045 → 00:45"><TimeEntry value={segment.night} onChange={(value) => onChange({ night: value })} /></Field>
      <fieldset className="landing-count-field">
        <legend>Посадки <small>день / ночь</small></legend>
        <div>
          <label><span>День</span><input type="number" inputMode="numeric" min="0" step="1" value={segment.dayLandings} onChange={(event) => onChange({ dayLandings: event.target.value.replace(/\D/g, "") })} /></label>
          <label><span>Ночь</span><input type="number" inputMode="numeric" min="0" step="1" value={segment.nightLandings} onChange={(event) => onChange({ nightLandings: event.target.value.replace(/\D/g, "") })} /></label>
        </div>
      </fieldset>
      <label className="excluded-work-toggle"><input type="checkbox" checked={segment.excludeFromWork} onChange={(event) => onChange({
        excludeFromWork: event.target.checked,
        excludedWork: event.target.checked ? segment.excludedWork : "00:00",
      })} /><span>В рабочее время не учитывается</span></label>
      {segment.excludeFromWork && <Field label="Не учитывать" hint="Необязательно, например 0130"><TimeEntry value={segment.excludedWork} onChange={(value) => onChange({ excludedWork: value })} /></Field>}
        </div>
      </details>
    </div>
  </section>;
}

function TimeEntry({ value, onChange, clock, required }: { value: string; onChange: (value: string) => void; clock?: boolean; required?: boolean }) {
  return <input type="text" inputMode="numeric" required={required} value={value} placeholder="0000" onChange={(event) => onChange(compactTime(event.target.value))} onBlur={() => { const normalized = normalizeTime(value, clock); if (normalized) onChange(normalized); }} />;
}

function AircraftNumberSelect({ fleet, aircraftType, value, onChange }: { fleet: AircraftConfig[]; aircraftType: string; value: string; onChange: (value: string) => void }) {
  const availableNumbers = fleet.filter((aircraft) => canonicalAircraftType(aircraft.type) === canonicalAircraftType(aircraftType)).map((aircraft) => aircraft.number);
  const legacyNumber = value && !availableNumbers.length ? value : "";
  const options = legacyNumber ? [legacyNumber] : [...availableNumbers];
  const displayedValue = options.includes(value) ? value : "";
  const placeholder = !aircraftType
    ? "Сначала выберите тип ВС"
    : options.length
      ? "Выберите бортовой №"
      : "Для типа ВС борта не указаны";
  return <select required={availableNumbers.length > 0} disabled={!aircraftType || !options.length} value={displayedValue} onChange={(event) => onChange(event.target.value)}>
    <option value="">{placeholder}</option>
    {options.map((aircraftNumber) => <option key={aircraftNumber} value={aircraftNumber}>{aircraftNumber}</option>)}
  </select>;
}

function CheckboxGroup({ label, options, values, onChange, columns = 3 }: { label: string; options: string[]; values: string[]; onChange: (values: string[]) => void; columns?: 3 | 4 }) {
  return <fieldset className={`checkbox-group columns-${columns}`}><legend>{label}</legend><div>{options.map((option) => <label key={option}><input type="checkbox" checked={values.includes(option)} onChange={(event) => onChange(event.target.checked ? [...values, option] : values.filter((value) => value !== option))} /><span>{option}</span></label>)}</div></fieldset>;
}

function Modal({ title, subtitle, onClose, wide, children }: { title: string; subtitle: string; onClose: () => void; wide?: boolean; children: React.ReactNode }) {
  const [dirty, setDirty] = useState(false);
  const close = () => { if (!dirty || window.confirm("Закрыть форму без сохранения изменений?")) onClose(); };
  return <div onChangeCapture={() => setDirty(true)} className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><section className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby="modal-title"><header><div><p className="eyebrow">ШТАБ ЛС</p><h2 id="modal-title">{title}</h2><span>{subtitle}</span></div><button className="modal-close" aria-label="Закрыть" onClick={close}>×</button></header>{children}</section></div>; }
function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) { return <label className="field"><span>{label}{hint && <small>{hint}</small>}</span>{children}</label>; }

function FleetTextInput({ label, value, validate, onCommit }: { label: string; value: string; validate: (value: string) => string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState("");
  return <input aria-label={label} aria-invalid={Boolean(error)} title={error || label} value={draft} onChange={(event) => { setDraft(event.target.value); setError(""); }} onBlur={(event) => {
    const next = draft.trim(); const message = validate(next); event.currentTarget.setCustomValidity(message); setError(message);
    if (message) { event.currentTarget.reportValidity(); return; }
    setDraft(next); onCommit(next);
  }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { setDraft(value); setError(""); event.currentTarget.setCustomValidity(""); } }} />;
}
