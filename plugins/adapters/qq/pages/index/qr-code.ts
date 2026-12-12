/**
 * Self-contained ISO/IEC 18004 QR Code (Byte mode, ECC Level M, Versions 1..15) SVG encoder.
 * Renders crisp offline QR previews via data:image/svg+xml without external dependencies.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j]! ^= poly[j]!;
      next[j + 1]! ^= gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: readonly number[], ecLength: number): number[] {
  const gen = rsGenerator(ecLength);
  const msg = new Uint8Array(data.length + ecLength);
  msg.set(data, 0);
  for (let i = 0; i < data.length; i += 1) {
    const coef = msg[i]!;
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        msg[i + j]! ^= gfMul(gen[j]!, coef);
      }
    }
  }
  return Array.from(msg.slice(data.length));
}

interface QrVersionSpec {
  readonly version: number;
  readonly dataBytes: number;
  readonly ecPerBlock: number;
  readonly g1Blocks: number;
  readonly g1Data: number;
  readonly g2Blocks: number;
  readonly g2Data: number;
  readonly alignments: readonly number[];
}

const QR_SPECS_M: readonly QrVersionSpec[] = [
  { version: 1, dataBytes: 16, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, alignments: [] },
  { version: 2, dataBytes: 28, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, alignments: [6, 18] },
  { version: 3, dataBytes: 44, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, alignments: [6, 22] },
  { version: 4, dataBytes: 64, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, alignments: [6, 26] },
  { version: 5, dataBytes: 86, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, alignments: [6, 30] },
  { version: 6, dataBytes: 108, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, alignments: [6, 34] },
  { version: 7, dataBytes: 124, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, alignments: [6, 22, 38] },
  { version: 8, dataBytes: 154, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, alignments: [6, 24, 42] },
  { version: 9, dataBytes: 182, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, alignments: [6, 26, 46] },
  { version: 10, dataBytes: 216, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, alignments: [6, 28, 50] },
  { version: 11, dataBytes: 254, ecPerBlock: 30, g1Blocks: 1, g1Data: 50, g2Blocks: 4, g2Data: 51, alignments: [6, 30, 54] },
  { version: 12, dataBytes: 290, ecPerBlock: 22, g1Blocks: 6, g1Data: 36, g2Blocks: 2, g2Data: 37, alignments: [6, 32, 58] },
  { version: 13, dataBytes: 334, ecPerBlock: 22, g1Blocks: 8, g1Data: 37, g2Blocks: 1, g2Data: 38, alignments: [6, 34, 62] },
  { version: 14, dataBytes: 365, ecPerBlock: 24, g1Blocks: 4, g1Data: 40, g2Blocks: 5, g2Data: 41, alignments: [6, 26, 46, 66] },
  { version: 15, dataBytes: 415, ecPerBlock: 24, g1Blocks: 5, g1Data: 41, g2Blocks: 5, g2Data: 42, alignments: [6, 26, 48, 70] },
];

function selectVersion(byteLength: number): QrVersionSpec | null {
  for (const spec of QR_SPECS_M) {
    const countBits = spec.version <= 9 ? 8 : 16;
    const totalBitsNeeded = 4 + countBits + byteLength * 8;
    if (totalBitsNeeded <= spec.dataBytes * 8) return spec;
  }
  return null;
}

function encodeCodewords(bytes: Uint8Array, spec: QrVersionSpec): number[] {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const capBits = spec.dataBytes * 8;
  pushBits(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) val = (val << 1) | bits[i + b]!;
    data.push(val);
  }
  const pads = [0xec, 0x11];
  let padIndex = 0;
  while (data.length < spec.dataBytes) {
    data.push(pads[padIndex % 2]!);
    padIndex += 1;
  }

  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i += 1) {
    const blk = data.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i += 1) {
    const blk = data.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, spec.ecPerBlock));
  }

  const out: number[] = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let col = 0; col < maxDataLen; col += 1) {
    for (const blk of dataBlocks) {
      if (col < blk.length) out.push(blk[col]!);
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col += 1) {
    for (const blk of ecBlocks) {
      out.push(blk[col]!);
    }
  }
  return out;
}

function formatBits(mask: number): number {
  // ECC M = 0b00
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((rem >>> bit) & 1) rem ^= poly << (bit - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function versionBits(version: number): number {
  let rem = version << 12;
  const poly = 0b1111100100101;
  for (let bit = 17; bit >= 12; bit -= 1) {
    if ((rem >>> bit) & 1) rem ^= poly << (bit - 12);
  }
  return (version << 12) | rem;
}

function maskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function penaltyScore(grid: Uint8Array, size: number): number {
  let score = 0;
  // Rule 1: 5+ consecutive modules in row/col
  for (let r = 0; r < size; r += 1) {
    let runLen = 1;
    let prev = grid[r * size]!;
    for (let c = 1; c < size; c += 1) {
      const cur = grid[r * size + c]!;
      if (cur === prev) runLen += 1;
      else {
        if (runLen >= 5) score += runLen - 2;
        runLen = 1;
        prev = cur;
      }
    }
    if (runLen >= 5) score += runLen - 2;
  }
  for (let c = 0; c < size; c += 1) {
    let runLen = 1;
    let prev = grid[c]!;
    for (let r = 1; r < size; r += 1) {
      const cur = grid[r * size + c]!;
      if (cur === prev) runLen += 1;
      else {
        if (runLen >= 5) score += runLen - 2;
        runLen = 1;
        prev = cur;
      }
    }
    if (runLen >= 5) score += runLen - 2;
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = grid[r * size + c]!;
      if (v === grid[r * size + c + 1] && v === grid[(r + 1) * size + c] && v === grid[(r + 1) * size + c + 1]) {
        score += 3;
      }
    }
  }
  // Rule 3: finder-like patterns
  const matchesPattern = (sliceAt: (idx: number) => number): boolean => (
    sliceAt(0) === 1 && sliceAt(1) === 0 && sliceAt(2) === 1 && sliceAt(3) === 1
    && sliceAt(4) === 1 && sliceAt(5) === 0 && sliceAt(6) === 1
    && (
      (sliceAt(7) === 0 && sliceAt(8) === 0 && sliceAt(9) === 0 && sliceAt(10) === 0)
      || (sliceAt(-1) === 0 && sliceAt(-2) === 0 && sliceAt(-3) === 0 && sliceAt(-4) === 0)
    )
  );
  for (let r = 0; r < size; r += 1) {
    for (let c = 4; c <= size - 11; c += 1) {
      if (matchesPattern(i => grid[r * size + c + i]!)) score += 40;
    }
  }
  for (let c = 0; c < size; c += 1) {
    for (let r = 4; r <= size - 11; r += 1) {
      if (matchesPattern(i => grid[(r + i) * size + c]!)) score += 40;
    }
  }
  // Rule 4: dark ratio
  let dark = 0;
  for (let i = 0; i < grid.length; i += 1) dark += grid[i]!;
  const ratio = (dark * 100) / grid.length;
  const k = Math.floor(Math.abs(ratio - 50) / 5);
  return score + k * 10;
}

export interface QrMatrix {
  readonly size: number;
  readonly modules: Uint8Array;
}

export function encodeQrMatrix(text: string): QrMatrix | null {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  if (!spec) return null;

  const size = spec.version * 4 + 17;
  const modules = new Uint8Array(size * size);
  const reserved = new Uint8Array(size * size);

  const setFixed = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    modules[r * size + c] = dark ? 1 : 0;
    reserved[r * size + c] = 1;
  };

  const placeFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFixed(r, c, inBox && (isBorder || isCore));
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }
  setFixed(size - 8, 8, true);

  for (const ar of spec.alignments) {
    for (const ac of spec.alignments) {
      if (reserved[ar * size + ac] === 1) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const isEdge = Math.abs(dr) === 2 || Math.abs(dc) === 2;
          setFixed(ar + dr, ac + dc, isEdge || (dr === 0 && dc === 0));
        }
      }
    }
  }

  // Reserve format info cells
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      reserved[8 * size + i] = 1;
      reserved[i * size + 8] = 1;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8 * size + (size - 1 - i)] = 1;
    reserved[(size - 1 - i) * size + 8] = 1;
  }

  if (spec.version >= 7) {
    const vBits = versionBits(spec.version);
    for (let i = 0; i < 18; i += 1) {
      const bit = ((vBits >>> i) & 1) === 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setFixed(r, c, bit);
      setFixed(c, r, bit);
    }
  }

  const codewords = encodeCodewords(bytes, spec);
  let bitIdx = 0;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (const dc of [0, -1]) {
        const c = rightCol + dc;
        if (reserved[r * size + c] === 1) continue;
        const cwIdx = bitIdx >>> 3;
        const cwBit = 7 - (bitIdx & 7);
        const dark = cwIdx < codewords.length ? ((codewords[cwIdx]! >>> cwBit) & 1) === 1 : false;
        modules[r * size + c] = dark ? 1 : 0;
        bitIdx += 1;
      }
    }
    upward = !upward;
  }

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = modules;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = new Uint8Array(modules);
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (reserved[r * size + c] === 0 && maskBit(mask, r, c)) {
          candidate[r * size + c]! ^= 1;
        }
      }
    }
    applyFormatBits(candidate, size, mask);
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  applyFormatBits(bestModules, size, bestMask);
  return { size, modules: bestModules };
}

function applyFormatBits(grid: Uint8Array, size: number, mask: number): void {
  const f = formatBits(mask);
  for (let i = 0; i < 15; i += 1) {
    const bit = ((f >>> i) & 1) === 1 ? 1 : 0;
    if (i < 6) grid[i * size + 8] = bit;
    else if (i < 8) grid[(i + 1) * size + 8] = bit;
    else grid[8 * size + (size - 15 + i)] = bit;

    if (i < 8) grid[8 * size + (size - 1 - i)] = bit;
    else if (i < 9) grid[8 * size + 7] = bit;
    else grid[(14 - i) * size + 8] = bit;
  }
}

export function createQrSvgMarkup(text: string, margin = 3): string | null {
  const matrix = encodeQrMatrix(text);
  if (!matrix) return null;
  const total = matrix.size + margin * 2;
  const parts: string[] = [];
  for (let r = 0; r < matrix.size; r += 1) {
    for (let c = 0; c < matrix.size; c += 1) {
      if (matrix.modules[r * matrix.size + c] === 1) {
        parts.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${parts.join('')}" fill="#0f172a"/></svg>`;
}

export function resolveQrPreviewSrc(urlOrDataUri: string): string | null {
  const trimmed = urlOrDataUri.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:image/')) return trimmed;
  const svg = createQrSvgMarkup(trimmed);
  if (!svg) return null;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
