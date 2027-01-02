import { ArrowLeft, Download, FolderArchive } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo.tsx';

interface AssetCard {
  id: string;
  name: string;
  subtitle: string;
  previewSrc: string;
  previewBg: string;
  aspectClass: string;
  downloads: { label: string; href: string; filename: string; primary?: boolean }[];
}

const PRIMARY_ASSETS: AssetCard[] = [
  {
    id: 'primary-dark',
    name: 'Primary Logo (Dark Mode)',
    subtitle: 'Mascot and TWIBE wordmark on pure black.',
    previewSrc: '/brand/twibe-primary-dark.png',
    previewBg: '#000000',
    aspectClass: 'aspect-[16/10]',
    downloads: [
      { label: 'PNG (1600×1000)', href: '/brand/twibe-primary-dark.png', filename: 'twibe-primary-dark.png', primary: true },
      { label: 'Vector SVG', href: '/brand/twibe-primary-dark.svg', filename: 'twibe-primary-dark.svg' },
    ],
  },
  {
    id: 'primary-light',
    name: 'Primary Logo (Light Mode)',
    subtitle: 'Crisp outlined mascot and TWIBE wordmark on pure white.',
    previewSrc: '/brand/twibe-primary-light.png',
    previewBg: '#FFFFFF',
    aspectClass: 'aspect-[16/10]',
    downloads: [
      { label: 'PNG (1600×1000)', href: '/brand/twibe-primary-light.png', filename: 'twibe-primary-light.png', primary: true },
      { label: 'Vector SVG', href: '/brand/twibe-primary-light.svg', filename: 'twibe-primary-light.svg' },
    ],
  },
  {
    id: 'horizontal-dark',
    name: 'Horizontal Nav (Dark)',
    subtitle: 'Compact transparent lockup for dark headers and bars.',
    previewSrc: '/brand/twibe-horizontal-dark.png',
    previewBg: '#000000',
    aspectClass: 'aspect-[15/4]',
    downloads: [
      { label: 'PNG (1200×320)', href: '/brand/twibe-horizontal-dark.png', filename: 'twibe-horizontal-dark.png', primary: true },
      { label: 'Vector SVG', href: '/brand/twibe-horizontal-dark.svg', filename: 'twibe-horizontal-dark.svg' },
    ],
  },
  {
    id: 'horizontal-light',
    name: 'Horizontal Nav (Light)',
    subtitle: 'Compact transparent lockup for light headers and documents.',
    previewSrc: '/brand/twibe-horizontal-light.png',
    previewBg: '#FFFFFF',
    aspectClass: 'aspect-[15/4]',
    downloads: [
      { label: 'PNG (1200×320)', href: '/brand/twibe-horizontal-light.png', filename: 'twibe-horizontal-light.png', primary: true },
      { label: 'Vector SVG', href: '/brand/twibe-horizontal-light.svg', filename: 'twibe-horizontal-light.svg' },
    ],
  },
];

