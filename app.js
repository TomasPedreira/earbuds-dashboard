"use strict";
const $=id=>document.getElementById(id);
const money=n=>n==null||!Number.isFinite(n)?"—":new Intl.NumberFormat("pt-PT",{style:"currency",currency:"EUR"}).format(n);
const dec=(n,d=1)=>n==null||!Number.isFinite(n)?"—":new Intl.NumberFormat("pt-PT",{minimumFractionDigits:d,maximumFractionDigits:d}).format(n);
const esc=s=>String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const norm=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const readNum=s=>s==null||String(s).trim()===""?null:Number(String(s).replace(",",".").replace("−","-"));
const fmtDate=s=>{if(!s)return "—";const p=s.split("-");return p.length===3?p[2]+"/"+p[1]+"/"+p[0]:s};
const safeUrl=url=>{try{const u=new URL(url);return /^https?:$/.test(u.protocol)?esc(u.href):"#"}catch{return "#"}};
const link=(url,label)=>url?'<a class="sourceLink" href="'+safeUrl(url)+'" target="_blank" rel="noopener noreferrer">'+esc(label)+' →</a>':"—";
const modelBtn=name=>'<button class="model-link" data-model="'+esc(name)+'">'+esc(name)+'</button>';
const empty=message=>'<div class="empty">'+esc(message)+'</div>';
const colors=["#2864c7","#c66a36","#178678"];
let db, models, rows, latest, mode="general", weights=[], activeCompare=[];
function parseCSV(input){
  const text=input.replace(/^\uFEFF/,"");let cells=[],field="",quoted=false,results=[];
  for(let i=0;i<text.length;i++){const ch=text[i];
    if(quoted){if(ch==='"'&&text[i+1]==='"'){field+='"';i++}else if(ch==='"'){quoted=false}else field+=ch}
    else if(ch==='"'&&field===""){quoted=true}
    else if(ch===";"){cells.push(field);field=""}
    else if(ch==="\n"||ch==="\r"){if(ch==="\r"&&text[i+1]==="\n")i++;cells.push(field);if(cells.some(x=>x!==""))results.push(cells);cells=[];field=""}
    else field+=ch
  }
  if(quoted)throw Error("CSV com aspas incompletas");
  if(field!==""||cells.length){cells.push(field);results.push(cells)}
  const headers=results.shift();
  if(!headers||!headers.includes("modelo")||!headers.includes("preco_eur"))throw Error("Cabeçalho CSV inválido");
  return results.map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]??""])));
}
const getModel=name=>models.get(name);
function parsed(row){return {...row,price:readNum(row.preco_eur),shipping:readNum(row.portes_eur)}}
function total(row){return row.shipping==null?null:row.price+row.shipping}
function isObserved(r){return norm(r.estado)==="observado"}
function isMarketplace(r){return norm(r.estado)==="marketplace"}
function allowed(r,kind){return kind==="all"||isObserved(r)||(kind==="available"&&isMarketplace(r))}
function minByModel(rr){let map=new Map();for(const r of rr){if(!map.has(r.modelo)||r.price<map.get(r.modelo).price)map.set(r.modelo,r)}return [...map.values()]}
function expired(r){const today=new Date().toISOString().slice(0,10);return norm(r.disponibilidade).includes("off10 ate 14/12")&&today>"2026-12-14"}
function lastAmong(rr){if(!rr.length)return null;const day=rr.map(r=>r.data).sort().at(-1);return rr.filter(r=>r.data===day).sort((a,b)=>a.price-b.price)[0]}
function latestFor(name,includeMarket=false,excludeExpired=false){
  return lastAmong(rows.filter(x=>x.modelo===name&&(isObserved(x)||(includeMarket&&isMarketplace(x)))&&(!excludeExpired||!expired(x))))
}
function priceFor(name){return latestFor(name,true,true)||lastAmong(rows.filter(r=>r.modelo===name&&!expired(r)))}
function priceLabel(row){if(!row)return "Sem registo";if(isObserved(row))return "Observado";if(isMarketplace(row))return "Marketplace";return row.estado[0].toUpperCase()+row.estado.slice(1)}
function priceMeta(row,withStore=true){return row?(withStore?row.loja+" · ":"")+fmtDate(row.data).slice(0,5)+" · "+priceLabel(row):"Sem preço confirmado"}
function curveStatus(m){const r=m.response;if(r?.rawDb||r?.db)return (r.kind==="proxy"?"Ref. Lightning":r.kind==="shared"?"Partilhado":r.kind==="digitized"?"Digitalizado ≈":"Medido")+" · "+(r.rawDb||r.db).filter(v=>v!=null).length+" pts";return r?.source?"Curva externa":"Sem curva publicada"}
function curveLink(m,label="Ver curva"){return m.response?.source?link(m.response.source,label):""}
function curveGroup(m){return m.response?.group||"Fonte não identificada"}
const curveInfo=m=>m.response?.note||"";

