import React, { useEffect, useState } from 'react';
import {
  Download,
  FileImage,
  FileText,
  Printer,
  CheckCircle2,
  Sparkles,
  AlertCircle,
  Scissors,
  Archive,
  Loader2,
} from 'lucide-react';
import saveAs from 'file-saver';
import jsPDF from 'jspdf';
import JSZip from 'jszip';
import { CanvasItem, LayoutSettings, RollMetrics } from '../types';
import {
  generateHighResDtfParts,
  generateIndividualItemPngBlob,
  getSafeSingleCanvasMaxInches,
  RenderedDtfRollPart,
} from '../utils/canvasRenderer';
import {
  buildRollExportBaseFilename,
  calculateRollCostTk,
  formatFileSizeMB,
  getRatePer39InchesTk,
} from '../utils/pricing';

/**
 * Robust cross-browser blob downloader supporting large memory streams
 */
function triggerBlobDownload(blob: Blob, filename: string) {
  if (!blob || blob.size === 0) {
    throw new Error('Generated file is empty or corrupted.');
  }

  try {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();

    setTimeout(() => {
      if (document.body.contains(link)) {
        document.body.removeChild(link);
      }
      URL.revokeObjectURL(url);
    }, 6000);
  } catch (err) {
    console.warn('Direct URL download fallback to saveAs:', err);
    saveAs(blob, filename);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode PDF image layer'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read rendered PNG layer'));
    reader.readAsDataURL(blob);
  });
}

