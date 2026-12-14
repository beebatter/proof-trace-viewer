"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {read}=require("../prooftrace/web/sem_board.js");
const {body}=require("../prooftrace/web/turns.js");

// Synthetic states. The diagram must not depend on solver, title or IDs.
const names=["bb","v1","v2","v3","v4","h","s1","s2","s3","s4","e1","e2"];
const nat=n=>"s(".repeat(n)+"o"+")".repeat(n);
function state(map={}) {
  return "state("+names.map((k,i)=>map[k]?k+"("+map[k].map(v=>typeof v==="number"?nat(v):v).join(",")+")":"P"+i).join(",")+")";
}
const board={bb:[0,1],v1:[0,3],v2:[0,0],v3:[2,3],v4:[2,0],h:[2,1],s1:[3,2],s2:[3,1],s3:[4,2],s4:[4,1],e1:[4,3],e2:[4,0]};
function draw(result) {
  const calls=[];
  const g={};
  for(const name of ["rect","line","circle","arrow","text"]) {
    g[name]=(...args)=>{
      const [x,y,c,d]=args;
      const point=(a,b)=>assert.ok(Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&a<=720&&b>=0&&b<=240,name+" "+args.join(" "));
      point(x,y);
      if(name==="line"||name==="arrow") point(c,d);
      if(name==="rect") {assert.ok(c>=0&&d>=0);point(x+c,y+d);}
      if(name==="arrow") assert.equal(y,d,"board comparison arrows must be horizontal");
      if(name==="text") assert.ok(typeof c==="string"&&d>0);
      calls.push({name,args});
    };
  }
  result.draw(g);
  return calls;
}

// Physical shapes in these unit cases come from the producer.
const explicit={predicate:"state",rows:5,cols:4,pieces:[
  {id:"bb",w:2,h:2},...names.slice(1,5).map(id=>({id,h:2})),{id:"h",w:2},
  ...names.slice(6,10).map(id=>({id})),{id:"e1",hole:true},{id:"e2",hole:true}
]};
const declared=record=>read({...record,profile:explicit});

test("ground states draw every block, and compare direct positive premises",()=>{
  const now=state(board);
  const m=declared({body:now});
  assert.deepEqual(m.flags,["position","ground"]);
  const text=draw(m).filter(e=>e.name==="text").map(e=>e.args[2]);
  for(const id of names) assert.ok(text.includes(id));
  const after=state({...board,s3:board.e1,e1:board.s3});
  const delta=declared({body:after,parents:[{body:now}],en:true});
  assert.match(delta.title,/s3 right 1/);
  assert.equal(draw(delta).filter(e=>e.name==="arrow").length,1);
  const swap=declared({body:state({...board,e1:board.e2,e2:board.e1}),parents:[{body:now}]});
  assert.ok(swap.flags.includes("swap"));
});

test("typed negative units remain exclusions, never a played move",()=>{
  const pattern=state({v3:[1,2]});
  const formula=body("tcf(z,plain, ![P0:$i,P1:$i]: (~ "+pattern+"),file('example',n)).");
  const m=declared({body:formula,node:{role:"goal"}});
  assert.deepEqual(m.flags,["goal","symbolic"]);
  assert.match(m.title,/第 2 行第 3 列/);
  assert.match(m.explain,/否定句/);
  draw(m);
});

test("rule direction comes from signs, with no title or step lookup",()=>{
  const a=state({s1:["R","C"],e1:["R","s(C)"]});
  const b=state({s1:["R","s(C)"],e1:["R","C"]});
  for(const f of [b+" | ~"+a,"(~("+a+") | "+b+")",a+" => "+b]) {
    const m=declared({body:f});
    assert.deepEqual(m.flags,["rule","symbolic"]);
    assert.match(m.title,/右移/);
    draw(m);
  }
  const x=state({e1:["A","B"],e2:["C","D"]});
  const y=state({e1:["C","D"],e2:["A","B"]});
  const swap=declared({body:"~"+x+"|"+y,en:true});
  assert.ok(swap.flags.includes("swap"));
  draw(swap);
});

