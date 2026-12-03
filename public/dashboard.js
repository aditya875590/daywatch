import { dashboard } from './usage.js';
import { parseUpload, maxFileBytes } from './import-usage.js';

const $ = id => document.getElementById(id);
const html = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const integer = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation:'compact', maximumFractionDigits:2 });
const usd = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD', maximumFractionDigits:2 });
const dateFormatter = new Intl.DateTimeFormat('en-US', {month:'short', day:'numeric', timeZone:'UTC'});
const fmtDate = day => dateFormatter.format(new Date(day + 'T00:00:00Z'));
const shortRange = (start, end) => start === end ? fmtDate(start) : fmtDate(start) +
  (start.slice(0,4) === end.slice(0,4) ? '' : ', '+start.slice(0,4)) + ' – ' + fmtDate(end);
const fullRange = (start,end) => shortRange(start,end) + ', ' + end.slice(0,4);
const display = (v, formatter) => v === null ? '—' : formatter(v);
const formats = { requests:v=>integer.format(v), errorRate:v=>v.toFixed(2)+'%', spend:v=>usd.format(v) };
const names = {requests:'Daily requests',errorRate:'Daily error rate',spend:'Daily reported spend'};
const icons = {
  requests:'<path d="M2 16V9m6 7V3m6 13v-5m6 5V6"/>',
  errorRate:'<path d="M2 12h4l3-7 4 13 3-8 2 2h4"/>',
  spend:'<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="12" cy="12" r="3"/>',
  service:'<path d="m12 3 8 4.5-8 4.5-8-4.5zM4 12l8 4.5 8-4.5M4 16l8 4.5 8-4.5"/>'
};
const icon = key => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[key]+'</svg>';
let meta, data, requestId = 0;
let metric = 'requests';
const storageKey = 'daywatch.upload.v1';
let upload, loadedKey, sourceURL, visibleNotes = 100;
const datasetKey = () => new URLSearchParams(location.search).get('upload') || '';
function filters() {
  const query = new URLSearchParams(location.search);
  return { service: query.get('service') || '', start: query.get('start') || meta.start, end: query.get('end') || meta.end };
}
async function getJSON(path) {
  const response = await fetch(path);
  if (!response.ok) {
    const body = await response.json().catch(()=>({}));
    throw Error(body.error || 'The API returned ' + response.status + '.');
  }
  return response.json();
}
function setFilters(next) {
  const state = { ...filters(), ...next };
  const url = new URL(location.href);
  url.search = '';
  if (datasetKey()) url.searchParams.set('upload', datasetKey());
  if (state.service) url.searchParams.set('service',state.service);
  if (state.start !== meta.start) url.searchParams.set('start',state.start);
  if (state.end !== meta.end) url.searchParams.set('end',state.end);
  url.hash = '';
  history.pushState(null,'',url);
  load();
}
function view() {
  const notes = location.hash === '#notes';
  $('notes').hidden = !notes || !meta;
  $('overview').hidden = notes || !data;
  for (const id of ['notes','overview']) {
    const link = $('nav-'+id);
    if ((id==='notes')===notes) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
  }
  document.title = (notes ? 'Data notes' : 'Operations overview') + ' · Daywatch';
}
function renderNotes() {
  $('notes-scope').textContent = meta.rawCount + ' source rows · ' + meta.usableCount + ' usable observations · ' + fullRange(meta.start,meta.end);
  $('note-list').innerHTML = meta.notes.slice(0,visibleNotes).map(n=>'<li><strong>'+html(n.issue)+'</strong> · '+html(n.service)+' · '+fmtDate(n.date)+'<span>'+html(n.action)+'</span></li>').join('') || '<li>No data-quality issues detected.</li>';
  $('more-notes').hidden = meta.notes.length <= visibleNotes;
}