interface ExportModalProps {
  canvasItems: CanvasItem[];
  layoutSettings: LayoutSettings;
  metrics: RollMetrics;
  orders: any[];
  onClose?: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  canvasItems,
  layoutSettings,
  metrics,
  orders,
}) => {
  const [rendering, setRendering] = useState(false);
  const [exportType, setExportType] = useState<'png' | 'zip' | 'split-zip' | 'pdf' | null>(null);
  const [progress, setProgress] = useState(0);
  const [renderStatus, setRenderStatus] = useState<string>('');
  const [exportSuccess, setExportSuccess] = useState<string>('');
  const [exportError, setExportError] = useState<string>('');
  const [splitRollParts, setSplitRollParts] = useState<RenderedDtfRollPart[]>([]);
  const [lastExportDetails, setLastExportDetails] = useState<{
    totalInches: number;
    costTk: number;
    totalBytes: number;
    partCount: number;
    filenames: string[];
  } | null>(null);

  const rollWidthInches = layoutSettings.rollWidthInches || 23.0;
  const rollHeightInches = metrics.totalRollLengthInches || 24.0;
  const ratePer39InchesTk = getRatePer39InchesTk(layoutSettings.costPer39InchesTk);
  const estimatedCostTk = calculateRollCostTk(rollHeightInches, ratePer39InchesTk);
  const exportBaseFilename = buildRollExportBaseFilename(rollHeightInches, estimatedCostTk);

  useEffect(() => {
    setSplitRollParts([]);
    setLastExportDetails(null);
    setExportError('');
    setExportSuccess('');
  }, [canvasItems, metrics.totalRollLengthInches, ratePer39InchesTk]);

  // 300 DPI Full Roll PNG Export (Single sheet or automatic uncut 300 DPI parts)
  const handleExportPNG = async () => {
    try {
      setExportType('png');
      setRendering(true);
      setExportSuccess('');
      setExportError('');
      setLastExportDetails(null);
      setSplitRollParts([]);
      setRenderStatus('Preloading 300 DPI vector assets & font faces...');
      setProgress(5);

      const parts = await generateHighResDtfParts(
        canvasItems,
        layoutSettings,
        300,
        (info) => {
          setProgress(info.percent);
          setRenderStatus(info.message);
        },
        {
          totalRollLengthInches: rollHeightInches,
          costPer39InchesTk: ratePer39InchesTk,
          allowSplitParts: false,
        }
      );

      const totalBytes = parts.reduce((sum, p) => sum + p.blob.size, 0);
      setLastExportDetails({
        totalInches: rollHeightInches,
        costTk: estimatedCostTk,
        totalBytes,
        partCount: parts.length,
        filenames: parts.map((p) => p.filename),
      });

      if (parts.length === 1) {
        setProgress(98);
        setRenderStatus('Starting PNG download...');
        triggerBlobDownload(parts[0].blob, parts[0].filename);
        setProgress(100);
        setExportSuccess(
          `Downloaded ${parts[0].filename} (${rollHeightInches}" • ${estimatedCostTk} Tk • ${formatFileSizeMB(totalBytes)})`
        );
      } else {
        setSplitRollParts(parts);
        setRenderStatus(`Downloading ${parts.length} uncut 300 DPI PNG parts...`);
        setProgress(98);

        for (let i = 0; i < parts.length; i++) {
          triggerBlobDownload(parts[i].blob, parts[i].filename);
          if (i < parts.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, 450));
          }
        }

        setProgress(100);
        setExportSuccess(
          `Split roll exported into ${parts.length} uncut 300 DPI PNG parts (${rollHeightInches}" • ${estimatedCostTk} Tk • ${formatFileSizeMB(totalBytes)} total).`
        );
      }
    } catch (err: any) {
      console.error('PNG Export Error:', err);
      setExportError(`Error generating Roll PNG: ${err.message || 'Unknown error'}. Please try again.`);
    } finally {
      setRendering(false);
      setExportType(null);
    }
  };

  // Download all split 300 DPI Roll PNG parts together in a single ZIP archive
  const handleDownloadSplitPartsZip = async () => {
    if (splitRollParts.length === 0) return;
    try {
      setExportType('split-zip');
      setRendering(true);
      setExportError('');
      setRenderStatus(`Packaging ${splitRollParts.length} 300 DPI roll parts into ZIP...`);
      setProgress(20);

      const zip = new JSZip();
      for (let i = 0; i < splitRollParts.length; i++) {
        const part = splitRollParts[i];
        zip.file(part.filename, part.blob);
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' }, (metadata) => {
        setProgress(20 + Math.round((metadata.percent / 100) * 78));
      });

      const zipFilename = `${exportBaseFilename} - Parts.zip`;
      triggerBlobDownload(zipBlob, zipFilename);
      setProgress(100);
      setExportSuccess(
        `Downloaded ZIP archive (${rollHeightInches}" • ${estimatedCostTk} Tk • ${formatFileSizeMB(zipBlob.size)}): ${zipFilename}`
      );
    } catch (err: any) {
      console.error('Split Parts ZIP Error:', err);
      setExportError(`Error packaging split roll ZIP: ${err.message || 'Unknown error'}`);
    } finally {
      setRendering(false);
      setExportType(null);
    }
  };

  // Bulk Export Individual 300 DPI PNG Assets in ZIP
  const handleExportIndividualZip = async () => {
    try {
      if (canvasItems.length === 0) return;
      setExportType('zip');
      setRendering(true);
      setExportSuccess('');
      setExportError('');
      setRenderStatus(`Preparing chunked ZIP package for ${canvasItems.length} items at 300 DPI...`);
      setProgress(5);

      const zip = new JSZip();
      const folder = zip.folder("300DPI_INDIVIDUAL_DTF_ASSETS");

      for (let i = 0; i < canvasItems.length; i++) {
        const item = canvasItems[i];
        const label = item.customerName || item.number || 'ITEM';
        setRenderStatus(`Rendering 300 DPI Asset ${i + 1}/${canvasItems.length}: ${label}...`);

        const { blob, filename } = await generateIndividualItemPngBlob(item, 300);
        const indexedFilename = `${String(i + 1).padStart(3, '0')}_${filename}`;

        if (folder) {
          folder.file(indexedFilename, blob);
        } else {
          zip.file(indexedFilename, blob);
        }

        setProgress(10 + Math.round(((i + 1) / canvasItems.length) * 75));
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      setRenderStatus('Compressing ZIP archive...');
      setProgress(88);

      const zipBlob = await zip.generateAsync({ type: 'blob' }, (metadata) => {
        setProgress(88 + Math.round((metadata.percent / 100) * 10));
      });

      const zipFilename = `${exportBaseFilename} - Individual Assets.zip`;
      triggerBlobDownload(zipBlob, zipFilename);

      setProgress(100);
      setExportSuccess(`Successfully exported bulk ZIP package (${canvasItems.length} 300 DPI PNG assets • ${formatFileSizeMB(zipBlob.size)}): ${zipFilename}`);
    } catch (err: any) {
      console.error('ZIP Export Error:', err);
      setExportError(`Error generating ZIP archive: ${err.message || 'Unknown error'}`);
    } finally {
      setRendering(false);
      setExportType(null);
    }
  };

  // High-Res Printable 300 DPI PDF Export (band-composited for large rolls)
  const handleExportPDF = async () => {
    try {
      setExportType('pdf');
      setRendering(true);
      setExportSuccess('');
      setExportError('');
      setRenderStatus('Building 300 DPI PDF Graphics Layers...');
      setProgress(10);

      const parts = await generateHighResDtfParts(
        canvasItems,
        layoutSettings,
        300,
        (info) => {
          setProgress(Math.round(info.percent * 0.75));
          setRenderStatus(`PDF Layer: ${info.message}`);
        },
        {
          totalRollLengthInches: rollHeightInches,
          costPer39InchesTk: ratePer39InchesTk,
          allowSplitParts: rollHeightInches > 195,
        }
      );

      setRenderStatus(`Packaging continuous ${rollWidthInches}" 300 DPI PDF document...`);
      setProgress(82);

      const pdfW = rollWidthInches * 72;
      const singlePageSafe = rollHeightInches <= 195;

      const firstPageH = singlePageSafe ? rollHeightInches * 72 : parts[0].heightInches * 72;
      const pdf = new jsPDF({
        orientation: pdfW > firstPageH ? 'landscape' : 'portrait',
        unit: 'pt',
        format: [pdfW, firstPageH],
      });

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const imgData = await blobToDataUrl(part.blob);
        const pW = part.widthInches * 72;
        const pH = part.heightInches * 72;

        if (singlePageSafe) {
          pdf.addImage(imgData, 'PNG', 0, part.startYInches * 72, pW, pH);
        } else {
          if (i > 0) {
            pdf.addPage([pW, pH], pW > pH ? 'landscape' : 'portrait');
          }
          pdf.addImage(imgData, 'PNG', 0, 0, pW, pH);
        }
        setProgress(82 + Math.round(((i + 1) / parts.length) * 15));
      }

      const filename = `${exportBaseFilename}.pdf`;
      pdf.save(filename);

      setProgress(100);
      setExportSuccess(
        singlePageSafe
          ? `Exported ${rollWidthInches}" × ${rollHeightInches}" Roll PDF (${estimatedCostTk} Tk) at 300 DPI: ${filename}`
          : `Exported multi-page ${parts.length}-part ${rollWidthInches}" Roll PDF (${estimatedCostTk} Tk) at 300 DPI: ${filename}`
      );
    } catch (err: any) {
      console.error('PDF Export Error:', err);
      setExportError(`Error generating PDF: ${err.message || 'Unknown error'}`);
    } finally {
      setRendering(false);
      setExportType(null);
    }
  };

  // Printable Production Slip
  const handleExportJobSummary = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;

    const summaryHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>SPIDEY JERSEY - Production Job Summary Sheet</title>
          <style>
            body { font-family: monospace; padding: 30px; background: #fff; color: #000; }
            h1 { margin-bottom: 5px; font-size: 24px; }
            .header { border-bottom: 2px solid #000; padding-bottom: 15px; margin-bottom: 20px; }
            table { width: 100%; border-collapse: collapse; margin-top: 15px; }
            th, td { border: 1px solid #ccc; padding: 8px 12px; text-align: left; font-size: 12px; }
            th { background: #f0f0f0; }
            .badge { background: #eee; padding: 2px 6px; border-radius: 4px; font-weight: bold; }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>SPIDEY JERSEY - DTF PRINT JOB SUMMARY</h1>
            <p>Roll Width: ${rollWidthInches} Inches | Total Length: ${metrics.totalRollLengthInches}" (${metrics.totalRollLengthMeters}m) | Efficiency: ${metrics.efficiencyPercentage}%</p>
            <p>Generated Date: ${new Date().toLocaleString()} | Orders: ${orders.length} | Items: ${canvasItems.length}</p>
          </div>

          <h2>Cutters & Sorting Manifest</h2>
          <table>
            <thead>
              <tr>
                <th>Item #</th>
                <th>Type</th>
                <th>Customer Name</th>
                <th>Number</th>
                <th>Design Code</th>
                <th>Size</th>
                <th>Roll X, Y Position</th>
                <th>Dimensions</th>
              </tr>
            </thead>
            <tbody>
              ${canvasItems
                .map(
                  (item, i) => `
                <tr>
                  <td>${i + 1}</td>
                  <td><strong>${item.itemType.toUpperCase()}</strong></td>
                  <td>${item.customerName || '-'}</td>
                  <td>${item.number || '-'}</td>
                  <td><span class="badge">${item.designCode}</span></td>
                  <td>${item.garmentSize}</td>
                  <td>X: ${item.x}", Y: ${item.y}"</td>
                  <td>${item.width}" x ${item.height}"</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </body>
      </html>
    `;

    printWindow.document.write(summaryHtml);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 500);
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="bg-zinc-900 rounded-xl border border-zinc-800 p-8 shadow-2xl space-y-6">
        {/* Title */}
        <div className="flex items-center justify-between pb-6 border-b border-zinc-800">
          <div className="flex items-center space-x-3">
            <div className="p-3 bg-red-600/10 text-red-500 border border-red-500/30 rounded-xl">
              <Printer className="w-8 h-8" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white uppercase tracking-wider">
                High-Resolution DTF Export System
              </h1>
              <p className="text-xs text-zinc-400 font-mono mt-0.5">
                Ready for professional Direct-to-Film RIP software at 300 DPI with 100% transparent background.
              </p>
            </div>
          </div>
        </div>

        {/* Specs Overview */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 bg-zinc-950 p-5 rounded-lg border border-zinc-800 font-mono text-xs">
          <div className="space-y-1">
            <span className="text-zinc-500 text-[10px] uppercase">Roll Canvas Size</span>
            <div className="text-white font-bold text-base">{rollWidthInches}" × {rollHeightInches}"</div>
            <div className="text-zinc-500 text-[10px]">
              {Math.round(rollWidthInches * 300).toLocaleString()} × {Math.round(rollHeightInches * 300).toLocaleString()} px (300 DPI)
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-zinc-500 text-[10px] uppercase">Est. Print Cost (Tk)</span>
            <div className="text-emerald-400 font-bold text-base">{estimatedCostTk} Tk</div>
            <div className="text-zinc-500 text-[10px]">
              Rate: {ratePer39InchesTk} Tk / 39" ({(ratePer39InchesTk / 39).toFixed(2)} Tk/in)
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-zinc-500 text-[10px] uppercase">Total Sheet Items</span>
            <div className="text-red-400 font-bold text-base">
              {metrics.totalNamesCount} Names + {metrics.totalNumbersCount} Numbers
            </div>
            <div className="text-zinc-500 text-[10px]">{orders.length} Customer Orders</div>
          </div>

          <div className="space-y-1">
            <span className="text-zinc-500 text-[10px] uppercase">
              {lastExportDetails ? 'Downloaded PNG Size' : 'Film Efficiency'}
            </span>
            {lastExportDetails ? (
              <>
                <div className="text-cyan-400 font-bold text-base">
                  {formatFileSizeMB(lastExportDetails.totalBytes)}
                </div>
                <div className="text-zinc-500 text-[10px]">
                  {lastExportDetails.partCount === 1
                    ? 'Single 300 DPI PNG'
                    : `${lastExportDetails.partCount} Uncut PNG Parts`}
                </div>
              </>
            ) : (
              <>
                <div className="text-emerald-400 font-bold text-base">{metrics.efficiencyPercentage}%</div>
                <div className="text-zinc-500 text-[10px]">~{metrics.estimatedPrintTimeMinutes} Mins Print Time</div>
              </>
            )}
          </div>
        </div>

        {/* Progress Bar during Rendering */}
        {rendering && (
          <div className="bg-zinc-950 p-6 rounded-lg border border-red-500/30 space-y-3">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-red-400 font-bold flex items-center space-x-2">
                <Sparkles className="w-4 h-4 animate-spin" />
                <span>{renderStatus}</span>
              </span>
              <span className="text-white font-bold">{progress}%</span>
            </div>
            <div className="w-full bg-zinc-900 rounded-full h-3 overflow-hidden border border-zinc-800">
              <div
                className="bg-red-600 h-full transition-all duration-300 rounded-full"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {/* Export Error Banner */}
        {exportError && (
          <div className="bg-red-950/40 border border-red-500/40 p-4 rounded-lg flex items-center justify-between gap-3 text-red-300 text-xs font-mono">
            <div className="flex items-center space-x-3">
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
              <span>{exportError}</span>
            </div>
            <button
              type="button"
              onClick={() => setExportError('')}
              className="px-2 py-1 text-[10px] uppercase tracking-wider text-red-200 hover:text-white bg-red-900/40 hover:bg-red-900/70 rounded border border-red-500/30 shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Export Success Banner */}
        {exportSuccess && (
          <div className="bg-emerald-950/40 border border-emerald-500/30 p-4 rounded-lg space-y-2.5 text-emerald-300 text-xs font-mono">
            <div className="flex items-center space-x-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <span>{exportSuccess}</span>
            </div>
            {lastExportDetails && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-emerald-500/20 text-[11px]">
                <div className="bg-zinc-950/80 px-3 py-2 rounded border border-emerald-500/20">
                  <span className="text-zinc-400 block text-[10px] uppercase">Total Inches</span>
                  <strong className="text-white">{lastExportDetails.totalInches}"</strong>
                </div>
                <div className="bg-zinc-950/80 px-3 py-2 rounded border border-emerald-500/20">
                  <span className="text-zinc-400 block text-[10px] uppercase">Estimated Cost</span>
                  <strong className="text-emerald-400">{lastExportDetails.costTk} Tk</strong>
                </div>
                <div className="bg-zinc-950/80 px-3 py-2 rounded border border-emerald-500/20">
                  <span className="text-zinc-400 block text-[10px] uppercase">File Size</span>
                  <strong className="text-cyan-300">{formatFileSizeMB(lastExportDetails.totalBytes)}</strong>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Split 300 DPI Roll Parts Panel (Large Roll Exports) */}
        {splitRollParts.length > 1 && (
          <div className="bg-zinc-950 p-5 rounded-xl border border-emerald-500/30 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-zinc-800">
              <div>
                <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                  {splitRollParts.length} Uncut 300 DPI Roll Parts Ready
                </h3>
                <p className="text-xs text-zinc-400 font-mono mt-0.5">
                  Each part keeps full 300 DPI print quality and splits only on empty row gaps so no name or number is cut.
                </p>
              </div>
              <button
                type="button"
                disabled={rendering}
                onClick={handleDownloadSplitPartsZip}
                className="py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold uppercase tracking-wider rounded-lg transition-all flex items-center justify-center space-x-2 shrink-0"
              >
                {exportType === 'split-zip' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                    <span>Packaging Parts ZIP...</span>
                  </>
                ) : (
                  <>
                    <Archive className="w-4 h-4" />
                    <span>Download All Parts (ZIP)</span>
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {splitRollParts.map((part) => (
                <div
                  key={part.partNumber}
                  className="bg-zinc-900/90 border border-zinc-800 rounded-lg p-3.5 flex flex-col justify-between gap-3 font-mono text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-white font-bold">
                        Part {part.partNumber} of {part.totalParts}
                      </span>
                      <span className="text-emerald-400 text-[10px]">
                        {(part.blob.size / (1024 * 1024)).toFixed(1)} MB
                      </span>
                    </div>
                    <div className="text-zinc-400 text-[11px]">
                      {part.widthInches}" × {part.heightInches}" @ 300 DPI
                    </div>
                    <div className="text-zinc-500 text-[10px]">
                      {part.itemCount} items (Y: {part.startYInches}" – {part.endYInches}")
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={rendering}
                    onClick={() => {
                      try {
                        setExportError('');
                        triggerBlobDownload(part.blob, part.filename);
                      } catch (err: any) {
                        setExportError(`Could not download ${part.filename}: ${err.message || 'Unknown error'}`);
                      }
                    }}
                    className="w-full py-2 px-3 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-100 text-[11px] font-bold uppercase tracking-wider rounded border border-zinc-700 transition-colors flex items-center justify-center space-x-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-red-400" />
                    <span>Download PNG</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Action Export Buttons Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 pt-4">
          {/* PNG Export */}
          <div className="bg-zinc-950 p-6 rounded-xl border border-zinc-800 hover:border-zinc-700 transition-all flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="p-3 bg-red-600/10 text-red-400 border border-red-500/30 rounded-lg w-fit">
                <FileImage className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white uppercase tracking-wider">300 DPI Roll PNG</h3>
                <p className="text-xs text-zinc-400 font-mono mt-1">
                  Single continuous {rollWidthInches}" transparent PNG at 300 DPI ({Math.round(rollWidthInches * 300).toLocaleString()} px wide). Fast render up to {getSafeSingleCanvasMaxInches(rollWidthInches, 300)}" and automatic strip streaming for longer rolls (390"+) — no splitting.
                </p>
              </div>

              <div className="bg-zinc-900/80 border border-zinc-800 rounded-lg p-2.5 font-mono text-[10px] space-y-1">
                <div className="flex justify-between">
                  <span className="text-zinc-400">Total Length:</span>
                  <strong className="text-white">{rollHeightInches}"</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Cost ({ratePer39InchesTk} Tk/39"):</span>
                  <strong className="text-emerald-400">{estimatedCostTk} Tk</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">File Size:</span>
                  <strong className="text-cyan-300">
                    {lastExportDetails ? formatFileSizeMB(lastExportDetails.totalBytes) : 'Calculated on export'}
                  </strong>
                </div>
                <div className="pt-1 border-t border-zinc-800 text-zinc-500 truncate" title={`${exportBaseFilename}.png`}>
                  {exportBaseFilename}.png
                </div>
              </div>
            </div>

            <button
              disabled={rendering || canvasItems.length === 0}
              onClick={handleExportPNG}
              className="w-full py-3 px-4 bg-red-600 hover:bg-red-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold uppercase tracking-wider rounded-lg shadow-lg shadow-red-900/20 transition-all flex items-center justify-center space-x-2"
            >
              {exportType === 'png' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-white" />
                  <span>Processing Roll PNG...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Download Roll PNG</span>
                </>
              )}
            </button>
          </div>

          {/* Bulk Individual PNG Assets ZIP Package */}
          <div className="bg-zinc-950 p-6 rounded-xl border border-rose-500/30 hover:border-rose-500/50 transition-all flex flex-col justify-between space-y-4">
            <div>
              <div className="p-3 bg-rose-500/10 text-rose-400 border border-rose-500/30 rounded-lg w-fit mb-3">
                <Archive className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">Bulk Individual PNG Assets (ZIP)</h3>
              <p className="text-xs text-zinc-400 font-mono mt-1">
                Optimized chunked export generating individual 300 DPI transparent PNG files for all {canvasItems.length} items in a ZIP package.
              </p>
            </div>

            <button
              disabled={rendering || canvasItems.length === 0}
              onClick={handleExportIndividualZip}
              className="w-full py-3 px-4 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold uppercase tracking-wider rounded-lg shadow-lg shadow-rose-900/20 transition-all flex items-center justify-center space-x-2"
            >
              {exportType === 'zip' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-white" />
                  <span>Packaging Assets ZIP...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Download Assets ZIP</span>
                </>
              )}
            </button>
          </div>

          {/* PDF Export */}
          <div className="bg-zinc-950 p-6 rounded-xl border border-zinc-800 hover:border-zinc-700 transition-all flex flex-col justify-between space-y-4">
            <div>
              <div className="p-3 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 rounded-lg w-fit mb-3">
                <FileText className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">Vector Printable PDF</h3>
              <p className="text-xs text-zinc-400 font-mono mt-1">
                High-resolution continuous {rollWidthInches}" wide PDF document mapped precisely to physical print dimensions.
              </p>
            </div>

            <button
              disabled={rendering || canvasItems.length === 0}
              onClick={handleExportPDF}
              className="w-full py-3 px-4 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-200 border border-zinc-800 text-xs font-bold uppercase tracking-wider rounded-lg transition-all flex items-center justify-center space-x-2"
            >
              {exportType === 'pdf' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                  <span>Processing PDF...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 text-emerald-400" />
                  <span>Download PDF</span>
                </>
              )}
            </button>
          </div>

          {/* Job Manifest Slip */}
          <div className="bg-zinc-950 p-6 rounded-xl border border-zinc-800 hover:border-zinc-700 transition-all flex flex-col justify-between space-y-4">
            <div>
              <div className="p-3 bg-zinc-900 text-zinc-300 border border-zinc-800 rounded-lg w-fit mb-3">
                <Scissors className="w-6 h-6 text-red-400" />
              </div>
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">Production Sorting Slip</h3>
              <p className="text-xs text-zinc-400 font-mono mt-1">
                Printable order list with roll coordinates for cutters and warehouse sorting staff.
              </p>
            </div>

            <button
              onClick={handleExportJobSummary}
              className="w-full py-3 px-4 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 text-xs font-bold uppercase tracking-wider rounded-lg border border-zinc-800 transition-all flex items-center justify-center space-x-2"
            >
              <Printer className="w-4 h-4 text-red-400" />
              <span>Print Sorting Manifest</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
