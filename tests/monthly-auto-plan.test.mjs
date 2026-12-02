import assert from 'node:assert/strict';
import test from 'node:test';
import {buildMonthlyAutoPlan,normalizeAutoPlanOptions} from '../app/monthly-auto-plan-rules.ts';
import {buildMonthlyPlanMatrix} from '../app/monthly-plan-export.ts';
import {buildEmploymentReport} from '../app/monthly-report.ts';
const people=Array.from({length:12},(_,i)=>({id:`p${i}`,name:`Тестовый Пилот ${i}`,active:true,aircraftTypes:['R44'],monthlyPlanEnabled:true,readinessStatus:'allowed',qualifications:[{operators:['АОН'],aircraftTypes:['R44'],seats:['Командир ВС'],nightAircraftTypes:['R44']}]}));
const fleet=[{id:'b1',type:'R44',number:'RA-04186',operator:'АОН',monthlyPlanEnabled:true},{id:'b2',type:'R44',number:'RA-04359',operator:'АОН',monthlyPlanEnabled:true}];
const make=(ps=people,bs=fleet,shifts=[],manual=[],busy=[],options={},eligible)=>buildMonthlyAutoPlan('2026-12',ps,bs,shifts,manual,busy,options,eligible);

test('all enabled boards have primary and reserve; assignments are deterministic and never duplicate a pilot on the same board',()=>{
 const plan=make();assert.deepEqual(plan,make());assert.equal(plan.vacancies.length,0);assert.equal(plan.assignments.length,31*2*2);
 const used=new Set();for(const a of plan.assignments){const k=a.date+':'+a.aircraft+':'+a.personId;assert.ok(!used.has(k));used.add(k);assert.equal(a.source,'automatic');}
 assert.equal(make(people,[{...fleet[0],monthlyPlanEnabled:false}]).assignments.length,0);
});
test('only matching operator, type and PIC qualifications may be assigned; night is explicit',()=>{
 const variants=people.map((p,i)=>({...p,qualifications:[{...p.qualifications[0],operators:i<3?['КВП']:['АОН'],aircraftTypes:i<6?['R66']:['R44'],seats:i<9?['Пилот-инструктор']:['Командир ВС'],nightAircraftTypes:[]}]}));
 const plan=make(variants,[fleet[0]]);assert.ok(plan.assignments.length>0);assert.ok(plan.assignments.every(a=>['p9','p10','p11'].includes(a.personId)));
 assert.equal(make(variants,[fleet[0]],[],[],[],{night:true}).assignments.length,0);
});
test('vacation, trip, studies, office and other entered occupation exclude candidates',()=>{
 for(const activity of ['trip','vacation','periodic_training','auc_study','office','dayoff']){
  const busy=[{id:'busy',personId:'p0',dateFrom:'2026-12-01',dateTo:'2026-12-31',activity,note:''}];
  assert.ok(make(people,fleet,[],[],busy).assignments.every(a=>a.personId!=='p0'));
 }
});
test('future readiness is evaluated for the assignment date and missing data does not silently allow flying',()=>{
 const calls=[];const plan=make(people,fleet,[],[],[],{},(id,date)=>{calls.push(date);return date>='2026-12-15'?'Истёк документ':null;});
 assert.ok(plan.assignments.every(a=>a.date<'2026-12-15'));assert.ok(calls.includes('2026-12-31'));assert.ok(plan.vacancies.some(v=>v.reason.includes('Истёк документ')));
 assert.equal(make(people.map(p=>({...p,readinessStatus:'undetermined'}))).assignments.length,0);
});
test('facts replace planned crew and busy entries without rewriting stored data; multiple actual crew members are retained',()=>{
 const date='2026-12-02',manual=[{id:'locked',personId:'p0',date,aircraft:'RA-04186',role:'primary'}];
 const shifts=[{id:'actual',personId:'p1',date,activity:'flight',start:'08:00',workMinutes:480,segments:[{aircraft:'RA-04186',dutyStart:'08:00',dutyEnd:'16:00'}]},{id:'linked',personId:'p2',date,activity:'flight',segments:[{aircraft:'RA-04186',dutyStart:'08:00',dutyEnd:'16:00'}]}];
 const busy=[{id:'old',personId:'p1',dateFrom:date,dateTo:date,activity:'vacation',note:'План'}];
 const before=JSON.stringify({manual,shifts,busy});const plan=make(people,fleet,shifts,manual,busy);
 assert.deepEqual(plan.assignments.filter(a=>a.date===date&&a.aircraft==='RA-04186'&&a.role==='primary').map(a=>a.personId),['p1','p2']);
 assert.equal(JSON.stringify({manual,shifts,busy}),before);assert.ok(plan.assignments.filter(a=>a.date===date&&a.aircraft==='RA-04186'&&a.source==='automatic').every(a=>a.personId!=='p1'&&a.personId!=='p2'));
});
test('manual allocations stay pinned, new actual nonflight occupation displaces them',()=>{
 const a={id:'manual',personId:'p0',date:'2026-12-03',aircraft:'RA-04186',role:'reserve'};
 assert.equal(make(people,fleet,[],[a]).assignments.find(x=>x.id==='manual').source,'manual');
 const changed=make(people,fleet,[{personId:'p0',date:a.date,activity:'trip'}],[a]);
 assert.ok(changed.assignments.filter(x=>x.date===a.date).every(x=>x.personId!=='p0'));
});
test('overnight duty, six workdays and two split shifts carry rest restrictions across month boundaries',()=>{
 const person=people[0];
 const run=shifts=>make([person],[fleet[0]],shifts);
 const overnight=run([{personId:person.id,date:'2026-11-30',activity:'flight',segments:[{aircraft:'RA-04186',dutyStart:'22:00',dutyEnd:'06:00'}]}]);
 assert.ok(!overnight.assignments.some(a=>a.date==='2026-12-01'));
 const six=Array.from({length:6},(_,i)=>({id:'s'+i,personId:person.id,date:`2026-11-${25+i}`,activity:'office',start:'08:00',workMinutes:480}));
 const weekly=run(six);assert.ok(!weekly.assignments.some(a=>a.date==='2026-12-01'||a.date==='2026-12-02'));
 const split=run([29,30].map(day=>({id:'s'+day,personId:person.id,date:`2026-11-${day}`,activity:'flight',segments:[{aircraft:'RA-04186',dutyStart:'08:00',dutyEnd:'16:00',splitShift:true,splitGroupId:'g'+day}]})));
 assert.ok(!split.assignments.some(a=>a.date==='2026-12-01'||a.date==='2026-12-02'));
});
test('disabled, archived and explicitly excluded staff are not automatically allocated; vacancies explain shortages',()=>{
 const plan=make(people.map(p=>({...p,monthlyPlanEnabled:false})));assert.equal(plan.assignments.length,0);assert.ok(plan.vacancies.length>0);
 assert.equal(make(people.map(p=>({...p,active:false}))).assignments.length,0);
 assert.equal(make(people,fleet,[],[],[],{enabled:false}).assignments.length,0);
});
test('Excel uses the same derived allocations, labels facts and automatic entries, and respects actual-over-plan occupation',()=>{
 const shifts=[{personId:'p0',date:'2026-12-01',activity:'flight',segments:[{aircraft:'RA-04186',dutyStart:'08:00',dutyEnd:'16:00'}]}];
 const busy=[{id:'old',personId:'p0',dateFrom:'2026-12-01',dateTo:'2026-12-01',activity:'vacation',note:''}];const plan=make(people,fleet,shifts,[],busy);
 const matrix=buildMonthlyPlanMatrix('2026-12',people,shifts,[],busy,fleet,plan);
 assert.match(matrix.rows.find(r=>r.aircraft==='RA-04186'&&r.role==='primary').cells[0],/Факт:/);
 assert.match(matrix.rows.find(r=>r.aircraft==='RA-04359'&&r.role==='primary').cells[0],/Авто:/);
 assert.equal(matrix.rows.find(r=>r.activity==='vacation').cells[0],'');
});
test('factual employment PDF includes real nonflight records and never automatic or planned assignments',()=>{
 const records=['trip','vacation','periodic_training','office','dayoff'].map((activity,i)=>({personId:'p0',date:`2026-12-0${i+1}`,activity,workMinutes:activity==='office'?480:0,segments:[],note:'Факт '+activity}));
 const plan=make();const doc=buildEmploymentReport('2026-12-01','2026-12-07',people,records,'p0',undefined,plan.assignments,[{id:'x',personId:'p0',dateFrom:'2026-12-06',dateTo:'2026-12-07',activity:'trip',note:'Не включать'}]);
 const serialized=JSON.stringify(doc);for(const r of records)assert.ok(serialized.includes(r.note));assert.doesNotMatch(serialized,/RA-04186|RA-04359|Не включать|auto:|Месячный план/);
});

