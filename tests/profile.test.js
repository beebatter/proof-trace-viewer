// Only synthetic records. No example titles, solver signatures or predefined highlights.
"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const {analyze}=require("../prooftrace/web/atlas.js");
const {profile,order,bins,recommendedChoice,recommendation,groupFor,count,prefix,hasMetric}=require("../prooftrace/web/profile.js");

const node=(id,parents=[],extra={})=>({type:"node",id,parents,formula:"inert("+id+")",
  role:parents.length?"derived":"input",rule:parents.length?"infer":"input",...extra});
const pick=(id,extra={})=>({type:"select",id,...extra});

// The same ordered indexes used by viewer.ingest, with the real layer analysis.
function make(events,{header={},end={status:"timeout"},broken=false}={}) {
  const start={type:"start",schema:"prooftrace/v1",prover:"test",problem:"opaque",
    mode:"search",selection:"decision",...header};
  const r={header:start,log:[start],order:[],inputs:[],inferences:[],nodes:new Map(),
    byId:new Map(),children:new Map(),choices:[],broken};
  for(const entry of events) {
    const e={...entry,pos:r.log.length};
    r.log.push(e);
    if(e.type==="node") {
      assert(!r.nodes.has(e.id));
      e.ordinal=r.order.length;
      e.parents=[...new Set(e.parents)];
      r.nodes.set(e.id,e);r.order.push(e);
      (e.role==="goal"||e.role==="input"?r.inputs:r.inferences).push(e);
      for(const parent of e.parents) {
        if(!r.children.has(parent)) r.children.set(parent,[]);
        r.children.get(parent).push(e);
      }
    } else {
      assert(r.nodes.has(e.id));
      e.step=r.choices.length+1;
      r.choices.push(e);
      if(!r.byId.has(e.id)) r.byId.set(e.id,[]);
      r.byId.get(e.id).push(e);
    }
  }
  if(end) {
    r.end={type:"finish",...end};
    r.log.push(r.end);
    r.analysis=analyze(r);
    if(!r.analysis.missing && end.root && ["unsatisfiable","proved"].includes(end.status)) {
      r.used=new Set([end.root]);
      for(const id of r.used) for(const p of r.nodes.get(id).parents) r.used.add(p);
    }
  }
  return r;
}
const pivot=(d,k)=>d.pivots.find(p=>p.kind===k);
const sum=(list,key)=>list.reduce((n,v)=>n+v[key],0);

test("selection intervals partition nodes including the final tail, independent of IDs and formulas",()=>{
  for(const [a,b,c,d] of [["a","b","c","d"],["d","c","b","a"],["__proto__","λ","constructor","0"]]) {
    const r=make([node(a),node(b),pick(a),node(c,[a]),node(d,[a]),pick(b),
      pick(d),pick(c),node("extra",[c]),node("goal",[],{role:"goal"})]);
    const x=profile(r);
    assert.equal(x.mode,"sequence");
    assert.equal(x.initial,2);
    assert.deepEqual(x.rows.map(v=>[v.id,v.newNodes,v.newInferences]),
      [[a,2,2],[b,0,0],[d,0,0],[c,2,1]]);
    assert.equal(x.initial+sum(x.rows,"newNodes"),x.nodes);
    assert.deepEqual(x.groups,[{id:a,index:1,observed:2,total:2,firstGap:1,
      members:[{id:d,step:3},{id:c,step:4}]}]);
    assert.equal(recommendation(r),d);
    assert.strictEqual(recommendedChoice(r),r.choices[2]);
    assert.equal(pivot(x,"peak").value,2);
    assert.equal(pivot(x,"peak").id,a);
    assert.equal(pivot(x,"gap").id,c);
    assert.equal(pivot(x,"gap").value,2);
    assert.strictEqual(profile(r),x);
  }
});

test("only registered children citing the selected parent enter a group, returns count distinct children",()=>{
  const r=make([node("a"),node("b"),node("c"),node("pre",["a"]),pick("a"),
    node("x",["a"]),node("y",["a","b"]),node("unrelated",["c"]),pick("b"),
    node("m",["b"]),node("n",["b"]),pick("c"),node("p",["c"]),node("q",["c"]),
    pick("y"),pick("m"),pick("m"),pick("x"),pick("pre")]);
  const x=profile(r);
  assert.equal(x.groups.length,3);
  assert.deepEqual(x.groups.map(g=>[g.id,g.firstGap,g.total,g.observed]),
    [["a",2,2,2],["b",2,2,1],["c",null,2,0]]);
  assert.deepEqual(pivot(x,"partial").group.members,[{id:"m",step:5},{id:"n",step:null}]);
  assert.equal(pivot(x,"revisited").id,"a");
  assert.equal(pivot(x,"unseen").id,"c");
  assert.equal(pivot(x,"join").id,"y");
  assert.equal(x.rows[0].newInferences,3);
  assert.deepEqual(x.rows.slice(4,6).map(v=>v.gap),[2,3]);
});

