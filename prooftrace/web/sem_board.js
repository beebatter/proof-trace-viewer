// A puzzle encoding describes a predicate and its ordered coordinate slots.
// A state term is a condition on a board. Selecting it is not playing a move.
(() => {
"use strict";
const variable=/^[A-Z][A-Za-z0-9_]*$/;
const abs=":";
const fail=()=>{throw new Error("Unsupported state syntax");};
const symbol=s=>typeof s==="string" && /^[a-z][a-zA-Z0-9_]{0,63}$/.test(s);
const range=(x,lo,hi)=>Number.isInteger(x)&&x>=lo&&x<=hi;
const object=(o,allowed)=>o && typeof o==="object" && !Array.isArray(o) &&
  Object.keys(o).every(k=>allowed.includes(k));

// Reject invalid layouts wholesale. Only explicit declarations receive
// the documented defaults. Unseen symbols are never inferred.
function schema(raw,inferred=false) {
  if(!object(raw,["predicate","rows","cols","pieces","successor","zero","integers"])) fail();
  const {predicate,rows,cols,pieces,successor=inferred?undefined:"s",zero=inferred?undefined:"o",integers=false}=raw;
  if(!symbol(predicate)||![successor,zero].every(s=>inferred&&s===undefined||symbol(s))||
     (successor!==undefined&&successor===zero)||
     !range(rows,1,64)||!range(cols,1,64)||typeof integers!=="boolean"||
     !Array.isArray(pieces)||!range(pieces.length,1,256)) fail();
  const used=new Set();
  let area=0,holes=0;
  const slots=Array.from(pieces,p=>{
    if(!object(p,["id","w","h","hole","cells"])) fail();
    const {id,hole=false,cells}=p;
    if(!symbol(id)||used.has(id)||typeof hole!=="boolean") fail();
    used.add(id);
    let h=p.h??1,w=p.w??1,shape;
    if(cells!==undefined) {
      if("h" in p||"w" in p||!Array.isArray(cells)||!range(cells.length,1,rows*cols-area)) fail();
      const occupied=new Set();
      shape=Array.from(cells,cell=>{
        if(!Array.isArray(cell)||cell.length!==2||!range(cell[0],0,rows-1)||!range(cell[1],0,cols-1)) fail();
        const key=cell[0]*cols+cell[1];
        if(occupied.has(key)) fail();
        occupied.add(key);
        h=Math.max(h,cell[0]+1); w=Math.max(w,cell[1]+1);
        return cell.slice();
      });
      if(!shape.some(([r])=>r===0)||!shape.some(([,c])=>c===0)) fail();
    } else {
      if(p.h===null||p.w===null||!range(h,1,rows)||!range(w,1,cols)||area+h*w>rows*cols) fail();
      shape=Array.from({length:h*w},(_,i)=>[Math.floor(i/w),i%w]);
    }
    if(hole && shape.length!==1) fail();
    area+=shape.length;
    if(hole) holes++;
    return {id,h,w,hole,shape,rect:shape.length===h*w};
  });
  return {predicate,rows,cols,slots,successor,zero,integers,area,holes};
}

const profiles=typeof module!=="undefined"&&module.exports?
  require("./board_profiles.js"):window.PTBoardProfiles;

// One grammar for explicit layouts and unspecialized coordinate constraints.
// An untyped parse supplies structural evidence only, never a diagram by itself.
function parse(body) {
  if(typeof body!=="string" || body.length>24576 || !body.includes(",")) return null;
  const tokens=body.match(/[A-Za-z_][A-Za-z0-9_]*|[0-9]+|\$i|=>|\S/g);
  let i=0;
  const encoding={};
  const take=x=>{if(tokens[i]!==x) return false; i++; return true;};
  const need=x=>{if(!take(x)) fail();};
  const name=()=>{const t=tokens[i++]; if(!variable.test(t)) fail(); return t;};
  const atom=field=>{
    const value=tokens[i++];
    if(!symbol(value)||encoding[field]&&encoding[field]!==value) fail();
    encoding[field]=value;
  };
  const coord=()=>{
    let offset=0;
    while(tokens[i+1]==="("){atom("successor");need("(");if(++offset>128)fail();}
    let base="";
    const depth=offset;
    if(/^(0|[1-9]\d{0,8})$/.test(tokens[i])){
      encoding.integers=true;
      offset+=Number(tokens[i++]);
    }else if(variable.test(tokens[i]))base=name();
    else atom("zero");
    for(let j=0;j<depth;j++) need(")");
    return [base,offset];
  };
  const state=()=>{
    atom("predicate");need("(");
    const slots=[];
    do{
      if(slots.length>=256)fail();
      if(variable.test(tokens[i])) {slots.push({variable:name()});continue;}
      const id=tokens[i++];
      if(!symbol(id))fail();
      need("(");
      const [x,row]=coord();need(",");
      const [y,col]=coord();need(")");
      slots.push({id,key:x+":"+y,row,col});
    }while(take(","));
    need(")");
    if(!slots.some(p=>p.id))fail();
    return slots;
  };
  const expr=(depth=0,allowBinder=true)=>{
    if(depth>24) fail();
    if(take("!")) {
      if(!allowBinder) fail();
      need("[");
      do {name(); if(take(":")) need("$i");} while(take(","));
      need("]");need(":");
      return expr(depth+1);
    }
    const neg=take("~");
    let part;
    if(take("(")) {part=expr(depth+1,allowBinder&&!neg);need(")");}
    else part={positive:state()};
    if(neg) {
      if(!part.positive || part.negative) fail();
      part={negative:part.positive};
    }
    const op=tokens[i];
    if(op!=="|" && op!=="=>") return part;
    i++;
    const other=expr(depth+1,false);
    if(part.positive&&part.negative || other.positive&&other.negative) fail();
    if(op==="=>") {
      if(!part.positive || !other.positive) fail();
      return {negative:part.positive,positive:other.positive};
    }
    if(!!part.positive===!!other.positive) fail();
    return {...part,...other};
  };
  try {
    const result=expr();
    if(i!==tokens.length || result.positive&&result.negative&&
      result.positive.length!==result.negative.length)return null;
    return {...result,encoding};
  } catch {return null;}
}

function geometry(slots,layout) {
  // A base is a pair of terms. Equal offsets from *different* variables
  // cannot establish either a collision or a separation.
  const groups=new Map(),outside=[],overlaps=[],known=slots.filter(p=>p.id);
  for(const p of known) {
    if(!groups.has(p.key)) groups.set(p.key,{layout,key:p.key,cells:new Map(),members:[],h:0,w:0});
    const group=groups.get(p.key);
    group.members.push(p);
    group.h=Math.max(group.h,p.row+p.h);
    group.w=Math.max(group.w,p.col+p.w);
    if(p.row+p.h>layout.rows || p.col+p.w>layout.cols) outside.push(p);
    for(const [dr,dc] of p.shape) {
      const row=p.row+dr, col=p.col+dc, ij=row+","+col;
      if(!group.cells.has(ij)) group.cells.set(ij,{row,col,occupants:[]});
      const cell=group.cells.get(ij);
      cell.occupants.push(p);
      if(cell.occupants.length===2) overlaps.push({...cell,key:p.key});
    }
  }
  return {slots,known,groups,outside,overlaps,
    ground:known.length===slots.length && groups.size===1 && groups.has(abs),
    clash:!!(outside.length || overlaps.length)};
}

const equal=(a,b)=>a.id&&b.id ? a.key===b.key&&a.row===b.row&&a.col===b.col :
  !!a.variable && a.variable===b.variable;

function compare(a,b,layout) {
  const changes=[],holes=[],before=[],after=[];
  for(let j=0;j<layout.slots.length;j++) {
    const from=a.slots[j],to=b.slots[j];
    if(equal(from,to)) continue;
    if(layout.slots[j].hole) {
      holes.push(layout.slots[j].id);
      before.push(from); after.push(to);
      continue;
    }
    if(!from.id || !to.id || from.key!==to.key) return {changes:[],unknown:true};
    changes.push({id:from.id,dr:to.row-from.row,dc:to.col-from.col});
  }
  const addresses=terms=>terms.map(p=>[p.key,p.row,p.col].join(",")).sort().join(";");
  const swap=!changes.length && holes.length>1 && before.every(p=>p.id) && after.every(p=>p.id)
    && addresses(before)===addresses(after);
  return {changes,swap,holes};
}

function moveText(move,en) {
  const {id,dr,dc}=move;
  const vertical=dr ? (dr<0?(en?"up":"上"):(en?"down":"下")) : "";
  const horizontal=dc ? (dc<0?(en?"left":"左"):(en?"right":"右")) : "";
  const steps=[];
  if(vertical) steps.push(vertical+(en?" ":"移 ")+Math.abs(dr));
  if(horizontal) steps.push(horizontal+(en?" ":"移 ")+Math.abs(dc));
  return id+" "+steps.join(en?", ":"、")+(en?"":" 格");
}

const ink="#173452",muted="#536e83",red="#b32e39",teal="#087364";
const shade=p=>p.hole?["#f8fbff","#688097"]:p.w===p.h && p.h>1?["#c8deff","#174b9d"]:
  p.h>p.w?["#c8eee7","#126758"]:p.w>p.h?["#fde5ae","#8c5313"]:["#e1dcfa","#6043a0"];

// Individual cell ownership keeps an overlap visible even if one block
// completely covers another. For unclashed pieces draw one continuous tile.
function grid(g,group,cx,cy,maxWidth,maxHeight,changed) {
  const fixed=group.key===abs;
  const {layout}=group;
  const rows=fixed?layout.rows:Math.min(layout.rows,group.h);
  const cols=fixed?layout.cols:Math.min(layout.cols,group.w);
  const unit=Math.min(maxWidth/cols,maxHeight/rows,fixed?42:54);
  const x=cx-unit*cols/2,y=cy-unit*rows/2;
  const X=c=>x+unit*c, Y=r=>y+unit*r;
  const font=Math.min(18,unit*.52);
  for(let r=0;r<rows;r++) for(let c=0;c<cols;c++) {
    const inset=Math.min(.8,unit*.09);
    g.rect(X(c)+inset,Y(r)+inset,unit-2*inset,unit-2*inset,"#edf2f7","none",3);
    if(!group.cells.has(r+","+c)) g.circle(X(c+.5),Y(r+.5),Math.min(1.6,unit*.15),"#b7c7d6");
  }
  for(const p of group.members) {
    const [fill,stroke]=shade(p);
    const active=changed.has(p.id);
    const available=[];
    for(const [dr,dc] of p.shape) {
      const r=p.row+dr,c=p.col+dc;
      if(r<rows && c<cols && group.cells.get(r+","+c).occupants.length===1) available.push([r,c]);
    }
    if(!available.length) continue;
    const whole=p.rect && available.length===p.shape.length;
    const tile=(r,c,w,h)=>{
      const inset=Math.min(1.3,unit*.11);
      g.rect(X(c)+inset,Y(r)+inset,w*unit-2*inset,h*unit-2*inset,fill,stroke,4);
      if(active) g.line(X(c+.14),Y(r+.12),X(c+w-.14),Y(r+.12),stroke,Math.min(2.5,unit*.1));
    };
    if(p.rect && p.row+p.h<=rows && p.col+p.w<=cols) tile(p.row,p.col,p.w,p.h);
    else {
      for(const [r,c] of available) tile(r,c,1,1);
      // Bridge adjacent cells of one irregular footprint. Never cross a
      // conflict marker or join neighbours merely because their colors match.
      if(!p.rect) {
        const cells=new Set(available.map(([r,c])=>r+","+c));
        for(const [r,c] of available) {
          if(cells.has(r+","+(c+1))) g.line(X(c+.7),Y(r+.5),X(c+1.3),Y(r+.5),fill,unit*.47);
          if(cells.has((r+1)+","+c)) g.line(X(c+.5),Y(r+.7),X(c+.5),Y(r+1.3),fill,unit*.47);
        }
      }
    }
    const u=whole?X(p.col+p.w/2):X(available[0][1]+.5);
    const v=whole?Y(p.row+p.h/2):Y(available[0][0]+.5);
    const labelWidth=unit*(whole?p.w:1)*.8;
    const size=Math.min(font,labelWidth/(p.id.length*.74));
    if(size>=6) g.text(u,v+size*.32,p.id,size,stroke,active?750:600);
    else if(unit>=12) g.text(u,v+font*.3,"…",font,stroke);
  }
  for(const {row:r,col:c,occupants} of group.cells.values()) {
    if(occupants.length<2 || r>=rows || c>=cols) continue;
    const inset=Math.min(1,unit*.1);
    g.rect(X(c)+inset,Y(r)+inset,unit-2*inset,unit-2*inset,"#fce2df",red,4);
    for(const d of [0,1]) {
      g.line(X(c+.27),Y(r+(d ? .73 : .27)),X(c+.73),Y(r+(d ? .27 : .73)),red,Math.min(2.6,unit*.15));
    }
  }
  if(fixed && unit>=25) {
    for(let r=0;r<rows;r++) g.text(x-10,Y(r+.5)+4,String(r+1),13,muted);
    for(let c=0;c<cols;c++) g.text(X(c+.5),y-4,String(c+1),13,muted);
  }
}

function panel(g,board,x,width,caption,keys,changed,en) {
  const t=(zh,eng)=>en?eng:zh;
  g.rect(x,5,width,230,"#f9fbfe","#dce6f0",12);
  g.text(x+width/2,28,caption,17,ink,680);
  const n=keys.length;
  const cellWidth=(width-18)/n;
  keys.forEach((key,i)=>{
    const cx=x+9+cellWidth*(i+.5);
    const group=board.groups.get(key);
    const name=key===abs?t("固定坐标","Fixed grid"):
      t("相对位置","Relative")+(n>1?" "+String.fromCharCode(65+i):"");
    if(i) g.line(cx-cellWidth/2,49,cx-cellWidth/2,201,"#cedae7",1,"3 4");
    if(group) grid(g,group,cx,127,cellWidth-8,158,changed);
    else g.text(cx,130,"—",18,muted);
    const collisions=board.overlaps.filter(c=>c.key===key);
    const issue=collisions.find(c=>equal(...c.occupants))||collisions[0];
    if(issue && n===1) {
      const [a,b]=issue.occupants;
      const suffix=collisions.length>1?t(" 等"," +"):"";
      const compact=s=>s.length>5?s.slice(0,4)+"…":s;
      g.text(cx,224,name+" · "+compact(a.id)+" × "+compact(b.id)+suffix,13,red,650);
    } else g.text(cx,224,name,n>1?14:15,muted,550);
  });
}

function indexInput(index,node,body){
  if(node.role!=="input" || body.length>24576 || !body.includes(","))return;
  const parsed=parse(body);
  if(parsed)profiles.add(index,node,parsed);
}
const inferredLayouts=new WeakMap();
function decode(body,profile,index,pos) {
  if(profile===undefined&&!profiles.has(index))return null;
  const parsed=parse(body);
  if(!parsed)return null;
  const {encoding,positive,negative}=parsed;
  const key=encoding.predicate+"/"+(positive||negative).length;
  let layout,inferred;
  try{
    if(profile===undefined){
      inferred=profiles.infer(index,pos,key);
      if(inferred===null)return {unresolved:true};
      if(!inferred)return null;
      if(!inferredLayouts.has(inferred))inferredLayouts.set(inferred,schema(inferred.profile,true));
      layout=inferredLayouts.get(inferred);
    }else layout=schema(profile);
  }catch{return null;}
  return applyLayout(parsed,layout)?{layout,parsed,inferred}:null;
}
function applyLayout(parsed,layout){
  if(!parsed)return null;
  const {encoding,positive,negative}=parsed;
  for(const [field,value] of Object.entries(encoding))if(layout[field]!==value)return null;
  for(const slots of [positive,negative]){
    if(!slots)continue;
    if(slots.length!==layout.slots.length)return null;
    for(const [i,item] of slots.entries()){
      if(!item.id)continue;
      const piece=layout.slots[i];
      if(item.id!==piece.id)return null;
      Object.assign(item,piece);
    }
  }
  return parsed;
}

function read(ctx) {
  const result=ctx.boardState||decode(ctx.body,ctx.profile);
  if(!result?.layout)return null;
  const {layout,parsed,inferred}=result;
  const en=!!ctx.en,t=(zh,english)=>en?english:zh;
  const size=t(layout.rows+" 行 × "+layout.cols+" 列",layout.rows+" rows × "+layout.cols+" columns");
  const rule=!!(parsed.positive && parsed.negative), negative=!parsed.positive;
  const kind=rule?"rule":negative?"goal":"position";
  const now=geometry(parsed.positive||parsed.negative,layout);
  let previous=rule?geometry(parsed.negative,layout):null;
  // A direct same-polarity parent can supply a comparison, not a historical
  // sequence of positions. Never infer causality from neighboring choices.
  if(!rule && ctx.parents?.length<=12) {
    const other=ctx.parents.map(p=>applyLayout(parse(p?.body),layout)).filter(p=>p&&
      (negative ? p.negative&&!p.positive : p.positive&&!p.negative));
    if(other.length===1) previous=geometry(other[0].negative||other[0].positive,layout);
  }
  const boards=rule?[previous,now]:[now];
  const ground=boards.every(b=>b.ground);
  const flags=[kind,ground?"ground":"symbolic"];
  // All colliding cells are marked. To explain one witness, prefer two
  // physical blocks sharing an anchor, then other piece / blank conflicts.
  let collision;
  for(const board of boards) for(const cell of board.overlaps) {
    const ps=cell.occupants;
    for(let i=0;i<ps.length;i++) for(let j=i+1;j<ps.length;j++) {
      const a=ps[i],b=ps[j];
      const rank=(a.hole||b.hole ? 2 : 0)+(equal(a,b) ? 0 : 1);
      if(!collision || rank<collision.rank) collision={board,cell,a,b,rank};
    }
  }
  const out=boards.find(b=>b.outside.length);
  const conflict=!!(collision||out);
  if(conflict) flags.push("conflict");
  if(boards.some(b=>b.overlaps.some(c=>c.occupants.filter(p=>!p.hole).length>=2))) flags.push("overlap");
  if(boards.some(b=>b.overlaps.some(c=>c.occupants.some(p=>p.hole)))) flags.push("hole-conflict");
  if(out) flags.push("bounds");
  const comparable=previous && (rule || !negative&&previous.ground&&now.ground);
  const {changes,swap,holes}=comparable?compare(previous,now,layout):{changes:[]};
  if(changes.length>1 || changes.some(m=>Math.abs(m.dr)+Math.abs(m.dc)>1)) flags.push("compound");
  if(swap) flags.push("swap");
  const changed=new Set(changes.map(m=>m.id));
  const moves=changes.map(m=>moveText(m,en));
  const moveSummary=moves.slice(0,3).join(t("，",", "))+(moves.length>3?"…":"");
  const focus=now.known.filter(p=>!p.hole);
  const first=focus[0]||now.known[0];
  const at=(key,row,col)=>key===abs?t("第 "+(row+1)+" 行第 "+(col+1)+" 列","row "+(row+1)+", col "+(col+1)):
    t("相对偏移 (+"+row+", +"+col+")","offset (+"+row+", +"+col+")");
  const anchor=at(first.key,first.row,first.col);
  let title,tag,explain,heading,details=[];
  const scope=rule?t("条件 → 推论","Premise → result"):negative?t("排除条件","Excluded pattern"):t("局面","Position");
  if(rule) {
    tag=flags.includes("compound")?t("组合规则","Compound rule"):t("移动规则","Transition");
    heading=t("位置变化","Displacements");
    title=moves.length?t("规则要求 "+moveSummary,"Rule requires "+moveSummary):t("从一个局面条件推出另一个","A rule relates two board patterns");
    explain=t("左侧条件成立时，规则推出右侧的局面。选中规则并不表示已经移动了棋子。",
      "If the left pattern holds, the rule yields the right one. Choosing this rule does not mean a move has been played.");
    details=moves.slice(0,3);
  } else if(negative) {
    tag=ctx.node?.role==="goal"?t("目标的反面","Negated goal"):t("否定条件","Negative condition");
    heading=t("排除这种摆法","Excluded pattern");
    title=focus.length===1 && now.known.length===1?t("排除 "+first.id+" 的左上角在"+anchor+"的局面","Exclude "+first.id+" anchored at "+anchor):
      t("排除这些位置同时出现的局面","Exclude boards matching all these positions");
    explain=(previous?t("左边是上游排除的条件，右边是这一步排除的条件。","Left is a parent exclusion. Right is the new exclusion. "):"")+
      t("这里是否定句。若另一路能推出符合这些条件的局面，两条线索就会冲突。",
        "This is a negative clause. A matching positive board would contradict it.");
    details=focus.length===1 && now.known.length===1?[first.id,anchor]:[
      t("指定 "+focus.length+" 块棋子",focus.length+" pieces specified"),
      t("指定 "+(now.known.length-focus.length)+" 个空位",(now.known.length-focus.length)+" blanks specified")];
  } else {
    tag=ground?t("具体局面","Ground board"):t("局面条件","Board pattern");
    heading=moves.length?t("位置变化","Displacements"):t("棋盘组成","Board contents");
    const full=layout.area===layout.rows*layout.cols;
    const count=layout.slots.length-layout.holes;
    const contents=t(count+" 块棋子"+(layout.holes?"和 "+layout.holes+" 个空位":""),
      count+" block"+(count===1?"":"s")+(layout.holes?" and "+layout.holes+" blank"+(layout.holes===1?"":"s"):""));
    title=moves.length?t("与上游局面相比，"+moveSummary,"From the parent board, "+moveSummary):
      ground?t(contents+(full?"填满了棋盘":"的位置已给出"),(full?"Board filled with ":"Positions given for ")+contents):
      t("这条公式描述一组位置条件","This formula describes a board pattern");
    explain=moves.length?t("左边来自直接引用的局面，右边是新推得的摆法。可对照原式核查每个位置。",
      "The left board comes from a direct premise. The right one is the new conclusion. Check each position against the formulas."):
      t("彩色格标出棋子占据的位置。"+(layout.holes?"白色格表示有名字的空位。":"")+"证明器可以用这个局面继续推理。",
        "Colored tiles show where the pieces sit. "+(layout.holes?"White cells are named blanks. ":"")+"The prover can use this board in further deductions.");
    details=moves.length?moves.slice(0,3):[t(focus.length+" 块棋子",focus.length+" pieces"),t((now.known.length-focus.length)+" 个空位",(now.known.length-focus.length)+" empty cells")];
  }
  if(swap) {
    tag=t("空位换名","Blank relabeling");
    title=t("只交换了 "+holes.length+" 个空位的名字，棋子都没动","Only the names of "+holes.length+" empty cells change");
    heading=t("空位换名","Relabel blanks");
    const names=holes.length===2?holes.join("  ↔  "):holes.slice(0,3).join(", ")+(holes.length>3?"…":"");
    details=[names,t("棋子不动","Blocks unchanged")];
    explain=t("两种写法给同一组空位重新分配了名字。棋盘上的实体位置保持不变，搜索记录里却有了不同的公式。",
      "The same empty cells have different names. The written formula changes without moving any physical piece.");
  }
  if(conflict) {
    const where=rule?((collision?.board||out)===previous?t("前提","premise"):t("结论","result")):t("该条件","pattern");
    tag=t("占位冲突","Board conflict");
    if(collision) {
      const {key,row,col}=collision.cell;
      const {a,b}=collision;
      const hole=a.hole||b.hole;
      const place=at(key,row,col);
      heading=hole?t("空位冲突","Blank conflict"):t("棋子重叠","Blocks overlap");
      details=[a.id+"  ×  "+b.id,place];
      const pretty=p=>(p.hole?"空位":!p.rect?"棋子":p.w===p.h?(p.w===1?"小块":"方块"):p.w>p.h?"横块":"竖块")+" "+p.id;
      title=t(where+"里，"+pretty(a)+" 和"+pretty(b)+" 占了同一格",
        "In the "+where+", "+a.id+" and "+b.id+" share a cell");
      explain=t("冲突发生在"+place+"，图中用红叉标出范围内的重叠。"+(hole?"同一格无法同时分给这两个标记。":"两块实体无法同时摆在这里。"),
        "Conflict at "+place+". Crosses mark overlaps in view. "+(hole?"These two markers need distinct cells. ":"Two blocks cannot both occupy it. "));
    } else {
      const p=out.outside[0];
      heading=t("位置越界","Outside grid");
      title=t(where+"里，"+p.id+" 超出棋盘","In the "+where+", "+p.id+" extends outside the board");
      details=[p.id,size];
      explain=t("在非负坐标下，这个位置已超出边界。图中只显示棋盘范围内的部分。",
        "With nonnegative coordinates, this position exceeds the grid. Only the part inside the grid is shown. ");
    }
    if(rule && moves.length) explain+=t("规则要求 "+moveSummary+"。","Formula offsets give "+moveSummary+". ");
    if(rule && previous.clash && now.clash) explain+=t("前后都有占位冲突。","Both sides have board conflicts. ");
    if(out && collision) explain+=t("另有位置越界。","Some positions are also out of bounds. ");
    if(negative) explain+=t("此处排除的是这种摆法。","This clause excludes that pattern. ");
    explain+=t("这只能说明摆不出来，不能据此判断推理是否有用。",
      "A physically impossible pattern alone says nothing about the usefulness of a deduction.");
  }
  const keysFor=b=>{
    const priority=[b.overlaps[0]?.key,abs,...b.groups.keys()];
    return [...new Set(priority)].filter(k=>b.groups.has(k)).slice(0,2);
  };
  let keys=keysFor(now),old=previous&&keysFor(previous);
  // Align shared variable frames on either side of a rule only. Variables
  // from two different clauses are local to their own quantifiers.
  if(rule) {
    const both=[...new Set([collision?.cell.key,...old,...keys].filter(Boolean))];
    if(both.length<=2) old=keys=both;
    for(const key of both) {
      const a=previous.groups.get(key),b=now.groups.get(key);
      if(!a || !b) continue;
      a.h=b.h=Math.max(a.h,b.h);
      a.w=b.w=Math.max(a.w,b.w);
    }
  }
  const shown=previous?[previous,now]:[now];
  const variableFrames=shown.some(b=>[...b.groups.keys()].some(k=>k!==abs));
  const hidden=shown.some(b=>b.groups.size>2);
  const signature=layout.predicate+"/"+layout.slots.length;
  let basis;
  if(inferred){
    flags.push("inferred");
    basis=t("依据 "+inferred.inputs.length+" 条可见输入推断 "+signature+" 的布局为 "+size+"。假设矩形平移时整条边与空位交换，并核对完整局面无重叠、无缺格。",
      "Inferred "+size+" for "+signature+" from "+inferred.inputs.length+" visible inputs. Assumes rectangles exchange a full edge with blanks. Ground layouts tile the grid exactly.");
  }else basis=t("按轨迹的 x-board 声明解读 "+signature+"，棋盘为 "+size+"。",
    "Trace x-board declaration for "+signature+" gives "+size+".");
  if(layout.zero)basis+=t(layout.zero+" 对应 0。"," "+layout.zero+" means zero.");
  if(layout.successor)basis+=t(layout.successor+" 表示后继。"," "+layout.successor+" means successor.");
  basis+=t("图中从 (1, 1) 计数。"," Display starts at (1, 1).");
  if(layout.integers) basis+=t("整数坐标从 0 开始。"," Integer coordinates start at zero.");
  if(!ground || layout.area<layout.rows*layout.cols) basis+=t("浅色点表示未标明占用的格。"," Dots indicate unspecified cells.");
  basis+=t("格内放不下的名称会省略，详见原式。"," Labels that do not fit are omitted. See the original formula.");
  if(variableFrames) basis+=t("相对图只比较同一组变量的偏移，不同原点分开画。"," Relative panels compare offsets from a shared variable pair. Separate origins stay separate.");
  if(hidden) basis+=t("每侧最多展示两组原点，其余见完整公式。"," At most two origins per panel. See the formula for all others.");
  const draw=g=>{
    const paired=!!previous;
    const center=paired?360:525;
    if(paired) {
      panel(g,previous,6,228,rule?t("如果","If"):negative?t("上游条件","Prior exclusion"):t("上游局面","Parent board"),old,changed,en);
      panel(g,now,486,228,rule?t("那么","Then"):negative?t("本步条件","New exclusion"):t("推得局面","Derived board"),keys,changed,en);
    } else panel(g,now,12,342,scope,keys,changed,en);
    const color=conflict?red:teal;
    const w=paired?222:294, x=center-w/2;
    g.rect(x,37,w,157,conflict?"#fff4f2":"#eff8f6",conflict?"#f2cdc9":"#d1eae4",12);
    g.text(center,68,heading,18,color,720);
    g.line(x+22,82,x+w-22,82,conflict?"#efc3bd":"#bcded7",1);
    const rows=details.length?details:[scope];
    rows.forEach((line,j)=>{
      const text=line.length>26?line.slice(0,24)+"…":line;
      const size=Math.min(j===0?20:17,(w-22)/Math.max(1,Array.from(text).reduce((n,ch)=>n+(ch.charCodeAt(0)>127?1:.68),0)));
      g.text(center,details.length<=2?123+34*j:113+29*j,text,size,j===0?color:ink,j===0?700:550);
    });
    if(paired) g.arrow(center-54,213,center+54,213,conflict?red:teal);
    else g.text(center,218,conflict?t("仅为棋盘几何检查","Geometry check only"):
      ground?t("棋块位置已全部给出","All pieces located"):t("未指定处保留未知","Other cells left unspecified"),15,muted);
  };
  return {kind:"board",title,explain,basis,tag,flags,draw};
}

const api={read,indexInput,decode,matches:(body,profile)=>!!decode(body,profile)};
if(typeof window!=="undefined") window.PTSemBoard=api;
if(typeof module!=="undefined" && module.exports) module.exports=api;
})();
