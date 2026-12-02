'use strict';
// Run with Node and headless Firefox (Marionette client adapted from AInventor CVSS tests).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const {once} = require('node:events');
const vm = require('node:vm');
const net = require('node:net');
const path = require('node:path');
const {spawn, execFileSync} = require('node:child_process');

const qa = fs.mkdtempSync(path.join(__dirname, '.qa-'));
const profile = path.join(qa, 'profile');
fs.mkdirSync(profile);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const port = 20000 + Math.floor(Math.random() * 20000);
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries({
  'marionette.port': port, 'browser.shell.checkDefaultBrowser': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'network.dns.disablePrefetch': true, 'network.predictor.enabled': false
}).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));

let socket, buffer = Buffer.alloc(0), nextId = 1;
const waiting = new Map();

function onData(chunk) {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const colon = buffer.indexOf(':');
    if (colon < 0) return;
    const length = Number(buffer.subarray(0, colon));
    if (buffer.length < colon + 1 + length) return;
    const message = JSON.parse(buffer.subarray(colon + 1, colon + 1 + length));
    buffer = buffer.subarray(colon + 1 + length);
    if (!Array.isArray(message)) continue;
    const [, id, error, result] = message;
    const pending = waiting.get(id);
    waiting.delete(id);
    if (error) pending.reject(Error(error.error + ': ' + error.message));
    else pending.resolve(result);
  }
}

function send(name, params = {}) {
  const id = nextId++;
  const body = JSON.stringify([0, id, name, params]);
  socket.write(Buffer.byteLength(body) + ':' + body);
  return new Promise((resolve, reject) => waiting.set(id, {resolve, reject}));
}

async function connect() {
  for (let i = 0; i < 180; i++) {
    try {
      await new Promise((resolve, reject) => {
        socket = net.connect(port, '127.0.0.1');
        socket.once('connect', resolve);
        socket.once('error', reject);
      });
      socket.on('data', onData);
      socket.on('error', () => {});
      socket.on('close', () => {
        for (const pending of waiting.values()) pending.reject(Error('Firefox closed the Marionette connection.'));
        waiting.clear();
      });
      return;
    } catch { await sleep(500); }
  }
  throw Error('Firefox did not open its Marionette port.');
}

const execute = async (script, args = []) =>
  (await send('WebDriver:ExecuteScript', {script, args})).value;

