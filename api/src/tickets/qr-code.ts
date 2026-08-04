import { deflateSync } from 'zlib';

const VERSION = 3;
const SIZE = VERSION * 4 + 17;
const DATA_CODEWORDS = 44;
const ECC_CODEWORDS = 26;
const ALPHANUMERIC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

export function generateQrPng(payload: string): Buffer {
  const matrix = createQrMatrix(payload);
  return renderPng(matrix, 8, 4);
}

export function createQrMatrix(text: string): boolean[][] {
  const data = encodeAlphanumeric(text);
  const generator = reedSolomonGenerator(ECC_CODEWORDS);
  const ecc = reedSolomonRemainder(data, generator);
  const codewords = [...data, ...ecc];

  const modules: Array<Array<boolean | null>> = Array.from({ length: SIZE }, () =>
    Array<boolean | null>(SIZE).fill(null),
  );
  const functions: boolean[][] = Array.from({ length: SIZE }, () =>
    Array<boolean>(SIZE).fill(false),
  );

  const setFunction = (row: number, col: number, dark: boolean) => {
    if (row < 0 || row >= SIZE || col < 0 || col >= SIZE) return;
    modules[row][col] = dark;
    functions[row][col] = true;
  };

  drawFinder(setFunction, 3, 3);
  drawFinder(setFunction, SIZE - 4, 3);
  drawFinder(setFunction, 3, SIZE - 4);
  drawAlignment(setFunction, 22, 22);

  for (let i = 0; i < SIZE; i++) {
    if (modules[6][i] === null) setFunction(6, i, i % 2 === 0);
    if (modules[i][6] === null) setFunction(i, 6, i % 2 === 0);
  }

  drawFormatBits(setFunction, 0);
  placeCodewords(modules, functions, codewords, 0);
  drawFormatBits(setFunction, 0);

  return modules.map((row) => row.map((value) => value === true));
}

function encodeAlphanumeric(text: string): number[] {
  const normalized = text.toUpperCase();
  for (const char of normalized) {
    if (!ALPHANUMERIC.includes(char)) {
      throw new Error(`Ticket QR payload contains unsupported character: ${char}`);
    }
  }

  const bits: number[] = [];
  appendBits(bits, 0b0010, 4);
  appendBits(bits, normalized.length, 9);
  for (let i = 0; i + 1 < normalized.length; i += 2) {
    appendBits(
      bits,
      ALPHANUMERIC.indexOf(normalized[i]) * 45 + ALPHANUMERIC.indexOf(normalized[i + 1]),
      11,
    );
  }
  if (normalized.length % 2 === 1) {
    appendBits(bits, ALPHANUMERIC.indexOf(normalized[normalized.length - 1]), 6);
  }

  const capacityBits = DATA_CODEWORDS * 8;
  if (bits.length > capacityBits) throw new Error('Ticket QR payload is too long');
  appendBits(bits, 0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    data.push(value);
  }
  for (let pad = 0; data.length < DATA_CODEWORDS; pad++) {
    data.push(pad % 2 === 0 ? 0xec : 0x11);
  }
  return data;
}

function appendBits(target: number[], value: number, length: number): void {
  if (length < 0 || value >>> length !== 0) throw new Error('Invalid QR bit value');
  for (let i = length - 1; i >= 0; i--) target.push((value >>> i) & 1);
}

function reedSolomonGenerator(degree: number): number[] {
  const result = Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function reedSolomonRemainder(data: number[], generator: number[]): number[] {
  const result = Array<number>(generator.length).fill(0);
  for (const value of data) {
    const factor = value ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < generator.length; i++) {
      result[i] ^= gfMultiply(generator[i], factor);
    }
  }
  return result;
}

function gfMultiply(left: number, right: number): number {
  let product = 0;
  for (let i = 7; i >= 0; i--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((right >>> i) & 1) * left;
  }
  return product;
}

