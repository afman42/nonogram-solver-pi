// Nonogram solver: exact line DP propagation, bounded exhaustive probing, then DFS.
// Work is metered in line solves only, never by the clock, so two runs answer identically.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function parseClue(line) {
  const t = line.trim();
  if (t === '' || t === '0') return new Int32Array(0);
  const parts = t.split(' ');
  const out = new Int32Array(parts.length);
  for (let i = 0; i < parts.length; i++) out[i] = +parts[i];
  return out;
}

// Scratch buffers for one line solve, reused across every call.
function makeBuffers(maxL, maxK) {
  const SK = maxK + 1;
  return {
    SK,
    can: new Uint8Array((maxL + 1) * SK),
    bac: new Uint8Array((maxL + 1) * SK),
    pre: new Int32Array(maxL + 2),
    dFill: new Int32Array(maxL + 2),
    emp: new Uint8Array(maxL + 2),
    chg: new Int32Array(maxL + 2),
  };
}

// Solve one line in place: cells 0 = unknown, 1 = filled, 2 = empty.
// Returns -1 on contradiction, else the number of cells changed, whose offsets along the line
// are written to B.chg.
function solveLine(g, base, stride, L, clue, B) {
  const k = clue.length;
  const SK = B.SK;
  const can = B.can;
  const bac = B.bac;
  const pre = B.pre;
  const dF = B.dFill;
  const emp = B.emp;
  const chg = B.chg;
  const n = (L + 1) * SK;
  can.fill(0, 0, n);
  bac.fill(0, 0, n);
  pre[0] = 0;
  for (let i = 0; i < L; i++) pre[i + 1] = pre[i] + (g[base + i * stride] === 2 ? 1 : 0);
  can[0] = 1;
  for (let i = 0; i < L; i++) {
    const ii = i * SK;
    const c = base + i * stride;
    const skip = g[c] !== 1 ? 1 : 0;
    for (let j = 0; j <= k; j++) {
      if (can[ii + j] === 0) continue;
      if (skip) can[ii + SK + j] = 1;
      if (j < k) {
        const e = i + clue[j];
        if (e <= L && pre[e] === pre[i] && (e === L || g[base + e * stride] !== 1)) {
          can[(e === L ? L : e + 1) * SK + j + 1] = 1;
        }
      }
    }
  }
  if (can[L * SK + k] === 0) return -1;
  bac[L * SK + k] = 1;
  for (let i = L - 1; i >= 0; i--) {
    const ii = i * SK;
    const skip = g[base + i * stride] !== 1 ? 1 : 0;
    for (let j = k; j >= 0; j--) {
      let ok = 0;
      if (skip) ok = bac[ii + SK + j];
      if (ok === 0 && j < k) {
        const e = i + clue[j];
        if (e <= L && pre[e] === pre[i] && (e === L || g[base + e * stride] !== 1)) {
          ok = e === L ? bac[L * SK + j + 1] : bac[(e + 1) * SK + j + 1];
        }
      }
      bac[ii + j] = ok;
    }
  }
  dF.fill(0, 0, L + 1);
  emp.fill(0, 0, L + 1);
  // Every block placement reachable from both ends marks its cells fill-possible and its
  // separator empty-possible; the same sweep marks the cells that can be empty in some
  // arrangement that keeps the prefix and the suffix connectable.
  for (let j = 0; j <= k; j++) {
    const len = j < k ? clue[j] : 0;
    const lim = j < k ? L - len : -1;
    for (let i = 0; i <= L; i++) {
      const ii = i * SK + j;
      if (can[ii] === 0) continue;
      if (i < L && g[base + i * stride] !== 1 && bac[ii + SK] !== 0) emp[i] = 1;
      if (j >= k || i > lim) continue;
      if (pre[i + len] !== pre[i]) continue;
      const e = i + len;
      if (e === L) {
        if (bac[L * SK + j + 1] === 0) continue;
      } else {
        if (g[base + e * stride] === 1 || bac[(e + 1) * SK + j + 1] === 0) continue;
        emp[e] = 1;
      }
      dF[i]++;
      dF[e]--;
    }
  }
  let cnt = 0;
  let run = 0;
  for (let i = 0; i < L; i++) {
    run += dF[i];
    const fp = run > 0 ? 1 : 0;
    const ep = emp[i];
    const c = base + i * stride;
    const v = g[c];
    if (v === 0) {
      if (fp && !ep) { g[c] = 1; chg[cnt++] = i; }
      else if (ep && !fp) { g[c] = 2; chg[cnt++] = i; }
      else if (!fp && !ep) return -1;
    } else if (v === 1) {
      if (!fp) return -1;
    } else if (!ep) return -1;
  }
  return cnt;
}