function testCore(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  for (const [, script] of scripts) new vm.Script(script);
  const {summarize, sampleCSV} = vm.runInNewContext(scripts[0][1] + '\n({summarize, sampleCSV})');
  assert.equal(sampleCSV, fs.readFileSync(path.join(__dirname, 'sample-synthetic.csv'), 'utf8'));
  const result = JSON.parse(JSON.stringify(summarize(sampleCSV)));
  assert.equal(result.rowCount, 3);
  assert.deepEqual(result.channels, [
    {name: 'Time', count: 3, min: 0, max: 0.2, mean: 0.1, flat: false},
    {name: 'Boost (Bar)', count: 3, min: -0.1, max: 0.5, mean: 0.2, flat: false},
    {name: 'Coolant (*C)', count: 3, min: 90, max: 90, mean: 90, flat: true},
    {name: 'RPM (RPM)', count: 3, min: 2000, max: 2600, mean: 2300, flat: false}
  ]);
  const old = summarize('\uFEFFTime,"Boost, PSI",Text,MHD version 1.7 Example\r\n' +
    '0,1e1,"a""b",0\r\n1,,x,0\r\n2,20,,0');
  assert.deepEqual(Array.from(old.channels, c => c.name), ['Time', 'Boost, PSI', 'Text']);
  assert.equal(old.channels[1].mean, 15);
  assert.equal(old.channels[1].count, 2);
  assert.equal(old.channels[2].mean, null);
  assert.equal(summarize('Time,RPM\n0,10\n1,10').channels[1].flat, false);
  assert.throws(() => summarize('Time,RPM\n0,"wide'), /unclosed quote/);
  assert.throws(() => summarize('Time,RPM\n0,1,2'), /more columns/);
  assert.throws(() => summarize('Time,RPM'), /at least one data row/);
  assert.throws(() => summarize('Time,RPM\n' + '0,1\n'.repeat(75001)), /75,000/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none';/);
  assert.doesNotMatch(html, /https?:\/\/|<script[^>]+src=|<link\b|\bfetch\s*\(/i);
  console.log('PASS MHD header variants, sample statistics, flat threshold, CSV errors and row limit, inline syntax and offline markup');
}

async function main() {
  const file = path.join(__dirname, 'index.html');
  const url = pathToFileURL(file).href;
  testCore(fs.readFileSync(file, 'utf8'));
  const cli = execFileSync(process.execPath, [path.join(__dirname, 'summarize.js'),
    path.join(__dirname, 'sample-synthetic.csv')], {encoding: 'utf8'});
  assert.ok(fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8').includes(cli),
    'README example output matches the command');
  console.log('PASS command line output matches the README example');
  const snap = '/snap/firefox/current/usr/lib/firefox/firefox';
  const executable = process.env.FIREFOX || (fs.existsSync(snap) ? snap : 'firefox');
  const browser = spawn(executable, ['--headless', '--no-remote', '--marionette',
    '-remote-allow-system-access', '--profile', profile], {
    stdio: 'ignore', env: {...process.env, TMPDIR: qa, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1'}
  });
  const closed = once(browser, 'close');
  try {
    await connect();
    await send('WebDriver:NewSession', {capabilities: {alwaysMatch: {}}});
    await send('WebDriver:SetWindowRect', {width: 1200, height: 900});
    await send('WebDriver:Navigate', {url});
    assert.equal(await execute('return document.querySelector("#results").hidden'), true);
    const find = async value => Object.values((await send('WebDriver:FindElement',
      {using: 'css selector', value})).value)[0];
    await send('WebDriver:ElementSendKeys', {
      id: await find('#file'), text: path.join(__dirname, 'sample-synthetic.csv')
    });
    for (let i = 0; i < 100 && await execute('return document.querySelector("#results").hidden'); i++) {
      await sleep(50);
    }
    assert.match(await execute('return document.querySelector("#status").textContent'), /sample-synthetic\.csv · 3 rows · 4 channels/);
    assert.match(await execute('return document.querySelector("#channels").textContent'), /Coolant \(\*C\) \(flat\)/);
    assert.equal(await execute('return document.querySelector("#warning").hidden'), false);

    const exported = await execute(`
      let json;
      const create = URL.createObjectURL;
      const click = HTMLAnchorElement.prototype.click;
      try {
        URL.createObjectURL = blob => { json = blob; return create.call(URL, blob); };
        HTMLAnchorElement.prototype.click = () => {};
        document.querySelector('#save').click();
        return json.type;
      } finally {
        URL.createObjectURL = create;
        HTMLAnchorElement.prototype.click = click;
      }`);
    assert.equal(exported, 'application/json');
    await send('WebDriver:ElementClick', {id: await find('#clear')});
    assert.equal(await execute('return document.querySelector("#channels").children.length'), 0);
    await send('WebDriver:ElementClick', {id: await find('#sample')});
    assert.match(await execute('return document.querySelector("#status").textContent'), /^Synthetic sample/);
    assert.deepEqual(await execute('return performance.getEntriesByType("resource").map(entry => entry.name)'), []);

    const fixture = path.join(qa, 'phone.html');
    fs.writeFileSync(fixture, '<iframe title="Phone layout" style="width:400px;height:850px;border:0" src="' + url + '"></iframe>');
    await send('WebDriver:Navigate', {url: pathToFileURL(fixture).href});
    await send('WebDriver:SwitchToFrame', {element: await find('iframe')});
    await send('WebDriver:ElementClick', {id: await find('#sample')});
    const [width, visible, content] = await execute(
      'return [innerWidth, document.documentElement.clientWidth, document.documentElement.scrollWidth]');
    assert.equal(width, 400);
    assert.equal(content, visible, 'No horizontal page overflow at 400 px');
    if (process.env.MHD_SCREENSHOT) {
      const image = await send('WebDriver:TakeScreenshot', {full: true});
      fs.writeFileSync(process.env.MHD_SCREENSHOT, Buffer.from(image.value, 'base64'));
    }
    await send('WebDriver:SwitchToFrame', {id: null});
    await send('Marionette:SetContext', {value: 'chrome'});
    assert.deepEqual(await execute(`return Services.console.getMessageArray()
      .filter(message => message instanceof Ci.nsIScriptError &&
        !(message.flags & Ci.nsIScriptError.warningFlag) && message.sourceName === arguments[0])
      .map(message => message.errorMessage);`, [url]), []);
    console.log('PASS headless Firefox file import, sample, flat warning, JSON export action, clear, zero resource requests, console and 400 px layout');
  } finally {
    socket?.destroy();
    browser.kill();
    await closed;
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(qa, {recursive: true, force: true}));