test("shared variable offsets imply a collision, unrelated bases do not",()=>{
  const from=state({h:["R","C"],s2:["R","s(C)"]});
  const to=state({h:["R","s(C)"],s2:["s(R)","s(C)"]});
  const m=declared({body:"~"+from+" | "+to});
  for(const flag of ["rule","conflict","overlap","compound"]) assert.ok(m.flags.includes(flag));
  assert.match(m.title,/h.*s2/);
  assert.ok(draw(m).some(e=>e.args.includes("#fce2df")));
  const independent=declared({body:"~"+state({h:["R","C"],s2:["A","s(C)"]})});
  assert.ok(!independent.flags.includes("conflict"));
  draw(independent);
  const blank=declared({body:"~"+state({h:[1,1],e1:[1,2]})});
  assert.ok(blank.flags.includes("hole-conflict"));
  assert.ok(!blank.flags.includes("overlap"));
  draw(blank);
});

test("bounds, distinct frame groups and malformed terms are conservative",()=>{
  const outside=declared({body:"~"+state({v3:[4,1]})});
  assert.ok(outside.flags.includes("bounds"));
  draw(outside);
  const groups=declared({body:"~"+state({v2:["A","B"],v3:["C","D"],e2:[2,1]})});
  assert.match(groups.basis,/最多展示两组/);
  draw(groups);
  const x=state({h:[0,1]});
  for(const f of ["",state(),x+" trailing",x+"|"+x,"~"+x+"|~"+x,"~"+x+"| ![P0]: "+x,"? [P0]: "+x,
     "state(a,b)",x.replace("h(","v1("),x.replace("h(","h(something,"),
     "(".repeat(500)+x+")".repeat(500)]) assert.equal(declared({body:f}),null);
});

const {matches}=require("../prooftrace/web/sem_board.js");
const layout={predicate:"arrange",rows:2,cols:4,successor:"inc",zero:"base",integers:true,
  pieces:[{id:"space",hole:true},{id:"rod",w:2},{id:"token"},{id:"corner",cells:[[0,0],[1,0],[1,1]]}]};
const start="arrange(space(1,2),rod(0,1),token(1,3),corner(0,0))";
const next="arrange(space(1,3),rod(0,1),token(1,2),corner(0,0))";

test("a declared asymmetric layout uses its own dimensions, not the names of pieces",()=>{
  for(const en of [false,true]) {
    const m=read({body:next,profile:layout,parents:[{body:start}],en});
    assert.match(m.title,/token (left 1|左移 1 格)/);
    assert.match(m.basis,/x-board/);
    assert.match(m.basis,/arrange\/4/);
    assert.deepEqual(m.flags,["position","ground"]);
    draw(m);
  }
  const alone=read({body:start,profile:layout});
  assert.match(alone.title,/3 块棋子和 1 个空位/);
  assert.doesNotMatch(alone.title,/填满/);
  assert.ok(matches(start,layout));
  assert.equal(read({body:start}),null);
  assert.equal(read({body:state(board),profile:layout}),null);
  assert.equal(read({body:state(board)}),null);
  assert.equal(read({body:start,profile:{...layout,integers:false}}),null);
  assert.equal(read({body:start.replace("token(1,3)","token(1,-1)"),profile:layout}),null);
  const sym="arrange(space(inc(Row),Column),Block,token(inc(Row),inc(Column)),Other)";
  const dst="arrange(space(inc(Row),inc(Column)),Block,token(inc(Row),Column),Other)";
  const move=read({body:"![Row:$i,Column:$i,Block:$i,Other:$i]: ("+sym+" => "+dst+")",profile:layout});
  assert.deepEqual(move.flags,["rule","symbolic"]);
  assert.match(move.title,/token 左移 1 格/);
  draw(move);
  const neg=read({body:"~arrange(S,R,token(base,inc(inc(base))),C)",profile:layout});
  assert.match(neg.title,/第 1 行第 3 列/);
  draw(neg);
});

