// node --test tests/imports.test.js. No network or solver needed.
"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {gzipSync}=require("node:zlib");
const {read}=require("../prooftrace/web/imports.js");
const start={type:"start",schema:"prooftrace/v1",mode:"proof",selection:"none",problem:"P",prover:"S",
             "x-reading":{title:"例题",extra:["hypothesis"]}};
const finish={type:"finish",status:"unknown"};
const file=(body,name="sample.txt")=>new File([body],name);
const from=async(body,name)=>{
  const events=[],progress=[];
  const info=await read(file(body,name),e=>events.push(e),v=>progress.push(v));
  assert.equal(progress[0],0);
  assert.equal(progress.at(-1),1);
  assert.ok(progress.every((v,i)=>i===0 || v>=progress[i-1]));
  return {events,...info};
};

test("v1 JSONL and JSON arrays retain every field, BOM, CRLF and missing finish",async()=>{
  const body="\uFEFF \r\n"+JSON.stringify(start)+"\r\n\r\n"+JSON.stringify(finish);
  const plain=await from(body);
  assert.deepEqual(plain,{events:[start,finish],gzip:false,format:"jsonl",incomplete:false});
  const zipped=await from(gzipSync(body),"sample.jsonl.gz");
  assert.deepEqual(zipped,{...plain,gzip:true});
  const array=await from(JSON.stringify([start,finish],null,2));
  assert.deepEqual(array,{...plain,format:"json"});
  assert.deepEqual(await from(JSON.stringify(start)),{...plain,incomplete:true,events:[start]});
  assert.deepEqual(await from(JSON.stringify([start])),{...plain,incomplete:true,events:[start],format:"json"});
});

test("JSONL is consumed before EOF across UTF-8, CRLF and 64K boundaries",async()=>{
  const data=file(JSON.stringify(start)+"\r\n"+JSON.stringify(finish));
  const bytes=new Uint8Array(await data.arrayBuffer());
  let delivered=false;
  // A one-byte upstream chunk forces splits within every multibyte character.
  data.stream=()=>new ReadableStream({
    pull(controller) {
      if (this.i===undefined) this.i=0;
      if (this.i===bytes.length) {
        assert.ok(delivered);
        controller.close();
      } else controller.enqueue(bytes.subarray(this.i,++this.i));
    }
  });
  const events=[];
  await read(data,e=>{delivered=true; events.push(e);});
  assert.deepEqual(events,[start,finish]);
  const huge={type:"node",id:"a",role:"input",rule:"input",parents:[],formula:"逻辑".repeat(30000)};
  const rows=[start,huge,finish];
  assert.deepEqual((await from(rows.map(x=>JSON.stringify(x)).join("\n"))).events,rows);
});

test("graph preserves order, numeric IDs including zero, queue and actual decisions",async()=>{
  const graph={problem:"山路",prover:"S",selection:"activation",status:"proved",root:1,detail:"reported",
    nodes:[
      {id:1,formula:"p(a)",parents:[0],label:"目标",at_ms:2},
      {id:0,formula:"q(a)",role:"goal",rule:"custom"}
    ],
    selections:[{id:0,formula:"q(a)",queue:{name:"Q",size:7,rank:3,score:-0.2},forced:true,reason:"test",at_ms:4},
                {id:1,step:2}]};
  const parsed=await from(JSON.stringify(graph));
  assert.equal(parsed.format,"json");
  assert.deepEqual(parsed.events,[
    {type:"start",schema:"prooftrace/v1",problem:"山路",prover:"S",mode:"search",selection:"activation","x-order":"separate"},
    {type:"node",id:"1",formula:"p(a)",parents:["0"],role:"derived",rule:"inference",label:"目标",at_ms:2},
    {type:"node",id:"0",formula:"q(a)",parents:[],role:"goal",rule:"custom"},
    {...graph.selections[0],type:"select",id:"0",step:1},
    {type:"select",id:"1",step:2},
    {type:"finish",root:"1",status:"proved",detail:"reported"}
  ]);
  assert.deepEqual(await from(JSON.stringify(graph,null,2)),parsed);
});

