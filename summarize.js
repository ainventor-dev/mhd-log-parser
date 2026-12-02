'use strict';
// Usage: node summarize.js <log.csv>
// Runs the parser inside index.html, so the page and this command share one copy of the code.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

try {
  const file = process.argv[2];
  if (!file) throw new Error('Usage: node summarize.js <log.csv>');
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const {summarize, maxBytes} = vm.runInNewContext(script + '\n({summarize, maxBytes})');
  if (fs.statSync(file).size > maxBytes) throw new Error('Choose a CSV of 10 MiB or less.');
  const {rowCount, channels} = summarize(fs.readFileSync(file, 'utf8'));
  // Channel names come from the file: strip control characters before printing to a terminal.
  const clean = text => text.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
  const number = value => value === null ? '-' : String(Number(value.toPrecision(10)));
  console.log(rowCount + ' rows, ' + channels.length + ' channels');
  console.log(['channel', 'numeric', 'min', 'max', 'mean', 'flat'].join('\t'));
  for (const {name, count, min, max, mean, flat} of channels) {
    console.log([clean(name), count, number(min), number(max), number(mean), flat ? 'yes' : 'no'].join('\t'));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
