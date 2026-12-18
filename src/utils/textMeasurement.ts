import { DesignPreset } from '../types';
import { DOT_HEIGHT_RATIO } from './letterAssetHelper';

export interface AssetInkCropBox {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  naturalWidth: number;
  naturalHeight: number;
  aspectRatio: number;
}

export interface FontTextInkMetrics {
  inkWidthPx: number;
  inkHeightPx: number;
  centerOffsetX: number;
  centerOffsetY: number;
  leftPx: number;
  rightPx: number;
  topPx: number;
  bottomPx: number;
  calibratedFontSizePx: number;
}

// In-memory cache for asset image aspect ratios and tight inked crop boxes
const assetAspectRatioCache = new Map<string, number>();
const assetInkCropCache = new Map<string, AssetInkCropBox>();
const fontInkMetricsCache = new Map<string, FontTextInkMetrics>();

if (typeof document !== 'undefined' && 'fonts' in document && document.fonts) {
  try {
    document.fonts.addEventListener('loadingdone', () => {
      fontInkMetricsCache.clear();
    });
  } catch (_) {}
}

export function clearFontInkMetricsCache() {
  fontInkMetricsCache.clear();
}

export function getCachedAssetAspectRatio(url: string): number | null {
  if (!url) return null;
  if (assetInkCropCache.has(url)) {
    return assetInkCropCache.get(url)!.aspectRatio;
  }
  if (assetAspectRatioCache.has(url)) {
    return assetAspectRatioCache.get(url)!;
  }
  if (typeof document !== 'undefined') {
    if (url.startsWith('data:image/svg+xml')) {
      const match = url.match(/viewBox=["']0 0 ([\d.]+) ([\d.]+)["']/);
      if (match) {
        const svgW = parseFloat(match[1]);
        const svgH = parseFloat(match[2]);
        if (svgW && svgH) {
          const ratio = svgW / svgH;
          assetAspectRatioCache.set(url, ratio);
          return ratio;
        }
      }
    }
  }
  return null;
}

export function registerAssetAspectRatio(url: string, ratio: number) {
  if (url && ratio > 0) {
    assetAspectRatioCache.set(url, ratio);
  }
}

let assetScanCanvas: HTMLCanvasElement | null = null;
function getAssetScanCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!assetScanCanvas) {
    assetScanCanvas = document.createElement('canvas');
  }
  return assetScanCanvas;
}

/**
 * Inspects a loaded asset image (PNG/SVG/WebP) once and caches its exact tight
 * inked pixel bounding box so transparent margins never shrink printed inches.
 */