test("only occupied offsets of a shape can conflict, and only a shared origin proves it",()=>{
  for(const [value,flag] of [
    ["arrange(W,P,token(0,1),corner(0,0))",null], // unoccupied corner of the bounding box
    ["arrange(W,P,token(1,1),corner(0,0))","overlap"],
    ["arrange(space(1,1),P,T,corner(0,0))","hole-conflict"],
    ["arrange(W,rod(0,3),T,C)","bounds"],
    ["arrange(W,P,T,corner(1,0))","bounds"],
    ["arrange(W,P,token(inc(R),inc(A)),corner(R,B))",null],
    ["arrange(W,P,token(inc(R),inc(A)),corner(R,A))","overlap"]
  ]) {
    const m=read({profile:layout,body:"~"+value});
    assert.equal(m.flags.includes("conflict"),!!flag);
    if(flag) assert.ok(m.flags.includes(flag));
    assert.ok(m.flags.includes("goal"));
    draw(m);
  }
});

test("hole positions form a multiset, even for non-contiguous slots and three-way relabels",()=>{
  const profile={predicate:"at",rows:1,cols:4,integers:true,
    pieces:[{id:"air",hole:true},{id:"x"},{id:"y",hole:true},{id:"z",hole:true}]};
  const a="at(air(0,1),x(0,0),y(0,2),z(0,3))";
  const b="at(air(0,2),x(0,0),y(0,3),z(0,1))";
  const m=read({profile,body:b,parents:[{body:a}]});
  assert.deepEqual(m.flags,["position","ground","swap"]);
  assert.match(m.title,/3 个空位/);
  draw(m);
  const different=read({profile,body:b.replace("z(0,1)","z(0,2)"),parents:[{body:a}]});
  assert.ok(!different.flags.includes("swap") && different.flags.includes("hole-conflict"));
  const noHoles={predicate:"cells",rows:1,cols:3,integers:true,pieces:[{id:"block",w:3}]};
  const m2=read({profile:noHoles,body:"cells(block(0,0))"});
  assert.deepEqual(m2.flags,["position","ground"]);
  draw(m2);
});

test("invalid profiles are declined without leaking into later records or the inferred layout",()=>{
  for(const profile of [
    null, [], 3, {}, false, "bad", {...layout,rows:0}, {...layout,cols:1.5}, {...layout,rows:65},
    {...layout,integers:1}, {...layout,successor:"base"}, {...layout,predicate:"arrange()"},
    {...layout,hidden:"x"}, {...layout,zero:"Variable"}, {...layout,pieces:[]},
    ...[[null], [{id:"a",h:null}], [{id:"a",w:0}], [{id:"a",w:5}], [{id:"a",junk:true}],
      [{id:"a"},{id:"a"}], [{id:"a",h:2,w:4},{id:"b"}], [{id:"a",hole:true,w:2}],
      [{id:"a",cells:[[0,1]]}], [{id:"a",w:1,cells:[[0,0]]}],
      [{id:"a",cells:[[0,0],[0,0]]}], [{id:"a",cells:[[0,-1]]}]
    ].map(pieces=>({...layout,pieces}))
  ]) {
    assert.equal(read({profile,body:state(board)}),null);
    assert.equal(matches(start,profile),false);
    assert.equal(matches("arrange(a(0,0))",profile),false);
  }
  assert.ok(matches(start,layout));
  assert.ok(!matches(state(board)));
  assert.ok(matches(state(board),explicit));
});

test("large grids and distant offsets stay inside the drawing bounds",()=>{
  const profile={predicate:"grid",rows:64,cols:64,integers:true,pieces:[{id:"very_long_piece_name"},{id:"spare"}]};
  for(const suffix of ["(0,0)","(0,63)","(999999999,0)"]) {
    const f="grid(very_long_piece_name(0,0),spare"+suffix+")";
    draw(read({profile,body:f}));
  }
});

test("renaming every symbol leaves direction and collision flags invariant across rectangular layouts",()=>{
  for(let i=1;i<=18;i++) {
    const profile={predicate:"board_"+i,rows:i+1,cols:i+2,successor:"after_"+i,zero:"z_"+i,
      pieces:[{id:"obj_"+i,h:i},{id:"gap_"+i,hole:true}]};
    const [p,q]=profile.pieces.map(s=>s.id);
    const z=profile.zero,inc=v=>profile.successor+"("+v+")";
    const placement=(piece,blank)=>profile.predicate+"("+p+"("+z+","+piece+"),"+q+"("+z+","+blank+"))";
    const src=placement(z,inc(z)),dst=placement(inc(z),z);
    const model=read({profile,body:src+" => "+dst,en:true});
    assert.deepEqual(model.flags,["rule","ground"]);
    assert.match(model.title,/right 1/);
    assert.ok(!matches(src,{...profile,predicate:"elsewhere"}));
    const clash=read({profile,body:"~"+placement(z,z)});
    assert.ok(clash.flags.includes("hole-conflict"));
    draw(model);
    draw(clash);
  }
});

