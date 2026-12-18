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
        className="flex items-center gap-1.5 px-3 py-2 rounded-2xl bg-[#2C2C2C] hover:bg-[#3A3A3A] text-[#DEDEDE] hover:text-white border border-white/[0.08] text-[11px] sm:text-xs font-semibold transition-all duration-200 shadow-sm shrink-0 cursor-pointer active:scale-[0.98]"
      >
        <Download className="w-3.5 h-3.5 text-[#F25623] shrink-0" strokeWidth={1.75} />
        <span>Install App</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[#242424] border border-white/[0.08] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07] bg-[#1E1E1E]">
              <div className="flex items-center gap-3">
                <img
                  src="/icon.svg"
                  alt="Spidey Jersey"
                  className="w-10 h-10 rounded-xl shrink-0"
                />
                <div>
                  <h3 className="text-sm font-bold text-[#DEDEDE]">
                    Install Spidey Jersey
                  </h3>
                  <p className="text-[11px] text-[#9A9A9A]">
                    Open in its own window with a shortcut
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                title="Close Install Instructions"
                className="p-2 rounded-xl text-[#9A9A9A] hover:text-[#DEDEDE] hover:bg-[#353535] transition-colors cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm text-[#CCCCCC]">
              {isIOS ? (
                <div className="space-y-2.5">
                  <p className="font-semibold text-[#DEDEDE] flex items-center gap-2">
                    <Share className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                    On iPhone / iPad (Safari):
                  </p>
                  <ol className="list-decimal list-inside space-y-1.5 text-xs text-[#BDBDBD] leading-relaxed">
                    <li>Tap the <strong className="text-[#DEDEDE]">Share</strong> button in Safari&apos;s toolbar.</li>
                    <li>Scroll down and tap <strong className="text-[#DEDEDE]">Add to Home Screen</strong>.</li>
                    <li>Tap <strong className="text-[#DEDEDE]">Add</strong> to create the Spidey Jersey app icon.</li>
                  </ol>
                </div>
              ) : (
                <div className="space-y-3">
                  {isInIframe && (
                    <div className="rounded-2xl bg-[#E8C468]/10 border border-[#E8C468]/25 px-3.5 py-2.5 text-xs text-[#E8C468] leading-relaxed">
                      You are viewing inside an embedded preview. Open the app URL directly in a normal Chrome tab first, then click <strong>Install App</strong>.
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <p className="font-semibold text-[#DEDEDE] flex items-center gap-2 text-xs">
                      <MonitorSmartphone className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                      Chrome on Laptop / Desktop:
                    </p>
                    <p className="text-xs text-[#BDBDBD] leading-relaxed">
                      Click the <strong className="text-[#DEDEDE]">Install</strong> icon on the right side of Chrome&apos;s address bar, or open Chrome menu (<strong>⋮</strong>) → <strong className="text-[#DEDEDE]">Cast, save, and share</strong> → <strong className="text-[#DEDEDE]">Install Spidey Jersey...</strong>
                    </p>
                  </div>

                  <div className="space-y-1.5 pt-3 border-t border-white/[0.06]">
                    <p className="font-semibold text-[#DEDEDE] text-xs">
                      Chrome on Android Phone:
                    </p>
                    <p className="text-xs text-[#BDBDBD] leading-relaxed">
                      Tap Chrome menu (<strong>⋮</strong>) at the top right and select <strong className="text-[#DEDEDE]">Add to home screen</strong> → <strong className="text-[#DEDEDE]">Install</strong>.
                    </p>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full py-2.5 rounded-2xl bg-[#F25623] hover:bg-[#FF6B3D] text-white text-xs font-semibold transition-all duration-200 cursor-pointer active:scale-[0.98]"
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