function stateChip(row){return '<span class="state '+esc(norm(row.estado))+'">'+esc(row.estado)+'</span>'}
function fillSelect(id,items,selected,optional=false){const el=$(id);el.innerHTML=(optional?'<option value="">—</option>':"")+items.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join("");el.value=selected??items[0]??""}
function legend(list){return '<div class="plotLegend">'+list.map((m,i)=>'<span><span class="legendDot" style="background:'+colors[Math.max(0,activeCompare.indexOf(m))]+'"></span>'+esc(m.name)+'</span>').join("")+'</div>'}
function plotBase(w,h,content,aria){return '<svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="'+esc(aria)+'" xmlns="http://www.w3.org/2000/svg">'+content+'</svg>'}
let third=false, budgetLimit=null, showAll=false, currentCatalog=[], scatterModel=null;
const smallScreen=()=>typeof window.matchMedia==="function"&&window.matchMedia("(max-width: 600px)").matches;
const inBudget=m=>budgetLimit===null||(priceFor(m.name)?.price??Infinity)<=budgetLimit;
const fit=m=>m.fit==="Aberto"?"Aberto":"Vedado";
const h=n=>Number.isFinite(n)?dec(n,Number.isInteger(n)?0:1)+" h":"—";
const val=(n,unit="")=>n==null?"—":dec(n)+unit;
const color=m=>colors[activeCompare.indexOf(m)];
const titleDot=m=>'<span class="legendDot" style="background:'+color(m)+'"></span>';
const signed=(n,format)=>Math.abs(n)<1e-8?format(0):(n>0?"+":"−")+format(Math.abs(n));
const selectedNames=()=>["modelA","modelB",...(third?["modelC"]:[])].map(id=>$(id).value).filter(Boolean);
const dateShort=s=>fmtDate(s).slice(0,5);
const offerTag=r=>r?(!isObserved(r)?priceLabel(r):norm(r.disponibilidade).includes("off10 ate 14/12")?"OFF10":""):"";
const selectName=(id,defaultValue)=>fillSelect(id,db.models.map(m=>m.name).sort((a,b)=>a.localeCompare(b,"pt")),defaultValue);
function syncChoices(){
 const ids=third?["modelA","modelB","modelC"]:["modelA","modelB"];
 const used=ids.map(id=>$(id).value);
 ids.forEach((id,i)=>Array.from($(id).options).forEach(o=>o.disabled=used.some((n,j)=>j!==i&&n===o.value)));
}
function setThird(on){
 third=on;$("thirdSelect").hidden=!on;$("addThird").hidden=on;
 if(on&&selectedNames().slice(0,2).includes($("modelC").value))$("modelC").value=db.models.find(m=>![ $("modelA").value,$("modelB").value ].includes(m.name)).name;
 syncChoices();renderCompare();
}
function renderCompare(){
 syncChoices();activeCompare=[...new Set(selectedNames())].map(getModel).filter(Boolean);renderSummary();renderFreq();renderMdaq();renderSpec();renderCatalog();renderRankings();
}
function renderSummary(){
 const list=activeCompare,p=list.map(m=>priceFor(m.name)),delta=list.length===2;
 $("compareSummary").classList.toggle("three-models",list.length===3);$("specWrap").classList.toggle("three-models",list.length===3);
 const numberRow=(name,fn,format,cls="")=>{
  const vals=list.map(fn);
  return '<tr><th scope="row">'+name+'</th>'+vals.map(v=>'<td class="'+cls+'">'+(v==null?"—":format(v))+'</td>').join("")+(delta?'<td class="delta">'+(vals.every(v=>Number.isFinite(v))?signed(vals[1]-vals[0],format):"—")+'</td>':"")+'</tr>';
 };
 let head='<thead><tr><th></th>'+list.map(m=>'<th scope="col">'+titleDot(m)+esc(m.name)+'</th>').join("")+(delta?'<th class="delta" title="Segundo menos primeiro">Δ</th>':"")+'</tr></thead>';
 let body='<tr><th scope="row">Preço</th>'+p.map(r=>'<td class="price-cell">'+(r?'<a href="'+safeUrl(r.url)+'" target="_blank" rel="noopener" title="'+esc(r.loja+" · "+fmtDate(r.data)+" · "+r.estado+" · "+r.disponibilidade)+'">'+money(r.price)+'</a><small>'+esc(dateShort(r.data)+" · "+r.loja)+(offerTag(r)?"<br>"+esc(offerTag(r)):"")+'</small>':"—")+'</td>').join("")+(delta?'<td class="delta">'+(p.every(Boolean)?signed(p[1].price-p[0].price,money):"—")+'</td>':"")+'</tr>';
 body+=numberRow("Som / 5",m=>m.mdaqs?.[3],v=>dec(v));
 body+=numberRow("Bateria ANC",m=>m.anc?m.batteryANC:null,h);
 body+=numberRow("Sem ANC",m=>m.batteryOff,h);
 body+='<tr><th scope="row">Encaixe</th>'+list.map(m=>'<td class="fit">'+esc(m.fit)+'</td>').join("")+(delta?'<td></td>':"")+'</tr>';
 body+='<tr><th scope="row">ANC</th>'+list.map(m=>'<td>'+ (m.anc?"Sim":"Não")+'</td>').join("")+(delta?'<td></td>':"")+'</tr>';
 $("compareSummary").innerHTML='<table class="compare-table">'+head+'<tbody>'+body+'</tbody></table><div class="summary-note">Preço sem portes · Som: MDAQS'+(delta?' · Δ: segundo − primeiro':'')+'</div>';
}
function normalizedSeries(m){
 const r=m.response;if(!r||!(r.db||r.rawDb))return null;
 const n=r.rawDb?r.rawDb.map(v=>v==null?null:Math.round((v-r.rawDb[r.hz.indexOf(1000)])*10)/10):r.db;
 return {...r,values:n};
}
function renderFreq(){
 const limit=Number($("freqRange").value)||10000,ticks=(smallScreen()?[20,100,250,1000,4000,10000,20000]:[20,50,100,250,500,1000,2000,4000,10000,20000]).filter(f=>f<=limit);
 const data=activeCompare.flatMap(m=>{const series=normalizedSeries(m);return series?[{m,series,points:series.hz.map((f,i)=>({f,v:series.values[i]})).filter(p=>p.f>=20&&p.f<=limit)}]:[]});
 const groups=new Map();for(const d of data){if(!groups.has(d.series.group))groups.set(d.series.group,[]);groups.get(d.series.group).push(d)}
 const values=data.flatMap(d=>d.points.map(p=>p.v).filter(v=>v!=null&&Number.isFinite(v)));
 const low=Math.min(-10,Math.floor(Math.min(...values,0)/10)*10),high=Math.max(10,Math.ceil(Math.max(...values,0)/10)*10);
 const W=smallScreen()?360:600,H=smallScreen()?235:300,l=smallScreen()?32:42,r=smallScreen()?13:17,t=28,b=smallScreen()?30:38,x=f=>l+Math.log(f/20)/Math.log(limit/20)*(W-l-r),y=v=>t+(high-v)/(high-low)*(H-t-b);
 const step=high-low>45?10:5,axisLabel=f=>f>=1000?String(f/1000).replace(".",",")+"k":String(f);
 function plot(group,list){
  const xBass=x(250),xTreble=x(4000),end=W-r,plotH=H-b-t;
  let c='<rect class="band-bass" x="'+l+'" y="'+t+'" width="'+(xBass-l)+'" height="'+plotH+'"><title>Graves: 20–250 Hz</title></rect><rect class="band-treble" x="'+xTreble+'" y="'+t+'" width="'+(end-xTreble)+'" height="'+plotH+'"><title>Agudos: 4–20 kHz</title></rect><text class="band-label" x="'+((l+xBass)/2)+'" y="16" text-anchor="middle">Graves</text><text class="band-label" x="'+((xBass+xTreble)/2)+'" y="16" text-anchor="middle">Médios</text><text class="band-label" x="'+((xTreble+end)/2)+'" y="16" text-anchor="middle">Agudos</text><text x="0" y="12">dB</text><text x="'+(W-2)+'" y="'+(H-2)+'" text-anchor="end">Hz</text>';

  for(let v=low;v<=high+.001;v+=step)c+='<line class="grid '+(v===0?'zero':'')+'" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text text-anchor="end" x="'+(l-7)+'" y="'+(y(v)+4)+'">'+(v>0?"+":"")+v+'</text>';
  ticks.forEach(f=>{c+='<line class="grid" x1="'+x(f)+'" x2="'+x(f)+'" y1="'+t+'" y2="'+(H-b)+'"/><text x="'+x(f)+'" y="'+(H-16)+'" text-anchor="middle">'+axisLabel(f)+'</text>'});
  c+='<line class="band-edge" x1="'+xBass+'" x2="'+xBass+'" y1="'+t+'" y2="'+(H-b)+'"/><line class="band-edge" x1="'+xTreble+'" x2="'+xTreble+'" y1="'+t+'" y2="'+(H-b)+'"/>';
  list.forEach(({m,series,points})=>{
    const col=color(m),dash=["shared","proxy","digitized"].includes(series.kind);
    const segments=[[]];for(const p of points){if(p.v==null||!Number.isFinite(p.v)){if(segments.at(-1).length)segments.push([])}else segments.at(-1).push(p)}
    for(const segment of segments.filter(s=>s.length>1))c+='<polyline class="responseLine" fill="none" stroke="'+col+'" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" '+(dash?'stroke-dasharray="6 4"':"")+' points="'+segment.map(p=>x(p.f)+","+y(p.v)).join(" ")+'"/>';
    points.filter(p=>p.v!=null&&Number.isFinite(p.v)).forEach(p=>{c+='<circle class="responsePoint" cx="'+x(p.f)+'" cy="'+y(p.v)+'" r="2.6" fill="'+col+'"><title>'+esc(m.name+" · "+p.f+" Hz: "+(series.kind==="digitized"?"≈ ":"")+dec(p.v)+" dB")+'</title></circle>'});
  });
  const labels=list.map(({m,series})=>'<span>'+titleDot(m)+esc(m.name)+(series.kind==="proxy"?" (ref.)":series.kind==="shared"?" (part.)":series.kind==="digitized"?" (≈)":"")+'</span>').join("");
  return '<section class="curveGroup"><div class="curveGroupHead">'+esc(group)+" · ref. 1 kHz"+'</div>'+plotBase(W,H,c,"Resposta em frequência · "+group+" · 20 a "+limit+" Hz · dB relativos a 1 kHz")+'<div class="plotLegend">'+labels+'</div></section>';
 }
 const missing=activeCompare.filter(m=>!normalizedSeries(m));
 $("freqChart").innerHTML=(data.length?[...groups].map(([group,list])=>plot(group,list)).join(""):empty("Sem curvas numéricas."))+missing.map(m=>'<p class="no-data">'+esc(m.name)+': '+(m.response?.source?curveLink(m,"Curva externa"):"sem curva publicada")+'</p>').join("");
 $("freqSources").innerHTML=activeCompare.map(m=>'<div class="curveSource">'+titleDot(m)+'<b>'+esc(m.name)+'</b> · '+esc(curveStatus(m))+(curveInfo(m)?'<small>'+esc(curveInfo(m))+'</small>':"")+'<div class="curveLinks">'+curveLink(m,"Curva / fonte")+(m.response?.external?link(m.response.external,m.response.externalLabel||"Outro ensaio"):"")+(m.response?.variantEvidence?link(m.response.variantEvidence,"Variantes"):"")+'</div></div>').join("");
}
function renderMdaq(){
 const list=activeCompare.filter(m=>m.mdaqs),labels=["Timbre","Distorção","Imersão","Global"],W=smallScreen()?360:600,H=smallScreen()?230:300,l=smallScreen()?27:36,r=12,t=25,b=32,y=v=>t+(5-v)/4*(H-t-b);let c="";
 for(let v=1;v<=5;v++)c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(l-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+v+'</text>';
 const group=(W-l-r)/4,bar=Math.min(33,group/(activeCompare.length+1.3));
 labels.forEach((label,i)=>{c+='<text x="'+(l+group*(i+.5))+'" y="'+(H-8)+'" text-anchor="middle">'+label+'</text>';
 activeCompare.forEach((m,j)=>{if(m.mdaqs?.[i]==null)return;const v=m.mdaqs[i],xx=l+group*(i+.5)+(j-activeCompare.length/2)*bar+2,yy=y(v);c+='<rect x="'+xx+'" y="'+yy+'" width="'+(bar-4)+'" height="'+Math.max(1,y(1)-yy)+'" rx="2" fill="'+color(m)+'"><title>'+esc(m.name+" · "+label+": "+dec(v))+'</title></rect><text x="'+(xx+(bar-4)/2)+'" y="'+(yy-5)+'" text-anchor="middle">'+dec(v)+'</text>'})});
 const missing=activeCompare.filter(m=>!m.mdaqs).map(m=>m.name);
 $("mdaqChart").innerHTML=(list.length?'<div class="curveGroupHead">MDAQS · 1–5</div>'+plotBase(W,H,c,"MDAQS · timbre, distorção, imersão e global")+legend(list):empty("Sem MDAQS publicado."))+(missing.length?'<p class="no-data">Sem MDAQS: '+esc(missing.join(", "))+'</p>':"")+(list.some(m=>m.name==="AirPods Pro 2 USB-C")?'<p class="no-data">Pro 2: fonte de ensaio distinta.</p>':"");
 $("mdaqSources").innerHTML='<div class="curveSource">'+list.map(m=>'<div>'+titleDot(m)+esc(m.name)+' · '+link(m.labSource,"Ensaio MDAQS")+(m.response?.kind==="shared"?" · medição partilhada":"")+'</div>').join("")+'</div>';
}
function renderSpec(){
 const list=activeCompare;const value=(n,unit="")=>n==null?"—":dec(n,1)+unit;
 const fields=[
 ["Preço mais recente",m=>{let r=priceFor(m.name);return r?money(r.price)+" ("+fmtDate(r.data)+", "+priceLabel(r)+")":"—"}],
 ["Encaixe",m=>m.fit],["ANC",m=>m.anc?"Sim":"Não"],["MDAQS global",m=>value(m.mdaqs?.[3]," / 5")],
 ["Origem da curva",m=>curveStatus(m)+" · "+(m.response?.group||"—")],["Subgrave · 32 Hz",m=>value(m.frequency?.[0]," dB")],["Grave · 63 Hz",m=>value(m.frequency?.[1]," dB")],["Grave · 125 Hz",m=>value(m.frequency?.[2]," dB")],["Presença · 3,15 kHz",m=>value(m.frequency?.[3]," dB")],["Agudos · 8 kHz",m=>value(m.frequency?.[4]," dB")],["MDAQS timbre",m=>value(m.mdaqs?.[0]," / 5")],["MDAQS distorção",m=>value(m.mdaqs?.[1]," / 5")],["MDAQS imersão",m=>value(m.mdaqs?.[2]," / 5")],["Diâmetro do driver",m=>value(m.driverMm," mm")],["SPL máximo declarado",m=>value(m.maxSPLdB," dB SPL")],["Sensibilidade declarada @ 1 kHz",m=>value(m.sensitivityDbAt1kHz," dB SPL")],
 ["RTINGS graves vs alvo",m=>value(m.rtings?.[0]," dB")],["RTINGS agudos vs alvo",m=>value(m.rtings?.[1]," dB")],
 ["Bateria com ANC",m=>value(m.batteryANC," h")],["Bateria sem ANC",m=>value(m.batteryOff," h")],["Autonomia máx. caixa*",m=>value(m.batteryCase," h")],
 ["Bluetooth",m=>m.bluetooth],["Codecs",m=>m.codecs],["App / integração",m=>m.integration],["Carregamento",m=>m.charging],["Proteção",m=>m.ip],["Notas técnicas",m=>m.notes||"—"]
 ];
 $("specHead").innerHTML='<tr><th>Característica</th>'+list.map(m=>'<th>'+modelBtn(m.name)+'</th>').join("")+'</tr>';
 $("specTable").innerHTML=fields.map(([name,fn])=>'<tr><th scope="row">'+esc(name)+'</th>'+list.map(m=>'<td>'+esc(fn(m))+'</td>').join("")+'</tr>').join("")+'<tr><th scope="row">Fontes</th>'+list.map(m=>'<td>'+link(m.specSource,"Ficha")+'<br>'+link(m.labSource,"Ensaio")+'<br>'+curveLink(m,"Curva")+'</td>').join("")+'</tr><tr><td colspan="'+(list.length+1)+'" class="small muted">* Autonomia total anunciada com caixa, condições podem variar. “—” = não confirmado no conjunto de fontes.</td></tr>';
}
function chooseModel(name){
 if(!getModel(name))return;
 if(!selectedNames().includes(name)){$(third?"modelC":"modelB").value=name;renderCompare()}
 location.hash="#compare";route();
}
function renderCatalog(){
 if(!db)return;
 const q=norm($("catalogSearch").value),sort=$("catalogSort").value||"mdaq",type=$("catalogFit").value;
 const sortValue=m=>sort==="mdaq"?m.mdaqs?.[3]:sort==="price"?priceFor(m.name)?.price:sort==="batteryANC"?m.anc?m.batteryANC:null:sort==="batteryOff"?m.batteryOff:m.name;
 let list=db.models.filter(m=>(!q||norm([m.name,m.brand,m.codecs].join(" ")).includes(q))&&inBudget(m)&&(!type||(type==="open"?m.fit==="Aberto":m.fit!=="Aberto")));
 list.sort((a,b)=>{if(sort==="name")return a.name.localeCompare(b.name,"pt");let av=sortValue(a),bv=sortValue(b);return (sort==="price"?(av??Infinity)-(bv??Infinity):(bv??-Infinity)-(av??-Infinity))||a.name.localeCompare(b.name,"pt")});
 currentCatalog=list;
 $("catalogCount").textContent=list.length;
 const displayed=showAll||q?list:list.slice(0,10);
 $("catalogTable").innerHTML=displayed.length?displayed.map(m=>{
  const p=priceFor(m.name),selected=selectedNames().includes(m.name);
  return '<tr><td>'+modelBtn(m.name)+'<small>'+esc(m.fit)+'</small></td><td class="num">'+money(p?.price)+(p?'<small>'+dateShort(p.data)+(offerTag(p)?" · "+esc(offerTag(p)):"")+'</small>':"")+'</td><td class="num">'+dec(m.mdaqs?.[3])+(m.name==="AirPods Pro 2 USB-C"?'<sup title="Fonte de ensaio distinta">†</sup>':"")+'</td><td class="num">'+(m.anc?h(m.batteryANC):"—")+'</td><td><button class="pick '+(selected?'selected':'')+'" data-compare="'+esc(m.name)+'" aria-label="Comparar '+esc(m.name)+'" title="Comparar '+esc(m.name)+'">'+(selected?'✓':'+')+'</button></td></tr>';
 }).join(""):'<tr><td colspan="5" class="empty">Nenhum modelo.</td></tr>';
 $("showMore").hidden=!!q||list.length<=10;$("showMore").textContent=showAll?"Mostrar 10":"Ver todos ("+list.length+")";
 renderScatter();
}
function renderScatter(){
 const points=currentCatalog.flatMap(m=>{const p=priceFor(m.name);return m.mdaqs?.[3]!=null&&p?[{m,p}]:[]});
 if(!points.length){$("scatterChart").innerHTML=empty("Sem modelos com preço e MDAQS.");$("scatterSelection").innerHTML="";return}
 const W=smallScreen()?360:780,H=smallScreen()?265:400,l=smallScreen()?33:48,r=smallScreen()?13:25,t=30,b=43,maxX=Math.max(60,Math.ceil(Math.max(...points.map(d=>d.p.price))/25)*25),minY=Math.floor(Math.min(...points.map(d=>d.m.mdaqs[3]))*2)/2-.5, x=v=>l+v/maxX*(W-l-r),y=v=>H-b-(v-minY)/(5-minY)*(H-t-b);
 let c='<text x="0" y="12">MDAQS</text><text x="'+(W-1)+'" y="'+(H-2)+'" text-anchor="end">€</text>';
 for(let v=Math.max(1,minY);v<=5.001;v+=.5)c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(l-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+dec(v)+'</text>';
 const incr=maxX<=100?20:maxX<=200?50:100;for(let p=0;p<=maxX;p+=incr)c+='<line class="grid" x1="'+x(p)+'" x2="'+x(p)+'" y1="'+t+'" y2="'+(H-b)+'"/><text x="'+x(p)+'" y="'+(H-16)+'" text-anchor="middle">'+p+'</text>';
 points.forEach(({m,p})=>{c+='<circle class="node" role="button" tabindex="0" data-scatter="'+esc(m.name)+'" cx="'+x(p.price)+'" cy="'+y(m.mdaqs[3])+'" r="'+(scatterModel===m.name?8:6)+'" fill="'+(m.brand==="Apple"?"#2864c7":"#8796ab")+'" stroke="white" stroke-width="1.5" aria-label="'+esc(m.name+", "+money(p.price)+", MDAQS "+dec(m.mdaqs[3]))+'"><title>'+esc(m.name+" · "+money(p.price)+" · "+dec(m.mdaqs[3]))+'</title></circle>'});
 $("scatterChart").innerHTML=plotBase(W,H,c,"Preço registado e MDAQS por modelo")+'<div class="plotLegend"><span><span class="legendDot" style="background:#2864c7"></span>Apple</span><span><span class="legendDot" style="background:#8796ab"></span>Outras marcas</span></div>';
 const s=points.find(d=>d.m.name===scatterModel);
 $("scatterSelection").innerHTML=s?modelBtn(s.m.name)+' · '+money(s.p.price)+' · '+dec(s.m.mdaqs[3])+' / 5 &nbsp; <button class="pick" data-compare="'+esc(s.m.name)+'" aria-label="Comparar '+esc(s.m.name)+'">+</button>':"";
}
const rankMetrics={
 overall:{label:"MDAQS / 5",value:m=>m.mdaqs?.[3],max:5,format:v=>dec(v),explain:"Estimativa da qualidade sonora percebida, combinando timbre, distorção e imersão. Quanto maior, melhor."},
 timbre:{label:"Timbre / 5",value:m=>m.mdaqs?.[0],max:5,format:v=>dec(v),explain:"Fidelidade do equilíbrio dos graves, médios e agudos e do detalhe temporal do áudio. Quanto maior, melhor."},
 distortion:{label:"Distorção / 5",value:m=>m.mdaqs?.[1],max:5,format:v=>dec(v),explain:"Limpeza do sinal perante distorções e ruído acrescentado. Uma nota maior significa menos degradação percebida; não é THD%."},
 immersion:{label:"Imersão / 5",value:m=>m.mdaqs?.[2],max:5,format:v=>dec(v),explain:"Definição e localização das fontes sonoras no espaço. Quanto maior, melhor."},
 batteryANC:{label:"Horas",value:m=>m.anc?m.batteryANC:null,format:h,explain:"Autonomia anunciada dos auriculares com cancelamento ativo de ruído ligado, sem recargas na caixa."},
 batteryOff:{label:"Horas",value:m=>m.batteryOff,format:h,explain:"Autonomia anunciada dos auriculares com ANC desligado, sem recargas na caixa."},
 batteryCase:{label:"Horas",value:m=>m.batteryCase,format:h,explain:"Autonomia total anunciada incluindo as recargas na caixa. As condições de teste variam."},
 price:{label:"Preço (€)",value:m=>priceFor(m.name)?.price,format:money,explain:"Preço registado do produto, sem portes, do mais baixo para o mais alto."}
};
function renderRankings(){
 if(!db)return;
 const key=$("rankMetric").value||"overall",metric=rankMetrics[key]||rankMetrics.overall,isSound=!!metric.max,ascending=key==="price";
 $("rankMeasureHead").textContent=metric.label;$("rankPriceHead").textContent=ascending?"Registo":"Preço";
 $("metricExplain").textContent=metric.explain;
 const filtered=db.models.filter(inBudget);
 const valid=filtered.map(m=>({m,v:metric.value(m),p:priceFor(m.name)})).filter(d=>Number.isFinite(d.v));
 valid.sort((a,b)=>(ascending?a.v-b.v:b.v-a.v)||a.m.name.localeCompare(b.m.name,"pt"));
 const cutoff=valid.slice(0,10),max=metric.max??Math.max(1,...cutoff.map(d=>d.v));
 let rank=0,previous=null;
 $("rankingList").innerHTML=cutoff.length?cutoff.map(({m,v,p},i)=>{
  if(i===0||v!==previous)rank=i+1;previous=v;
  const source=isSound?m.labSource:key==="price"?p?.url:m.specSource;
  const value=metric.format(v),sourceLink=source?'<a class="rank-number" href="'+safeUrl(source)+'" target="_blank" rel="noopener" title="Ver fonte">'+value+'</a>':'<span class="rank-number">'+value+'</span>';
  const special=isSound&&m.name==="AirPods Pro 2 USB-C"?'<sup title="Fonte de ensaio distinta">†</sup>':"";
  const bar=ascending?"":'<div class="rank-track" role="presentation"><span style="width:'+Math.min(100,v/max*100)+'%"></span></div>';
  const selected=selectedNames().includes(m.name);
  return '<div class="rank-row"><span class="rank-position">'+String(rank).padStart(2,"0")+'</span><span class="rank-name">'+modelBtn(m.name)+special+'</span><span class="rank-price">'+(p?'<a href="'+safeUrl(p.url)+'" target="_blank" rel="noopener" title="'+esc(p.loja+" · "+p.disponibilidade)+'">'+(ascending?dateShort(p.data):money(p.price))+'</a><small>'+(ascending?esc(p.loja):dateShort(p.data))+(offerTag(p)?" · "+esc(offerTag(p)):"")+'</small>':"—")+'</span><div class="rank-value '+(ascending?"no-bar":"")+'">'+bar+sourceLink+'</div><button class="pick '+(selected?"selected":"")+'" data-compare="'+esc(m.name)+'" aria-label="Comparar '+esc(m.name)+'" title="Comparar '+esc(m.name)+'">'+(selected?"✓":"+")+'</button></div>';
 }).join(""):empty("Sem dados para esta métrica.");
 const flags=cutoff.some(d=>d.m.name==="AirPods Pro 2 USB-C")&&isSound;
 $("rankFoot").innerHTML=valid.length+" de "+filtered.length+" modelos com dados"+(budgetLimit!==null?" · Até "+money(budgetLimit)+" sem portes":"")+(isSound?" · Ensaios e configurações podem variar":"")+(flags?" · † Pro 2: fonte de ensaio distinta":"")+".";
}

function offerRows(){
 const kind=$("priceStatus").value,date=$("priceDate").value,name=$("trendModel").value;
 let list=rows.filter(r=>r.modelo===name&&allowed(r,kind));
 if(date==="latest"){list=list.filter(r=>!expired(r));const d=list.map(r=>r.data).sort().at(-1);list=list.filter(r=>r.data===d)}
 else if(date!=="all"){list=list.filter(r=>r.data===date)}
 return list.sort((a,b)=>a.price-b.price||b.data.localeCompare(a.data));
}
function renderPrices(){
 const list=offerRows();
 $("offers").innerHTML=list.length?list.map(r=>'<article class="offer"><div><a href="'+safeUrl(r.url)+'" target="_blank" rel="noopener">'+esc(r.loja)+' ↗</a><small>'+fmtDate(r.data)+(isObserved(r)?"":" · "+esc(priceLabel(r)))+(expired(r)?" · Cupão expirado":"")+'</small><div class="availability">'+esc(r.disponibilidade)+'</div></div><div class="amount">'+money(r.price)+'<small>Portes '+money(r.shipping)+'</small></div></article>').join(""):empty("Sem registos para este filtro.");
 renderTrend();
}
function renderTrend(){
 let candidates=rows.filter(r=>r.modelo===$("trendModel").value&&allowed(r,$("priceStatus").value));
 const dates=[...new Set(candidates.map(r=>r.data))].sort(),points=dates.map(d=>({d,v:Math.min(...candidates.filter(r=>r.data===d).map(r=>r.price))}));if(!points.length){$("trendChart").innerHTML=empty("Sem histórico.");return}
 const W=smallScreen()?360:560,H=smallScreen()?230:260,l=smallScreen()?40:50,r=smallScreen()?20:30,t=22,b=35,lo=Math.max(0,Math.floor(Math.min(...points.map(p=>p.v))/10)*10-10),hi=Math.max(lo+20,Math.ceil(Math.max(...points.map(p=>p.v))/10)*10+10),x=i=>points.length===1?W/2:l+(Date.parse(points[i].d)-Date.parse(points[0].d))/(Date.parse(points.at(-1).d)-Date.parse(points[0].d))*(W-l-r),y=v=>t+(hi-v)/(hi-lo)*(H-t-b);
 let c="";for(let i=0;i<5;i++){const v=lo+i*(hi-lo)/4;c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(l-7)+'" y="'+(y(v)+4)+'" text-anchor="end">'+dec(v,0)+' €</text>'}
 if(points.length>1)c+='<polyline fill="none" stroke="#2864c7" stroke-width="2.5" points="'+points.map((p,i)=>x(i)+","+y(p.v)).join(" ")+'"/>';
 const every=Math.max(1,Math.ceil(points.length/6));
 points.forEach((p,i)=>{c+='<circle cx="'+x(i)+'" cy="'+y(p.v)+'" fill="#2864c7" r="4"><title>'+esc(fmtDate(p.d)+" · "+money(p.v))+'</title></circle>';if(i%every===0||i===points.length-1)c+='<text x="'+x(i)+'" y="'+(H-12)+'" text-anchor="middle">'+esc(dateShort(p.d))+'</text>';if(points.length<=6)c+='<text x="'+x(i)+'" y="'+(y(p.v)-11)+'" text-anchor="middle">'+money(p.v)+'</text>'});
 $("trendChart").innerHTML=plotBase(W,H,c,"Mínimo diário de "+$("trendModel").value);
}
function showDetail(name){
 const m=getModel(name);if(!m)return;const p=priceFor(name);
 $("detailTitle").textContent=name;
 const fields=[["Preço",p?money(p.price)+" · "+priceMeta(p):"—"],["MDAQS",val(m.mdaqs?.[3]," / 5")],["Timbre / distorção / imersão",m.mdaqs?.slice(0,3).map(v=>val(v)).join(" / ")||"—"],["Encaixe",m.fit],["ANC / bateria",m.anc?"Sim · "+h(m.batteryANC):"Não"],["Sem ANC / caixa",h(m.batteryOff)+" / "+h(m.batteryCase)],["Bluetooth / codecs",m.bluetooth+" · "+m.codecs],["Driver",val(m.driverMm," mm")],["SPL máximo",val(m.maxSPLdB," dB SPL")],["Carregamento",m.charging],["Integração iPhone",m.integration],["Proteção",m.ip],["Curva",curveStatus(m)]];
 $("detailContent").innerHTML='<dl class="detail-grid">'+fields.map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v??"—")+'</dd>').join("")+'</dl><p class="small">'+link(m.specSource,"Ficha técnica")+' · '+link(m.labSource,"Ensaio")+(m.response?.source?" · "+curveLink(m):"")+'</p><div class="detail-actions"><button class="primary" data-compare="'+esc(name)+'">Comparar</button><button data-price="'+esc(name)+'">Ver preços</button></div>';
 $("detail").showModal();
}
const aliases={overview:"compare",acoustics:"compare",database:"catalog"};
function route(){
 const raw=location.hash.slice(1),v=aliases[raw]||raw,id=["compare","catalog","rankings","prices"].includes(v)?v:"compare";
 ["compare","catalog","rankings","prices"].forEach(s=>$(s).hidden=s!==id);
 document.querySelectorAll("nav a").forEach(a=>a.hash==="#"+id?a.setAttribute("aria-current","page"):a.removeAttribute("aria-current"));
 window.scrollTo({top:0,behavior:"instant"});
}
window.addEventListener("hashchange",route);
route();
function togglePlot(showFreq){
 $("freqTab").setAttribute("aria-pressed",showFreq);$("mdaqTab").setAttribute("aria-pressed",!showFreq);$("freqView").hidden=!showFreq;$("mdaqView").hidden=showFreq;$("freqRange").hidden=!showFreq;
}
function toggleCatalog(showList){
 $("listTab").setAttribute("aria-pressed",showList);$("scatterTab").setAttribute("aria-pressed",!showList);$("catalogList").hidden=!showList;$("catalogPlot").hidden=showList;
}
async function load(){
 try{
 const [a,b]=await Promise.all([fetch("catalog.json",{cache:"no-cache"}),fetch("prices.csv",{cache:"no-cache"})]);if(!a.ok||!b.ok)throw Error("Não foi possível carregar os dados");
 db=await a.json();rows=parseCSV(await b.text()).map(parsed).filter(r=>r.modelo&&Number.isFinite(r.price));models=new Map(db.models.map(m=>[m.name,m]));latest=rows.map(r=>r.data).sort().at(-1);
 $("lastUpdate").textContent="Preços registados até "+fmtDate(latest);
 selectName("modelA","AirPods Pro 3");selectName("modelB","Sony WF-C710N");selectName("modelC","CMF Buds 2");selectName("trendModel","AirPods Pro 3");
 $("priceDate").innerHTML='<option value="latest">Última data</option><option value="all">Todo o histórico</option>'+[...new Set(rows.map(r=>r.data))].sort().reverse().map(d=>'<option value="'+esc(d)+'">'+fmtDate(d)+'</option>').join("");
 ["modelA","modelB","modelC"].forEach(id=>$(id).addEventListener("change",renderCompare));
 $("addThird").onclick=()=>setThird(true);$("removeThird").onclick=()=>setThird(false);
 $("freqRange").onchange=renderFreq;$("freqTab").onclick=()=>togglePlot(true);$("mdaqTab").onclick=()=>togglePlot(false);
 ["catalogSearch","catalogFit","catalogSort"].forEach(id=>$(id).addEventListener("input",()=>{showAll=false;renderCatalog()}));
 $("showMore").onclick=()=>{showAll=!showAll;renderCatalog()};$("listTab").onclick=()=>toggleCatalog(true);$("scatterTab").onclick=()=>toggleCatalog(false);
 $("rankMetric").onchange=renderRankings;
 function updateBudget(raw){
  const v=readNum(raw);budgetLimit=Number.isFinite(v)&&v>=0?v:null;
  const text=budgetLimit===null?"":String(budgetLimit);
  ["catalogBudget","rankingBudget"].forEach(id=>{if($(id).value!==text&&$(id)!==document.activeElement)$(id).value=text});
  $("clearCatalogBudget").hidden=budgetLimit===null;$("clearRankBudget").hidden=budgetLimit===null;
  showAll=false;renderCatalog();renderRankings();
 }
 ["catalogBudget","rankingBudget"].forEach(id=>$(id).addEventListener("input",e=>updateBudget(e.target.value)));
 $("clearCatalogBudget").onclick=()=>{$("catalogBudget").value="";$("rankingBudget").value="";updateBudget("")};
 $("clearRankBudget").onclick=$("clearCatalogBudget").onclick;
 if(typeof window.matchMedia==="function"){const mq=window.matchMedia("(max-width: 600px)");mq.addEventListener("change",()=>{renderFreq();renderMdaq();renderScatter();renderTrend()})}

 $("metricGuide").onclick=()=>$("metricsDialog").showModal();$("closeMetrics").onclick=()=>$("metricsDialog").close();
 ["trendModel","priceDate","priceStatus"].forEach(id=>$(id).addEventListener("change",renderPrices));
 $("closeDetail").onclick=()=>$("detail").close();
 document.addEventListener("click",e=>{const compare=e.target.closest("[data-compare]"),model=e.target.closest("[data-model]"),price=e.target.closest("[data-price]"),point=e.target.closest("[data-scatter]");
 if(compare){if($("detail").open)$("detail").close();chooseModel(compare.dataset.compare)}
 else if(price){$("trendModel").value=price.dataset.price;$("priceDate").value="latest";$("priceStatus").value="all";$("detail").close();renderPrices();location.hash="#prices"}
 else if(model)showDetail(model.dataset.model);
 else if(point){scatterModel=point.dataset.scatter;renderScatter()}
 });
 document.addEventListener("keydown",e=>{if(e.target.matches("[data-scatter]")&&(e.key==="Enter"||e.key===" ")){e.preventDefault();scatterModel=e.target.dataset.scatter;renderScatter()}});
 renderCompare();renderPrices();
 }catch(e){console.error(e);$("error").hidden=false;$("error").textContent="Erro ao carregar os dados. "+e.message}
}
load();