export function getAssetInkCropBox(
  url: string,
  img?: HTMLImageElement | null
): AssetInkCropBox | null {
  if (!url) return null;
  if (assetInkCropCache.has(url)) {
    return assetInkCropCache.get(url)!;
  }
  if (!img || !img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    return null;
  }

  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  const fallback: AssetInkCropBox = {
    sx: 0,
    sy: 0,
    sw: natW,
    sh: natH,
    naturalWidth: natW,
    naturalHeight: natH,
    aspectRatio: natW / natH,
  };

  const scanCanvas = getAssetScanCanvas();
  if (!scanCanvas) {
    assetInkCropCache.set(url, fallback);
    registerAssetAspectRatio(url, fallback.aspectRatio);
    return fallback;
  }

  const maxScanDim = 480;
  const scale = Math.min(1, maxScanDim / Math.max(natW, natH));
  const scanW = Math.max(2, Math.round(natW * scale));
  const scanH = Math.max(2, Math.round(natH * scale));

  scanCanvas.width = scanW;
  scanCanvas.height = scanH;
  const ctx = scanCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    assetInkCropCache.set(url, fallback);
    registerAssetAspectRatio(url, fallback.aspectRatio);
    return fallback;
  }

  try {
    ctx.clearRect(0, 0, scanW, scanH);
    ctx.drawImage(img, 0, 0, scanW, scanH);
    const data = ctx.getImageData(0, 0, scanW, scanH).data;

    let minX = scanW;
    let maxX = -1;
    let minY = scanH;
    let maxY = -1;

    for (let y = 0; y < scanH; y++) {
      for (let x = 0; x < scanW; x++) {
        if (data[(y * scanW + x) * 4 + 3] > 6) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < minX || maxY < minY) {
      assetInkCropCache.set(url, fallback);
      registerAssetAspectRatio(url, fallback.aspectRatio);
      return fallback;
    }

    const invScaleX = natW / scanW;
    const invScaleY = natH / scanH;
    let sx = minX <= 1 ? 0 : Math.max(0, Math.floor(minX * invScaleX));
    let sy = minY <= 1 ? 0 : Math.max(0, Math.floor(minY * invScaleY));
    let ex = maxX >= scanW - 2 ? natW : Math.min(natW, Math.ceil((maxX + 1) * invScaleX));
    let ey = maxY >= scanH - 2 ? natH : Math.min(natH, Math.ceil((maxY + 1) * invScaleY));

    let sw = Math.max(1, ex - sx);
    let sh = Math.max(1, ey - sy);

    // Avoid blowing up short horizontal punctuation marks (e.g. '-', '_') to full cap height
    if (sh < natH * 0.22) {
      sy = 0;
      sh = natH;
    }

    // If already tight edge-to-edge (>98.5% coverage), keep exact native bounds
    if (sx <= 2 && sy <= 2 && sw >= natW - 4 && sh >= natH - 4) {
      sx = 0;
      sy = 0;
      sw = natW;
      sh = natH;
    }

    const result: AssetInkCropBox = {
      sx,
      sy,
      sw,
      sh,
      naturalWidth: natW,
      naturalHeight: natH,
      aspectRatio: sw / sh,
    };
    assetInkCropCache.set(url, result);
    registerAssetAspectRatio(url, result.aspectRatio);
    return result;
  } catch (_) {
    assetInkCropCache.set(url, fallback);
    registerAssetAspectRatio(url, fallback.aspectRatio);
    return fallback;
  }
}

/**
 * Preloads asset images to register their exact inked naturalWidth / naturalHeight
 */
export function preloadAssetImage(url: string) {
  if (!url || typeof Image === 'undefined' || assetInkCropCache.has(url)) return;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      getAssetInkCropBox(url, img);
    }
  };
  img.src = url;
}

let fontInkCanvas: HTMLCanvasElement | null = null;
function getFontInkCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!fontInkCanvas) {
    fontInkCanvas = document.createElement('canvas');
  }
  return fontInkCanvas;
}

interface RawInkScan {
  leftPx: number;
  rightPx: number;
  topPx: number;
  bottomPx: number;
  widthPx: number;
  heightPx: number;
  centerOffsetX: number;
  centerOffsetY: number;
}

