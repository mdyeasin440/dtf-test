import { CanvasItem, LayoutSettings } from '../types';
import {
  computeCurvedTextLayout,
  CurvedGlyphExtent,
  getAssetInkCropBox,
  getCachedAssetAspectRatio,
  getDefaultLetterRatio,
  isPresetCurved,
  measureCalibratedFontInkMetrics,
  registerAssetAspectRatio,
  scanTextInkAtFontSize,
  tokenizeNameCharacters,
} from './textMeasurement';
import { DOT_HEIGHT_RATIO } from './letterAssetHelper';
import { buildRollExportBaseFilename, calculateRollCostTk } from './pricing';

export { tokenizeNameCharacters };

export function renderItemToCanvas(
  ctx: CanvasRenderingContext2D,
  item: CanvasItem,
  scale: number, // pixels per inch
  options: {
    showCutLines?: boolean;
    cutLineColor?: string;
    isSelected?: boolean;
    hasCollision?: boolean;
    hoveredHandle?: string | null;
    screenZoomMode?: boolean;
  } = {}
) {
  const { preset } = item;
  const rotationDeg = item.rotation || 0;
  const screenZoomMode = Boolean(options.screenZoomMode);

  // Real world dimensions in pixels
  const itemWPx = item.width * scale;
  const itemHPx = item.height * scale;
  const itemXPx = item.x * scale;
  const itemYPx = item.y * scale;

  ctx.save();

  // Translate to center of item for free angle rotation
  const cx = itemXPx + itemWPx / 2;
  const cy = itemYPx + itemHPx / 2;

  ctx.translate(cx, cy);
  if (rotationDeg !== 0) {
    ctx.rotate((rotationDeg * Math.PI) / 180);
  }
  ctx.translate(-itemWPx / 2, -itemHPx / 2);

  // Draw background border / collision box or cut mark box
  if (options.showCutLines) {
    ctx.strokeStyle = options.cutLineColor || '#38bdf8';
    ctx.lineWidth = screenZoomMode
      ? Math.max(1, Math.min(1.6, 0.02 * scale))
      : Math.max(1, 0.02 * scale);
    const dashLen = screenZoomMode
      ? Math.max(3, Math.min(7, 4 * (scale / 20)))
      : 4 * (scale / 20);
    ctx.setLineDash([dashLen, dashLen]);
    ctx.strokeRect(0, 0, itemWPx, itemHPx);
    ctx.setLineDash([]);
  }

  if (options.hasCollision) {
    ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
    ctx.fillRect(0, 0, itemWPx, itemHPx);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = screenZoomMode ? 1.8 : 2;
    ctx.strokeRect(0, 0, itemWPx, itemHPx);
  } else if (options.isSelected) {
    // Adobe Illustrator style bounding box path line
    ctx.strokeStyle = '#06b6d4'; // Illustrator Cyan
    ctx.lineWidth = screenZoomMode
      ? Math.max(1.25, Math.min(2.0, 0.035 * scale))
      : Math.max(1.5, 0.035 * scale);
    ctx.strokeRect(-2, -2, itemWPx + 4, itemHPx + 4);

    // 8 Transform Handles: 4 corners + 4 edge midpoints
    const handleSize = screenZoomMode
      ? Math.max(7, Math.min(10, scale * 0.13))
      : Math.max(7, scale * 0.13);
    const halfH = handleSize / 2;
    const midX = itemWPx / 2;
    const midY = itemHPx / 2;

    const handles: { id: string; x: number; y: number }[] = [
      { id: 'nw', x: -2, y: -2 },
      { id: 'ne', x: itemWPx + 2, y: -2 },
      { id: 'sw', x: -2, y: itemHPx + 2 },
      { id: 'se', x: itemWPx + 2, y: itemHPx + 2 },
      { id: 'n', x: midX, y: -2 },
      { id: 's', x: midX, y: itemHPx + 2 },
      { id: 'w', x: -2, y: midY },
      { id: 'e', x: itemWPx + 2, y: midY },
    ];

    handles.forEach((h) => {
      const isHovered = options.hoveredHandle === h.id;
      ctx.fillStyle = isHovered ? '#ec4899' : '#ffffff';
      ctx.strokeStyle = isHovered ? '#ffffff' : '#06b6d4';
      ctx.lineWidth = 1.5;
      ctx.fillRect(h.x - halfH, h.y - halfH, handleSize, handleSize);
      ctx.strokeRect(h.x - halfH, h.y - halfH, handleSize, handleSize);
    });

    // If edge is hovered, show Illustrator-style "path" tooltip badge
    if (options.hoveredHandle && ['w', 'e', 'n', 's', 'path_w', 'path_e', 'path_n', 'path_s'].includes(options.hoveredHandle)) {
      let badgeX = midX;
      let badgeY = midY;
      if (options.hoveredHandle.includes('w')) {
        badgeX = -2;
        badgeY = midY;
      } else if (options.hoveredHandle.includes('e')) {
        badgeX = itemWPx + 2;
        badgeY = midY;
      } else if (options.hoveredHandle.includes('n')) {
        badgeX = midX;
        badgeY = -2;
      } else if (options.hoveredHandle.includes('s')) {
        badgeX = midX;
        badgeY = itemHPx + 2;
      }

      ctx.save();
      ctx.font = 'bold 9px sans-serif';
      const textMetrics = ctx.measureText('path');
      const pad = 4;
      const bW = textMetrics.width + pad * 2;
      const bH = 13;
      const bX = badgeX + 6;
      const bY = badgeY - bH / 2;

      ctx.fillStyle = 'rgba(236, 72, 153, 0.95)'; // Magenta Illustrator badge
      ctx.beginPath();
      ctx.roundRect(bX, bY, bW, bH, 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.fillText('path', bX + pad, bY + 9.5);
      ctx.restore();
    }
  }

  // Render text content: in interactive screenZoomMode, calibrate glyphs at a fixed
  // 120 px/in reference scale and let the live Canvas transform rasterize true vectors
  // sharply at any zoom (15%–3200%) with instant cache hits.
  if (screenZoomMode) {
    const refScale = 120;
    const drawScaleRatio = scale / refScale;
    const refWPx = item.width * refScale;
    const refHPx = item.height * refScale;
    ctx.save();
    ctx.scale(drawScaleRatio, drawScaleRatio);
    if (item.itemType === 'name') {
      renderNameText(ctx, item.customerName, preset, refWPx, refHPx, refScale, item.letterCapHeightInches);
    } else if (item.itemType === 'number') {
      renderNumberText(ctx, item.number, preset, refWPx, refHPx, refScale);
    }
    ctx.restore();
  } else if (item.itemType === 'name') {
    renderNameText(ctx, item.customerName, preset, itemWPx, itemHPx, scale, item.letterCapHeightInches);
  } else if (item.itemType === 'number') {
    renderNumberText(ctx, item.number, preset, itemWPx, itemHPx, scale);
  }

  // Draw FRONT badge for small chest numbers
  if (item.isChestNumber && options.showCutLines) {
    ctx.save();
    ctx.fillStyle = 'rgba(5, 150, 105, 0.92)';
    const tagH = Math.max(9, Math.min(16, 0.2 * scale));
    const tagW = Math.max(28, Math.min(48, 0.6 * scale));
    const tagY = Math.max(0, itemHPx - tagH);
    if (typeof ctx.roundRect === 'function') {
      ctx.beginPath();
      ctx.roundRect(0, tagY, tagW, tagH, [0, 3, 0, 3]);
      ctx.fill();
    } else {
      ctx.fillRect(0, tagY, tagW, tagH);
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.max(6, Math.floor(tagH * 0.65))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FRONT', tagW / 2, tagY + tagH / 2);
    ctx.restore();
  }

  ctx.restore();
}

function renderNameText(
  ctx: CanvasRenderingContext2D,
  text: string,
  preset: any,
  wPx: number,
  hPx: number,
  scale: number,
  letterCapHeightInches?: number
) {
  if (!text) return;

  const fontName = preset.fontFamily || 'Oswald';
  const textColor = preset.textColor || '#FFFFFF';
  const strokeColor = preset.strokeColor || '#000000';

  // Strict stroke check: only stroke if explicitly defined and > 0
  const hasStroke = typeof preset.strokeWidth === 'number' && preset.strokeWidth > 0;
  const rawStrokeWidth = hasStroke ? preset.strokeWidth : 0;
  const strokeWidthPx = rawStrokeWidth * (scale / 30);

  // Mode A: Dual Mode Check - Stitch Custom A-Z PNG Letter Assets if available
  const letterAssets = preset.letterAssets || {};
  const chars = tokenizeNameCharacters(text);
  const hasLetterAssets = chars.some((c) => c !== ' ' && Boolean(letterAssets[c]));

  const userSpacing = typeof preset.letterSpacing === 'number' ? preset.letterSpacing : 3;
  const letterGapPx = Math.max(2, userSpacing * (scale / 30));

  const isCurved = isPresetCurved(preset);
  const arcDegrees =
    typeof preset.arcCurvature === 'number'
      ? preset.arcCurvature
      : typeof preset.arcAmount === 'number'
      ? preset.arcAmount
      : 24;

  // True cap height for curved text so arch expansion never blows up letter size
  const effectiveCapHeightPx =
    typeof letterCapHeightInches === 'number' && letterCapHeightInches > 0
      ? letterCapHeightInches * scale
      : isCurved
      ? Math.min(hPx * 0.72, (preset.defaultNameHeightInches || 2.2) * scale)
      : hPx;

  if (hasLetterAssets) {
    const refH = isCurved && chars.length > 1 ? effectiveCapHeightPx : hPx;
    const spaceWidthPx = refH * 0.22;
    const charWidths: number[] = [];

    chars.forEach((c) => {
      if (c === ' ') {
        charWidths.push(spaceWidthPx);
      } else {
        const url = letterAssets[c];
        const effectiveCharH = c === '.' && url ? refH * DOT_HEIGHT_RATIO : refH;
        const img = url ? getLoadedImage(url) : null;
        let cW = 0;
        if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
          const crop = url ? getAssetInkCropBox(url, img) : null;
          cW = effectiveCharH * (crop ? crop.aspectRatio : img.naturalWidth / img.naturalHeight);
        } else {
          const cachedRatio = url ? getCachedAssetAspectRatio(url) : null;
          if (cachedRatio) {
            cW = effectiveCharH * cachedRatio;
          } else {
            cW = refH * getDefaultLetterRatio(c);
          }
        }
        charWidths.push(cW);
      }
    });

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (isCurved && chars.length > 1) {
      const layout = computeCurvedTextLayout({
        tokens: chars,
        charWidthsPx: charWidths,
        letterGapPx,
        glyphHeightPx: refH,
        arcDegrees,
        strokeWidthPx: 0,
        padPx: Math.max(1, 0.02 * scale),
      });

      const fitScaleX = wPx / layout.boxWidthPx;
      const fitScaleY = hPx / layout.boxHeightPx;

      ctx.scale(fitScaleX, fitScaleY);

      layout.glyphs.forEach((g) => {
        if (g.token === ' ') return;
        ctx.save();
        ctx.translate(g.cx, g.cy);
        ctx.rotate(g.angleRad);

        const url = letterAssets[g.token];
        const img = url ? getLoadedImage(url) : null;
        if (img && img.complete && img.naturalWidth > 0) {
          const crop = url ? getAssetInkCropBox(url, img) : null;
          const sx = crop ? crop.sx : 0;
          const sy = crop ? crop.sy : 0;
          const sw = crop ? crop.sw : img.naturalWidth;
          const sh = crop ? crop.sh : img.naturalHeight;
          if (g.token === '.') {
            const dotH = refH * DOT_HEIGHT_RATIO;
            ctx.drawImage(img, sx, sy, sw, sh, -g.charWidthPx / 2, refH / 2 - dotH, g.charWidthPx, dotH);
          } else {
            ctx.drawImage(img, sx, sy, sw, sh, -g.charWidthPx / 2, -refH / 2, g.charWidthPx, refH);
          }
        } else {
          ctx.fillStyle = textColor;
          ctx.font = `700 ${refH * 0.9}px "${fontName}", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(g.token, 0, 0);
        }
        ctx.restore();
      });
    } else {
      let rawTotalW = 0;
      charWidths.forEach((w, i) => {
        rawTotalW += w;
        if (i < charWidths.length - 1 && chars[i] !== ' ' && chars[i + 1] !== ' ') {
          rawTotalW += letterGapPx;
        } else if (i < charWidths.length - 1 && (chars[i] === ' ' || chars[i + 1] === ' ')) {
          rawTotalW += letterGapPx * 0.25;
        }
      });

      const scaleX = rawTotalW > 0 ? wPx / rawTotalW : 1.0;
      const actualTotalW = rawTotalW * scaleX;
      const startX = Math.max(0, (wPx - actualTotalW) / 2);

      let curX = startX;
      chars.forEach((c, i) => {
        const cW = charWidths[i] * scaleX;
        if (c !== ' ') {
          const url = letterAssets[c];
          const img = url ? getLoadedImage(url) : null;
          if (img && img.complete && img.naturalWidth > 0) {
            const crop = url ? getAssetInkCropBox(url, img) : null;
            const sx = crop ? crop.sx : 0;
            const sy = crop ? crop.sy : 0;
            const sw = crop ? crop.sw : img.naturalWidth;
            const sh = crop ? crop.sh : img.naturalHeight;
            if (c === '.') {
              const dotH = hPx * DOT_HEIGHT_RATIO;
              ctx.drawImage(img, sx, sy, sw, sh, curX, hPx - dotH, cW, dotH);
            } else {
              ctx.drawImage(img, sx, sy, sw, sh, curX, 0, cW, hPx);
            }
          } else {
            ctx.fillStyle = textColor;
            ctx.font = `700 ${hPx * 0.85}px "${fontName}", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(c, curX + cW / 2, hPx / 2);
          }
        }
        const gapAfter =
          i < chars.length - 1
            ? c === ' ' || chars[i + 1] === ' '
              ? letterGapPx * 0.25 * scaleX
              : letterGapPx * scaleX
            : 0;
        curX += cW + gapAfter;
      });
    }

    ctx.restore();
    return;
  }

  // Mode B: Standard Live Custom Font Rendering calibrated to exact physical inked inches
  const fallbackFonts = '"Oswald", "Bebas Neue", "Anton", sans-serif';
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if ('textRendering' in ctx) {
    (ctx as any).textRendering = 'geometricPrecision';
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const centerX = wPx / 2;
  const centerY = hPx / 2;

  if (isCurved && text.length > 1) {
    if ('letterSpacing' in ctx) {
      (ctx as any).letterSpacing = '0px';
    }
    const capCal = measureCalibratedFontInkMetrics({
      text: 'H',
      fontWeight: '700',
      fontFamily: fontName,
      fallbackFonts,
      targetHeightPx: effectiveCapHeightPx,
      letterGapPx: 0,
      strokeWidthPx,
      heightCalibrationText: 'H',
    });
    const fontSize = capCal.calibratedFontSizePx;
    ctx.font = `700 ${fontSize}px "${fontName}", ${fallbackFonts}`;

    const rawChars = text.split('');
    const charWidths: number[] = [];
    const glyphExtents: CurvedGlyphExtent[] = [];

    rawChars.forEach((char) => {
      if (char === ' ') {
        const spW = effectiveCapHeightPx * 0.28;
        charWidths.push(spW);
        glyphExtents.push({
          leftPx: spW / 2,
          rightPx: spW / 2,
          topPx: effectiveCapHeightPx * 0.5,
          bottomPx: effectiveCapHeightPx * 0.5,
        });
        return;
      }
      const gInk = scanTextInkAtFontSize({
        text: char,
        fontWeight: '700',
        fontFamily: fontName,
        fallbackFonts,
        fontSizePx: fontSize,
        letterGapPx: 0,
        strokeWidthPx,
      });
      charWidths.push(gInk.widthPx);
      glyphExtents.push({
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
      charWidthsPx: charWidths,
      glyphExtentsPx: glyphExtents,
      letterGapPx,
      glyphHeightPx: effectiveCapHeightPx,
      arcDegrees,
      strokeWidthPx,
      padPx: Math.max(1, 0.02 * scale),
    });

    const fitScaleX = wPx / layout.boxWidthPx;
    const fitScaleY = hPx / layout.boxHeightPx;
    ctx.scale(fitScaleX, fitScaleY);

    layout.glyphs.forEach((g, idx) => {
      if (g.token === ' ') return;
      const ext = glyphExtents[idx];

      ctx.save();
      ctx.translate(g.cx, g.cy);
      ctx.rotate(g.angleRad);
      if (ext?.inkCenterOffsetX || ext?.inkCenterOffsetY) {
        ctx.translate(-(ext.inkCenterOffsetX || 0), -(ext.inkCenterOffsetY || 0));
      }

      // 1. Draw Fill FIRST (preserves inner stencil gaps and cutouts)
      ctx.fillStyle = textColor;
      ctx.fillText(g.token, 0, 0);

      // 2. Optional Inner Outline Accent
      if (preset.hasInnerOutline && preset.innerOutlineColor) {
        ctx.save();
        ctx.strokeStyle = preset.innerOutlineColor;
        ctx.lineWidth = Math.min(strokeWidthPx * 0.4, fontSize * 0.02);
        ctx.lineJoin = 'miter';
        ctx.miterLimit = 2;
        ctx.strokeText(g.token, 0, 0);
        ctx.restore();
      }

      // 3. Draw Outer Stroke ONLY IF rawStrokeWidth > 0
      if (strokeWidthPx > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-over';
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = strokeWidthPx * 2;
        ctx.lineJoin = 'miter';
        ctx.miterLimit = 2;
        ctx.strokeText(g.token, 0, 0);
        ctx.restore();
      }

      ctx.restore();
    });
  } else {
    const ink = measureCalibratedFontInkMetrics({
      text,
      fontWeight: '700',
      fontFamily: fontName,
      fallbackFonts,
      targetHeightPx: hPx,
      letterGapPx,
      strokeWidthPx,
    });
    const fontSize = ink.calibratedFontSizePx;
    ctx.font = `700 ${fontSize}px "${fontName}", ${fallbackFonts}`;
    if ('letterSpacing' in ctx) {
      (ctx as any).letterSpacing = `${letterGapPx}px`;
    }

    const scaleX = ink.inkWidthPx > 0 ? wPx / ink.inkWidthPx : 1.0;
    const scaleY = ink.inkHeightPx > 0 ? hPx / ink.inkHeightPx : 1.0;

    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.scale(scaleX, scaleY);
    ctx.translate(-ink.centerOffsetX, -ink.centerOffsetY);

    // 1. Draw Fill FIRST (preserves stencil gaps & cutouts completely unfilled)
    ctx.fillStyle = textColor;
    ctx.fillText(text, 0, 0);

    // 2. Optional Inner Outline Accent
    if (preset.hasInnerOutline && preset.innerOutlineColor) {
      ctx.save();
      ctx.strokeStyle = preset.innerOutlineColor;
      ctx.lineWidth = Math.min(strokeWidthPx * 0.4, fontSize * 0.02);
      ctx.lineJoin = 'miter';
      ctx.miterLimit = 2;
      ctx.strokeText(text, 0, 0);
      ctx.restore();
    }

    // 3. Draw Outer Stroke ONLY IF strokeWidthPx > 0
    if (strokeWidthPx > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-over';
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidthPx * 2;
      ctx.lineJoin = 'miter';
      ctx.miterLimit = 2;
      ctx.strokeText(text, 0, 0);
      ctx.restore();
    }

    ctx.restore();
  }

  ctx.restore();
}

const imageCache = new Map<string, HTMLImageElement>();
const imageLoadListeners = new Set<() => void>();

export function addImageLoadListener(listener: () => void): () => void {
  imageLoadListeners.add(listener);
  return () => {
    imageLoadListeners.delete(listener);
  };
}

function notifyImageLoaded() {
  imageLoadListeners.forEach((fn) => {
    try {
      fn();
    } catch (_) {}
  });
}

export function getLoadedImage(url: string): HTMLImageElement | null {
  if (!url) return null;

  if (imageCache.has(url)) {
    const img = imageCache.get(url)!;
    if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const crop = getAssetInkCropBox(url, img);
      if (!crop) {
        registerAssetAspectRatio(url, img.naturalWidth / img.naturalHeight);
      }
      return img;
    }
    return img;
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      getAssetInkCropBox(url, img);
    }
    notifyImageLoaded();
  };
  img.onerror = () => {
    // Retry once without crossOrigin if CORS was blocked
    if (img.crossOrigin) {
      const retryImg = new Image();
      retryImg.onload = () => {
        if (retryImg.naturalWidth > 0 && retryImg.naturalHeight > 0) {
          getAssetInkCropBox(url, retryImg);
        }
        imageCache.set(url, retryImg);
        notifyImageLoaded();
      };
      retryImg.src = url;
    }
  };
  img.src = url;
  imageCache.set(url, img);
  return img;
}

function renderNumberText(
  ctx: CanvasRenderingContext2D,
  numberStr: string,
  preset: any,
  wPx: number,
  hPx: number,
  scale: number
) {
  if (!numberStr) return;

  const numberAssets = preset.numberAssets;
  const digits = numberStr.replace(/[^0-9]/g, '').split('');

  // Check if we have PNG/SVG assets for the digits
  const hasCustomAssets =
    numberAssets &&
    digits.length > 0 &&
    digits.every((d) => Boolean(numberAssets[d]));

  if (hasCustomAssets) {
    // Render using uploaded 0-9 PNG/SVG assets cropped to tight ink bounds maintaining true aspect ratios
    const count = digits.length;
    const gapPx = count > 1 ? 0.03 * hPx : 0;

    const charWidths: number[] = [];
    let rawTotalW = 0;

    digits.forEach((digitChar, i) => {
      const assetUrl = numberAssets[digitChar];
      const img = assetUrl ? getLoadedImage(assetUrl) : null;
      let cW = hPx * (digitChar === '1' ? 0.25 : digitChar === '4' ? 0.44 : 0.38);

      if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const crop = assetUrl ? getAssetInkCropBox(assetUrl, img) : null;
        cW = hPx * (crop ? crop.aspectRatio : img.naturalWidth / img.naturalHeight);
      } else {
        const cachedRatio = assetUrl ? getCachedAssetAspectRatio(assetUrl) : null;
        if (cachedRatio) {
          cW = hPx * cachedRatio;
        } else if (assetUrl && assetUrl.startsWith('data:image/svg+xml')) {
          const match = assetUrl.match(/viewBox=["']0 0 ([\d.]+) ([\d.]+)["']/);
          if (match) {
            const svgW = parseFloat(match[1]);
            const svgH = parseFloat(match[2]);
            if (svgW && svgH) cW = hPx * (svgW / svgH);
          }
        }
      }

      charWidths.push(cW);
      rawTotalW += cW + (i < count - 1 ? gapPx : 0);
    });

    const scaleX = rawTotalW > 0 ? wPx / rawTotalW : 1.0;
    const actualTotalW = rawTotalW * scaleX;
    const startX = Math.max(0, (wPx - actualTotalW) / 2);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    let curX = startX;
    digits.forEach((digitChar, i) => {
      const dW = charWidths[i] * scaleX;
      const assetUrl = numberAssets[digitChar];
      if (assetUrl) {
        const img = getLoadedImage(assetUrl);
        if (img && img.complete && img.naturalWidth > 0) {
          const crop = getAssetInkCropBox(assetUrl, img);
          if (crop) {
            ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, curX, 0, dW, hPx);
          } else {
            ctx.drawImage(img, curX, 0, dW, hPx);
          }
        } else {
          ctx.fillStyle = preset.textColor || '#FFFFFF';
          ctx.fillRect(curX, 0, dW, hPx);
        }
      }
      curX += dW + gapPx * scaleX;
    });

    ctx.restore();
    return;
  }

  // Fallback to calibrated font rendering matching exact physical inked inches
  const style = preset.numberStyle || {};
  const fontName = style.fontFamily || preset.fontFamily || 'Oswald';
  const fillColor = preset.textColor || style.fillColor || '#FFFFFF';
  const strokeColor = preset.strokeColor || style.strokeColor || '#000000';
  const fallbackFonts = '"Bebas Neue", "Anton", sans-serif';

  // Strict stroke check
  const numStrokeVal = typeof style.strokeWidth === 'number' ? style.strokeWidth : preset.strokeWidth;
  const hasStroke = typeof numStrokeVal === 'number' && numStrokeVal > 0;
  const rawStrokeWidth = hasStroke ? numStrokeVal : 0;
  const strokeWidthPx = rawStrokeWidth * (scale / 30);

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if ('textRendering' in ctx) {
    (ctx as any).textRendering = 'geometricPrecision';
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const ink = measureCalibratedFontInkMetrics({
    text: numberStr,
    fontWeight: '900',
    fontFamily: fontName,
    fallbackFonts,
    targetHeightPx: hPx,
    letterGapPx: 0,
    strokeWidthPx,
  });

  ctx.font = `900 ${ink.calibratedFontSizePx}px "${fontName}", ${fallbackFonts}`;

  const centerX = wPx / 2;
  const centerY = hPx / 2;
  const scaleX = ink.inkWidthPx > 0 ? wPx / ink.inkWidthPx : 1.0;
  const scaleY = ink.inkHeightPx > 0 ? hPx / ink.inkHeightPx : 1.0;

  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.scale(scaleX, scaleY);
  ctx.translate(-ink.centerOffsetX, -ink.centerOffsetY);

  // 1. Draw Fill FIRST (preserves stencil gaps & cutouts)
  ctx.fillStyle = fillColor;
  ctx.fillText(numberStr, 0, 0);

  // 2. Draw Outer Stroke ONLY IF strokeWidthPx > 0
  if (strokeWidthPx > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = strokeWidthPx * 2;
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 2;
    ctx.strokeText(numberStr, 0, 0);
    ctx.restore();
  }

  ctx.restore();
  ctx.restore();
}

function renderBadgeIcon(
  ctx: CanvasRenderingContext2D,
  badgeType: string,
  x: number,
  y: number,
  size: number,
  color: string
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;

  if (badgeType === 'lion') {
    // Premier league lion icon silhouette
    ctx.beginPath();
    ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
    ctx.fill();
  } else if (badgeType === 'star') {
    // World Cup star
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      ctx.lineTo(
        Math.cos(((18 + i * 72) * Math.PI) / 180) * size,
        -Math.sin(((18 + i * 72) * Math.PI) / 180) * size
      );
      ctx.lineTo(
        Math.cos(((54 + i * 72) * Math.PI) / 180) * (size / 2.2),
        -Math.sin(((54 + i * 72) * Math.PI) / 180) * (size / 2.2)
      );
    }
    ctx.closePath();
    ctx.fill();
  } else if (badgeType === 'shield' || badgeType === 'crest') {
    // Shield crest
    ctx.beginPath();
    ctx.moveTo(-size / 2, -size / 2);
    ctx.lineTo(size / 2, -size / 2);
    ctx.lineTo(size / 2, 0);
    ctx.quadraticCurveTo(size / 2, size / 2, 0, size * 0.7);
    ctx.quadraticCurveTo(-size / 2, size / 2, -size / 2, 0);
    ctx.closePath();
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Preload all external images/assets and await font readiness before high-res export
 */
export async function preloadCanvasAssets(items: CanvasItem[]): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch (err) {
      console.warn('Font readiness check skipped:', err);
    }
  }

  const urlsToPreload = new Set<string>();
  items.forEach((item) => {
    const { preset } = item;
    if (preset) {
      if (preset.letterAssets) {
        Object.values(preset.letterAssets).forEach((url) => {
          if (typeof url === 'string' && url) urlsToPreload.add(url as string);
        });
      }
      if (preset.numberAssets) {
        Object.values(preset.numberAssets).forEach((url) => {
          if (typeof url === 'string' && url) urlsToPreload.add(url as string);
        });
      }
    }
  });

  if (urlsToPreload.size === 0) return;

  const loadPromises = Array.from(urlsToPreload).map((url) => {
    return new Promise<void>((resolve) => {
      if (imageCache.has(url)) {
        const cached = imageCache.get(url)!;
        if (cached.complete && cached.naturalWidth > 0) {
          getAssetInkCropBox(url, cached);
          return resolve();
        }
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          getAssetInkCropBox(url, img);
        }
        resolve();
      };
      img.onerror = () => resolve();
      img.src = url;
      imageCache.set(url, img);
    });
  });

  await Promise.all(loadPromises);
}

