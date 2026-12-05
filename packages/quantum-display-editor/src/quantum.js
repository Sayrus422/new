/**
 * QDISP — quantum core: statevector + density-matrix simulation.
 *
 * Conventions
 * -----------
 * - Qubit q is bit q of the basis index (little-endian, Qiskit-style):
 *   index = sum_q bit_q * 2^q. Display pixel i (row-major) === qubit i.
 * - Statevector: Float64Array(2*d), interleaved [re0, im0, re1, im1, ...].
 * - Density matrix: Float64Array(2*d*d), rho[a,b] at ((a*d+b)*2).
 * - Single-qubit matrices: flat [re00,im00, re01,im01, re10,im10, re11,im11].
 * - Exact simulation is capped at 6 qubits (d=64); density-matrix
 *   stabilization lab is recommended for n <= 5.
 */

export const MAX_QUBITS = 6;

// ---------------------------------------------------------------------------
// Small complex helpers (operate on [re, im] pairs / flat arrays)
// ---------------------------------------------------------------------------

export function cadd(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
export function cmul(a, b) { return [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]; }
export function cconj(a) { return [a[0], -a[1]]; }
export function cabs2(a) { return a[0] * a[0] + a[1] * a[1]; }

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

const S = Math.SQRT1_2;
const I2 = [1, 0, 0, 0, 0, 0, 1, 0];
const X2 = [0, 0, 1, 0, 1, 0, 0, 0];
const Y2 = [0, 0, 0, -1, 0, 1, 0, 0];
const Z2 = [1, 0, 0, 0, 0, 0, -1, 0];
const H2 = [S, 0, S, 0, S, 0, -S, 0];
const S2 = [1, 0, 0, 0, 0, 0, 0, 1]; // diag(1, i)
const T2 = [1, 0, 0, 0, 0, 0, S, S]; // diag(1, e^{i pi/4})

export function rxMatrix(theta) {
  const c = Math.cos(theta / 2), s = Math.sin(theta / 2);
  return [c, 0, 0, -s, 0, -s, c, 0];
}
export function ryMatrix(theta) {
  const c = Math.cos(theta / 2), s = Math.sin(theta / 2);
  return [c, 0, -s, 0, s, 0, c, 0];
}
export function rzMatrix(theta) {
  const c = Math.cos(theta / 2), s = Math.sin(theta / 2);
  return [c, s, 0, 0, 0, 0, c, -s];
}
export function phaseMatrix(phi) {
  return [1, 0, 0, 0, 0, 0, Math.cos(phi), Math.sin(phi)];
}

/**
 * Rotation by `theta` around an arbitrary axis (nx,ny,nz):
 * U = cos(theta/2) I - i sin(theta/2) (n·sigma).
 * Used for imperfect decoupling pulses (axis/flip-angle errors).
 */
export function rotationMatrix(nx, ny, nz, theta) {
  const c = Math.cos(theta / 2), s = Math.sin(theta / 2);
  return [c, -s * nz, -s * ny, -s * nx, s * ny, -s * nx, c, s * nz];
}

export const SINGLE_GATES = ["I", "X", "Y", "Z", "H", "S", "T", "Rx", "Ry", "Rz", "Phase"];
export const TWO_QUBIT_GATES = ["CNOT", "CZ", "SWAP"];
export const ALL_GATES = [...SINGLE_GATES, ...TWO_QUBIT_GATES];

export function gateMatrix(name, angle = 0) {
  switch (name) {
    case "I": return [...I2];
    case "X": return [...X2];
    case "Y": return [...Y2];
    case "Z": return [...Z2];
    case "H": return [...H2];
    case "S": return [...S2];
    case "T": return [...T2];
    case "Rx": return rxMatrix(angle);
    case "Ry": return ryMatrix(angle);
    case "Rz": return rzMatrix(angle);
    case "Phase": return phaseMatrix(angle);
    default: throw new Error(`Unknown single-qubit gate: ${name}`);
  }
}

export function isSingleGate(name) { return SINGLE_GATES.includes(name); }
export function isTwoQubitGate(name) { return TWO_QUBIT_GATES.includes(name); }

// ---------------------------------------------------------------------------
// Statevector
// ---------------------------------------------------------------------------

export function dim(n) { return 1 << n; }

export function createState(n, basis = 0) {
  const d = dim(n);
  const s = new Float64Array(2 * d);
  s[2 * basis] = 1;
  return s;
}

export function cloneState(s) { return new Float64Array(s); }

export function applySingle(state, n, target, U) {
  const d = dim(n);
  const bit = 1 << target;
  const [a00, b00, a01, b01, a10, b10, a11, b11] = U;
  for (let i = 0; i < d; i++) {
    if (i & bit) continue;
    const j = i | bit;
    const r0 = state[2 * i], i0 = state[2 * i + 1];
    const r1 = state[2 * j], i1 = state[2 * j + 1];
    state[2 * i] = a00 * r0 - b00 * i0 + a01 * r1 - b01 * i1;
    state[2 * i + 1] = b00 * r0 + a00 * i0 + b01 * r1 + a01 * i1;
    state[2 * j] = a10 * r0 - b10 * i0 + a11 * r1 - b11 * i1;
    state[2 * j + 1] = b10 * r0 + a10 * i0 + b11 * r1 + a11 * i1;
  }
  return state;
}

export function applyCNOT(state, n, control, target) {
  const d = dim(n);
  const cbit = 1 << control, tbit = 1 << target;
  for (let i = 0; i < d; i++) {
    if ((i & cbit) && !(i & tbit)) {
      const j = i | tbit;
      const tr = state[2 * i], ti = state[2 * i + 1];
      state[2 * i] = state[2 * j]; state[2 * i + 1] = state[2 * j + 1];
      state[2 * j] = tr; state[2 * j + 1] = ti;
    }
  }
  return state;
}

export function applyCZ(state, n, control, target) {
  const d = dim(n);
  const mask = (1 << control) | (1 << target);
  for (let i = 0; i < d; i++) {
    if ((i & mask) === mask) { state[2 * i + 1] = -state[2 * i + 1]; }
  }
  return state;
}

export function applySWAP(state, n, a, b) {
  const d = dim(n);
  const abit = 1 << a, bbit = 1 << b;
  for (let i = 0; i < d; i++) {
    if ((i & abit) && !(i & bbit)) {
      const j = (i & ~abit) | bbit;
      const tr = state[2 * i], ti = state[2 * i + 1];
      state[2 * i] = state[2 * j]; state[2 * i + 1] = state[2 * j + 1];
      state[2 * j] = tr; state[2 * j + 1] = ti;
    }
  }
  return state;
}

/**
 * Apply one circuit operation.
 * op = { gate, target, control?, angle? } — for two-qubit gates `control`
 * holds the second qubit (control for CNOT/CZ, partner for SWAP).
 */
export function applyGate(state, n, op) {
  const { gate, target, control, angle = 0 } = op;
  if (gate === "CNOT") return applyCNOT(state, n, control, target);
  if (gate === "CZ") return applyCZ(state, n, control, target);
  if (gate === "SWAP") return applySWAP(state, n, control, target);
  return applySingle(state, n, target, gateMatrix(gate, angle));
}

export function probabilities(state) {
  const d = state.length / 2;
  const p = new Float64Array(d);
  for (let i = 0; i < d; i++) p[i] = state[2 * i] ** 2 + state[2 * i + 1] ** 2;
  return p;
}

/** Run a whole circuit from a computational-basis start. Returns final state. */
export function simulateCircuit(n, initialBasis, circuit) {
  const s = createState(n, initialBasis);
  for (const op of circuit) applyGate(s, n, op);
  return s;
}

/** States after each gate (index 0 = initial state) — for step animation. */
export function simulateCircuitSteps(n, initialBasis, circuit) {
  const s = createState(n, initialBasis);
  const steps = [cloneState(s)];
  for (const op of circuit) { applyGate(s, n, op); steps.push(cloneState(s)); }
  return steps;
}

// ---------------------------------------------------------------------------
// Reduced states, Bloch vector, entropy
// ---------------------------------------------------------------------------

/** 2x2 reduced density matrix of qubit q: [[p0, c],[conj(c), p1]] flat. */
export function reducedDensity(state, n, q) {
  const d = dim(n);
  const bit = 1 << q;
  let p0 = 0, p1 = 0, cr = 0, ci = 0;
  for (let i = 0; i < d; i++) {
    if (i & bit) continue;
    const j = i | bit;
    const r0 = state[2 * i], i0 = state[2 * i + 1];
    const r1 = state[2 * j], i1 = state[2 * j + 1];
    p0 += r0 * r0 + i0 * i0;
    p1 += r1 * r1 + i1 * i1;
    // c = sum_rest psi(0,rest) * conj(psi(1,rest))
    cr += r0 * r1 + i0 * i1;
    ci += i0 * r1 - r0 * i1;
  }
  return { p0, p1, c: [cr, ci] };
}

export function blochVector(state, n, q) {
  const { p0, p1, c } = reducedDensity(state, n, q);
  return { x: 2 * c[0], y: -2 * c[1], z: p0 - p1, p0, p1, coherence: Math.hypot(c[0], c[1]) };
}

export function qubitEntropy(state, n, q) {
  const b = blochVector(state, n, q);
  const r = Math.min(1, Math.hypot(b.x, b.y, b.z));
  const l1 = (1 + r) / 2, l2 = (1 - r) / 2;
  let s = 0;
  if (l1 > 1e-12) s -= l1 * Math.log2(l1);
  if (l2 > 1e-12) s -= l2 * Math.log2(l2);
  return s;
}

export function qubitPurity(state, n, q) {
  const b = blochVector(state, n, q);
  return (1 + b.x * b.x + b.y * b.y + b.z * b.z) / 2;
}

/** P(qubit q = 1) in the current state. */
export function qubitOneProbability(state, n, q) {
  return reducedDensity(state, n, q).p1;
}

// ---------------------------------------------------------------------------
// Pairwise entanglement via negativity (eigenvalues of partial transpose)
// ---------------------------------------------------------------------------

/** Eigenvalues of a small Hermitian matrix (complex, flat n x n) via Jacobi. */
export function hermitianEigenvalues(mat, n) {
  // Work on a copy: arrays re[], im[] (n x n)
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) { re[i] = mat[2 * i]; im[i] = mat[2 * i + 1]; }
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += re[p * n + q] ** 2 + im[p * n + q] ** 2;
    if (off < 1e-24) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apqRe = re[p * n + q], apqIm = im[p * n + q];
        const mag = Math.hypot(apqRe, apqIm);
        if (mag < 1e-15) continue;
        const app = re[p * n + p], aqq = re[q * n + q];
        const theta = 0.5 * Math.atan2(2 * mag, aqq - app);
        const c = Math.cos(theta), s = Math.sin(theta);
        // Phase of apq: rotate so apq becomes real positive
        const phi = Math.atan2(apqIm, apqRe);
        const cp = Math.cos(phi), sp = Math.sin(phi);
        // Apply J^dagger A J with J = rotation in (p,q) plane with phase.
        // Update rows/cols p,q.
        for (let k = 0; k < n; k++) {
          if (k === p || k === q) continue;
          const akpRe = re[k * n + p], akpIm = im[k * n + p];
          const akqRe = re[k * n + q], akqIm = im[k * n + q];
          // rotate (akp, akq) by phase then real rotation
          const bpRe = akpRe * cp + akpIm * sp, bpIm = akpIm * cp - akpRe * sp;
          const bqRe = akqRe * cp + akqIm * sp, bqIm = akqIm * cp - akqRe * sp;
          const npRe = c * bpRe - s * bqRe, npIm = c * bpIm - s * bqIm;
          const nqRe = s * bpRe + c * bqRe, nqIm = s * bpIm + c * bqIm;
          re[k * n + p] = npRe; im[k * n + p] = npIm; re[p * n + k] = npRe; im[p * n + k] = -npIm;
          re[k * n + q] = nqRe; im[k * n + q] = nqIm; re[q * n + k] = nqRe; im[q * n + k] = -nqIm;
        }
        const newApp = c * c * app - 2 * c * s * mag + s * s * aqq;
        const newAqq = s * s * app + 2 * c * s * mag + c * c * aqq;
        re[p * n + p] = newApp; re[q * n + q] = newAqq;
        re[p * n + q] = 0; im[p * n + q] = 0; re[q * n + p] = 0; im[q * n + p] = 0;
      }
    }
  }
  const vals = [];
  for (let i = 0; i < n; i++) vals.push(re[i * n + i]);
  return vals.sort((a, b) => b - a);
}