test("return cohorts rank independently, complete returns precede a longer partial wait",()=>{
  const base=[node("a"),node("b"),pick("a"),node("x",["a"]),node("y",["a"])];
  assert.equal(recommendation(make(base)),undefined);
  assert.equal(recommendation(make([...base,pick("x")])), "x");
  const r=make([...base,pick("x"),pick("y"),pick("b"),node("p",["b"]),node("q",["b"]),
    pick("x"),pick("y"),pick("q")]);
  assert.equal(pivot(profile(r),"revisited").value,0);
  assert.equal(pivot(profile(r),"partial").value,2);
  assert.equal(recommendation(r),"x");
  assert.strictEqual(recommendedChoice(r),r.choices[1]);
});

test("recommendations preserve the exact intervention event for a repeated ID",()=>{
  const events=[node("k"),pick("k"),pick("k",{forced:true,formula:"updated",queue:{rank:3}}),
    pick("k",{forced:true,formula:"later"})];
  const r=make(events);
  assert.strictEqual(recommendedChoice(r),r.choices[1]);
  assert.equal(recommendation(r),"k");
  for(const options of [{end:null},{broken:true},{end:{status:"proved",root:"k"}}])
    assert.equal(recommendedChoice(make(events,options)),undefined);
  assert.equal(recommendedChoice(make([node("k"),pick("k")])),undefined);
});

test("nested forks follow the selected step unless switching siblings explicitly",()=>{
  const r=make([node("a"),pick("a"),node("b",["a"]),node("c",["a"]),
    pick("b"),node("x",["b"]),node("y",["b"]),
    pick("b"),node("p",["b"]),node("q",["b"]),pick("b")]);
  const data=profile(r);
  const [upstream,first,second]=[1,2,3].map(i=>data.groups.find(g=>g.index===i));
  assert.equal(data.groups.length,3);
  assert.strictEqual(groupFor(data,"b",2),first);
  assert.strictEqual(groupFor(data,"b",3,2),second);
  assert.strictEqual(groupFor(data,"b",4),upstream);
  assert.strictEqual(groupFor(data,"b",2,1),upstream);
  assert.strictEqual(groupFor(data,"c",undefined,2),upstream);
  assert.strictEqual(groupFor(data,"p"),second);
  assert.equal(groupFor(data,"unknown",1,1),undefined);
  assert.equal(groupFor(null,"b",2),undefined);
  const partial=profile(r,r.choices[1].pos);
  assert.strictEqual(groupFor(partial,"b",2),partial.groups[0]);
  assert.deepEqual(partial.groups[0],upstream);
});

test("every prefix agrees with a live feed stopped there, even after the final result was cached",()=>{
  const events=[node("a"),node("b"),pick("a"),node("x",["a"]),node("y",["a"]),
    pick("b"),pick("x"),pick("y",{forced:true}),node("end",["y","x"])];
  const full=make(events,{end:{status:"proved",root:"end"}});
  const done=profile(full);
  assert(done.final && done.certified);
  assert.equal(recommendation(full),undefined);
  for(let i=0;i<=events.length;i++) {
    const x=profile(full,i), live=profile(make(events.slice(0,i),{end:null}));
    assert.deepEqual(x,live);
    assert(!x.final && !x.certified);
    assert.equal(x.initial+sum(x.rows,"newNodes"),x.nodes);
    assert.equal(count(full.choices,i),x.rows.length);
    if(i<8) assert.equal(pivot(x,"forced"),undefined);
  }
  assert.equal(profile(full,5).groups[0].firstGap,null);
  assert.equal(profile(full,7).groups[0].observed,1);
  assert.equal(profile(full,8).groups[0].observed,2);
  assert.equal(profile(full,3).rows[0].newNodes,0);
  assert.equal(profile(full,4).rows[0].newNodes,1);
});

