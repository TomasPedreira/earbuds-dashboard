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
let photos={}, db, models, rows, latest, mode="general", weights=[], activeCompare=[];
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
// Rows are append-only; if two entries share a date, the last entry wins.
function listingKey(r){
 return JSON.stringify([r.modelo,norm(r.loja).trim(),r.url?.trim()||norm(r.referencia_base_PT).trim()]);
}
function latestListings(rr){
 const current=new Map();
 for(const r of rr){
  const key=listingKey(r),old=current.get(key);
  if(!old||r.data>=old.data)current.set(key,r);
 }
 return [...current.values()];
}
function currentPriceCandidates(name){
 return latestListings(rows.filter(r=>r.modelo===name))
  .filter(r=>(isObserved(r)||isMarketplace(r))&&!expired(r));
}
function priceFor(name){
 const current=latestListings(rows.filter(r=>r.modelo===name));
 return lastAmong(currentPriceCandidates(name))||lastAmong(current.filter(r=>["referencia","indicativo"].includes(norm(r.estado))&&!expired(r)));
}
function priceLabel(row){
 if(!row||isObserved(row))return "";
 if(isMarketplace(row))return "Marketplace";
 return ({"referência":"Preço oficial","indicativo":"Por confirmar","indisponível":"Sem stock"})[row.estado]||"Por confirmar";
}
function priceMeta(row){return row?[row.loja,offerTag(row)].filter(Boolean).join(" / "):"Sem preço confirmado"}
function curveStatus(m){const r=m.response;if(r?.rawDb||r?.db)return (r.kind==="proxy"?"Ref. Lightning":r.kind==="shared"?"Partilhado":r.kind==="digitized"?"Digitalizado ≈":"Medido")+" ("+(r.rawDb||r.db).filter(v=>v!=null).length+" pontos)";return r?.source?"Curva externa":"Sem curva publicada"}
function curveLink(m,label="Ver curva"){return m.response?.source?link(m.response.source,label):""}
function curveGroup(m){return m.response?.group||"Fonte não identificada"}
const curveInfo=m=>m.response?.note||"";
const cleanText=v=>String(v??"").replaceAll(" · ",", ");
const mdaqSource=m=>m.mdaqSource||m.labSource;
const definitions={
 overall:{title:"Qualidade do som",body:"Previsão da nota que ouvintes dariam ao som (1–5), calculada a partir de gravações de laboratório pelo método MDAQS. Combina timbre, limpeza e imersão. Não é uma classificação de utilizadores.",source:"https://www.head-acoustics.com/mdaqs/"},
 timbre:{title:"Timbre",body:"Fidelidade do equilíbrio dos graves, médios e agudos e dos detalhes no tempo. Nota prevista de 1 a 5: quanto maior, melhor.",source:"https://www.head-acoustics.com/mdaqs/"},
 distortion:{title:"Limpeza do som",body:"Nota prevista de 1 a 5 para o som livre de distorção e ruído acrescentado. Quanto maior, mais limpo. Não indica uma percentagem de THD.",source:"https://www.head-acoustics.com/mdaqs/"},
 immersion:{title:"Imersão",body:"Nota prevista de 1 a 5 para a definição e localização dos sons no espaço. Quanto maior, melhor.",source:"https://www.head-acoustics.com/mdaqs/"},
 frequency:{title:"Equilíbrio tonal",body:"Cada gráfico mostra a forma da resposta publicada pelo laboratório em dB relativos, sem renormalizar nem sobrepor os modelos. Uma linha mais alta não significa maior volume. A leitura é do equilíbrio entre frequências, não do SPL absoluto.",source:"https://www.soundguys.com/how-to-read-charts-23129/"},
 batteryANC:{title:"Bateria com ANC",body:"Horas anunciadas por carga dos auscultadores com cancelamento ativo de ruído ligado."},
 batteryOff:{title:"Bateria sem ANC",body:"Horas anunciadas por carga com cancelamento ativo desligado."},
 batteryMeasured:{title:"Bateria medida com ANC",body:"Horas de reprodução num ensaio independente, com ANC ligado. O resultado depende do volume, codec e condições do teste."},
 weight:{title:"Peso",body:"Peso de fábrica sem cabo, se indicado. Menor peso pode ajudar no uso prolongado, mas não mede pressão, conforto ou calor."},
 isolation:{title:"Atenuação a 103 Hz",body:"Diferença em decibéis com os auscultadores colocados e o ANC ligado, face ao teste sem auscultadores. Inclui bloqueio pelas almofadas e ANC; o valor em 103 Hz não descreve o ruído numa sala inteira."},
 multipoint:{title:"Multipoint",body:"Permite manter duas ligações Bluetooth ativas (por exemplo, PC e telemóvel). Não significa reprodução simultânea de ambos."},
 anc:{title:"ANC",body:"Cancelamento ativo de ruído exterior. A presença de ANC e as horas de autonomia não medem a sua eficácia."},
 price:{title:"Preço",body:"Preço mais recente disponível na base de dados, sem portes. Consulta a loja para confirmar o valor e a disponibilidade. O histórico mantém as datas originais."},
 delta:{title:"Diferença",body:"Valor do segundo modelo menos o primeiro. Não indica que um modelo seja melhor."},
 driver:{title:"Diâmetro do driver",body:"Diâmetro do elemento que produz som. Um driver maior não implica mais potência ou melhor som."},
 spl:{title:"SPL máximo",body:"Nível máximo de pressão sonora declarado, em dB SPL. Só é diretamente comparável sob condições de medição iguais."},
 sensitivity:{title:"Sensibilidade",body:"Pressão sonora para um dado sinal de referência. Só é comparável com potência, frequência e método de ensaio iguais. A referência publicada acompanha o valor."},
 power:{title:"Potência de saída de áudio",body:"Potência elétrica nominal à saída de áudio, em mW, se indicada no manual. Não é potência de carregamento nem de rádio Bluetooth. Não determina o SPL sem conhecer a sensibilidade; não equivale a potência acústica."},
 impedance:{title:"Impedância do driver",body:"Carga elétrica do driver, em ohms. Juntamente com a tensão e a corrente permite calcular a potência elétrica; não indica volume ou qualidade isoladamente."},
 outputLevel:{title:"Nível de saída declarado",body:"Valor de saída em dB publicado sem esclarecer as condições ou se corresponde ao máximo. Não trata este valor como SPL máximo."},
 labLevel:{title:"Nível sonoro no ensaio",body:"Nível em dB publicado pelo laboratório Notebookcheck na análise de áudio. É uma medição nessa configuração específica, não um SPL máximo certificado."},
 thd:{title:"Distorção harmónica total (THD)",body:"Percentagem de componentes harmónicas acrescentadas pela não linearidade. Valores só são diretamente comparáveis nas mesmas condições de frequência, nível e equipamento. Não é a nota MDAQS de limpeza."},
 rtings:{title:"Diferença face ao alvo RTINGS",body:"Desvio de amplitude face à curva-alvo própria do laboratório RTINGS. Não é o mesmo referencial da curva SoundGuys."},
 bluetooth:{title:"Bluetooth",body:"Versão do protocolo. Não determina sozinha a latência nem a qualidade sonora."},
 codecs:{title:"Codecs",body:"Formatos de transmissão do áudio Bluetooth. Em Bluetooth, o auscultador e o aparelho têm de suportar o mesmo codec. O codec em uso também depende do sistema e do adaptador."},
 ip:{title:"Proteção IP",body:"Classificação de resistência a pó e água; os algarismos identificam níveis de proteção diferentes."}
};
function metricHelp(key,label){
 const d=definitions[key];return d?'<button type="button" class="metric-help" data-metric="'+key+'" title="'+esc(d.body)+'" aria-label="'+esc(label+": explicar métrica")+'">'+esc(label)+' <sup aria-hidden="true">?</sup></button>':esc(label);
}
function showMetric(key){
 const d=definitions[key];if(!d)return;
 $("metricTitle").textContent=d.title;$("metricBody").textContent=d.body;$("metricSource").innerHTML=d.source?link(d.source,"Fonte do método"):"";
 if(!$("metricDialog").open)$("metricDialog").showModal();
}
const soundNames=["Timbre","Limpeza","Imersão","Global"];
const soundKeys=["timbre","distortion","immersion","overall"];

