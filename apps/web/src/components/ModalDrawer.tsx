import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';

interface ModalDrawerProps {
  children: ReactNode;
  initialFocus: RefObject<HTMLElement>;
  onClose: () => void;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'data-testid'?: string;
}

export default function ModalDrawer({ children, initialFocus, onClose, ...labels }: ModalDrawerProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    // showModal makes the rest of the document (including a parent sheet)
    // inert. Close before React removes the node so the browser restores focus.
    initialFocus.current?.setAttribute('autofocus', '');
    dialog.showModal();
    return () => dialog.close();
  }, [initialFocus]);

  return (
    <dialog
      {...labels}
      ref={ref}
      aria-modal="true"
      className="study-drawer fixed inset-0 m-0 h-full max-h-none w-full max-w-none justify-end border-0 bg-transparent p-0 text-ink open:flex"
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={event => {
        if (event.key !== 'Tab') return;
        // Native dialogs can still tab into browser chrome. Recompute the
        // boundaries as prompts, citations and streaming actions change.
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
          'button, input, select, textarea, a[href], summary, [tabindex]',
        )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.target === event.currentTarget || event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}
    >
      {children}
    </dialog>
  );
}
