// Copyright 2026 Grant.
// Small headless-Chrome helper (used by make-exports.mjs): const b = await browser({ downloads }); await b.go(url); await b.ev('js'); await b.shot('x'); b.close();
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function browser({ downloads, width = 1280, height = 1000, mobile = false, port = 9335 } = {}) {
  const chrome = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu',
    '--remote-debugging-port=' + port, '--user-data-dir=' + join(tmpdir(), 'wrapped-2026-chrome'), '--allow-file-access-from-files', 'about:blank']);
  let targets;
  for (let i = 0; i < 60; i++) { try { targets = await (await fetch('http://127.0.0.1:' + port + '/json')).json(); if (targets.length) break; } catch {} await sleep(250); }
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let n = 0; const pending = {}; const logs = [];
  ws.onmessage = e => { const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('ERR ' + m.params.args.map(a => a.value || a.description).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logs.push('LOG ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
    if (pending[m.id]) { pending[m.id](m.result || m.error); delete pending[m.id]; } };
  const send = (method, params = {}) => new Promise(r => { const id = ++n; pending[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
  const size = (w, h, mob = false) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: mob });
  await size(width, height, mobile);
  if (downloads) await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads.replace(/\//g, '\\') });
  const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };
  return {
    send, ev, logs, size,
    go: async (url, wait = 4000) => { await send('Page.navigate', { url }); await sleep(wait); },
    shot: async (name, full = false) => {
      const p = {}; if (full) { const m = await send('Page.getLayoutMetrics'); p.clip = { x: 0, y: 0, width: m.cssContentSize.width, height: Math.min(m.cssContentSize.height, 16000), scale: 1 }; p.captureBeyondViewport = true; }
      const { data } = await send('Page.captureScreenshot', p); writeFileSync(name + '.png', Buffer.from(data, 'base64')); },
    close: () => { ws.close(); chrome.kill(); },
  };
}