export interface RollPartPlan {
  partNumber: number;
  startY: number;
  endY: number;
  heightInches: number;
  widthInches: number;
  items: CanvasItem[];
}

export interface RenderedDtfRollPart {
  partNumber: number;
  totalParts: number;
  widthInches: number;
  heightInches: number;
  startYInches: number;
  endYInches: number;
  itemCount: number;
  dpi: number;
  blob: Blob;
  filename: string;
}

function getPrintableRotatedBounds(item: CanvasItem) {
  const rad = ((item.rotation || 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const aabbW = item.width * cos + item.height * sin;
  const aabbH = item.width * sin + item.height * cos;
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  return {
    left: cx - aabbW / 2,
    right: cx + aabbW / 2,
    top: cy - aabbH / 2,
    bottom: cy + aabbH / 2,
    cx,
    aabbW,
    aabbH,
  };
}

/**
 * Partitions the 39" roll vertically into clean horizontal sections WITHOUT EVER slicing
 * any name or number across two files.
 */
export function planDtfRollParts(
  items: CanvasItem[],
  settings: LayoutSettings,
  maxPartHeightInches: number = 36
): RollPartPlan[] {
  const rollWidthInches = settings.rollWidthInches || 23.0;
  const marginGap = typeof settings.marginInches === 'number' ? settings.marginInches : 0.2;
  const pad = Math.max(0.25, marginGap);

  const printable = items
    .map((item) => ({ item, bounds: getPrintableRotatedBounds(item) }))
    .filter(({ bounds }) => bounds.right > 0.01 && bounds.left < rollWidthInches)
    .sort((a, b) => a.bounds.top - b.bounds.top || a.bounds.bottom - b.bounds.bottom || a.bounds.left - b.bounds.left);

  if (printable.length === 0) {
    return [
      {
        partNumber: 1,
        startY: 0,
        endY: 12.0,
        heightInches: 12.0,
        widthInches: rollWidthInches,
        items: [],
      },
    ];
  }

  // Group into indivisible non-overlapping horizontal strips across empty Y gaps
  interface Strip {
    minTop: number;
    maxBottom: number;
    items: CanvasItem[];
  }
  const strips: Strip[] = [];
  let curStrip: Strip = {
    minTop: printable[0].bounds.top,
    maxBottom: printable[0].bounds.bottom,
    items: [printable[0].item],
  };

  for (let i = 1; i < printable.length; i++) {
    const entry = printable[i];
    if (entry.bounds.top >= curStrip.maxBottom - 0.001) {
      strips.push(curStrip);
      curStrip = {
        minTop: entry.bounds.top,
        maxBottom: entry.bounds.bottom,
        items: [entry.item],
      };
    } else {
      curStrip.items.push(entry.item);
      if (entry.bounds.bottom > curStrip.maxBottom) {
        curStrip.maxBottom = entry.bounds.bottom;
      }
    }
  }
  strips.push(curStrip);

  // If any single indivisible strip exceeds maxPartHeightInches (e.g. long vertical sidebar alongside rows),
  // break that strip into whole-item sub-bands so every single item stays 100% uncut.
  const atomicUnits: Strip[] = [];
  for (const strip of strips) {
    const spanWithPad = (strip.maxBottom - strip.minTop) + pad * 2;
    if (spanWithPad <= maxPartHeightInches || strip.items.length <= 1) {
      atomicUnits.push(strip);
      continue;
    }

    const sortedStripItems = strip.items
      .map((item) => ({ item, bounds: getPrintableRotatedBounds(item) }))
      .sort((a, b) => a.bounds.top - b.bounds.top || a.bounds.left - b.bounds.left);

    let sub: Strip = {
      minTop: sortedStripItems[0].bounds.top,
      maxBottom: sortedStripItems[0].bounds.bottom,
      items: [sortedStripItems[0].item],
    };

    for (let k = 1; k < sortedStripItems.length; k++) {
      const next = sortedStripItems[k];
      const nextMinTop = Math.min(sub.minTop, next.bounds.top);
      const nextMaxBot = Math.max(sub.maxBottom, next.bounds.bottom);
      if (nextMaxBot - nextMinTop + pad * 2 > maxPartHeightInches && sub.items.length > 0) {
        atomicUnits.push(sub);
        sub = {
          minTop: next.bounds.top,
          maxBottom: next.bounds.bottom,
          items: [next.item],
        };
      } else {
        sub.minTop = nextMinTop;
        sub.maxBottom = nextMaxBot;
        sub.items.push(next.item);
      }
    }
    atomicUnits.push(sub);
  }

  // Pack consecutive atomic units into Parts within maxPartHeightInches
  const rawParts: Strip[] = [];
  for (const unit of atomicUnits) {
    if (rawParts.length === 0) {
      rawParts.push({
        minTop: unit.minTop,
        maxBottom: unit.maxBottom,
        items: [...unit.items],
      });
      continue;
    }

    const active = rawParts[rawParts.length - 1];
    const isFirstPart = rawParts.length === 1;
    const candidateStartY = isFirstPart ? 0 : Math.max(0, active.minTop - pad);
    const candidateEndY = Math.max(active.maxBottom, unit.maxBottom) + pad;

    if (candidateEndY - candidateStartY <= maxPartHeightInches) {
      active.minTop = Math.min(active.minTop, unit.minTop);
      active.maxBottom = Math.max(active.maxBottom, unit.maxBottom);
      active.items.push(...unit.items);
    } else {
      rawParts.push({
        minTop: unit.minTop,
        maxBottom: unit.maxBottom,
        items: [...unit.items],
      });
    }
  }

  return rawParts.map((part, idx) => {
    const startY = idx === 0 ? 0 : Math.max(0, parseFloat((part.minTop - pad).toFixed(2)));
    const endY =
      rawParts.length === 1
        ? Math.max(1.0, parseFloat((part.maxBottom + marginGap).toFixed(2)))
        : parseFloat((part.maxBottom + pad).toFixed(2));
    return {
      partNumber: idx + 1,
      startY,
      endY,
      heightInches: Math.max(1.0, parseFloat((endY - startY).toFixed(2))),
      widthInches: rollWidthInches,
      items: part.items,
    };
  });
}

/**
 * Renders a single non-cutting RollPartPlan onto a fresh transparent 300 DPI HTMLCanvasElement.
 */
export async function renderDtfPartToCanvas(
  part: RollPartPlan,
  targetDpi: number = 300,
  onProgress?: (percent: number) => void
): Promise<HTMLCanvasElement> {
  const canvasWidthPx = Math.max(10, Math.round(part.widthInches * targetDpi));
  const canvasHeightPx = Math.max(10, Math.round(part.heightInches * targetDpi));

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidthPx;
  canvas.height = canvasHeightPx;

  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  if (!ctx) {
    throw new Error('Could not get 2D context for high-res render');
  }

  ctx.clearRect(0, 0, canvasWidthPx, canvasHeightPx);

  const CHUNK_SIZE = 8;
  const total = part.items.length || 1;

  for (let i = 0; i < part.items.length; i += CHUNK_SIZE) {
    const end = Math.min(part.items.length, i + CHUNK_SIZE);
    for (let j = i; j < end; j++) {
      const item = part.items[j];
      const shiftedItem: CanvasItem =
        part.startY > 0
          ? { ...item, y: parseFloat((item.y - part.startY).toFixed(4)) }
          : item;
      renderItemToCanvas(ctx, shiftedItem, targetDpi, {
        showCutLines: false,
        isSelected: false,
        hasCollision: false,
      });
    }

    if (onProgress) {
      onProgress(Math.round((end / total) * 100));
    }

    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  if (part.items.length === 0 && onProgress) {
    onProgress(100);
  }

  return canvas;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeUint32BE(buf: Uint8Array, offset: number, val: number) {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

/**
 * Embeds a standard PNG `pHYs` chunk (e.g. 300 DPI = 11,811 pixels/meter) right after IHDR
 * so Adobe Illustrator and RIP software read exact 1:1 physical inches on open.
 */
export async function injectPngDpiChunk(blob: Blob, dpi: number = 300): Promise<Blob> {
  try {
    const buffer = await blob.arrayBuffer();
    const src = new Uint8Array(buffer);
    // Validate PNG signature
    if (
      src.length < 33 ||
      src[0] !== 137 ||
      src[1] !== 80 ||
      src[2] !== 78 ||
      src[3] !== 71 ||
      src[4] !== 13 ||
      src[5] !== 10 ||
      src[6] !== 26 ||
      src[7] !== 10
    ) {
      return blob;
    }

    const pxPerMeter = Math.round(dpi / 0.0254); // 11811 px/m for 300 DPI
    const physChunk = new Uint8Array(4 + 4 + 9 + 4);
    writeUint32BE(physChunk, 0, 9); // Data length = 9 bytes
    // Chunk type: "pHYs"
    physChunk[4] = 112;
    physChunk[5] = 72;
    physChunk[6] = 89;
    physChunk[7] = 115;
    writeUint32BE(physChunk, 8, pxPerMeter);
    writeUint32BE(physChunk, 12, pxPerMeter);
    physChunk[16] = 1; // Unit specifier: 1 = meter
    const physCrc = crc32(physChunk.subarray(4, 17));
    writeUint32BE(physChunk, 17, physCrc);

    const segments: Uint8Array[] = [src.subarray(0, 8)];
    let offset = 8;
    let insertedPhys = false;

    while (offset + 12 <= src.length) {
      const length = readUint32BE(src, offset);
      const chunkTotalLen = 12 + length;
      if (offset + chunkTotalLen > src.length) {
        segments.push(src.subarray(offset));
        break;
      }

      const type = String.fromCharCode(
        src[offset + 4],
        src[offset + 5],
        src[offset + 6],
        src[offset + 7]
      );

      if (type === 'pHYs') {
        // Strip existing pHYs chunk and replace with ours
        offset += chunkTotalLen;
        continue;
      }

      segments.push(src.subarray(offset, offset + chunkTotalLen));
      if (type === 'IHDR' && !insertedPhys) {
        segments.push(physChunk);
        insertedPhys = true;
      }
      offset += chunkTotalLen;
    }

    const totalBytes = segments.reduce((sum, s) => sum + s.length, 0);
    const out = new Uint8Array(totalBytes);
    let pos = 0;
    for (const seg of segments) {
      out.set(seg, pos);
      pos += seg.length;
    }

    return new Blob([out], { type: 'image/png' });
  } catch (_) {
    return blob;
  }
}

async function encodeCanvasAsPngBlob(canvas: HTMLCanvasElement, dpi: number = 300): Promise<Blob | null> {
  const rawBlob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), 'image/png');
    } catch (_) {
      resolve(null);
    }
  });
  if (!rawBlob) return null;
  return injectPngDpiChunk(rawBlob, dpi);
}

