import assert from "node:assert/strict";
import test from "node:test";
import { crewDutyMinutes, expandLinkedCrewShifts, linkedCrewShiftId } from "../app/crew-rules.ts";

test("time marked as excluded is removed from counted working time", () => {
  assert.equal(crewDutyMinutes([{
    dutyStart: "08:00",
    dutyEnd: "16:00",
    excludedWorkMinutes: 90,
  }]), 390);
});

test("an instructor flight creates one linked commander journal shift without duplicating the stored shift", () => {
  const shifts = [{
    id: "shared",
    personId: "instructor",
    date: "2026-07-19",
    activity: "flight",
    start: "08:00",
    workMinutes: 480,
    segments: [{
      id: "flight",
      seat: "Пилот-инструктор",
      commanderPersonId: "commander",
      dutyStart: "08:00",
      dutyEnd: "16:00",
      flightMinutes: 120,
    }],
  }];
  const expanded = expandLinkedCrewShifts(shifts);

  assert.equal(shifts.length, 1);
  assert.equal(expanded.length, 2);
  assert.equal(expanded[0].personId, "instructor");
  assert.equal(expanded[1].id, linkedCrewShiftId("shared", "commander"));
  assert.equal(expanded[1].personId, "commander");
  assert.equal(expanded[1].segments[0].seat, "КВС");
  assert.equal(expanded[1].workMinutes, 8 * 60);
  assert.equal(expanded[1].linkedSourceShiftId, "shared");
});

test("the same commander receives one linked shift with all assigned segments", () => {
  const expanded = expandLinkedCrewShifts([{
    id: "shared",
    personId: "instructor",
    activity: "flight",
    segments: [
      { id: "one", seat: "Пилот-инструктор", commanderPersonId: "commander", dutyStart: "08:00", dutyEnd: "12:00" },
      { id: "two", seat: "Пилот-инструктор", commanderPersonId: "commander", dutyStart: "13:00", dutyEnd: "17:00" },
    ],
  }]);

  assert.equal(expanded.length, 2);
  assert.equal(expanded[1].segments.length, 2);
  assert.equal(expanded[1].workMinutes, 8 * 60);
});

test("AW139 PIC plus pilot creates two PIC records while the source shift stays single", () => {
  const shifts = [{
    id: "aw139-shared",
    personId: "first-pic",
    activity: "flight",
    segments: [{
      id: "aw139-flight",
      aircraftType: "AW139",
      aircraft: "RA-01697",
      seat: "КВС",
      crewPairing: "pic_pilot",
      commanderPersonId: "second-pilot",
      dutyStart: "09:00",
      dutyEnd: "13:00",
      flightMinutes: 150,
    }],
  }];
  const expanded = expandLinkedCrewShifts(shifts);
  assert.equal(shifts.length, 1);
  assert.equal(expanded.length, 2);
  assert.equal(expanded[0].segments[0].seat, "КВС");
  assert.equal(expanded[1].personId, "second-pilot");
  assert.equal(expanded[1].segments[0].seat, "КВС");
  assert.equal(expanded[1].segments[0].flightMinutes, 150);
  assert.equal(expanded[1].linkedSourceShiftId, "aw139-shared");
});

test("every first/second seat combination creates one source and one linked record with distinct roles", () => {
  for (const seat of ["КВС", "Пилот-инструктор", "Пилот"]) {
    for (const crewSeat of ["КВС", "Пилот-инструктор", "Пилот"]) {
      const shifts = [{ id: "shared", personId: "a", activity: "flight", segments: [
        { id: "f", seat, crewSeat, commanderPersonId: "b", dutyStart: "22:00", dutyEnd: "02:00", flightMinutes: 120, nightMinutes: 60 },
      ] }];
      const expanded = expandLinkedCrewShifts(JSON.parse(JSON.stringify(shifts)));
      assert.equal(expanded.length, 2);
      assert.equal(expanded[0].segments[0].seat, seat);
      assert.equal(expanded[1].segments[0].seat, crewSeat);
      assert.equal(expanded[1].segments[0].flightMinutes, 120);
      assert.equal(expanded[1].segments[0].nightMinutes, 60);
      assert.equal(expanded[1].workMinutes, 240);
      assert.equal(expanded[1].linkedSourceShiftId, "shared");
      assert.equal(expanded[1].segments[0].commanderPersonId, undefined);
      assert.equal(shifts.length, 1);
    }
  }
});

test("crew changes across segments retain distinct seats and one linked record per person; singleton and self link do not expand", () => {
 const source = {id:"x",personId:"a",activity:"flight",segments:[
  {id:"1",seat:"КВС",crewSeat:"Пилот",commanderPersonId:"b",dutyStart:"08:00",dutyEnd:"11:00"},
  {id:"2",seat:"Пилот",crewSeat:"КВС",commanderPersonId:"b",dutyStart:"12:00",dutyEnd:"16:00"},
  {id:"3",seat:"КВС",crewSeat:"КВС",commanderPersonId:"a"},
  {id:"4",seat:"КВС",crewSeat:"КВС"},
 ]};
 const expanded = expandLinkedCrewShifts([source]);
 assert.equal(expanded.length,2);
 assert.deepEqual(expanded[1].segments.map(x=>x.seat),["Пилот","КВС"]);
 assert.equal(expanded[1].workMinutes,420);
});
