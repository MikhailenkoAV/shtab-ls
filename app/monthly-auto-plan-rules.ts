import { canonicalAircraftType, normalizeAircraftOperators } from "./aircraft-rules.ts";
import type { AircraftConfig, AircraftOperator } from "./aircraft-rules.ts";
import { automaticPlanActivityKey, datesInRange, monthDates, monthlyPlanPeople } from "./monthly-plan-rules.ts";
import type { ActualBusyInput, PlanAssignment, PlanBusyEntry, PlanPersonInput, PlanRole } from "./monthly-plan-rules.ts";
import { isEmployedOnDate } from "./employment-rules.ts";
import { DAILY_REST_MINUTES, WEEKLY_REST_MINUTES, SPLIT_REST_MINUTES, AWAY_FROM_BASE_DAILY_REST_MINUTES } from "./rest-rules.ts";

export type AutoPlanOptions = { enabled: boolean; start: string; workMinutes: number; night: boolean };
export const DEFAULT_AUTO_PLAN_OPTIONS: AutoPlanOptions = { enabled: true, start: "08:00", workMinutes: 480, night: false };
export function normalizeAutoPlanOptions(value?: Partial<AutoPlanOptions>): AutoPlanOptions {
  return { enabled: value?.enabled !== false, start: /^([01]\d|2[0-3]):[0-5]\d$/.test(value?.start ?? "") ? value!.start! : "08:00",
    workMinutes: Number.isFinite(value?.workMinutes) ? Math.min(720, Math.max(60, Math.round(value!.workMinutes!))) : 480, night: value?.night === true };
}
export type AutoPlanPerson = PlanPersonInput & { name: string; monthlyPlanEnabled?: boolean;
  qualifications?: { operators: string[]; aircraftTypes: string[]; seats: string[]; nightAircraftTypes?: string[] }[];
  readinessStatus?: "allowed" | "restricted" | "not_allowed" | "undetermined";
};
export type AutoPlanShift = ActualBusyInput & { id?: string; start?: string; workMinutes?: number; awayFromBase?: boolean;
  segments?: { aircraft: string; aircraftType?: string; dutyStart?: string; dutyEnd?: string; splitShift?: boolean; splitGroupId?: string }[];
};
export type EffectivePlanAssignment = PlanAssignment & { source: "actual" | "manual" | "automatic" };
export type AutoPlanVacancy = { date: string; aircraft: string; role: PlanRole; reason: string };
export type MonthlyAutoPlan = { assignments: EffectivePlanAssignment[]; activities: Map<string, "standby" | "dayoff">; vacancies: AutoPlanVacancy[] };
export type AutoPlanEligibility = (personId: string, date: string, operator: AircraftOperator, aircraftType: string) => string | null;
const MINUTE = 60_000;
const clock = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
const at = (date: string, minutes: number) => new Date(`${date}T00:00:00`).getTime() + minutes * MINUTE;
const key = (personId: string, date: string) => automaticPlanActivityKey(personId, date.slice(0, 10));
const slot = (date: string, board: string, role: PlanRole) => `${date}:${board}:${role}`;
type DutyState = { end: number; days: number; splitRun: number; dailyRest: number };
const nonWorking = (activity: string) => activity === "dayoff" || activity === "vacation";
function dutyEnd(shift: AutoPlanShift): number {
  const ranges = (shift.segments ?? []).flatMap(s => {
    if (!s.dutyStart || !s.dutyEnd) return [];
    const begin = clock(s.dutyStart), end = clock(s.dutyEnd);
    return [at(shift.date.slice(0, 10), end + (end < begin ? 1440 : 0))];
  });
  if (ranges.length) return Math.max(...ranges);
  if (shift.start && (shift.workMinutes ?? 0) > 0) return at(shift.date.slice(0, 10), clock(shift.start) + shift.workMinutes!);
  // Unknown end: conservatively reserve the complete occupied calendar day.
  return at(shift.date.slice(0, 10), 1440);
}
function advance(state: DutyState | undefined, start: number, end: number, splitCount: number, dailyRest: number): DutyState {
  const gap = state ? (start - state.end) / MINUTE : Infinity;
  return { end, days: state && gap < WEEKLY_REST_MINUTES ? state.days + 1 : 1,
    splitRun: splitCount ? (state && gap < SPLIT_REST_MINUTES ? state.splitRun : 0) + splitCount : 0, dailyRest };
}
function restReason(state: DutyState | undefined, start: number): string | null {
  if (!state) return null;
  const required = Math.max(state.dailyRest, state.days >= 6 ? WEEKLY_REST_MINUTES : 0, state.splitRun >= 2 ? SPLIT_REST_MINUTES : 0);
  return start - state.end < required * MINUTE ? `Не завершён отдых (${required / 60} ч)` : null;
}

