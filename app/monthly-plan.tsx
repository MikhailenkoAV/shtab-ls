"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { AircraftConfig, aircraftNumbersMap } from "./aircraft-rules";
import {
  ActualBusyInput,
  assignmentDateWarning,
  assignmentBlockReason,
  aircraftTypeForNumber,
  automaticPlanActivityKey,
  availablePeopleForAssignment,
  buildAutomaticPlanActivityMap,
  busyBlockReason,
  dateInPlanEntry,
  datesInRange,
  monthlyPlanPeople,
  monthDates,
  planBusyActivities,
  planBusyLabels,
  planPersonShortName,
  planRoleLabels,
  PlanAssignment,
  PlanBusyActivity,
  PlanBusyEntry,
  PlanRole,
} from "./monthly-plan-rules";
import { downloadMonthlyPlanExcel } from "./monthly-plan-export";
import { buildMonthlyAutoPlan, normalizeAutoPlanOptions } from "./monthly-auto-plan-rules";
import type { AutoPlanOptions, AutoPlanEligibility, AutoPlanPerson, AutoPlanShift } from "./monthly-auto-plan-rules";
import { readinessForOperator } from "./readiness-rules";
import { defaultPlanDisplay, PlanDisplay, shownPlanDate } from "./plan-display";

type PlanPerson = AutoPlanPerson & {
  id: string;
  name: string;
  aircraftTypes: string[];
  active: boolean;
  monthlyPlanEnabled?: boolean;
  readinessStatus?: "allowed" | "restricted" | "not_allowed" | "undetermined";
  readinessReason?: string;
  readiness?: import("./readiness-rules").EmployeeReadiness;
};

type PlanShift = AutoPlanShift;

export type PlanEditRequest =
  | { kind: "assignment"; id: string }
  | { kind: "busy"; id: string }
  | { kind: "cell"; date: string; aircraft: string; role: PlanRole };

const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

function localMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) return "Выберите месяц";
  return new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" })
    .format(new Date(`${month}-01T12:00:00`))
    .replace(" г.", "");
}