/** 4x4 reduced density matrix of qubits (a,b), flat complex. */
export function twoQubitReduced(state, n, a, b) {
  const d = dim(n);
  const abit = 1 << a, bbit = 1 << b;
  const rho = new Float64Array(2 * 16);
  const idx = (x, y) => (x * 4 + y) * 2;
  for (let i = 0; i < d; i++) {
    const xa = (i & abit) ? 2 : 0, xb = (i & bbit) ? 1 : 0;
    const x = xa | xb;
    for (let j = 0; j < d; j++) {
      // j must agree with i on all other qubits
      if ((i & ~(abit | bbit)) !== (j & ~(abit | bbit))) continue;
      const ya = (j & abit) ? 2 : 0, yb = (j & bbit) ? 1 : 0;
      const y = ya | yb;
      const r1 = state[2 * i], i1 = state[2 * i + 1];
      const r2 = state[2 * j], i2 = state[2 * j + 1];
      rho[idx(x, y)] += r1 * r2 + i1 * i2;
      rho[idx(x, y) + 1] += i1 * r2 - r1 * i2;
    }
  }
  return rho;
}

/** Negativity of the pair (a,b): 0 = separable, 0.5 = maximally entangled. */
export function pairNegativity(state, n, a, b) {
  const rho = twoQubitReduced(state, n, a, b);
  // Partial transpose on second qubit: rhoT[x,y] with bits swapped appropriately.
  // Basis order here: bit1 = qubit a, bit0 = qubit b. PT on b swaps (x_b,y_b).
  const pt = new Float64Array(2 * 16);
  for (let x = 0; x < 4; x++) {
    for (let y = 0; y < 4; y++) {
      const xb = x & 1, yb = y & 1;
      const x2 = (x & ~1) | yb, y2 = (y & ~1) | xb;
      pt[(x2 * 4 + y2) * 2] = rho[(x * 4 + y) * 2];
      pt[(x2 * 4 + y2) * 2 + 1] = rho[(x * 4 + y) * 2 + 1];
    }
  }
  const eig = hermitianEigenvalues(pt, 4);
  const neg = eig.filter((v) => v < 0).reduce((acc, v) => acc - v, 0);
  return neg; // (sum|lambda|-1)/2 equals sum of |negative eigenvalues|
}

