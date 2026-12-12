const fs = require('fs');
const lines = fs.readFileSync('D:/Downloads/ts-frontend/main.js','utf8').split(/\r?\n/);
const cssStart = lines.findIndex(l => l.includes('.acu-managed-host.acu-ball-host .acu-ball-dock {'));
const cssEnd = lines.findIndex(l => l.includes('.acu-nav-btn span {'));
const css = lines.slice(cssStart, cssEnd+1).join('\n');
const jsStart = lines.findIndex(l => l.includes('悬浮圆点（ball mode）'));
const jsEnd = lines.findIndex(l => l.includes('const getIconForTableName = (name)'));
const js = lines.slice(jsStart, jsEnd).join('\n');
const names = ['主角','世界观设定','背包物品','技能功法','势力阵营','人物关系','主线任务','地点位置','剧情总结','装备武器','事件记录','日程安排','杂项备忘','隐藏伏笔'];
let pills = names.map(n => `<button class="acu-nav-btn acu-subpill" data-table="${n}"><i class="fa-solid fa-table"></i><span>${n}</span></button>`).join('\n');
const l1 = [
  ['acu-nav-btn acu-subdot','仪表盘','dashboard'],
  ['acu-subdot acu-subgroup','表格','group'],
  ['acu-action-btn acu-subdot acu-subdot-action acu-nav-btn','数据库','db'],
  ['acu-action-btn acu-subdot acu-subdot-action acu-nav-btn','编辑器','editor'],
  ['acu-action-btn acu-subdot acu-subdot-action acu-manual-btn acu-nav-btn','状态填表','manual'],
  ['acu-action-btn acu-subdot acu-subdot-action acu-nav-btn','按钮管理','btnmgr'],
  ['acu-action-btn acu-subdot acu-subdot-action acu-nav-btn','设置','settings'],
];
const l1html = l1.map(([cls,label,key]) => `<button class="${cls}" data-key="${key}"><i class="fa-solid fa-table"></i><span>${label}</span></button>`).join('\n');
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#0d0d0d;color:#eee;font-family:sans-serif;}
${css}
</style></head><body>
<div class="acu-managed-host acu-ball-host" id="host">
 <div class="acu-wrapper acu-theme-dark acu-ball-mode">
  <div class="acu-data-display" id="acu-data-area"></div>
  <div class="acu-ball-dock" id="acu-ball-dock" data-side="right">
   <div class="acu-ball-hoverpad" id="acu-ball-hoverpad"></div>
   <button class="acu-ball-main" id="acu-ball-main"><i></i></button>
   <div class="acu-ball-ring" id="acu-ball-ring">
${l1html}
   </div>
   <div class="acu-ball-subring" id="acu-ball-subring">
${pills}
   </div>
  </div>
 </div>
</div>
<script>
window.jQuery=function(sel){
  let els;
  if(sel[0]==='.') els=Array.prototype.slice.call(document.querySelectorAll(sel));
  else if(sel[0]==='#'){const e=document.querySelector(sel);els=e?[e]:[];}
  else els=Array.prototype.slice.call(document.querySelectorAll(sel));
  const o=els.slice();
  o.hasClass=c=>els.some(e=>e.classList.contains(c));
  o.addClass=c=>{els.forEach(e=>e.classList.add(c));return o;};
  o.removeClass=c=>{els.forEach(e=>e.classList.remove(c));return o;};
  o[0]=els[0]; return o;
};
const getCore=()=>({ $:window.jQuery, getDB:()=>({}) });
${js}
window.__initBallDock=initBallDock;
window.__positionPanel=positionBallPanel;
window.__dock=()=>document.querySelector('#acu-ball-dock');
window.__state=function(){ const d=document.querySelector('#acu-ball-dock'); return { open:d.classList.contains('is-open'), sub:d.classList.contains('sub-open'), center:d.__acuCenter||null, padL1:d.__padL1||null, l1Zone:d.__l1Zone||null }; };
window.__initBallDock();
window.__ready=true;
</script></body></html>`;
fs.writeFileSync('D:/Downloads/ts-frontend/_mock/ball6-test.html', html, 'utf8');
console.log('written css', css.length, 'js', js.length);
