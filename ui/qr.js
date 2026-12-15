/* Lightweight offline QR Code generator (Byte mode, EC Level L, Versions 1-10) -> SVG */
(function (global) {
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGenPoly(deg) {
    let p = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(p.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < p.length; j++) {
        next[j] ^= p[j];
        next[j + 1] ^= gfMul(p[j], factor);
      }
      p = next;
    }
    return p;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGenPoly(ecCount);
    const res = new Uint8Array(data.length + ecCount);
    res.set(data);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  // [version]: [totalCodewords, ecPerBlock, numBlocks] (EC Level L, single-group versions 1..10)
  // For versions with 2 groups (5,6,7,8,9,10), we use exact [dataBytesCap, [[blocks, dataPerBlock, ecPerBlock], ...]]
  const VERSIONS = [
    null,
    [17, [[1, 19, 7]]],
    [32, [[1, 34, 10]]],
    [53, [[1, 55, 15]]],
    [78, [[1, 80, 20]]],
    [106, [[1, 108, 26]]],
    [134, [[2, 68, 18]]],
    [154, [[2, 78, 20]]],
    [192, [[2, 97, 24]]],
    [230, [[2, 116, 30]]],
    [271, [[2, 68, 18], [2, 69, 18]]],
  ];

  const ALIGN = [
    null,
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
  ];

  function encodeQRMatrix(text) {
    const bytes = new TextEncoder().encode(text);
    let ver = 1;
    while (ver < VERSIONS.length && bytes.length > VERSIONS[ver][0]) ver++;
    if (ver >= VERSIONS.length) throw new Error("QR payload too long");

    const groups = VERSIONS[ver][1];
    const totalData = groups.reduce((s, g) => s + g[0] * g[1], 0);

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    // Mode 0100 (Byte), Char count (8 bits for V1..9, 16 bits for V10)
    pushBits(0b0100, 4);
    pushBits(bytes.length, ver <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = totalData * 8;
    const term = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      data.push(v);
    }
    const padBytes = [0xec, 0x11];
    let pi = 0;
    while (data.length < totalData) {
      data.push(padBytes[pi % 2]);
      pi++;
    }

    const blocks = [];
    const ecs = [];
    let offset = 0;
    for (const [count, dLen, ecLen] of groups) {
      for (let b = 0; b < count; b++) {
        const slice = Uint8Array.from(data.slice(offset, offset + dLen));
        offset += dLen;
        blocks.push(slice);
        ecs.push(rsEncode(slice, ecLen));
      }
    }

    const codewords = [];
    const maxD = Math.max(...blocks.map((b) => b.length));
    for (let i = 0; i < maxD; i++) {
      for (const b of blocks) if (i < b.length) codewords.push(b[i]);
    }
    const maxE = Math.max(...ecs.map((e) => e.length));
    for (let i = 0; i < maxE; i++) {
      for (const e of ecs) if (i < e.length) codewords.push(e[i]);
    }

    const size = ver * 4 + 17;
    const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const fixed = Array.from({ length: size }, () => new Uint8Array(size));

    const setMod = (r, c, val, isFixed = true) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      grid[r][c] = val ? 1 : 0;
      if (isFixed) fixed[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = r0 + r;
          const cc = c0 + c;
          if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
          const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
          const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          setMod(rr, cc, inBox && (onBorder || inCenter));
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      setMod(6, i, i % 2 === 0);
      setMod(i, 6, i % 2 === 0);
    }
    setMod(size - 8, 8, 1);

    const ap = ALIGN[ver];
    for (const r of ap) {
      for (const c of ap) {
        const overlapsFinder =
          (r <= 8 && c <= 8) ||
          (r <= 8 && c >= size - 8) ||
          (r >= size - 8 && c <= 8);
        if (overlapsFinder) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const on = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setMod(r + dr, c + dc, on);
          }
        }
      }
    }

    // Reserve format & version areas
    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        if (!fixed[8][i]) fixed[8][i] = 1;
        if (!fixed[i][8]) fixed[i][8] = 1;
      }
    }
    for (let i = 0; i < 8; i++) {
      if (!fixed[8][size - 1 - i]) fixed[8][size - 1 - i] = 1;
      if (i < 7 && !fixed[size - 1 - i][8]) fixed[size - 1 - i][8] = 1;
    }
    if (ver >= 7) {
      let vBits = ver << 12;
      let rem = vBits;
      for (let i = 17; i >= 12; i--) {
        if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
      }
      const val = vBits | rem;
      for (let i = 0; i < 18; i++) {
        const bit = (val >> i) & 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        setMod(r, c, bit);
        setMod(c, r, bit);
      }
    }

    const stream = [];
    for (const cw of codewords) {
      for (let i = 7; i >= 0; i--) stream.push((cw >> i) & 1);
    }

    let bitIdx = 0;
    let up = true;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const r = up ? size - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!fixed[r][c]) {
            const bit = bitIdx < stream.length ? stream[bitIdx++] : 0;
            grid[r][c] = bit;
          }
        }
      }
      up = !up;
    }

    const maskFn = (m, r, c) => {
      switch (m) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
        case 6: return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
        default: return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
      }
    };

    const writeFormat = (g, mask) => {
      const data5 = (0b01 << 3) | mask; // EC Level L = 01
      let rem = data5 << 10;
      for (let i = 14; i >= 10; i--) {
        if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
      }
      const fmt = ((data5 << 10) | rem) ^ 0x5412;
      for (let i = 0; i < 6; i++) g[8][i] = (fmt >> (14 - i)) & 1;
      g[8][7] = (fmt >> 8) & 1;
      g[8][8] = (fmt >> 7) & 1;
      g[7][8] = (fmt >> 6) & 1;
      for (let i = 0; i < 6; i++) g[5 - i][8] = (fmt >> (5 - i)) & 1;
      for (let i = 0; i < 8; i++) g[8][size - 1 - i] = (fmt >> i) & 1;
      for (let i = 0; i < 7; i++) g[size - 1 - i][8] = (fmt >> (14 - i)) & 1;
    };

    const penalty = (g) => {
      let score = 0;
      for (let r = 0; r < size; r++) {
        let run = 1;
        for (let c = 1; c < size; c++) {
          if (g[r][c] === g[r][c - 1]) {
            run++;
            if (run === 5) score += 3;
            else if (run > 5) score += 1;
          } else run = 1;
        }
      }
      for (let c = 0; c < size; c++) {
        let run = 1;
        for (let r = 1; r < size; r++) {
          if (g[r][c] === g[r - 1][c]) {
            run++;
            if (run === 5) score += 3;
            else if (run > 5) score += 1;
          } else run = 1;
        }
      }
      for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
          const v = g[r][c];
          if (v === g[r][c + 1] && v === g[r + 1][c] && v === g[r + 1][c + 1]) score += 3;
        }
      }
      return score;
    };

    let bestMask = 0;
    let bestScore = Infinity;
    let bestGrid = null;
    for (let m = 0; m < 8; m++) {
      const candidate = grid.map((row, r) => {
        const copy = Int8Array.from(row);
        for (let c = 0; c < size; c++) {
          if (!fixed[r][c] && maskFn(m, r, c)) copy[c] ^= 1;
        }
        return copy;
      });
      writeFormat(candidate, m);
      const sc = penalty(candidate);
      if (sc < bestScore) {
        bestScore = sc;
        bestMask = m;
        bestGrid = candidate;
      }
    }
    return bestGrid;
  }

  global.renderQrSvg = function (text, pxSize = 216) {
    const matrix = encodeQRMatrix(text);
    const n = matrix.length;
    const quiet = 2;
    const total = n + quiet * 2;
    let paths = "";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c]) {
          paths += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${pxSize}" height="${pxSize}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths}" fill="#111214"/></svg>`;
  };
})(window);