test("queue ties and intervention priority use first observations. Missing clocks stay missing",()=>{
  const e=[node("t",[],{at_ms:11}),node("u"),pick("t",{queue:{size:5}}),
    pick("u",{forced:true,queue:{size:5},at_ms:13}),pick("t",{forced:true,at_ms:15.12345}),
    pick("t",{at_ms:8})];
  const r=make(e),x=profile(r);
  assert.equal(x.pivots[0].kind,"forced");
  assert.equal(x.pivots[0].index,2);
  assert.equal(recommendation(r),"u");
  assert.equal(pivot(x,"queue").index,1);
  assert.deepEqual(x.rows.map(z=>z.elapsed_ms),[undefined,undefined,4.123,undefined]);
  assert.equal(x.rows[0].at_ms,undefined);
  assert.equal(recommendation(make(e,{end:null})),undefined);
  assert.equal(recommendation(make(e,{broken:true})),undefined);
});

test("a graph plus an un-interleaved choice list cannot produce synthetic delays or growth",()=>{
  const r=make([node("a",[],{at_ms:0}),node("b",["a"]),node("c",["a"]),
    pick("a",{at_ms:25}),pick("b"),pick("c")],{header:{"x-order":"separate"}});
  const x=profile(r);
  assert.equal(order(r),"separate");
  assert.equal(x.choices,3);
  assert.equal(x.groups.length,0);
  for(const row of x.rows) for(const k of ["after","gap","elapsed_ms","newNodes","newInferences"])
    assert.equal(row[k],undefined);
  for(const k of ["gap","peak","revisited","partial","unseen"]) assert.equal(pivot(x,k),undefined);
  assert.equal(recommendation(r),undefined);
});

test("proof-only layers use dependencies, not file order, and have no selection metrics",()=>{
  const header={mode:"proof",selection:"none"};
  const r=make([node("result",["x","y"]),node("unrelated"),node("x",["a"]),
    node("y",["a"]),node("a")],{header,end:{status:"proved",root:"result"}});
  const d=profile(r);
  assert.equal(order(r),"layers");
  assert.equal(d.choices,0);
  assert.deepEqual(d.rows.map(row=>[row.id,row.width,row.support,row.joins]),
    [["a",2,1,0],["x",2,2,0],["result",1,1,1]]);
  assert.equal(pivot(d,"widest").index,1);
  assert.equal(pivot(d,"fork").id,"a");
  assert.equal(pivot(d,"join").id,"result");
  assert.equal(pivot(d,"root").value,4);
  assert.deepEqual(profile(r,2).rows,[]);
  assert.deepEqual(profile(r,2).pivots,[]);
  const unresolved=make([node("r",["missing"])],{header,end:{status:"proved",root:"r"}});
  assert.equal(pivot(profile(unresolved),"root"),undefined);
  assert.equal(profile(unresolved).rows[0].support,undefined);
  assert.equal(order(make([node("a")])),"layers");
});

test("empty graphs, before any events and after finish, keep no phantom pivot",()=>{
  for(const r of [make([]),make([],{end:null}),make([],{header:{mode:"proof",selection:"none"}})]) {
    const p=profile(r);
    assert.equal(p.nodes,0);
    assert.deepEqual(p.rows,[]);
    assert.deepEqual(p.groups,[]);
    assert.deepEqual(p.pivots,[]);
    assert.equal(recommendation(r),undefined);
  }
  assert.equal(count([],0),0);
  assert.deepEqual(bins([],"gap"),[]);
});

test("bins preserve sparse peaks, zeroes, ties, and inclusive edges without duplication",()=>{
  const rows=Array.from({length:139},(_,i)=>({value:i%13===0?null:i%7}));
  rows[96].value=100;
  for(const [lo,hi,limit] of [[1,139,64],[2,138,6],[1,139,1],[4,4,32],[5,25,7],[1,139,200]]) {
    const bs=bins(rows,"value",lo,hi,limit);
    const expected=Array.from({length:hi-lo+1},(_,i)=>lo+i);
    assert.deepEqual(bs.flatMap(b=>Array.from({length:b.to-b.from+1},(_,i)=>b.from+i)),expected);
    assert.equal(bs.length,Math.min(hi-lo+1,limit));
    assert.equal(sum(bs,"total"),sum(rows.slice(lo-1,hi),"value"));
    for(const b of bs) {
      const valid=expected.filter(i=>i>=b.from&&i<=b.to&&Number.isFinite(rows[i-1].value));
      assert.equal(b.samples,valid.length);
      assert.equal(b.peak,valid.length?Math.max(...valid.map(i=>rows[i-1].value)):null);
      if(valid.length) assert.equal(b.index,valid.find(i=>rows[i-1].value===b.peak));
    }
  }
  const q=bins([{}, {queue:{size:4}}, {queue:{size:4}}],"size",0,10,2);
  assert.deepEqual(q,[{from:1,to:1,index:1,peak:null,total:0,samples:0},
    {from:2,to:3,index:2,peak:4,total:8,samples:2}]);
});