function restoreUpload(key) {
  if (upload?.key === key) return upload;
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(storageKey)); } catch { /* Storage is optional. */ }
  if (!saved || saved.key !== key) throw Error('This upload is unavailable in this tab. Choose Upload JSON to open the file again, or select Use sample.');
  upload = { ...saved, prepared: parseUpload(saved.text) };
  return upload;
}

function showSource(current) {
  if (sourceURL) URL.revokeObjectURL(sourceURL);
  sourceURL = current ? URL.createObjectURL(new Blob([current.text], {type:'application/json'})) : null;
  const link = $('source-link');
  link.hidden = false;
  link.href = sourceURL || '/api/source';
  if (current) link.download = current.name; else link.removeAttribute('download');
  $('dataset-name').textContent = current?.name || 'service-usage.json';
}

function switchDataset(key) {
  const url = new URL(location.pathname, location.origin);
  if (key) url.searchParams.set('upload', key);
  history.pushState(null,'',url);
  $('search').value = '';
  metric = 'requests';
  load();
}

async function load() {
  const id = ++requestId;
  const key = datasetKey();
  $('use-sample').hidden = !key;
  $('feedback').hidden = false;
  $('feedback').textContent = 'Loading service usage…';
  $('retry').hidden = true;
  try {
    if (loadedKey !== key) {
      const current = key ? restoreUpload(key) : null;
      const next = current ? { ...current.prepared.meta, notes:current.prepared.notes } : await getJSON('/api/meta');
      if (id !== requestId) return;
      meta = next;
      loadedKey = key;
      showSource(current);
      visibleNotes = 100;
      $('service').replaceChildren(new Option('All services',''),...meta.services.map(s=>new Option(s,s)));
      renderNotes();
    }
    const state = filters();
    const result = key ? dashboard(upload.prepared, state) : await getJSON('/api/usage?' + new URLSearchParams(state));
    if (id !== requestId) return;
    data = result;
    $('service').value = data.service;
    $('date-label').textContent = shortRange(data.start,data.end);
    $('scope').textContent = fullRange(data.start, data.end) + '  ·  ' + data.services.length + (data.services.length===1?' service':' services') + '  ·  ' + data.regionCount + (data.regionCount===1?' region':' regions');
    $('feedback').hidden = true;
    view(); renderMetrics(); renderTrend(); renderInsight(); renderTable();
  } catch (error) {
    if (id !== requestId) return;
    if (key !== loadedKey) {
      meta = undefined;
      loadedKey = undefined;
      $('dataset-name').textContent = key ? 'Unavailable upload' : 'service-usage.json';
      $('source-link').hidden = true;
    }
    data = undefined;
    view();
    $('feedback').textContent = 'Unable to show usage. ' + error.message;
    $('retry').hidden = false;
  }
}

