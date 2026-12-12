// Real-mouse CDP test for ball hover behaviour
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');

const url = process.argv[2] || 'file:///D:/Downloads/ts-frontend/_mock/ball6-test.html';
const port = 9333;
const edge = path.join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe');
const ud = path.join(os.tmpdir(), 'edgecdp_' + Date.now());
const outFile = path.join(os.tmpdir(), 'ball6-cdp-result.json');

const child = spawn(edge, [
  '--headless=new','--disable-gpu','--no-sandbox','--remote-allow-origins=*','--window-size=750,1289',
  '--remote-debugging-port=' + port, '--user-data-dir=' + ud, url
], { stdio: 'ignore', detached: true });
child.unref();

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/json/list');
      const list = await r.json();
      const pg = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (pg) return pg;
    } catch (e) { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('no target');
}

function makeRpc(ws) {
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(JSON.stringify(msg.error))) : p.res(msg.result); }
  });
  return (method, params) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
}

async function evaluate(rpc, expr) {
  const r = await rpc('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}

async function moveTo(rpc, x, y) {
  await rpc('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(x), y: Math.round(y), buttons: 0 });
}

async function glide(rpc, x1, y1, x2, y2, steps) {
  steps = steps || 18;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await moveTo(rpc, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
    await sleep(14);
  }
}

(async () => {
  const results = {};
  try {
    const pg = await getTarget();
    const ws = new WebSocket(pg.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    const rpc = makeRpc(ws);
    await rpc('Runtime.enable');
    await rpc('Page.enable');
    // wait ready
    for (let i = 0; i < 60; i++) { const ok = await evaluate(rpc, 'window.__ready===true').catch(() => false); if (ok) break; await sleep(200); }
    // viewport
    const vp = await evaluate(rpc, 'JSON.stringify({vw:innerWidth,vh:innerHeight})');
    results.viewport = JSON.parse(vp);
    // rects
    const rects = await evaluate(rpc, `(function(){
      var m=document.querySelector('#acu-ball-main').getBoundingClientRect();
      var pills=Array.prototype.slice.call(document.querySelectorAll('#acu-ball-ring .acu-subdot')).map(function(el){var r=el.getBoundingClientRect();return {key:el.getAttribute('data-key'),label:(el.querySelector('span')||{}).textContent||'',cx:(r.left+r.right)/2,cy:(r.top+r.bottom)/2,w:r.width,h:r.height,group:el.classList.contains('acu-subgroup')};});
      return JSON.stringify({main:{cx:(m.left+m.right)/2,cy:(m.top+m.bottom)/2,w:m.width,h:m.height},pills:pills});
    })()`);
    const R = JSON.parse(rects);
    results.rects = R.main && R.pills.map(p => ({ key: p.key, label: p.label, cx: Math.round(p.cx), cy: Math.round(p.cy), group: p.group }));
    const mcx = R.main.cx, mcy = R.main.cy;
    // choose a non-group action pill nearest to main
    let target = null, nd = 1e18;
    R.pills.forEach(p => { if (!p.group) { const d = (p.cx - mcx) ** 2 + (p.cy - mcy) ** 2; if (d < nd) { nd = d; target = p; } } });
    // ---- Test L1: hover main -> glide to action pill ----
    await moveTo(rpc, mcx, mcy);
    await sleep(250);
    results.afterHoverMain = JSON.parse(await evaluate(rpc, 'JSON.stringify(window.__state())'));
    await glide(rpc, mcx, mcy, target.cx, target.cy, 20);
    await sleep(750);
    results.afterMoveToPill = JSON.parse(await evaluate(rpc, 'JSON.stringify(window.__state())'));
    results.pillTarget = { key: target.key, label: target.label };
    results.pillOpacity = await evaluate(rpc, `(function(){var el=[].slice.call(document.querySelectorAll('#acu-ball-ring .acu-subdot')).filter(function(e){return e.getAttribute('data-key')===${JSON.stringify(target.key)}})[0]; return el?getComputedStyle(el).opacity:null;})()`);
    results.pillVisibleCount = await evaluate(rpc, `[].slice.call(document.querySelectorAll('#acu-ball-ring .acu-subdot')).filter(function(e){return parseFloat(getComputedStyle(e).opacity)>0.5}).length`);
    results.dockHoverOnPill = await evaluate(rpc, "(function(){try{return window.__dock().matches(':hover');}catch(e){return 'err:'+e;}})()");
    // ---- Test path through gap midpoint (main edge -> pill) already covered by glide ----
    // ---- Test L2: reset, hover group, glide to subpill ----
    await moveTo(rpc, 6, 6); await sleep(400);
    await sleep(900);
    results.afterMoveAway = JSON.parse(await evaluate(rpc, 'JSON.stringify(window.__state())'));
    results.dockHoverAway = await evaluate(rpc, "(function(){try{return window.__dock().matches(':hover');}catch(e){return 'err:'+e;}})()");
    const group = R.pills.find(p => p.group);
    if (group) {
      await moveTo(rpc, mcx, mcy); await sleep(250);
      await glide(rpc, mcx, mcy, group.cx, group.cy, 20); await sleep(320);
      results.afterHoverGroup = JSON.parse(await evaluate(rpc, 'JSON.stringify(window.__state())'));
      const sp = await evaluate(rpc, `(function(){var el=document.querySelector('#acu-ball-subring .acu-subpill'); if(!el)return null; var r=el.getBoundingClientRect(); return JSON.stringify({cx:(r.left+r.right)/2,cy:(r.top+r.bottom)/2});})()`);
      const SP = sp ? JSON.parse(sp) : null;
      results.subpillRect = SP;
      if (SP) {
        await glide(rpc, group.cx, group.cy, SP.cx, SP.cy, 20);
        await sleep(750);
        results.afterMoveToSubpill = JSON.parse(await evaluate(rpc, 'JSON.stringify(window.__state())'));
      }
    }
    // CSS :hover backstop: 在指標停在主點上時強制移除 is-open，子點仍應可見（純 CSS）
    await moveTo(rpc, mcx, mcy); await sleep(260);
    await evaluate(rpc, "document.querySelector('#acu-ball-dock').classList.remove('is-open')");
    await sleep(180);
    results.cssBackstop = await evaluate(rpc, "(function(){var d=document.querySelector('#acu-ball-dock');var els=[].slice.call(document.querySelectorAll('#acu-ball-ring .acu-subdot'));return {open:d.classList.contains('is-open'),hover:d.matches(':hover'),visible:els.filter(function(e){return parseFloat(getComputedStyle(e).opacity)>0.5}).length};})()");
    await moveTo(rpc, 6, 6); await sleep(500);
    results.cssBackstopAfterLeave = await evaluate(rpc, "(function(){var els=[].slice.call(document.querySelectorAll('#acu-ball-ring .acu-subdot'));return els.filter(function(e){return parseFloat(getComputedStyle(e).opacity)>0.5}).length;})()");
    // 面版置中/尺寸檢查
    results.panelGeom = JSON.parse(await evaluate(rpc, `(function(){
      var p=document.querySelector('#acu-data-area'); p.classList.add('visible');
      window.__positionPanel(window.jQuery);
      var r=p.getBoundingClientRect();
      return JSON.stringify({vw:innerWidth,vh:innerHeight,left:Math.round(r.left),top:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height),rightGap:Math.round(innerWidth-r.right),bottomGap:Math.round(innerHeight-r.bottom)});
    })()`));
    results.ok = true;
    ws.close();
  } catch (e) {
    results.ok = false; results.error = String(e && e.stack || e);
  }
  fs.writeFileSync(outFile, JSON.stringify(results, null, 2), 'utf8');
  try { child.kill(); } catch (e) {}
  console.log('RESULT_FILE ' + outFile);
  process.exit(0);
})();
