"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const E=require("../prooftrace/web/evolution.js");
const {Storage,Flow,Successors}=require("../prooftrace/web/stream.js");

function graph(header={}){
  const s=new Storage();
  const r={header:{mode:"search",...header},nodes:new Map(),order:[],choices:[],children:new Successors(s),edgeCount:0};
  r.flow=new Flow(r);
  let pos=0;
  function add(id,...parents){
    const {node}=s.node(r,{type:"node",rule:"rule",role:parents.length?"derived":"input",parents,id,formula:"p"},++pos);
    r.nodes.set(id,node);r.order.push(node);r.children.append(node);r.edgeCount=node.edges;
    if(r.flow&&!r.flow.append(node))r.flow=null;
  }
  function pick(id,forced=false){
    const row={type:"select",step:r.choices.length+1,id,forced,pos:++pos},node=r.nodes.get(id);
    r.choices.push(row);r.flow?.select(node,pos);E.record(r,row,node);
  }
  return {r,add,pick};
}
test("growth separates leaves from cited nodes, with repeat selections and joins",()=>{
  const {r,add,pick}=graph();
  add("p");add("q");pick("q");add("d","p","q");pick("p",true);
  add("e","q");pick("q");add("tail","e");
  assert.deepEqual(E.point(r,1),{index:1,nodes:2,tips:2,extended:0,edges:0});
  assert.deepEqual(E.point(r,2),{index:2,nodes:3,tips:1,extended:2,edges:2});
  assert.equal(E.point(r,3).tips,2);
  assert.equal(E.point(r,3).nodes,4);
  assert.deepEqual(E.landmarks(r,1),[]);
  assert.deepEqual(E.landmarks(r,2).map(p=>p.index),[2,2,2]);
  assert.equal(E.landmarks(r,3).at(-1).value,2);
  assert.equal(E.landmarks(r,2).at(-1).value,1);
});
test("separate graphs, late parents and proof files do not imply chronology",()=>{
  for(const opts of [{mode:"proof"},{"x-order":"separate"}]){
    const {r,add,pick}=graph(opts);
    add("α");pick("α");assert.equal(E.point(r,1),null);
  }
  const {r,add,pick}=graph();
  add("x");pick("x");add("e","y");add("y");pick("y");
  assert.equal(E.point(r,2),null);
  assert.equal(E.point(r,1).tips,1);
});
test("old landmarks stay exact across pages, without reading selection IDs",()=>{
  const {r,add,pick}=graph();
  add("x");
  for(let i=1;i<=11000;i++)pick("x",i===279);
  for(const row of r.choices)Object.defineProperty(row,"id",{get(){throw Error("cold payload");}});
  for(const n of [2,255,256,257,4196,11000]){
    const marks=E.landmarks(r,n),points=E.sample(r,1,n,64);
    assert.equal(marks.at(-1).value,n-1);
    assert.equal(marks.length,n>=279?2:1);
    assert.equal(points.at(-1).index,n);
    assert.ok(points.length<=64);
  }
});
test("decision extensions require a matching queue and a history bounded by this choice",()=>{
  const row={id:"β",step:4,queue:{rank:3,name:"open",size:12}};
  const d={other:"α",queues:[{name:"open",rank:3,other_rank:1}],entered:2,
    keys:[{name:"cost",direction:"asc",value:1,other:1},{name:"size",direction:"desc",value:2,other:4}],
    history:[{step:2,rank:5,size:9},{step:4,rank:3,size:12}]};
  assert.equal(E.decision(row,d).history.length,2);
  assert.equal(E.decision(row,d).distinguish.name,"size");
  assert.equal(E.decision(row,{...d,keys:undefined}).distinguish,null);
  assert.equal(E.decision(row,{...d,entered:5}).entered,null);
  assert.equal(E.decision(row,{...d,history:[...d.history,{step:6,rank:2,size:3}]}).history.length,0);
  assert.equal(E.decision(row,{...d,queues:[{name:"open",rank:2}]}),null);
  assert.equal(E.decision(row,{queues:[null,false,2]}),null);
});
