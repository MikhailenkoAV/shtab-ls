"use client";

import { useMemo, useState } from "react";
import { downloadControlJournalExcel } from "./control-journal-export";
import {
  ControlKind,
  ControlRow,
  isControlJournalVisible,
} from "./control-journal-rules";

const kindLabels: Record<ControlKind, string> = {
  type: "На типе",
  night: "Ночь",
  certification: "Замечания",
};

function localIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function displayDate(value: string): string {
  return value ? new Intl.DateTimeFormat("ru-RU").format(new Date(`${value}T12:00:00`)) : "—";
}

export function ControlJournalView({
  rows,
  initialQuery = "",
  alerts,
  onNotify,
}: {
  rows: ControlRow[];
  initialQuery?: string;
  alerts: {
    id: string;
    severity: "danger" | "warning";
    title: string;
    detail: string;
    sortDate: string;
  }[];
  onNotify: (message: string) => void;
}) {
  const [kind, setKind] = useState<ControlKind>("certification");
  const [query, setQuery] = useState(initialQuery);
  const today = new Date();
  const after45Days = new Date(today);
  after45Days.setDate(after45Days.getDate() + 45);
  const [dateFrom, setDateFrom] = useState(localIsoDate(today));
  const [dateTo, setDateTo] = useState(localIsoDate(after45Days));
  const [exporting, setExporting] = useState(false);

  const counts = useMemo(() => ({
    type: rows.filter((row) => isControlJournalVisible(row, "type")).length,
    night: rows.filter((row) => isControlJournalVisible(row, "night")).length,
    certification: alerts.length,
  }), [alerts, rows]);
  const visible = useMemo(() => rows.filter((row) =>
    isControlJournalVisible(row, kind)
    && `${row.personName} ${row.subject} ${row.aircraftType}`.toLocaleLowerCase("ru-RU")
      .includes(query.trim().toLocaleLowerCase("ru-RU"))), [kind, query, rows]);
  const visibleAlerts = useMemo(() => alerts.filter((alert) =>
    `${alert.title} ${alert.detail}`.toLocaleLowerCase("ru-RU")
      .includes(query.trim().toLocaleLowerCase("ru-RU"))), [alerts, query]);

  async function exportJournal() {
    if (!dateFrom || !dateTo || dateTo < dateFrom) return;
    setExporting(true);
    try {
      await downloadControlJournalExcel(rows, dateFrom, dateTo);
      onNotify("Контрольный журнал выгружен в Excel");
    } catch (caught) {
      onNotify(caught instanceof Error ? caught.message : "Не удалось сформировать выгрузку");
    } finally {
      setExporting(false);
    }
  }

  return <section className="panel control-journal-panel">
    <div className="panel-heading control-journal-heading"><div><p className="eyebrow">Контроль сроков</p><h2>Контрольный журнал</h2></div><details className="workspace-disclosure control-export-box"><summary>Выгрузить Excel</summary><div className="control-export">
      <label><span>Выгрузка с</span><input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></label>
      <label><span>Выгрузка по</span><input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label>
      <button className="secondary-button" disabled={exporting || !dateFrom || !dateTo || dateTo < dateFrom} onClick={exportJournal}>{exporting ? "Формирую…" : "Выгрузить Excel"}</button>
    </div><small>Период влияет только на файл Excel, не на список ниже.</small></details></div>
    <div className="control-journal-tabs" role="tablist">{(["type", "night", "certification"] as ControlKind[]).map((item) =>
      <button key={item} className={kind === item ? "active" : ""} onClick={() => setKind(item)} role="tab" aria-selected={kind === item}><span>{kindLabels[item]}</span><i>{counts[item]}</i></button>)}</div>
    <div className="records-toolbar control-journal-toolbar">
      <input type="search" aria-label="Поиск в контрольном журнале" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по сотруднику, типу или документу…" />
      {query && <button type="button" className="secondary-button" onClick={() => setQuery("")}>Сбросить поиск</button>}
      <span className="control-attention-note">{kind === "certification"
        ? "Здесь все предупреждения. На главной показаны сроки подготовок."
        : "Показаны допуски, по которым в базе уже есть опорная дата"}</span>
    </div>
    <div className="journal-summary" role="status">Показано строк: <strong>{kind === "certification" ? visibleAlerts.length : visible.length}</strong> из {counts[kind]}{query.trim() && " · применяется поиск"}</div>
    <div className="control-journal-note">{kind === "type"
      ? "Срок 90 дней рассчитывается от последнего полёта сотрудника на каждом допущенном типе ВС."
      : kind === "night"
        ? "Ночной контроль: не менее 3 ночных взлётов и посадок за предшествующие 90 дней. Для расчёта принимается, что каждой внесённой посадке соответствует взлёт."
        : "Здесь собраны нарушения отдыха, контроль 90-дневных сроков и документы из личных дел, требующие внимания."}</div>
    {kind === "certification"
      ? !visibleAlerts.length
        ? <div className="panel-empty tall">{query.trim() ? "По этому запросу предупреждения не найдены. Сбросьте поиск, чтобы увидеть все записи." : "Сейчас нет предупреждений, требующих внимания."}</div>
        : <div className="table-scroll"><table className="control-journal-table attention-table"><thead><tr><th>Предупреждение</th><th>Подробности</th><th>Контрольная дата</th><th>Уровень</th></tr></thead><tbody>{visibleAlerts.map((alert) =>
          <tr key={alert.id}><td data-label="Предупреждение"><strong>{alert.title}</strong></td><td className="note-cell" data-label="Подробности">{alert.detail}</td><td data-label="Контрольная дата">{displayDate(alert.sortDate)}</td><td data-label="Уровень"><span className={`attention-level ${alert.severity}`}>{alert.severity === "danger" ? "Срочно" : "Внимание"}</span></td></tr>)}</tbody></table></div>
      : !visible.length
        ? <div className="panel-empty tall">{query.trim() ? "По этому запросу записи не найдены. Сбросьте поиск, чтобы увидеть все записи." : "Нет записей с опорной датой. Отсчёт начнётся после внесения первого полёта на типе или трёх ночных посадок."}</div>
        : <div className="table-scroll"><table className="control-journal-table"><thead><tr><th>Сотрудник</th><th>Тип ВС</th><th>{kind === "night" ? "Опорная посадка" : "Последний полёт"}</th>{kind === "night" && <th>Посадки за 90 дней</th>}<th>Срок</th><th>Осталось</th><th>Состояние</th></tr></thead><tbody>{visible.map((row) =>
          <tr key={row.id}><td data-label="Сотрудник"><strong>{row.personName}</strong></td><td data-label="Тип ВС"><strong>{row.aircraftType}</strong></td><td data-label={kind === "night" ? "Опорная посадка" : "Последний полёт"}>{displayDate(row.referenceDate)}</td>{kind === "night" && <td data-label="Посадки за 90 дней"><strong>{row.landingCount ?? 0}</strong> / 3</td>}<td data-label="Срок">{displayDate(row.dueDate)}</td><td data-label="Осталось">{row.daysLeft === null ? "—" : row.daysLeft < 0 ? `−${Math.abs(row.daysLeft)} дн.` : `${row.daysLeft} дн.`}</td><td data-label="Состояние"><span className={`expiry-pill ${row.status}`}>{row.statusLabel}</span></td></tr>)}</tbody></table></div>}
  </section>;
}
