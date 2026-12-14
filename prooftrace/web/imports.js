/* Local files only. The viewer's onEvent is the common v1 validator.
 * A failed import may have delivered a prefix. Publish the run only on success.
 */
(() => {
"use strict";
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim() !== "";
const chinese = () => typeof document!=="undefined" && document.documentElement.lang.startsWith("zh");
function fail(english, zh) {
  throw Error(chinese() ? zh : english);
}
function check(condition, english, zh) {
  if (!condition) fail(english, zh);
}
function id(value) {
  check(text(value) || Number.isSafeInteger(value), "Expected a non-empty ID or safe integer", "请用非空字符串或安全整数作编号");
  return String(value);
}
function copy(source, event, keys) {
  for (const k of keys) if (Object.hasOwn(source,k)) event[k] = source[k];
  return event;
}
function header(prover, problem, selection="none") {
  return {type:"start", schema:"prooftrace/v1", prover, problem,
          mode:selection === "none" ? "proof" : "search", selection};
}
function node(row) {
  check(object(row) && text(row.formula), "Expected a node with a formula", "每个节点都要有完整公式 formula");
  const {parents=[]} = row;
  check(Array.isArray(parents), "Expected a parents array", "请把依赖的节点编号放入 parents 数组");
  const {role=parents.length ? "derived" : "input", rule=parents.length ? "inference" : "input"} = row;
  return copy(row, {type:"node", id:id(row.id), formula:row.formula,
                    parents:parents.map(id), role, rule}, ["label","at_ms"]);
}

function parseJSON(source, loc, partial=false) {
  try {
    return JSON.parse(source, (_,value) => {
      check(typeof value !== "number" || Number.isFinite(value), "Invalid number", "数字超出范围");
      return value;
    });
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    if (partial) return;
    // Browser messages can contain fragments of a private formula or file path.
    const line = /line (\d+)/i.exec(e.message);
    const offset = /position (\d+)/i.exec(e.message);
    if (line) loc.line += Number(line[1])-1;
    else if (offset) loc.line += source.slice(0, Number(offset[1])).split("\n").length-1;
    else if (/end of/i.test(e.message)) loc.line += source.split("\n").length-1;
    fail("Invalid JSON", "JSON 格式错误，请检查括号、引号和逗号");
  }
}

// Find a failed array item only on error, without attaching source locations
// to every node in a large graph. The source has already passed JSON.parse.
function itemLine(source, field, index) {
  let depth=0, line=0, active=false, count=0, expecting=false;
  const target=field ? 2 : 1;
  for (let i=0;i<source.length;i++) {
    const c=source[i];
    if (c==="\n") line++;
    if (/\s/.test(c)) continue;
    if (expecting && depth===target) {
      if (count++ === index) return line;
      expecting=false;
    }
    if (c==='"') {
      const start=i++;
      while (source[i]!=='"') {
        if (source[i]==="\\") i++;
        i++;
      }
      if (depth===1 && field) active=JSON.parse(source.slice(start,i+1))===field;
    } else if (c==="[" || c==="{") {
      depth++;
      if (c==="[" && depth===target && (!field || active)) expecting=true;
    } else if (c==="]" || c==="}") depth--;
    else if (c==="," && depth===target && (!field || active)) expecting=true;
  }
  return 0;
}

async function documentJSON(source, title, loc, emit, breathe, data=parseJSON(source,loc)) {
  async function rows(list, field, convert) {
    for (let i=0;i<list.length;i++) {
      try { emit(convert(list[i],i)); }
      catch (e) {
        if (e.name==="AbortError") throw e;
        loc.line+=itemLine(source, field, i);
        throw Error((field || "events")+"["+i+"] · "+e.message);
      }
      if (i%256===255) await breathe();
    }
  }
  if (Array.isArray(data)) {
    check(data.length, "Empty event array", "未找到事件");
    return rows(data,"",e=>e);
  }
  check(object(data), "Expected a JSON graph or event array", "需要 JSON 图对象或事件数组");
  if (data.type==="start" || ("type" in data && !("nodes" in data))) return emit(data);
  if(typeof data.schema==="string" && data.schema.startsWith("prooftrace/"))
    check(data.schema==="prooftrace/v1","Unsupported schema, expected prooftrace/v1","不支持该版本，需要 prooftrace/v1");
  const {prover="Graph", problem=title, nodes, selections=[], status="unknown"}=data;
  check(Array.isArray(nodes) && nodes.length, "Expected a non-empty nodes array", "请在 nodes 数组中至少提供一个节点");
  check(Array.isArray(selections), "Expected a selections array", "请把选择记录放入 selections 数组");
  const {selection:kind="decision"}=data;
  const selection=selections.length ? kind : "none";
  check(!selections.length || ["decision","given","activation"].includes(selection),
        "Selection kind does not match selections", "已有选择记录，请将 selection 设为 decision、given 或 activation");
  const start=copy(data,header(prover, problem, selection),["x-board","x-syntax","x-experiment"]);
  if(selections.length) start["x-order"]="separate";
  emit(start);
  await rows(nodes,"nodes",node);
  await rows(selections,"selections",(row,i)=>{
    check(object(row) && (!("step" in row) || row.step===i+1), "Expected consecutive steps from 1", "选择步数 step 应从 1 开始连续编号");
    return copy(row, {type:"select", id:id(row.id), step:i+1}, ["at_ms","forced","formula","reason","queue"]);
  });
  const finish=copy(data,{type:"finish", status},["detail"]);
  if ("root" in data) finish.root=id(data.root);
  emit(finish);
}

// Quoted CSV fields may span physical lines. Keep formula contents verbatim.
function csv(title, loc, emit) {
  let columns, count=0, cells=[], cell="", quoted=false, closed=false, first=0;
  function push() {
    cells.push(cell);
    cell="";
    closed=false;
  }
  function line(s, ending) {
    if (!quoted) {
      if (!s.trim()) return;
      first=loc.line;
    }
    for (let i=0;i<s.length;i++) {
      const c=s[i];
      if (quoted) {
        if (c!=='"') cell+=c;
        else if (s[i+1]==='"') { cell+=c; i++; }
        else { quoted=false; closed=true; }
      } else if (c===",") push();
      else if (c==='"' && !cell && !closed) quoted=true;
      else {
        check(!closed && c!=='"', "Invalid CSV quoting", "CSV 引号位置不正确，公式中的双引号请写两次");
        cell+=c;
      }
    }
    if (quoted) {cell+=ending; return;}
    push();
    loc.line=first;
    if (!columns) {
      columns=cells.map(c=>c.trim());
      check(columns.every(text) && new Set(columns).size===columns.length, "Empty or duplicate CSV column", "CSV 列名为空或重复");
      check(columns.includes("id") && columns.includes("formula"), "Expected CSV columns id,formula", "CSV 表头需包含 id 和 formula 两列");
      emit(header("CSV",title));
    } else {
      check(cells.length===columns.length, "CSV field count does not match header", "这一行的列数与表头不同，含逗号的公式需要用双引号包住");
      const row=Object.create(null);
      columns.forEach((k,i)=>{
        if (k==="formula") row.formula=cells[i];
        else if (["id","parents","rule","role","label"].includes(k) && cells[i].trim()) row[k]=cells[i].trim();
      });
      if (row.parents) row.parents=row.parents.split("|").map(p=>p.trim());
      emit(node(row));
      count++;
    }
    cells=[];
  }
  function end() {
    if (quoted) {loc.line=first; fail("Unclosed CSV quote", "CSV 缺少结束引号");}
    check(count, "No CSV node rows", "只有表头，请添加节点数据");
    emit({type:"finish",status:"unknown"});
  }
  return {line,end};
}

// TSTP mirrors the Python adapter. Keep the formula opaque and never dereference
// file(...) or include(...). An empty clause is not itself a reported verdict.
const szsMap = {
  theorem:"proved", unsatisfiable:"unsatisfiable", contradictoryaxioms:"unsatisfiable",
  satisfiable:"satisfiable", countersatisfiable:"satisfiable", timeout:"timeout",
  error:"error", inputerror:"error", syntaxerror:"error", typeerror:"error",
  memoryout:"error", oserror:"error", user:"cancelled", forced:"cancelled", stopped:"cancelled"
};
const close={"(":")","[":"]","{":"}"};
const plain=/^(?:[\p{L}\p{N}_$][-\p{L}\p{N}_$]*|[+-]?\d+)$/u;
function nameOf(s) {
  if (plain.test(s)) return s;
  check(/^'(?:[^'\\]|\\.)+'$/.test(s) && s.slice(1,-1).trim(), "Invalid TSTP name", "TSTP 公式名无效");
  return s.slice(1,-1).replace(/\\(['\\])/g,"$1");
}
function fields(s, separator=",") {
  let quote="", depth=0, start=0;
  const parts=[];
  for (let i=0;i<s.length;i++) {
    const c=s[i];
    if (quote) {
      if (c==="\\") i++;
      else if (c===quote) quote="";
    } else if (c==="'" || c==='"') quote=c;
    else if (close[c]) depth++;
    else if (")]}".includes(c)) depth--;
    else if (!depth && c===separator) {
      parts.push(s.slice(start,i).trim());
      start=i+1;
    }
  }
  parts.push(s.slice(start).trim());
  return parts;
}
function annotated(s) {
  const args=fields(s.slice(s.indexOf("(")+1,-1));
  check(args.length>=3 && args.length<=5 && args.every(text), "Malformed annotated formula", "请检查公式的名称、角色和正文");
  const [ident,kind,formula,source]=args;
  const parents=new Set(), pending=source ? [source] : [];
  let rule="";
  while (pending.length) {
    const part=fields(pending.pop(),":")[0];
    if (!part || part==="unknown") continue;
    if (part.startsWith("[") && part.endsWith("]")) {
      const items=fields(part.slice(1,-1));
      for (let i=items.length-1;i>=0;i--) pending.push(items[i]);
    } else if (/^inference\s*\(/.test(part)) {
      const inf=fields(part.slice(part.indexOf("(")+1,-1));
      check(inf.length===3 && inf[2].startsWith("[") && inf[2].endsWith("]"),
            "Malformed inference annotation", "请检查 inference 的规则名和父节点列表");
      rule ||= nameOf(inf[0]);
      pending.push(inf[2]);
    } else if (plain.test(part) || part.startsWith("'")) parents.add(nameOf(part));
    else if (/^introduced\s*\(/.test(part)) rule ||= "introduced";
  }
  rule ||= parents.size ? "reference" : "input";
  const role=/^(?:\(\s*)*\$false(?:\s*\))*$/.test(formula) ? "contradiction"
    : /^(?:conjecture|negated_conjecture|question)$/i.test(kind) ? "goal"
    : parents.size || rule!=="input" ? "derived" : "input";
  return {type:"node",id:nameOf(ident),formula,parents:[...parents],role,rule};
}

function tstp(title, loc, emit) {
  const stack=[], falseIds=[], seen=new Set(), missing=new Set();
  let block=0, quote="", start=0, buf="", wrapped=false, szs="", section="";
  emit({...header("TSTP",title),"x-syntax":"tptp"});
  function line(s) {
    if (!block && !buf) {
      const marker=/^\s*[%#]*\s*SZS\s+(status|output\s+(?:start|end))\s+(\w+)/i.exec(s);
      if (marker) {
        const tag=marker[1].toLowerCase(), value=marker[2].toLowerCase();
        if (tag==="status") {
          if (["started","inprogress","ended"].includes(value)) return;
          check(!szs || szs.toLowerCase()===value, "Multiple SZS outcomes", "同一份文件含不同的 SZS 结果，请拆成单次运行");
          szs=marker[2];
        } else if (tag.endsWith("start")) {
          check(!section, "Overlapping SZS sections", "SZS 输出区段重叠");
          section=value;
        } else {
          check(!section || section===value, "Mismatched SZS sections", "SZS 输出区段的开头和结尾不匹配");
          section="";
        }
        return;
      }
    }
    for (let i=0;i<s.length;i++) {
      const c=s[i];
      if (block) {
        const end=s.indexOf("*/",i);
        if (end<0) break;
        block=0;
        i=end+1;
        continue;
      }
      if (quote) {
        buf+=c;
        if (c==="\\" && i+1<s.length) buf+=s[++i];
        else if (c===quote) quote="";
        continue;
      }
      if (c==="%" || (!buf && c==="#")) break;
      if (s.startsWith("/*",i)) {
        block=loc.line;
        if (buf) buf+=" ";
        i++;
        continue;
      }
      if (!buf) {
        if (/\s/.test(c)) continue;
        // Ignore standalone solver banners and statistics between records.
        if (!/^(?:cnf|fof|tff|tcf|thf)(?=\s*(?:\(|\/\*|%|$))/i.test(s.slice(i))) break;
        start=loc.line;
        buf=s.slice(i,i+3);
        i+=2;
        continue;
      }
      if (!stack.length && !/\s/.test(c)) {
        check(c===(wrapped ? "." : "("), "Malformed TSTP record or missing period", "请检查公式开头的括号和结尾的句点");
        if (c===".") {
          const current=loc.line;
          loc.line=start;
          const event=annotated(buf.trim());
          check(!seen.has(event.id), "Duplicate formula identifier", "公式编号重复");
          check(!event.parents.includes(event.id), "Self-referential formula", "公式引用了自身");
          seen.add(event.id);
          missing.delete(event.id);
          for (const p of event.parents) if (!seen.has(p)) missing.add(p);
          if (event.role==="contradiction") falseIds.push(event.id);
          emit(event);
          loc.line=current;
          buf="";
          wrapped=false;
          continue;
        }
        wrapped=true;
      }
      if (c==="'" || c==='"') quote=c;
      else if (close[c]) stack.push(close[c]);
      else if (")]}".includes(c)) check(stack.pop()===c,"Mismatched TSTP delimiters", "公式的括号不匹配");
      buf+=c;
    }
    if (buf) buf+="\n";
  }
  function end() {
    if (block || buf) {loc.line=block || start; fail("Truncated formula or comment", "公式或注释不完整");}
    check(!section, "Truncated SZS output section", "SZS 输出区段不完整");
    check(seen.size || szs, "Unsupported file. Expected JSONL, JSON, CSV or TSTP", "无法识别文件，请使用 JSONL、JSON、CSV 或 TSTP");
    const key=szs.toLowerCase(), status=Object.hasOwn(szsMap,key) ? szsMap[key] : "unknown";
    const notes=[szs ? "SZS "+szs : "No SZS status","proof text only"];
    if (missing.size) notes.push(missing.size+" unresolved premise IDs");
    if (!seen.size) notes.push("no proof nodes");
    const finish={type:"finish",status,detail:notes.join(", ")};
    if (falseIds.length===1 && ["proved","unsatisfiable"].includes(status)) finish.root=falseIds[0];
    emit(finish);
  }
  return {line,end};
}

// JSONL, CSV and TSTP are consumed as the file streams in. Whole JSON documents
// need a parse before emitting nodes. Never insert a finish into a partial v1 run.
async function read(file, onEvent, onProgress, {signal,drain}={}) {
  const loc={line:1};
  const filename=(file.name || "").replace(/\.gz$/i,"");
  const title=filename.replace(/\.[^.]+$/,"").trim() || "Trace";
  let parser, format, previous, reader, gzip=false, bytes=0, last=Date.now();
  function emit(event) {
    abort();
    check(object(event) && ["start","node","select","finish"].includes(event.type),"Invalid event", "无法识别事件，请检查 type");
    check(previous!=="finish","Event after finish", "结束后仍有记录，请按单次运行拆分");
    if (!previous) check(event.type==="start" && event.schema==="prooftrace/v1", "Expected prooftrace/v1 start", "首条记录应为 prooftrace/v1 的 start 事件");
    onEvent(event);
    previous=event.type;
  }
  function abort() {
    if (signal?.aborted) throw new DOMException("Import cancelled","AbortError");
  }
  async function breathe() {
    abort();
    const writing=drain?.();
    if(writing)await writing;
    if (Date.now()-last<12) return;
    if (file.size) onProgress?.(Math.min(0.999,bytes/file.size));
    await new Promise(resolve=>setTimeout(resolve,0));
    abort();
    last=Date.now();
  }
  function consume(raw, no, final=false) {
    loc.line=no;
    const cr=!final && raw.endsWith("\r");
    const s=cr ? raw.slice(0,-1) : raw;
    const ending=final ? "" : cr ? "\r\n" : "\n";
    if (!parser) {
      const first=s.trim();
      if (!first) return;
      if (first.startsWith("{") || first.startsWith("[")) {
        let value;
        const lines=/\.(?:jsonl|ndjson)$/i.test(filename);
        if (first.startsWith("{") && (first.endsWith("}") || lines)) {
          // A pretty graph can end its first line with a *nested* object.
          value=parseJSON(first,loc,!lines && !final);
        }
        if (value && "type" in value && (!("nodes" in value) || value.type==="start")) {
          format="jsonl";
          parser={line(s){if (s.trim()) emit(parseJSON(s,loc));},end(){}};
          return emit(value);
        }
        format="json";
        const parts=[s];
        parser={
          line(s){
            if (value) check(!s.trim(),"Unexpected data after JSON graph", "JSON 图后还有内容，请按单次运行拆分");
            else parts.push(s);
          },
          end(){
            loc.line=no;
            return documentJSON(parts.join("\n"),title,loc,emit,breathe,value);
          }
        };
        return;
      } else if (/\.csv$/i.test(filename) || (first.includes(",") &&
          first.split(",").some(part=>/^"?id"?$/.test(part.trim())) &&
          first.split(",").some(part=>/^"?formula"?$/.test(part.trim())))) {
        format="csv";
        parser=csv(title,loc,emit);
      } else {
        format="tstp";
        parser=tstp(title,loc,emit);
      }
    }
    parser.line(s,ending);
  }
  try {
    abort();
    onProgress?.(0);
    const magic=new Uint8Array(await file.slice(0,2).arrayBuffer());
    gzip=magic[0]===31 && magic[1]===139;
    check(gzip || !/\.gz$/i.test(file.name), "Invalid gzip header", "文件并非有效的 gzip 压缩包");
    let stream=file.stream();
    if (gzip) {
      check(typeof DecompressionStream==="function", "This browser cannot decompress gzip", "浏览器无法解压 gzip，请先解压再导入");
      stream=stream.pipeThrough(new TransformStream({
        transform(chunk,out){bytes+=chunk.length; out.enqueue(chunk);}
      })).pipeThrough(new DecompressionStream("gzip"));
    }
    reader=stream.getReader();
    const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
    let no=1, tail="", beginning=true;
    function decode(part, more) {
      loc.line=no;
      try { tail+=decoder.decode(part,{stream:more}); }
      catch { fail("Invalid UTF-8", "请将文件另存为 UTF-8 编码"); }
      if (beginning && (tail || !more)) {
        if (tail.startsWith("\uFEFF")) tail=tail.slice(1);
        beginning=false;
      }
    }
    while (true) {
      abort();
      loc.line=no;
      const {done,value}=await reader.read();
      if (done) break;
      // Keep work bounded even if the browser hands us a large file in one chunk.
      for (let start=0;start<value.length;start+=65536) {
        const chunk=value.subarray(start,start+65536);
        if (!gzip) bytes+=chunk.length;
        let off=0, end;
        while ((end=chunk.indexOf(10,off))>=0) {
          decode(chunk.subarray(off,end),false);
          consume(tail,no++);
          tail="";
          off=end+1;
          if (no%256===0) await breathe();
        }
        decode(chunk.subarray(off),true);
        await breathe();
      }
    }
    decode(undefined,false);
    if (tail) consume(tail,no,true);
    else if (no>1) loc.line=no-1;
    check(parser, "Empty file", "文件为空");
    await parser.end();
    abort();
    onProgress?.(1);
    return {format,gzip,incomplete:previous!=="finish"};
  } catch (e) {
    if (reader) await reader.cancel().catch(()=>{});
    if (e.name==="AbortError") throw e;
    const where=chinese() ? "第 "+loc.line+" 行" : "Line "+loc.line;
    throw Error(where+" · "+(e.message || "Cannot read file"));
  } finally {
    reader?.releaseLock();
  }
}

const api={read};
if (typeof module!=="undefined" && module.exports) module.exports=api;
else window.ProofTraceIO=api;
})();
