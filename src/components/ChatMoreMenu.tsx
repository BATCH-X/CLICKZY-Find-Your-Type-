import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

export interface ChatMenuItem {
  id: string;
  label: string;
  icon: ReactNode;
  trailing?: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

interface ChatMoreMenuProps {
  open: boolean;
  anchorRef: RefObject<HTMLButtonElement | null>;
  items: ChatMenuItem[];
  onClose: () => void;
}

const MENU_WIDTH = 228;
const VIEWPORT_PADDING = 8;

export function ChatMoreMenu({ open, anchorRef, items, onClose }: ChatMoreMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; transformOrigin: string } | null>(null);
  const [pressedId, setPressedId] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) {
      setCoords(null);
      return;
    }

    const updatePosition = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const menuHeight = menuRef.current?.offsetHeight || Math.min(items.length * 42 + 24, 340);

      // Right-align to trigger button, clamped safely inside the viewport.
      let left = rect.right - MENU_WIDTH;
      left = Math.max(VIEWPORT_PADDING, Math.min(left, vw - MENU_WIDTH - VIEWPORT_PADDING));

      // Flip upward automatically when there is insufficient room below (e.g. mobile / short screen).
      const spaceBelow = vh - rect.bottom - VIEWPORT_PADDING;
      const spaceAbove = rect.top - VIEWPORT_PADDING;
      const openAbove = spaceBelow < menuHeight && spaceAbove > spaceBelow;

      let top = openAbove ? rect.top - menuHeight - 8 : rect.bottom + 8;
      top = Math.max(VIEWPORT_PADDING, Math.min(top, vh - menuHeight - VIEWPORT_PADDING));

      setCoords({
        top,
        left,
        transformOrigin: openAbove ? 'bottom right' : 'top right',
      });
    };

    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.visualViewport?.addEventListener('resize', updatePosition);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.visualViewport?.removeEventListener('resize', updatePosition);
    };
  }, [open, anchorRef, items.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        anchorRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, anchorRef, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-orientation="vertical"
      style={{
        position: 'fixed',
        top: coords ? `${coords.top}px` : '-9999px',
        left: coords ? `${coords.left}px` : '-9999px',
        width: `${Math.min(MENU_WIDTH, (typeof window !== 'undefined' ? window.innerWidth : 320) - VIEWPORT_PADDING * 2)}px`,
        maxHeight: 'calc(100dvh - 16px)',
        transformOrigin: coords?.transformOrigin || 'top right',
      }}
      className="liquid-menu animate-glass-in z-[120] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--glass-border-strong)] p-1.5 shadow-2xl"
    >
      {items.map((item, idx) => {
        const prev = idx > 0 ? items[idx - 1] : null;
        const showDivider = Boolean(item.danger && prev && !prev.danger);
        const isHighlighted = Boolean(item.selected || pressedId === item.id);
        return (
          <div key={item.id}>
            {showDivider && <div className="my-1 border-t border-[var(--divider)]" />}
            <button
              type="button"
              role="menuitem"
              disabled={item.disabled}
              aria-pressed={item.selected !== undefined ? item.selected : undefined}
              onPointerDown={() => {
                if (!item.disabled) setPressedId(item.id);
              }}
              onPointerUp={() => setPressedId(null)}
              onPointerLeave={() => setPressedId(null)}
              onClick={() => {
                if (item.disabled) return;
                setPressedId(item.id);
                item.onSelect();
              }}
              className={`chat-menu-item flex w-full items-center justify-between gap-2.5 rounded-xl border border-transparent px-3 py-2.5 text-left text-xs font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 ${
                item.danger
                  ? isHighlighted
                    ? 'chat-option-danger-selected text-[var(--danger)]'
                    : 'text-[var(--danger)] hover:bg-[var(--danger-soft)]'
                  : isHighlighted
                    ? 'chat-option-selected text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`shrink-0 transition-colors ${
                    item.danger
                      ? 'text-[var(--danger)]'
                      : isHighlighted
                        ? 'text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)]'
                  }`}
                >
                  {item.icon}
                </span>
                <span className={`truncate ${isHighlighted ? 'font-semibold' : ''}`}>
                  {item.label}
                </span>
              </span>
              {item.trailing && <span className="shrink-0">{item.trailing}</span>}
            </button>
          </div>
        );
      })}
    </div>,
    document.body
  );
}
