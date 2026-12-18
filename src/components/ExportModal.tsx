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
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
      <div className="bento-shell p-4 sm:p-6 lg:p-8 space-y-6">
        {/* Title */}
        <div className="flex items-center justify-between pb-5 border-b border-white/[0.06]">
          <div className="flex items-center gap-3.5">
            <div className="p-3 bg-[#2E2E2E] text-[#F25623] border border-white/[0.08] rounded-2xl shadow-sm">
              <Printer className="w-7 h-7" strokeWidth={1.75} />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-[#DEDEDE] tracking-tight">
                High-Resolution DTF Export System
              </h1>
              <p className="text-xs text-[#9E9E9E] mt-0.5">
                Ready for professional Direct-to-Film RIP software at 300 DPI with 100% transparent background.
              </p>
            </div>
          </div>
        </div>

        {/* Specs Overview */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 bento-well p-5 font-mono tabular-nums text-xs">
          <div className="space-y-1">
            <span className="text-[#8E8E8E] text-[10px] uppercase tracking-wider">Roll Canvas Size</span>
            <div className="text-white font-bold text-base">{rollWidthInches}" × {rollHeightInches}"</div>
            <div className="text-[#8E8E8E] text-[11px]">
              {Math.round(rollWidthInches * 300).toLocaleString()} × {Math.round(rollHeightInches * 300).toLocaleString()} px (300 DPI)
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-[#8E8E8E] text-[10px] uppercase tracking-wider">Est. Print Cost (Tk)</span>
            <div className="text-[#7CD4A0] font-bold text-base">{estimatedCostTk} Tk</div>
            <div className="text-[#8E8E8E] text-[11px]">
              Rate: {ratePer39InchesTk} Tk / 39" ({(ratePer39InchesTk / 39).toFixed(2)} Tk/in)
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-[#8E8E8E] text-[10px] uppercase tracking-wider">Total Sheet Items</span>
            <div className="text-[#F25623] font-bold text-base">
              {metrics.totalNamesCount} Names + {metrics.totalNumbersCount} Numbers
            </div>
            <div className="text-[#8E8E8E] text-[11px]">{orders.length} Customer Orders</div>
          </div>

          <div className="space-y-1">
            <span className="text-[#8E8E8E] text-[10px] uppercase tracking-wider">
              {lastExportDetails ? 'Downloaded PNG Size' : 'Film Efficiency'}
            </span>
            {lastExportDetails ? (
              <>
                <div className="text-[#DEDEDE] font-bold text-base">
                  {formatFileSizeMB(lastExportDetails.totalBytes)}
                </div>
                <div className="text-[#8E8E8E] text-[11px]">
                  {lastExportDetails.partCount === 1
                    ? 'Single 300 DPI PNG'
                    : `${lastExportDetails.partCount} Uncut PNG Parts`}
                </div>
              </>
            ) : (
              <>
                <div className="text-[#7CD4A0] font-bold text-base">{metrics.efficiencyPercentage}%</div>
                <div className="text-[#8E8E8E] text-[11px]">~{metrics.estimatedPrintTimeMinutes} Mins Print Time</div>
              </>
            )}
          </div>
        </div>

        {/* Progress Bar during Rendering */}
        {rendering && (
          <div className="bento-well p-5 border border-[#F25623]/30 space-y-3">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-[#F25623] font-semibold flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                <span>{renderStatus}</span>
              </span>
              <span className="text-[#DEDEDE] font-bold tabular-nums">{progress}%</span>
            </div>
            <div className="w-full bg-[#141414] rounded-full h-2.5 overflow-hidden border border-white/[0.06]">
              <div
                className="bg-[#F25623] h-full transition-all duration-300 rounded-full"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {/* Export Error Banner */}
        {exportError && (
          <div className="bg-[#EB5757]/10 border border-[#EB5757]/30 p-4 rounded-2xl flex items-center justify-between gap-3 text-[#F29B9B] text-xs font-mono">
            <div className="flex items-center gap-3">
              <AlertCircle className="w-5 h-5 text-[#EB5757] shrink-0" strokeWidth={1.75} />
              <span>{exportError}</span>
            </div>
            <button
              type="button"
              onClick={() => setExportError('')}
              className="px-2.5 py-1 text-[11px] text-[#DEDEDE] hover:text-white bg-[#EB5757]/20 hover:bg-[#EB5757]/35 rounded-xl shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Export Success Banner */}
        {exportSuccess && (
          <div className="bg-[#6FCF97]/10 border border-[#6FCF97]/25 p-4 rounded-2xl space-y-3 text-[#98E2B7] text-xs font-mono">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-[#7CD4A0] shrink-0" strokeWidth={1.75} />
              <span>{exportSuccess}</span>
            </div>
            {lastExportDetails && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2.5 border-t border-[#6FCF97]/20 text-[11px]">
                <div className="bg-[#1A1A1A] px-3.5 py-2.5 rounded-xl border border-white/[0.06]">
                  <span className="text-[#8E8E8E] block text-[10px] uppercase">Total Inches</span>
                  <strong className="text-[#DEDEDE]">{lastExportDetails.totalInches}"</strong>
                </div>
                <div className="bg-[#1A1A1A] px-3.5 py-2.5 rounded-xl border border-white/[0.06]">
                  <span className="text-[#8E8E8E] block text-[10px] uppercase">Estimated Cost</span>
                  <strong className="text-[#7CD4A0]">{lastExportDetails.costTk} Tk</strong>
                </div>
                <div className="bg-[#1A1A1A] px-3.5 py-2.5 rounded-xl border border-white/[0.06]">
                  <span className="text-[#8E8E8E] block text-[10px] uppercase">File Size</span>
                  <strong className="text-[#DEDEDE]">{formatFileSizeMB(lastExportDetails.totalBytes)}</strong>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Split 300 DPI Roll Parts Panel (Large Roll Exports) */}
        {splitRollParts.length > 1 && (
          <div className="bento-well p-5 border border-[#6FCF97]/25 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-white/[0.06]">
              <div>
                <h3 className="text-sm font-bold text-[#DEDEDE]">
                  {splitRollParts.length} Uncut 300 DPI Roll Parts Ready
                </h3>
                <p className="text-xs text-[#9E9E9E] mt-0.5">
                  Each part keeps full 300 DPI print quality and splits only on empty row gaps so no name or number is cut.
                </p>
              </div>
              <button
                type="button"
                disabled={rendering}
                onClick={handleDownloadSplitPartsZip}
                title="Download all uncut parts in a ZIP archive"
                className="py-2.5 px-4 bg-[#363636] hover:bg-[#4D4D4D] disabled:opacity-50 disabled:cursor-not-allowed text-[#DEDEDE] text-xs font-semibold rounded-xl border border-white/[0.08] transition-all flex items-center justify-center gap-2 shrink-0 cursor-pointer"
              >
                {exportType === 'split-zip' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[#F25623]" strokeWidth={1.75} />
                    <span>Packaging Parts ZIP...</span>
                  </>
                ) : (
                  <>
                    <Archive className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                    <span>Download All Parts (ZIP)</span>
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {splitRollParts.map((part) => (
                <div
                  key={part.partNumber}
                  className="bg-[#252525] border border-white/[0.06] rounded-2xl p-3.5 flex flex-col justify-between gap-3 font-mono text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[#DEDEDE] font-bold">
                        Part {part.partNumber} of {part.totalParts}
                      </span>
                      <span className="text-[#7CD4A0] text-[10px]">
                        {(part.blob.size / (1024 * 1024)).toFixed(1)} MB
                      </span>
                    </div>
                    <div className="text-[#A8A8A8] text-[11px]">
                      {part.widthInches}" × {part.heightInches}" @ 300 DPI
                    </div>
                    <div className="text-[#7F7F7F] text-[10px]">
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
                    className="w-full py-2 px-3 bg-[#353535] hover:bg-[#4D4D4D] disabled:opacity-50 text-[#DEDEDE] text-[11px] font-semibold rounded-xl border border-white/[0.06] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />
                    <span>Download PNG</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Action Export Buttons Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
          {/* PNG Export (Primary #F25623 Action) */}
          <div className="bento-card p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="p-3 bg-[#F25623]/15 text-[#F25623] border border-[#F25623]/25 rounded-2xl w-fit">
                <FileImage className="w-6 h-6" strokeWidth={1.75} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#DEDEDE]">300 DPI Roll PNG</h3>
                <p className="text-xs text-[#9E9E9E] mt-1 leading-relaxed">
                  Single continuous {rollWidthInches}" transparent PNG at 300 DPI ({Math.round(rollWidthInches * 300).toLocaleString()} px wide). Fast render up to {getSafeSingleCanvasMaxInches(rollWidthInches, 300)}" and automatic strip streaming for longer rolls (390"+) — no splitting.
                </p>
              </div>

              <div className="bg-[#1B1B1B] border border-white/[0.06] rounded-2xl p-3 font-mono tabular-nums text-[10px] space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-[#8E8E8E]">Total Length:</span>
                  <strong className="text-[#DEDEDE]">{rollHeightInches}"</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#8E8E8E]">Cost ({ratePer39InchesTk} Tk/39"):</span>
                  <strong className="text-[#7CD4A0]">{estimatedCostTk} Tk</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#8E8E8E]">File Size:</span>
                  <strong className="text-[#DEDEDE]">
                    {lastExportDetails ? formatFileSizeMB(lastExportDetails.totalBytes) : 'Calculated on export'}
                  </strong>
                </div>
                <div className="pt-1.5 border-t border-white/[0.06] text-[#7F7F7F] truncate" title={`${exportBaseFilename}.png`}>
                  {exportBaseFilename}.png
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={rendering || canvasItems.length === 0}
              onClick={handleExportPNG}
              title="Download single transparent 300 DPI Roll PNG"
              className="w-full py-3 px-4 bg-[#F25623] hover:bg-[#FF6B3D] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-2xl shadow-sm transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98]"
            >
              {exportType === 'png' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-white" strokeWidth={1.75} />
                  <span>Processing Roll PNG...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" strokeWidth={1.75} />
                  <span>Download Roll PNG</span>
                </>
              )}
            </button>
          </div>

          {/* Bulk Individual PNG Assets ZIP Package */}
          <div className="bento-card p-5 flex flex-col justify-between space-y-4">
            <div>
              <div className="p-3 bg-[#363636] text-[#DEDEDE] border border-white/[0.06] rounded-2xl w-fit mb-3">
                <Archive className="w-6 h-6" strokeWidth={1.75} />
              </div>
              <h3 className="text-sm font-bold text-[#DEDEDE]">Bulk Individual PNG Assets (ZIP)</h3>
              <p className="text-xs text-[#9E9E9E] mt-1 leading-relaxed">
                Optimized chunked export generating individual 300 DPI transparent PNG files for all {canvasItems.length} items in a ZIP package.
              </p>
            </div>

            <button
              type="button"
              disabled={rendering || canvasItems.length === 0}
              onClick={handleExportIndividualZip}
              title="Download individual transparent PNGs packaged as a ZIP archive"
              className="w-full py-3 px-4 bg-[#383838] hover:bg-[#4D4D4D] disabled:opacity-50 disabled:cursor-not-allowed text-[#DEDEDE] border border-white/[0.08] text-xs font-semibold rounded-2xl transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98]"
            >
              {exportType === 'zip' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#F25623]" strokeWidth={1.75} />
                  <span>Packaging Assets ZIP...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                  <span>Download Assets ZIP</span>
                </>
              )}
            </button>
          </div>

          {/* PDF Export */}
          <div className="bento-card p-5 flex flex-col justify-between space-y-4">
            <div>
              <div className="p-3 bg-[#6FCF97]/12 text-[#7CD4A0] border border-[#6FCF97]/25 rounded-2xl w-fit mb-3">
                <FileText className="w-6 h-6" strokeWidth={1.75} />
              </div>
              <h3 className="text-sm font-bold text-[#DEDEDE]">Vector Printable PDF</h3>
              <p className="text-xs text-[#9E9E9E] mt-1 leading-relaxed">
                High-resolution continuous {rollWidthInches}" wide PDF document mapped precisely to physical print dimensions.
              </p>
            </div>

            <button
              type="button"
              disabled={rendering || canvasItems.length === 0}
              onClick={handleExportPDF}
              title="Download printable PDF document"
              className="w-full py-3 px-4 bg-[#383838] hover:bg-[#4D4D4D] disabled:opacity-50 disabled:cursor-not-allowed text-[#DEDEDE] border border-white/[0.08] text-xs font-semibold rounded-2xl transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98]"
            >
              {exportType === 'pdf' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#7CD4A0]" strokeWidth={1.75} />
                  <span>Processing PDF...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 text-[#7CD4A0]" strokeWidth={1.75} />
                  <span>Download PDF</span>
                </>
              )}
            </button>
          </div>

          {/* Job Manifest Slip */}
          <div className="bento-card p-5 flex flex-col justify-between space-y-4">
            <div>
              <div className="p-3 bg-[#363636] text-[#DEDEDE] border border-white/[0.06] rounded-2xl w-fit mb-3">
                <Scissors className="w-6 h-6" strokeWidth={1.75} />
              </div>
              <h3 className="text-sm font-bold text-[#DEDEDE]">Production Sorting Slip</h3>
              <p className="text-xs text-[#9E9E9E] mt-1 leading-relaxed">
                Printable order list with roll coordinates for cutters and warehouse sorting staff.
              </p>
            </div>

            <button
              type="button"
              onClick={handleExportJobSummary}
              title="Print sorting manifest slip with roll coordinates"
              className="w-full py-3 px-4 bg-[#383838] hover:bg-[#4D4D4D] text-[#DEDEDE] text-xs font-semibold rounded-2xl border border-white/[0.08] transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98]"
            >
              <Printer className="w-4 h-4 text-[#DEDEDE]" strokeWidth={1.75} />
              <span>Print Sorting Manifest</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
