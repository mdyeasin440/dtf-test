import React, { useState } from 'react';
import { Download, MonitorSmartphone, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Hide when already running inside the installed standalone app window
  if (isInstalled) {
    return null;
  }

  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;

  const handleClick = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'unavailable') {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title="Install Spidey Jersey as an App"
        className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-red-600/15 hover:bg-red-600 text-red-300 hover:text-white border border-red-500/40 hover:border-red-500 text-[11px] sm:text-xs font-bold uppercase tracking-wider transition-all shadow-sm shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Install App</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-700 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-zinc-950/70">
              <div className="flex items-center gap-3">
                <img
                  src="/icon.svg"
                  alt="Spidey Jersey"
                  className="w-9 h-9 rounded-lg shrink-0"
                />
                <div>
                  <h3 className="text-sm font-black uppercase tracking-wide text-white">
                    Install Spidey Jersey
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Open in its own window with a shortcut
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm text-zinc-300">
              {isIOS ? (
                <div className="space-y-2.5">
                  <p className="font-semibold text-white flex items-center gap-2">
                    <Share className="w-4 h-4 text-red-400" />
                    On iPhone / iPad (Safari):
                  </p>
                  <ol className="list-decimal list-inside space-y-1.5 text-xs text-zinc-300 leading-relaxed">
                    <li>Tap the <strong>Share</strong> button in Safari&apos;s toolbar.</li>
                    <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                    <li>Tap <strong>Add</strong> to create the Spidey Jersey app icon.</li>
                  </ol>
                </div>
              ) : (
                <div className="space-y-3">
                  {isInIframe && (
                    <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-200 leading-relaxed">
                      You are viewing inside an embedded preview. Open the app URL directly in a normal Chrome tab first, then click <strong>Install App</strong>.
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <p className="font-semibold text-white flex items-center gap-2 text-xs uppercase tracking-wider">
                      <MonitorSmartphone className="w-4 h-4 text-red-400" />
                      Chrome on Laptop / Desktop:
                    </p>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      Click the <strong>Install</strong> icon on the right side of Chrome&apos;s address bar, or open Chrome menu (<strong>⋮</strong>) → <strong>Cast, save, and share</strong> → <strong>Install Spidey Jersey...</strong>
                    </p>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-zinc-800">
                    <p className="font-semibold text-white text-xs uppercase tracking-wider">
                      Chrome on Android Phone:
                    </p>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      Tap Chrome menu (<strong>⋮</strong>) at the top right and select <strong>Add to home screen</strong> → <strong>Install</strong>.
                    </p>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold uppercase tracking-wider transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
