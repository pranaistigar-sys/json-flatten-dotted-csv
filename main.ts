// Fastest nested JSON flattener to dotted CSV.
// A trie over key-path segments assigns each column an index once, so the
// hot walk never builds or hashes a dotted name per cell. Dotted keys are
// split into segments, so {"a.b":1} and {"a":{"b":2}} share one column.
// Rows are kept as sparse (columnIndex, escapedCell) pairs in one flat
// array; rendering adapts: gap-emission for sparse tables, array-join for
// dense ones. Columns sort in JavaScript's default string order.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const file = readdirSync(inDir)[0];
const rows = JSON.parse(readFileSync(inDir + '/' + file, 'utf8'));

// Quote a field exactly when it holds a comma, quote, LF or CR;
// the four indexOf probes short-circuit on the common clean field.
function esc(s) {
  return s.indexOf(',') < 0 && s.indexOf('"') < 0 && s.indexOf('\n') < 0 && s.indexOf('\r') < 0
    ? s
    : '"' + s.replace(/"/g, '""') + '"';
}

const root = { c: Object.create(null), i: -1, n: null };
const colNames = [];
const pairs = [];
const offsets = new Array(rows.length + 1);

// Slow path: create trie nodes, splitting a dotted key into segments.
// The root's name is null so an empty first segment (key ".y") keeps its dot.
function slowNode(node, key) {
  let start = 0;
  for (;;) {
    const dot = key.indexOf('.', start);
    const seg = dot < 0 ? (start === 0 ? key : key.slice(start)) : key.slice(start, dot);
    let child = node.c[seg];
    if (child === undefined) {
      child = { c: Object.create(null), i: -1, n: node.n === null ? seg : node.n + '.' + seg };
      node.c[seg] = child;
    }
    node = child;
    if (dot < 0) return node;
    start = dot + 1;
  }
}

function walk(o, node) {
  const ks = Object.keys(o);
  for (let j = 0; j < ks.length; j++) {
    const k = ks[j], v = o[k];
    let nd = node.c[k];
    if (nd === undefined) nd = slowNode(node, k);
    const t = typeof v;
    if (t === 'object') {
      if (v === null) {
        if (nd.i < 0) { nd.i = colNames.length; colNames.push(nd.n); }
        pairs.push(nd.i, '');
      } else if (Array.isArray(v)) {
        if (nd.i < 0) { nd.i = colNames.length; colNames.push(nd.n); }
        const s = JSON.stringify(v);
        // More than one element always means a comma, so always quoted.
        pairs.push(nd.i, v.length > 1 ? '"' + s.replace(/"/g, '""') + '"' : esc(s));
      } else walk(v, nd);
    } else {
      if (nd.i < 0) { nd.i = colNames.length; colNames.push(nd.n); }
      pairs.push(nd.i, t === 'string' ? esc(v) : t === 'number' ? '' + v : v ? 'true' : 'false');
    }
  }
}
for (let i = 0; i < rows.length; i++) { offsets[i] = pairs.length; walk(rows[i], root); }
offsets[rows.length] = pairs.length;

const names = colNames.slice().sort();
const n = names.length;
const posOf = Object.create(null);
for (let j = 0; j < n; j++) posOf[names[j]] = j;
const pos = new Array(n);
for (let j = 0; j < n; j++) pos[j] = posOf[colNames[j]];

// Header first, then one rendered line per input row, in input order.
const pieces = [names.map(esc).join(','), '\n'];
const avgCells = rows.length ? pairs.length / 2 / rows.length : 0;
if (n <= 80 || avgCells > n / 3) {
  const cells = new Array(n);
  for (let r = 0; r < rows.length; r++) {
    cells.fill('');
    for (let p = offsets[r]; p < offsets[r + 1]; p += 2) cells[pos[pairs[p]]] = pairs[p + 1];
    pieces.push(cells.join(','), '\n');
  }
} else {
  const commaStr = ','.repeat(n);
  const buf = [];
  for (let r = 0; r < rows.length; r++) {
    buf.length = 0;
    for (let p = offsets[r]; p < offsets[r + 1]; p += 2) buf.push(pos[pairs[p]], pairs[p + 1]);
    for (let a = 2; a < buf.length; a += 2) {
      const kp = buf[a], kv = buf[a + 1];
      let b = a - 2;
      while (b >= 0 && buf[b] > kp) { buf[b + 2] = buf[b]; buf[b + 3] = buf[b + 1]; b -= 2; }
      buf[b + 2] = kp; buf[b + 3] = kv;
    }
    let line = '', prev = 0;
    for (let a = 0; a < buf.length; a += 2) {
      const g = a === 0 ? buf[a] : buf[a] - prev;
      if (g > 0) line += commaStr.slice(0, g);
      line += buf[a + 1];
      prev = buf[a];
    }
    if (buf.length === 0) { if (n > 1) line = commaStr.slice(0, n - 1); }
    else if (prev < n - 1) line += commaStr.slice(0, n - 1 - prev);
    pieces.push(line, '\n');
  }
}
writeFileSync(outDir + '/' + file.slice(0, -3) + '.out', pieces.join(''));