const semantics=require("../prooftrace/web/semantics.js");
function collect(formulas,header={}){
  const run={header:{mode:"search",...header},coordinates:[],inputs:[],nodes:new Map(),log:[{}]};
  for(const [i,entry] of formulas.entries()){
    const node={type:"node",pos:i+1,id:"p"+i,role:"input",parents:[],rule:"axiom",
      ...(typeof entry==="string"?{formula:entry}:entry)};
    run.nodes.set(node.id,node);
    run.log.push(node);
    if(node.role==="input"||node.role==="goal"){
      semantics.indexInput(run.coordinates,node,node.formula);
      run.inputs.push(node);
    }
  }
  return run;
}
// Include an ambiguous unit swap. Only the other slide can resolve the roles.
const rules=[
  "~config(D,pair(I,J),one(I,inc(J))) | config(D,pair(I,inc(J)),one(I,J))",
  "config(tile(X,Y),pair(X,inc(inc(Y))),Q) => config(tile(X,inc(Y)),pair(X,Y),Q)",
  "config(tile(0,0),pair(0,2),one(0,3))"
];
function context(run,index=2,at=run.log.length-1){
  return semantics.makeContext(run,run.log[index+1],at);
}
test("unique edge exchanges infer the rectangle, unit marker and blank for a visible prefix",()=>{
  const run=collect(rules);
  const ctx=context(run);
  assert.equal(ctx.profile,undefined);
  const {profile,method,inputs}=ctx.inferredBoard;
  assert.equal(method,"rectangle-edge-exchange");
  assert.deepEqual(inputs,["p0","p1","p2"]);
  assert.deepEqual(profile,{predicate:"config",rows:1,cols:4,integers:true,successor:"inc",
    pieces:[{id:"tile",w:2,h:1},{id:"pair",w:1,h:1,hole:true},{id:"one",w:1,h:1}]});
  const m=semantics.read(ctx);
  assert.deepEqual(m.flags,["position","ground","inferred"]);
  assert.match(m.basis,/推断/);
  draw(m);
  const slide=semantics.read(context(run,1));
  assert.match(slide.title,/tile 右移/);
  assert.ok(slide.flags.includes("inferred"));
  draw(slide);
  assert.equal(context(run,1,2).inferredBoard,undefined,"no ground witness at that point");
  assert.match(semantics.read(context(run,1,2)).basis,/不足以确定/);
  assert.deepEqual(context(run,1,3).inferredBoard.profile,profile);
  const restored=collect(rules);
  assert.deepEqual(context(restored).inferredBoard,ctx.inferredBoard);
  assert.equal(context(collect([rules[2]]),0).inferredBoard,undefined);
});

test("arbitrary signatures, mirrored axes and typed inputs require the same evidence",()=>{
  for(let n=2;n<=9;n++){
    const s="next_"+n,z="origin_"+n,shape="part_"+n,space="void_"+n,p="shape_"+n;
    const offset=(x,d)=> (s+"(").repeat(d)+x+")".repeat(d);
    const a=p+"("+space+"("+offset("R",n)+",C),"+shape+"(R,C))";
    const b=p+"("+space+"(R,C),"+shape+"("+offset("R",1)+",C))";
    const first=p+"("+space+"("+offset(z,n)+","+z+"),"+shape+"("+z+","+z+"))";
    const run=collect([first,"tcf(q,axiom,![R:$i,C:$i]:("+a+" | ~"+b+"))."]);
    const {profile}=context(run,1).inferredBoard;
    assert.equal(profile.rows,n+1);assert.equal(profile.cols,1);
    assert.equal(profile.successor,s);assert.equal(profile.zero,z);
    assert.equal(profile.pieces[1].h,n);assert.equal(profile.pieces[1].w,1);
    assert.equal(profile.pieces[0].hole,true);
    assert.match(semantics.read(context(run,1)).title,/上移/);
  }
});