export function entanglementMap(state, n) {
  const out = [];
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    out.push({ a, b, negativity: pairNegativity(state, n, a, b) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------

export function sampleOutcome(state, rng = Math.random) {
  const p = probabilities(state);
  let r = rng(), acc = 0, outcome = 0;
  for (let i = 0; i < p.length; i++) { acc += p[i]; if (r <= acc) { outcome = i; break; } }
  const bits = [];
  for (let q = 0; q < state.length / 2; q++) { /* placeholder, filled by caller with n */ }
  return { outcome, probabilities: p, bits };
}

export function outcomeBits(outcome, n) {
  const bits = [];
  for (let q = 0; q < n; q++) bits.push((outcome >> q) & 1);
  return bits;
}

// ---------------------------------------------------------------------------
// Density matrix: gates, Kraus noise, metrics
// ---------------------------------------------------------------------------

export function densityFromState(state) {
  const d = state.length / 2;
  const rho = new Float64Array(2 * d * d);
  for (let a = 0; a < d; a++) {
    for (let b = 0; b < d; b++) {
      const r1 = state[2 * a], i1 = state[2 * a + 1];
      const r2 = state[2 * b], i2 = state[2 * b + 1];
      const k = (a * d + b) * 2;
      rho[k] = r1 * r2 + i1 * i2;
      rho[k + 1] = i1 * r2 - r1 * i2;
    }
  }
  return rho;
}

export function cloneDensity(rho) { return new Float64Array(rho); }

function matEl(U, row, col) { return [U[row * 4 + col * 2], U[row * 4 + col * 2 + 1]]; }

/** rho' = (I x U x I) rho (I x Udag x I) for single-qubit U. */
export function applySingleDensity(rho, n, target, U) {
  const d = dim(n);
  const bit = 1 << target;
  const out = new Float64Array(rho.length);
  for (let a = 0; a < d; a++) {
    const abit = (a & bit) ? 1 : 0;
    for (let b = 0; b < d; b++) {
      const bbit = (b & bit) ? 1 : 0;
      let sr = 0, si = 0;
      for (let ap = 0; ap < 2; ap++) {
        for (let bp = 0; bp < 2; bp++) {
          const a2 = (a & ~bit) | (ap ? bit : 0);
          const b2 = (b & ~bit) | (bp ? bit : 0);
          const Ua = matEl(U, abit, ap); // U[a_bit, a'_bit]
          const Ub = matEl(U, bbit, bp);
          const k = (a2 * d + b2) * 2;
          const rr = rho[k], ri = rho[k + 1];
          // term = Ua * conj(Ub) * rho[a2,b2]
          const pr = Ua[0] * Ub[0] + Ua[1] * Ub[1];
          const pi = Ua[1] * Ub[0] - Ua[0] * Ub[1];
          sr += pr * rr - pi * ri;
          si += pi * rr + pr * ri;
        }
      }
      const k = (a * d + b) * 2;
      out[k] = sr; out[k + 1] = si;
    }
  }
  rho.set(out);
  return rho;
}

export function applyCNOTDensity(rho, n, control, target) {
  const d = dim(n);
  const cbit = 1 << control, tbit = 1 << target;
  const perm = (i) => ((i & cbit) ? (i ^ tbit) : i);
  const out = new Float64Array(rho.length);
  for (let a = 0; a < d; a++) for (let b = 0; b < d; b++) {
    const a2 = perm(a), b2 = perm(b);
    const k = (a * d + b) * 2, k2 = (a2 * d + b2) * 2;
    out[k] = rho[k2]; out[k + 1] = rho[k2 + 1];
  }
  rho.set(out);
  return rho;
}

export function applyGateDensity(rho, n, op) {
  if (op.gate === "CNOT") return applyCNOTDensity(rho, n, op.control, op.target);
  if (op.gate === "CZ" || op.gate === "SWAP") {
    // Fall back via statevector-free unitary: apply as diagonal/permutation
    if (op.gate === "CZ") {
      const d = dim(n), mask = (1 << op.control) | (1 << op.target);
      for (let a = 0; a < d; a++) for (let b = 0; b < d; b++) {
        const sa = ((a & mask) === mask) ? -1 : 1;
        const sb = ((b & mask) === mask) ? -1 : 1;
        const k = (a * d + b) * 2;
        rho[k] *= sa * sb; rho[k + 1] *= sa * sb;
      }
      return rho;
    }
    // SWAP = CNOT(a,b) CNOT(b,a) CNOT(a,b)
    applyCNOTDensity(rho, n, op.control, op.target);
    applyCNOTDensity(rho, n, op.target, op.control);
    applyCNOTDensity(rho, n, op.control, op.target);
    return rho;
  }
  return applySingleDensity(rho, n, op.target, gateMatrix(op.gate, op.angle ?? 0));
}

/** Apply a set of single-qubit Kraus operators on `target`. */
export function applyKraus(rho, n, target, krausList) {
  const d = dim(n);
  const bit = 1 << target;
  const out = new Float64Array(rho.length);
  for (const E of krausList) {
    for (let a = 0; a < d; a++) {
      const abit = (a & bit) ? 1 : 0;
      for (let b = 0; b < d; b++) {
        const bbit = (b & bit) ? 1 : 0;
        let sr = 0, si = 0;
        for (let ap = 0; ap < 2; ap++) {
          for (let bp = 0; bp < 2; bp++) {
            const a2 = (a & ~bit) | (ap ? bit : 0);
            const b2 = (b & ~bit) | (bp ? bit : 0);
            const Ea = matEl(E, abit, ap), Eb = matEl(E, bbit, bp);
            const k = (a2 * d + b2) * 2;
            const rr = rho[k], ri = rho[k + 1];
            const pr = Ea[0] * Eb[0] + Ea[1] * Eb[1];
            const pi = Ea[1] * Eb[0] - Ea[0] * Eb[1];
            sr += pr * rr - pi * ri;
            si += pi * rr + pr * ri;
          }
        }
        const k = (a * d + b) * 2;
        out[k] += sr; out[k + 1] += si;
      }
    }
  }
  rho.set(out);
  return rho;
}

export const krausAmplitudeDamping = (p) => {
  if (p <= 0) return [[...I2]];
  const s = Math.sqrt(1 - p), t = Math.sqrt(p);
  return [[1, 0, 0, 0, 0, 0, s, 0], [0, 0, t, 0, 0, 0, 0, 0]];
};
export const krausDephasing = (p) => {
  if (p <= 0) return [[...I2]];
  const s = Math.sqrt(1 - p), t = Math.sqrt(p);
  return [[s, 0, 0, 0, 0, 0, s, 0], [t, 0, 0, 0, 0, 0, -t, 0]];
};
export const krausDepolarizing = (p) => {
  if (p <= 0) return [[...I2]];
  const a = Math.sqrt(Math.max(0, 1 - 0.75 * p)), b = Math.sqrt(p / 4);
  const scale = (M) => M.map((v) => v * b);
  return [[a, 0, 0, 0, 0, 0, a, 0], scale([...X2]), scale([...Y2]), scale([...Z2])];
};
export const krausBitFlip = (p) => {
  if (p <= 0) return [[...I2]];
  const s = Math.sqrt(1 - p), t = Math.sqrt(p);
  return [[s, 0, 0, 0, 0, 0, s, 0], [0, 0, t, 0, t, 0, 0, 0]];
};

/** Apply T1/T2/depolarizing noise to every qubit. p* are per-step probabilities. */
export function applyNoise(rho, n, { pDamping = 0, pDephase = 0, pDepolar = 0 } = {}) {
  for (let q = 0; q < n; q++) {
    if (pDamping > 0) applyKraus(rho, n, q, krausAmplitudeDamping(pDamping));
    if (pDephase > 0) applyKraus(rho, n, q, krausDephasing(pDephase));
    if (pDepolar > 0) applyKraus(rho, n, q, krausDepolarizing(pDepolar));
  }
  return rho;
}

/** Non-selective Z measurement of all qubits (Zeno / dephasing channel). */
export function measureChannelZ(rho, n) {
  const d = dim(n);
  for (let a = 0; a < d; a++) for (let b = 0; b < d; b++) {
    if (a !== b) { const k = (a * d + b) * 2; rho[k] = 0; rho[k + 1] = 0; }
  }
  return rho;
}

export function fidelityToPure(rho, targetState) {
  const d = targetState.length / 2;
  let sr = 0, si = 0;
  for (let a = 0; a < d; a++) {
    for (let b = 0; b < d; b++) {
      // conj(psi_a) * rho[a,b] * psi_b
      const ar = targetState[2 * a], ai = targetState[2 * a + 1];
      const br = targetState[2 * b], bi = targetState[2 * b + 1];
      const k = (a * d + b) * 2;
      const rr = rho[k], ri = rho[k + 1];
      // conj(psi_a) * rho = (ar - i ai)(rr + i ri)
      const t1r = ar * rr + ai * ri, t1i = ar * ri - ai * rr;
      sr += t1r * br - t1i * bi;
      si += t1r * bi + t1i * br;
    }
  }
  return Math.max(0, Math.min(1, sr));
}

export function purityDensity(rho) {
  let s = 0;
  for (let i = 0; i < rho.length; i += 2) s += rho[i] ** 2 + rho[i + 1] ** 2;
  return s;
}

/** Normalised l1 coherence: (sum|rho_ab| - 1) / (d - 1), in [0,1]. */
export function coherenceDensity(rho) {
  const d = Math.round(Math.sqrt(rho.length / 2));
  let s = 0;
  for (let i = 0; i < rho.length; i += 2) s += Math.hypot(rho[i], rho[i + 1]);
  if (d <= 1) return 0;
  return Math.max(0, Math.min(1, (s - 1) / (d - 1)));
}

/** Diagonal probabilities of a density matrix. */
export function densityProbabilities(rho) {
  const d = Math.round(Math.sqrt(rho.length / 2));
  const p = new Float64Array(d);
  for (let a = 0; a < d; a++) p[a] = rho[(a * d + a) * 2];
  return p;
}

/** Reduced Bloch vector from a density matrix. */
export function blochFromDensity(rho, n, q) {
  const d = dim(n);
  const bit = 1 << q;
  let p0 = 0, p1 = 0, cr = 0, ci = 0;
  for (let i = 0; i < d; i++) {
    if (i & bit) continue;
    const j = i | bit;
    p0 += rho[(i * d + i) * 2];
    p1 += rho[(j * d + j) * 2];
    const k = (i * d + j) * 2;
    cr += rho[k]; ci += rho[k + 1];
  }
  return { x: 2 * cr, y: -2 * ci, z: p0 - p1, p0, p1 };
}

// ---------------------------------------------------------------------------
// Stabilization lab
// ---------------------------------------------------------------------------

export const STABILIZATION_PROTOCOLS = {
  none: { label: "Без стабилизации", short: "—" },
  cpmg: { label: "CPMG (импульсы X)", short: "CPMG" },
  xy4: { label: "XY-4 (развязка)", short: "XY-4" },
  xy8: { label: "XY-8 (развязка)", short: "XY-8" },
  kdd: { label: "KDD (компенсация ошибок импульсов)", short: "KDD" },
  udd: { label: "UDD (неравномерная развязка)", short: "UDD" },
  zeno: { label: "Эффект Зенона (частые измерения)", short: "Zeno" },
  feedback: { label: "Feedback (обратная связь)", short: "Feedback" },
  repetition: { label: "Код повторения ×3 (коррекция)", short: "Repetition" },
  combined: { label: "Комбинированный: XY-8 + Feedback", short: "Combined" },
};

// Pulse sequences as axis angles in degrees (X = 0°, Y = 90°).
// KDD (Knill DD): phases 60°, 0°, 90°, 0°, 60° — symmetrises pulse errors.
const CPMG_DEG = [0];
const XY4_DEG = [0, 90, 0, 90];
const XY8_DEG = [0, 90, 0, 90, 90, 0, 90, 0];
const KDD_DEG = [60, 0, 90, 0, 60];

function uddPulseSteps(totalSteps, count) {
  const steps = [];
  for (let j = 1; j <= count; j++) {
    const frac = Math.sin(Math.PI * (2 * j - 1) / (4 * count + 2)) ** 2;
    steps.push(Math.max(1, Math.min(totalSteps, Math.round(frac * totalSteps))));
  }
  return steps;
}

/** 2x2 matrix multiply on flat [re00,im00,...] representation. */
export function matMul2(A, B) {
  const out = new Array(8).fill(0);
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      let sr = 0, si = 0;
      for (let k = 0; k < 2; k++) {
        const ar = A[r * 4 + k * 2], ai = A[r * 4 + k * 2 + 1];
        const br = B[k * 4 + c * 2], bi = B[k * 4 + c * 2 + 1];
        sr += ar * br - ai * bi;
        si += ar * bi + ai * br;
      }
      out[r * 4 + c * 2] = sr; out[r * 4 + c * 2 + 1] = si;
    }
  }
  return out;
}

export function matDagger2(A) {
  return [A[0], -A[1], A[4], -A[5], A[2], -A[3], A[6], -A[7]];
}

/**
 * Feedback correction computed in the toggling frame (uCum = cumulative
 * decoupling-pulse unitary) and conjugated back to the lab frame:
 * lab correction = uCum * C * uCum^dagger per qubit.
 */
function applyFeedback(rho, n, targetState, gain, uCum) {
  const rhoTog = cloneDensity(rho);
  const uDag = matDagger2(uCum);
  for (let q = 0; q < n; q++) applySingleDensity(rhoTog, n, q, uDag);
  for (let q = 0; q < n; q++) {
    const cur = blochFromDensity(rhoTog, n, q);
    const tgt = blochVector(targetState, n, q);
    const dx = tgt.x - cur.x, dy = tgt.y - cur.y;
    let C = [...I2];
    if (Math.abs(dx) > 1e-9) C = matMul2(ryMatrix(dx * gain), C);
    if (Math.abs(dy) > 1e-9) C = matMul2(rxMatrix(-dy * gain), C);
    const lab = matMul2(matMul2(uCum, C), uDag);
    applySingleDensity(rho, n, q, lab);
  }
}

/** Deterministic PRNG (mulberry32) so stabilization runs are reproducible. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rng) {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function applyRepetitionCorrection(rho, n) {
  measureChannelZ(rho, n);
  const d = dim(n);
  const p1 = [];
  for (let q = 0; q < n; q++) {
    let s = 0;
    for (let i = 0; i < d; i++) if (i & (1 << q)) s += rho[(i * d + i) * 2];
    p1.push(s);
  }
  const votes = p1.map((p) => (p > 0.5 ? 1 : 0));
  const majority = votes.filter((v) => v === 1).length * 2 > n ? 1 : 0;
  for (let q = 0; q < n; q++) {
    if (votes[q] !== majority) applySingleDensity(rho, n, q, gateMatrix("X"));
  }
}

/**
 * Evolve a target pure state under noise with an optional stabilization
 * protocol. Returns fidelity/purity/coherence series and the final rho.
 *
 * Noise model (physically motivated, reproducible via `seed`):
 *  - T1: Markovian amplitude damping (Kraus), p = dt/T1 per step.
 *  - T2: quasi-static detuning — each qubit gets a fixed random frequency
 *    offset delta ~ N(0, 1/T2) and evolves coherently as Rz(delta*dt).
 *    This is the regime dynamical decoupling (spin echo) actually refocuses;
 *    purely Markovian dephasing cannot be echoed away.
 *  - depolarizing: Markovian depolarizing Kraus channel per step.
 *
 * opts: { steps, dt, T1, T2, depolarizing, protocol, seed,
 *         pulseInterval, zenoInterval, feedbackGain, feedbackInterval,
 *         correctionInterval, flipError, flipJitter, axisError }
 * T1/T2 are in the same time units as dt; Infinity disables the channel.
 * Pulse imperfections (NV-sensor regime):
 *  - flipError: systematic fractional flip-angle error (angle = pi*(1+eps));
 *  - flipJitter: per-pulse Gaussian jitter of the flip angle (std, fraction);
 *  - axisError: pulse axis tilt in radians from the nominal XY-plane axis.
 * In real NV ensembles eps ~ 0.06 limits XY-8 to ~500 pulses; KDD and
 * concatenated sequences compensate these errors better.
 */
export function runStabilization(n, targetState, opts = {}) {
  const {
    steps = 100, dt = 1, T1 = Infinity, T2 = Infinity, depolarizing = 0,
    protocol = "none", seed = 12345, pulseInterval = 5, zenoInterval = 4,
    feedbackGain = 0.35, feedbackInterval = 2, correctionInterval = 10,
    flipError = 0, flipJitter = 0, axisError = 0,
  } = opts;
  const pDamping = Number.isFinite(T1) && T1 > 0 ? Math.min(1, dt / T1) : 0;
  const pDepolar = Math.max(0, Math.min(1, depolarizing));
  const rng = mulberry32(seed);
  const sigma = Number.isFinite(T2) && T2 > 0 ? 1 / T2 : 0;
  const detuning = Array.from({ length: n }, () => gaussian(rng) * sigma);

  let rho = densityFromState(targetState);
  // Toggling frame: decoupling pulses flip the lab state between frames.
  // Fidelity is reported in the toggling frame (uCum^dagger rho uCum),
  // which is the standard DD figure of merit — otherwise XY pulses would
  // show spurious fidelity oscillations while coherence is preserved.
  let uCum = [...I2];
  const togglingFidelity = () => {
    const rhoTog = cloneDensity(rho);
    const uDag = matDagger2(uCum);
    for (let q = 0; q < n; q++) applySingleDensity(rhoTog, n, q, uDag);
    return fidelityToPure(rhoTog, targetState);
  };
  const series = [];
  const record = (t) => series.push({
    t,
    fidelity: togglingFidelity(),
    purity: purityDensity(rho),
    coherence: coherenceDensity(rho),
  });
  record(0);

  let pulseIdx = 0;
  const uddSteps = protocol === "udd"
    ? new Set(uddPulseSteps(steps, Math.max(1, Math.floor(steps / Math.max(1, pulseInterval)))))
    : null;

  for (let step = 1; step <= steps; step++) {
    // Coherent detuning evolution (refocusable by decoupling pulses)
    for (let q = 0; q < n; q++) {
      if (detuning[q] !== 0) applySingleDensity(rho, n, q, rzMatrix(detuning[q] * dt));
    }
    // Markovian channels (not refocusable, only correctable/suppressible)
    applyNoise(rho, n, { pDamping, pDepolar });

    const doPulse = (seqDeg) => {
      const phiDeg = seqDeg[pulseIdx % seqDeg.length];
      pulseIdx++;
      const jitter = flipJitter > 0 ? gaussian(rng) * flipJitter : 0;
      const angle = Math.PI * (1 + flipError + jitter);
      const phi = (phiDeg * Math.PI) / 180 + axisError;
      const nx = Math.cos(phi), ny = Math.sin(phi);
      // Lab evolution uses the ACTUAL (imperfect) pulse...
      const G = rotationMatrix(nx, ny, 0, angle);
      for (let q = 0; q < n; q++) applySingleDensity(rho, n, q, G);
      // ...while the toggling frame tracks the IDEAL pulse, so pulse
      // imperfections show up as fidelity loss instead of being absorbed.
      const Gideal = rotationMatrix(nx, ny, 0, Math.PI);
      uCum = matMul2(Gideal, uCum);
    };

    switch (protocol) {
      case "cpmg": if (step % pulseInterval === 0) doPulse(CPMG_DEG); break;
      case "xy4": if (step % pulseInterval === 0) doPulse(XY4_DEG); break;
      case "xy8": if (step % pulseInterval === 0) doPulse(XY8_DEG); break;
      case "kdd": if (step % pulseInterval === 0) doPulse(KDD_DEG); break;
      case "udd": if (uddSteps.has(step)) doPulse(XY8_DEG); break;
      case "zeno": if (step % zenoInterval === 0) measureChannelZ(rho, n); break;
      case "feedback": if (step % feedbackInterval === 0) applyFeedback(rho, n, targetState, feedbackGain, uCum); break;
      case "repetition": if (step % correctionInterval === 0) applyRepetitionCorrection(rho, n); break;
      case "combined":
        if (step % pulseInterval === 0) doPulse(XY8_DEG);
        if (step % feedbackInterval === 0) applyFeedback(rho, n, targetState, feedbackGain, uCum);
        break;
      default: break;
    }
    record(step * dt);
  }

  const fids = series.map((s) => s.fidelity);
  const avgFidelity = fids.reduce((a, b) => a + b, 0) / fids.length;
  const finalFidelity = fids[fids.length - 1];
  const metrics = {
    finalFidelity,
    avgFidelity,
    minFidelity: Math.min(...fids),
    finalPurity: series[series.length - 1].purity,
    finalCoherence: series[series.length - 1].coherence,
    stabilityScore: 0.6 * avgFidelity + 0.4 * finalFidelity,
    steps, protocol,
  };
  return { series, rho, metrics };
}

// ---------------------------------------------------------------------------
// NV magnetometer sensitivity (model estimate)
// ---------------------------------------------------------------------------

/**
 * Effective coherence time: first t where the per-qubit fidelity
 * F^(1/n) drops below 1/e (linearly interpolated). Fidelity (not the
 * coherence magnitude) is used because detuning rotates the phase while
 * preserving |rho_01| — the magnitude alone would never decay.
 * Returns the full duration if fidelity never drops that low.
 */
export function effectiveCoherenceTime(series, n = 1) {
  const target = 1 / Math.E;
  const f1 = (f) => Math.pow(Math.max(0, f), 1 / Math.max(1, n));
  for (let i = 1; i < series.length; i++) {
    if (f1(series[i].fidelity) < target) {
      const prev = series[i - 1], cur = series[i];
      const frac = (f1(prev.fidelity) - target) / Math.max(1e-12, f1(prev.fidelity) - f1(cur.fidelity));
      return prev.t + frac * (cur.t - prev.t);
    }
  }
  return series.length ? series[series.length - 1].t : 0;
}

/**
 * Model AC-magnetometer sensitivity from a stabilization series.
 * Assumptions (stated explicitly — this is an estimate, not a metrology claim):
 *  - one simulation time unit = `dtSeconds` (default 1 µs);
 *  - NV electron-spin gyromagnetic ratio gamma = 2π·28 GHz/T;
 *  - ensemble of `spins` NV centers, contrast `contrast`;
 *  - eta = 1 / (gamma · contrast · sqrt(T2eff · spins)), no readout noise.
 * Returns { t2eff, t2effSeconds, eta_nT } with eta in nT/√Hz.
 */
export function sensitivityEstimate(series, { dtSeconds = 1e-6, gamma = 1.759e11, spins = 1e4, contrast = 1, n = 1 } = {}) {
  const t2eff = effectiveCoherenceTime(series, n);
  const t2effSeconds = t2eff * dtSeconds;
  const etaTesla = 1 / (gamma * contrast * Math.sqrt(Math.max(t2effSeconds, 1e-12) * spins));
  return { t2eff, t2effSeconds, eta_nT: etaTesla * 1e9 };
}

/** Heuristic protocol advisor based on noise regime and target coherence. */
export function suggestProtocol({ T1 = Infinity, T2 = Infinity, depolarizing = 0, targetState = null, n = 1, flipError = 0, flipJitter = 0 } = {}) {
  let targetCoherence = 0;
  if (targetState) {
    const rho = densityFromState(targetState);
    targetCoherence = coherenceDensity(rho);
  }
  if (flipError > 0.03 || flipJitter > 0.02) {
    return { protocol: "xy8", reason: "Ошибки импульсов: CPMG разрушается на произвольной цели, XY-8 компенсирует flip-ошибки; KDD стоит попробовать при очень длинных последовательностях." };
  }
  const t2Short = Number.isFinite(T2) && (!Number.isFinite(T1) || T2 < T1 * 0.5);
  if (depolarizing > 0.05) {
    return { protocol: "combined", reason: "Высокая деполяризация: нужна развязка XY-8 плюс feedback-коррекция." };
  }
  if (targetCoherence < 0.05 && n >= 3) {
    return { protocol: "repetition", reason: "Цель — классический бит: код повторения ×3 исправляет флипы." };
  }
  if (t2Short && targetCoherence > 0.1) {
    return { protocol: "xy8", reason: "Короткое T2 и когерентная цель: динамическая развязка XY-8 рефокусирует квазистатический детюнинг." };
  }
  if (targetCoherence > 0.1) {
    return { protocol: "xy4", reason: "Когерентная цель: измерение в Z разрушило бы суперпозицию, поэтому развязка XY-4 безопаснее эффекта Зенона." };
  }
  if (targetCoherence < 0.05) {
    return { protocol: "zeno", reason: "Классическая цель: частые Z-измерения (эффект Зенона) замораживают переходы между |0> и |1>." };
  }
  if (Number.isFinite(T1) && T1 < 50) {
    return { protocol: "feedback", reason: "Короткое T1 (релаксация): feedback тянет состояние обратно к цели." };
  }
  return { protocol: "xy4", reason: "Умеренный шум: XY-4 — простой и надёжный вариант развязки." };
}