/** A derived plan only: never inserts automatic assignments into the factual journal. */
export function buildMonthlyAutoPlan(month: string, allPeople: AutoPlanPerson[], allFleet: AircraftConfig[], shifts: AutoPlanShift[],
  manual: PlanAssignment[], busy: PlanBusyEntry[], rawOptions?: Partial<AutoPlanOptions>, eligibility?: AutoPlanEligibility): MonthlyAutoPlan {
  const options = normalizeAutoPlanOptions(rawOptions), dates = monthDates(month);
  const result: MonthlyAutoPlan = { assignments: [], activities: new Map(), vacancies: [] };
  if (!dates.length) return result;
  const people = monthlyPlanPeople(allPeople, month, manual, busy, shifts).sort((a,b) => a.id.localeCompare(b.id));
  const fleet = allFleet.filter(b => b.monthlyPlanEnabled);
  const personIds = new Set(people.map(p => p.id)), boards = new Set(fleet.map(b => b.number));
  const actual = new Map<string, AutoPlanShift[]>(), actualByDate = new Map<string, AutoPlanShift[]>();
  for (const shift of shifts) {
    if (!personIds.has(shift.personId)) continue;
    const d = shift.date.slice(0, 10); if (d > dates.at(-1)!) continue;
    const k=key(shift.personId,d); actual.set(k,[...(actual.get(k)??[]),shift]);
    actualByDate.set(d,[...(actualByDate.get(d)??[]),shift]);
  }
  const busyByDay = new Map<string, PlanBusyEntry>();
  for (const entry of busy) {
    if (!personIds.has(entry.personId)) continue;
    for (const date of datesInRange(entry.dateFrom, entry.dateTo < dates.at(-1)! ? entry.dateTo : dates.at(-1)!)) busyByDay.set(key(entry.personId,date),entry);
  }
  const manualByDay = new Map<string, PlanAssignment[]>();
  for (const a of manual) { const k=key(a.personId,a.date); manualByDay.set(k,[...(manualByDay.get(k)??[]),a]); }
  const states=new Map<string,DutyState>(), loads=new Map<string,number>(), primaryLoads=new Map<string,number>();
  const updateDay=(person: AutoPlanPerson, date:string, working:boolean, plannedDuty=false) => {
    const entries=actual.get(key(person.id,date)); const b=busyByDay.get(key(person.id,date));
    if (entries?.length) {
      const work=entries.filter(s=>!nonWorking(s.activity)); if(!work.length)return;
      const actualStart=Math.min(...work.map(s=>at(date, clock(s.start || s.segments?.[0]?.dutyStart || "00:00"))));
      const start=plannedDuty?Math.min(actualStart,at(date,clock(options.start))):actualStart;
      const actualEnd=Math.max(...work.map(dutyEnd));
      const end=plannedDuty?Math.max(actualEnd,at(date,clock(options.start)+options.workMinutes)):actualEnd;
      const splitCount=work.reduce((n,s)=>n+new Set((s.segments??[]).filter(seg=>seg.splitShift).map(seg=>seg.splitGroupId || s.id || date)).size,0);
      states.set(person.id,advance(states.get(person.id),start,end,splitCount,!plannedDuty&&work.every(s=>s.awayFromBase)?AWAY_FROM_BASE_DAILY_REST_MINUTES:DAILY_REST_MINUTES));return;
    }
    if(b && nonWorking(b.activity))return;
    if(working || b)states.set(person.id,advance(states.get(person.id),at(date,clock(options.start)),at(date,clock(options.start)+options.workMinutes),0,DAILY_REST_MINUTES));
  };
  const history=[...new Set([...actualByDate.keys(),...manual.map(a=>a.date),...busyByDay.keys()].map(d=>d.includes("\u0001")?d.split("\u0001")[1]:d))].filter(d=>d<dates[0]).sort();
  for(const date of history)for(const person of people){const planned=Boolean(manualByDay.get(key(person.id,date))?.length);updateDay(person,date,planned,planned);}
  const eligibilityCache=new Map<string,string|null>();
  for(const date of dates) {
    const used=new Set<string>(), occupied=new Set<string>(), usedOnBoard=new Set<string>();
    const dayLoads=new Map<string,number>();
    const markAssigned=(personId:string,board:string)=>{const k=`${personId}:${board}`;if(!usedOnBoard.has(k)){usedOnBoard.add(k);dayLoads.set(personId,(dayLoads.get(personId)??0)+1);}used.add(personId);};
    const occupiedByOtherActivity=(personId:string)=>{
      const entries=actual.get(key(personId,date));
      return entries?.length ? entries.some(s=>s.activity!=="flight") : busyByDay.has(key(personId,date));
    };
    const dailyStart=at(date,clock(options.start));
    // Facts replace the actual board/day slot; other boards remain available to that pilot.
    for(const s of actualByDate.get(date)??[])if(s.activity==="flight")for(const board of new Set((s.segments??[]).map(x=>x.aircraft))) {
      if(!boards.has(board))continue;
      const id=`actual:${s.personId}:${date}:${board}`;
      if(result.assignments.some(a=>a.id===id))continue;
      result.assignments.push({id,date,aircraft:board,role:"primary",personId:s.personId,activity:"flight",source:"actual"});occupied.add(slot(date,board,"primary"));markAssigned(s.personId,board);
    }
    for(const a of manual.filter(a=>a.date===date && personIds.has(a.personId) && boards.has(a.aircraft))) {
      if(occupiedByOtherActivity(a.personId) || usedOnBoard.has(`${a.personId}:${a.aircraft}`) || occupied.has(slot(date,a.aircraft,a.role)))continue;
      result.assignments.push({...a,source:"manual"});occupied.add(slot(date,a.aircraft,a.role));markAssigned(a.personId,a.aircraft);
    }
    const rosterOff=(p:AutoPlanPerson)=> {
      const day=Math.floor(Date.UTC(...date.split('-').map((v,i)=>Number(v)-(i===1?1:0)) as [number,number,number])/86_400_000);
      return (day + [...p.id].reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,0)%8) % 8 >= 6;
    };
    const qualifiedOperator=(person:AutoPlanPerson, board:AircraftConfig):AircraftOperator|undefined => normalizeAircraftOperators(board.operators,board.operator).find(op=>person.qualifications?.some(q=>q.operators.includes(op)&&q.aircraftTypes.map(canonicalAircraftType).includes(canonicalAircraftType(board.type))&&q.seats.some(s=>s==="Командир ВС"||s==="КВС")&&(!options.night||q.nightAircraftTypes?.map(canonicalAircraftType).includes(canonicalAircraftType(board.type)))));
    const reason=(p:AutoPlanPerson,board:AircraftConfig): string|null => {
      if(!p.active || !isEmployedOnDate(p,date))return "Не входит в работающий состав";
      if(usedOnBoard.has(`${p.id}:${board.number}`))return "Уже назначен на этот борт";
      if(occupiedByOtherActivity(p.id))return "Другая внесённая занятость";
      const op=qualifiedOperator(p,board);if(!op)return "Нет подходящего допуска на тип, эксплуатанта или ночь";
      if(rosterOff(p) && !actual.get(key(p.id,date))?.some(s=>s.activity==="flight"))return "Плановый день отдыха";
      const rest=restReason(states.get(p.id),dailyStart);if(rest)return rest;
      const k=`${p.id}:${date}:${op}:${board.type}`;
      if(!eligibilityCache.has(k))eligibilityCache.set(k,eligibility?eligibility(p.id,date,op,board.type):p.readinessStatus==="allowed"||p.readinessStatus==="restricted"?null:"Нет подтверждённой готовности по документам");
      return eligibilityCache.get(k)!;
    };
    if(options.enabled)for(const role of ["primary","reserve"] as const) {
      const ordered=[...fleet].sort((a,b)=>people.filter(p=>!reason(p,a)).length-people.filter(p=>!reason(p,b)).length || a.number.localeCompare(b.number));
      for(const board of ordered) {
        if(occupied.has(slot(date,board.number,role)))continue;
        const candidates=people.filter(p=>!reason(p,board)).sort((a,b)=>(dayLoads.get(a.id)??0)-(dayLoads.get(b.id)??0) || (loads.get(a.id)??0)-(loads.get(b.id)??0) || (role==="primary"?(primaryLoads.get(a.id)??0)-(primaryLoads.get(b.id)??0):0) || a.id.localeCompare(b.id));
        const chosen=candidates[0];
        if(!chosen){const reasons=[...new Set(people.map(p=>reason(p,board)).filter(Boolean))];result.vacancies.push({date,aircraft:board.number,role,reason:reasons.length?reasons.join("; "):"Нет сотрудников для планирования"});continue;}
        result.assignments.push({id:`auto:${date}:${board.number}:${role}`,date,aircraft:board.number,role,personId:chosen.id,operator:qualifiedOperator(chosen,board),activity:"flight",source:"automatic"});markAssigned(chosen.id,board.number);occupied.add(slot(date,board.number,role));
      }
    }
    for(const person of people) {
      const k=key(person.id,date), hasActual=actual.has(k), hasBusy=busyByDay.has(k);
      if(!hasActual&&!hasBusy&&!used.has(person.id)&&options.enabled && person.active && isEmployedOnDate(person,date))result.activities.set(k,rosterOff(person)||restReason(states.get(person.id),dailyStart)?"dayoff":"standby");
      const working=used.has(person.id)||result.activities.get(k)==="standby";
      updateDay(person,date,working,result.assignments.some(a=>a.date===date&&a.personId===person.id&&a.source!=="actual"));
      if(used.has(person.id)){loads.set(person.id,(loads.get(person.id)??0)+1);if(result.assignments.some(a=>a.date===date&&a.personId===person.id&&a.role==="primary"))primaryLoads.set(person.id,(primaryLoads.get(person.id)??0)+1);}
    }
  }
  return result;
}