function makeState(W, H, rows, cols) {
  const LC = H + W;
  const lb = new Int32Array(LC);
  const lst = new Int32Array(LC);
  const llen = new Int32Array(LC);
  const lclue = new Array(LC);
  let maxK = 1;
  for (let y = 0; y < H; y++) {
    lb[y] = y * W; lst[y] = 1; llen[y] = W; lclue[y] = rows[y];
    if (rows[y].length > maxK) maxK = rows[y].length;
  }
  for (let x = 0; x < W; x++) {
    lb[H + x] = x; lst[H + x] = W; llen[H + x] = H; lclue[H + x] = cols[x];
    if (cols[x].length > maxK) maxK = cols[x].length;
  }
  const maxL = W > H ? W : H;
  return {
    W, H, lb, lst, llen, lclue,
    B: makeBuffers(maxL, maxK),
    stack: new Int32Array(LC + 2),
    inQ: new Uint8Array(LC),
    sp: 0,
    work: 0,
    cap: 0,
  };
}

function pushLine(s, li) {
  if (s.inQ[li] === 0) { s.inQ[li] = 1; s.stack[s.sp++] = li; }
}

function clearQueue(s) {
  for (let i = 0; i < s.sp; i++) s.inQ[s.stack[i]] = 0;
  s.sp = 0;
}

// Propagate the queued lines to a fixpoint. 1 consistent, 0 contradiction, -1 out of work.
function propagate(s, g) {
  const W = s.W;
  const H = s.H;
  const B = s.B;
  const chg = B.chg;
  while (s.sp > 0) {
    const li = s.stack[--s.sp];
    s.inQ[li] = 0;
    if (++s.work > s.cap) { clearQueue(s); return -1; }
    const r = solveLine(g, s.lb[li], s.lst[li], s.llen[li], s.lclue[li], B);
    if (r < 0) { clearQueue(s); return 0; }
    if (r > 0) {
      if (li < H) {
        const rowBase = li * W;
        for (let i = 0; i < r; i++) {
          const x = chg[i];
          pushLine(s, H + x);
      }
      } else {
        for (let i = 0; i < r; i++) pushLine(s, chg[i]);
      }
    }
  }
  return 1;
}

function solveAll(s, g) {
  const LC = s.W + s.H;
  s.sp = 0;
  for (let i = 0; i < LC; i++) { s.inQ[i] = 1; s.stack[s.sp++] = i; }
  return propagate(s, g);
}

function unknownOf(g) {
  let n = 0;
  for (let i = 0; i < g.length; i++) if (g[i] === 0) n++;
  return n;
}

