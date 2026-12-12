const fs = require('fs');
const path = 'D:/Downloads/ts-frontend/main.js';
const lines = fs.readFileSync(path, 'utf8').split(/\r?\n/);
const cssStart = lines.findIndex(l => l.includes('.acu-managed-host.acu-ball-host .acu-ball-dock {'));
const cssEnd = lines.findIndex(l => l.includes('.acu-nav-btn span {'));
const cssLines = lines.slice(cssStart, cssEnd + 1);
const jsStart = lines.findIndex(l => l.includes('悬浮圆点（ball mode）'));
const jsEnd = lines.findIndex(l => l.includes('const getIconForTableName = (name)'));
const jsLines = lines.slice(jsStart, jsEnd);
const css = cssLines.join('\n');
const js = jsLines.join('\n');

let pills = '';
const names = ['主角','世界观设定','背包物品','技能功法','势力阵营','人物关系','主线任务','地点位置','剧情总结','装备武器','事件记录','日程安排','杂项备忘','隐藏伏笔'];
names.forEach(n => { pills += `<button class="acu-nav-btn acu-subpill" data-table="${n}"><i class="fa-solid fa-table"></i><span>${n}</span></button>\n`; });
const l1 = [
  ['acu-nav-btn acu-subdot', '仪表盘'],
  ['acu-subdot acu-subgroup', '表格'],
  ['acu-action-btn acu-subdot acu-subdot-action acu-nav-btn', '数据库'],
  ['acu-action-btn acu-subdot acu-subdot-action acu-nav-btn', '编辑器'],
  ['acu-action-btn acu-subdot acu-subdot-action acu-manual-btn acu-nav-btn', '每日更新'],
  ['acu-action-btn acu-subdot acu-subdot-action acu-nav-btn', '按钮管理'],
  ['acu-action-btn acu-subdot acu-subdot-action acu-nav-btn', '设置'],
];
const l1html = l1.map(([cls,label]) => `<button class="${cls}"><i class="fa-solid fa-table"></i><span>${label}</span></button>`).join('\n');

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#111;color:#eee;font-family:sans-serif;}
${css}
</style></head><body>
<div class="acu-managed-host acu-ball-host" id="host" style="position:fixed;inset:0;pointer-events:none;z-index:10010">
  <div class="acu-wrapper acu-theme-dark acu-ball-mode">
    <div class="acu-data-display acu-layout-grid" id="acu-data-area"></div>
    <div class="acu-ball-dock" id="acu-ball-dock" data-side="right">
      <div class="acu-ball-hoverpad" id="acu-ball-hoverpad"></div>
      <button class="acu-ball-main" id="acu-ball-main"><i></i></button>
      <div class="acu-ball-ring" id="acu-ball-ring">
${l1html}
      </div>
      <div class="acu-ball-subring" id="acu-ball-subring">
${pills}      </div>
    </div>
  </div>
</div>
<pre id="out" style="position:fixed;left:8px;top:8px;font-size:11px;white-space:pre;color:#0f0;z-index:99999;max-width:96vw"></pre>
<script>
window.jQuery = function(sel){
  let els;
  if (sel[0]==='.') els=Array.prototype.slice.call(document.querySelectorAll(sel));
  else if (sel[0]==='#'){ const e=document.querySelector(sel); els=e?[e]:[]; }
  else els=Array.prototype.slice.call(document.querySelectorAll(sel));
  const o = els.slice();
  o.hasClass=c=>els.some(e=>e.classList.contains(c));
  o.addClass=c=>{els.forEach(e=>e.classList.add(c)); return o;};
  o.removeClass=c=>{els.forEach(e=>e.classList.remove(c)); return o;};
  return o;
};
const getCore = () => ({ $: window.jQuery, getDB: () => ({}) });
${js}
window.__initBallDock = initBallDock;
</script>
<script>
function sleep(ms){ return new Promise(r=>setTimeout(r,ms)); }
function fire(el,type,x,y){ const ev=new PointerEvent(type,{bubbles:true,clientX:x,clientY:y,pointerId:1}); el.dispatchEvent(ev); }
(async function(){
  const out=[]; const log=k=>out.push(k);
  const dock=document.querySelector('#acu-ball-dock');
  const main=document.querySelector('#acu-ball-main');
  const group=document.querySelector('.acu-subgroup');
  const pad=document.querySelector('#acu-ball-hoverpad');
  const subring=document.querySelector('#acu-ball-subring');
  window.__initBallDock();
  const c=dock.__acuCenter;
  log('center='+JSON.stringify(c)+' vw='+innerWidth+' vh='+innerHeight);
  fire(main,'pointerenter'); await sleep(400);
  log('is-open='+dock.classList.contains('is-open')+' padDisplay='+getComputedStyle(pad).pointerEvents);
  const subs=Array.prototype.slice.call(document.querySelectorAll('.acu-ball-ring .acu-subdot'));
  const pr=pad.getBoundingClientRect();
  log('padRect L='+Math.round(pr.left)+' T='+Math.round(pr.top)+' '+Math.round(pr.width)+'x'+Math.round(pr.height));
  const contains=(x,y)=> x>=pr.left-1 && x<=pr.right+1 && y>=pr.top-1 && y<=pr.bottom+1;
  let cov=true;
  if(!contains(c.x,c.y)) cov=false;
  subs.forEach(function(el){ const r=el.getBoundingClientRect(); if(!contains((r.left+r.right)/2,(r.top+r.bottom)/2)) cov=false; });
  // 主點與最近藥丸之間的空隙中點
  let near=null,nd=1e9;
  subs.forEach(function(el){ const r=el.getBoundingClientRect(); const mx=(r.left+r.right)/2,my=(r.top+r.bottom)/2; const d=(mx-c.x)**2+(my-c.y)**2; if(d<nd){nd=d;near={mx,my,r};} });
  const gapX=(c.x+near.mx)/2, gapY=(c.y+near.my)/2;
  log('gapMid='+Math.round(gapX)+','+Math.round(gapY)+' inPad='+contains(gapX,gapY));
  log('padCoversMainAndAllPills='+cov);
  // 模擬：離開主點 → 進入承接層 → 進入藥丸，應保持展開
  fire(main,'pointerleave', c.x, c.y);
  fire(pad,'pointerenter', gapX, gapY);
  fire(near.r?document.elementFromPoint(near.mx,near.my)||subs[0]:subs[0],'pointerenter', near.mx, near.my);
  await sleep(350);
  log('afterMainToGapToPill is-open='+dock.classList.contains('is-open'));
  // 離開承接層 → 應收起
  fire(pad,'pointerleave', 5, innerHeight-5);
  await sleep(420);
  log('afterLeavePad is-open='+dock.classList.contains('is-open'));
  document.getElementById('out').textContent = out.join('\\n');
  document.title='DONE';
})().catch(e=>{ document.getElementById('out').textContent='ERR '+e.stack; document.title='DONE'; });
</script>
</body></html>`;

fs.mkdirSync('D:/Downloads/ts-frontend/_mock', { recursive: true });
fs.writeFileSync('D:/Downloads/ts-frontend/_mock/ball4-test.html', html, 'utf8');
console.log('written, css', css.length, 'js', js.length);
