"use client";
export function defaultPlanDisplay(): "day" | "month" {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches ? "day" : "month";
}

function todayDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function shownPlanDate(dates: string[], selected: string) {
  const today = todayDate();
  return dates.includes(selected) ? selected : dates.includes(today) ? today : dates[0] ?? "";
}

export function PlanDisplay({
  mode, onMode, selected, dates, onDate,
}: {
  mode: "month" | "day";
  onMode: (mode: "month" | "day") => void;
  selected: string;
  dates: string[];
  onDate: (date: string) => void;
}) {
  const current = dates.indexOf(selected);
  return <div className="plan-display">
    <div role="group" aria-label="Объём просмотра" className="filter-buttons">
      <button type="button" aria-pressed={mode === "day"} className={mode === "day" ? "active" : ""} onClick={() => onMode("day")}>День</button>
      <button type="button" aria-pressed={mode === "month"} className={mode === "month" ? "active" : ""} onClick={() => onMode("month")}>Месяц</button>
    </div>
    {mode === "day" && <div className="plan-day-controls">
      <button type="button" className="secondary-button" aria-label="Предыдущий день" disabled={current <= 0} onClick={() => onDate(dates[current - 1])}>‹</button>
      <input type="date" aria-label="День плана" min={dates[0]} max={dates.at(-1)} value={selected} onChange={(event) => { if (dates.includes(event.target.value)) onDate(event.target.value); }} />
      <button type="button" className="secondary-button" aria-label="Следующий день" disabled={current < 0 || current >= dates.length - 1} onClick={() => onDate(dates[current + 1])}>›</button>
    </div>}
  </div>;
}