function makePngChunk(typeStr: string, data: Uint8Array | null): Uint8Array {
  const len = data ? data.length : 0;
  const chunk = new Uint8Array(12 + len);
  writeUint32BE(chunk, 0, len);
  chunk[4] = typeStr.charCodeAt(0);
  chunk[5] = typeStr.charCodeAt(1);
  chunk[6] = typeStr.charCodeAt(2);
  chunk[7] = typeStr.charCodeAt(3);
  if (data && len > 0) {
    chunk.set(data, 8);
  }
  const crc = crc32(chunk.subarray(4, 8 + len));
  writeUint32BE(chunk, 8 + len, crc);
  return chunk;
}

/**
 * Returns the maximum safe roll height (in inches) for fast single-canvas export
 * based on roll width & DPI (~120" at 23" width / ~71" at 39" width @ 300 DPI).
 * Longer rolls use the streaming strip PNG encoder to still output ONE single PNG.
 */
export function getSafeSingleCanvasMaxInches(
  rollWidthInches: number = 23.0,
  dpi: number = 300
): number {
  const safeWidthPx = Math.max(10, Math.round(rollWidthInches * dpi));
  const maxDimPx = 36000; // 120" at 300 DPI (within Chromium's 268M px area cap for 6,900px width)
  const maxAreaPx = 250_000_000; // ~250M px safe ceiling below Chromium's 268.4M px limit
  const maxHeightPx = Math.min(maxDimPx, Math.floor(maxAreaPx / safeWidthPx));
  return Math.max(24, Math.floor(maxHeightPx / dpi));
}

