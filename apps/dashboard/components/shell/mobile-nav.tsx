'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { useModalFocus } from '@/components/ui/use-modal-focus';
import { Sidebar } from './sidebar';

function Drawer({ onClose }: { onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useModalFocus(panel, onClose);

  useEffect(() => {
    const restore = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = restore;
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 md:hidden">
      <div aria-hidden className="absolute inset-0 bg-black/25" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Navigation"
        tabIndex={-1}
        className="absolute inset-y-0 left-0 flex w-[min(280px,85vw)] flex-col border-r border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-menu)] outline-none"
      >
        <div className="flex justify-end px-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation"
            className="rounded-[var(--radius)] p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Sidebar variant="drawer" />
        </div>
      </div>
    </div>
  );
}

/**
 * Below `md` the side rail is hidden and this button opens the same
 * navigation as a drawer. A fixed 240px rail at a phone's 390px left about
 * 150px for the page (audit Top-10 #2). The drawer closes on any navigation,
 * on Escape, on the backdrop and on its own close button, and returns focus
 * to the button that opened it.
 */
export function MobileNavButton() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // A link inside the drawer has done its job once the route changes.
  useEffect(() => setOpen(false), [pathname]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation"
        aria-expanded={open}
        className="-ml-1.5 rounded-[var(--radius)] p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] md:hidden"
      >
        <Menu size={18} />
      </button>
      {open ? <Drawer onClose={() => setOpen(false)} /> : null}
    </>
  );
}
