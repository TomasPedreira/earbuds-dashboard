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
const modelBtn=name=>'<button class="modelLink" data-model="'+esc(name)+'">'+esc(name)+'</button>';
const empty=message=>'<div class="empty">'+esc(message)+'</div>';
const colors=["#4d6aa9","#398775","#c18442"];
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
function paintHero(){
  $("modelCount").textContent=db.models.length;$("offerCount").textContent=rows.length;$("labCount").textContent=db.models.filter(m=>m.response?.db||m.response?.rawDb).length;
  $("lastUpdate").textContent="Dados de "+fmtDate(latest).slice(0,5);
  const a=getModel($("quickA").value),b=getModel($("quickB").value);if(!a||!b)return;
  const pa=priceFor(a.name),pb=priceFor(b.name);
  const paint=(m,row,price,meta,mdaq,battery,fit)=>{
    $(price).textContent=row?money(row.price):"—";
    $(meta).textContent=row?priceMeta(row)+(norm(row.disponibilidade).includes("off10")?" · OFF10":""):"Sem preço registado";
    $(mdaq).textContent=m.mdaqs?.[3]==null?"—":dec(m.mdaqs[3])+" / 5";
    $(battery).textContent=!m.anc?"Sem ANC":m.batteryANC==null?"—":dec(m.batteryANC)+" h";
    $(fit).textContent=m.fit;
  };
  paint(a,pa,"heroPro","pickProMeta","heroProScore","quickABattery","quickAFit");
  paint(b,pb,"heroSony","pickSonyMeta","heroSonyScore","quickBBattery","quickBFit");
  const sign=(v,d=1,unit="")=>v==null?"—":(v>0?"+":"")+dec(v,d)+unit;
  const x=pa&&pb?pb.price-pa.price:null,y=a.mdaqs?.[3]!=null&&b.mdaqs?.[3]!=null?b.mdaqs[3]-a.mdaqs[3]:null,z=a.anc&&b.anc&&a.batteryANC!=null&&b.batteryANC!=null?b.batteryANC-a.batteryANC:null;
  $("heroNote").innerHTML=[["Preço",x==null?"—":(x>0?"+":"")+money(x)],["MDAQS",sign(y)],["Autonomia ANC",sign(z,1," h")]].map(([k,v])=>'<div><span>'+k+'</span><strong>'+esc(v)+'</strong></div>').join("");
}
function filterPrices(){
 const q=norm($("priceSearch").value),date=$("priceDate").value,fit=$("priceFit").value,max=readNum($("priceMax").value),kind=$("priceStatus").value,sort=$("priceSort").value;
 const eligible=rows.filter(r=>allowed(r,kind)&&(!(date==="latest")||!expired(r)));
 const latestByModel=new Map();
 if(date==="latest")for(const r of eligible)if(!latestByModel.has(r.modelo)||r.data>latestByModel.get(r.modelo))latestByModel.set(r.modelo,r.data);
 return eligible.filter(r=>(date==="all"||(date==="latest"?r.data===latestByModel.get(r.modelo):r.data===date))&&(!q||norm([r.modelo,r.loja,r.disponibilidade].join(" ")).includes(q))&&(!fit||(fit==="open")===(getModel(r.modelo)?.fit==="Aberto"))&&(max==null||r.price<=max)).sort((a,b)=>sort==="model"?a.modelo.localeCompare(b.modelo):sort==="date"?b.data.localeCompare(a.data)||a.price-b.price:sort==="total"?(total(a)??Infinity)-(total(b)??Infinity)||a.price-b.price:a.price-b.price);
}
function renderPrices(){
 const rr=filterPrices();
 $("priceResultCount").textContent=rr.length+" registos · "+new Set(rr.map(x=>x.modelo)).size+" modelos";
 $("offers").innerHTML=rr.length?rr.map(r=>'<article class="offerRow"><div>'+modelBtn(r.modelo)+'<div class="offerStore">'+esc(r.loja)+' · '+fmtDate(r.data)+'</div></div><div class="offerNote">'+stateChip(r)+esc(r.disponibilidade)+'</div><div class="offer-price"><b>'+money(r.price)+'</b><small>'+(r.shipping==null?'Portes por confirmar':r.shipping===0?'Portes anunciados 0 €':money(r.shipping)+' portes · '+money(total(r))+' mín.')+'</small></div>'+link(r.url,"Loja")+'</article>').join(""):empty("Nenhum registo corresponde aos filtros.");
 const minima=minByModel(rr).sort((a,b)=>a.price-b.price).slice(0,8);const max=Math.max(...minima.map(r=>r.price),1);
 $("priceBars").innerHTML=minima.length?minima.map(r=>'<div class="barRow"><button title="'+esc(r.modelo)+'" data-model="'+esc(r.modelo)+'">'+esc(r.modelo)+'</button><div class="barTrack" title="'+esc(money(r.price))+'"><span style="width:'+100*r.price/max+'%"></span></div><b>'+money(r.price)+'</b></div>').join(""):empty("Sem preços com estes filtros");
 renderTrend();
}
function renderTrend(){
 let name=$("trendModel").value,kind=$("priceStatus").value;
 const hist=rows.filter(r=>r.modelo===name&&allowed(r,kind));const dayMin=new Map();for(const r of hist){if(!dayMin.has(r.data)||dayMin.get(r.data).price>r.price)dayMin.set(r.data,r)}
 let points=[...dayMin.values()].sort((a,b)=>a.data.localeCompare(b.data)); if(!points.length){$("trendChart").innerHTML=empty("Sem observações deste modelo para o tipo de oferta selecionado.");return}
 const W=540,H=238,l=63,r=18,t=22,b=38,low=Math.max(0,Math.floor(Math.min(...points.map(x=>x.price))*.93/5)*5),high=Math.ceil(Math.max(...points.map(x=>x.price))*1.07/5)*5||5;
 const start=Date.parse(points[0].data),end=Date.parse(points.at(-1).data);const x=i=>points.length===1?(l+W-r)/2:l+(Date.parse(points[i].data)-start)/(end-start||1)*(W-l-r),y=price=>H-b-(price-low)/(high-low||1)*(H-t-b);
 let c="";for(let i=0;i<5;i++){let p=low+i*(high-low)/4;let yy=y(p);c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+yy+'" y2="'+yy+'"/><text x="'+(l-7)+'" y="'+(yy+4)+'" text-anchor="end">'+esc(money(p))+'</text>'}
 c+='<polyline fill="none" stroke="'+colors[0]+'" stroke-width="2.7" points="'+points.map((a,i)=>x(i)+","+y(a.price)).join(" ")+'"/>';
 points.forEach((a,i)=>{const xx=x(i),yy=y(a.price);c+='<circle cx="'+xx+'" cy="'+yy+'" r="5" fill="'+colors[0]+'"><title>'+esc(fmtDate(a.data)+" · "+money(a.price)+" · "+a.loja)+'</title></circle>';if(points.length<=12||i===0||i===points.length-1||i%Math.ceil(points.length/8)===0)c+='<text x="'+xx+'" y="'+(H-13)+'" text-anchor="middle">'+esc(fmtDate(a.data).slice(0,5))+'</text>';if(points.length<=5)c+='<text x="'+xx+'" y="'+Math.max(14,yy-10)+'" text-anchor="middle" style="font-weight:700;fill:#0c7959">'+esc(money(a.price))+'</text>'});
 $("trendChart").innerHTML=plotBase(W,H,c,"Mínimo diário de "+name+"; "+points.map(a=>fmtDate(a.data)+": "+money(a.price)).join("; "));
}
function resetWeights(){weights=[...db.weights[mode==="budget"?"budget":"general"]];drawWeights();renderRanks()}
function drawWeights(){
 $("weights").innerHTML=db.criteria.map((s,i)=>'<div class="weightBox"><label for="weight'+i+'">'+esc(s)+' <output id="out'+i+'">'+weights[i]+'%</output></label><input id="weight'+i+'" type="range" min="0" max="100" step="5" value="'+weights[i]+'"></div>').join("");
 db.criteria.forEach((s,i)=>$("weight"+i).addEventListener("input",e=>{weights[i]=Number(e.target.value);renderRanks()}));
}
function score(m){let den=weights.reduce((a,b)=>a+b,0);if(!den)return null;return m.ratings.reduce((a,b,i)=>a+b*weights[i],0)/den}
function renderRanks(){
 const den=weights.reduce((a,b)=>a+b,0);for(let i=0;i<6;i++)$("out"+i).textContent=den?dec(100*weights[i]/den,0)+"%":"0%";
 $("weightNote").textContent=den?"Pesos normalizados · total 100%":"Selecione pelo menos um peso";
 const metric=$("rankingMetric").value||"mdaq",editorial=metric==="editorial";
 $("weightDisclosure").hidden=!editorial;
 const specs={
  mdaq:{title:"MDAQS / 5",max:5,value:m=>m.mdaqs?.[3],format:v=>dec(v),info:m=>m.response?.kind==="shared"?"Medição partilhada / valores iguais publicados":m.name==="AirPods Pro 2 USB-C"?"MDAQS publicado em fonte separada":m.fit,caption:"MDAQS global publicado (1–5), não avaliação de compra. Empates têm a mesma posição; ensaios e configurações podem variar.",},
  batteryANC:{title:"Autonomia ANC",value:m=>m.anc?m.batteryANC:null,format:v=>dec(v)+" h",info:m=>m.fit,caption:"Autonomia com ANC conforme especificações anunciadas; volume, codec e condições de ensaio podem variar."},
  batteryOff:{title:"Autonomia sem ANC",value:m=>m.batteryOff,format:v=>dec(v)+" h",info:m=>m.fit,caption:"Autonomia declarada sem ANC; volume, codec e condições de ensaio podem variar."},
  price:{title:"Preço",value:m=>priceFor(m.name)?.price,format:v=>money(v),info:m=>m.fit,caption:"Preço registado por produto, sem portes; data e condições individuais por loja. Ordenação crescente."},
  editorial:{title:"Nota / 10",max:10,value:score,format:v=>dec(Math.round((v+1e-8)*10)/10),info:m=>m.summary,caption:"Notas subjetivas do estudo de 14/12/2026, não medições; pesos ajustáveis. A nota de valor e a lista budget mantêm o estudo original. A classificação não é um ensaio laboratorial."}
 };
 const metricSpec=specs[metric]||specs.mdaq;
 $("rankMetricHead").textContent=metricSpec.title;
 $("rankCaption").textContent=metricSpec.caption+(editorial?"":" Modelos sem a métrica ficam fora; o filtro até 60 € usa o último preço observado sem portes.");
 let list=editorial?db.models.filter(m=>m.ratings&&(mode==="all"||(mode==="budget"?m.rankBudget:m.rankGeneral))):db.models.filter(m=>metricSpec.value(m)!=null&&(mode!=="budget"||((priceFor(m.name)?.price??Infinity)<=60)));
 list.sort((a,b)=>(metric==="price"?metricSpec.value(a)-metricSpec.value(b):(metricSpec.value(b)??0)-(metricSpec.value(a)??0))||a.name.localeCompare(b.name));
 if(!editorial&&mode!=="all")list=list.slice(0,10);
 const max=metricSpec.max??Math.max(...list.map(metricSpec.value).filter(v=>v!=null),1);
 let prev=null,rank=0;
 $("ranks").innerHTML=list.length?list.map((m,i)=>{
   const v=metricSpec.value(m),p=priceFor(m.name);if(i===0||v!==prev)rank=i+1;prev=v;
   const note=editorial?metricSpec.info(m):[metricSpec.info(m),metric==="mdaq"&&m.labSource?link(m.labSource,"Ensaio"):metric.startsWith("battery")&&m.specSource?link(m.specSource,"Ficha"):""].filter(Boolean);
   const desc=editorial?esc(note):esc(note[0]||"")+(note[1]?" · "+note[1]:"");
   return '<article class="rankRow"><span class="rankNumber">'+String(rank).padStart(2,"0")+'</span><div class="rankName">'+modelBtn(m.name)+(editorial&&m.evidence==="provisória"?' <span class="state indicativo">Provisório</span>':"")+'<span class="note">'+desc+'</span></div><div class="rankPrice">'+money(p?.price??m.studyPrice)+'<small>'+esc(p?priceMeta(p,false):"Preço estudo")+'</small></div><div class="rankScore"><strong>'+(v==null?"—":metricSpec.format(v))+'</strong>'+(metric==="price"?"":'<div class="barTrack" aria-hidden="true"><span style="width:'+((v??0)/max*100)+'%"></span></div>')+'</div></article>'
 }).join(""):empty("Sem dados de acordo com os filtros.");
}
function selectMode(newMode){mode=newMode;for(const k of ["General","Budget","All"]){const active=k.toLowerCase()===mode;$("mode"+k).classList.toggle("active",active);$("mode"+k).setAttribute("aria-pressed",active)}resetWeights()}
function renderCompare(){
 activeCompare=[...new Set(["modelA","modelB","modelC"].map(id=>$(id).value).filter(Boolean))].map(getModel).filter(Boolean);
 renderCompareSummary();renderFreq();renderMdaq();renderSpec();
}
function renderCompareSummary(){
 const list=activeCompare;
 $("compareSummary").style.setProperty("--columns",list.length||1);
 $("compareSummary").innerHTML=list.map((m,i)=>{
  const p=priceFor(m.name),bat=m.batteryANC==null?"—":dec(m.batteryANC)+" h";
  return '<article class="compare-item"><span class="legendDot" style="background:'+colors[i]+'"></span>'+modelBtn(m.name)+'<span class="compare-price">'+(p?money(p.price):"—")+'</span><div class="priceMeta">'+esc(priceMeta(p))+(p?' · '+link(p.url,"Loja"):"")+'</div><dl><dt>MDAQS</dt><dd>'+(m.mdaqs?.[3]==null?"Sem dados":dec(m.mdaqs[3])+" / 5")+'</dd><dt>Encaixe</dt><dd>'+esc(m.fit)+'</dd><dt>Bateria (ANC)</dt><dd>'+(m.anc?bat:"Sem ANC")+'</dd><dt>Bode</dt><dd>'+esc(curveStatus(m))+'</dd></dl></article>'
 }).join("");
}
function normalizedSeries(m){
 const r=m.response;if(!r||!(r.db||r.rawDb))return null;
 const n=r.rawDb?r.rawDb.map(v=>v==null?null:Math.round((v-r.rawDb[r.hz.indexOf(1000)])*10)/10):r.db;
 return {...r,values:n};
}
function renderFreq(){
 const limit=Number($("freqRange").value)||10000,range=[20,limit],ticks=[20,50,100,200,500,1000,2000,5000,10000,20000].filter(f=>f<=limit);
 const data=activeCompare.flatMap(m=>{const series=normalizedSeries(m);return series?[{m,series,points:series.hz.map((f,i)=>({f,v:series.values[i]})).filter(p=>p.f>=range[0]&&p.f<=range[1])}]:[]});
 const groups=new Map();for(const d of data){if(!groups.has(d.series.group))groups.set(d.series.group,[]);groups.get(d.series.group).push(d)}
 const values=data.flatMap(d=>d.points.map(p=>p.v).filter(v=>v!=null));
 const low=Math.min(-10,Math.floor(Math.min(...values,0)/10)*10),high=Math.max(10,Math.ceil(Math.max(...values,0)/10)*10);
 const W=640,H=330,l=45,r=22,t=18,b=42,x=f=>l+Math.log(f/range[0])/Math.log(range[1]/range[0])*(W-l-r),y=v=>t+(high-v)/(high-low)*(H-t-b);
 const step=high-low>50?10:5,axisLabel=f=>f>=1000?String(f/1000).replace(".",",")+"k":String(f);
 function plot(group,list){
  let c="";
  for(let v=low;v<=high+.001;v+=step){c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'" '+(v===0?'style="stroke:#91a69c;stroke-dasharray:4 4"':"")+'/><text text-anchor="end" x="'+(l-6)+'" y="'+(y(v)+4)+'">'+(v>0?"+":"")+v+'</text>'}
  ticks.forEach(f=>{c+='<line class="grid" x1="'+x(f)+'" x2="'+x(f)+'" y1="'+t+'" y2="'+(H-b)+'"/><text x="'+x(f)+'" y="'+(H-17)+'" text-anchor="middle">'+axisLabel(f)+'</text>'});
  list.forEach(({m,series,points})=>{
    const color=colors[activeCompare.indexOf(m)],dash=series.kind==="shared"||series.kind==="proxy"||series.kind==="digitized";
    const segments=[[]];for(const p of points){if(p.v==null){if(segments.at(-1).length)segments.push([])}else segments.at(-1).push(p)}
    for(const segment of segments.filter(s=>s.length>1))c+='<polyline class="responseLine" fill="none" stroke="'+color+'" stroke-width="2.4" '+(dash?'stroke-dasharray="6 4"':"")+' points="'+segment.map(p=>x(p.f)+","+y(p.v)).join(" ")+'"/>';
    points.filter(p=>p.v!=null).forEach(p=>{c+='<circle class="responsePoint" cx="'+x(p.f)+'" cy="'+y(p.v)+'" r="2.5" fill="'+color+'"><title>'+esc(m.name+" · "+p.f+" Hz: "+(series.kind==="digitized"?"≈ ":"")+dec(p.v)+" dB")+'</title></circle>'});

  });
  const title='<div class="curveGroupHead">'+esc(group)+'</div>';
  const lab='<div class="plotLegend">'+list.map(({m,series})=>'<span><span class="legendDot" style="background:'+colors[activeCompare.indexOf(m)]+'"></span>'+esc(m.name)+(series.kind==="proxy"?" (ref.)":series.kind==="shared"?" (part.)":series.kind==="digitized"?" (≈)":"")+'</span>').join("")+'</div>';
  return '<section class="curveGroup">'+title+plotBase(W,H,c,"Resposta em frequência · "+group+" · "+range[0]+" a "+range[1]+" Hz · dB relativos a 1 kHz")+lab+'</section>';
 }
 $("freqChart").innerHTML=data.length?[...groups].map(([group,list])=>plot(group,list)).join(""):empty("Não há valores numéricos integrados para estes modelos.");
 $("freqSources").innerHTML=activeCompare.map(m=>'<div class="curveSource"><span class="legendDot" style="background:'+colors[activeCompare.indexOf(m)]+'"></span><span><b>'+esc(m.name)+'</b> · '+esc(curveStatus(m))+(curveInfo(m)?'<small>'+esc(curveInfo(m))+'</small>':"")+'</span>'+(m.response?.source?'<span class="curveLinks">'+curveLink(m,m.response.rawDb||m.response.db?"Fonte":"Ver curva externa")+(m.response.external?link(m.response.external,m.response.externalLabel||"Outro ensaio"):"")+(m.response.variantEvidence?link(m.response.variantEvidence,"Variantes"):"")+"</span>":"")+'</div>').join("");
}
function renderMdaq(){
 const list=activeCompare.filter(x=>x.mdaqs);if(!list.length){$("mdaqChart").innerHTML=empty("MDAQS não disponível nos modelos escolhidos.");return}
 const labels=["Timbre","Distorção","Imersão","Global"];const W=540,H=272,l=43,r=15,t=20,b=48,y=v=>H-b-(v-1)/4*(H-t-b);let c="";
 for(let v=1;v<=5;v++){c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(l-7)+'" y="'+(y(v)+4)+'" text-anchor="end">'+v+'</text>'}
 const group=(W-l-r)/4,bar=Math.min(25,group/(activeCompare.length+1.5));
 labels.forEach((label,i)=>{c+='<text x="'+(l+group*(i+.5))+'" y="'+(H-14)+'" text-anchor="middle">'+label+'</text>';
 activeCompare.forEach((m,j)=>{if(m.mdaqs?.[i]==null)return;const v=m.mdaqs[i],xx=l+group*(i+.5)+(j-activeCompare.length/2)*bar+2,yy=y(v);c+='<rect x="'+xx+'" y="'+yy+'" width="'+(bar-4)+'" height="'+Math.max(1,y(1)-yy)+'" rx="3" fill="'+colors[j]+'"><title>'+esc(m.name+" · "+label+": "+dec(v))+'</title></rect><text x="'+(xx+(bar-4)/2)+'" y="'+(yy-5)+'" text-anchor="middle" style="font-size:10px">'+dec(v)+'</text>'})});
 const missing=activeCompare.filter(m=>!m.mdaqs).map(m=>m.name);
 const notes=activeCompare.filter(m=>["AirPods 4","AirPods 4 ANC","AirPods 5"].includes(m.name)).map(m=>m.name);
 $("mdaqChart").innerHTML='<div style="width:100%">'+plotBase(W,H,c,"Pontuações MDAQS em escala de 1 a 5")+legend(list)+"</div>"+(missing.length?'<p class="caption">Sem MDAQS publicado: '+esc(missing.join(", "))+'</p>':"")+(notes.length?'<p class="caption">AirPods 4/4 ANC: tabelas idênticas publicadas. AirPods 5: ensaio conjunto das variantes.</p>':"");
}
function renderSpec(){
 const list=activeCompare;const value=(n,unit="")=>n==null?"—":dec(n,1)+unit;
 const fields=[
 ["Preço mais recente",m=>{let r=priceFor(m.name);return r?money(r.price)+" ("+fmtDate(r.data)+", "+priceLabel(r)+")":"—"}],
 ["Preço do estudo",m=>money(m.studyPrice)],["Encaixe",m=>m.fit],["ANC",m=>m.anc?"Sim":"Não"],["MDAQS global",m=>value(m.mdaqs?.[3]," / 5")],
 ["Origem da curva",m=>curveStatus(m)+" · "+(m.response?.group||"—")+(curveInfo(m)?" · "+curveInfo(m):"")],["Subgrave · 32 Hz",m=>value(m.frequency?.[0]," dB")],["Grave · 63 Hz",m=>value(m.frequency?.[1]," dB")],["Grave · 125 Hz",m=>value(m.frequency?.[2]," dB")],["Presença · 3,15 kHz",m=>value(m.frequency?.[3]," dB")],["Agudos · 8 kHz",m=>value(m.frequency?.[4]," dB")],["MDAQS timbre",m=>value(m.mdaqs?.[0]," / 5")],["MDAQS distorção",m=>value(m.mdaqs?.[1]," / 5")],["MDAQS imersão",m=>value(m.mdaqs?.[2]," / 5")],["Diâmetro do driver",m=>value(m.driverMm," mm")],["SPL máximo declarado",m=>value(m.maxSPLdB," dB SPL")],["Sensibilidade declarada @ 1 kHz",m=>value(m.sensitivityDbAt1kHz," dB SPL")],
 ["RTINGS graves vs alvo",m=>value(m.rtings?.[0]," dB")],["RTINGS agudos vs alvo",m=>value(m.rtings?.[1]," dB")],
 ["Bateria com ANC",m=>value(m.batteryANC," h")],["Bateria sem ANC",m=>value(m.batteryOff," h")],["Autonomia máx. caixa*",m=>value(m.batteryCase," h")],
 ["Bluetooth",m=>m.bluetooth],["Codecs",m=>m.codecs],["App / integração",m=>m.integration],["Carregamento",m=>m.charging],["Proteção",m=>m.ip],["Nota sobre dados",m=>m.notes||m.evidence]
 ];
 $("specHead").innerHTML='<tr><th>Característica</th>'+list.map(m=>'<th>'+modelBtn(m.name)+'</th>').join("")+'</tr>';
 $("specTable").innerHTML=fields.map(([name,fn])=>'<tr><th style="padding:10px 12px;text-align:left;background:#f8faf8">'+esc(name)+'</th>'+list.map(m=>'<td>'+esc(fn(m))+'</td>').join("")+'</tr>').join("")+'<tr><th style="padding:10px 12px;text-align:left">Fontes</th>'+list.map(m=>'<td>'+link(m.specSource,"Ficha")+'<br>'+link(m.labSource,"Ensaio")+'<br>'+curveLink(m,"Curva")+'</td>').join("")+'</tr><tr><td colspan="'+(list.length+1)+'" class="caption">* Autonomia total anunciada com caixa, condições podem variar. “—” = não confirmado no conjunto de fontes.</td></tr>';
}
function renderScatter(){
 const cap=Number($("scatterCap").value);const data=db.models.flatMap(m=>{const pr=latestFor(m.name,true,true);return m.mdaqs&&m.mdaqs[3]!=null&&pr&&pr.price<=cap?[{m,pr}]:[]});
 if(!data.length){$("scatterChart").innerHTML=empty("Sem preços e MDAQS para este intervalo.");$("scatterLegend").textContent="";return}
 const W=710,H=330,l=40,r=20,t=37,b=43,maxX=Math.max(60,Math.ceil(Math.max(...data.map(x=>x.pr.price))/25)*25),
       minY=Math.min(3.5,Math.floor(Math.min(...data.map(d=>d.m.mdaqs[3]))*2)/2),
       x=v=>l+v/maxX*(W-l-r),y=v=>H-b-(v-minY)/(5-minY)*(H-t-b);
 let c="";
 for(let v=minY;v<=5.001;v+=.5){c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(l-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+dec(v)+'</text>'}
 const tick=maxX<=100?20:maxX<=200?50:100;
 for(let p=0;p<=maxX;p+=tick){c+='<line class="grid" x1="'+x(p)+'" x2="'+x(p)+'" y1="'+t+'" y2="'+(H-b)+'"/><text x="'+x(p)+'" y="'+(H-15)+'" text-anchor="middle">'+dec(p,0)+' €</text>'}
 const labels={"Sony WF-C710N":["Sony C710N",14,-16],"AirPods Pro 3":["AirPods Pro 3",10,21],"AirPods 5 wireless":["AirPods 5 wireless",-10,-13],"JBL Live Beam 3":["JBL Live Beam 3",10,-14]};
 const sorted=[...data].sort((a,b)=>Boolean(labels[a.m.name])-Boolean(labels[b.m.name]));
 sorted.forEach(d=>{
  const xx=x(d.pr.price),yy=y(d.m.mdaqs[3]),color=d.m.brand==="Apple"?"#4d6aa9":isMarketplace(d.pr)?"#be8b55":"#398775",highlight=labels[d.m.name];
  c+='<circle class="node" role="button" tabindex="0" data-model="'+esc(d.m.name)+'" cx="'+xx+'" cy="'+yy+'" r="'+(highlight?7:5.5)+'" fill="'+color+'" stroke="#fff" stroke-width="1.5" opacity="'+(highlight?1:.76)+'" aria-label="'+esc(d.m.name+", "+money(d.pr.price)+", MDAQS "+dec(d.m.mdaqs[3]))+'"><title>'+esc(d.m.name+" · "+money(d.pr.price)+" · MDAQS "+dec(d.m.mdaqs[3])+" · "+fmtDate(d.pr.data))+'</title></circle>';
 });
 sorted.filter(d=>labels[d.m.name]).forEach(d=>{
   let [label,dx,dy]=labels[d.m.name],xx=x(d.pr.price),yy=y(d.m.mdaqs[3]);
   if(xx>W-143)dx=-12;
   c+='<text class="point-label" x="'+(xx+dx)+'" y="'+(yy+dy)+'" text-anchor="'+(dx<0?"end":"start")+'">'+esc(label)+'</text>';
 });
 $("scatterChart").innerHTML=plotBase(W,H,c,"Preço do produto e MDAQS global. Eixo vertical de "+dec(minY)+" a 5. Selecione um ponto para ficha do modelo.");
 $("scatterLegend").innerHTML='<span class="legendDot" style="background:#4d6aa9"></span>Apple &nbsp; <span class="legendDot" style="background:#398775"></span>Outras marcas (direto) &nbsp; <span class="legendDot" style="background:#be8b55"></span>Marketplace &nbsp; · '+data.length+' modelos';
}
function renderCatalog(){
 const q=norm($("catalogSearch").value),lab=$("catalogLab").value;
 const has=m=>Boolean(m.response?.rawDb||m.response?.db);
 const matches=m=>!lab||lab==="true"&&!!m.mdaqs||lab==="false"&&!m.mdaqs||lab==="curve"&&has(m)||lab==="external"&&!has(m)&&!!m.response?.source||lab==="missing"&&!has(m)&&!m.response?.source;
 const list=db.models.filter(m=>(!q||norm([m.name,m.brand,m.codecs,m.integration].join(" ")).includes(q))&&matches(m)).sort((a,b)=>a.name.localeCompare(b.name));
 $("coverageSummary").textContent=db.models.filter(m=>priceFor(m.name)).length+"/"+db.models.length+" modelos com preço · "+db.models.filter(has).length+" Bodes no site · "+db.models.filter(m=>!has(m)&&m.response?.source).length+" "+(db.models.filter(m=>!has(m)&&m.response?.source).length===1?"curva externa":"curvas externas")+" · "+db.models.filter(m=>!has(m)&&!m.response?.source).length+" sem curva";
 $("catalogTable").innerHTML=list.length?list.map(m=>{const p=priceFor(m.name);return '<tr><td>'+modelBtn(m.name)+'</td><td class="num">'+money(p?.price)+'<span class="note">'+esc(priceMeta(p,false))+'</span></td><td><span class="curve-status">'+esc(curveStatus(m))+'</span>'+(m.response?.source?'<br>'+curveLink(m,"Fonte"):"")+'</td><td class="num">'+dec(m.mdaqs?.[3])+'</td><td>'+esc(m.fit)+'</td><td>'+link(m.specSource,"Ficha")+' · '+link(m.labSource,"Ensaio")+'</td></tr>'}).join(""):'<tr><td colspan="6" class="empty">Sem modelos que correspondam.</td></tr>';
}
function showDetail(name){
 const m=getModel(name);if(!m)return;
 const p=priceFor(name);
 const metric=(v,unit="")=>v==null?"—":dec(v)+unit;
 const ratings=m.ratings?'<div class="detail-ratings">'+db.criteria.map((k,i)=>'<div><span>'+esc(k)+' / 10</span><b>'+dec(m.ratings[i])+'</b></div>').join("")+'</div>':"";
 const fields=[["Preço registado",p?money(p.price)+" · "+priceMeta(p):"—"],["Disponibilidade / condições",p?p.disponibilidade:"—"],["Resposta em frequência",curveStatus(m)+(curveInfo(m)?" — "+curveInfo(m):"")],["Preço do estudo",money(m.studyPrice)],["MDAQS global",metric(m.mdaqs?.[3]," / 5")],["Timbre / distorção / imersão",m.mdaqs?.slice(0,3).map(v=>metric(v)).join(" / ")??"—"],["ANC / autonomia",m.anc?"Sim · "+metric(m.batteryANC," h"):"Não"],["Sem ANC / caixa",metric(m.batteryOff," h")+" / "+metric(m.batteryCase," h")],["Bluetooth / codecs",m.bluetooth+" · "+m.codecs],["Carregamento",m.charging],["App iOS",m.integration],["IP",m.ip],["Evidência",m.notes||m.evidence]];
 $("detailContent").innerHTML='<p class="eyebrow">'+esc(m.brand)+" · "+esc(m.fit)+'</p><h2>'+esc(m.name)+'</h2><dl>'+fields.map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>').join("")+'</dl>'+(m.ratings?'<details class="disclosure editorial-detail"><summary><span>Notas do estudo (subjetivas)</span><span class="chevron">＋</span></summary><div class="disclosureBody"><p>'+esc(m.summary)+'</p>'+ratings+'</div></details>':"")+'<p>'+link(m.specSource,"Ficha técnica")+' · '+link(m.labSource,"Dados / ensaio")+(m.response?.source?" · "+curveLink(m,"Curva"):"")+(m.response?.external?" · "+link(m.response.external,m.response.externalLabel||"Outro ensaio"):"")+(p?" · "+link(p.url,"Oferta registada"):"")+'</p><div class="detail-actions"><button class="button primary compact" type="button" id="compareThis">Comparar este modelo →</button><button class="button secondary compact" type="button" id="priceThis">Ver preços →</button></div>';
 $("detail").showModal();
 $("compareThis").onclick=()=>{if(!["modelA","modelB","modelC"].some(id=>$(id).value===name))$("modelB").value=name;$("detail").close();renderCompare();location.hash="#acoustics"};
 $("priceThis").onclick=()=>{$("priceSearch").value=name;$("priceDate").value="all";$("priceFit").value="";$("priceMax").value="";$("priceStatus").value="all";$("detail").close();renderPrices();location.hash="#prices"};
}
const views=["overview","rankings","acoustics","prices","database"];
function route(){
 const id=views.includes(location.hash.slice(1))?location.hash.slice(1):"overview";
 views.forEach(v=>$(v).hidden=v!==id);
 document.querySelectorAll("nav a").forEach(a=>{if(a.hash==="#"+id)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current")});
 window.scrollTo({top:0,behavior:"instant"});
}
window.addEventListener("hashchange",route);
route();
async function load(){
 try{
  const [a,b]=await Promise.all([fetch("catalog.json",{cache:"no-cache"}),fetch("prices.csv",{cache:"no-cache"})]);
  if(!a.ok||!b.ok)throw Error("Não foi possível descarregar o catálogo e os preços");
  db=await a.json();rows=parseCSV(await b.text()).map(parsed).filter(r=>r.modelo&&Number.isFinite(r.price));models=new Map(db.models.map(m=>[m.name,m]));
  latest=rows.map(r=>r.data).sort().at(-1);if(!latest)throw Error("Histórico sem registos");
  const dates=[...new Set(rows.map(r=>r.data))].sort().reverse();$("priceDate").innerHTML='<option value="latest">Últimos por modelo</option>'+dates.map(d=>'<option value="'+esc(d)+'">'+fmtDate(d)+(d===latest?" · último":"")+'</option>').join("")+'<option value="all">Todo o histórico</option>';
  fillSelect("trendModel",[...new Set(rows.map(r=>r.modelo))].sort(),"AirPods Pro 3");
  const names=db.models.map(m=>m.name).sort();fillSelect("modelA",names,"AirPods Pro 3");fillSelect("modelB",names,"Sony WF-C710N");fillSelect("modelC",names,"CMF Buds 2",true);fillSelect("quickA",names,"AirPods Pro 3");fillSelect("quickB",names,"Sony WF-C710N");
  ["priceSearch","priceDate","priceFit","priceMax","priceStatus","priceSort"].forEach(id=>$(id).addEventListener("input",renderPrices));$("trendModel").addEventListener("input",renderTrend);
  $("modeGeneral").onclick=()=>selectMode("general");$("modeBudget").onclick=()=>selectMode("budget");$("modeAll").onclick=()=>selectMode("all");$("resetWeights").onclick=resetWeights;$("rankingMetric").addEventListener("input",renderRanks);["quickA","quickB"].forEach(id=>$(id).addEventListener("input",paintHero));
  ["modelA","modelB","modelC"].forEach(id=>$(id).addEventListener("input",renderCompare));$("budgetCompare").onclick=()=>{$("modelA").value="AirPods Pro 3";$("modelB").value="Sony WF-C710N";$("modelC").value="CMF Buds 2";renderCompare()};$("comparePicks").onclick=()=>{$("modelA").value=$("quickA").value;$("modelB").value=$("quickB").value;$("modelC").value="";renderCompare()};
  $("freqRange").addEventListener("input",renderFreq);$("scatterCap").addEventListener("input",renderScatter);$("catalogSearch").addEventListener("input",renderCatalog);$("catalogLab").addEventListener("input",renderCatalog);
  document.addEventListener("click",e=>{let b=e.target.closest("[data-model]");if(b)showDetail(b.getAttribute("data-model"))});
  document.addEventListener("keydown",e=>{if(e.target.matches("svg [data-model]")&&(e.key==="Enter"||e.key===" ")){e.preventDefault();showDetail(e.target.getAttribute("data-model"))}});
  paintHero();renderPrices();resetWeights();renderCompare();renderScatter();renderCatalog();
 }catch(e){console.error(e);$("error").hidden=false;$("error").textContent="Erro ao carregar a base de dados: "+e.message+". Abra a página num servidor HTTP (GitHub Pages ou python -m http.server), não diretamente pelo ficheiro."}
}
load();