/**
 * Streaming strip PNG encoder: renders a DTF roll of arbitrary length (e.g. 120" to 400"+ / 10+ meters)
 * strip-by-strip into a small reusable 3" canvas and streams RGBA scanlines directly through
 * zlib deflate (`CompressionStream`) into ONE continuous, uncut 300 DPI transparent RGBA PNG.
 */
async function streamRenderSingleDtfPng(
  items: CanvasItem[],
  rollWidthInches: number,
  totalHeightInches: number,
  targetDpi: number,
  onProgress?: (percent: number, message: string) => void
): Promise<Blob> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('Streaming PNG export requires CompressionStream support in your browser.');
  }

  const widthPx = Math.max(10, Math.round(rollWidthInches * targetDpi));
  const heightPx = Math.max(10, Math.round(totalHeightInches * targetDpi));
  const stripHeightPx = Math.max(300, Math.min(900, 3 * targetDpi)); // 3" strip (~24.8 MB raw at 23" wide)

  const printable = items
    .map((item) => ({ item, bounds: getPrintableRotatedBounds(item) }))
    .filter(({ bounds }) => bounds.right > 0.01 && bounds.left < rollWidthInches);

  const pngSignature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = new Uint8Array(13);
  writeUint32BE(ihdrData, 0, widthPx);
  writeUint32BE(ihdrData, 4, heightPx);
  ihdrData[8] = 8; // Bit depth: 8
  ihdrData[9] = 6; // Color type: 6 (RGBA)
  ihdrData[10] = 0; // Compression: deflate
  ihdrData[11] = 0; // Filter: adaptive
  ihdrData[12] = 0; // Interlace: none
  const ihdrChunk = makePngChunk('IHDR', ihdrData);

  const pxPerMeter = Math.round(targetDpi / 0.0254); // 11811 px/m for 300 DPI
  const physData = new Uint8Array(9);
  writeUint32BE(physData, 0, pxPerMeter);
  writeUint32BE(physData, 4, pxPerMeter);
  physData[8] = 1; // Unit: meter
  const physChunk = makePngChunk('pHYs', physData);

  const pngSegments: Uint8Array[] = [pngSignature, ihdrChunk, physChunk];

  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();

  const readerLoop = (async () => {
    let pending: Uint8Array[] = [];
    let pendingBytes = 0;
    const IDAT_FLUSH_BYTES = 1024 * 1024; // 1 MB IDAT chunks

    const flushIdat = () => {
      if (pendingBytes === 0) return;
      const merged = new Uint8Array(pendingBytes);
      let offset = 0;
      for (const buf of pending) {
        merged.set(buf, offset);
        offset += buf.length;
      }
      pngSegments.push(makePngChunk('IDAT', merged));
      pending = [];
      pendingBytes = 0;
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        pending.push(value);
        pendingBytes += value.byteLength;
        if (pendingBytes >= IDAT_FLUSH_BYTES) {
          flushIdat();
        }
      }
    }
    flushIdat();
  })();

  const stripCanvas = document.createElement('canvas');
  stripCanvas.width = widthPx;
  stripCanvas.height = stripHeightPx;
  const ctx = stripCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    await writer.abort().catch(() => {});
    throw new Error('Could not initialize streaming 2D canvas context');
  }

  const stride = widthPx * 4;
  const rowLen = stride + 1;
  const totalStrips = Math.ceil(heightPx / stripHeightPx);

  try {
    for (let yPx = 0, stripIdx = 0; yPx < heightPx; yPx += stripHeightPx, stripIdx++) {
      const curStripH = Math.min(stripHeightPx, heightPx - yPx);
      const stripStartIn = yPx / targetDpi;
      const stripEndIn = (yPx + curStripH) / targetDpi;

      const stripItems = printable.filter(
        ({ bounds }) => bounds.bottom >= stripStartIn - 0.25 && bounds.top <= stripEndIn + 0.25
      );

      const scanlines = new Uint8Array(curStripH * rowLen);

      if (stripItems.length > 0) {
        ctx.clearRect(0, 0, widthPx, curStripH);
        ctx.save();
        ctx.translate(0, -yPx);
        for (let i = 0; i < stripItems.length; i++) {
          renderItemToCanvas(ctx, stripItems[i].item, targetDpi, {
            showCutLines: false,
            isSelected: false,
            hasCollision: false,
          });
        }
        ctx.restore();

        const rgba = ctx.getImageData(0, 0, widthPx, curStripH).data;
        for (let r = 0; r < curStripH; r++) {
          const dstOff = r * rowLen;
          scanlines[dstOff] = 0; // Filter type 0 (None)
          scanlines.set(rgba.subarray(r * stride, (r + 1) * stride), dstOff + 1);
        }
      }
      // If stripItems.length === 0, scanlines is already all-zeros (transparent RGBA + filter 0)

      await writer.write(scanlines);

      if (onProgress) {
        const pct = Math.min(96, 10 + Math.round(((stripIdx + 1) / totalStrips) * 86));
        onProgress(
          pct,
          `Streaming 300 DPI PNG (${Math.round(stripEndIn)}" / ${totalHeightInches}" — Strip ${stripIdx + 1}/${totalStrips})...`
        );
      }

      // Yield briefly to keep UI responsive during very long 10m+ rolls
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    await writer.close();
    await readerLoop;
  } catch (err) {
    await writer.abort().catch(() => {});
    throw err;
  } finally {
    stripCanvas.width = 1;
    stripCanvas.height = 1;
  }

  pngSegments.push(makePngChunk('IEND', null));
  return new Blob(pngSegments, { type: 'image/png' });
}