function scanTextInkAtFontSize(params: {
  text: string;
  fontWeight: string;
  fontFamily: string;
  fallbackFonts: string;
  fontSizePx: number;
  letterGapPx: number;
  strokeWidthPx: number;
}): RawInkScan {
  const { text, fontWeight, fontFamily, fallbackFonts, fontSizePx, letterGapPx, strokeWidthPx } = params;
  const canvas = getFontInkCanvas();
  if (!canvas || fontSizePx <= 0 || !text) {
    const estW = Math.max(1, (text?.length || 1) * fontSizePx * 0.52);
    const estH = Math.max(1, fontSizePx * 0.72);
    return {
      leftPx: estW / 2,
      rightPx: estW / 2,
      topPx: estH / 2,
      bottomPx: estH / 2,
      widthPx: estW,
      heightPx: estH,
      centerOffsetX: 0,
      centerOffsetY: 0,
    };
  }

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    const estW = Math.max(1, text.length * fontSizePx * 0.52);
    const estH = Math.max(1, fontSizePx * 0.72);
    return {
      leftPx: estW / 2,
      rightPx: estW / 2,
      topPx: estH / 2,
      bottomPx: estH / 2,
      widthPx: estW,
      heightPx: estH,
      centerOffsetX: 0,
      centerOffsetY: 0,
    };
  }

  ctx.font = `${fontWeight} ${fontSizePx}px "${fontFamily}", ${fallbackFonts}`;
  if ('letterSpacing' in ctx) {
    (ctx as any).letterSpacing = `${letterGapPx}px`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const m = ctx.measureText(text);
  const estAdvW = Math.max(
    m.width || fontSizePx * 0.5,
    (m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || 0)
  );
  const strokePad = strokeWidthPx > 0 ? strokeWidthPx * 2.2 : 0;
  const cw = Math.max(32, Math.min(2400, Math.ceil(estAdvW + fontSizePx * 1.1 + strokePad * 2 + 16)));
  const ch = Math.max(32, Math.min(900, Math.ceil(fontSizePx * 2.1 + strokePad * 2 + 16)));

  canvas.width = cw;
  canvas.height = ch;

  // Resizing canvas clears context state; re-apply font properties cleanly
  ctx.clearRect(0, 0, cw, ch);
  ctx.font = `${fontWeight} ${fontSizePx}px "${fontFamily}", ${fallbackFonts}`;
  if ('letterSpacing' in ctx) {
    (ctx as any).letterSpacing = `${letterGapPx}px`;
  }
  if ('textRendering' in ctx) {
    (ctx as any).textRendering = 'geometricPrecision';
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const anchorX = cw / 2;
  const anchorY = ch / 2;

  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, anchorX, anchorY);

  if (strokeWidthPx > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = strokeWidthPx * 2;
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 2;
    ctx.strokeText(text, anchorX, anchorY);
    ctx.restore();
  }

  const data = ctx.getImageData(0, 0, cw, ch).data;
  let minX = cw;
  let maxX = -1;
  let minY = ch;
  let maxY = -1;

  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (data[(y * cw + x) * 4 + 3] > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    const advW = Math.max(1, m.width || fontSizePx * 0.45);
    const estH = Math.max(1, fontSizePx * 0.72);
    return {
      leftPx: advW / 2,
      rightPx: advW / 2,
      topPx: estH / 2,
      bottomPx: estH / 2,
      widthPx: advW,
      heightPx: estH,
      centerOffsetX: 0,
      centerOffsetY: 0,
    };
  }

  const leftEdge = minX;
  const rightEdge = maxX + 1;
  const topEdge = minY;
  const bottomEdge = maxY + 1;

  return {
    leftPx: Math.max(1, anchorX - leftEdge),
    rightPx: Math.max(1, rightEdge - anchorX),
    topPx: Math.max(1, anchorY - topEdge),
    bottomPx: Math.max(1, bottomEdge - anchorY),
    widthPx: Math.max(1, rightEdge - leftEdge),
    heightPx: Math.max(1, bottomEdge - topEdge),
    centerOffsetX: (leftEdge + rightEdge) / 2 - anchorX,
    centerOffsetY: (topEdge + bottomEdge) / 2 - anchorY,
  };
}

/**
 * Calibrates vector font rendering & measurement so 1 website inch equals
 * 1 real physical inked inch (fill + outer stroke) at any DPI/scale.
 */
