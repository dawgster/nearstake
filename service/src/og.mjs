// Mix card renderer: shares the bitmap-font PNG approach with the app's
// deploy/og-image.mjs, but draws a delegator's mix — the headline stat, pool
// count, and the top pools by weight. Kept as a copy rather than a shared
// module because the two images ship in different Docker builds.
import zlib from 'node:zlib';

const WIDTH = 1200;
const HEIGHT = 630;

const PAPER = [244, 239, 228];
const INK = [20, 20, 17];
const MOSS = [85, 115, 61];

const FONT = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  a: ['00000', '01110', '00001', '01111', '10001', '10001', '01111'],
  b: ['10000', '10000', '11110', '10001', '10001', '10001', '11110'],
  c: ['00000', '01110', '10001', '10000', '10000', '10001', '01110'],
  d: ['00001', '00001', '01111', '10001', '10001', '10001', '01111'],
  e: ['00000', '01110', '10001', '11111', '10000', '10001', '01110'],
  f: ['00110', '01001', '01000', '11100', '01000', '01000', '01000'],
  g: ['01111', '10001', '10001', '01111', '00001', '10001', '01110'],
  h: ['10000', '10000', '11110', '10001', '10001', '10001', '10001'],
  i: ['00100', '00000', '01100', '00100', '00100', '00100', '01110'],
  j: ['00010', '00000', '00110', '00010', '00010', '10010', '01100'],
  k: ['10000', '10000', '10010', '10100', '11000', '10100', '10010'],
  l: ['01100', '00100', '00100', '00100', '00100', '00100', '01110'],
  m: ['00000', '11010', '10101', '10101', '10101', '10101', '10101'],
  n: ['00000', '11110', '10001', '10001', '10001', '10001', '10001'],
  o: ['00000', '01110', '10001', '10001', '10001', '10001', '01110'],
  p: ['00000', '11110', '10001', '10001', '11110', '10000', '10000'],
  q: ['00000', '01111', '10001', '10001', '01111', '00001', '00001'],
  r: ['00000', '10110', '11001', '10000', '10000', '10000', '10000'],
  s: ['00000', '01111', '10000', '01110', '00001', '10001', '01110'],
  t: ['01000', '01000', '11100', '01000', '01000', '01001', '00110'],
  u: ['00000', '10001', '10001', '10001', '10001', '10011', '01101'],
  v: ['00000', '10001', '10001', '10001', '10001', '01010', '00100'],
  w: ['00000', '10001', '10001', '10101', '10101', '10101', '01010'],
  x: ['00000', '10001', '01010', '00100', '00100', '01010', '10001'],
  y: ['00000', '10001', '10001', '01111', '00001', '10001', '01110'],
  z: ['00000', '11111', '00010', '00100', '01000', '10000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '%': ['10001', '00010', '00100', '01000', '10001', '00000', '00000'],
  '×': ['00000', '10001', '01010', '00100', '01010', '10001', '00000'],
  '·': ['00000', '00000', '00000', '01100', '01100', '00000', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  _: ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

class Canvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.pixels = Buffer.alloc(width * height * 3);
    this.fill(0, 0, width, height, ...PAPER);
  }

  fill(x, y, w, h, r, g, b) {
    for (let row = Math.max(0, y); row < Math.min(this.height, y + h); row += 1) {
      let offset = (row * this.width + x) * 3;
      for (let column = Math.max(0, x); column < Math.min(this.width, x + w); column += 1) {
        this.pixels[offset] = r;
        this.pixels[offset + 1] = g;
        this.pixels[offset + 2] = b;
        offset += 3;
      }
    }
  }

  glyph(character, x, y, scale, color) {
    const rows = FONT[character] ?? FONT['-'];
    for (let row = 0; row < 7; row += 1) {
      for (let column = 0; column < 5; column += 1) {
        if (rows[row][column] === '1') {
          this.fill(x + column * scale, y + row * scale, scale, scale, ...color);
        }
      }
    }
    return 6 * scale;
  }

  text(message, x, y, scale, color) {
    let cursor = x;
    for (const character of message.toLowerCase()) {
      cursor += this.glyph(character, cursor, y, scale, color);
    }
    return cursor - x;
  }

  static measure(message, scale) {
    return [...message].length * 6 * scale - scale;
  }
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(canvas) {
  const stride = canvas.width * 3;
  const raw = Buffer.alloc((stride + 1) * canvas.height);
  for (let row = 0; row < canvas.height; row += 1) {
    canvas.pixels.copy(raw, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(canvas.width, 0);
  ihdr.writeUInt32BE(canvas.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * The mix card: headline APY, pool count, the top pools by weight, and the
 * wordmark. `stats` carries preformatted strings — this module draws, it does
 * not compute.
 */
export function renderMixCard({ apyLabel, poolLabel, topPools }) {
  const canvas = new Canvas(WIDTH, HEIGHT);

  canvas.fill(40, 40, WIDTH - 80, HEIGHT - 80, ...INK);
  canvas.fill(64, 64, WIDTH - 96, HEIGHT - 96, ...MOSS);
  canvas.fill(48, 48, WIDTH - 96, HEIGHT - 96, ...PAPER);

  // Headline stat, big.
  const headlineScale = 13;
  canvas.text(apyLabel, 120, 170, headlineScale, INK);

  // Sub line: pool count.
  canvas.text(poolLabel, 124, 290, 5, MOSS);

  // Top pools by weight, up to four lines.
  let y = 380;
  for (const pool of topPools.slice(0, 4)) {
    canvas.text(pool, 124, y, 4, INK);
    y += 44;
  }

  const mark = 'nearstake';
  canvas.text(mark, WIDTH - 120 - Canvas.measure(mark, 4), HEIGHT - 140, 4, INK);

  return encodePng(canvas);
}