function shiftMonth(month: string, offset: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(year, monthNumber - 1 + offset, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function dayMeta(date: string) {
  const value = new Date(`${date}T12:00:00`);
  return {
    day: value.getDate(),
    weekday: new Intl.DateTimeFormat("ru-RU", { weekday: "short" }).format(value).replace(".", ""),
    weekend: value.getDay() === 0 || value.getDay() === 6,
  };
}

export function MonthlyPlanView({
  selectedMonth,
  onMonthChange,
  initialDate,
  onDateChange,
  onOpenFact,
  people,
  shifts,
  assignments,
  busyEntries,
  fleet,
  onSaveAssignment,
  onSaveAssignments,
  onDeleteAssignment,
  onSaveBusy,
  onSaveBusyEntries,
  onDeleteBusy,
  onNotify,
  editRequest,
  autoOptions,
  onAutoOptionsChange,
  eligibility,
  onEditRequestHandled,
}: {
  selectedMonth?: string;
  onMonthChange?: (month: string) => void;
  initialDate?: string;
  onDateChange?: (date: string) => void;
  onOpenFact?: () => void;
  people: PlanPerson[];
  shifts: PlanShift[];
  autoOptions: AutoPlanOptions;
  onAutoOptionsChange: (options: AutoPlanOptions) => void;
  eligibility: AutoPlanEligibility;
  assignments: PlanAssignment[];
  busyEntries: PlanBusyEntry[];
  fleet: AircraftConfig[];
  onSaveAssignment: (assignment: PlanAssignment) => void;
  onSaveAssignments: (assignments: PlanAssignment[]) => void;
  onDeleteAssignment: (assignmentId: string) => void;
  onSaveBusy: (entry: PlanBusyEntry) => void;
  onSaveBusyEntries: (entries: PlanBusyEntry[]) => void;
  onDeleteBusy: (entryId: string) => void;
  onNotify: (message: string) => void;
  editRequest?: PlanEditRequest | null;
  onEditRequestHandled?: () => void;
}) {
  const requestedAssignment = editRequest?.kind === "assignment"
    ? assignments.find((item) => item.id === editRequest.id)
    : undefined;
  const requestedBusy = editRequest?.kind === "busy"
    ? busyEntries.find((item) => item.id === editRequest.id)
    : undefined;
  const requestedCell = editRequest?.kind === "cell" ? editRequest : undefined;
  const entryDate = requestedCell?.date ?? requestedAssignment?.date ?? requestedBusy?.dateFrom;
  const [month, setViewMonth] = useState(entryDate?.slice(0, 7) ?? selectedMonth ?? localMonth);
  function setMonth(next: string) { setViewMonth(next); onMonthChange?.(next); }
  const [displayMode, setDisplayMode] = useState(defaultPlanDisplay);
  const [selectedDate, setSelectedDate] = useState(entryDate ?? initialDate ?? "");
  const [assignmentCell, setAssignmentCell] = useState<{ date: string; aircraft: string; role: PlanRole } | null>(
    requestedAssignment
      ? { date: requestedAssignment.date, aircraft: requestedAssignment.aircraft, role: requestedAssignment.role }
      : requestedCell ? { date: requestedCell.date, aircraft: requestedCell.aircraft, role: requestedCell.role } : null,
  );
  const [busyModal, setBusyModal] = useState<PlanBusyEntry | "new" | null>(requestedBusy ?? null);
  const [busyDraft, setBusyDraft] = useState<{ activity: PlanBusyActivity; date: string } | null>(null);
  const [employmentModal, setEmploymentModal] = useState(false);
  const [exporting, setExporting] = useState(false);
  const dates = useMemo(() => monthDates(month), [month]);
  const shownDate = shownPlanDate(dates, selectedDate);
  const displayDates = displayMode === "day" ? dates.filter((date) => date === shownDate) : dates;
  const planningFleet = useMemo(() => fleet.filter((aircraft) => aircraft.monthlyPlanEnabled), [fleet]);
  const numbersByType = useMemo(() => aircraftNumbersMap(planningFleet), [planningFleet]);
  const aircraftNumbers = useMemo(() => planningFleet.map((aircraft) => aircraft.number), [planningFleet]);
  const planPeople = useMemo(() => monthlyPlanPeople(people, month, assignments, busyEntries, shifts), [people, month, assignments, busyEntries, shifts]);
  const planPersonIds = useMemo(() => new Set(planPeople.map((person) => person.id)), [planPeople]);
  const planAssignments = useMemo(() => assignments.filter((item) =>
    planPersonIds.has(item.personId) && aircraftNumbers.includes(item.aircraft)), [assignments, planPersonIds, aircraftNumbers]);
  const planBusyEntries = useMemo(() => busyEntries.filter((item) =>
    planPersonIds.has(item.personId)
    && item.activity !== "standby"
    && item.activity !== "ground_training"), [busyEntries, planPersonIds]);
  const planShifts = useMemo(() => shifts.filter((item) => planPersonIds.has(item.personId)), [shifts, planPersonIds]);
  const automaticPlanActivities = useMemo(
    () => autoOptions.enabled ? new Map<string, "standby" | "dayoff">() : buildAutomaticPlanActivityMap(planPeople, dates, planAssignments, planBusyEntries, planShifts),
    [planPeople, dates, planAssignments, planBusyEntries, planShifts, autoOptions.enabled],
  );
  const autoPlan = useMemo(() => buildMonthlyAutoPlan(month, people, fleet, shifts, assignments, busyEntries, autoOptions, eligibility), [month,people,fleet,shifts,assignments,busyEntries,autoOptions,eligibility]);
  const effectiveAssignments = autoPlan.assignments;
  const effectiveActivities = autoOptions.enabled ? autoPlan.activities : automaticPlanActivities;
  const actualBusy = useMemo(() => planShifts.filter((shift) => shift.activity !== "flight"), [planShifts]);
  const monthAssignments = effectiveAssignments.filter((assignment) => assignment.date.startsWith(month));
  const monthBusyEntries = dates.length
    ? planBusyEntries.filter((entry) => entry.dateFrom <= dates.at(-1)! && entry.dateTo >= dates[0])
    : [];
  const assignment = assignmentCell
    ? planAssignments.find((item) => item.date === assignmentCell.date && item.aircraft === assignmentCell.aircraft && item.role === assignmentCell.role)
    : undefined;
  const busyCount = new Set([
    ...monthBusyEntries.map((entry) => entry.personId),
    ...actualBusy.filter((entry) => entry.date.startsWith(month)).map((entry) => entry.personId),
  ]).size;
  useEffect(() => {
    if (!editRequest) return;
    if (entryDate) onMonthChange?.(entryDate.slice(0, 7));
    onEditRequestHandled?.();
  }, [editRequest, entryDate, onEditRequestHandled, onMonthChange]);
  async function exportPlan() {
    setExporting(true);
    try {
      await downloadMonthlyPlanExcel(month, people, shifts, assignments, busyEntries, fleet, autoPlan);
      onNotify("Месячный план сохранён в Excel");
    } catch {
      onNotify("Не удалось сформировать Excel");
    } finally {
      setExporting(false);
    }
  }

  return <>
    <section className="panel plan-panel">
      <div className="panel-heading plan-heading">
        <div><p className="eyebrow">Планирование</p><h2>Месячный план лётного состава</h2></div>
        <div className="plan-heading-actions">
          <button type="button" className="secondary-button" aria-label="Предыдущий месяц" onClick={() => setMonth(shiftMonth(month, -1))}>←</button>
          <label className="plan-month-picker"><span>Месяц</span><input type="month" value={month} onChange={(event) => setMonth(event.target.value || localMonth())} /></label>
          <button type="button" className="secondary-button" aria-label="Следующий месяц" onClick={() => setMonth(shiftMonth(month, 1))}>→</button>
          <button type="button" className="secondary-button" onClick={() => setMonth(localMonth())}>Текущий месяц</button>
          <button type="button" className="secondary-button plan-export-button" disabled={exporting} onClick={exportPlan}>{exporting ? "Excel…" : "Excel за месяц"}</button>
          <button type="button" className="primary-button" onClick={() => setEmploymentModal(true)}>+ Запись занятости</button>
        </div>
      </div>
      <div className="plan-context-link"><strong>План назначения</strong>{onOpenFact && <button type="button" className="link-button" onClick={onOpenFact}>Фактический план</button>}</div>
      <PlanDisplay mode={displayMode} onMode={setDisplayMode} selected={shownDate} dates={dates} onDate={(date) => { setSelectedDate(date); onDateChange?.(date); }} />
      <details className="workspace-disclosure auto-plan-disclosure"><summary>Настройки автоплана · {autoOptions.enabled ? "включён" : "выключен"}{autoOptions.night ? " · нужен ночной допуск" : ""}</summary><div className="auto-plan-settings">
        <label><input type="checkbox" checked={autoOptions.enabled} onChange={e=>onAutoOptionsChange({...autoOptions,enabled:e.target.checked})} /> Автозаполнение основного и резерва</label>
        <label>Начало расчётного дня<input type="time" value={autoOptions.start} onChange={e=>onAutoOptionsChange(normalizeAutoPlanOptions({...autoOptions,start:e.target.value}))} /></label>
        <label>Рабочих часов<input type="number" min="1" max="12" step="0.5" value={autoOptions.workMinutes/60} onChange={e=>onAutoOptionsChange(normalizeAutoPlanOptions({...autoOptions,workMinutes:Number(e.target.value)*60}))} /></label>
        <label><input type="checkbox" checked={autoOptions.night} onChange={e=>onAutoOptionsChange({...autoOptions,night:e.target.checked})} /> Нужен ночной допуск</label>
      </div>
      <p className="report-scope-note">Факт заменяет план. Ручные назначения закреплены; автоматические пересчитываются по допускам, документам, занятости и отдыху. Расчётные дни отдыха распределены по циклу 6/2. Автоплан не создаёт фактических смен; время дня выше используется только для проверки планового отдыха.</p></details>
      {autoOptions.enabled && autoPlan.vacancies.length>0 && <details className="auto-plan-vacancies"><summary>За месяц не заполнено: {autoPlan.vacancies.length}</summary>{autoPlan.vacancies.map(v=><p key={`${v.date}:${v.aircraft}:${v.role}`}><strong>{v.date} — {v.aircraft}, {planRoleLabels[v.role]}</strong>: {v.reason}</p>)}</details>}
      <div className="plan-summary">
        <strong>{monthLabel(month)}</strong>
        <span>Назначений: {monthAssignments.length}</span>
        <span>Занятых сотрудников: {busyCount}</span>
        <span>Нажмите ячейку «Основной» или «Резерв», чтобы назначить пилота.</span>
        {planPeople.some((person) => !person.active) && <span>Архивные сотрудники показаны только в сохранённых записях. Новые назначения для них недоступны.</span>}
      </div>
      {displayMode === "month" && <p className="mobile-scroll-hint">Листайте план вправо и влево. Борт и роль экипажа закреплены.</p>}
      <div className="plan-table-scroll" tabIndex={0} role="region" aria-label="Месячный план: прокрутка по дням">
        <table className={`plan-table ${displayMode === "day" ? "plan-table-day" : ""}`}>
          <thead><tr><th scope="col" className="plan-aircraft-head">Борт</th><th scope="col" className="plan-role-head">Экипаж</th>{displayDates.map((date) => {
            const meta = dayMeta(date);
            return <th scope="col" className={meta.weekend ? "weekend" : ""} key={date}><strong>{String(meta.day).padStart(2, "0")}</strong><span>{meta.weekday}</span></th>;
          })}</tr></thead>
          <tbody>
            {aircraftNumbers.flatMap((aircraft) => (["primary", "reserve"] as PlanRole[]).map((role, roleIndex) => {
              const aircraftType = aircraftTypeForNumber(aircraft, numbersByType);
              return <tr className={`plan-aircraft-row ${role}`} key={`${aircraft}-${role}`}>
                {roleIndex === 0 && <th className="plan-aircraft-name" rowSpan={2}><strong>{aircraft}</strong><span>{aircraftType}</span></th>}
                <th className="plan-role-name">{planRoleLabels[role]}</th>
                {displayDates.map((date) => {
                  const current = effectiveAssignments.filter(item=>item.date===date&&item.aircraft===aircraft&&item.role===role);
                  const source = current.some(a=>a.source==="actual")?"actual":current.some(a=>a.source==="manual")?"manual":"automatic";
                  const names=current.map(a=>planPeople.find(p=>p.id===a.personId)).filter((p):p is PlanPerson=>Boolean(p)).map(p=>planPersonShortName(p.name));
                  const weekend = dayMeta(date).weekend;
                  return <td className={weekend ? "weekend" : ""} key={date}><button type="button" data-date={date} data-aircraft={aircraft} data-role={role} aria-label={`${aircraft}, ${planRoleLabels[role]}, ${date}: ${names.length ? names.join(", ") : "не назначен"}`} data-person-ids={current.map(a=>a.personId).join(",")} className={current.length ? `filled plan-source-${source}` : ""} title={current.length ? source==="actual"?`${names.join(", ")} — фактическая смена, изменение через журнал`:source==="manual"?"Ручное назначение":"Автоматическое назначение: нажмите, чтобы закрепить вручную" : autoPlan.vacancies.find(v=>v.date===date&&v.aircraft===aircraft&&v.role===role)?.reason} onClick={() => source==="actual"&&current.length ? onNotify("Фактический экипаж изменяется в журнале смен") : setAssignmentCell({ date, aircraft, role })}>{names.length ? names.join(", ") : "+"}{current.length > 0 && <small className="plan-source-text">{source === "actual" ? "Факт" : source === "manual" ? "Ручное" : "Авто"}</small>}</button></td>;
                })}
              </tr>;
            }))}
            <tr className="plan-divider"><td colSpan={displayDates.length + 2}>Занятость вне полётного плана</td></tr>
            {planBusyActivities.map((activity) => <tr className={`plan-busy-row ${activity}`} key={activity}>
              <th className="plan-busy-name" colSpan={2}>{planBusyLabels[activity]}</th>
              {displayDates.map((date) => {
                const planned = planBusyEntries.filter((entry) => entry.activity === activity && dateInPlanEntry(date, entry) && !planShifts.some(s=>s.personId===entry.personId&&s.date.slice(0,10)===date));
                const actual = actualBusy.filter((entry) => entry.activity === activity && entry.date === date);
                const automaticDayOffs = activity === "dayoff"
                  ? planPeople
                    .filter((person) => effectiveActivities.get(automaticPlanActivityKey(person.id, date)) === "dayoff")
                    .map((person) => person.id)
                  : [];
                const uniquePeople = [...new Set([
                  ...planned.map((entry) => entry.personId),
                  ...actual.map((entry) => entry.personId),
                  ...automaticDayOffs,
                ])];
                return <td className={dayMeta(date).weekend ? "weekend" : ""} key={date}>
                  <div className="plan-busy-cell">{uniquePeople.map((personId) => {
                    const person = planPeople.find((item) => item.id === personId);
                    const editable = planned.find((entry) => entry.personId === personId);
                    const automatic = automaticDayOffs.includes(personId);
                    return person ? <button
                      type="button"
                      title={editable ? "Изменить плановую занятость" : automatic ? "Автоматически: после 6 рабочих дней подряд назначен выходной" : "Запись из журнала смен"}
                      onClick={() => editable && setBusyModal(editable)}
                      className={editable ? "editable" : automatic ? "automatic" : "actual"}
                      key={personId}
                    >{planPersonShortName(person.name)}</button> : null;
                  })}<button
                    type="button"
                    className="plan-busy-add"
                    title={`Добавить: ${planBusyLabels[activity]} · ${new Intl.DateTimeFormat("ru-RU").format(new Date(`${date}T12:00:00`))}`}
                    aria-label={`Добавить ${planBusyLabels[activity]}`}
                    onClick={() => {
                      setBusyDraft({ activity, date });
                      setBusyModal("new");
                    }}
                  >+</button></div>
                </td>;
              })}
            </tr>)}
          </tbody>
        </table>
      </div>
      <div className="plan-legend"><span><i className="primary" />Основной экипаж</span><span><i className="reserve" />Резерв</span><span><i className="busy" />Автоматический отдых</span><span><i className="auto" />Авто</span><span><i className="actual" />Факт</span><span><i className="manual" />Ручное</span><span>«+» в нижней части — добавить или изменить занятость</span></div>
    </section>
    {assignmentCell && <AssignmentModal
      cell={assignmentCell}
      assignment={assignment}
      suggestedAssignment={autoPlan.assignments.find(a=>a.date===assignmentCell.date&&a.aircraft===assignmentCell.aircraft&&a.role===assignmentCell.role&&a.source==="automatic")}
      people={planPeople}
      numbersByType={numbersByType}
      defaultOperator={fleet.find((aircraft) => aircraft.number === assignmentCell.aircraft)?.operator ?? "АОН"}
      assignments={assignments}
      busyEntries={busyEntries}
      actualBusy={planShifts}
      onClose={() => setAssignmentCell(null)}
      onSave={(personId, operator) => {
        onSaveAssignment({ id: assignment?.id ?? uid(), ...assignmentCell, personId, operator, activity: "flight" });
        setAssignmentCell(null);
      }}
      onDelete={assignment ? () => { onDeleteAssignment(assignment.id); setAssignmentCell(null); } : undefined}
    />}
    {busyModal && <BusyModal
      people={planPeople}
      entry={busyModal === "new" ? null : busyModal}
      initialActivity={busyModal === "new" ? busyDraft?.activity : undefined}
      initialDate={busyModal === "new" ? busyDraft?.date : undefined}
      month={month}
      assignments={assignments}
      busyEntries={busyEntries}
      actualBusy={planShifts}
      onClose={() => { setBusyModal(null); setBusyDraft(null); }}
      onSave={(entry) => { onSaveBusy(entry); setBusyModal(null); setBusyDraft(null); }}
      onDelete={busyModal === "new" ? undefined : () => { onDeleteBusy(busyModal.id); setBusyModal(null); setBusyDraft(null); }}
    />}
    {employmentModal && <EmploymentPlannerModal
      people={planPeople}
      numbersByType={numbersByType}
      operatorByAircraft={Object.fromEntries(fleet.map((aircraft) => [aircraft.number, aircraft.operator]))}
      month={month}
      assignments={assignments}
      busyEntries={busyEntries}
      actualBusy={planShifts}
      onClose={() => setEmploymentModal(false)}
      onSaveAssignments={(items) => {
        onSaveAssignments(items);
        setEmploymentModal(false);
      }}
      onSaveBusyEntries={(items) => {
        onSaveBusyEntries(items);
        setEmploymentModal(false);
      }}
    />}
  </>;
}

function AssignmentModal({
  cell,
  assignment,
  suggestedAssignment,
  people,
  numbersByType,
  defaultOperator,
  assignments,
  busyEntries,
  actualBusy,
  onClose,
  onSave,
  onDelete,
}: {
  cell: { date: string; aircraft: string; role: PlanRole };
  assignment?: PlanAssignment;
  suggestedAssignment?: PlanAssignment;
  people: PlanPerson[];
  numbersByType: Readonly<Record<string, readonly string[]>>;
  defaultOperator: "КВП" | "АОН" | "АР";
  assignments: PlanAssignment[];
  busyEntries: PlanBusyEntry[];
  actualBusy: ActualBusyInput[];
  onClose: () => void;
  onSave: (personId: string, operator: "КВП" | "АОН" | "АР") => void;
  onDelete?: () => void;
}) {
  const aircraftType = aircraftTypeForNumber(cell.aircraft, numbersByType);
  const [operator, setOperator] = useState<"КВП" | "АОН" | "АР">(assignment?.operator ?? suggestedAssignment?.operator ?? defaultOperator);
  const qualifiedPeople = availablePeopleForAssignment(people, assignments, busyEntries, actualBusy, cell.date, aircraftType, cell.aircraft, assignment?.id);
  const availablePeople = qualifiedPeople.filter((person) => readinessForOperator(person.readiness, operator, aircraftType)?.status !== "not_allowed");
  const [personId, setPersonId] = useState(assignment?.personId ?? suggestedAssignment?.personId ?? "");
  const selectedPersonId = availablePeople.some((person) => person.id === personId) ? personId : "";

  return <PlanModal title="Назначение на борт" subtitle={`${cell.aircraft} · ${aircraftType} · ${planRoleLabels[cell.role]} · ${new Intl.DateTimeFormat("ru-RU").format(new Date(`${cell.date}T12:00:00`))}`} onClose={onClose}>
    <form className="form-stack" onSubmit={(event) => { event.preventDefault(); if (selectedPersonId) onSave(selectedPersonId, operator); }}>
      <label className="field"><span>Эксплуатант</span><select value={operator} onChange={(event) => { setOperator(event.target.value as "КВП" | "АОН" | "АР"); setPersonId(""); }}><option>КВП</option><option>АОН</option><option>АР</option></select></label>
      <label className="field"><span>Сотрудник</span><select required autoFocus value={selectedPersonId} onChange={(event) => setPersonId(event.target.value)}><option value="">Выберите доступного сотрудника</option>{availablePeople.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
      {selectedPersonId && (() => { const selected = availablePeople.find((person) => person.id === selectedPersonId); const scoped = readinessForOperator(selected?.readiness, operator, aircraftType); return scoped?.status === "restricted" || scoped?.status === "undetermined" ? <div className="precheck-warning"><strong>{scoped.status === "restricted" ? "Допущен с ограничениями" : "Статус допуска не определён"}</strong><span>{scoped.reasons[0]?.detail || "Перед фактическим полётом проверьте документы сотрудника."}</span></div> : null; })()}
      {qualifiedPeople.length > availablePeople.length && <div className="precheck-blocked">Не допущенные сотрудники скрыты из списка назначения.</div>}
      {!availablePeople.length && <div className="form-error">Нет доступных сотрудников с допуском на {aircraftType}. Проверьте занятость и назначение на этот борт.</div>}
      <div className="form-actions split">{onDelete && <button type="button" className="danger-button" onClick={onDelete}>Очистить ячейку</button>}<span /><button type="button" className="secondary-button" onClick={onClose}>Отмена</button><button type="submit" className="primary-button" disabled={!selectedPersonId}>Сохранить</button></div>
    </form>
  </PlanModal>;
}

function BusyModal({
  people,
  entry,
  initialActivity,
  initialDate,
  month,
  assignments,
  busyEntries,
  actualBusy,
  onClose,
  onSave,
  onDelete,
}: {
  people: PlanPerson[];
  entry: PlanBusyEntry | null;
  initialActivity?: PlanBusyActivity;
  initialDate?: string;
  month: string;
  assignments: PlanAssignment[];
  busyEntries: PlanBusyEntry[];
  actualBusy: ActualBusyInput[];
  onClose: () => void;
  onSave: (entry: PlanBusyEntry) => void;
  onDelete?: () => void;
}) {
  const firstDate = `${month}-01`;
  const [personId, setPersonId] = useState(entry?.personId ?? "");
  const [activity, setActivity] = useState<PlanBusyActivity>(entry?.activity ?? initialActivity ?? "vacation");
  const [dateFrom, setDateFrom] = useState(entry?.dateFrom ?? initialDate ?? firstDate);
  const [dateTo, setDateTo] = useState(entry?.dateTo ?? initialDate ?? firstDate);
  const [note, setNote] = useState(entry?.note ?? "");
  const [error, setError] = useState("");
  const legacyActivity = entry && !(planBusyActivities as readonly PlanBusyActivity[]).includes(entry.activity)
    ? entry.activity
    : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!personId || !dateFrom || !dateTo || dateTo < dateFrom) return;
    const conflict = datesInRange(dateFrom, dateTo)
      .map((date) => ({ date, reason: busyBlockReason(personId, date, assignments, busyEntries, actualBusy, entry?.id, people.find((person) => person.id === personId)) }))
      .find((item) => item.reason);
    if (conflict) {
      setError(`${new Intl.DateTimeFormat("ru-RU").format(new Date(`${conflict.date}T12:00:00`))}: ${conflict.reason}`);
      return;
    }
    onSave({ id: entry?.id ?? uid(), personId, activity, dateFrom, dateTo, note: note.trim() });
  }

  return <PlanModal title={entry ? "Изменение занятости" : "Новая занятость"} subtitle="Занятость исключает сотрудника из назначения на полёты" onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <label className="field"><span>Сотрудник</span><select required autoFocus value={personId} onChange={(event) => setPersonId(event.target.value)}><option value="">Выберите сотрудника</option>{people.filter((person) => person.active).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
      <label className="field"><span>Вид занятости</span><select value={activity} onChange={(event) => setActivity(event.target.value as PlanBusyActivity)}>{legacyActivity && <option value={legacyActivity}>{planBusyLabels[legacyActivity]} · прежняя запись</option>}{planBusyActivities.map((item) => <option key={item} value={item}>{planBusyLabels[item]}</option>)}</select></label>
      <div className="form-grid two"><label className="field"><span>Период с</span><input required type="date" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); if (dateTo < event.target.value) setDateTo(event.target.value); }} /></label><label className="field"><span>Период по</span><input required type="date" min={dateFrom} value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label></div>
      <label className="field"><span>Примечание</span><textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Подразделение, программа подготовки, место командировки…" /></label>
      {error && <div className="form-error">{error}</div>}
      <div className="form-actions split">{onDelete && <button type="button" className="danger-button" onClick={onDelete}>Удалить занятость</button>}<span /><button type="button" className="secondary-button" onClick={onClose}>Отмена</button><button type="submit" className="primary-button">Сохранить</button></div>
    </form>
  </PlanModal>;
}