export function measureCalibratedFontInkMetrics(params: {
  text: string;
  fontWeight: string;
  fontFamily: string;
  fallbackFonts: string;
  targetHeightPx: number;
  letterGapPx: number;
  strokeWidthPx: number;
  heightCalibrationText?: string;
}): FontTextInkMetrics {
  const {
    text,
    fontWeight,
    fontFamily,
    fallbackFonts,
    targetHeightPx,
    letterGapPx,
    strokeWidthPx,
    heightCalibrationText,
  } = params;

  const safeTargetH = Math.max(1, targetHeightPx);
  const sampleHStr = heightCalibrationText || text;
  const strokeNorm = (strokeWidthPx / safeTargetH).toFixed(4);
  const gapNorm = (letterGapPx / safeTargetH).toFixed(4);
  const cacheKey = `${text}|${sampleHStr}|${fontWeight}|${fontFamily}|${gapNorm}|${strokeNorm}`;

  const cached = fontInkMetricsCache.get(cacheKey);
  if (cached) {
    const scaleFactor = safeTargetH / Math.max(1, cached.inkHeightPx);
    return {
      inkWidthPx: cached.inkWidthPx * scaleFactor,
      inkHeightPx: cached.inkHeightPx * scaleFactor,
      centerOffsetX: cached.centerOffsetX * scaleFactor,
      centerOffsetY: cached.centerOffsetY * scaleFactor,
      leftPx: cached.leftPx * scaleFactor,
      rightPx: cached.rightPx * scaleFactor,
      topPx: cached.topPx * scaleFactor,
      bottomPx: cached.bottomPx * scaleFactor,
      calibratedFontSizePx: cached.calibratedFontSizePx * scaleFactor,
    };
  }

  // Run fast pixel calibration at normalized reference height (180 px)
  const refTargetH = 180;
  const refStroke = strokeWidthPx * (refTargetH / safeTargetH);
  const refGap = letterGapPx * (refTargetH / safeTargetH);

  // Step 1: find inked cap/glyph height ratio at fontSize = refTargetH
  const pass1H = scanTextInkAtFontSize({
    text: sampleHStr,
    fontWeight,
    fontFamily,
    fallbackFonts,
    fontSizePx: refTargetH,
    letterGapPx: refGap,
    strokeWidthPx: refStroke,
  });

  // Compute exact calibrated fontSize compensating for Em-square headroom + stroke
  const bodyRatio = Math.max(
    0.35,
    Math.min(1.25, (pass1H.heightPx - refStroke * 2) / refTargetH)
  );
  const innerTargetH = Math.max(refTargetH * 0.25, refTargetH - refStroke * 2);
  let calFontSize = innerTargetH / bodyRatio;

  // Step 2: refine once if outer stroke changed ratio slightly
  const pass2H = scanTextInkAtFontSize({
    text: sampleHStr,
    fontWeight,
    fontFamily,
    fallbackFonts,
    fontSizePx: calFontSize,
    letterGapPx: refGap,
    strokeWidthPx: refStroke,
  });
  if (Math.abs(pass2H.heightPx - refTargetH) > 1.5 && pass2H.heightPx > 1) {
    calFontSize = Math.max(12, calFontSize * (refTargetH / pass2H.heightPx));
  }

  const finalScan =
    sampleHStr === text && Math.abs(pass2H.heightPx - refTargetH) <= 1.5
      ? pass2H
      : scanTextInkAtFontSize({
          text,
          fontWeight,
          fontFamily,
          fallbackFonts,
          fontSizePx: calFontSize,
          letterGapPx: refGap,
          strokeWidthPx: refStroke,
        });

  const normalizedEntry: FontTextInkMetrics = {
    inkWidthPx: finalScan.widthPx,
    inkHeightPx: finalScan.heightPx,
    centerOffsetX: finalScan.centerOffsetX,
    centerOffsetY: finalScan.centerOffsetY,
    leftPx: finalScan.leftPx,
    rightPx: finalScan.rightPx,
    topPx: finalScan.topPx,
    bottomPx: finalScan.bottomPx,
    calibratedFontSizePx: calFontSize,
  };

  fontInkMetricsCache.set(cacheKey, normalizedEntry);

  const outScale = safeTargetH / refTargetH;
  return {
    inkWidthPx: normalizedEntry.inkWidthPx * outScale,
    inkHeightPx: normalizedEntry.inkHeightPx * outScale,
    centerOffsetX: normalizedEntry.centerOffsetX * outScale,
    centerOffsetY: normalizedEntry.centerOffsetY * outScale,
    leftPx: normalizedEntry.leftPx * outScale,
    rightPx: normalizedEntry.rightPx * outScale,
    topPx: normalizedEntry.topPx * outScale,
    bottomPx: normalizedEntry.bottomPx * outScale,
    calibratedFontSizePx: normalizedEntry.calibratedFontSizePx * outScale,
  };
}

// Tokenize customer names into character tokens including multi-char tokens like "A'" or "K'"
export function tokenizeNameCharacters(text: string): string[] {
  const upper = text.toUpperCase();
  const tokens: string[] = [];
  let i = 0;
  while (i < upper.length) {
    if (
      (upper[i] === 'A' || upper[i] === 'K') &&
      (upper[i + 1] === "'" || upper[i + 1] === '’' || upper[i + 1] === '`')
    ) {
      const tok = upper[i] === 'A' ? "A'" : "K'";
      tokens.push(tok);
      i += 2;
      continue;
    }
    tokens.push(upper[i]);
    i++;
  }
  return tokens;
}

