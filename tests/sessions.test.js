"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {PREFIX,checkpoint,valid}=require("../prooftrace/web/sessions.js");

function trace(){
  const archive={name:PREFIX+"fixture-1",writes:4,saved:1024,total:1025,bytes:100000,
    resume:{cursor:1024,source:"server-a",prefix:"a".repeat(64)}};
  return {archive,header:{prover:"Example",problem:"雪"},end:{status:"unknown"}};
}
test("session cursor and HTTP token never get ahead of committed events",()=>{
  const r=trace(),a=r.archive;
  const view={at:1024,step:94,id:"late",expanded:true,level:"step",live:true,
    resume:{cursor:1025,source:"server-b",prefix:"b".repeat(64)}};
  const p=checkpoint(r,view);
  assert.equal(p.complete,false);
  assert.equal(p.events,1024);
  assert.equal(p.view.at,1023);
  assert.equal(p.view.id,undefined);
  assert.equal(p.view.step,undefined);
  assert.deepEqual(p.view.resume,a.resume);
  assert.deepEqual(p.resume,a.resume);
  assert(valid(p,a.name));
  a.resume.cursor++;
  assert(valid(p,a.name));
  assert.equal(checkpoint(r,view).resume,null);
  a.saved=a.total;
  const saved=checkpoint(r,view);
  assert(saved.complete);
  assert(valid(structuredClone(saved),a.name));
  assert.equal(saved.view.step,94);
  assert.equal(saved.view.id,"late");
});
test("a corrupt cursor, changed digest or wrong database fails closed",()=>{
  const r=trace(),a=r.archive,view={at:15,level:"formula",expanded:true,id:"first",step:1};
  const p=checkpoint(r,view);
  assert(valid(p,a.name));
  assert(!valid(p,a.name+"x"));
  assert(!valid({...p,version:2},a.name));
  assert(!valid({...p,events:p.events-1},a.name));
  assert(!valid({...p,view:{...view,id:"wrong"}},a.name));
  assert(!valid({...p,resume:{...p.resume,prefix:"f".repeat(64)}},a.name));
  assert(!valid(checkpoint(r,{...view,step:3000}),a.name));
  assert(!valid(checkpoint(r,{...view,source:{}}),a.name));
  a.saved=0;
  assert.equal(checkpoint(r,view),undefined);
});
test("pagehide uses the last resumable packet even after newer pages committed",()=>{
  const r=trace(),a=r.archive;
  r.end=null;
  a.receipt={...a.resume,cursor:1280};
  a.total=1280;a.saved=1200;a.writes=5;a.bytes=110000;
  a.pages=[,,,,{first:1024,count:176,size:10000}];
  const view={id:"late",step:103,at:1199,expanded:true,level:"branch",live:true};
  const p=checkpoint(r,view);
  assert(valid(p,a.name));
  assert.equal(p.events,1024);assert.equal(p.pages,4);assert.equal(p.bytes,100000);
  assert.equal(p.view.at,1023);assert.equal(p.view.id,undefined);
  a.pages[4].first=1020;
  assert.equal(checkpoint(r,view),undefined);
});
