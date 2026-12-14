"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {Blob}=require("node:buffer");
const {sha256}=require("../prooftrace/web/checksum.js");
const reference=bytes=>createHash("sha256").update(bytes).digest("hex");
const chunk=1024*1024;
const pattern=Buffer.from([0,13,10,0xef,0xbb,0xbf,0xff,0x80,0x33]);

test("SHA-256 of raw bytes including padding and slice boundaries",async()=>{
  for(const size of [0,1,2,3,54,55,56,57,62,63,64,65,119,120,127,128,129,
      chunk-1,chunk,chunk+1,chunk+55,chunk+56,chunk+63,chunk+64,chunk+65]) {
    const bytes=Buffer.alloc(size,pattern);
    assert.equal(await sha256(new Blob([bytes])),reference(bytes),String(size));
  }
});

test("reads bounded consecutive slices and reports monotone progress",async()=>{
  const bytes=Buffer.alloc(5*chunk+57,pattern);
  let next=0;
  const input={
    size:bytes.length,
    arrayBuffer(){throw Error("No whole-file buffering");},
    slice(lo,hi) {
      assert.equal(lo,next);
      assert.ok(hi>lo&&hi<=bytes.length&&hi-lo<=chunk);
      next=hi;
      return new Blob([bytes.subarray(lo,hi)]);
    }
  };
  const progress=[];
  const digest=await sha256(input,new AbortController().signal,x=>progress.push(x));
  assert.equal(digest,reference(bytes));
  assert.equal(next,bytes.length);
  assert.equal(progress[0],0);
  assert.equal(progress.at(-1),1);
  assert.ok(progress.length>2);
  assert.ok(progress.every((x,i)=>i===0||x>progress[i-1]));
});

test("hashes are isolated across concurrent calls",async()=>{
  const bodies=[Buffer.alloc(chunk+20,pattern),Buffer.from("abc"),Buffer.alloc(0)];
  const results=await Promise.all(bodies.map(b=>sha256(new Blob([b]))));
  assert.deepEqual(results,bodies.map(reference));
});

test("honors cancellation before, during and between reads",async()=>{
  const early=new AbortController();
  early.abort();
  await assert.rejects(sha256(new Blob([]),early.signal),{name:"AbortError"});
  const pending=new AbortController();
  const promise=sha256({size:5,slice:()=>({arrayBuffer:()=>new Promise(()=>{})})},pending.signal);
  pending.abort(new Error("superseded"));
  await assert.rejects(promise,/superseded/);
  const middle=new AbortController();
  let reads=0;
  const file={size:chunk*10,slice(){reads++;return new Blob([Buffer.alloc(chunk)]);}};
  await assert.rejects(sha256(file,middle.signal,p=>{
    if(p>0) middle.abort();
  }),{name:"AbortError"});
  assert.equal(reads,1);
});

test("rejects invalid sizes, short or failed reads without returning a partial digest",async()=>{
  for(const size of [NaN,-1,0.5,Number.MAX_SAFE_INTEGER+1]) {
    await assert.rejects(sha256({size,slice(){}}),TypeError);
  }
  await assert.rejects(sha256({size:42,slice:()=>new Blob(["abc"])}),/Short read/);
  await assert.rejects(sha256({size:1,slice:()=>({
    arrayBuffer:async()=>{throw new Error("file gone");}
  })},new AbortController().signal),/file gone/);
});