// Exhaustive probing over the cells of the least-unknown lines: a contradiction on one side
// fixes the other value, and the cells both sides agree on are fixed. Passes until a pass
// gains little (minGainPct percent of the remaining unknowns) or the work runs out.
function probe(s, g, minGainPct) {
  const W = s.W;
  const H = s.H;
  const LC = W + H;
  const counts = new Int32Array(LC);
  const order = [];
  const use = new Uint8Array(LC);
  for (;;) {
    const before = unknownOf(g);
    if (before === 0) return true;
    for (let y = 0; y < H; y++) {
      const b = y * W;
      let n = 0;
      for (let x = 0; x < W; x++) if (g[b + x] === 0) n++;
      counts[y] = n;
    }
    for (let x = 0; x < W; x++) {
      let n = 0;
      for (let y = 0; y < H; y++) if (g[y * W + x] === 0) n++;
      counts[H + x] = n;
    }
    order.length = 0;
    for (let i = 0; i < LC; i++) if (counts[i] > 0) order.push(i);
    order.sort((a, b) => counts[a] - counts[b] || a - b);
    // Small and middle puzzles probe every cell; a 60-to-70 pass covers a quarter of the lines
    // so that a pass stays cheap there.
    const share = W * H > 2600 ? 1 : 4;
    order.length = Math.min(order.length, Math.max(4, (LC * share) >> 2));
    use.fill(0);
    for (let i = 0; i < order.length; i++) use[order[i]] = 1;
    let gained = 0;
    for (let idx = 0; idx < g.length; idx++) {
      if (g[idx] !== 0) continue;
      const cy = (idx / W) | 0;
      if (use[cy] === 0 && use[H + idx - cy * W] === 0) continue;
      if (s.work >= s.cap) return true;
      const x = idx - cy * W;
      const g1 = g.slice();
      g1[idx] = 1;
      s.sp = 0; pushLine(s, cy); pushLine(s, H + x);
      const ok1 = propagate(s, g1);
      if (ok1 < 0) return true;
      if (ok1 === 0) {
        g[idx] = 2;
        s.sp = 0; pushLine(s, cy); pushLine(s, H + x);
        if (propagate(s, g) !== 1) return true;
        gained++;
        continue;
      }
      if (unknownOf(g1) === 0) { g.set(g1); return true; }
      const g2 = g.slice();
      g2[idx] = 2;
      s.sp = 0; pushLine(s, cy); pushLine(s, H + x);
      const ok2 = propagate(s, g2);
      if (ok2 < 0) return true;
      if (ok2 === 0) {
        g[idx] = 1;
        s.sp = 0; pushLine(s, cy); pushLine(s, H + x);
        if (propagate(s, g) !== 1) return true;
        gained++;
        continue;
      }
      if (unknownOf(g2) === 0) { g.set(g2); return true; }
      let ch = 0;
      s.sp = 0;
      for (let i = 0; i < g.length; i++) {
        if (g[i] === 0) {
          const a = g1[i];
          if (a !== 0 && a === g2[i]) {
            g[i] = a;
            ch++;
            const y = (i / W) | 0;
            pushLine(s, y);
            pushLine(s, H + i - y * W);
          }
        }
      }
      if (ch > 0) {
        if (propagate(s, g) !== 1) return true;
        gained += ch;
      }
    }
    if (before - unknownOf(g) <= ((before * minGainPct) / 100)) return true;
    if (gained === 0) return true;
  }
}