test("parallel edge length and separation identify a two-dimensional rectangle",()=>{
  const input=[
    "loc(a(X,Y),b(X,u(u(Y))),c(u(X),u(u(Y)))) => loc(a(X,u(Y)),b(u(X),Y),c(X,Y))",
    "loc(a(0,0),b(0,2),c(1,2))"
  ];
  const ctx=context(collect(input),1);
  assert.equal(ctx.inferredBoard.profile.rows,2);
  assert.equal(ctx.inferredBoard.profile.cols,3);
  assert.deepEqual(ctx.inferredBoard.profile.pieces[0],{id:"a",h:2,w:2});
  assert.ok(ctx.inferredBoard.profile.pieces.slice(1).every(p=>p.hole));
  draw(semantics.read(ctx));
  const irregular=input[0].replace("c(u(X),u(u(Y)))","c(u(u(X)),u(u(Y)))");
  assert.equal(context(collect([irregular,input[1]]),1).inferredBoard,undefined);
});

test("no guessed widths, hole roles, arithmetic or future evidence",()=>{
  for(const inputs of [
      ["z(a(X,Y),b(X,s(Y)))=>z(a(X,s(Y)),b(X,Y))","z(a(0,0),b(0,1))"],
      [rules[0],rules[2]], // stationary shape
      [rules[1],rules[2]], // stationary marker
      [rules[0],rules[1],rules[2].replace("one(0,3)","one(0,4)")], // untiled gap
      [rules[0],rules[1],rules[2].replace("one(0,3)","one(0,1)")], // overlap
      [rules[0].replaceAll("inc(","different("),rules[1],rules[2]],
      [rules[0],rules[1],{formula:rules[2],role:"goal"}],
      [rules[0],rules[1],{formula:rules[2],role:"derived"}],
      [rules[0],rules[1],"~"+rules[2]],
      [rules[0],rules[1],rules[2].replace("tile(0,0)","tile(z,z)")]
    ]){
    const ctx=context(collect(inputs),inputs.length-1);
    assert.equal(ctx.inferredBoard,undefined);
    assert.notEqual(semantics.read(ctx).kind,"board");
  }
  const extended=collect([...rules,rules[1].replace("inc(inc(Y))","inc(Y)")]);
  assert.equal(context(extended).inferredBoard,undefined);
  assert.ok(context(extended,2,3).inferredBoard);
  const late=collect([{role:"derived",formula:rules[2]},...rules]);
  assert.equal(context(late,0,1).boardState,null,"a future candidate cannot affect early diagnostics");
  assert.equal(context(extended).inferredBoard,undefined);
});

test("explicit layouts win and separate selection order cannot borrow input geometry",()=>{
  const named={predicate:"config",rows:2,cols:4,integers:true,
    pieces:[{id:"tile"},{id:"pair"},{id:"one"}]};
  const explicitContext=context(collect(rules,{"x-board":named}));
  assert.equal(explicitContext.inferredBoard,undefined);
  assert.match(semantics.read(explicitContext).basis,/x-board/);
  for(const raw of [null,{},false,{...named,rows:0}]){
    const ctx=context(collect(rules,{"x-board":raw}));
    assert.equal(ctx.inferredBoard,undefined);
    assert.notEqual(semantics.read(ctx).kind,"board");
  }
  const run=collect(rules,{"x-order":"separate"});
  const selection={type:"select",id:"p2",step:1,pos:4};
  run.log.push(selection);
  const ctx=semantics.makeContext(run,run.log[3],selection.pos,false,selection);
  assert.equal(ctx.inferredBoard,undefined);
  assert.notEqual(semantics.read(ctx).kind,"board");
});

test("inferred witness remains independent of unrelated premises and stale pages",()=>{
  const run=collect([...rules,"alien(tile(0,1),pair(0,0),one(0,3))",
    {role:"derived",formula:rules[2],parents:["p3"]}]);
  const model=semantics.read(context(run,4));
  assert.equal(model.kind,"board");
  assert.ok(!draw(model).some(e=>e.name==="arrow"),"unrelated predicate cannot supply a comparison");
  for(const node of run.inputs)if(node.id!=="p1")Object.defineProperty(node,"formula",{get(){throw Error("cold input page");}});
  const again=context(run,1,3);
  assert.ok(again.inferredBoard);
});
