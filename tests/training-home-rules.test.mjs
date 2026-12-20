import assert from "node:assert/strict";
import test from "node:test";
import { trainingAttention } from "../app/training-home-rules.ts";
const people = [{id:"p",name:"Пилот А",active:true},{id:"inactive",name:"Архив",active:false}];
const defs = [
  {name:"КПК на типе ВС",group:"periodic_training",validityByOperatorMonths:{"КВП":12,"АОН":60}},
  {name:"Тренаж в кабине ВС",group:"flight_training",validityDays:90},
];
const record = (id, patch={}) => ({
  id, personId:"p", category:"Периодическая подготовка", certificationType:"КПК на типе ВС", aircraftType:"AS350",
  organization:"Учебный центр", issuedDate:"2025-12-01", startDate:"", endDate:"2026-12-17", documentType:"",
  grade:"", series:"", number:"", documentAvailable:"", note:"", operator:"КВП", ...patch,
});
test("training attention retains operator contexts; renewals replace old dates within their own context", () => {
  const rows = trainingAttention(people, [
    record("old", {endDate:"2026-12-17"}),
    record("renewed", {issuedDate:"2026-12-15",endDate:"2027-12-15"}),
    record("other-operator", {operator:"АОН",endDate:"2026-12-18"}),
    record("inactive", {personId:"inactive",endDate:"2026-12-10"}),
    record("medical", {category:"Медицинское заключение",certificationType:"ВЛЭК",endDate:"2026-12-10"}),
  ], defs, "2026-12-18");
  assert.deepEqual(rows.map(({record,days}) => [record.id,days]), [["other-operator",0]]);
});
test("mere imported headings and open-ended records do not become review tasks", () => {
  const rows = trainingAttention(people, [
    record("blank",{issuedDate:"",organization:"",endDate:""}),
    record("open",{operator:"АР",note:"Бессрочно",endDate:""}),
    record("missing",{operator:"АОН",endDate:""}),
    record("bad-date",{endDate:"2026-02-31"}),
  ], defs, "2026-12-18");
  assert.deepEqual(rows.map(({record,days}) => [record.id,days]).sort(), [["bad-date",null],["missing",null]]);
});
test("deadline labels use the supplied calendar day rather than the process clock", () => {
  const cert = record("deadline",{endDate:"2026-12-25"});
  assert.equal(trainingAttention(people,[cert],defs,"2026-12-24")[0].days,1);
  assert.equal(trainingAttention(people,[cert],defs,"2026-12-25")[0].days,0);
  assert.equal(trainingAttention(people,[cert],defs,"2026-12-26")[0].days,-1);
});

test("an explicit future start cannot suppress an overdue warning in the same context", () => {
  const inputs = [
    record("old", {endDate:"2026-12-19"}),
    record("renewed", {issuedDate:"2026-12-18",startDate:"2027-01-01",endDate:"2027-12-31"}),
    record("other-operator", {operator:"АОН",endDate:"2026-12-21"}),
  ];
  const rowsOn = (day) => trainingAttention(people,inputs,defs,day).map(({record,days}) => [record.id, days]);
  assert.deepEqual(rowsOn("2026-12-19"), [["old",0],["other-operator",2]]);
  assert.deepEqual(rowsOn("2026-12-20"), [["old",-1],["other-operator",1]]);
  assert.deepEqual(rowsOn("2026-12-31"), [["old",-12],["other-operator",-10]]);
  assert.deepEqual(rowsOn("2027-01-01"), [["other-operator",-11]]);
});

test("future-only training is not shown as a currently tracked deadline", () => {
  const upcoming = record("future", {startDate:"2026-12-25",endDate:"2027-01-01"});
  assert.deepEqual(trainingAttention(people,[upcoming],defs,"2026-12-20"),[]);
  assert.equal(trainingAttention(people,[upcoming],defs,"2026-12-25")[0].days,7);
});
