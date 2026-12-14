"use strict";
const $=id=>document.getElementById(id);
const money=n=>n==null||!Number.isFinite(n)?"—":new Intl.NumberFormat("pt-PT",{style:"currency",currency:"EUR"}).format(n);
const dec=(n,d=1)=>n==null||!Number.isFinite(n)?"—":new Intl.NumberFormat("pt-PT",{minimumFractionDigits:d,maximumFractionDigits:d}).format(n);
const esc=s=>String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const norm=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const readNum=s=>s==null||String(s).trim()===""?null:Number(String(s).replace(",",".").replace("−","-"));
const fmtDate=s=>{if(!s)return "—";const p=s.split("-");return p.length===3?p[2]+"/"+p[1]+"/"+p[0]:s};
const safeUrl=url=>{try{const u=new URL(url);return /^https?:$/.test(u.protocol)?esc(u.href):"#"}catch{return "#"}};
const link=(url,label)=>url?'<a class="sourceLink" href="'+safeUrl(url)+'" target="_blank" rel="noopener noreferrer">'+esc(label)+' ↗</a>':"—";
const modelBtn=name=>'<button class="modelLink" data-model="'+esc(name)+'">'+esc(name)+'</button>';
const empty=message=>'<div class="empty">'+esc(message)+'</div>';
const colors=["#139772","#de881d","#6685cb"];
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
function latestFor(name,includeMarket=false,excludeExpired=false){
  let r=rows.filter(x=>x.modelo===name&&(isObserved(x)||(includeMarket&&isMarketplace(x))));
  if(excludeExpired){const today=new Date().toISOString().slice(0,10);r=r.filter(x=>!(norm(x.disponibilidade).includes("off10 ate 14/12")&&today>"2026-12-14"))}
  if(!r.length)return null;let date=r.map(x=>x.data).sort().at(-1);return r.filter(x=>x.data===date).sort((a,b)=>a.price-b.price)[0];
}
function stateChip(row){return '<span class="state '+esc(norm(row.estado))+'">'+esc(row.estado)+'</span>'}
function fillSelect(id,items,selected,optional=false){const el=$(id);el.innerHTML=(optional?'<option value="">—</option>':"")+items.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join("");el.value=selected??items[0]??""}
function legend(list){return '<div class="plotLegend">'+list.map((m,i)=>'<span><span class="legendDot" style="background:'+colors[i]+'"></span>'+esc(m.name)+'</span>').join("")+'</div>'}
function plotBase(w,h,content,aria){return '<svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="'+esc(aria)+'" xmlns="http://www.w3.org/2000/svg">'+content+'</svg>'}
function paintHero(){
  $("modelCount").textContent=db.models.length;$("offerCount").textContent=rows.length;$("labCount").textContent=db.models.filter(m=>m.mdaqs).length;
  $("dateCount").textContent=fmtDate(latest).slice(0,5);$("lastUpdate").textContent="Registos · "+fmtDate(latest);
  let p=latestFor("AirPods Pro 3",false,true),s=latestFor("Sony WF-C710N",false,true);
  $("heroPro").textContent=p?money(p.price):"—";$("heroSony").textContent=s?money(s.price):"—";
  $("heroNote").textContent="Últimos registos: "+[p,s].filter(Boolean).map(r=>r.modelo+" "+fmtDate(r.data).slice(0,5)).join(" · ")+". Não são cotações em tempo real.";
}
function filterPrices(){
 const q=norm($("priceSearch").value),date=$("priceDate").value,fit=$("priceFit").value,max=readNum($("priceMax").value),kind=$("priceStatus").value,sort=$("priceSort").value;
 return rows.filter(r=>(date==="all"||r.data===date)&&(!q||norm([r.modelo,r.loja,r.disponibilidade].join(" ")).includes(q))&&(!fit||(fit==="open")===(getModel(r.modelo)?.fit==="Aberto"))&&(max==null||r.price<=max)&&allowed(r,kind)).sort((a,b)=>sort==="model"?a.modelo.localeCompare(b.modelo):sort==="date"?b.data.localeCompare(a.data)||a.price-b.price:sort==="total"?(total(a)??Infinity)-(total(b)??Infinity)||a.price-b.price:a.price-b.price);
}
function renderPrices(){
 const rr=filterPrices();
 $("priceResultCount").textContent=rr.length+" registos · "+new Set(rr.map(x=>x.modelo)).size+" modelos";
 $("offers").innerHTML=rr.length?rr.map(r=>'<tr><td>'+fmtDate(r.data)+'</td><td>'+modelBtn(r.modelo)+'</td><td>'+esc(r.loja)+'</td><td class="num priceStrong">'+money(r.price)+'</td><td class="num">'+money(r.shipping)+'</td><td class="num">'+money(total(r))+'</td><td>'+stateChip(r)+'<span class="note">'+esc(r.disponibilidade)+'</span></td><td>'+link(r.url,"Loja")+'</td></tr>').join(""):'<tr><td colspan="8" class="empty">Nenhum registo corresponde aos filtros.</td></tr>';
 const minima=minByModel(rr).sort((a,b)=>a.price-b.price).slice(0,10);const max=Math.max(...minima.map(r=>r.price),1);
 $("priceBars").innerHTML=minima.length?minima.map(r=>'<div class="barRow"><button title="'+esc(r.modelo)+'" data-model="'+esc(r.modelo)+'">'+esc(r.modelo)+'</button><div class="barTrack" title="'+esc(money(r.price))+'"><span style="width:'+100*r.price/max+'%"></span></div><b>'+money(r.price)+'</b></div>').join(""):empty("Sem preços com estes filtros");
 renderTrend();
}
function renderTrend(){
 let name=$("trendModel").value,kind=$("priceStatus").value;
 const hist=rows.filter(r=>r.modelo===name&&allowed(r,kind));const dayMin=new Map();for(const r of hist){if(!dayMin.has(r.data)||dayMin.get(r.data).price>r.price)dayMin.set(r.data,r)}
 let points=[...dayMin.values()].sort((a,b)=>a.data.localeCompare(b.data)); if(!points.length){$("trendChart").innerHTML=empty("Sem observações deste modelo para o tipo de oferta selecionado.");return}
 const W=540,H=238,l=63,r=18,t=22,b=38,low=Math.max(0,Math.floor(Math.min(...points.map(x=>x.price))*.93/5)*5),high=Math.ceil(Math.max(...points.map(x=>x.price))*1.07/5)*5||5;
 const x=i=>points.length===1?(l+W-r)/2:l+i*(W-l-r)/(points.length-1),y=price=>H-b-(price-low)/(high-low||1)*(H-t-b);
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
 let list=db.models.filter(m=>m.ratings&&(mode==="all"||(mode==="budget"?m.rankBudget:m.rankGeneral)));
 list.sort((a,b)=>(score(b)??0)-(score(a)??0)||(mode==="budget"?a.rankBudget-b.rankBudget:a.rankGeneral-b.rankGeneral));
 $("ranks").innerHTML=list.map((m,i)=>'<tr><td class="num">'+(i+1)+'</td><td class="rankTitle">'+modelBtn(m.name)+(m.evidence==="provisória"?' <span class="state indicativo">Provisório</span>':"")+'<span class="note">'+esc(m.summary)+'</span></td><td class="num">'+money(m.studyPrice)+'</td>'+m.ratings.map(v=>'<td class="num">'+dec(v,1)+'</td>').join("")+'<td class="num">'+dec(m.mdaqs?.[3],1)+(m.name==="AirPods Pro 2 USB-C"?"*":"")+'</td><td class="num"><span class="score">'+(score(m)==null?"—":dec(Math.round((score(m)+1e-8)*10)/10,1))+'</span></td></tr>').join("");
}
function selectMode(newMode){mode=newMode;for(const k of ["General","Budget","All"]){const active=k.toLowerCase()===mode;$("mode"+k).classList.toggle("active",active);$("mode"+k).setAttribute("aria-pressed",active)}resetWeights()}
function renderCompare(){
 activeCompare=[...new Set(["modelA","modelB","modelC"].map(id=>$(id).value).filter(Boolean))].map(getModel).filter(Boolean);
 renderFreq();renderMdaq();renderSpec();
}
const fLabels=["32","63","125","3,15k","8k"];
function renderFreq(){
 const list=activeCompare.filter(x=>x.frequency);if(!list.length){$("freqChart").innerHTML=empty("Não existem pontos de resposta publicados para os modelos selecionados.");return}
 const W=540,H=272,l=44,r=25,t=20,b=39;const values=list.flatMap(m=>m.frequency);const low=Math.min(-10,Math.floor(Math.min(...values)/5)*5),high=Math.max(10,Math.ceil(Math.max(...values)/5)*5);
 const x=i=>l+Math.log(db.frequencies[i]/db.frequencies[0])/Math.log(db.frequencies.at(-1)/db.frequencies[0])*(W-l-r),y=v=>t+(high-v)/(high-low)*(H-t-b);
 let c='';for(let v=low;v<=high;v+=5){c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'" '+(v===0?'style="stroke:#9cb7a8;stroke-dasharray:4 4"':"")+'/><text text-anchor="end" x="'+(l-6)+'" y="'+(y(v)+4)+'">'+(v>0?"+":"")+v+'</text>'}
 db.frequencies.forEach((f,i)=>{c+='<line class="grid" x1="'+x(i)+'" x2="'+x(i)+'" y1="'+t+'" y2="'+(H-b)+'"/><text x="'+x(i)+'" y="'+(H-15)+'" text-anchor="middle">'+fLabels[i]+'</text>'})
 list.forEach(m=>{const color=colors[activeCompare.indexOf(m)];c+='<polyline fill="none" stroke="'+color+'" stroke-width="2.5" points="'+m.frequency.map((v,i)=>x(i)+","+y(v)).join(" ")+'"/>';m.frequency.forEach((v,i)=>{c+='<circle cx="'+x(i)+'" cy="'+y(v)+'" r="4" fill="'+color+'"><title>'+esc(m.name+" · "+db.frequencies[i]+" Hz: "+dec(v)+" dB")+'</title></circle>'})});
 $("freqChart").innerHTML='<div style="width:100%">'+plotBase(W,H,c,"Resposta em frequência em dB relativos a 1 kHz")+legend(activeCompare)+"</div>";
}
function renderMdaq(){
 const list=activeCompare.filter(x=>x.mdaqs);if(!list.length){$("mdaqChart").innerHTML=empty("MDAQS não disponível nos modelos escolhidos.");return}
 const labels=["Timbre","Distorção","Imersão","Global"];const W=540,H=272,l=43,r=15,t=20,b=48,y=v=>H-b-(v-1)/4*(H-t-b);let c="";
 for(let v=1;v<=5;v++){c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(l-7)+'" y="'+(y(v)+4)+'" text-anchor="end">'+v+'</text>'}
 const group=(W-l-r)/4,bar=Math.min(25,group/(activeCompare.length+1.5));
 labels.forEach((label,i)=>{c+='<text x="'+(l+group*(i+.5))+'" y="'+(H-14)+'" text-anchor="middle">'+label+'</text>';
 activeCompare.forEach((m,j)=>{if(m.mdaqs?.[i]==null)return;const v=m.mdaqs[i],xx=l+group*(i+.5)+(j-activeCompare.length/2)*bar+2,yy=y(v);c+='<rect x="'+xx+'" y="'+yy+'" width="'+(bar-4)+'" height="'+Math.max(1,y(1)-yy)+'" rx="3" fill="'+colors[j]+'"><title>'+esc(m.name+" · "+label+": "+dec(v))+'</title></rect><text x="'+(xx+(bar-4)/2)+'" y="'+(yy-5)+'" text-anchor="middle" style="font-size:10px">'+dec(v)+'</text>'})});
 $("mdaqChart").innerHTML='<div style="width:100%">'+plotBase(W,H,c,"Pontuações MDAQS em escala de 1 a 5")+legend(activeCompare)+"</div>";
}
function renderSpec(){
 const list=activeCompare;const value=(n,unit="")=>n==null?"—":dec(n,1)+unit;
 const fields=[
 ["Preço mais recente",m=>{let r=latestFor(m.name,true,true);return r?money(r.price)+" ("+fmtDate(r.data)+")":"—"}],
 ["Preço do estudo",m=>money(m.studyPrice)],["Encaixe",m=>m.fit],["ANC",m=>m.anc?"Sim":"Não"],["MDAQS global",m=>value(m.mdaqs?.[3]," / 5")],
 ["Subgrave · 32 Hz",m=>value(m.frequency?.[0]," dB")],["Grave · 63 Hz",m=>value(m.frequency?.[1]," dB")],["Grave · 125 Hz",m=>value(m.frequency?.[2]," dB")],["Presença · 3,15 kHz",m=>value(m.frequency?.[3]," dB")],["Agudos · 8 kHz",m=>value(m.frequency?.[4]," dB")],["MDAQS timbre",m=>value(m.mdaqs?.[0]," / 5")],["MDAQS distorção",m=>value(m.mdaqs?.[1]," / 5")],["MDAQS imersão",m=>value(m.mdaqs?.[2]," / 5")],["Diâmetro do driver",m=>value(m.driverMm," mm")],["SPL máximo declarado",m=>value(m.maxSPLdB," dB SPL")],["Sensibilidade declarada @ 1 kHz",m=>value(m.sensitivityDbAt1kHz," dB SPL")],
 ["RTINGS graves vs alvo",m=>value(m.rtings?.[0]," dB")],["RTINGS agudos vs alvo",m=>value(m.rtings?.[1]," dB")],
 ["Bateria com ANC",m=>value(m.batteryANC," h")],["Bateria sem ANC",m=>value(m.batteryOff," h")],["Autonomia máx. caixa*",m=>value(m.batteryCase," h")],
 ["Bluetooth",m=>m.bluetooth],["Codecs",m=>m.codecs],["App / integração",m=>m.integration],["Carregamento",m=>m.charging],["Proteção",m=>m.ip],["Descrição",m=>m.summary],["Nota sobre dados",m=>m.notes||m.evidence]
 ];
 $("specHead").innerHTML='<tr><th>Característica</th>'+list.map(m=>'<th>'+modelBtn(m.name)+'</th>').join("")+'</tr>';
 $("specTable").innerHTML=fields.map(([name,fn])=>'<tr><th style="padding:10px 12px;text-align:left;background:#f8faf8">'+esc(name)+'</th>'+list.map(m=>'<td>'+esc(fn(m))+'</td>').join("")+'</tr>').join("")+'<tr><th style="padding:10px 12px;text-align:left">Fontes</th>'+list.map(m=>'<td>'+link(m.specSource,"Ficha")+'<br>'+link(m.labSource,"Ensaio")+'</td>').join("")+'</tr><tr><td colspan="'+(list.length+1)+'" class="caption">* Autonomia total anunciada com caixa, condições podem variar. “—” = não confirmado no conjunto de fontes.</td></tr>';
}
function renderScatter(){
 const cap=Number($("scatterCap").value);const data=db.models.flatMap(m=>{const pr=latestFor(m.name,true,true);return m.mdaqs&&pr&&pr.price<=cap?[{m,pr}]:[]});
 if(!data.length){$("scatterChart").innerHTML=empty("Sem preços e MDAQS para este intervalo.");return}
 const W=960,H=345,l=62,r=25,t=20,b=43,maxX=Math.max(60,Math.ceil(Math.max(...data.map(x=>x.pr.price))/25)*25),x=v=>l+v/maxX*(W-l-r),y=v=>H-b-(v-1)/4*(H-t-b);let c="";
 for(let v=1;v<=5;v++){c+='<line class="grid" x1="'+l+'" x2="'+(W-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(l-7)+'" y="'+(y(v)+4)+'" text-anchor="end">'+v+'</text>'}
 for(let i=0;i<=6;i++){let p=i*maxX/6;c+='<line class="grid" x1="'+x(p)+'" x2="'+x(p)+'" y1="'+t+'" y2="'+(H-b)+'"/><text x="'+x(p)+'" y="'+(H-13)+'" text-anchor="middle">'+dec(p,0)+' €</text>'}
 const sorted=[...data].sort((a,b)=>a.pr.price-b.pr.price);sorted.forEach((d,i)=>{let xx=x(d.pr.price),yy=y(d.m.mdaqs[3]),color=d.m.brand==="Apple"?"#6685cb":isMarketplace(d.pr)?"#de881d":"#139772";c+='<circle class="node" role="button" tabindex="0" data-model="'+esc(d.m.name)+'" cx="'+xx+'" cy="'+yy+'" r="7" fill="'+color+'" aria-label="'+esc(d.m.name+", "+money(d.pr.price)+", MDAQS "+dec(d.m.mdaqs[3]))+'"><title>'+esc(d.m.name+" · "+money(d.pr.price)+" · "+dec(d.m.mdaqs[3])+" · "+fmtDate(d.pr.data))+'</title></circle>';});
 $("scatterChart").innerHTML=plotBase(W,H,c,"Dispersão entre preço do produto e MDAQS global. Selecione um ponto para ficha do modelo.");
 $("scatterLegend").innerHTML='<span class="legendDot" style="background:#6685cb"></span>Apple &nbsp; <span class="legendDot" style="background:#139772"></span>Venda direta &nbsp; <span class="legendDot" style="background:#de881d"></span>Marketplace &nbsp; · '+data.length+' modelos. Passe o rato num ponto ou selecione-o para ver detalhes.';
}
function renderCatalog(){
 const q=norm($("catalogSearch").value),lab=$("catalogLab").value;
 const list=db.models.filter(m=>(!q||norm([m.name,m.brand,m.codecs,m.integration].join(" ")).includes(q))&&(!lab||Boolean(m.mdaqs)===(lab==="true"))).sort((a,b)=>a.name.localeCompare(b.name));
 $("catalogTable").innerHTML=list.length?list.map(m=>'<tr><td>'+modelBtn(m.name)+'</td><td>'+esc(m.fit)+'</td><td>'+(m.anc?"Sim":"Não")+'</td><td>'+esc(m.bluetooth+" · "+m.codecs)+'</td><td class="num">'+dec(m.batteryANC)+'</td><td class="num">'+dec(m.batteryOff)+'</td><td class="num">'+dec(m.mdaqs?.[3])+'</td><td>'+link(m.specSource,"Ficha")+' · '+link(m.labSource,"Ensaio")+'</td></tr>').join(""):'<tr><td colspan="8" class="empty">Sem modelos que correspondam.</td></tr>';
}
function showDetail(name){
 const m=getModel(name);if(!m)return;
 const p=latestFor(name,true,true);
 $("detailContent").innerHTML='<p class="eyebrow">'+esc(m.brand)+" · "+esc(m.fit)+'</p><h2>'+esc(m.name)+'</h2><p>'+esc(m.summary)+'</p><dl>'+[["Preço observado",p?money(p.price)+" · "+p.loja+" · "+fmtDate(p.data):"—"],["Preço do estudo",money(m.studyPrice)],["MDAQS",dec(m.mdaqs?.[3],"1")],["Som / iPhone / ANC",m.ratings?m.ratings.slice(0,3).join(" / "):"—"],["ANC / autonomia",m.anc?"Sim · "+dec(m.batteryANC)+" h":"Não"],["Sem ANC / caixa",dec(m.batteryOff)+" / "+dec(m.batteryCase)+" h"],["Bluetooth / codecs",m.bluetooth+" · "+m.codecs],["Carregamento",m.charging],["App iOS",m.integration],["IP",m.ip],["Evidência",m.notes||m.evidence]].map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>').join("")+'</dl><p>'+link(m.specSource,"Ficha técnica")+' · '+link(m.labSource,"Dados / ensaio")+(p?" · "+link(p.url,"Oferta registada"):"")+'</p><button class="button primary compact" type="button" id="compareThis">Comparar este modelo →</button><br><br>';
 $("detail").showModal();$("compareThis").onclick=()=>{$("modelB").value=name;$("detail").close();renderCompare();location.hash="#acoustics"};
}
async function load(){
 try{
  const [a,b]=await Promise.all([fetch("catalog.json",{cache:"no-cache"}),fetch("prices.csv",{cache:"no-cache"})]);
  if(!a.ok||!b.ok)throw Error("Não foi possível descarregar o catálogo e os preços");
  db=await a.json();rows=parseCSV(await b.text()).map(parsed).filter(r=>r.modelo&&Number.isFinite(r.price));models=new Map(db.models.map(m=>[m.name,m]));
  latest=rows.map(r=>r.data).sort().at(-1);if(!latest)throw Error("Histórico sem registos");
  const dates=[...new Set(rows.map(r=>r.data))].sort().reverse();$("priceDate").innerHTML=dates.map(d=>'<option value="'+esc(d)+'">'+fmtDate(d)+(d===latest?" · último":"")+'</option>').join("")+'<option value="all">Todo o histórico</option>';
  fillSelect("trendModel",[...new Set(rows.map(r=>r.modelo))].sort(),"AirPods Pro 3");
  const names=db.models.map(m=>m.name).sort();fillSelect("modelA",names,"AirPods Pro 3");fillSelect("modelB",names,"Sony WF-C710N");fillSelect("modelC",names,"CMF Buds 2",true);
  ["priceSearch","priceDate","priceFit","priceMax","priceStatus","priceSort"].forEach(id=>$(id).addEventListener("input",renderPrices));$("trendModel").addEventListener("input",renderTrend);
  $("modeGeneral").onclick=()=>selectMode("general");$("modeBudget").onclick=()=>selectMode("budget");$("modeAll").onclick=()=>selectMode("all");$("resetWeights").onclick=resetWeights;
  ["modelA","modelB","modelC"].forEach(id=>$(id).addEventListener("input",renderCompare));$("budgetCompare").onclick=()=>{$("modelA").value="AirPods Pro 3";$("modelB").value="Sony WF-C710N";$("modelC").value="CMF Buds 2";renderCompare()};
  $("scatterCap").addEventListener("input",renderScatter);$("catalogSearch").addEventListener("input",renderCatalog);$("catalogLab").addEventListener("input",renderCatalog);
  document.addEventListener("click",e=>{let b=e.target.closest("[data-model]");if(b)showDetail(b.getAttribute("data-model"))});
  document.addEventListener("keydown",e=>{if(e.target.matches("svg [data-model]")&&(e.key==="Enter"||e.key===" ")){e.preventDefault();showDetail(e.target.getAttribute("data-model"))}});
  paintHero();renderPrices();resetWeights();renderCompare();renderScatter();renderCatalog();
 }catch(e){console.error(e);$("error").hidden=false;$("error").textContent="Erro ao carregar a base de dados: "+e.message+". Abra a página num servidor HTTP (GitHub Pages ou python -m http.server), não diretamente pelo ficheiro."}
}
load();