$('open-upload').addEventListener('click', () => {
  $('usage-file').value = '';
  $('upload-error').textContent = '';
  $('analyze-file').disabled = true;
  $('upload-dialog').showModal();
});
$('close-upload').addEventListener('click', () => $('upload-dialog').close());
$('usage-file').addEventListener('change', () => {
  $('upload-error').textContent = '';
  $('analyze-file').disabled = !$('usage-file').files.length;
});
$('analyze-file').addEventListener('click', async () => {
  const file = $('usage-file').files[0];
  if (!file) return;
  const button = $('analyze-file');
  button.disabled = true;
  try {
    if (file.size > maxFileBytes) throw Error('Choose a file up to 2 MiB.');
    const text = await file.text();
    if (!$('upload-dialog').open || file !== $('usage-file').files[0]) return;
    const prepared = parseUpload(text);
    const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), b=>b.toString(16).padStart(2,'0')).join('');
    const saved = { key, name: file.name, text };
    let message = 'Analyzed ' + prepared.meta.usableCount + ' of ' + prepared.meta.rawCount + ' records.';
    try { sessionStorage.setItem(storageKey, JSON.stringify(saved)); }
    catch { message += ' Browser storage is unavailable. Reopen the file after refreshing.'; }
    upload = { ...saved, prepared };
    $('upload-dialog').close();
    $('import-status').textContent = message;
    $('import-status').hidden = false;
    switchDataset(saved.key);
  } catch (error) {
    $('upload-error').textContent = error.message;
  } finally {
    button.disabled = !$('usage-file').files.length;
  }
});
$('use-sample').addEventListener('click', () => {
  $('import-status').hidden = true;
  switchDataset('');
});
$('more-notes').addEventListener('click', () => { visibleNotes += 100; renderNotes(); });
function linePath(values,x,y) {
  let d = '', move = true;
  values.forEach((v,i)=>{
    if (v===null) { move=true; return; }
    d += (move?'M':'L') + x(i).toFixed(2) + ' ' + y(v).toFixed(2) + ' ';
    move = false;
  });
  return d;
}
function spark(key,color) {
  const values=data.daily.map(d=>d[key]);
  const valid=values.filter(v=>v!==null);
  if (!valid.length) return '';
  const lo=Math.min(...valid), hi=Math.max(...valid);
  const x=i=>3+84*i/Math.max(1,values.length-1), y=v=>hi===lo?16:28-24*(v-lo)/(hi-lo);
  const path=linePath(values,x,y);
  const dots = values.map((v,i)=>v!==null&&(values[i-1]??null)===null&&(values[i+1]??null)===null?'<circle cx="'+x(i)+'" cy="'+y(v)+'" r="2" fill="'+color+'"/>':'').join('');
  return '<svg class="spark" viewBox="0 0 90 32" aria-hidden="true"><path d="'+path+'" stroke="'+color+'" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'+dots+'</svg>';
}
function renderMetrics() {
  const t = data.totals;
  const cards = [
    ['requests','Total requests',display(t.requests,v=>compact.format(v)),t.observed+' of '+data.expected+' records available','#518963'],
    ['errorRate','Error rate',display(t.errorRate,formats.errorRate),display(t.errors,integer.format)+' failed requests','#bc8a3d'],
    ['spend','Reported spend',display(t.spend,usd.format),t.priced+' of '+data.expected+' records priced','#9982b9']
  ];
  $('metrics').innerHTML = cards.map(([key,label,value,note,color])=>'<article class="metric"><div class="metric-head"><span class="metric-icon">'+icon(key)+'</span>'+label+'</div><div class="metric-data"><strong title="'+display(t[key],formats[key])+'">'+value+'</strong>'+spark(key,color)+'</div><small>'+note+'</small></article>').join('');
}
function renderInsight() {
  const insight = data.insight;
  if (!insight) {
    const short = data.daily.length<14;
    const top = data.services[0];
    if (short && top?.errors > 0) {
      const share = Math.round(100 * top.errors / data.totals.errors);
      $('insight').innerHTML = '<h3>'+html(top.service)+' recorded '+integer.format(top.errors)+' failed requests</h3><p>'+share+'% of the errors in this selection. A weekly comparison needs 14 days.</p>';
    } else {
      $('insight').innerHTML = '<h3>'+(short?'Two weeks needed':'No rise to flag')+'</h3><p>'+(short?'Select at least 14 days to compare two complete weeks.':'No service with two complete reporting weeks showed a higher error rate in the latest week.')+'</p>';
    }
    return;
  }
  const investigating = data.service===insight.service && metric==='errorRate';
  $('insight').innerHTML = '<h3>'+html(insight.service)+' error rate rose</h3><strong class="delta">+'+insight.delta.toFixed(2)+' <small>percentage points</small></strong><p>'+formats.errorRate(insight.previous)+' ('+shortRange(insight.previousStart,insight.previousEnd)+') to '+formats.errorRate(insight.recent)+' ('+shortRange(insight.recentStart,insight.end)+').</p>'
    + (investigating?'':'<button id="inspect">Inspect '+html(insight.service)+'</button>');
  $('inspect')?.addEventListener('click',()=>{ metric='errorRate'; $('search').value=''; setFilters({service:insight.service}); });
}
function renderTable() {
  if (!data) return;
  const query=$('search').value.trim().toLowerCase();
  const rows=data.services.filter(s=>s.service.includes(query));
  $('table-body').innerHTML=rows.map(s=>'<tr><td><button class="service-link" data-service="'+html(s.service)+'" aria-label="Filter by '+html(s.service)+'"><span class="service-block swatch'+(meta.services.indexOf(s.service)%8)+'">'+icon('service')+'</span><span>'+html(s.service)+'<span class="service-region">'+html(s.regions.join(', '))+'</span></span></button></td><td>'+display(s.requests,integer.format)+'</td><td>'+display(s.errors,integer.format)+'</td><td>'+display(s.errorRate,formats.errorRate)+'</td><td>'+display(s.peakP95,v=>integer.format(v)+' ms')+'</td><td>'+display(s.spend,usd.format)+'</td></tr>').join('') || '<tr><td colspan="6">No services match your search.</td></tr>';
  $('table-foot').textContent='Showing '+rows.length+' of '+data.services.length+' services';
}
function axisLabel(v) {
  if (metric === 'errorRate') return Number(v.toFixed(2))+'%';
  return (metric==='spend'?'$':'')+compact.format(v);
}
function renderTrend() {
  if (!data || $('overview').hidden) return;
  for (const btn of document.querySelectorAll('[data-metric]')) btn.setAttribute('aria-pressed',String(btn.dataset.metric===metric));
  $('chart-legend').textContent=names[metric];
  $('chart-subtitle').textContent=data.service || 'All services';
  const plot=$('plot'), w=Math.max(250,Math.round(plot.getBoundingClientRect().width)), h=170;
  const left=47,right=w-15,top=12,bottom=140, series=data.daily, values=series.map(p=>p[metric]);
  const max=Math.max(0,...values.filter(v=>v!==null)), raw=(max || 1)/3, base=10**Math.floor(Math.log10(raw));
  const step=([1,2,2.5,5,10].find(x=>x>=raw/base) || 10)*base, ceiling=step*Math.max(1,Math.ceil((max||1)/step));
  const x=i=>series.length===1?(left+right)/2:left+(right-left)*i/(series.length-1);
  const y=v=>bottom-(bottom-top)*v/ceiling;
  let art='<title>'+names[metric]+'</title><defs><linearGradient id="wash" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#88bb94" stop-opacity=".38"/><stop offset="1" stop-color="#88bb94" stop-opacity=".04"/></linearGradient></defs>';
  for(let tick=0;tick<=Math.round(ceiling/step);tick++) {
    const pos=y(tick*step); art+='<path class="grid-line" d="M'+left+' '+pos+'H'+right+'"/><text class="axis" x="'+(left-7)+'" y="'+(pos+4)+'" text-anchor="end">'+axisLabel(tick*step)+'</text>';
  }
  const tickCount=Math.min(series.length,w<410?3:6);
  for(let i=0;i<tickCount;i++) {
    const idx=Math.round(i*(series.length-1)/Math.max(1,tickCount-1)), anchor=tickCount===1?'middle':i===0?'start':i===tickCount-1?'end':'middle';
    art+='<text class="axis" x="'+x(idx)+'" y="163" text-anchor="'+anchor+'">'+fmtDate(series[idx].date)+'</text>';
  }
  const path=linePath(values,x,y);
  for(const part of path.trim().split('M').filter(Boolean)) {
    const nums=part.trim().split(/[ L]+/), first=nums[0], last=nums.at(-2);
    art+='<path d="M'+part+' L'+last+' '+bottom+' L'+first+' '+bottom+'Z" fill="url(#wash)"/>';
  }
  art+='<path d="'+path+'" fill="none" stroke="#43845a" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>';
  if (!values.some(v=>v!==null)) art+='<text class="axis" x="'+(w/2)+'" y="74" text-anchor="middle">No measurements in this period</text>';
  series.forEach((d,i)=>{
    const val=values[i], isolated=val!==null&&(values[i-1]??null)===null&&(values[i+1]??null)===null;
    const x1=i===0?left-6:(x(i-1)+x(i))/2, x2=i===series.length-1?right+6:(x(i)+x(i+1))/2;
    art+='<g tabindex="'+(i===0?'0':'-1')+'" role="img" aria-label="'+html(readout(d))+'" class="chart-point" data-day="'+i+'"><rect x="'+x1+'" y="'+top+'" width="'+(x2-x1)+'" height="'+(bottom-top)+'" fill="transparent"/>';
    if(val!==null) art+='<circle '+(isolated?'':'class="point-marker"')+' cx="'+x(i)+'" cy="'+y(val)+'" r="4" fill="#306d47" stroke="white" stroke-width="1.5"/>';
    art+='</g>';
  });
  plot.setAttribute('viewBox','0 0 '+w+' '+h);
  plot.setAttribute('aria-label',names[metric]+'. Use left and right arrow keys to explore.');
  plot.innerHTML=art;
  $('chart-readout').textContent=series.length===1?readout(series[0]):'';
}
function readout(day) {
  const coverage=metric==='spend'?day.priced:day.observed;
  return fmtDate(day.date)+' · '+display(day[metric],formats[metric])+(coverage<day.expected?' · '+coverage+'/'+day.expected+' records':'');
}
function inspectPoint(event) {
  const el=event.target.closest('[data-day]');
  if(!el || !data) return;
  $('chart-readout').textContent=readout(data.daily[Number(el.dataset.day)]);
}
$('plot').addEventListener('pointerover',inspectPoint);
$('plot').addEventListener('focusin',inspectPoint);
$('plot').addEventListener('keydown',e=>{
  const point=e.target.closest('[data-day]');
  if(!point || !['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
  e.preventDefault();
  let i=Number(point.dataset.day)+(e.key==='ArrowRight'?1:-1);
  if(e.key==='Home') i=0;
  if(e.key==='End') i=data.daily.length-1;
  const next=$('plot').querySelector('[data-day="'+Math.max(0,Math.min(data.daily.length-1,i))+'"]');
  point.setAttribute('tabindex','-1'); next.setAttribute('tabindex','0'); next.focus();
});
document.querySelector('.segment').addEventListener('click',e=>{
  const btn=e.target.closest('[data-metric]'); if(btn){metric=btn.dataset.metric;renderTrend();renderInsight();}
});
$('service').addEventListener('change',()=>{ $('search').value=''; setFilters({service:$('service').value}); });
$('search').addEventListener('input',renderTable);
$('table-body').addEventListener('click',e=>{
  const btn=e.target.closest('[data-service]'); if(btn){$('search').value='';setFilters({service:btn.dataset.service});$('service').focus();}
});
$('open-dates').addEventListener('click',()=>{
  for(const key of ['start','end']) {$(key).min=meta.start;$(key).max=meta.end;$(key).value=data[key];}
  $('date-error').textContent=''; $('dates').showModal();
});
$('cancel').addEventListener('click',()=>$('dates').close());
document.querySelector('.presets').addEventListener('click',e=>{
  const n=e.target.dataset.days; if(!n)return;
  const begin=n==='all'?meta.start:new Date(Date.parse(meta.end)-(Number(n)-1)*86400000).toISOString().slice(0,10);
  $('start').value=begin<meta.start?meta.start:begin;$('end').value=meta.end;$('date-error').textContent='';
});
$('date-form').addEventListener('submit',e=>{
  e.preventDefault();const start=$('start').value,end=$('end').value;
  if(start>end){$('date-error').textContent='Start date must be on or before end date.';return;}
  $('dates').close();setFilters({start,end});
});
$('retry').addEventListener('click',()=>{switchDataset(datasetKey());});
window.addEventListener('popstate',()=>{ $('import-status').hidden=true; load(); });
window.addEventListener('hashchange',()=>{view(); renderTrend();});
new ResizeObserver(()=>renderTrend()).observe(document.querySelector('.plot-wrap'));
load();