/**
 * Generates high-resolution 300 DPI transparent PNG for the entire roll.
 * - Uses fast single-canvas export up to the safe single-canvas limit (~120" at 23" wide / ~71" at 39" wide).
 * - Automatically streams longer rolls (up to 10+ meters / 390"+) into ONE single continuous PNG via strip rendering.
 * - Optional `allowSplitParts` is reserved for multi-page PDF exports exceeding 195" page limits.
 */
export async function generateHighResDtfParts(
  items: CanvasItem[],
  settings: LayoutSettings,
  targetDpi: number = 300,
  onStatus?: (info: { percent: number; message: string }) => void,
  options?: { totalRollLengthInches?: number; costPer39InchesTk?: number; allowSplitParts?: boolean }
): Promise<RenderedDtfRollPart[]> {
  await preloadCanvasAssets(items);

  const rollWidthInches = settings.rollWidthInches || 23.0;
  const marginGap = typeof settings.marginInches === 'number' ? settings.marginInches : 0.2;
  let totalMaxBottom = 0;
  let hasPrintable = false;
  for (const it of items) {
    const b = getPrintableRotatedBounds(it);
    if (b.right > 0.01 && b.left < rollWidthInches) {
      hasPrintable = true;
      if (b.bottom > totalMaxBottom) {
        totalMaxBottom = b.bottom;
      }
    }
  }
  const computedHeightInches = hasPrintable
    ? parseFloat(Math.max(1.0, totalMaxBottom + marginGap).toFixed(2))
    : 12.0;

  const totalHeightInches =
    typeof options?.totalRollLengthInches === 'number' && options.totalRollLengthInches > 0
      ? options.totalRollLengthInches
      : computedHeightInches;

  const costTk = calculateRollCostTk(
    totalHeightInches,
    options?.costPer39InchesTk ?? settings.costPer39InchesTk
  );
  const exportBaseName = buildRollExportBaseFilename(totalHeightInches, costTk);

  // Optional split mode (only used by multi-page PDF export for >195" rolls)
  if (options?.allowSplitParts) {
    const heightLimitCascade = [44, 28, 18, 10, 5];
    let lastErrorMsg = 'PDF layer generation failed - blob is empty';

    for (let attemptIdx = 0; attemptIdx < heightLimitCascade.length; attemptIdx++) {
      const maxChunkH = heightLimitCascade[attemptIdx];
      const partPlans = planDtfRollParts(items, settings, maxChunkH);
      const renderedParts: RenderedDtfRollPart[] = [];
      let chunkFailed = false;

      for (let pIdx = 0; pIdx < partPlans.length; pIdx++) {
        const plan = partPlans[pIdx];
        const basePct = 10 + Math.round((pIdx / partPlans.length) * 85);
        const partSpanPct = Math.round(80 / partPlans.length);

        if (onStatus) {
          onStatus({
            percent: basePct,
            message: `Rendering 300 DPI Band ${pIdx + 1} of ${partPlans.length} (${plan.heightInches}" tall)...`,
          });
        }

        let canvas: HTMLCanvasElement | null = null;
        try {
          canvas = await renderDtfPartToCanvas(plan, targetDpi, (subPct) => {
            if (onStatus) {
              onStatus({
                percent: basePct + Math.round((subPct / 100) * partSpanPct),
                message: `Rendering 300 DPI Band ${pIdx + 1} of ${partPlans.length} (${subPct}%)...`,
              });
            }
          });

          await new Promise((resolve) => setTimeout(resolve, 20));
          const blob = await encodeCanvasAsPngBlob(canvas, targetDpi);

          if (!blob || blob.size === 0) {
            lastErrorMsg = `Generation failed for Band ${pIdx + 1} (${plan.heightInches}" tall)`;
            chunkFailed = true;
            break;
          }

          renderedParts.push({
            partNumber: pIdx + 1,
            totalParts: partPlans.length,
            widthInches: plan.widthInches,
            heightInches: plan.heightInches,
            startYInches: plan.startY,
            endYInches: plan.endY,
            itemCount: plan.items.length,
            dpi: targetDpi,
            blob,
            filename: `${exportBaseName} - Part ${pIdx + 1}.png`,
          });
        } catch (err: any) {
          lastErrorMsg = err?.message || lastErrorMsg;
          chunkFailed = true;
          break;
        } finally {
          if (canvas) {
            canvas.width = 1;
            canvas.height = 1;
            canvas = null;
          }
        }
      }

      if (!chunkFailed && renderedParts.length === partPlans.length) {
        return renderedParts;
      }

      await new Promise((resolve) => setTimeout(resolve, 80));
    }

    throw new Error(lastErrorMsg);
  }

  // Standard Single-PNG Roll Export (NO splitting into Part 1 / Part 2)
  const printableItems = items.filter((it) => {
    const b = getPrintableRotatedBounds(it);
    return b.right > 0.01 && b.left < rollWidthInches;
  });

  const singleFileName = `${exportBaseName}.png`;
  const maxSingleCanvasInches = getSafeSingleCanvasMaxInches(rollWidthInches, targetDpi);

  // 1. Try fast single-canvas path when height fits safely inside browser canvas bounds (e.g. <= 120" at 23" wide)
  if (totalHeightInches <= maxSingleCanvasInches) {
    if (onStatus) {
      onStatus({
        percent: 12,
        message: `Rendering ${rollWidthInches}" × ${totalHeightInches}" Roll PNG at 300 DPI...`,
      });
    }

    let canvas: HTMLCanvasElement | null = null;
    try {
      const singlePlan: RollPartPlan = {
        partNumber: 1,
        startY: 0,
        endY: totalHeightInches,
        heightInches: totalHeightInches,
        widthInches: rollWidthInches,
        items: printableItems,
      };

      canvas = await renderDtfPartToCanvas(singlePlan, targetDpi, (subPct) => {
        if (onStatus) {
          onStatus({
            percent: 12 + Math.round((subPct / 100) * 73),
            message: `Rendering 300 DPI Roll PNG (${subPct}%)...`,
          });
        }
      });

      if (onStatus) {
        onStatus({ percent: 88, message: 'Encoding 300 DPI transparent PNG...' });
      }

      await new Promise((resolve) => setTimeout(resolve, 25));
      const blob = await encodeCanvasAsPngBlob(canvas, targetDpi);

      if (blob && blob.size > 0) {
        return [
          {
            partNumber: 1,
            totalParts: 1,
            widthInches: rollWidthInches,
            heightInches: totalHeightInches,
            startYInches: 0,
            endYInches: totalHeightInches,
            itemCount: printableItems.length,
            dpi: targetDpi,
            blob,
            filename: singleFileName,
          },
        ];
      }
    } catch (_) {
      // Fall through cleanly to streaming strip PNG encoder on tighter memory devices
    } finally {
      if (canvas) {
        canvas.width = 1;
        canvas.height = 1;
        canvas = null;
      }
    }
  }

  // 2. Streaming strip PNG path for long rolls (120"+ up to 10m+ / 390"+) or single-canvas fallback -> ALWAYS ONE PNG
  if (onStatus) {
    onStatus({
      percent: 10,
      message: `Streaming ${rollWidthInches}" × ${totalHeightInches}" Roll into 1 continuous 300 DPI PNG...`,
    });
  }

  const streamedBlob = await streamRenderSingleDtfPng(
    printableItems,
    rollWidthInches,
    totalHeightInches,
    targetDpi,
    (percent, message) => {
      if (onStatus) {
        onStatus({ percent, message });
      }
    }
  );

  if (!streamedBlob || streamedBlob.size === 0) {
    throw new Error('Streaming PNG generation failed - output blob is empty.');
  }

  return [
    {
      partNumber: 1,
      totalParts: 1,
      widthInches: rollWidthInches,
      heightInches: totalHeightInches,
      startYInches: 0,
      endYInches: totalHeightInches,
      itemCount: printableItems.length,
      dpi: targetDpi,
      blob: streamedBlob,
      filename: singleFileName,
    },
  ];
}

