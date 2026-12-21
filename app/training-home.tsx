import { useMemo } from "react";
import type { CertificationRecord } from "./personal-files";
import type { PersonalDocumentDefinition } from "./pilot-profile-rules";
import { familyLabels, trainingAttention } from "./training-home-rules";
import styles from "./training-home.module.css";

const formatDate = (iso: string) => new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
function daysText(value: number) {
  const n = Math.abs(value), last = n % 10, lastTwo = n % 100;
  return `${n} ${lastTwo >= 11 && lastTwo <= 14 ? "дней" : last === 1 ? "день" : last >= 2 && last <= 4 ? "дня" : "дней"}`;
}
export function TrainingHome({ people, records, definitions, todayIso, onOpenPerson, onOpenTraining }: {
  people: { id: string; name: string; active: boolean }[];
  records: CertificationRecord[];
  definitions: PersonalDocumentDefinition[];
  todayIso: string;
  onOpenPerson: (id: string) => void;
  onOpenTraining: () => void;
}) {
  const rows = useMemo(() => trainingAttention(people, records, definitions, todayIso), [people, records, definitions, todayIso]);
  const next = rows.find((row) => row.days !== null && row.days >= 0);
  return <section className={styles.root} aria-label="Сроки подготовок">
    <div className={styles.hero}><div className={styles.heroCopy}><p className={styles.heroKicker}>Ближайший срок</p><strong>{next?.days == null ? "Нет ближайших сроков" : next.days === 0 ? "Сегодня" : daysText(next.days)}</strong>
      {next && <><time dateTime={next.record.endDate}>{formatDate(next.record.endDate)}</time><p>{next.name}{next.record.aircraftType ? ` · ${next.record.aircraftType}` : ""}</p></>}
    </div><div className={styles.airframe} aria-hidden="true">
      <svg className={styles.plot} viewBox="0 0 320 158" preserveAspectRatio="xMidYMid slice" focusable="false">
        <g fill="none" stroke="currentColor">
          <circle cx="221" cy="79" r="32"/><circle cx="221" cy="79" r="60"/><circle cx="221" cy="79" r="88"/>
          <g className={styles.radar}>
            <circle cx="221" cy="79" r="88"/><circle cx="221" cy="79" r="88"/><circle cx="221" cy="79" r="88"/>
          </g>
          <path d="M221 0v158M42 79h278" strokeDasharray="2 5"/>
          <path d="M16 124h92l40-30h73l40-38h43" className={styles.trace}/>
          <circle cx="108" cy="124" r="3"/><circle cx="261" cy="56" r="3"/>
          <g className={styles.radarTargets}>
            <circle cx="185" cy="40" r="3"/><circle cx="269" cy="33" r="3"/>
          </g>
        </g>
      </svg><Helicopter />
    </div></div>
    <div className={styles.heading}><div><h2>Требует внимания</h2><p>Периодические и лётные подготовки</p></div><button type="button" className={styles.link} onClick={onOpenTraining}>Все подготовки</button></div>
    {rows.length ? <ul className={styles.rows}>{rows.slice(0, 8).map(({record, family, days, name}) => <li key={record.id}>
      <button type="button" onClick={() => onOpenPerson(record.personId)}><span><strong>{name}{record.aircraftType ? ` · ${record.aircraftType}` : ""}</strong><span>{record.certificationType || record.documentType}</span><small>{familyLabels[family]}{record.operator ? ` · ${record.operator}` : ""}</small></span>
      <span className={days !== null && days < 0 ? styles.overdue : undefined}><strong>{days === null ? "Нужна сверка" : days === 0 ? "Сегодня" : daysText(days)}</strong>{days !== null && <small>{days < 0 ? "Просрочено" : days > 0 ? "Осталось" : "Истекает"}</small>}{days !== null && <time dateTime={record.endDate}>{formatDate(record.endDate)}</time>}</span></button></li>)}</ul> : <p className={styles.empty}>В учтённых записях нет сроков, требующих внимания.</p>}
    {rows.length > 8 && <button type="button" className={styles.link} onClick={onOpenTraining}>Все сроки в матрице подготовок</button>}
  </section>;
}
function Helicopter() {
  return <svg className={styles.heli} viewBox="0 0 250 95" aria-hidden="true" focusable="false">
    <path d="M20 33 9 14 24 13 43 33Q49 38 57 38L108 36Q124 30 136 30L145 20Q159 13 177 20L181 25Q212 29 232 53Q243 70 214 73Q168 81 134 73Q114 67 94 52L58 50Q47 47 40 57Q21 70 12 51Q10 41 20 33Z" fill="#c3ebf5"/>
    <path d="m177 26 14 4 16 8 15 12h-25l-13-7zm-26 2 20-2 9 18h-29l-6-5z" fill="#254d68"/>
    <g stroke="#c3ebf5" strokeWidth="2.5" strokeLinecap="round" fill="none">
      <path d="M162 16V9M146 75l-5 14m61-13-2 13m-73 0h90l7-4"/>
      <path d="M77 9H247" className={styles.mainRotor}/>
    </g>
    <circle cx="28" cy="46" r="10.5" fill="#0c3554"/><g className={styles.rotor} stroke="#83bbce" strokeWidth="1"><path d="M20 46h16m-8-8v16m-5.5-13.5 11 11m0-11-11 11"/></g><circle cx="28" cy="46" r="2.1" fill="#c3ebf5"/>
  </svg>;
}