export function isPresetCurved(preset: DesignPreset | null | undefined): boolean {
  if (!preset) return false;
  return Boolean(preset.curvedTextArch || preset.enableArcPath || preset.textEffect === 'arc');
}

export interface CurvedGlyphPlacement {
  token: string;
  cx: number;
  cy: number;
  angleRad: number;
  charWidthPx: number;
}

export interface CurvedTextLayout {
  boxWidthPx: number;
  boxHeightPx: number;
  glyphs: CurvedGlyphPlacement[];
  radiusPx: number;
  arcRad: number;
  glyphHeightPx: number;
}

export interface CurvedGlyphExtent {
  leftPx: number;
  rightPx: number;
  topPx: number;
  bottomPx: number;
  inkCenterOffsetX?: number;
  inkCenterOffsetY?: number;
}

/**
 * Computes exact tight outer bounding box for curved/arched text by rotating all
 * 4 corners of every glyph (including stroke miter overhang) along the arch.
 * Shared identically by both measurement and canvas rendering so curved artwork
 * never overflows or clips its bounding box.
 */
export function computeCurvedTextLayout(params: {
  tokens: string[];
  charWidthsPx: number[];
  glyphExtentsPx?: CurvedGlyphExtent[];
  letterGapPx: number;
  glyphHeightPx: number;
  arcDegrees: number;
  strokeWidthPx: number;
  padPx?: number;
}): CurvedTextLayout {
  const {
    tokens,
    charWidthsPx,
    glyphExtentsPx,
    letterGapPx,
    glyphHeightPx,
    arcDegrees,
    strokeWidthPx,
    padPx = 2,
  } = params;

  const count = tokens.length;
  const arcRad = (Math.max(10, Math.min(60, arcDegrees)) * Math.PI) / 180;

  let accumW = 0;
  const midpoints: number[] = [];
  for (let i = 0; i < count; i++) {
    const cW = charWidthsPx[i] || 0;
    midpoints.push(accumW + cW / 2);
    accumW += cW + (i < count - 1 ? letterGapPx : 0);
  }
  const totalArcLen = Math.max(1, accumW);

  const halfChord = totalArcLen / (2 * Math.sin(arcRad / 2) || 0.2);
  const radiusPx = Math.max(totalArcLen * 0.72, halfChord);

  // When exact pixel-scanned glyphExtentsPx are passed, stroke overhang is already measured in extents
  const strokeMarginPx = glyphExtentsPx
    ? padPx
    : strokeWidthPx > 0
    ? strokeWidthPx * 1.35 + padPx
    : padPx;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const rawGlyphs: CurvedGlyphPlacement[] = [];

  for (let i = 0; i < count; i++) {
    const progress = count > 1 ? midpoints[i] / totalArcLen : 0.5;
    const angleRad = count > 1 ? -arcRad / 2 + progress * arcRad : 0;

    // Position relative to arc circle center (0, 0)
    const cx = radiusPx * Math.sin(angleRad);
    const cy = -radiusPx * Math.cos(angleRad);

    rawGlyphs.push({
      token: tokens[i],
      cx,
      cy,
      angleRad,
      charWidthPx: charWidthsPx[i] || 0,
    });

    if (tokens[i] === ' ') continue;

    const ext = glyphExtentsPx?.[i];
    const halfWLeft = (ext ? ext.leftPx : (charWidthsPx[i] || 0) / 2) + strokeMarginPx;
    const halfWRight = (ext ? ext.rightPx : (charWidthsPx[i] || 0) / 2) + strokeMarginPx;
    const halfTop = (ext ? ext.topPx : glyphHeightPx / 2) + strokeMarginPx;
    const halfBot = (ext ? ext.bottomPx : glyphHeightPx / 2) + strokeMarginPx;

    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);

    const corners: [number, number][] = [
      [-halfWLeft, -halfTop],
      [halfWRight, -halfTop],
      [halfWRight, halfBot],
      [-halfWLeft, halfBot],
    ];

    for (const [lx, ly] of corners) {
      const rx = cx + lx * cosA - ly * sinA;
      const ry = cy + lx * sinA + ly * cosA;
      if (rx < minX) minX = rx;
      if (rx > maxX) maxX = rx;
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -totalArcLen / 2;
    maxX = totalArcLen / 2;
    minY = -radiusPx - glyphHeightPx / 2;
    maxY = -radiusPx + glyphHeightPx / 2;
  }

  const offsetX = -minX;
  const offsetY = -minY;

  const glyphs = rawGlyphs.map((g) => ({
    ...g,
    cx: g.cx + offsetX,
    cy: g.cy + offsetY,
  }));

  return {
    boxWidthPx: Math.max(1, maxX - minX),
    boxHeightPx: Math.max(1, maxY - minY),
    glyphs,
    radiusPx,
    arcRad,
    glyphHeightPx,
  };
}