/**
 * Render complete 39" Roll Canvas to an Offscreen or High-Res Canvas at 300 DPI
 * Optimized with asset pre-caching and chunked async processing to prevent UI freezing on heavy files
 */
export async function generateHighResDtfCanvas(
  items: CanvasItem[],
  settings: LayoutSettings,
  targetDpi: number = 300,
  onProgress?: (percent: number) => void
): Promise<HTMLCanvasElement> {
  await preloadCanvasAssets(items);

  const rollWidthInches = settings.rollWidthInches || 23.0;
  const marginGap = typeof settings.marginInches === 'number' ? settings.marginInches : 0.2;
  let maxY = 0;
  let hasPrintable = false;
  items.forEach((it) => {
    const b = getPrintableRotatedBounds(it);
    if (b.right > 0.01 && b.left < rollWidthInches) {
      hasPrintable = true;
      if (b.bottom > maxY) maxY = b.bottom;
    }
  });

  const totalHeightInches = hasPrintable ? Math.max(1.0, maxY + marginGap) : 12.0;

  const maxDimPx = 15000;
  const maxDpiByHeight = Math.floor(maxDimPx / Math.max(1, totalHeightInches));
  const totalAreaInchesSq = rollWidthInches * totalHeightInches;
  const maxSafeDpi = Math.floor(Math.sqrt(180000000 / totalAreaInchesSq));
  const effectiveDpi = Math.min(targetDpi, Math.max(120, Math.min(maxSafeDpi, maxDpiByHeight)));

  const canvasWidthPx = Math.round(rollWidthInches * effectiveDpi);
  const canvasHeightPx = Math.round(totalHeightInches * effectiveDpi);

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidthPx;
  canvas.height = canvasHeightPx;

  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  if (!ctx) throw new Error('Could not get 2D context for high-res render');

  ctx.clearRect(0, 0, canvasWidthPx, canvasHeightPx);

  const scale = effectiveDpi;
  const CHUNK_SIZE = 8;

  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const end = Math.min(items.length, i + CHUNK_SIZE);
    for (let j = i; j < end; j++) {
      const item = items[j];
      const b = getPrintableRotatedBounds(item);
      if (b.right > 0.01 && b.left < rollWidthInches) {
        renderItemToCanvas(ctx, item, scale, {
          showCutLines: false,
          isSelected: false,
          hasCollision: false,
        });
      }
    }

    if (onProgress) {
      onProgress(Math.round((end / items.length) * 100));
    }

    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return canvas;
}