const MASCOT_AND_ICON_ASSETS: AssetCard[] = [
  {
    id: 'mascot-only',
    name: 'Mascot-Only (Transparent)',
    subtitle: 'Standalone TWIBE mascot on a transparent background.',
    previewSrc: '/brand/twibe-mascot-only.png',
    previewBg: 'var(--surface-subtle)',
    aspectClass: 'aspect-square',
    downloads: [
      { label: 'PNG (1024×1024)', href: '/brand/twibe-mascot-only.png', filename: 'twibe-mascot-only.png', primary: true },
      { label: 'Vector SVG', href: '/brand/twibe-mascot-only.svg', filename: 'twibe-mascot-only.svg' },
    ],
  },
  {
    id: 'app-icon',
    name: 'App Icon (Black)',
    subtitle: 'Rounded-square launcher icon with mascot centered.',
    previewSrc: '/brand/twibe-app-icon-1024.png',
    previewBg: 'transparent',
    aspectClass: 'aspect-square',
    downloads: [
      { label: '1024×1024 PNG', href: '/brand/twibe-app-icon-1024.png', filename: 'twibe-app-icon-1024.png', primary: true },
      { label: '512×512 PNG', href: '/brand/twibe-icon-512.png', filename: 'twibe-icon-512.png' },
      { label: '192×192 PNG', href: '/brand/twibe-icon-192.png', filename: 'twibe-icon-192.png' },
      { label: '48×48 Favicon PNG', href: '/brand/twibe-favicon-48.png', filename: 'twibe-favicon-48.png' },
      { label: 'Vector SVG', href: '/brand/twibe-app-icon.svg', filename: 'twibe-app-icon.svg' },
    ],
  },
  {
    id: 'app-icon-orange',
    name: 'App Icon (Orange)',
    subtitle: 'Signature #FF4500 rounded-square launcher icon.',
    previewSrc: '/brand/twibe-app-icon-orange-1024.png',
    previewBg: 'transparent',
    aspectClass: 'aspect-square',
    downloads: [
      { label: '1024×1024 PNG', href: '/brand/twibe-app-icon-orange-1024.png', filename: 'twibe-app-icon-orange-1024.png', primary: true },
      { label: 'Vector SVG', href: '/brand/twibe-app-icon-orange.svg', filename: 'twibe-app-icon-orange.svg' },
    ],
  },
  {
    id: 'mono-white',
    name: 'Monochrome White (Bordered)',
    subtitle: 'White mascot with a crisp black border line on pure white.',
    previewSrc: '/brand/twibe-mono-white.png',
    previewBg: '#FFFFFF',
    aspectClass: 'aspect-square',
    downloads: [
      { label: 'PNG (1024×1024)', href: '/brand/twibe-mono-white.png', filename: 'twibe-mono-white.png', primary: true },
      { label: 'Vector SVG', href: '/brand/twibe-mono-white.svg', filename: 'twibe-mono-white.svg' },
    ],
  },
  {
    id: 'mono-white-beige',
    name: 'Monochrome White (Beige)',
    subtitle: 'White mascot with a crisp black border line on warm beige.',
    previewSrc: '/brand/twibe-mono-white-beige.png',
    previewBg: '#F5EFE6',
    aspectClass: 'aspect-square',
    downloads: [
      { label: 'PNG (1024×1024)', href: '/brand/twibe-mono-white-beige.png', filename: 'twibe-mono-white-beige.png', primary: true },
      { label: 'Vector SVG', href: '/brand/twibe-mono-white-beige.svg', filename: 'twibe-mono-white-beige.svg' },
    ],
  },
  {
    id: 'mono-black',
    name: 'Monochrome Black (Bordered)',
    subtitle: 'Black mascot with a clean outer border line on pure white.',
    previewSrc: '/brand/twibe-mono-black.png',
    previewBg: '#FFFFFF',
    aspectClass: 'aspect-square',
    downloads: [
      { label: 'PNG (1024×1024)', href: '/brand/twibe-mono-black.png', filename: 'twibe-mono-black.png', primary: true },
      { label: 'Vector SVG', href: '/brand/twibe-mono-black.svg', filename: 'twibe-mono-black.svg' },
    ],
  },
  {
    id: 'mono-black-beige',
    name: 'Monochrome Black (Beige)',
    subtitle: 'Black mascot with a clean outer border line on warm beige.',
    previewSrc: '/brand/twibe-mono-black-beige.png',
    previewBg: '#F5EFE6',
    aspectClass: 'aspect-square',
    downloads: [
      { label: 'PNG (1024×1024)', href: '/brand/twibe-mono-black-beige.png', filename: 'twibe-mono-black-beige.png', primary: true },
      { label: 'Vector SVG', href: '/brand/twibe-mono-black-beige.svg', filename: 'twibe-mono-black-beige.svg' },
    ],
  },
];

const BRAND_COLORS = [
  { name: 'Orange', hex: '#FF4500', role: 'Signature brand color', border: false },
  { name: 'White', hex: '#FFFFFF', role: 'Contrast and light surfaces', border: true },
  { name: 'Black', hex: '#000000', role: 'Dark canvas and outlines', border: true },
];

