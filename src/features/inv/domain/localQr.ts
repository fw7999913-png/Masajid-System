/**
 * Lightweight, 100% local, zero-dependency ISO/IEC 18004 QR Code (Model 2, Byte Mode, EC Level M)
 * SVG generator for Inventory Module (inv_).
 *
 * Guarantees:
 * - Zero external API calls (no third-party QR servers) so private e-sign tokens never leak.
 * - Zero extra npm dependencies.
 * - Supports UTF-8 payloads up to 287 bytes (Versions 1–12), covering all Railway/custom-domain
 *   `/inv/sign/<token>` URLs with crisp scannability on mobile cameras.
 */

export interface LocalQrSvgOptions {
  margin?: number
  darkColor?: string
  lightColor?: string
}

interface VersionEcSpec {
  readonly version: number
  readonly size: number
  readonly ecPerBlock: number
  readonly g1Blocks: number
  readonly g1DataCw: number
  readonly g2Blocks: number
  readonly g2DataCw: number
  readonly alignments: readonly number[]
}

// ISO/IEC 18004 Table 9 (Error Correction Level M) + Annex E Alignment Pattern Locations (V1–V12)
const QR_SPECS_M: readonly VersionEcSpec[] = [
  { version: 1, size: 21, ecPerBlock: 10, g1Blocks: 1, g1DataCw: 16, g2Blocks: 0, g2DataCw: 0, alignments: [] },
  { version: 2, size: 25, ecPerBlock: 16, g1Blocks: 1, g1DataCw: 28, g2Blocks: 0, g2DataCw: 0, alignments: [6, 18] },
  { version: 3, size: 29, ecPerBlock: 26, g1Blocks: 1, g1DataCw: 44, g2Blocks: 0, g2DataCw: 0, alignments: [6, 22] },
  { version: 4, size: 33, ecPerBlock: 18, g1Blocks: 2, g1DataCw: 32, g2Blocks: 0, g2DataCw: 0, alignments: [6, 26] },
  { version: 5, size: 37, ecPerBlock: 24, g1Blocks: 2, g1DataCw: 43, g2Blocks: 0, g2DataCw: 0, alignments: [6, 30] },
  { version: 6, size: 41, ecPerBlock: 16, g1Blocks: 4, g1DataCw: 27, g2Blocks: 0, g2DataCw: 0, alignments: [6, 34] },
  { version: 7, size: 45, ecPerBlock: 18, g1Blocks: 4, g1DataCw: 31, g2Blocks: 0, g2DataCw: 0, alignments: [6, 22, 38] },
  { version: 8, size: 49, ecPerBlock: 22, g1Blocks: 2, g1DataCw: 38, g2Blocks: 2, g2DataCw: 39, alignments: [6, 24, 42] },
  { version: 9, size: 53, ecPerBlock: 22, g1Blocks: 3, g1DataCw: 36, g2Blocks: 2, g2DataCw: 37, alignments: [6, 26, 46] },
  { version: 10, size: 57, ecPerBlock: 26, g1Blocks: 4, g1DataCw: 43, g2Blocks: 1, g2DataCw: 44, alignments: [6, 28, 50] },
  { version: 11, size: 61, ecPerBlock: 30, g1Blocks: 1, g1DataCw: 50, g2Blocks: 4, g2DataCw: 51, alignments: [6, 30, 54] },
  { version: 12, size: 65, ecPerBlock: 22, g1Blocks: 6, g1DataCw: 36, g2Blocks: 2, g2DataCw: 37, alignments: [6, 32, 58] },
]

// GF(256) with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!
}

function buildRsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1)
    const root = GF_EXP[i]!
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j] ?? 0) ^ poly[j]!
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(poly[j]!, root)
    }
    poly = next
  }
  return poly
}

function computeRsEcc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = buildRsGenerator(ecCount)
  const rem = new Uint8Array(ecCount)
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i]! ^ rem[0]!
    rem.copyWithin(0, 1)
    rem[ecCount - 1] = 0
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j += 1) {
        rem[j] = (rem[j] ?? 0) ^ gfMul(gen[j + 1]!, factor)
      }
    }
  }
  return rem
}

function selectSpec(byteLength: number): VersionEcSpec {
  for (const spec of QR_SPECS_M) {
    const totalDataCw = spec.g1Blocks * spec.g1DataCw + spec.g2Blocks * spec.g2DataCw
    const countBits = spec.version <= 9 ? 8 : 16
    const maxBytes = Math.floor((totalDataCw * 8 - 4 - countBits) / 8)
    if (byteLength <= maxBytes) {
      return spec
    }
  }
  throw new Error('QR payload exceeds supported length (max 287 bytes)')
}

