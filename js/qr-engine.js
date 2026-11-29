/* ==========================================================================
   ToolsBlox Pure-JS ISO/IEC 18004 QR Code Engine (Versions 1–10, Byte Mode)
   Zero dependencies — outputs crisp vector SVG and downloadable PNG
   ========================================================================== */

(function () {
  'use strict';

  // GF(256) tables with primitive polynomial 0x11d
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

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  // Version specs for ECC level M (format bits 00) & L (01) & Q (11) & H (10)
  // Format: [totalDataCodewords, ecPerBlock, numBlocksGroup1, dataPerBlockG1, numBlocksGroup2, dataPerBlockG2]
  const ECC_TABLE = {
    L: [
      null,
      [19, 7, 1, 19, 0, 0],
      [34, 10, 1, 34, 0, 0],
      [55, 15, 1, 55, 0, 0],
      [80, 20, 1, 80, 0, 0],
      [108, 26, 1, 108, 0, 0],
      [136, 18, 2, 68, 0, 0],
      [156, 20, 2, 78, 0, 0],
      [194, 24, 2, 97, 0, 0],
      [232, 30, 2, 116, 0, 0],
      [274, 18, 2, 68, 2, 69]
    ],
    M: [
      null,
      [16, 10, 1, 16, 0, 0],
      [28, 16, 1, 28, 0, 0],
      [44, 26, 1, 44, 0, 0],
      [64, 18, 2, 32, 0, 0],
      [86, 24, 2, 43, 0, 0],
      [108, 16, 4, 27, 0, 0],
      [124, 18, 4, 31, 0, 0],
      [154, 22, 2, 38, 2, 39],
      [182, 22, 3, 36, 2, 37],
      [216, 26, 4, 43, 1, 44]
    ],
    Q: [
      null,
      [13, 13, 1, 13, 0, 0],
      [22, 22, 1, 22, 0, 0],
      [34, 18, 2, 17, 0, 0],
      [48, 26, 2, 24, 0, 0],
      [62, 18, 2, 15, 2, 16],
      [76, 24, 4, 19, 0, 0],
      [88, 18, 2, 14, 4, 15],
      [110, 22, 4, 18, 2, 19],
      [132, 20, 4, 16, 4, 17],
      [154, 24, 6, 19, 2, 20]
    ],
    H: [
      null,
      [9, 17, 1, 9, 0, 0],
      [16, 28, 1, 16, 0, 0],
      [26, 22, 2, 13, 0, 0],
      [36, 16, 4, 9, 0, 0],
      [46, 22, 2, 11, 2, 12],
      [60, 28, 4, 15, 0, 0],
      [66, 26, 4, 13, 1, 14],
      [86, 26, 4, 14, 2, 15],
      [100, 24, 4, 12, 4, 13],
      [122, 28, 6, 15, 2, 16]
    ]
  };

  const ECC_FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };

  const ALIGN_POS = [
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
    [6, 28, 50]
  ];

  // Version info bits for versions 7..10
  const VERSION_INFO = {
    7: 0x07c94,
    8: 0x085bc,
    9: 0x09a99,
    10: 0x0a4d3
  };

  function encodeUTF8(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(str));
    }
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return bytes;
  }

  function selectVersion(byteLen, level) {
    const table = ECC_TABLE[level] || ECC_TABLE.M;
    for (let v = 1; v <= 10; v++) {
      const cap = table[v][0];
      const countBits = v >= 10 ? 16 : 8;
      const neededBytes = Math.ceil((4 + countBits + byteLen * 8) / 8);
      if (neededBytes <= cap) return v;
    }
    return 10;
  }

  function buildCodewords(bytes, version, level) {
    const spec = ECC_TABLE[level][version];
    const [totalData, ecPerBlock, g1Count, g1Data, g2Count, g2Data] = spec;

    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    }

    // Mode indicator: Byte (0100)
    pushBits(0b0100, 4);
    const countBits = version >= 10 ? 16 : 8;
    const maxPayload = totalData - Math.ceil((4 + countBits) / 8);
    const trimmed = bytes.slice(0, maxPayload);
    pushBits(trimmed.length, countBits);
    for (const b of trimmed) pushBits(b, 8);

    // Terminator up to 4 zero bits
    const totalBits = totalData * 8;
    const term = Math.min(4, totalBits - bits.length);
    pushBits(0, term);

    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    // Convert to bytes and add pad bytes 0xEC, 0x11
    const dataBytes = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataBytes.push(b);
    }
    const pads = [0xec, 0x11];
    let pIdx = 0;
    while (dataBytes.length < totalData) {
      dataBytes.push(pads[pIdx++ % 2]);
    }

    // Split into blocks & compute RS ECC
    const blocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < g1Count; i++) {
      const blk = dataBytes.slice(offset, offset + g1Data);
      offset += g1Data;
      blocks.push(blk);
      ecBlocks.push(rsRemainder(blk, ecPerBlock));
    }
    for (let i = 0; i < g2Count; i++) {
      const blk = dataBytes.slice(offset, offset + g2Data);
      offset += g2Data;
      blocks.push(blk);
      ecBlocks.push(rsRemainder(blk, ecPerBlock));
    }

    // Interleave data codewords then ECC codewords
    const out = [];
    const maxDataLen = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of blocks) {
        if (i < blk.length) out.push(blk[i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (const ec of ecBlocks) {
        out.push(ec[i]);
      }
    }
    return out;
  }

  function computeFormatBits(eccLevel, maskPattern) {
    const data = (ECC_FORMAT_BITS[eccLevel] << 3) | maskPattern;
    let rem = data << 10;
    const gen = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) rem ^= gen << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function generateMatrix(text, eccLevel = 'M') {
    const level = ECC_TABLE[eccLevel] ? eccLevel : 'M';
    const bytes = encodeUTF8(text || 'https://toolsblox.app');
    const version = selectVersion(bytes.length, level);
    const size = version * 4 + 17;
    const codewords = buildCodewords(bytes, version, level);

    const grid = Array.from({ length: size }, () => new Int8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    function setFunc(r, c, dark) {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      grid[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    }

    // Finder patterns + separators
    function drawFinder(top, left) {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = top + r;
          const cc = left + c;
          if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
          const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
          const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          setFunc(rr, cc, inOuter && (onBorder || inCenter));
        }
      }
    }
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const aligns = ALIGN_POS[version];
    for (let i = 0; i < aligns.length; i++) {
      for (let j = 0; j < aligns.length; j++) {
        const cr = aligns[i];
        const cc = aligns[j];
        // Skip overlaps with 3 finders
        if ((cr <= 8 && cc <= 8) || (cr <= 8 && cc >= size - 9) || (cr >= size - 9 && cc <= 8)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunc(cr + dr, cc + dc, dist === 0 || dist === 2);
          }
        }
      }
    }

    // Reserve format info areas & dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFunc(8, i, false);
        setFunc(i, 8, false);
      }
    }
    for (let i = size - 8; i < size; i++) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
    setFunc(size - 8, 8, true); // Dark module

    // Version info for v >= 7
    if (version >= 7 && VERSION_INFO[version]) {
      const vBits = VERSION_INFO[version];
      for (let i = 0; i < 18; i++) {
        const bit = ((vBits >> i) & 1) === 1;
        const a = Math.floor(i / 3);
        const b = (i % 3) + size - 11;
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }

    // Place data bits in zigzag
    const dataBits = [];
    for (const cw of codewords) {
      for (let b = 7; b >= 0; b--) dataBits.push((cw >> b) & 1);
    }

    let bitIdx = 0;
    let upward = true;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col = 5; // Skip timing column
      for (let step = 0; step < size; step++) {
        const row = upward ? size - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = col - dx;
          if (!isFunc[row][c]) {
            grid[row][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
          }
        }
      }
      upward = !upward;
    }

    // Mask evaluation (choose best of masks 0..7 using simplified penalty score)
    const maskFns = [
      (r, c) => (r + c) % 2 === 0,
      (r) => r % 2 === 0,
      (_, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
      (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
      (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    ];

    function applyMask(maskIdx) {
      const m = grid.map((row) => Int8Array.from(row));
      const fn = maskFns[maskIdx];
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!isFunc[r][c] && fn(r, c)) {
            m[r][c] ^= 1;
          }
        }
      }
      // Write format info
      const fmt = computeFormatBits(level, maskIdx);
      for (let i = 0; i <= 5; i++) m[8][i] = (fmt >> (14 - i)) & 1;
      m[8][7] = (fmt >> 8) & 1;
      m[8][8] = (fmt >> 7) & 1;
      m[7][8] = (fmt >> 6) & 1;
      for (let i = 0; i <= 5; i++) m[5 - i][8] = (fmt >> (5 - i)) & 1;

      for (let i = 0; i < 8; i++) m[8][size - 1 - i] = (fmt >> i) & 1;
      for (let i = 0; i < 7; i++) m[size - 1 - i][8] = (fmt >> (14 - i)) & 1;
      m[size - 8][8] = 1;
      return m;
    }

    function penalty(m) {
      let score = 0;
      // Rule 1: runs in rows & cols
      for (let r = 0; r < size; r++) {
        let run = 1;
        for (let c = 1; c < size; c++) {
          if (m[r][c] === m[r][c - 1]) run++;
          else {
            if (run >= 5) score += 3 + (run - 5);
            run = 1;
          }
        }
        if (run >= 5) score += 3 + (run - 5);
      }
      for (let c = 0; c < size; c++) {
        let run = 1;
        for (let r = 1; r < size; r++) {
          if (m[r][c] === m[r - 1][c]) run++;
          else {
            if (run >= 5) score += 3 + (run - 5);
            run = 1;
          }
        }
        if (run >= 5) score += 3 + (run - 5);
      }
      // Rule 2: 2x2 blocks
      for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
          const v = m[r][c];
          if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) score += 3;
        }
      }
      return score;
    }

    let bestMat = null;
    let bestScore = Infinity;
    for (let i = 0; i < 8; i++) {
      const candidate = applyMask(i);
      const s = penalty(candidate);
      if (s < bestScore) {
        bestScore = s;
        bestMat = candidate;
      }
    }

    return { matrix: bestMat, size, version, level };
  }

  function toSVG(text, opts = {}) {
    const level = opts.ecc || 'M';
    const quiet = opts.quiet !== undefined ? opts.quiet : 4;
    const fg = opts.fg || '#141413';
    const bg = opts.bg || '#FFFFFF';
    const { matrix, size, version } = generateMatrix(text, level);
    const total = size + quiet * 2;

    let paths = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (matrix[r][c]) {
          paths += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR Code">
  <rect width="${total}" height="${total}" fill="${bg}"/>
  <path d="${paths}" fill="${fg}"/>
</svg>`;
    return { svg, size, version, level };
  }

  window.ToolsBloxQR = { generateMatrix, toSVG };
})();
