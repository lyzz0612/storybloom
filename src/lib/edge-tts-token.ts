/**
 * Sec-MS-GEC v2 token for the Edge read-aloud WebSocket.
 *
 * Microsoft switched the token from the old `sha256(ticks + token)` digest to a
 * combined CS64/SHA-256 digest (`<16 hex>-<64 hex>`, version prefix `2-`) in
 * October 2026. Sending the v1 token now fails the handshake with HTTP 403.
 *
 * This is a faithful port of the reference implementation used by edge-tts
 * 7.3+; the digest is a salted SHA-256 plus a custom 64-bit checksum, so the
 * standard `node:crypto` helpers cannot produce it.
 */

export const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";

const WINDOWS_EPOCH_SECONDS = 11_644_473_600;
/** Windows file time is 100-nanosecond ticks. */
const TICKS_PER_SECOND = 10_000_000;
/** The server only accepts tokens rounded down to a five-minute window. */
const TOKEN_WINDOW_SECONDS = 300;
const U32 = 0xff_ff_ff_ff;

const SHA256_INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19,
];

const SHA256_STATE = [
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a, 0x6c006f49, 0x04bd35ab,
  0xfeb0a7e4, 0x03effbd2,
];

const SHA256_SCHEDULE = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba, 0xa622ee8c, 0xd1dd9491,
  0xc0dd25a0, 0xf9e70ab6, 0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33,
  0xd258b060, 0x72766564,
];

const SHA256_ROUND_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const SHA256_ADJUSTMENT = 0xc9dc06a7;
const SHA256_BLOCK_CONSTANTS = [
  ...SHA256_ROUND_CONSTANTS.slice(0, 14),
  SHA256_ADJUSTMENT,
  ...SHA256_ROUND_CONSTANTS.slice(15),
];
const SHA256_SIGMA0_ADJUSTMENT = 0x059c0b80;
const SHA256_SIGMA1_ADJUSTMENT = 0x000b92c0;

const CS64_COEFFICIENTS: ReadonlyArray<readonly [number, number]> = [
  [0xe82e91b1, 0xb32700d0],
  [0x44de24c6, 0x88dff51d],
  [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf],
  [0x8d1ec211, 0xd405b4d5],
  [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6],
  [0xf0a5b9d5, 0x82b2c1fb],
  [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464],
  [0xbed20560, 0x3c3c74f3],
  [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1],
  [0xcb49e3c6, 0xc5626167],
];
const CS64_FACTOR = 0x82893933;
const CS64_ADJUSTMENT0 = 0xf2f90b1a;
const CS64_ADJUSTMENT1 = 0x0b1a0000;

/** 32-bit multiply that keeps only the low word, like Python's masked `*`. */
function multiply(a: number, b: number) {
  return Math.imul(a, b) >>> 0;
}

function rotateRight(value: number, shift: number) {
  return ((value >>> shift) | (value << (32 - shift))) >>> 0;
}

function rotateLeft16(value: number) {
  return (((value & U32) << 16) | ((value & U32) >>> 16)) >>> 0;
}

function sigma0(value: number) {
  return (rotateRight(value, 7) ^ rotateRight(value, 18) ^ (value >>> 3)) >>> 0;
}

function sigma1(value: number) {
  return (rotateRight(value, 17) ^ rotateRight(value, 19) ^ (value >>> 10)) >>> 0;
}

function sha256Rounds(state: number[], words: number[], firstRound = 0) {
  let [a, b, c, d, e, f, g, h] = state;
  const constants =
    firstRound === 14 ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS;

  for (let index = firstRound; index < 64; index += 1) {
    const t1 =
      (h +
        (rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25)) +
        (g ^ (e & (f ^ g))) +
        constants[index] +
        words[index]) >>>
      0;
    const t2 =
      ((rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22)) +
        ((a & b) | (c & (a | b)))) >>>
      0;

    h = g;
    g = f;
    f = e;
    e = (d + t1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) >>> 0;
  }

  return [a, b, c, d, e, f, g, h];
}

function expandSchedule(words: number[], firstWord = 16) {
  for (let index = firstWord; index < 64; index += 1) {
    const x = words[index - 2];
    const y = words[index - 15];
    words.push(
      (sigma1(x) + words[index - 7] + sigma0(y) + words[index - 16]) >>> 0,
    );
  }
}

/** Pre-computes the salted initial state from the first seven token bytes. */
function sha256Init(data: Buffer) {
  const words: number[] = new Array<number>(14).fill(0);
  words.push((data[0] << 16) | (data[1] << 8) | data[2]);
  words.push(data.readUInt32BE(3));

  for (let index = 16; index < 30; index += 1) {
    let value = SHA256_SCHEDULE[index - 16];
    if (index - 2 >= 14) {
      value +=
        index === 16
          ? sigma1(words[index - 2]) ^ SHA256_SIGMA1_ADJUSTMENT
          : sigma1(words[index - 2]);
    }
    if (index - 7 >= 14) {
      value += words[index - 7];
    }
    if (index - 15 >= 14) {
      value +=
        index === 29
          ? sigma0(words[index - 15]) ^ SHA256_SIGMA0_ADJUSTMENT
          : sigma0(words[index - 15]);
    }
    words.push(value >>> 0);
  }

  words.push(
    (sigma1(words[28]) +
      words[23] +
      sigma0(words[15]) +
      words[14] +
      SHA256_ADJUSTMENT -
      SHA256_ROUND_CONSTANTS[14]) >>>
      0,
  );
  expandSchedule(words, 31);

  const working = sha256Rounds(SHA256_STATE, words, 14);
  return working.map((value, index) => (value + SHA256_INITIAL[index]) >>> 0);
}

