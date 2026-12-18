"use client";

import { useState } from "react";
import type { CertificationRecord, PersonRef } from "./personal-files";
import { getExpiryState, latestCertificationRecords } from "./personal-files-rules";
import type { PersonalDocumentDefinition } from "./pilot-profile-rules";
import type { PlanBusyEntry } from "./monthly-plan-rules";
import { canonicalAircraft, typeSpecificTraining } from "./training-matrix-rules";

const localDate = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const displayDate = (value: string) => value ? new Intl.DateTimeFormat("ru-RU").format(new Date(`${value}T12:00:00`)) : "—";
const normalized = (value: string) => value.toLocaleLowerCase("ru-RU").replaceAll("ё", "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

function suggestionDate(endDate: string): string {
  if (!endDate) return localDate();
  const date = new Date(`${endDate}T12:00:00`);
  date.setDate(date.getDate() - 30);
  const proposed = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return proposed < localDate() ? localDate() : proposed;
}

export function TrainingMatrixView({ people, records, definitions, busyEntries, onOpenPerson, onPlan, onNotify }: {
  people: PersonRef[];
  records: CertificationRecord[];
  definitions: PersonalDocumentDefinition[];
  busyEntries: PlanBusyEntry[];
  onOpenPerson: (personId: string) => void;
  onPlan: (entry: PlanBusyEntry) => void;
  onNotify: (message: string) => void;
}) {
  const [operator, setOperator] = useState("");
  const [aircraft, setAircraft] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [family, setFamily] = useState("");
  const [layout, setLayout] = useState<"list" | "matrix">(() => typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches ? "list" : "matrix");
  const columns = definitions.filter((item) => (item.group === "flight_training" || item.group === "periodic_training") && (!family || item.group === family));
  const recordsByPilot = new Map<string, CertificationRecord[]>();
  for (const record of records) {
    const bucket = recordsByPilot.get(record.personId);
    if (bucket) bucket.push(record); else recordsByPilot.set(record.personId, [record]);
  }
  const currentByPilot = new Map([...recordsByPilot].map(([id, own]) => [id, latestCertificationRecords(own)]));
  const operators = [...new Set(people.flatMap((person) => person.qualifications.flatMap((item) => item.operators)))].sort();
  const aircraftTypes = [...new Set(people.flatMap((person) => person.aircraftTypes))].sort();
  const rows = people.filter((person) => person.active)
    .flatMap((person) => (person.aircraftTypes.length ? person.aircraftTypes : [""]).map((aircraftType) => ({
      person,
      aircraftType,
      operators: [...new Set(person.qualifications.filter((item) => item.aircraftTypes.some((type) => canonicalAircraft(type) === canonicalAircraft(aircraftType))).flatMap((item) => item.operators))],
    })))
    .filter((row) => !search.trim() || normalized(row.person.name).includes(normalized(search)))
    .filter((row) => !operator || row.operators.includes(operator))
    .filter((row) => !aircraft || canonicalAircraft(row.aircraftType) === canonicalAircraft(aircraft))
    .map(({ person, aircraftType, operators: rowOperators }) => {
      const current = currentByPilot.get(person.id) ?? [];
      const cells = columns.map((definition) => {
        const isTyped = typeSpecificTraining(definition.name);
        const matches = current.filter((record) => normalized(`${record.certificationType} ${record.documentType}`).includes(normalized(definition.name)) && (!isTyped || canonicalAircraft(record.aircraftType) === canonicalAircraft(aircraftType)));
        const record = [...matches].sort((a, b) => (b.endDate || b.issuedDate).localeCompare(a.endDate || a.issuedDate))[0];
        const state = record ? getExpiryState(record) : { level: "incomplete" as const, label: "Нет данных", days: null };
        return { definition, record, state, isTyped };
      });
      return { person, aircraftType, operators: rowOperators, cells };
    }).filter((row) => !attentionOnly || row.cells.some((cell) => ["expired", "alert14", "alert45", "incomplete"].includes(cell.state.level)));

  const needsAttention = (level: string) => ["expired", "alert14", "alert45", "incomplete"].includes(level);
  function trainingCell(personId: string, aircraftType: string, cell: (typeof rows)[number]["cells"][number]) {
    const { definition, record, state, isTyped } = cell;
    const date = suggestionDate(record?.endDate ?? "");
    const planned = busyEntries.some((entry) => entry.personId === personId && entry.activity === "periodic_training" && date >= entry.dateFrom && date <= entry.dateTo);
    return <><strong>{state.label}</strong><span>{record ? displayDate(record.endDate) : "Документ не внесён"}</span>{!isTyped && <small className="training-common-mark">Общая подготовка</small>}{["expired", "alert14", "alert45"].includes(state.level) && <button type="button" disabled={planned} onClick={() => {
      const note = `${definition.name}${isTyped && aircraftType ? ` · ${aircraftType}` : ""}`;
      onPlan({ id: uid(), personId, activity: "periodic_training", dateFrom: date, dateTo: date, note });
      onNotify(planned ? "Подготовка уже запланирована" : `Подготовка предложена на ${displayDate(date)}`);
    }}>{planned ? "В плане" : `В план: ${displayDate(date)}`}</button>}</>;
  }
  return <section className="panel training-matrix-panel">
    <div className="panel-heading"><div><p className="eyebrow">Подготовка лётного состава</p><h2>Матрица подготовки</h2></div>
      <div role="group" aria-label="Вид подготовок" className="filter-buttons"><button type="button" className={layout === "list" ? "active" : ""} aria-pressed={layout === "list"} onClick={() => setLayout("list")}>Список</button><button type="button" className={layout === "matrix" ? "active" : ""} aria-pressed={layout === "matrix"} onClick={() => setLayout("matrix")}>Матрица</button></div>
    </div>
    <div className="training-matrix-filters workspace-filter-line">
      <input type="search" aria-label="Поиск по ФИО в подготовках" placeholder="Поиск по Ф. И. О." value={search} onChange={(event) => setSearch(event.target.value)} />
      <select aria-label="Виды подготовки" value={family} onChange={(event) => setFamily(event.target.value)}><option value="">Все подготовки</option><option value="flight_training">Лётные</option><option value="periodic_training">Периодические</option></select>
      <select aria-label="Эксплуатант" value={operator} onChange={(event) => setOperator(event.target.value)}><option value="">Все эксплуатанты</option>{operators.map((item) => <option key={item}>{item}</option>)}</select>
      <select aria-label="Тип ВС" value={aircraft} onChange={(event) => setAircraft(event.target.value)}><option value="">Все типы ВС</option>{aircraftTypes.map((item) => <option key={item}>{item}</option>)}</select>
      <label><input type="checkbox" checked={attentionOnly} onChange={(event) => setAttentionOnly(event.target.checked)} /> Только требует внимания</label>
    </div>
    <div className="journal-summary" role="status">Строк: <strong>{rows.length}</strong>{(search || family || operator || aircraft || attentionOnly) && <button className="link-button" type="button" onClick={() => {setSearch("");setFamily("");setOperator("");setAircraft("");setAttentionOnly(false);}}>Сбросить фильтры</button>}</div>
    {!rows.length || !columns.length ? <div className="panel-empty tall">Подготовки по выбранным условиям не найдены.</div> : layout === "list" ?
     <ul className="training-person-list">{rows.map(({person, aircraftType, operators: rowOperators, cells}) =>
      <li key={`${person.id}-${aircraftType}`}><details className="workspace-disclosure"><summary><strong>{person.name}{aircraftType ? ` · ${aircraftType}` : ""}</strong><small>К проверке: {cells.filter((cell) => needsAttention(cell.state.level)).length}</small></summary>
        <button type="button" className="link-button" onClick={() => onOpenPerson(person.id)}>Личное дело</button>
        <small>{rowOperators.join(", ") || "Эксплуатант не указан"}</small>
        <ul>{cells.filter((cell) => !attentionOnly || needsAttention(cell.state.level)).map((cell) => <li className={cell.state.level} key={cell.definition.id}><h3>{cell.definition.name}</h3>{trainingCell(person.id, aircraftType, cell)}</li>)}</ul>
      </details></li>)}</ul> : <>
      <div className="training-matrix-legend"><span className="valid">Действует</span><span className="alert45">15–45 дней</span><span className="alert14">До 14 дней</span><span className="expired">Просрочено</span><span className="incomplete">Нет данных</span></div>
      <div className="training-matrix-scroll" role="region" aria-label="Матрица подготовок: прокрутка по видам" tabIndex={0}><table className="training-matrix"><thead><tr><th scope="col">Сотрудник / тип ВС</th>{columns.map((item) => <th scope="col" key={item.id}>{item.name}</th>)}</tr></thead><tbody>{rows.map(({person, aircraftType, operators: rowOperators, cells}) => <tr key={`${person.id}-${aircraftType}`}><th scope="row"><button onClick={() => onOpenPerson(person.id)}>{person.name}</button><strong className="training-aircraft-type">{aircraftType || "Тип ВС не указан"}</strong><small>{rowOperators.join(", ") || "Эксплуатант не указан"}</small></th>{cells.map((cell) => <td className={cell.state.level} key={cell.definition.id}>{trainingCell(person.id, aircraftType, cell)}</td>)}</tr>)}</tbody></table></div>
    </>}
  </section>;
}