test('planning options validate imported values and retain explicit disablement',()=>{
 assert.deepEqual(normalizeAutoPlanOptions({enabled:false,start:'99:00',workMinutes:Infinity,night:true}),{enabled:false,start:'08:00',workMinutes:480,night:true});
 assert.equal(normalizeAutoPlanOptions({workMinutes:900}).workMinutes,720);
});


test('a small crew may fill several different aircraft on the same date, without being its own reserve',()=>{
 const plan=make(people.slice(0,2));
 const fullDate=plan.assignments.find(a=>plan.assignments.filter(b=>b.date===a.date).length===4)?.date;
 assert.ok(fullDate,'a day with both pilots available should fill four aircraft/role slots');
 const day=plan.assignments.filter(a=>a.date===fullDate);
 assert.equal(new Set(day.map(a=>a.personId)).size,2);
 for(const board of fleet){const slots=day.filter(a=>a.aircraft===board.number);assert.equal(slots.length,2);assert.notEqual(slots[0].personId,slots[1].personId);}
});
test('a factual flight preserves a manual assignment on another aircraft and allows automatic allocations there',()=>{
 const pool=people.slice(0,2), baseline=make(pool);
 const date=baseline.assignments.find(a=>baseline.assignments.filter(b=>b.date===a.date).length===4).date;
 const pilot=pool[0].id;
 const shifts=[{id:'flown',personId:pilot,date,activity:'flight',start:'08:00',workMinutes:480,segments:[{aircraft:'RA-04186',dutyStart:'08:00',dutyEnd:'16:00'}]}];
 const manual=[{id:'other-board',personId:pilot,date,aircraft:'RA-04359',role:'primary'}];
 const plan=make(pool,fleet,shifts,manual);
 assert.equal(plan.assignments.find(a=>a.id==='other-board').source,'manual');
 assert.ok(plan.assignments.some(a=>a.personId===pilot&&a.date===date&&a.source==='actual'));
 const automatic=make(pool,fleet,shifts);
 assert.ok(automatic.assignments.some(a=>a.personId===pilot&&a.date===date&&a.aircraft==='RA-04359'&&a.source==='automatic'));
});
test('multiple aircraft assignments still count as one working day for weekly rest',()=>{
 const pool=people.slice(0,2), one=make(pool,[fleet[0]]), two=make(pool,fleet);
 assert.deepEqual([...two.activities],[...one.activities]);
 for(const p of pool){const oneDays=new Set(one.assignments.filter(a=>a.personId===p.id).map(a=>a.date));const twoDays=new Set(two.assignments.filter(a=>a.personId===p.id).map(a=>a.date));assert.deepEqual(twoDays,oneDays);}
});
test('additional board allocations preserve qualifications and do not bypass entered nonflight occupation',()=>{
 const date='2026-12-02', pilot=people[0];
 const shifts=[{personId:pilot.id,date,activity:'flight',segments:[{aircraft:'RA-04186',dutyStart:'08:00',dutyEnd:'16:00'}]},{personId:pilot.id,date,activity:'trip'}];
 const plan=make(people,fleet,shifts);
 assert.ok(plan.assignments.filter(a=>a.date===date&&a.source==='automatic').every(a=>a.personId!==pilot.id));
 const wrongType=make(people,[fleet[0],{...fleet[1],type:'R66'}]);
 assert.ok(wrongType.assignments.every(a=>a.aircraft!=='RA-04359'));
});