export function LogosPage() {
  return (
    <div className="min-h-[100dvh] bg-[var(--canvas)] px-4 py-8 text-[var(--text-primary)] sm:px-6 sm:py-12">
      <div className="mx-auto max-w-5xl space-y-10">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Link
              to="/"
              className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back home
            </Link>
            <div className="mb-2">
              <BrandLogo />
            </div>
            <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
              TWIBE Brand Assets
            </h1>
            <p className="mt-1 max-w-xl text-sm text-[var(--text-secondary)]">
              Download the official TWIBE mascot logo system in vector SVG, transparent PNG, and app icon sizes.
            </p>
          </div>

          <a
            href="/brand/TWIBE-Brand-Assets.zip"
            download="TWIBE-Brand-Assets.zip"
            className="liquid-btn-primary inline-flex h-11 w-fit shrink-0 items-center justify-center gap-2 rounded-full px-6 text-xs font-semibold whitespace-nowrap"
          >
            <FolderArchive className="h-4 w-4" />
            Download All Assets (ZIP)
          </a>
        </div>

        {/* Primary & Horizontal Logos */}
        <section className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
            Primary &amp; Horizontal Logos
          </h2>
          <div className="grid gap-5 md:grid-cols-2">
            {PRIMARY_ASSETS.map((asset) => (
              <article key={asset.id} className="liquid-surface flex flex-col rounded-3xl p-5">
                <div
                  style={{ backgroundColor: asset.previewBg }}
                  className="flex items-center justify-center overflow-hidden rounded-2xl border border-[var(--glass-border)] p-4"
                >
                  <img
                    src={asset.previewSrc}
                    alt={asset.name}
                    className={`w-full ${asset.aspectClass} object-contain`}
                  />
                </div>
                <div className="mt-4 flex-1">
                  <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">{asset.name}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">{asset.subtitle}</p>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  {asset.downloads.map((d) => (
                    <a
                      key={d.href}
                      href={d.href}
                      download={d.filename}
                      className={`inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-4 text-xs whitespace-nowrap ${
                        d.primary ? 'liquid-btn-primary font-semibold' : 'liquid-btn-secondary font-medium'
                      }`}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {d.label}
                    </a>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Mascot, App Icons & Monochrome */}
        <section className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
            Mascot, App Icons &amp; Monochrome
          </h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {MASCOT_AND_ICON_ASSETS.map((asset) => (
              <article key={asset.id} className="liquid-surface flex flex-col rounded-3xl p-5">
                <div
                  style={{ backgroundColor: asset.previewBg }}
                  className="flex aspect-square items-center justify-center overflow-hidden rounded-2xl border border-[var(--glass-border)] p-6"
                >
                  <img src={asset.previewSrc} alt={asset.name} className="h-full w-full object-contain" />
                </div>
                <div className="mt-4 flex-1">
                  <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">{asset.name}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">{asset.subtitle}</p>
                </div>
                <div className="mt-4 flex flex-col gap-2">
                  {asset.downloads.map((d) => (
                    <a
                      key={d.href}
                      href={d.href}
                      download={d.filename}
                      className={`inline-flex w-full items-center justify-center gap-1.5 rounded-full px-4 text-xs whitespace-nowrap ${
                        d.primary
                          ? 'liquid-btn-primary h-10 font-semibold'
                          : 'liquid-btn-secondary h-9 font-medium'
                      }`}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {d.label}
                    </a>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Brand Color Palette */}
        <section className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">Color Palette</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            {BRAND_COLORS.map((color) => (
              <div key={color.hex} className="liquid-surface flex items-center gap-4 rounded-2xl p-4">
                <div
                  style={{ backgroundColor: color.hex }}
                  className={`h-12 w-12 shrink-0 rounded-xl ${
                    color.border ? 'border border-[var(--glass-border-strong)]' : ''
                  }`}
                />
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-[var(--text-primary)]">{color.name}</p>
                  <p className="font-mono text-xs text-[var(--text-secondary)] tabular-nums">{color.hex}</p>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">{color.role}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
