import { ArrowLeft, Check, Download, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

interface LogoAsset {
  id: string;
  name: string;
  subtitle: string;
  svgFilename: string;
  pngFilename: string;
  svg: string;
  previewBg: string;
}

const LOGOS: LogoAsset[] = [
  {
    id: 'mark-dark',
    name: 'TWIBE Icon (Dark)',
    subtitle: 'True-black square icon mark for profiles and app launchers.',
    svgFilename: 'twibe-icon-dark.svg',
    pngFilename: 'twibe-icon-dark.png',
    previewBg: '#000000',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">
  <rect width="512" height="512" fill="#000000"/>
  <rect x="64" y="64" width="384" height="384" rx="108" fill="#FFFFFF" fill-opacity="0.06" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="6"/>
  <circle cx="204" cy="256" r="84" stroke="#0A84FF" stroke-width="32"/>
  <circle cx="308" cy="256" r="84" stroke="#FFFFFF" stroke-opacity="0.92" stroke-width="30"/>
  <circle cx="256" cy="256" r="28" fill="#0A84FF"/>
</svg>`,
  },
  {
    id: 'mark-light',
    name: 'TWIBE Icon (Light)',
    subtitle: 'Clean light icon mark suited for bright backgrounds and print.',
    svgFilename: 'twibe-icon-light.svg',
    pngFilename: 'twibe-icon-light.png',
    previewBg: '#F2F4F8',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">
  <rect width="512" height="512" fill="#F2F4F8"/>
  <rect x="64" y="64" width="384" height="384" rx="108" fill="#FFFFFF" stroke="#0F172A" stroke-opacity="0.12" stroke-width="6"/>
  <circle cx="204" cy="256" r="84" stroke="#0071E3" stroke-width="32"/>
  <circle cx="308" cy="256" r="84" stroke="#0F172A" stroke-opacity="0.88" stroke-width="30"/>
  <circle cx="256" cy="256" r="28" fill="#0071E3"/>
</svg>`,
  },
  {
    id: 'wordmark-dark',
    name: 'TWIBE Wordmark',
    subtitle: 'Minimal dark wordmark badge ready for social profiles.',
    svgFilename: 'twibe-wordmark-dark.svg',
    pngFilename: 'twibe-wordmark-dark.png',
    previewBg: '#000000',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">
  <rect width="512" height="512" fill="#000000"/>
  <circle cx="222" cy="208" r="46" stroke="#0A84FF" stroke-width="18"/>
  <circle cx="290" cy="208" r="46" stroke="#FFFFFF" stroke-opacity="0.92" stroke-width="17"/>
  <circle cx="256" cy="208" r="15" fill="#0A84FF"/>
  <text x="256" y="346" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system, BlinkMacSystemFont, 'Plus Jakarta Sans', 'Segoe UI', sans-serif" font-size="76" font-weight="700" letter-spacing="10">TWIBE</text>
</svg>`,
  },
];

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function LogosPage() {
  const [previewShape, setPreviewShape] = useState<'circle' | 'square'>('circle');
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<string | null>(null);

  const handleDownloadSvg = (logo: LogoAsset) => {
    const key = `${logo.id}-svg`;
    setDownloading(key);
    try {
      const blob = new Blob([logo.svg], { type: 'image/svg+xml;charset=utf-8' });
      triggerBlobDownload(blob, logo.svgFilename);
      setDownloaded(key);
      window.setTimeout(() => setDownloaded((prev) => (prev === key ? null : prev)), 2000);
    } finally {
      setDownloading(null);
    }
  };

  const handleDownloadPng = async (logo: LogoAsset) => {
    const key = `${logo.id}-png`;
    setDownloading(key);
    try {
      const svgBlob = new Blob([logo.svg], { type: 'image/svg+xml;charset=utf-8' });
      const svgUrl = URL.createObjectURL(svgBlob);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Image load failed'));
        img.src = svgUrl;
      });
      const size = 1024;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(img, 0, 0, size, size);
      URL.revokeObjectURL(svgUrl);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png', 1));
      if (!blob) throw new Error('PNG conversion failed');
      triggerBlobDownload(blob, logo.pngFilename);
      setDownloaded(key);
      window.setTimeout(() => setDownloaded((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      handleDownloadSvg(logo);
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[var(--canvas)] px-4 py-8 text-[var(--text-primary)] sm:px-6 sm:py-12">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Link
              to="/"
              className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back home
            </Link>
            <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
              TWIBE Brand Assets
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Clean 1:1 TWIBE marks ready to download as high-resolution PNG or vector SVG.
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Preview crop shape"
            className="liquid-segmented inline-flex w-fit items-center gap-1 rounded-full p-1"
          >
            <button
              type="button"
              role="radio"
              aria-checked={previewShape === 'circle'}
              onClick={() => setPreviewShape('circle')}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                previewShape === 'circle'
                  ? 'liquid-segmented-active'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Circle crop
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={previewShape === 'square'}
              onClick={() => setPreviewShape('square')}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                previewShape === 'square'
                  ? 'liquid-segmented-active'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Full square
            </button>
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {LOGOS.map((logo) => {
            const pngKey = `${logo.id}-png`;
            const svgKey = `${logo.id}-svg`;
            const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(logo.svg)}`;
            return (
              <article key={logo.id} className="liquid-surface flex flex-col rounded-3xl p-5">
                <div className="flex aspect-square items-center justify-center rounded-2xl bg-[var(--surface-subtle)] p-6">
                  <img
                    src={dataUri}
                    alt={`${logo.name} logo`}
                    style={{ backgroundColor: logo.previewBg }}
                    className={`h-full w-full object-cover shadow-sm transition-all duration-300 ${
                      previewShape === 'circle' ? 'rounded-full' : 'rounded-2xl'
                    }`}
                  />
                </div>

                <div className="mt-4 flex-1">
                  <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">{logo.name}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">{logo.subtitle}</p>
                </div>

                <div className="mt-4 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadPng(logo)}
                    disabled={downloading === pngKey}
                    className="liquid-btn-primary inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-60"
                  >
                    {downloading === pngKey ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : downloaded === pngKey ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    {downloaded === pngKey ? 'PNG Downloaded' : 'Download PNG (1024×1024)'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadSvg(logo)}
                    disabled={downloading === svgKey}
                    className="liquid-btn-secondary inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full px-4 text-xs font-medium disabled:opacity-60"
                  >
                    {downloading === svgKey ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : downloaded === svgKey ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    {downloaded === svgKey ? 'SVG Downloaded' : 'Download Vector SVG'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
