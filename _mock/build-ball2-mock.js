const fs = require('fs');
const path = 'D:/Downloads/ts-frontend/main.js';
const lines = fs.readFileSync(path, 'utf8').split(/\r?\n/);
// extract by content markers (line numbers shift as file is edited)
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
const tag = (cls) => `<button class="${cls}"><i></i></button>`;

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#111;color:#eee;font-family:sans-serif;}
${css}
</style></head><body>
<div class="acu-managed-host acu-ball-host" id="host" style="position:fixed;inset:0;pointer-events:none;z-index:10010">
  <div class="acu-wrapper acu-theme-dark acu-ball-mode">
    <div class="acu-data-display acu-layout-grid" id="acu-data-area"></div>
    <div class="acu-ball-dock" id="acu-ball-dock" data-side="right">
      <button class="acu-ball-main" id="acu-ball-main"><i></i></button>
      <div class="acu-ball-ring" id="acu-ball-ring">
        ${tag('acu-nav-btn acu-subdot')}
        ${tag('acu-subdot acu-subgroup')}
        ${tag('acu-action-btn acu-subdot acu-subdot-action acu-nav-btn')}
      </div>
      <div class="acu-ball-subring" id="acu-ball-subring">
${pills}      </div>
    </div>
  </div>
</div>
<pre id="out" style="position:fixed;left:8px;top:8px;font-size:11px;white-space:pre;color:#0f0;z-index:99999"></pre>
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
  const subring=document.querySelector('#acu-ball-subring');
  window.__initBallDock();
  const c=dock.__acuCenter;
  log('center='+JSON.stringify(c)+' vw='+innerWidth+' vh='+innerHeight);
  // open level1
  fire(main,'pointerenter'); await sleep(20);
  log('afterMainEnter is-open='+dock.classList.contains('is-open'));
  // open sub via group hover
  fire(group,'pointerenter'); await sleep(30);
  log('afterGroupEnter sub-open='+dock.classList.contains('sub-open'));
  const gr=group.getBoundingClientRect(); const gx=gr.left+gr.width/2, gy=gr.top+gr.height/2;
  const sr=subring.getBoundingClientRect();
  log('groupCenter='+Math.round(gx)+','+Math.round(gy));
  log('subringRect='+Math.round(sr.left)+','+Math.round(sr.top)+' '+Math.round(sr.width)+'x'+Math.round(sr.height));
  log('subringInside='+(sr.left>=0 && sr.top>=0 && sr.right<=innerWidth && sr.bottom<=innerHeight));
  log('pills='+document.querySelectorAll('.acu-subpill').length);
  const zone=dock.__subZone;
  log('zone='+JSON.stringify(zone));
  const mcx=(sr.left+sr.right)/2, mcy=(sr.top+sr.bottom)/2;
  const inZone=(x,y)=>zone&&x>=zone.x1&&x<=zone.x2&&y>=zone.y1&&y<=zone.y2;
  log('groupInZone='+inZone(gx,gy)+' menuCenterInZone='+inZone(mcx,mcy));
  // move from group to menu center: should keep open
  fire(document,'pointermove',mcx,mcy); await sleep(360);
  log('afterMoveToMenu is-open='+dock.classList.contains('is-open')+' sub-open='+dock.classList.contains('sub-open'));
  // move far away: should close
  fire(document,'pointermove',5,innerHeight-5); await sleep(420);
  log('afterMoveFar is-open='+dock.classList.contains('is-open')+' sub-open='+dock.classList.contains('sub-open'));
  // reopen and click a pill -> sub should close
  fire(main,'pointerenter'); fire(group,'pointerenter'); await sleep(30);
  log('reopened sub-open='+dock.classList.contains('sub-open'));
  fire(document.querySelector('.acu-subpill'),'click'); await sleep(40);
  log('afterPillClick sub-open='+dock.classList.contains('sub-open'));
  // chat height stability: measure #acu-data-area display none impact none since fixed; simulate via body height unchanged
  document.getElementById('out').textContent = out.join('\\n');
  document.title='DONE';
})().catch(e=>{ document.getElementById('out').textContent='ERR '+e.stack; });
</script>
</body></html>`;

fs.mkdirSync('D:/Downloads/ts-frontend/_mock', { recursive: true });
fs.writeFileSync('D:/Downloads/ts-frontend/_mock/ball2-test.html', html, 'utf8');
console.log('written, css bytes', css.length, 'js bytes', js.length, 'pills', names.length);