test("no selections or status inferred from graph hints",async()=>{
  const {events}=await from(gzipSync(JSON.stringify({selection:"given",nodes:[{id:1,formula:"$false"}]})),"case.json.gz");
  assert.deepEqual(events[0],{type:"start",schema:"prooftrace/v1",prover:"Graph",
                              problem:"case",mode:"proof",selection:"none"});
  assert.equal(events[1].role,"input");
  assert.deepEqual(events[2],finish);
});

test("UTF-8 CSV handles multiline fields, internal quotes and pipes without fabricating steps",async()=>{
  const rows=['\uFEFF"formula",parents,id,rule,role,label','" q(""p"",\r\nx) ", , a, ,goal,甲',
              'r," a | b ", 3 ,resolve,,'];
  const {format,events}=await from(rows.join("\r\n"));
  assert.equal(format,"csv");
  assert.deepEqual(events,[
    {type:"start",schema:"prooftrace/v1",prover:"CSV",problem:"sample",mode:"proof",selection:"none"},
    {type:"node",id:"a",formula:' q("p",\r\nx) ',parents:[],role:"goal",rule:"input",label:"甲"},
    {type:"node",id:"3",formula:"r",parents:["a","b"],role:"derived",rule:"resolve"},
    finish]);
});

test("TSTP respects quotations, comments, provenance, nested inference and SZS",async()=>{
  const body=[
    "/*", "% SZS status Timeout","cnf(hidden,axiom,junk).",
    '*/ cnf(\'a,b:1\',axiom,p("hello, % /*[world]*/",2.75)). % trailing',
    "cnf('it\\'s',axiom,'x.y').  thf(12,axiom,r).", "CNF refutation follows",
    "tcf(clause,conjecture,(! [X:$i] : p(X)),",
    " inference('resolve,second',[status(thm)],[",
    "   'a,b:1':[bind(X,$fot(pair(a,b)))],",
    "   inference(unwrap,[],['it\\'s', /* comment */ 12, theory(equality)]),",
    "   file('private,local.p','missing'), 'a,b:1'",
    " ]),[description('private')]).",
    "fof\n (13,plain,q,clause). tff(14,plain,($false),inference(r,[],[13,absent])).",
    "# SZS status Theorem for garden"
  ];
  const {events,format}=await from(body.join("\n"));
  assert.equal(format,"tstp");
  assert.deepEqual(events.map(e=>e.type),["start",...Array(6).fill("node"),"finish"]);
  assert.equal(events[1].formula,'p("hello, % /*[world]*/",2.75)');
  assert.deepEqual(events[4].parents,["a,b:1","it's","12"]);
  assert.equal(events[4].role,"goal");
  assert.equal(events[4].rule,"resolve,second");
  assert.equal(events[6].role,"contradiction");
  assert.equal(events.at(-1).status,"proved");
  assert.equal(events.at(-1).root,"14");
  assert.match(events.at(-1).detail,/1 unresolved/);
  assert.doesNotMatch(JSON.stringify(events),/private/);
});

test("TSTP distinguishes proof-only, status-only and incomplete data",async()=>{
  const {events}=await from("cnf(a,plain,(($false))).");
  assert.equal(events.at(-1).status,"unknown");
  assert.ok(!("root" in events.at(-1)));
  for (const [result,status] of Object.entries({
    Timeout:"timeout",Unsatisfiable:"unsatisfiable",CounterSatisfiable:"satisfiable",Unknown:"unknown",
    MemoryOut:"error",ResourceOut:"unknown",Stopped:"cancelled",constructor:"unknown"
  })) {
    const run=await from("% SZS status "+result);
    assert.equal(run.events.length,2);
    assert.equal(run.events.at(-1).status,status);
  }
});