/**
 * Generate a single trimmed 300 DPI transparent PNG blob for an individual item
 */
export async function generateIndividualItemPngBlob(
  item: CanvasItem,
  targetDpi: number = 300
): Promise<{ blob: Blob; filename: string }> {
  await preloadCanvasAssets([item]);
  const rotationDeg = item.rotation || 0;
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));

  const wInches = item.width * cos + item.height * sin;
  const hInches = item.width * sin + item.height * cos;

  const canvasWidthPx = Math.max(10, Math.round(wInches * targetDpi));
  const canvasHeightPx = Math.max(10, Math.round(hInches * targetDpi));

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidthPx;
  canvas.height = canvasHeightPx;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not get context for item export');

  ctx.clearRect(0, 0, canvasWidthPx, canvasHeightPx);

  // Center item inside its rotated AABB canvas
  const tempItem: CanvasItem = {
    ...item,
    x: (wInches - item.width) / 2,
    y: (hInches - item.height) / 2,
  };

  renderItemToCanvas(ctx, tempItem, targetDpi, {
    showCutLines: false,
    isSelected: false,
    hasCollision: false,
  });

  const blob = await encodeCanvasAsPngBlob(canvas, targetDpi);
  if (!blob) {
    throw new Error('Failed to generate PNG blob');
  }

  const cleanText = (item.customerName || item.number || 'ITEM').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `${item.itemType.toUpperCase()}_${cleanText}_${item.width}x${item.height}IN_300DPI.png`;

  return { blob, filename };
}
