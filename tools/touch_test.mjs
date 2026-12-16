// Touch test of the golf card in headless Chrome emulating an Android phone.
// Taps are real CDP touch events (touchStart/touchEnd), so Chrome synthesises the click like a phone does.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const URL_ = process.argv[2] || 'https://kaguravicky-web.github.io/zhidan-golf/?v=h';
const PORT = 9333;
const prof = mkdtempSync(join(process.argv[3] || '/tmp', 'prof-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--no-first-run', '--no-default-browser-check', 'about:blank'],
  { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws, id = 0; const pending = new Map();
const results = []; let fails = 0;
const ok = (name, cond, info) => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${info !== undefined ? '  → ' + JSON.stringify(info) : ''}`); if (!cond) fails++; };
function send(method, params = {}) { return new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); }); }
async function ev(expr) { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval error'); return r.result.value; }
async function tap(sel) {
  const p = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,dis:!!e.disabled}})()`);
  if (!p) throw new Error('not found: ' + sel);
  await sleep(150);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await sleep(60);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(450);
  return p;
}
const typeText = async t => { await send('Input.insertText', { text: t }); await sleep(300); };
async function load(u) { await send('Page.navigate', { url: u }); await sleep(2500); }
try {
  let list;
  for (let i = 0; i < 40; i++) { try { list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (list.length) break; } catch { } await sleep(250); }
  const page = list.find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', m => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' });
  await send('Emulation.setDeviceMetricsOverride', { width: 384, height: 854, deviceScaleFactor: 2.8, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

  await load(URL_);
  await ev(`localStorage.clear()`); await load(URL_);
  const ver = await ev(`document.querySelector('.ver')?.textContent`);
  ok('latest version loaded', /2026-12-16 h/.test(ver || ''), ver);
  ok('touch device', await ev(`navigator.maxTouchPoints>0 && matchMedia('(pointer:coarse)').matches`));
  ok('empty start shows the holes picker', await ev(`!!document.querySelector('[data-act=mk][data-n="18"]')`));

  await tap('[data-act=mk][data-n="18"]');
  ok('18 holes starts a round', await ev(`getComputedStyle(document.querySelector('#mainp')).display!=='none' && document.querySelectorAll('#rib .hn').length===18`));

  const pars = () => ev(`[...document.querySelectorAll('#rib .blk')].map(b=>{const c=[...b.children];return c.slice(12,21).map(e=>e.textContent).join('')+'='+c[21].textContent}).join(' ')`);
  const meta = () => ev(`document.querySelector('#fCourse').value+'|'+document.querySelector('#fTee').value`);
  // select the whole field first: a first round now starts as Laguna Masters, Red
  const retype = async (sel, text) => { await tap(sel); await ev(`document.querySelector(${JSON.stringify(sel)}).select()`); await typeText(text); };
  const LAG = '454434534=36 453445434=36';
  let pm = { pars: await pars(), meta: await meta() };
  ok('first round starts as Laguna Masters, Red, with the card pars', pm.pars === LAG && pm.meta === 'Laguna Masters|Red', pm);
  await retype('#fCourse', 'Warren'); await tap('#entry h2');
  pm = await pars(); ok('another course: Laguna pars are dropped', pm === '444444444=36 444444444=36', pm);
  await retype('#fCourse', 'laguna master'); pm = await pars();
  ok('typing "laguna master" fills the pars', pm === LAG, pm);
  await retype('#fCourse', 'Warren'); await tap('#entry h2');
  await retype('#fTee', 'Gold');
  ok('course and tees typed', await ev(`[document.querySelector('#fCourse').value,document.querySelector('#fTee').value]`).then(v => v[0] === 'Warren' && v[1] === 'Gold'));

  const typeState = () => ev(`[...document.querySelectorAll('#typeSeg button')].map(b=>b.dataset.v+(b.classList.contains('on')?'*':'')+(b.disabled?'!':'')).join(' ')`);
  await tap('#typeSeg [data-v="t"]'); await sleep(1500);
  let ts = await typeState(); const st1 = await ev(`JSON.parse(localStorage.getItem('jgolf_rounds')||'[]').map(r=>r.type).join()`);
  ok('tap Tournament selects it and saves', ts === 'p t*' && st1 === 't', { ts, st1 });
  await tap('#typeSeg [data-v="p"]'); await sleep(300);
  ts = await typeState(); ok('tap Practice switches back', ts === 'p* t', ts);
  await tap('#typeSeg [data-v="t"]'); await sleep(300);
  ts = await typeState(); ok('tap Tournament again', ts === 'p t*', ts);

  await tap('[data-act=par][data-v="5"]');
  await tap('[data-act=s][data-v="6"]');
  await tap('[data-act=p][data-v="2"]');
  await tap('[data-act=st][data-k=pen][data-d="1"]');
  await tap('[data-act=st][data-k=bk][data-d="1"]');
  await tap('[data-act=st][data-k=ch][data-d="1"]');
  await tap('[data-act=st][data-k=ch][data-d="1"]');
  await tap('[data-act=st][data-k=ch][data-d="-1"]');
  await tap('[data-act=tee][data-v=F]');
  await sleep(1500);
  const h1 = await ev(`JSON.parse(localStorage.getItem('jgolf_rounds'))[0].holes[0]`);
  ok('hole 1: par, strokes, putts, penalty, bunker, chips (+ + −), fairway', h1.par === 5 && h1.s === 6 && h1.p === 2 && h1.pen === 1 && h1.bk === 1 && h1.ch === 1 && h1.tee === 'F', h1);

  await tap('[data-act=next]');
  ok('next hole', (await ev(`document.querySelector('#entry h2').textContent`)) === 'Hole 2');
  await tap('[data-act=par][data-v="3"]');
  await tap('[data-act=s][data-v="5"]');
  await tap('[data-act=p][data-v="3"]');
  const tags = await ev(`[...document.querySelectorAll('.tags span')].map(s=>s.textContent)`);
  ok('hole 2 flags 3-putt and big hole', tags.includes('3-putt') && tags.includes('Double bogey or worse'), tags);
  ok('par 3 hides the tee-shot buttons', await ev(`!document.querySelector('[data-act=tee]')`));
  await tap('[data-act=prev]');
  ok('previous hole', (await ev(`document.querySelector('#entry h2').textContent`)) === 'Hole 1');

  await tap('#fNotes'); await typeText('Hole 2: first putt short. Jidam: greens fast');
  await tap('#entry h2'); await sleep(1500);
  ok('notes saved', (await ev(`JSON.parse(localStorage.getItem('jgolf_rounds'))[0].notes`)).startsWith('Hole 2: first putt short'));

  await tap('[data-act=copy]');
  const cm = await ev(`document.querySelector('.copyrow .note').textContent`);
  const cbox = await ev(`(document.querySelector('#stats textarea[readonly]')||{}).value||''`);
  ok('copy for the coach gives the summary (copied, or a box to long-press)', /Copied/.test(cm) || /Strokes 11/.test(cbox), { cm, box: cbox.split('\n')[1] });

  await load(URL_);
  const after = await ev(`({course:document.querySelector('#fCourse').value,tee:document.querySelector('#fTee').value,type:[...document.querySelectorAll('#typeSeg button')].find(b=>b.classList.contains('on'))?.dataset.v,score:document.querySelector('#sc').textContent,notes:document.querySelector('#fNotes').value.slice(0,6)})`);
  ok('everything kept after reopening the page', after.course === 'Warren' && after.tee === 'Gold' && after.type === 't' && after.score === '11+3', after);

  await tap('[data-act=lang][data-v=zh]');
  ok('switch to Chinese', (await ev(`document.querySelector('h1').textContent+'|'+document.querySelector('#typeSeg .on').textContent`)) === '智澹下场记分卡|比赛');
  await tap('[data-act=lang][data-v=en]');

  await tap('.hc[data-i="9"]');
  ok('tap hole 10 on the strip', (await ev(`document.querySelector('#entry h2').textContent`)) === 'Hole 10');

  await tap('[data-act=new]');
  await tap('[data-act=mk][data-st="10"]');
  const nb = await ev(`({holes:[...document.querySelectorAll('#rib .hn')].map(e=>e.textContent).join(','),course:document.querySelector('#fCourse').value,type:document.querySelector('#typeSeg .on').dataset.v})`);
  nb.pars = await pars();
  ok('new back-nine round: holes 10-18, Laguna Masters back-nine pars, practice', nb.holes === '10,11,12,13,14,15,16,17,18' && nb.course === 'Laguna Masters' && nb.pars === '453445434=36' && nb.type === 'p', nb);
  await tap('#typeSeg [data-v="t"]'); await sleep(300);
  ok('Tournament also works on the new round', (await typeState()) === 'p t*');

  await tap('[data-act=del]');
  ok('delete asks to tap again', /Tap again/.test(await ev(`document.querySelector('[data-act=del]').textContent`)));
  await tap('[data-act=del]'); await sleep(500);
  ok('second tap deletes, Warren round stays', (await ev(`JSON.parse(localStorage.getItem('jgolf_rounds')).map(r=>r.course).join()`)) === 'Warren');

  await tap('#arch'); await sleep(2000);
  const ar = await ev(`({h1:document.querySelector('h1').textContent,rows:document.querySelectorAll('#hist tbody tr').length,locked:[...document.querySelectorAll('#typeSeg button')].every(b=>b.disabled),note:!!document.querySelector('#entry .smp')})`);
  ok('archive: 4 old rounds, view only, with a notice', /Archive/.test(ar.h1) && ar.rows === 4 && ar.locked && ar.note, ar);
  const wr = await ev(`[...document.querySelectorAll('#hist tbody tr')].map(r=>r.textContent).find(x=>/Warren/.test(x))||''`);
  ok('archive has the Warren tournament round (90)', /Warren/.test(wr) && /90/.test(wr), wr);
  const lr = await ev(`[...document.querySelectorAll('#hist tbody tr')].map(r=>r.textContent).find(x=>/Laguna/.test(x))||''`);
  ok('archive has the Laguna Masters round (94)', /Laguna/.test(lr) && /94 \(\+22\)/.test(lr), lr);
  await tap('#back'); await sleep(2000);
  ok('back to the card keeps the Warren round', (await ev(`location.search===''&&document.querySelector('#fCourse').value`)) === 'Warren');

  await ev(`localStorage.clear()`);
} catch (e) { results.push('ERROR ' + e.message); fails++; }
finally {
  console.log(results.join('\n')); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  try { ws && ws.close(); } catch { }
  chrome.kill(); await sleep(500); rmSync(prof, { recursive: true, force: true });
  process.exit(fails ? 1 : 0);
}