function encodeCodewords(bytes: Uint8Array, spec: VersionEcSpec): Uint8Array {
  const totalDataCw = spec.g1Blocks * spec.g1DataCw + spec.g2Blocks * spec.g2DataCw
  const totalDataBits = totalDataCw * 8
  const bits: number[] = []

  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1)
    }
  }

  // Byte mode indicator (0100) + character count indicator
  pushBits(0b0100, 4)
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16)
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i]!, 8)
  }

  // Terminator (up to 4 zero bits)
  const termLen = Math.min(4, totalDataBits - bits.length)
  for (let i = 0; i < termLen; i += 1) bits.push(0)

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0)

  const dataCw = new Uint8Array(totalDataCw)
  let byteIdx = 0
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0
    for (let k = 0; k < 8; k += 1) {
      b = (b << 1) | bits[i + k]!
    }
    dataCw[byteIdx] = b
    byteIdx += 1
  }

  // Pad codewords alternating 0xEC, 0x11
  let toggle = true
  while (byteIdx < totalDataCw) {
    dataCw[byteIdx] = toggle ? 0xec : 0x11
    toggle = !toggle
    byteIdx += 1
  }

  // Split into RS blocks & compute EC codewords
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0

  for (let b = 0; b < spec.g1Blocks; b += 1) {
    const slice = dataCw.subarray(offset, offset + spec.g1DataCw)
    dataBlocks.push(slice)
    ecBlocks.push(computeRsEcc(slice, spec.ecPerBlock))
    offset += spec.g1DataCw
  }
  for (let b = 0; b < spec.g2Blocks; b += 1) {
    const slice = dataCw.subarray(offset, offset + spec.g2DataCw)
    dataBlocks.push(slice)
    ecBlocks.push(computeRsEcc(slice, spec.ecPerBlock))
    offset += spec.g2DataCw
  }

  // Interleave data codewords, then EC codewords
  const maxDataLen = Math.max(spec.g1DataCw, spec.g2DataCw)
  const totalOut = totalDataCw + (spec.g1Blocks + spec.g2Blocks) * spec.ecPerBlock
  const out = new Uint8Array(totalOut)
  let pos = 0

  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) {
        out[pos] = block[i]!
        pos += 1
      }
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of ecBlocks) {
      out[pos] = block[i]!
      pos += 1
    }
  }

  return out
}

function computeFormatBitsM(mask: number): number {
  // EC Level M = 0b00
  const data = (0b00 << 3) | (mask & 0b111)
  let rem = data << 10
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= 0x537 << (i - 10)
    }
  }
  return ((data << 10) | rem) ^ 0x5412
}

function computeVersionBits(version: number): number {
  let rem = version << 12
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= 0x1f25 << (i - 12)
    }
  }
  return (version << 12) | rem
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0
    case 1: return r % 2 === 0
    case 2: return c % 3 === 0
    case 3: return (r + c) % 3 === 0
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    default: return false
  }
}

function evaluatePenalty(grid: Uint8Array, size: number): number {
  let penalty = 0

  // Rule 1: adjacent modules in row/column of same color
  for (let r = 0; r < size; r += 1) {
    let runColor = grid[r * size]!
    let runLen = 1
    for (let c = 1; c < size; c += 1) {
      const val = grid[r * size + c]!
      if (val === runColor) {
        runLen += 1
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5)
        runColor = val
        runLen = 1
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5)
  }

  for (let c = 0; c < size; c += 1) {
    let runColor = grid[c]!
    let runLen = 1
    for (let r = 1; r < size; r += 1) {
      const val = grid[r * size + c]!
      if (val === runColor) {
        runLen += 1
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5)
        runColor = val
        runLen = 1
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5)
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = grid[r * size + c]!
      if (
        v === grid[r * size + c + 1]!
        && v === grid[(r + 1) * size + c]!
        && v === grid[(r + 1) * size + c + 1]!
      ) {
        penalty += 3
      }
    }
  }

  // Rule 3: finder-like patterns 10111010000 or 00001011101
  const matchFinderPattern = (get: (i: number) => number, start: number): boolean => {
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0]
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1]
    let ok1 = true
    let ok2 = true
    for (let k = 0; k < 11; k += 1) {
      const v = get(start + k)
      if (v !== p1[k]) ok1 = false
      if (v !== p2[k]) ok2 = false
      if (!ok1 && !ok2) return false
    }
    return ok1 || ok2
  }

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size - 11; c += 1) {
      if (matchFinderPattern((idx) => grid[r * size + idx]!, c)) penalty += 40
    }
  }
  for (let c = 0; c < size; c += 1) {
    for (let r = 0; r <= size - 11; r += 1) {
      if (matchFinderPattern((idx) => grid[idx * size + c]!, r)) penalty += 40
    }
  }

  // Rule 4: balance of dark modules
  let dark = 0
  for (let i = 0; i < grid.length; i += 1) {
    if (grid[i] === 1) dark += 1
  }
  const pct = (dark * 100) / grid.length
  const prev5 = Math.floor(pct / 5) * 5
  const next5 = prev5 + 5
  const diff = Math.min(Math.abs(prev5 - 50), Math.abs(next5 - 50)) / 5
  penalty += diff * 10

  return penalty
}

/**
 * Builds the boolean QR matrix (`1` = dark module, `0` = light module) for the given text.
 */