test("malformed inputs fail on the offending physical line or array element",async()=>{
  for (const [source,pattern] of [
    ["",/Line 1 .*Empty/],["xyz",/Line 1 .*Unsupported/],
    [JSON.stringify(start)+"\n\n{bad}",/Line 3 .*JSON/],
    [JSON.stringify(start)+"\n"+JSON.stringify(finish)+"\n{}",/Line 3/],
    [JSON.stringify(start)+'\n{"type":"node","at_ms":1e999}',/Line 2 .*number/],
    [Buffer.from([10,255,255]),/Line 2 .*UTF-8/],
    ['{"nodes":[\n {"id":1,"formula":"x"},\n {"id":9007199254740992,"formula":"x"}]}',/Line 3 .*nodes\[1\]/],
    ['{"nodes":[]}',/Line 1 .*nodes/],
    ['{"nodes":[{"id":"a","formula":"p"}],"selections":[\n{"id":"a","step":2}]}',/Line 2 .*selections\[0\]/],
    ["id,formula,id\n1,a,2",/Line 1 .*duplicate/],
    ["id,formula\n1,x,y",/Line 2 .*count/],
    ['id,formula\n1,"x\nz',/Line 2 .*quote/],
    ['id,formula\n1,"x\nz"\n2,"x"y',/Line 4 .*quoting/],
    ["id,formula,parents\n1,x,a||b",/Line 2 .*ID/],
    ["% SZS status Theorem\n% SZS status Timeout",/Line 2 .*Multiple/],
    ["% SZS output start Proof\ncnf(a,axiom,p).",/Line 2 .*Truncated/],
    ["fof(a,axiom,p).\nfof(a,axiom,q).",/Line 2 .*Duplicate/],
    ["fof(x,plain,p,x).",/Line 1 .*Self/],
    ["fof(x,plain,p,\n inference(bad,[],x)).",/Line 1 .*inference/],
    ["/* abc */\n cnf(a,axiom,p.",/Line 2 .*Truncated/],
    ["fof(x,axiom,p).\n/*",/Line 2 .*comment/],
    ["fof(x,axiom,p].",/Line 1 .*delimiters/]
  ]) await assert.rejects(from(source),pattern);
  await assert.rejects(from("id,formula\n1,x","bad.csv.gz"),/Line 1 .*gzip/);
  await assert.rejects(from(gzipSync("id,formula\n1,x").subarray(0,-3)),/Line \d+/);
});

test("viewer validation errors retain source context and stop the batch",async()=>{
  const rows=[start,{type:"node",id:"missing-fields"},finish];
  const check=e=>{if(e.type==="node") throw Error("invalid node");};
  await assert.rejects(read(file(rows.map(r=>JSON.stringify(r)).join("\n")),check),/Line 2 .*invalid node/);
  await assert.rejects(read(file(JSON.stringify(rows,null,2)),check),/Line \d+ .*events\[1\].*invalid node/);
});

test("a cancelled import does not complete or prevent the next read",async()=>{
  const cancel=new AbortController();
  const input=[start,finish].map(r=>JSON.stringify(r)).join("\n");
  await assert.rejects(read(file(input),()=>{},null,{signal:AbortSignal.abort()}),{name:"AbortError"});
  await assert.rejects(read(file(input),()=>cancel.abort(),null,{signal:cancel.signal}),{name:"AbortError"});
  assert.equal((await from(input)).incomplete,false);
});

test("a graph cannot silently hide an appended document",async()=>{
  const graph=JSON.stringify({nodes:[{id:"a",formula:"p"}]});
  await assert.rejects(from(graph+"\r\n\r\n"+graph),/Line 3 .*Unexpected data/);
  const leading='{"nodes":[{"id":"a","formula":"p"}\n]}';
  assert.deepEqual(await from(leading),await from(graph));
});

test("browser export, language switching and missing gzip support",async()=>{
  const context={window:{},document:{documentElement:{lang:"zh-CN"}},TextDecoder,setTimeout};
  const source=require("node:fs").readFileSync(require.resolve("../prooftrace/web/imports.js"),"utf8");
  require("node:vm").runInNewContext(source,context);
  const browser=context.window.ProofTraceIO;
  await assert.rejects(browser.read(file("id,formula\n1,x,y"),()=>{}),/第 2 行 .*列数/);
  await assert.rejects(browser.read(file(gzipSync("id,formula\n1,x")),()=>{}),/无法解压/);
  context.document.documentElement.lang="en";
  await assert.rejects(browser.read(file("id,formula\n1,x,y"),()=>{}),/Line 2 .*count/);
});