// Branch cell: the first unknown cell of the line with the fewest unknown cells (rows first,
// then columns; ties to the lowest index). -1 when the grid is complete.
function chooseCell(s, g) {
  const W = s.W;
  const H = s.H;
  let best = -1;
  let bestCount = 1 << 30;
  for (let y = 0; y < H; y++) {
    const b = y * W;
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (g[b + x] === 0) { n++; if (first < 0) first = b + x; }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      const i = y * W + x;
      if (g[i] === 0) { n++; if (first < 0) first = i; }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  return best;
}

// Iterative DFS on single cells with propagation only. Returns a solved grid or null.
function search(s, root, nodeCap) {
  const W = s.W;
  const H = s.H;
  const frames = [{ g: root, cell: -1, v: 0 }];
  let nodes = 0;
  while (frames.length > 0) {
    const top = frames[frames.length - 1];
    if (top.cell < 0) {
      const idx = chooseCell(s, top.g);
      if (idx < 0) return top.g;
      top.cell = idx;
      top.v = 0;
    }
    if (top.v >= 2) { frames.pop(); continue; }
    if (nodes >= nodeCap || s.work >= s.cap) return null;
    nodes++;
    const ng = top.g.slice();
    ng[top.cell] = top.v++ === 0 ? 1 : 2;
    const y = (top.cell / W) | 0;
    s.sp = 0; pushLine(s, y); pushLine(s, H + top.cell - y * W);
    if (propagate(s, ng) === 1) frames.push({ g: ng, cell: -1, v: 0 });
  }
  return null;
}

function runsOf(g, base, stride, n) {
  const out = [];
  let run = 0;
  for (let i = 0; i < n; i++) {
    if (g[base + i * stride] === 1) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

function sameArr(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function verify(g, W, H, rows, cols) {
  for (let y = 0; y < H; y++) if (!sameArr(runsOf(g, y * W, 1, W), rows[y])) return false;
  for (let x = 0; x < W; x++) if (!sameArr(runsOf(g, x, W, H), cols[x])) return false;
  return true;
}

// Line-solve budget for one instance, by area: the small and middle tiers get enough to
// finish, the 60-to-70 tier gets a hedge only (it is beyond line search on this budget).
function capFor(n) {
  if (n <= 800) return 60000;
  if (n <= 1600) return 150000;
  if (n <= 2600) return 260000;
  return 30000;
}

const GLOBAL_CAP = 500000;
const ids = readdirSync(IN).sort();
const items = [];
const totalWork = () => {
  let t = 0;
  for (const it of items) t += it.s.work;
  return t;
};
for (const id of ids) {
  const lines = readFileSync(join(IN, id, 'puzzle.txt'), 'utf8').split('\n');
  const head = lines[0].trim().split(' ');
  const W = +head[0];
  const H = +head[1];
  const rows = [];
  const cols = [];
  for (let y = 0; y < H; y++) rows.push(parseClue(lines[1 + y]));
  for (let x = 0; x < W; x++) cols.push(parseClue(lines[1 + H + x]));
  const N = W * H;
  const s = makeState(W, H, rows, cols);
  const g = new Int8Array(N);
  const it = { id, W, H, N, rows, cols, s, g, solved: false };
  items.push(it);
  s.cap = Math.min(capFor(N), GLOBAL_CAP - totalWork());
  if (solveAll(s, g) === 1) {
    if (unknownOf(g) === 0) it.solved = verify(g, W, H, rows, cols);
    if (!it.solved) {
      const full = s.cap;
      if (N > 2600) s.cap = s.work + Math.floor((full - s.work) * 0.7);
      probe(s, g, N > 2600 ? 1 : 0);
      s.cap = full;
      if (unknownOf(g) === 0) it.solved = verify(g, W, H, rows, cols);
      if (!it.solved && unknownOf(g) > 0 && s.work < s.cap) {
        const res = search(s, g.slice(), N > 2600 ? 3000 : 200000);
        if (res !== null && verify(res, W, H, rows, cols)) { g.set(res); it.solved = true; }
      }
    }
  }
}

// Leftover budget: keep working the smallest unsolved instance, so a hard puzzle in the small
// or middle tiers is not starved by the 60-to-70 tier.
for (let round = 0; round < 3; round++) {
  const pending = [];
  // The 60-to-70 tier is past what line search reaches on this budget, so leftover work goes
  // to the smaller unsolved instances only.
  for (const it of items) if (!it.solved && it.N <= 2600) pending.push(it);
  if (pending.length === 0) break;
  const left = GLOBAL_CAP - totalWork();
  if (left <= 40000) break;
  pending.sort((a, b) => a.N - b.N || (a.id < b.id ? -1 : 1));
  const share = Math.floor(left / pending.length);
  for (const it of pending) {
    const s = it.s;
    const room = GLOBAL_CAP - totalWork();
    if (room <= 0) break;
    s.cap = s.work + Math.min(share, room);
    if (unknownOf(it.g) === 0) { it.solved = verify(it.g, it.W, it.H, it.rows, it.cols); continue; }
    probe(s, it.g, 0);
    if (unknownOf(it.g) === 0) { it.solved = verify(it.g, it.W, it.H, it.rows, it.cols); continue; }
    if (s.work < s.cap) {
      const res = search(s, it.g.slice(), it.N > 2600 ? 4000 : 200000);
      if (res !== null && verify(res, it.W, it.H, it.rows, it.cols)) { it.g.set(res); it.solved = true; }
    }
  }
}
for (const it of items) {
  const out = [];
  for (let y = 0; y < it.H; y++) {
    let line = '';
    for (let x = 0; x < it.W; x++) line += it.g[y * it.W + x] === 1 ? '#' : '.';
    out.push(line);
  }
  mkdirSync(join(OUT, it.id), { recursive: true });
  writeFileSync(join(OUT, it.id, 'solution.txt'), out.join('\n') + '\n');
  process.stderr.write(`${it.id} ${it.W}x${it.H} solved=${it.solved} work=${it.s.work}\n`);
}
process.stderr.write(`total work ${totalWork()} of ${GLOBAL_CAP}\n`);