export function buildQrMatrix(text: string): { size: number; modules: Uint8Array } {
  const clean = text.trim()
  if (!clean) {
    throw new Error('QR payload must be a non-empty string')
  }

  const bytes = new TextEncoder().encode(clean)
  const spec = selectSpec(bytes.length)
  const size = spec.size
  const codewords = encodeCodewords(bytes, spec)

  const base = new Uint8Array(size * size)
  const isFunc = new Uint8Array(size * size)

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return
    const idx = r * size + c
    base[idx] = dark ? 1 : 0
    isFunc[idx] = 1
  }

  // Finder patterns + 1px white separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr
        const c = left + dc
        if (r < 0 || r >= size || c < 0 || c >= size) continue
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
        setFunc(r, c, inOuter && (onBorder || inCenter))
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  // Alignment patterns (skipping overlaps with finder patterns)
  for (const rCenter of spec.alignments) {
    for (const cCenter of spec.alignments) {
      const overlapsFinder =
        (rCenter <= 8 && cCenter <= 8)
        || (rCenter <= 8 && cCenter >= size - 9)
        || (rCenter >= size - 9 && cCenter <= 8)
      if (overlapsFinder) continue
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc))
          setFunc(rCenter + dr, cCenter + dc, dist !== 1)
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setFunc(6, i, i % 2 === 0)
    setFunc(i, 6, i % 2 === 0)
  }

  // Dark module
  setFunc(size - 8, 8, true)

  // Reserve format info cells (written after mask selection)
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunc(8, i, false)
      setFunc(i, 8, false)
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFunc(8, size - 1 - i, false)
  }
  for (let i = 0; i < 7; i += 1) {
    setFunc(size - 1 - i, 8, false)
  }

  // Version info (Versions >= 7)
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version)
    for (let i = 0; i < 18; i += 1) {
      const bit = ((vBits >>> i) & 1) === 1
      const a = Math.floor(i / 3)
      const b = size - 11 + (i % 3)
      setFunc(a, b, bit)
      setFunc(b, a, bit)
    }
  }

  // Place data bits in zigzag column pairs
  let bitIdx = 0
  const totalBits = codewords.length * 8
  let upward = true
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step
      for (let dc = 0; dc < 2; dc += 1) {
        const c = rightCol - dc
        const idx = r * size + c
        if (isFunc[idx] === 1) continue
        let dark = 0
        if (bitIdx < totalBits) {
          const cw = codewords[bitIdx >>> 3]!
          dark = (cw >>> (7 - (bitIdx & 7))) & 1
          bitIdx += 1
        }
        base[idx] = dark
      }
    }
    upward = !upward
  }

  // Evaluate all 8 standard masks and pick the lowest penalty
  let bestMask = 0
  let bestPenalty = Number.POSITIVE_INFINITY
  let bestGrid = base

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = new Uint8Array(base)
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        const idx = r * size + c
        if (isFunc[idx] === 0 && maskBit(mask, r, c)) {
          candidate[idx] = candidate[idx] === 1 ? 0 : 1
        }
      }
    }

    // Write 15-bit format information
    const fmt = computeFormatBitsM(mask)
    const fmtBit = (i: number) => ((fmt >>> i) & 1)
    // Around top-left finder
    for (let i = 0; i <= 5; i += 1) candidate[8 * size + i] = fmtBit(14 - i)
    candidate[8 * size + 7] = fmtBit(8)
    candidate[8 * size + 8] = fmtBit(7)
    candidate[7 * size + 8] = fmtBit(6)
    for (let i = 0; i <= 5; i += 1) candidate[(5 - i) * size + 8] = fmtBit(5 - i)
    // Along bottom-left & top-right finders
    for (let i = 0; i < 7; i += 1) candidate[(size - 1 - i) * size + 8] = fmtBit(14 - i)
    for (let i = 0; i < 8; i += 1) candidate[8 * size + (size - 8 + i)] = fmtBit(7 - i)

    const pen = evaluatePenalty(candidate, size)
    if (pen < bestPenalty) {
      bestPenalty = pen
      bestMask = mask
      bestGrid = candidate
    }
  }

  void bestMask
  return { size, modules: bestGrid }
}

/**
 * Generates a crisp standalone SVG string for a QR code — 100% local, zero external calls.
 */
export async function generateLocalQrSvg(
  payload: string,
  options: LocalQrSvgOptions = {},
): Promise<string> {
  const { size, modules } = buildQrMatrix(payload)
  const margin = Math.max(0, Math.floor(options.margin ?? 2))
  const darkColor = options.darkColor ?? '#064e3b'
  const lightColor = options.lightColor ?? '#ffffff'
  const viewSize = size + margin * 2

  const segments: string[] = []
  for (let r = 0; r < size; r += 1) {
    let c = 0
    while (c < size) {
      if (modules[r * size + c] === 1) {
        const start = c
        while (c < size && modules[r * size + c] === 1) c += 1
        const runLen = c - start
        segments.push(`M${start + margin} ${r + margin}h${runLen}v1h-${runLen}z`)
      } else {
        c += 1
      }
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges" role="img" aria-label="QR Code">`,
    `<rect width="${viewSize}" height="${viewSize}" fill="${lightColor}"/>`,
    `<path fill="${darkColor}" d="${segments.join('')}"/>`,
    `</svg>`,
  ].join('')
}