/**
 * Helper to resolve default width ratio for a letter asset token
 */
export function getDefaultLetterRatio(token: string): number {
  if (token === 'I' || token === "'" || token === '.' || token === '-') return 0.18;
  if (token === 'W' || token === 'M') return 0.52;
  if (token === "A'" || token === "K'") return 0.58;
  if (token === 'J' || token === 'L') return 0.30;
  return 0.35;
}

/**
 * Calculates exact-fit tight bounding box dimensions (width and height in inches)
 * for names and numbers so 1 website inch matches 1 real physical inch at 300 DPI.
 */
export function calculateTightTextDimensions(
  text: string,
  itemType: 'name' | 'number',
  preset: DesignPreset | null | undefined,
  heightInches: number
): { widthInches: number; heightInches: number } {
  if (!text) return { widthInches: 1.0, heightInches };

  const cleanText = text.trim();
  if (!cleanText) return { widthInches: 1.0, heightInches };

  const scaleDpi = 300; // High precision measurement resolution
  const hPx = heightInches * scaleDpi;

  if (typeof document !== 'undefined') {
    if (itemType === 'name') {
      const fontName = preset?.fontFamily || 'Oswald';
      const letterAssets = preset?.letterAssets || {};
      const chars = tokenizeNameCharacters(cleanText);
      const hasLetterAssets = chars.some((c) => c !== ' ' && Boolean(letterAssets[c]));

      const userSpacing = typeof preset?.letterSpacing === 'number' ? preset.letterSpacing : 3;
      const letterGapPx = Math.max(2, userSpacing * (scaleDpi / 30));
      const isCurved = isPresetCurved(preset);
      const arcDeg =
        typeof preset?.arcCurvature === 'number'
          ? preset.arcCurvature
          : typeof preset?.arcAmount === 'number'
          ? preset.arcAmount
          : 24;

      if (hasLetterAssets) {
        const spaceWidthPx = hPx * 0.22;
        const charWidthsPx: number[] = [];

        chars.forEach((c) => {
          if (c === ' ') {
            charWidthsPx.push(spaceWidthPx);
          } else {
            const url = letterAssets[c];
            const effectiveCharHPx = c === '.' && url ? hPx * DOT_HEIGHT_RATIO : hPx;
            if (url) preloadAssetImage(url);
            const cachedRatio = url ? getCachedAssetAspectRatio(url) : null;
            if (cachedRatio) {
              charWidthsPx.push(effectiveCharHPx * cachedRatio);
            } else if (url && url.startsWith('data:image/svg+xml')) {
              const match = url.match(/viewBox=["']0 0 ([\d.]+) ([\d.]+)["']/);
              if (match) {
                const svgW = parseFloat(match[1]);
                const svgH = parseFloat(match[2]);
                if (svgW && svgH) {
                  const ratio = svgW / svgH;
                  registerAssetAspectRatio(url, ratio);
                  charWidthsPx.push(effectiveCharHPx * ratio);
                  return;
                }
              }
              charWidthsPx.push(hPx * getDefaultLetterRatio(c));
            } else {
              charWidthsPx.push(hPx * getDefaultLetterRatio(c));
            }
          }
        });

        if (isCurved && chars.length > 1) {
          const layout = computeCurvedTextLayout({
            tokens: chars,
            charWidthsPx,
            letterGapPx,
            glyphHeightPx: hPx,
            arcDegrees: arcDeg,
            strokeWidthPx: 0,
            padPx: 0.02 * scaleDpi,
          });
          return {
            widthInches: parseFloat(Math.max(0.5, layout.boxWidthPx / scaleDpi).toFixed(2)),
            heightInches: parseFloat(Math.max(heightInches, layout.boxHeightPx / scaleDpi).toFixed(2)),
          };
        }

        let totalWPx = 0;
        charWidthsPx.forEach((w, i) => {
          totalWPx += w;
          if (i < charWidthsPx.length - 1 && chars[i] !== ' ' && chars[i + 1] !== ' ') {
            totalWPx += letterGapPx;
          } else if (i < charWidthsPx.length - 1 && (chars[i] === ' ' || chars[i + 1] === ' ')) {
            totalWPx += letterGapPx * 0.25;
          }
        });
        const finalWInches = Math.max(0.25, totalWPx / scaleDpi);
        return { widthInches: parseFloat(finalWInches.toFixed(2)), heightInches };
      } else {
        const rawStrokeWidth = typeof preset?.strokeWidth === 'number' ? preset.strokeWidth : 0;
        const strokeWidthPx = rawStrokeWidth > 0 ? rawStrokeWidth * (scaleDpi / 30) : 0;
        const fallbackFonts = '"Oswald", "Bebas Neue", "Anton", sans-serif';

        if (isCurved && cleanText.length > 1) {
          const rawChars = cleanText.split('');
          const capCal = measureCalibratedFontInkMetrics({
            text: 'H',
            fontWeight: '700',
            fontFamily: fontName,
            fallbackFonts,
            targetHeightPx: hPx,
            letterGapPx: 0,
            strokeWidthPx,
            heightCalibrationText: 'H',
          });

          const charWidthsPx: number[] = [];
          const glyphExtentsPx: CurvedGlyphExtent[] = [];

          rawChars.forEach((ch) => {
            if (ch === ' ') {
              const spW = hPx * 0.28;
              charWidthsPx.push(spW);
              glyphExtentsPx.push({
                leftPx: spW / 2,
                rightPx: spW / 2,
                topPx: hPx * 0.5,
                bottomPx: hPx * 0.5,
              });
              return;
            }
            const gInk = scanTextInkAtFontSize({
              text: ch,
              fontWeight: '700',
              fontFamily: fontName,
              fallbackFonts,
              fontSizePx: capCal.calibratedFontSizePx,
              letterGapPx: 0,
              strokeWidthPx,
            });
            charWidthsPx.push(gInk.widthPx);
            glyphExtentsPx.push({
              leftPx: gInk.widthPx / 2,
              rightPx: gInk.widthPx / 2,
              topPx: gInk.heightPx / 2,
              bottomPx: gInk.heightPx / 2,
              inkCenterOffsetX: gInk.centerOffsetX,
              inkCenterOffsetY: gInk.centerOffsetY,
            });
          });

          const layout = computeCurvedTextLayout({
            tokens: rawChars,
            charWidthsPx,
            glyphExtentsPx,
            letterGapPx,
            glyphHeightPx: hPx,
            arcDegrees: arcDeg,
            strokeWidthPx,
            padPx: 0.02 * scaleDpi,
          });

          return {
            widthInches: parseFloat(Math.max(0.5, layout.boxWidthPx / scaleDpi).toFixed(2)),
            heightInches: parseFloat(Math.max(heightInches, layout.boxHeightPx / scaleDpi).toFixed(2)),
          };
        }

        const inkMetrics = measureCalibratedFontInkMetrics({
          text: cleanText,
          fontWeight: '700',
          fontFamily: fontName,
          fallbackFonts,
          targetHeightPx: hPx,
          letterGapPx,
          strokeWidthPx,
        });

        const widthInches = Math.max(0.25, inkMetrics.inkWidthPx / scaleDpi);
        return { widthInches: parseFloat(widthInches.toFixed(2)), heightInches };
      }
    } else {
      // Number item measurement
      const style = preset?.numberStyle || {};
      const numberAssets = preset?.numberAssets;
      const digits = cleanText.replace(/[^0-9]/g, '').split('');

      const hasCustomAssets =
        numberAssets && digits.length > 0 && digits.every((d) => Boolean(numberAssets[d]));

      if (hasCustomAssets) {
        let totalWPx = 0;
        const gapPx = digits.length > 1 ? 0.03 * hPx : 0;

        digits.forEach((d, idx) => {
          const url = numberAssets[d];
          if (url) preloadAssetImage(url);
          const cachedRatio = url ? getCachedAssetAspectRatio(url) : null;
          let digitW = 0;

          if (cachedRatio) {
            digitW = hPx * cachedRatio;
          } else if (url && url.startsWith('data:image/svg+xml')) {
            const match = url.match(/viewBox=["']0 0 ([\d.]+) ([\d.]+)["']/);
            if (match) {
              const svgW = parseFloat(match[1]);
              const svgH = parseFloat(match[2]);
              if (svgW && svgH) {
                const ratio = svgW / svgH;
                registerAssetAspectRatio(url, ratio);
                digitW = hPx * ratio;
              }
            }
          }

          if (!digitW) {
            const defaultRatio = d === '1' ? 0.25 : d === '4' ? 0.44 : 0.38;
            digitW = hPx * defaultRatio;
          }

          totalWPx += digitW;
          if (idx < digits.length - 1) {
            totalWPx += gapPx;
          }
        });
        const widthInches = Math.max(0.5, totalWPx / scaleDpi);
        return { widthInches: parseFloat(widthInches.toFixed(2)), heightInches };
      } else {
        const fontName = (style as any)?.fontFamily || preset?.fontFamily || 'Oswald';
        const numStrokeVal =
          typeof (style as any)?.strokeWidth === 'number'
            ? (style as any).strokeWidth
            : (preset as any)?.strokeWidth;
        const strokeWidthPx =
          typeof numStrokeVal === 'number' && numStrokeVal > 0
            ? numStrokeVal * (scaleDpi / 30)
            : 0;

        const inkMetrics = measureCalibratedFontInkMetrics({
          text: cleanText,
          fontWeight: '900',
          fontFamily: fontName,
          fallbackFonts: '"Bebas Neue", "Anton", sans-serif',
          targetHeightPx: hPx,
          letterGapPx: 0,
          strokeWidthPx,
        });

        const widthInches = Math.max(0.5, inkMetrics.inkWidthPx / scaleDpi);
        return { widthInches: parseFloat(widthInches.toFixed(2)), heightInches };
      }
    }
  }

  // Fallback estimation (Node / SSR)
  if (itemType === 'number') {
    const digits = cleanText.replace(/[^0-9]/g, '').split('');
    let totalRatio = 0;
    digits.forEach((d) => {
      totalRatio += d === '1' ? 0.25 : d === '4' ? 0.44 : 0.38;
    });
    const gap = digits.length > 1 ? (digits.length - 1) * 0.03 : 0;
    const estWidth = Math.max(0.5, heightInches * (totalRatio + gap));
    return { widthInches: parseFloat(estWidth.toFixed(2)), heightInches };
  } else {
    const chars = tokenizeNameCharacters(cleanText);
    let totalRatio = 0;
    chars.forEach((c) => {
      if (c === ' ') totalRatio += 0.2;
      else totalRatio += getDefaultLetterRatio(c);
    });
    const estWidth = Math.max(0.4, heightInches * totalRatio);
    if (isPresetCurved(preset) && chars.length > 1) {
      const arcDeg =
        typeof preset?.arcCurvature === 'number'
          ? preset.arcCurvature
          : typeof preset?.arcAmount === 'number'
          ? preset.arcAmount
          : 24;
      const layout = computeCurvedTextLayout({
        tokens: chars,
        charWidthsPx: chars.map((c) => (c === ' ' ? heightInches * 60 : heightInches * 300 * getDefaultLetterRatio(c))),
        letterGapPx: Math.max(2, (preset?.letterSpacing ?? 3) * (300 / 30)),
        glyphHeightPx: heightInches * 300,
        arcDegrees: arcDeg,
        strokeWidthPx: (preset?.strokeWidth || 0) * 10,
        padPx: 6,
      });
      return {
        widthInches: parseFloat((layout.boxWidthPx / 300).toFixed(2)),
        heightInches: parseFloat((layout.boxHeightPx / 300).toFixed(2)),
      };
    }
    return { widthInches: parseFloat(estWidth.toFixed(2)), heightInches };
  }
}

export { scanTextInkAtFontSize };