test("the live cursor reuses closed rows but reopens the exact visible interval on rewind",()=>{
  const events=[node("a",[],{at_ms:2}),pick("a"),node("b",["a"]),node("input"),
    pick("b",{queue:{size:8}}),node("c",["b"]),pick("a",{at_ms:5}),node("d",["a"])];
  for(const header of [{},{"x-order":"separate"}]) {
    const r=make(events,{header});
    const rows=prefix(r,5).rows,first=rows[0];
    for(const pos of [6,7,8,9,4,2,1,0,5,3,8,7,9]) {
      const view=prefix(r,pos);
      assert.strictEqual(view.rows,rows);
      if(pos>=5)assert.strictEqual(rows[0],first);
      const reference=profile(make(events.slice(0,pos),{header,end:null}));
      assert.deepEqual(rows,reference.rows);
      assert.equal(view.nodes,reference.nodes);
      for(const k of ["gap","elapsed_ms","size","newInferences","parents"]) {
        assert.equal(hasMetric(rows,k),reference.rows.some(row=>Number.isFinite(k==="size"?row.queue?.size:row[k])));
      }
    }
    const final=profile(r);
    assert.strictEqual(final.rows[0],first);
    prefix(r,2);
    assert.equal(final.rows.length,3);
    assert.deepEqual(final.rows,profile(make(events,{header})).rows);
  }
});

test("block summaries match raw rows across moving bin edges, missing values, ties and open tails",()=>{
  const events=[node("a")];
  for(let i=1;i<=4097;i++) {
    events.push(pick("a",i%3?{}:{queue:{size:i%11+1}}));
    if(i%16===0)events.push(node(String(i),["a"]));
  }
  const r=make(events);
  for(const [n,delta] of [[4096,0],[4096,1],[4097,0],[1024,0],[1024,1],[2048,0],[4097,0]]) {
    const rows=prefix(r,r.choices[n-1].pos+delta).rows;
    const raw=rows.slice();
    for(const key of ["size","gap","newInferences","elapsed_ms"]) {
      for(const [lo,hi,limit] of [[1,n,1],[7,n-3,6],[1,n,96],[126,517,3]]) {
        assert.deepEqual(bins(rows,key,lo,hi,limit),bins(raw,key,lo,hi,limit));
      }
    }
    if(n%16===0)assert.equal(rows[n-1].newInferences,delta);
  }
});

test("unchanged blocks and absent metrics do not scan the history on each repaint",()=>{
  const r=make([node("a"),...Array.from({length:8193},()=>pick("a"))],{end:null});
  const rows=prefix(r,r.log.length-1).rows;
  let reads=0;
  for(const row of rows) {
    const gap=row.gap;
    Object.defineProperty(row,"gap",{get(){reads++;return gap;}});
    Object.defineProperty(row,"queue",{get(){reads++;}});
  }
  const expected=bins(rows,"gap",1,rows.length,1);
  assert(!hasMetric(rows,"size"));
  reads=0;
  assert.deepEqual(bins(rows,"gap",1,rows.length,1),expected);
  assert(!hasMetric(rows,"size"));
  assert(reads<rows.length/4,"sealed history was read again");
});

test("large final graphs defer fork and layer analysis, keep live rows and support explicit computation",()=>{
  const inputs=Array.from({length:32769},(_,i)=>node(String(i)));
  const r=make([...inputs,pick("0"),node("x",["0"]),node("y",["0"]),pick("x")]);
  const live=prefix(r,r.log.length-2);
  const fast=profile(r);
  assert(fast.final&&fast.deferred);
  assert.strictEqual(fast.rows,live.rows);
  assert.equal(fast.rows[0].newNodes,2);
  assert.equal(fast.rows[1].newNodes,0);
  assert.equal(fast.groups.length,0);
  assert.equal(recommendedChoice(r),undefined);
  assert.equal(prefix(r,1).rows.length,0);
  assert.equal(fast.rows.length,2);
  assert.strictEqual(profile(r),fast);
  const full=profile(r,r.log.length-1,{full:true});
  assert(!full.deferred);
  assert.deepEqual(full.rows,fast.rows);
  assert.equal(full.groups.length,1);
  assert.strictEqual(profile(r),full);
  assert.strictEqual(recommendedChoice(r),r.choices[1]);
  const proof=make(inputs,{header:{mode:"proof",selection:"none"}});
  const initial=profile(proof);
  assert(initial.deferred);
  assert.deepEqual(initial.rows,[]);
  assert.equal(profile(proof,proof.log.length-1,{full:true}).rows[0].width,inputs.length);
});