function stateChip(row){return '<span class="state '+esc(norm(row.estado))+'">'+esc(row.estado)+'</span>'}
function fillSelect(id,items,selected,optional=false){const el=$(id);el.innerHTML=(optional?'<option value="">—</option>':"")+items.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join("");el.value=selected??items[0]??""}
function legend(list){return '<div class="plotLegend">'+list.map((m,i)=>'<span><span class="legendDot" style="background:'+colors[Math.max(0,activeCompare.indexOf(m))]+'"></span>'+(mdaqSource(m)?'<a href="'+safeUrl(mdaqSource(m))+'" target="_blank" rel="noopener" title="Abrir ensaio de qualidade do som">'+esc(m.name)+'</a>':esc(m.name))+'</span>').join("")+'</div>'}
function plotBase(w,h,content,aria){return '<svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="'+esc(aria)+'" xmlns="http://www.w3.org/2000/svg">'+content+'</svg>'}
let third=false, budgetLimit=null, showAll=false, currentCatalog=[], scatterModel=null;
const smallScreen=()=>typeof window.matchMedia==="function"&&window.matchMedia("(max-width: 600px)").matches;
const inBudget=m=>budgetLimit===null||(priceFor(m.name)?.price??Infinity)<=budgetLimit;
const fit=m=>m.fit||"Over-ear";
const h=n=>Number.isFinite(n)?dec(n,Number.isInteger(n)?0:1)+" h":"—";
const measuredBattery=m=>[m.batteryTestLabel||h(m.batteryMeasured),m.batteryTestLab].filter(Boolean).join(" · ");
const weightDisplay=m=>m.weightNote || (m.weightG==null?"—":dec(m.weightG,0)+" g");
const val=(n,unit="")=>n==null?"—":dec(n)+unit;
const color=m=>colors[activeCompare.indexOf(m)];
const titleDot=m=>'<span class="legendDot" style="background:'+color(m)+'"></span>';
const signed=(n,format)=>Math.abs(n)<1e-8?format(0):(n>0?"+":"−")+format(Math.abs(n));
const selectedNames=()=>["modelA","modelB",...(third?["modelC"]:[])].map(id=>$(id).value).filter(Boolean);
const dateShort=s=>fmtDate(s).slice(0,5);
const offerTag=r=>r?(!isObserved(r)?priceLabel(r):norm(r.disponibilidade).includes("off10 ate 14/12")?"OFF10":""):"";
const selectName=(id,defaultValue)=>fillSelect(id,db.models.map(m=>m.name).sort((a,b)=>a.localeCompare(b,"pt")),db.models.some(m=>m.name===defaultValue)?defaultValue:undefined);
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
 syncChoices();activeCompare=[...new Set(selectedNames())].map(getModel).filter(Boolean);renderPhotos();renderSummary();renderFreq();renderMdaq();renderSpec();renderCatalog();renderRankings();
}
function modelPhoto(m){
 const ph=photos[m.name];
 if(!ph?.url)return '<span class="model-photo" data-missing aria-hidden="true"></span>';
 const url=/^photos\/[\w.-]+\.(?:jpg|jpeg|png|webp)$/i.test(ph.url)?esc(ph.url):safeUrl(ph.url);
 if(url==="#")return '<span class="model-photo" data-missing aria-hidden="true"></span>';
 const source=safeUrl(ph.source||ph.url);
 const alt=esc(ph.alt||m.name);
 const img='<img src="'+url+'" alt="'+alt+'" width="120" height="94" loading="eager" decoding="async" referrerpolicy="no-referrer">';
 return source==="#"?'<span class="model-photo">'+img+'</span>':'<a class="model-photo" href="'+source+'" target="_blank" rel="noopener noreferrer" aria-label="Fonte da fotografia de '+esc(m.name)+'" title="Fonte da fotografia; a cor pode diferir da oferta">'+img+'</a>';
}
function renderPhotos(){
 const panel=$("comparePhotos");
 panel.setAttribute("style","--photo-count:"+activeCompare.length);
 panel.innerHTML=activeCompare.map(modelPhoto).join("");
 panel.hidden=!panel.querySelectorAll('img').length;
 panel.querySelectorAll('img').forEach(img=>{const failed=()=>{
  const frame=img.parentElement;
  frame.setAttribute('data-missing','');frame.setAttribute('aria-hidden','true');
  frame.removeAttribute('href');img.remove();
  panel.hidden=!panel.querySelectorAll('img').length;
 }; if(img.complete&&!img.naturalWidth)failed();else img.addEventListener('error',failed,{once:true});});
}
function renderSummary(){
 const list=activeCompare,p=list.map(m=>priceFor(m.name)),delta=list.length===2;
 $("compareSummary").classList.toggle("three-models",list.length===3);$("specWrap").classList.toggle("three-models",list.length===3);
 const numberRow=(name,fn,format,cls="")=>{
  const vals=list.map(fn);
  return '<tr><th scope="row">'+name+'</th>'+vals.map(v=>'<td class="'+cls+'">'+(v==null?"—":format(v))+'</td>').join("")+(delta?'<td class="delta">'+(vals.every(v=>Number.isFinite(v))?signed(vals[1]-vals[0],format):"—")+'</td>':"")+'</tr>';
 };
 let head='<thead><tr><th></th>'+list.map(m=>'<th scope="col">'+titleDot(m)+esc(m.name)+'</th>').join("")+(delta?'<th class="delta">'+metricHelp('delta','Δ')+'</th>':"")+'</tr></thead>';
 let body='<tr><th scope="row">'+metricHelp('price','Preço')+'</th>'+p.map(r=>'<td class="price-cell">'+(r?'<a href="'+safeUrl(r.url)+'" target="_blank" rel="noopener" title="'+esc(r.loja+" / "+cleanText(r.disponibilidade))+'">'+money(r.price)+'</a><small>'+esc(r.loja)+(offerTag(r)?"<br>"+esc(offerTag(r)):"")+'</small>':"—")+'</td>').join("")+(delta?'<td class="delta">'+(p.every(Boolean)?signed(p[1].price-p[0].price,money):"—")+'</td>':"")+'</tr>';
 body+=numberRow(metricHelp("overall","Som previsto / 5"),m=>m.mdaqs?.[3],v=>dec(v));
 body+=numberRow(metricHelp("batteryANC","Bateria ANC"),m=>m.anc?m.batteryANC:null,h);
 body+=numberRow(metricHelp("batteryOff","Sem ANC"),m=>m.batteryOff,h);
 body+=numberRow(metricHelp("weight","Peso"),m=>m.weightG,v=>dec(v,0)+" g");
 body+='<tr><th scope="row">'+metricHelp('anc','ANC')+'</th>'+list.map(m=>'<td>'+ (m.anc==null?"—":m.anc?"Sim":"Não")+'</td>').join("")+(delta?'<td></td>':"")+'</tr>';
 $("compareSummary").innerHTML='<table class="compare-table">'+head+'<tbody>'+body+'</tbody></table>';
}
function normalizedSeries(m){
 const r=m.response;if(!r?.db)return null;
 const n=r.db;
 return {...r,values:n};
}
function renderFreq(){
 const limit=20000,ticks=(smallScreen()?[20,100,250,1000,4000,10000,20000]:[20,50,100,250,500,1000,2000,4000,10000,20000]).filter(f=>f<=limit);
 const data=activeCompare.flatMap(m=>{const series=normalizedSeries(m);return series?[{m,series,points:series.hz.map((f,i)=>({f,v:series.values[i]})).filter(p=>p.f>=20&&p.f<=limit)}]:[]});
 const values=data.flatMap(d=>d.points.map(p=>p.v).filter(v=>v!=null&&Number.isFinite(v)));
 const low=Math.min(-10,Math.floor(Math.min(...values,0)/10)*10),high=Math.max(10,Math.ceil(Math.max(...values,0)/10)*10);
 const W=smallScreen()?360:600,H=220,l=smallScreen()?32:42,r=smallScreen()?15:20,t=28,b=30,x=f=>l+Math.log(f/20)/Math.log(limit/20)*(W-l-r),y=v=>t+(high-v)/(high-low)*(H-t-b);
 const step=high-low>45?10:5,axisLabel=f=>f>=1000?String(f/1000).replace(".",",")+"k":String(f);
 function plot({m,series,points}){
  const xBass=x(250),xTreble=x(4000),end=W-r,plotH=H-b-t;
  let c='<rect class="band-bass" x="'+l+'" y="'+t+'" width="'+(xBass-l)+'" height="'+plotH+'"><title>Graves: 20–250 Hz</title></rect><rect class="band-treble" x="'+xTreble+'" y="'+t+'" width="'+(end-xTreble)+'" height="'+plotH+'"><title>Agudos: 4–20 kHz</title></rect><text class="band-label" x="'+((l+xBass)/2)+'" y="16" text-anchor="middle">Graves</text><text class="band-label" x="'+((xBass+xTreble)/2)+'" y="16" text-anchor="middle">Médios</text><text class="band-label" x="'+((xTreble+end)/2)+'" y="16" text-anchor="middle">Agudos</text><text x="0" y="12">dB rel.</text><text x="'+(W-2)+'" y="'+(H-2)+'" text-anchor="end">Hz</text>';

  for(let v=low;v<=high+.001;v+=step)c+='<line class="grid '+(v===0?'zero':'')+'" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text text-anchor="end" x="'+(l-7)+'" y="'+(y(v)+4)+'">'+(v>0?"+":"")+v+'</text>';
  ticks.forEach(f=>{c+='<line class="grid" x1="'+x(f)+'" x2="'+x(f)+'" y1="'+t+'" y2="'+(H-b)+'"/><text x="'+x(f)+'" y="'+(H-16)+'" text-anchor="middle">'+axisLabel(f)+'</text>'});
  c+='<line class="band-edge" x1="'+xBass+'" x2="'+xBass+'" y1="'+t+'" y2="'+(H-b)+'"/><line class="band-edge" x1="'+xTreble+'" x2="'+xTreble+'" y1="'+t+'" y2="'+(H-b)+'"/>';
  {
    const col=color(m),dash=["shared","proxy","digitized"].includes(series.kind);
    const segments=[[]];for(const p of points){if(p.v==null||!Number.isFinite(p.v)){if(segments.at(-1).length)segments.push([])}else segments.at(-1).push(p)}
    for(const segment of segments.filter(s=>s.length>1))c+='<polyline class="responseLine" fill="none" stroke="'+col+'" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" '+(dash?'stroke-dasharray="6 4"':"")+' points="'+segment.map(p=>x(p.f)+","+y(p.v)).join(" ")+'"/>';
    points.filter(p=>p.v!=null&&Number.isFinite(p.v)).forEach(p=>{c+='<circle class="responsePoint" cx="'+x(p.f)+'" cy="'+y(p.v)+'" r="2.6" fill="'+col+'"><title>'+esc(m.name+", "+p.f+" Hz: "+(series.kind==="digitized"?"≈ ":"")+dec(p.v)+" dB relativos")+'</title></circle>'});
  }
  const ref=series.kind==="proxy"?" (ref. Lightning)":series.kind==="shared"?" (partilhada)":series.kind==="digitized"?" (aprox.)":"";
  const name=esc(m.name+ref);
  return '<figure class="curveGroup"><figcaption class="curveGroupHead">'+titleDot(m)+(series.source?'<a href="'+safeUrl(series.source)+'" target="_blank" rel="noopener" title="Abrir medição original">'+name+'</a>':name)+'<span>'+esc(cleanText(series.group))+'</span></figcaption>'+plotBase(W,H,c,"Equilíbrio tonal de "+m.name+", dB relativos do próprio modelo; não indica SPL absoluto")+'</figure>';
 }
 const missing=activeCompare.filter(m=>!normalizedSeries(m));
 $("freqChart").innerHTML=(data.length?data.map(plot).join(""):empty("Sem curvas numéricas."))+missing.map(m=>'<p class="no-data">'+esc(m.name)+': '+(m.response?.source?curveLink(m,"Curva externa"):"sem curva publicada")+'</p>').join("");
 $("freqSources").innerHTML=activeCompare.map(m=>'<div class="curveSource">'+titleDot(m)+'<b>'+esc(m.name)+'</b> <span class="condition">'+esc(curveStatus(m))+'</span>'+(curveInfo(m)?'<small>'+esc(cleanText(curveInfo(m)))+'</small>':"")+'<div class="curveLinks">'+curveLink(m,"Curva / fonte")+(m.response?.external?link(m.response.external,m.response.externalLabel||"Outro ensaio"):"")+(m.response?.variantEvidence?link(m.response.variantEvidence,"Variantes"):"")+'</div></div>').join("");
}
function renderMdaq(){
 const list=activeCompare.filter(m=>m.mdaqs),labels=soundNames,W=smallScreen()?360:600,H=smallScreen()?230:300,l=smallScreen()?27:36,r=12,t=25,b=32,y=v=>t+(5-v)/4*(H-t-b);let c="";
 for(let v=1;v<=5;v++)c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(l-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+v+'</text>';
 const group=(W-l-r)/4,bar=Math.min(33,group/(activeCompare.length+1.3));
 labels.forEach((label,i)=>{c+='<text class="metric-axis-label" role="button" tabindex="0" data-metric="'+soundKeys[i]+'" x="'+(l+group*(i+.5))+'" y="'+(H-8)+'" text-anchor="middle">'+label+'<title>'+esc(definitions[soundKeys[i]].body)+'</title></text>';
 activeCompare.forEach((m,j)=>{if(m.mdaqs?.[i]==null)return;const v=m.mdaqs[i],xx=l+group*(i+.5)+(j-activeCompare.length/2)*bar+2,yy=y(v);c+='<rect x="'+xx+'" y="'+yy+'" width="'+(bar-4)+'" height="'+Math.max(1,y(1)-yy)+'" rx="2" fill="'+color(m)+'"><title>'+esc(m.name+", "+label+": "+dec(v))+'</title></rect><text x="'+(xx+(bar-4)/2)+'" y="'+(yy-5)+'" text-anchor="middle">'+dec(v)+'</text>'})});
 const missing=activeCompare.filter(m=>!m.mdaqs).map(m=>m.name);
 $("mdaqChart").innerHTML=(list.length?plotBase(W,H,c,"Qualidade do som prevista, timbre, limpeza, imersão e global")+legend(list):empty("Sem nota de som publicada."))+(missing.length?'<p class="no-data">Sem nota de som: '+esc(missing.join(", "))+'</p>':"");
 $("mdaqSources").innerHTML='<div class="curveSource">'+list.map(m=>'<div>'+titleDot(m)+esc(m.name)+' '+link(mdaqSource(m),"Ensaio do som")+(m.response?.kind==="shared"?" (partilhado)":"")+'</div>').join("")+'</div>';
}
function renderSpec(){
 const list=activeCompare;const value=(n,unit="")=>n==null?"—":dec(n,1)+unit;
 const fields=[
 ["Preço",m=>{let r=priceFor(m.name);return r?money(r.price)+(offerTag(r)?" ("+offerTag(r)+")":""):"—"},"price"],
 ["Encaixe",m=>m.fit],["ANC",m=>m.anc==null?"—":m.anc?"Sim":"Não","anc"],["Som global",m=>value(m.mdaqs?.[3]," / 5"),"overall"],
 ["Timbre",m=>value(m.mdaqs?.[0]," / 5"),"timbre"],["Limpeza do som",m=>value(m.mdaqs?.[1]," / 5"),"distortion"],["Imersão",m=>value(m.mdaqs?.[2]," / 5"),"immersion"],["Diâmetro do driver",m=>value(m.driverMm," mm"),"driver"],["Potência de saída",m=>m.ratedOutputMw==null?"—":dec(m.ratedOutputMw,0)+" mW","power"],["Impedância",m=>value(m.impedanceOhm," Ω"),"impedance"],["SPL máximo",m=>value(m.maxSPLdB," dB SPL"),"spl"],["Sensibilidade",m=>m.sensitivityText||value(m.sensitivityDbAt1kHz," dB SPL (1 kHz)"),"sensitivity"],["Nível de saída declarado",m=>m.outputLevelText||"—","outputLevel"],["Nível sonoro no ensaio",m=>m.labLevelText||"—","labLevel"],["THD",m=>m.thdText||"—","thd"],
 ["Bateria com ANC",m=>value(m.batteryANC," h"),"batteryANC"],["Bateria sem ANC",m=>value(m.batteryOff," h"),"batteryOff"],["Bateria medida com ANC",m=>measuredBattery(m),"batteryMeasured"],["Peso",m=>weightDisplay(m),"weight"],["Atenuação a 103 Hz",m=>value(m.isolation100," dB"),"isolation"],["Multipoint",m=>m.multipoint==null?"—":m.multipoint===true?"Sim":m.multipoint===false?"Não":m.multipoint,"multipoint"],["Áudio por cabo",m=>m.wired],["Almofadas substituíveis",m=>m.pads],
 ["Bluetooth",m=>m.bluetooth,"bluetooth"],["Codecs",m=>m.codecs,"codecs"],["App / integração",m=>m.integration],["Carregamento",m=>m.charging],["Proteção IP",m=>m.ip,"ip"],["Notas técnicas",m=>m.notes||"—"]
 ];
 $("specHead").innerHTML='<tr><th>Característica</th>'+list.map(m=>'<th>'+modelBtn(m.name)+'</th>').join("")+'</tr>';
 $("specTable").innerHTML=fields.filter(([name,fn,key])=>!["outputLevel","labLevel","thd"].includes(key)||list.some(m=>fn(m)!=="—")).map(([name,fn,key])=>'<tr><th scope="row">'+(key?metricHelp(key,name):esc(name))+'</th>'+list.map(m=>'<td>'+esc(cleanText(fn(m)??"—"))+'</td>').join("")+'</tr>').join("")+'<tr><th scope="row">Fontes</th>'+list.map(m=>'<td>'+link(m.specSource,"Ficha")+'<br>'+(m.mdaqs?link(mdaqSource(m),"Nota de som"):link(m.labSource,"Ensaio"))+(m.labSource&&m.labSource!==mdaqSource(m)?'<br>'+link(m.labSource,"Outro ensaio"):"") +(m.audioSpecSource&&m.audioSpecSource!==m.specSource?'<br>'+link(m.audioSpecSource,"Ficha áudio"):"")+(m.audioTestSource?'<br>'+link(m.audioTestSource,"Ensaio áudio"):"")+(m.batteryTestSource?'<br>'+link(m.batteryTestSource,"Teste de bateria"):"")+(m.supportSource?'<br>'+link(m.supportSource,"Nota do fabricante"):"")+(m.maxSPLSource?'<br>'+link(m.maxSPLSource,"SPL máximo"):"")+'<br>'+curveLink(m,"Curva")+'</td>' ).join("")+'</tr>';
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
 let list=db.models.filter(m=>(!q||norm([m.name,m.brand,m.codecs].join(" ")).includes(q))&&inBudget(m)&&(!type||(type==="anc"?m.anc===true:m.anc===false)));
 list.sort((a,b)=>{if(sort==="name")return a.name.localeCompare(b.name,"pt");let av=sortValue(a),bv=sortValue(b);return (sort==="price"?(av??Infinity)-(bv??Infinity):(bv??-Infinity)-(av??-Infinity))||a.name.localeCompare(b.name,"pt")});
 currentCatalog=list;
 $("catalogCount").textContent=list.length;
 const displayed=showAll||q?list:list.slice(0,10);
 $("catalogTable").innerHTML=displayed.length?displayed.map(m=>{
  const p=priceFor(m.name),selected=selectedNames().includes(m.name);
  return '<tr><td>'+modelBtn(m.name)+'<small>'+esc(m.fit)+'</small></td><td class="num">'+(p?'<a href="'+safeUrl(p.url)+'" target="_blank" rel="noopener" title="'+esc(priceMeta(p))+'">'+money(p.price)+'</a>'+(offerTag(p)?'<small>'+esc(offerTag(p))+'</small>':""):"—")+'</td><td class="num">'+dec(m.mdaqs?.[3])+'</td><td class="num">'+(m.anc?h(m.batteryANC):"—")+'</td><td><button class="pick '+(selected?'selected':'')+'" data-compare="'+esc(m.name)+'" aria-label="Comparar '+esc(m.name)+'" title="Comparar '+esc(m.name)+'">'+(selected?'✓':'+')+'</button></td></tr>';
 }).join(""):'<tr><td colspan="5" class="empty">Nenhum modelo.</td></tr>';
 $("showMore").hidden=!!q||list.length<=10;$("showMore").textContent=showAll?"Mostrar 10":"Ver todos ("+list.length+")";
 renderScatter();
}
function renderScatter(){
 const points=currentCatalog.flatMap(m=>{const p=priceFor(m.name);return m.mdaqs?.[3]!=null&&p?[{m,p}]:[]});
 if(!points.length){$("scatterChart").innerHTML=empty("Sem modelos com preço e nota de som.");$("scatterSelection").innerHTML="";return}
 const W=smallScreen()?360:780,H=smallScreen()?265:400,l=smallScreen()?33:48,r=smallScreen()?13:25,t=30,b=43,maxX=Math.max(60,Math.ceil(Math.max(...points.map(d=>d.p.price))/25)*25),minY=Math.floor(Math.min(...points.map(d=>d.m.mdaqs[3]))*2)/2-.5, x=v=>l+v/maxX*(W-l-r),y=v=>H-b-(v-minY)/(5-minY)*(H-t-b);
 let c='<text class="metric-axis-label" role="button" tabindex="0" data-metric="overall" x="0" y="12">Som previsto / 5<title>'+esc(definitions.overall.body)+'</title></text><text x="'+(W-1)+'" y="'+(H-2)+'" text-anchor="end">€</text>';
 for(let v=Math.max(1,minY);v<=5.001;v+=.5)c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(l-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+dec(v)+'</text>';
 const incr=maxX<=100?20:maxX<=200?50:100;for(let p=0;p<=maxX;p+=incr)c+='<line class="grid" x1="'+x(p)+'" x2="'+x(p)+'" y1="'+t+'" y2="'+(H-b)+'"/><text x="'+x(p)+'" y="'+(H-16)+'" text-anchor="middle">'+p+'</text>';
 points.forEach(({m,p})=>{c+='<circle class="node" role="button" tabindex="0" data-scatter="'+esc(m.name)+'" cx="'+x(p.price)+'" cy="'+y(m.mdaqs[3])+'" r="'+(scatterModel===m.name?8:6)+'" fill="'+(m.brand==="Apple"?"#c12732":"#1d4ed8")+'" stroke="white" stroke-width="1.5" aria-label="'+esc(m.name+", "+money(p.price)+", som "+dec(m.mdaqs[3]))+'"><title>'+esc(m.name+", "+money(p.price)+", "+dec(m.mdaqs[3])+" / 5")+'</title></circle>'});
 $("scatterChart").innerHTML=plotBase(W,H,c,"Preço e qualidade do som por modelo")+'<div class="plotLegend"><span><span class="legendDot" style="background:#c12732"></span>Apple</span><span><span class="legendDot" style="background:#1d4ed8"></span>Outras marcas</span></div>';
 if(!points.some(({m})=>m.brand==="Apple"))$("scatterChart").querySelector(".plotLegend")?.remove();
 const s=points.find(d=>d.m.name===scatterModel);
 $("scatterSelection").innerHTML=s?'<div class="scatter-readout">'+modelBtn(s.m.name)+'<span>'+money(s.p.price)+'</span><span>'+dec(s.m.mdaqs[3])+' / 5</span><button class="pick" data-compare="'+esc(s.m.name)+'" aria-label="Comparar '+esc(s.m.name)+'">+</button></div>':"";
}
const rankMetrics={
 overall:{label:"Som previsto / 5",value:m=>m.mdaqs?.[3],max:5,format:v=>dec(v),explain:"Nota prevista de ouvintes, calculada em laboratório (1–5). Não são reviews de utilizadores."},
 timbre:{label:"Timbre / 5",value:m=>m.mdaqs?.[0],max:5,format:v=>dec(v),explain:"Fidelidade dos graves, médios, agudos e detalhes temporais (1–5). Quanto maior, melhor."},
 distortion:{label:"Limpeza / 5",value:m=>m.mdaqs?.[1],max:5,format:v=>dec(v),explain:"Som livre de distorção e ruído (1–5). Quanto maior, mais limpo; não é THD%."},
 immersion:{label:"Imersão / 5",value:m=>m.mdaqs?.[2],max:5,format:v=>dec(v),explain:"Definição e localização dos sons no espaço (1–5). Quanto maior, melhor."},
 batteryANC:{label:"Horas",value:m=>m.anc?m.batteryANC:null,format:h,explain:"Autonomia anunciada dos auscultadores com cancelamento ativo de ruído ligado."},
 batteryOff:{label:"Horas",value:m=>m.batteryOff,format:h,explain:"Autonomia anunciada dos auscultadores com ANC desligado."},
 batteryMeasured:{label:"Horas",value:m=>m.batteryMeasured,format:h,explain:"Autonomia com ANC ligada em testes independentes. Os protocolos variam entre laboratórios; os valores não são uma comparação direta."},
 weight:{label:"Peso",value:m=>m.weightG,format:v=>dec(v,0)+" g",explain:"Peso anunciado do mais leve para o mais pesado. Peso não é uma nota de conforto."},
 isolation:{label:"dB",value:m=>m.isolation100,format:v=>dec(v)+" dB",explain:"Atenuação total (passiva + ANC) medida pela SoundGuys a 103 Hz. Não mede o desempenho em todas as frequências."},
 price:{label:"Preço (€)",value:m=>priceFor(m.name)?.price,format:money,explain:"Preço sem portes, do mais baixo para o mais alto."}
};
function renderRankings(){
 if(!db)return;
 const key=$("rankMetric").value||"overall",metric=rankMetrics[key]||rankMetrics.overall,isSound=!!metric.max,ascending=key==="price"||key==="weight",byPrice=key==="price";
 $("rankMeasureHead").innerHTML=metricHelp(key,metric.label);$("rankPriceHead").textContent=byPrice?"Loja":"Preço";
 $("metricExplain").textContent=metric.explain;
 const filtered=db.models.filter(inBudget);
 const valid=filtered.map(m=>({m,v:metric.value(m),p:priceFor(m.name)})).filter(d=>Number.isFinite(d.v));
 valid.sort((a,b)=>(ascending?a.v-b.v:b.v-a.v)||a.m.name.localeCompare(b.m.name,"pt"));
 const cutoff=valid.filter((d,i)=>i<10||d.v===valid[9]?.v),max=metric.max??Math.max(1,...cutoff.map(d=>d.v));
 let rank=0,previous=null;
 $("rankingList").innerHTML=cutoff.length?cutoff.map(({m,v,p},i)=>{
  if(i===0||v!==previous)rank=i+1;previous=v;
  const source=isSound?mdaqSource(m):key==="price"?p?.url:key==="batteryMeasured"?m.batteryTestSource:key==="isolation"?m.labSource:m.specSource;
  const value=key==="batteryMeasured"?esc(measuredBattery(m)):metric.format(v),sourceLink=source?'<a class="rank-number" href="'+safeUrl(source)+'" target="_blank" rel="noopener" title="Ver fonte">'+value+'</a>':'<span class="rank-number">'+value+'</span>';

  const bar=ascending?"":'<div class="rank-track" role="presentation"><span style="width:'+Math.min(100,v/max*100)+'%"></span></div>';
  const selected=selectedNames().includes(m.name);
  return '<div class="rank-row"><span class="rank-position">'+String(rank).padStart(2,"0")+'</span><span class="rank-name">'+modelBtn(m.name)+'</span><span class="rank-price">'+(p?'<a href="'+safeUrl(p.url)+'" target="_blank" rel="noopener" title="'+esc(p.loja+" / "+cleanText(p.disponibilidade))+'">'+(byPrice?esc(p.loja):money(p.price))+'</a>'+(offerTag(p)?'<small>'+esc(offerTag(p))+'</small>':""):"—")+'</span><div class="rank-value '+(ascending?"no-bar":"")+'">'+bar+sourceLink+'</div><button class="pick '+(selected?"selected":"")+'" data-compare="'+esc(m.name)+'" aria-label="Comparar '+esc(m.name)+'" title="Comparar '+esc(m.name)+'">'+(selected?"✓":"+")+'</button></div>';
 }).join(""):empty("Sem dados para esta métrica.");
 
 $("rankFoot").textContent=valid.length+" de "+filtered.length+" modelos com dados"+(cutoff.length>10?". Empates na 10.ª posição incluídos":"");
}

function offerRows(){
 const list=currentPriceCandidates($("trendModel").value),day=list.map(r=>r.data).sort().at(-1);
 return list.sort((a,b)=>a.price-b.price||b.data.localeCompare(a.data));
}
function displayAvailability(r){
 return cleanText(r.disponibilidade).replace(/ na consulta de \d{1,2}\/\d{1,2}/gi,"").split(";").map(t=>t.trim()).filter(t=>t&&!/^(ficha (vista|ao vivo|pública atual|loja oficial)|preço da ficha|venda direta|venda e expedição diretas|vendido e enviado pela loja|compra online)$/i.test(t)&&!/^ficha vista às \d+h$/i.test(t)).join("; ");
}
function renderPrices(){
 const list=offerRows();
 $("offers").innerHTML=list.length?list.map(r=>'<article class="offer"><div><a href="'+safeUrl(r.url)+'" target="_blank" rel="noopener">'+esc(r.loja)+' ↗</a>'+(offerTag(r)?'<small>'+esc(offerTag(r))+'</small>':"")+'<div class="availability">'+esc((r.data!==latest?fmtDate(r.data)+" · ":"")+displayAvailability(r))+'</div></div><div class="amount">'+money(r.price)+'<small>'+(r.shipping==null?"Portes por confirmar":r.shipping===0?"Portes grátis":"Portes "+money(r.shipping))+'</small></div></article>').join(""):empty("Sem oferta disponível confirmada.");
 renderTrend();
}
function renderTrend(){
 let candidates=rows.filter(r=>r.modelo===$("trendModel").value&&(isObserved(r)||isMarketplace(r)));
 const dates=[...new Set(candidates.map(r=>r.data))].sort(),points=dates.map(d=>{const offer=candidates.filter(r=>r.data===d).sort((a,b)=>a.price-b.price)[0];return {d,v:offer.price,offer}});if(!points.length){$("trendChart").innerHTML=empty("Sem histórico.");return}
 const W=smallScreen()?360:560,H=smallScreen()?230:260,l=smallScreen()?40:50,r=smallScreen()?20:30,t=22,b=35,lo=Math.max(0,Math.floor(Math.min(...points.map(p=>p.v))/10)*10-10),hi=Math.max(lo+20,Math.ceil(Math.max(...points.map(p=>p.v))/10)*10+10),x=i=>points.length===1?W/2:l+(Date.parse(points[i].d)-Date.parse(points[0].d))/(Date.parse(points.at(-1).d)-Date.parse(points[0].d))*(W-l-r),y=v=>t+(hi-v)/(hi-lo)*(H-t-b);
 let c="";for(let i=0;i<5;i++){const v=lo+i*(hi-lo)/4;c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(l-7)+'" y="'+(y(v)+4)+'" text-anchor="end">'+dec(v,0)+' €</text>'}
 if(points.length>1)c+='<polyline fill="none" stroke="#2864c7" stroke-width="2.5" points="'+points.map((p,i)=>x(i)+","+y(p.v)).join(" ")+'"/>';
 const every=Math.max(1,Math.ceil(points.length/6));
 points.forEach((p,i)=>{c+='<circle cx="'+x(i)+'" cy="'+y(p.v)+'" fill="#2864c7" r="4"><title>'+esc(fmtDate(p.d)+": "+money(p.v)+" / "+p.offer.loja+(offerTag(p.offer)?" / "+offerTag(p.offer):""))+'</title></circle>';if(i%every===0||i===points.length-1)c+='<text x="'+x(i)+'" y="'+(H-12)+'" text-anchor="middle">'+esc(dateShort(p.d))+'</text>';if(points.length<=6)c+='<text x="'+x(i)+'" y="'+(y(p.v)-11)+'" text-anchor="middle">'+money(p.v)+'</text>'});
 $("trendChart").innerHTML=plotBase(W,H,c,"Mínimo diário de "+$("trendModel").value);
}
function showDetail(name){
 const m=getModel(name);if(!m)return;const p=priceFor(name);
 $("detailTitle").textContent=name;
 const fields=[["Preço",p?money(p.price)+" ("+priceMeta(p)+")":"—"],["Som global",val(m.mdaqs?.[3]," / 5"),"overall"],["Timbre",val(m.mdaqs?.[0]," / 5"),"timbre"],["Limpeza",val(m.mdaqs?.[1]," / 5"),"distortion"],["Imersão",val(m.mdaqs?.[2]," / 5"),"immersion"],["Encaixe",m.fit],["ANC / bateria",m.anc==null?"—":m.anc?"Sim ("+h(m.batteryANC)+")":"Não"],["Bateria sem ANC",h(m.batteryOff)],["Bateria medida com ANC",measuredBattery(m),"batteryMeasured"],["Peso",weightDisplay(m),"weight"],["Multipoint",m.multipoint===true?"Sim":m.multipoint===false?"Não":m.multipoint,"multipoint"],["Áudio por cabo",m.wired],["Atenuação a 103 Hz",val(m.isolation100," dB"),"isolation"],["Bluetooth / codecs",[m.bluetooth,m.codecs].filter(Boolean).join(" / ")||"—"],["Driver",val(m.driverMm," mm"),"driver"],["Potência de saída",m.ratedOutputMw==null?"—":dec(m.ratedOutputMw,0)+" mW","power"],["Impedância",val(m.impedanceOhm," Ω"),"impedance"],["SPL máximo",val(m.maxSPLdB," dB SPL"),"spl"],["Sensibilidade",m.sensitivityText||val(m.sensitivityDbAt1kHz," dB SPL (1 kHz)"),"sensitivity"],["Nível de saída declarado",m.outputLevelText,"outputLevel"],["Nível sonoro no ensaio",m.labLevelText,"labLevel"],["THD",m.thdText,"thd"],["Carregamento",m.charging],["App / integração",m.integration],["Proteção",m.ip],["Curva",curveStatus(m)]];
 $("detailContent").innerHTML='<dl class="detail-grid">'+fields.filter(([k,v,key])=>!["outputLevel","labLevel","thd"].includes(key)||v).map(([k,v,key])=>'<dt>'+(key?metricHelp(key,k):esc(k))+'</dt><dd>'+esc(cleanText(v??"—"))+'</dd>').join("")+'</dl><p class="small inline-links">'+link(m.specSource,"Ficha técnica")+(m.mdaqs?link(mdaqSource(m),"Nota de som"):link(m.labSource,"Ensaio"))+(m.labSource&&m.labSource!==mdaqSource(m)?link(m.labSource,"Outro ensaio"):"")+(m.audioSpecSource&&m.audioSpecSource!==m.specSource?link(m.audioSpecSource,"Ficha áudio"):"")+(m.audioTestSource?link(m.audioTestSource,"Ensaio áudio"):"")+(m.response?.source?curveLink(m):"")+'</p><div class="detail-actions"><button class="primary" data-compare="'+esc(name)+'">Comparar</button><button data-price="'+esc(name)+'">Ver preços</button></div>';
 $("detail").showModal();
}
const aliases={overview:"compare",acoustics:"compare",database:"catalog"};
function route(){
 const raw=location.hash.slice(1),v=aliases[raw]||raw,id=["compare","catalog","rankings","prices"].includes(v)?v:"compare";
 ["compare","catalog","rankings","prices"].forEach(s=>$(s).hidden=s!==id);
 document.querySelectorAll("nav a").forEach(a=>a.getAttribute("href")==="#"+id?a.setAttribute("aria-current","page"):a.removeAttribute("aria-current"));
 window.scrollTo({top:0,behavior:"instant"});
}
window.addEventListener("hashchange",route);
route();
function togglePlot(showFreq){
 $("freqTab").setAttribute("aria-pressed",showFreq);$("mdaqTab").setAttribute("aria-pressed",!showFreq);$("freqView").hidden=!showFreq;$("mdaqView").hidden=showFreq;$("plotHelp").dataset.metric=showFreq?"frequency":"overall";
}
function toggleCatalog(showList){
 $("listTab").setAttribute("aria-pressed",showList);$("scatterTab").setAttribute("aria-pressed",!showList);$("catalogList").hidden=!showList;$("catalogPlot").hidden=showList;
}
async function load(){
 try{
 const [a,b,ph]=await Promise.all([fetch("overear-catalog.json",{cache:"no-cache"}),fetch("overear-prices.csv",{cache:"no-cache"}),fetch("photos.json",{cache:"no-cache"}).then(r=>r.ok?r.json():{}).catch(()=>({}))]);photos=ph&&typeof ph==="object"&&!Array.isArray(ph)?ph:{};if(!a.ok||!b.ok)throw Error("Não foi possível carregar os dados");
 db=await a.json();rows=parseCSV(await b.text()).map(parsed).filter(r=>r.modelo&&Number.isFinite(r.price));models=new Map(db.models.map(m=>[m.name,m]));latest=rows.map(r=>r.data).sort().at(-1);
 const [first,second,third]=db.defaults||db.models.slice(0,3).map(m=>m.name); selectName("modelA",first);selectName("modelB",second);selectName("modelC",third);selectName("trendModel",first);
 ["modelA","modelB","modelC"].forEach(id=>$(id).addEventListener("change",renderCompare));
 $("addThird").onclick=()=>setThird(true);$("removeThird").onclick=()=>setThird(false);
 $("freqTab").onclick=()=>togglePlot(true);$("mdaqTab").onclick=()=>togglePlot(false);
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

 $("closeMetric").onclick=()=>$("metricDialog").close();
 ["trendModel"].forEach(id=>$(id).addEventListener("change",renderPrices));
 $("closeDetail").onclick=()=>$("detail").close();
 document.addEventListener("click",e=>{const compare=e.target.closest("[data-compare]"),model=e.target.closest("[data-model]"),price=e.target.closest("[data-price]"),point=e.target.closest("[data-scatter]"),metric=e.target.closest("[data-metric]");
 if(metric){showMetric(metric.dataset.metric)}
 else if(compare){if($("detail").open)$("detail").close();chooseModel(compare.dataset.compare)}
 else if(price){$("trendModel").value=price.dataset.price;$("detail").close();renderPrices();location.hash="#prices"}
 else if(model)showDetail(model.dataset.model);
 else if(point){scatterModel=point.dataset.scatter;renderScatter()}
 });
 document.addEventListener("keydown",e=>{if(e.target.matches("svg [data-metric]")&&(e.key==="Enter"||e.key===" ")){e.preventDefault();showMetric(e.target.dataset.metric)}else if(e.target.matches("[data-scatter]")&&(e.key==="Enter"||e.key===" ")){e.preventDefault();scatterModel=e.target.dataset.scatter;renderScatter()}});
 renderCompare();renderPrices();
 }catch(e){console.error(e);$("error").hidden=false;$("error").textContent="Erro ao carregar os dados. "+e.message}
}
load();