type EmploymentActivity = "flight" | PlanBusyActivity;

function EmploymentPlannerModal({
  people,
  numbersByType,
  operatorByAircraft,
  month,
  assignments,
  busyEntries,
  actualBusy,
  onClose,
  onSaveAssignments,
  onSaveBusyEntries,
}: {
  people: PlanPerson[];
  numbersByType: Readonly<Record<string, readonly string[]>>;
  operatorByAircraft: Record<string, "КВП" | "АОН" | "АР">;
  month: string;
  assignments: PlanAssignment[];
  busyEntries: PlanBusyEntry[];
  actualBusy: ActualBusyInput[];
  onClose: () => void;
  onSaveAssignments: (assignments: PlanAssignment[]) => void;
  onSaveBusyEntries: (entries: PlanBusyEntry[]) => void;
}) {
  const firstDate = `${month}-01`;
  const [personId, setPersonId] = useState("");
  const [activity, setActivity] = useState<EmploymentActivity>("flight");
  const [dateFrom, setDateFrom] = useState(firstDate);
  const [dateTo, setDateTo] = useState(firstDate);
  const [selectedDates, setSelectedDates] = useState<string[]>([firstDate]);
  const [selectedAircraft, setSelectedAircraft] = useState<string[]>([]);
  const [role, setRole] = useState<PlanRole>("primary");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const person = people.find((item) => item.id === personId);
  const dates = datesInRange(dateFrom, dateTo);
  const usesAircraftPlacement = activity === "flight";
  const aircraftNumbers = Object.values(numbersByType).flat();
  const allowedAircraft = aircraftNumbers.filter((aircraft) =>
    person?.aircraftTypes.includes(aircraftTypeForNumber(aircraft, numbersByType)));

  function setRange(dateFromValue: string, dateToValue: string) {
    setDateFrom(dateFromValue);
    setDateTo(dateToValue);
    setSelectedDates(datesInRange(dateFromValue, dateToValue));
    setError("");
  }

  function dateBlockReason(date: string): string | null {
    if (!person) return "Сначала выберите сотрудника.";
    if (usesAircraftPlacement && person.readinessStatus === "not_allowed") return person.readinessReason || "Сотрудник не допущен к полётам.";
    if (!usesAircraftPlacement) {
      return busyBlockReason(person.id, date, assignments, busyEntries, actualBusy, undefined, person);
    }
    if (!selectedAircraft.length) return "Выберите хотя бы один борт.";
    for (const aircraft of selectedAircraft) {
      const occupied = assignments.find((item) =>
        item.date === date && item.aircraft === aircraft && item.role === role && item.personId !== person.id);
      if (occupied) return `${aircraft}: место «${planRoleLabels[role]}» уже занято.`;
      const reason = assignmentBlockReason({
        person,
        assignments,
        busyEntries,
        actualBusy,
        date,
        aircraftType: aircraftTypeForNumber(aircraft, numbersByType),
        aircraft,
      });
      if (reason) return reason;
    }
    return null;
  }

  function dateAssignmentWarning(date: string): string | null {
    if (!person || !usesAircraftPlacement) return null;
    return assignmentDateWarning(assignments, person.id, date, selectedAircraft);
  }

  const readyDates = selectedDates.filter((date) => dates.includes(date) && !dateBlockReason(date));

  function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!person) {
      setError("Выберите сотрудника.");
      return;
    }
    if (!dates.length || dateTo < dateFrom) {
      setError("Проверьте выбранный период.");
      return;
    }
    if (!readyDates.length) {
      const firstBlocked = dates.map((date) => ({ date, reason: dateBlockReason(date) })).find((item) => item.reason);
      setError(firstBlocked
        ? `${new Intl.DateTimeFormat("ru-RU").format(new Date(`${firstBlocked.date}T12:00:00`))}: ${firstBlocked.reason}`
        : "Выберите хотя бы один доступный день.");
      return;
    }
    if (usesAircraftPlacement) {
      onSaveAssignments(readyDates.flatMap((date) => selectedAircraft.map((aircraft) => ({
        id: uid(),
        personId: person.id,
        date,
        aircraft,
        role,
        activity: "flight",
        operator: operatorByAircraft[aircraft] ?? "АОН",
      }))));
      return;
    }
    onSaveBusyEntries(readyDates.map((date) => ({
      id: uid(),
      personId: person.id,
      activity,
      dateFrom: date,
      dateTo: date,
      note: note.trim(),
    })));
  }

  return <PlanModal title="Запись занятости сотрудника" subtitle="Один сотрудник · один день, несколько дат или период" onClose={onClose} wide>
    <form className="form-stack employment-planner" onSubmit={submit}>
      <div className="form-grid two">
        <label className="field"><span>Сотрудник</span><select required autoFocus value={personId} onChange={(event) => {
          setPersonId(event.target.value);
          setSelectedAircraft([]);
          setError("");
        }}><option value="">Выберите сотрудника</option>{people.filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.name}{item.readinessStatus === "not_allowed" ? " — не допущен" : item.readinessStatus === "restricted" ? " — с ограничениями" : ""}</option>)}</select></label>
        <label className="field"><span>Вид занятости</span><select value={activity} onChange={(event) => {
          setActivity(event.target.value as EmploymentActivity);
          setError("");
        }}><option value="flight">Полётная смена</option>{planBusyActivities.map((item) => <option key={item} value={item}>{planBusyLabels[item]}</option>)}</select></label>
      </div>
      <div className="form-grid two">
        <label className="field"><span>Период с</span><input required type="date" value={dateFrom} onChange={(event) => {
          const nextFrom = event.target.value;
          setRange(nextFrom, dateTo < nextFrom ? nextFrom : dateTo);
        }} /></label>
        <label className="field"><span>Период по</span><input required type="date" min={dateFrom} value={dateTo} onChange={(event) => setRange(dateFrom, event.target.value)} /></label>
      </div>
      {usesAircraftPlacement && <section className="employment-aircraft">
        <div className="section-label"><strong>Борта из допусков сотрудника</strong><span>{selectedAircraft.length}</span></div>
        {!person ? <div className="planner-hint">Сначала выберите сотрудника.</div> : !allowedAircraft.length ? <div className="form-error">Для типов ВС сотрудника нет настроенных бортовых номеров.</div> : <div className="aircraft-choice-grid">{allowedAircraft.map((aircraft) => {
          const aircraftType = aircraftTypeForNumber(aircraft, numbersByType);
          return <label key={aircraft}><input type="checkbox" checked={selectedAircraft.includes(aircraft)} onChange={(event) => setSelectedAircraft((current) =>
            event.target.checked ? [...current, aircraft] : current.filter((item) => item !== aircraft))} /><span><strong>{aircraft}</strong><small>{aircraftType}</small></span></label>;
        })}</div>}
        <label className="field"><span>Роль в плане</span><select value={role} onChange={(event) => setRole(event.target.value as PlanRole)}>{(["primary", "reserve"] as PlanRole[]).map((item) => <option key={item} value={item}>{planRoleLabels[item]}</option>)}</select></label>
      </section>}
      <section className="employment-days">
        <div className="section-label"><strong>Дни применения</strong><span>{readyDates.length} из {dates.length}</span></div>
        <div className="planner-hint">Нажмите день, чтобы включить или исключить его. Красный день недоступен; жёлтый означает, что сотрудник уже запланирован на другом борту. Наведите курсор, чтобы увидеть подробности.</div>
        <div className="employment-day-grid">{dates.map((date) => {
          const reason = dateBlockReason(date);
          const warning = reason ? null : dateAssignmentWarning(date);
          const selected = selectedDates.includes(date) && !reason;
          const meta = dayMeta(date);
          return <button
            type="button"
            key={date}
            className={`${selected ? "selected" : ""} ${reason ? "blocked" : ""} ${warning ? "warning" : ""}`}
            aria-pressed={selected}
            title={reason ?? warning ?? (selected ? "Включено в запись" : "Исключено из записи")}
            disabled={Boolean(reason)}
            onClick={() => setSelectedDates((current) =>
              current.includes(date) ? current.filter((item) => item !== date) : [...current, date])}
          ><strong>{String(meta.day).padStart(2, "0")}</strong><span>{meta.weekday}</span>{(reason || warning) && <i className={warning ? "warning" : ""}>!</i>}</button>;
        })}</div>
      </section>
      {!usesAircraftPlacement && <label className="field"><span>Примечание</span><textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Место, программа, основание…" /></label>}
      <div className="report-scope-note">Запись появится в месячном плане и будет использована в отчёте о занятости. В единый журнал попадают только фактически внесённые смены.</div>
      {error && <div className="form-error">{error}</div>}
      <div className="form-actions"><button type="button" className="secondary-button" onClick={onClose}>Отмена</button><button type="submit" className="primary-button">Применить занятость</button></div>
    </form>
  </PlanModal>;
}

function PlanModal({ title, subtitle, onClose, wide, children }: { title: string; subtitle: string; onClose: () => void; wide?: boolean; children: React.ReactNode }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true"><header><div><p className="eyebrow">Месячный план</p><h2>{title}</h2><span>{subtitle}</span></div><button type="button" className="modal-close" aria-label="Закрыть" onClick={onClose}>×</button></header>{children}</section></div>;
}