function drawFinder(
  setFunction: (row: number, col: number, dark: boolean) => void,
  centerCol: number,
  centerRow: number,
): void {
  for (let rowOffset = -4; rowOffset <= 4; rowOffset++) {
    for (let colOffset = -4; colOffset <= 4; colOffset++) {
      const distance = Math.max(Math.abs(rowOffset), Math.abs(colOffset));
      setFunction(
        centerRow + rowOffset,
        centerCol + colOffset,
        distance !== 2 && distance !== 4,
      );
    }
  }
}

function drawAlignment(
  setFunction: (row: number, col: number, dark: boolean) => void,
  centerCol: number,
  centerRow: number,
): void {
  for (let rowOffset = -2; rowOffset <= 2; rowOffset++) {
    for (let colOffset = -2; colOffset <= 2; colOffset++) {
      setFunction(
        centerRow + rowOffset,
        centerCol + colOffset,
        Math.max(Math.abs(rowOffset), Math.abs(colOffset)) !== 1,
      );
    }
  }
}

function drawFormatBits(
  setFunction: (row: number, col: number, dark: boolean) => void,
  mask: number,
): void {
  // Error correction level M has format bits 00.
  const data = mask;
  let remainder = data;
  for (let i = 0; i < 10; i++) {
    remainder = (remainder << 1) ^ (((remainder >>> 9) & 1) * 0x537);
  }
  const bits = ((data << 10) | remainder) ^ 0x5412;
  const bit = (index: number) => ((bits >>> index) & 1) !== 0;

  for (let i = 0; i <= 5; i++) setFunction(i, 8, bit(i));
  setFunction(7, 8, bit(6));
  setFunction(8, 8, bit(7));
  setFunction(8, 7, bit(8));
  for (let i = 9; i < 15; i++) setFunction(8, 14 - i, bit(i));

  for (let i = 0; i < 8; i++) setFunction(8, SIZE - 1 - i, bit(i));
  for (let i = 8; i < 15; i++) setFunction(SIZE - 15 + i, 8, bit(i));
  setFunction(SIZE - 8, 8, true);
}

function placeCodewords(
  modules: Array<Array<boolean | null>>,
  functions: boolean[][],
  codewords: number[],
  mask: number,
): void {
  let bitIndex = 0;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < SIZE; vertical++) {
      const upward = ((right + 1) & 2) === 0;
      const row = upward ? SIZE - 1 - vertical : vertical;
      for (let offset = 0; offset < 2; offset++) {
        const col = right - offset;
        if (functions[row][col]) continue;
        let dark = false;
        if (bitIndex < codewords.length * 8) {
          dark = ((codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) !== 0;
          bitIndex++;
        }
        if (maskCondition(mask, row, col)) dark = !dark;
        modules[row][col] = dark;
      }
    }
  }
  if (bitIndex !== codewords.length * 8) throw new Error('QR data placement failed');
}

function maskCondition(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      throw new Error('Invalid QR mask');
  }
}

function renderPng(matrix: boolean[][], scale: number, margin: number): Buffer {
  const moduleCount = matrix.length;
  const dimension = (moduleCount + margin * 2) * scale;
  const rowLength = dimension + 1;
  const raw = Buffer.alloc(rowLength * dimension, 0xff);

  for (let y = 0; y < dimension; y++) {
    const rowStart = y * rowLength;
    raw[rowStart] = 0;
    for (let x = 0; x < dimension; x++) {
      const moduleRow = Math.floor(y / scale) - margin;
      const moduleCol = Math.floor(x / scale) - margin;
      const dark =
        moduleRow >= 0 &&
        moduleRow < moduleCount &&
        moduleCol >= 0 &&
        moduleCol < moduleCount &&
        matrix[moduleRow][moduleCol];
      raw[rowStart + 1 + x] = dark ? 0 : 255;
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(dimension, 0);
  ihdr.writeUInt32BE(dimension, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) * 0xedb88320);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
