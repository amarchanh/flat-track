#!/usr/bin/env node
// Aplica los resultados de extract.js a data/:
//   --mode review   → los añade a data/revision.json (pendientes de revisar en la web)
//   --mode refresh  → actualiza data/pisos.json (sin pisar lo editado a mano)
// Se ejecuta justo después de «git pull», para fusionar con los cambios hechos desde la web.
const fs = require('fs');
const path = require('path');
const FTCore = require('../site/core.js');

const ROOT = path.join(__dirname, '..');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')); } catch (e) { return d; } };
const write = (f, v) => fs.writeFileSync(path.join(ROOT, f), JSON.stringify(v, null, 1) + '\n');

const argv = process.argv.slice(2);
const mode = argv[argv.indexOf('--mode') + 1] || 'review';
const file = argv.find((a) => a.endsWith('.json')) || 'results.json';
const results = JSON.parse(fs.readFileSync(file, 'utf8'));

let pisos = read('data/pisos.json', []);
if (mode === 'refresh') {
  for (const r of results) pisos = FTCore.upsertInto(pisos, r);
  write('data/pisos.json', pisos);
} else {
  let q = read('data/revision.json', []);
  for (const r of results) q = FTCore.enqueueInto(q, r, pisos);
  write('data/revision.json', q);
}
console.log(`Aplicados ${results.length} resultado(s) en modo ${mode}.`);
