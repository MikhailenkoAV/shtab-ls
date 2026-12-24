import assert from "node:assert/strict";
import test from "node:test";
import { buildFlightTaskOcr, sumFlightTaskLegs } from "../app/flight-task-import-rules.ts";

const people = [{
  id: "elnikov",
  name: "Ельников Егор Евгеньевич",
  position: "Командир ВС",
  aircraftTypes: ["R44", "R66"],
  qualifications: [{ aircraftTypes: ["R44"], seats: ["Командир ВС"] }],
  active: true,
}];

test("flight task OCR draft maps the sample R44 report to a confirmed shift", () => {
  const result = buildFlightTaskOcr({
    fileName: "23.08 р44 04186.pdf",
    page1: `ЗАДАНИЕ НА ПОЛЕТ № 5509
№ рейса/бортовой номер ВС: RA04186
Тип ВС: Robinson 44
Командир ВС: Ельников Егор Евгеньевич
Дата вылета: 23.08.2026
Цель полета: КВП`,
    page2: `ОТЧЕТ О РЕЙСЕ
23.08.26 ИП 540 - ИП 540 7.10 7.12 7.24 7.25 0.12 0.03 0.15 1
23.08.26 ИП 540 - ИП 540 8.00 8.02 8.14 8.15 0.12 0.03 0.15 1
23.08.26 ИП 540 - ИП 540 9.00 9.02 9.26 9.27 0.24 0.03 0.27 1
23.08.26 ИП 540 - ИП 540 13.00 13.02 13.26 13.27 0.24 0.03 0.27 1
23.08.26 ИП 540 - ИП 540 14.00 14.02 14.14 14.15 0.12 0.03 0.15 1
Продолжительность полетной смены
23.08.2026 6.00 14.45 8.45 1.00 1.39 5.26 0.10 0.30
Налет экипажа
Ельников Е.Е. R44 1.39 - - 5 -`,
  }, people);

  assert.equal(result.draft.personId, "elnikov");
  assert.equal(result.draft.date, "2026-08-23");
  assert.equal(result.draft.dutyStart, "06:00");
  assert.equal(result.draft.dutyEnd, "14:45");
  assert.equal(result.draft.aircraftType, "R44");
  assert.equal(result.draft.aircraft, "RA-04186");
  assert.equal(result.draft.purpose, "КВП");
  assert.equal(result.draft.legs.length, 5);
  assert.deepEqual(sumFlightTaskLegs(result.draft.legs), {
    flightMinutes: 99,
    nightMinutes: 0,
    dayLandings: 5,
    nightLandings: 0,
  });
});

import { buildFlightTaskShift } from "../app/flight-task-import-rules.ts";
import { mergeImportedWorkTime } from "../app/work-time-import-rules.ts";
import { expandLinkedCrewShifts } from "../app/crew-rules.ts";
import { buildFlightBook } from "../app/flight-book-rules.ts";
import { buildCumulativeWorkbookModel } from "../app/cumulative-flight-report.ts";

const second = {
  id: "second", name: "Тестовый Пилот Петрович", active: true, position: "Пилот",
  aircraftTypes: ["R44"], qualifications: [{ aircraftTypes: ["R44"], seats: ["КВС", "Пилот-инструктор", "Пилот"] }],
};
const reviewedDraft = {
  personId: "elnikov", personText: "", date: "2026-12-24", dutyStart: "08:00", dutyEnd: "12:00",
  aircraftType: "R44", aircraft: "RA-04186", purpose: "АОН", seat: "КВС", commanderPersonId: "second", crewSeat: "Пилот",
  legs: [{ id: "flight", flightMinutes: 60, nightMinutes: 0, dayLandings: 1, nightLandings: 0 }], note: "",
};
test("PDF import preserves two independently selected roles through the journal and reports without doubling the aircraft", () => {
  for (const seat of ["КВС", "Пилот-инструктор", "Пилот"]) {
    for (const crewSeat of ["КВС", "Пилот-инструктор", "Пилот"]) {
      const staff = [...people, second];
      const imported = buildFlightTaskShift({ ...reviewedDraft, seat, crewSeat }, staff);
      const merged = mergeImportedWorkTime([], [imported]);
      assert.equal(merged.shifts.length, 1);
      const expanded = expandLinkedCrewShifts(JSON.parse(JSON.stringify(merged.shifts)));
      assert.equal(expanded.length, 2);
      assert.equal(expanded[0].segments[0].seat, seat);
      assert.equal(expanded[1].segments[0].seat, crewSeat);
      for (const shift of expanded) {
        assert.equal(shift.workMinutes, 240);
        const book = buildFlightBook(shift.personId, expanded, [], ["R44"]);
        assert.equal(book.total.totalMinutes, 60);
        const role = shift.segments[0].seat;
        assert.equal(book.total[role === "КВС" ? "picMinutes" : role === "Пилот-инструктор" ? "instructorMinutes" : "secondPilotMinutes"], 60);
      }
      const report = buildCumulativeWorkbookModel("2026-12-24", staff, expanded, { aircraft: [], pilots: [] });
      assert.equal(report.aircraftGroups[0].rows.at(-1).minutes, 60);
      assert.equal(mergeImportedWorkTime(merged.shifts, [imported]).duplicateRows, 1);
    }
  }
});

test("PDF import disallows self-link, inactive or unqualified crew and still supports one-person records", () => {
  const staff = [...people, second];
  assert.throws(() => buildFlightTaskShift({ ...reviewedDraft, commanderPersonId: "elnikov" }, staff), /Второй член/);
  assert.throws(() => buildFlightTaskShift(reviewedDraft, [...people, { ...second, active: false }]), /Второй член/);
  assert.throws(() => buildFlightTaskShift(reviewedDraft, [...people, { ...second, qualifications: [] }]), /Второй член/);
  const single = buildFlightTaskShift({ ...reviewedDraft, commanderPersonId: undefined }, staff);
  assert.equal(expandLinkedCrewShifts([single]).length, 1);
  assert.equal(single.segments[0].crewSeat, undefined);
  assert.throws(() => buildFlightTaskShift({ ...reviewedDraft, aircraftType: "AW139", aircraft: "RA-01697", commanderPersonId: undefined }, staff), /RA-01697/);
});