function sha256Digest(data: Buffer) {
  const length = 57 + data.length;
  const zeroPadding = (((55 - length) % 64) + 64) % 64;
  const tail = Buffer.concat([
    data.subarray(7),
    Buffer.of(0x80),
    Buffer.alloc(zeroPadding),
  ]);
  const padded = Buffer.concat([tail, Buffer.alloc(8)]);
  const bitLength = length * 8;
  padded.writeUInt32BE(Math.floor(bitLength / 0x1_0000_0000), tail.length);
  padded.writeUInt32BE(bitLength % 0x1_0000_0000, tail.length + 4);

  let state = sha256Init(data.subarray(0, 7));
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words: number[] = [];
    for (let index = 0; index < 16; index += 1) {
      words.push(padded.readUInt32BE(offset + index * 4));
    }
    expandSchedule(words);
    const working = sha256Rounds(state, words);
    state = state.map((value, index) => (value + working[index]) >>> 0);
  }

  const digest = Buffer.alloc(32);
  state.forEach((value, index) => digest.writeUInt32BE(value, index * 4));
  return digest;
}

function littleEndianWords(data: Buffer) {
  const padding = (4 - (data.length % 4)) % 4;
  const padded = Buffer.concat([data, Buffer.alloc(padding)]);
  const words: number[] = [];
  for (let offset = 0; offset < padded.length; offset += 4) {
    words.push(padded.readUInt32LE(offset));
  }
  if (words.length % 2) words.push(0);
  return words;
}

function cs64Digest(data: Buffer, digest: Buffer) {
  const keyA = digest.readUInt32LE(0) | 1;
  const keyB = digest.readUInt32LE(4) | 1;
  const factors = [multiply(keyA, CS64_FACTOR), multiply(keyB, CS64_FACTOR)];

  const terms = CS64_COEFFICIENTS.map(([coefficient], index) =>
    multiply(coefficient, factors[index % 2]),
  );
  const offsets = CS64_COEFFICIENTS.map(([, offset]) => offset);

  const words = littleEndianWords(Buffer.concat([Buffer.of(0), data]));
  words.forEach((word, index) => {
    const even = index % 2 === 0;
    let term = multiply(word, even ? keyA : keyB);
    let offset = multiply(
      rotateLeft16(word),
      even ? 0xef0569fb : 0xc31713db,
    );
    if (index === 0) {
      term += multiply(CS64_ADJUSTMENT0, factors[0]);
      offset += CS64_ADJUSTMENT1;
    }
    terms.push(term >>> 0);
    offsets.push(offset >>> 0);
  });

  let swapAcc = 0;
  let swapLast = 0;
  let state = 0;
  let acc = 0;

  for (let index = 0; index < terms.length; index += 2) {
    const x = terms[index];
    const y = terms[index + 1];

    let t = rotateLeft16((offsets[index] + x) >>> 0);
    let q = multiply(t, 0x76f50f34);
    swapAcc += (multiply(rotateLeft16(q), 0xc3efea97) + q) >>> 0;

    t = rotateLeft16((offsets[index + 1] + y) >>> 0);
    q = multiply(t, 0x1881ce3c);
    swapLast = (multiply(rotateLeft16(q), 0x35bd1ec9) + q) >>> 0;
    swapAcc = (swapAcc + swapLast) >>> 0;

    state = (multiply(state, keyA) + x) >>> 0;
    state = multiply(rotateLeft16(state), 0xcf98b111);
    state = multiply(rotateLeft16(state), 0x87085b9f);
    state = multiply(rotateLeft16(state), 0x12ceb96d);
    state = multiply(rotateLeft16(state), 0x257e1d83);
    acc += state;

    t = (multiply(state, keyB) + y) >>> 0;
    t = multiply(rotateLeft16(t), 0xa27416f5);
    t = multiply(rotateLeft16(t), 0xd38396ff);
    state = multiply(
      rotateLeft16(multiply(rotateLeft16(t), 0x7c932b89)),
      0xbfa49f69,
    );
    acc = (acc + state) >>> 0;
  }

  return [swapLast ^ state, swapAcc ^ acc].map((value) => value >>> 0);
}

/**
 * Builds the v2 `Sec-MS-GEC` query value for a Unix timestamp.
 * Ticks are rounded down to a five-minute window, so a clock that is off by
 * more than a few minutes needs clock-skew correction before calling this.
 */
export function generateSecMsGec(unixTimestamp = Date.now() / 1_000) {
  let ticks = unixTimestamp + WINDOWS_EPOCH_SECONDS;
  ticks -= ticks % TOKEN_WINDOW_SECONDS;
  ticks *= TICKS_PER_SECOND;

  const data = Buffer.from(
    `${ticks.toFixed(0)}${TRUSTED_CLIENT_TOKEN}`,
    "ascii",
  );
  const digest = sha256Digest(data);
  const [cs64Low, cs64High] = cs64Digest(data, digest);
  const cs64 = Buffer.alloc(8);
  cs64.writeUInt32LE(cs64Low, 0);
  cs64.writeUInt32LE(cs64High, 4);

  return `${cs64.toString("hex").toUpperCase()}-${digest
    .toString("hex")
    .toUpperCase()}`;
}
