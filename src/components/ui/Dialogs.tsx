import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal, ModalBodyPanel } from './Modal';
import { DialogContext, type ConfirmOptions } from './dialogContext';

export function DialogProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<ConfirmOptions | null>(null);
  const answer = useRef<(yes: boolean) => void>(() => {});
  // A count with the text, so the same message twice in a row still shows again
  const [message, setMessage] = useState<{ text: string; n: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => {
    answer.current = resolve;
    setAsk(o);
  }), []);
  const close = (yes: boolean) => {
    setAsk(null);
    answer.current(yes);
  };
  const notify = useCallback((text: string) => {
    setMessage((m) => ({ text, n: (m?.n ?? 0) + 1 }));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), 2600);
  }, []);

  // The same object every render: code that depends on it (App's household loading) mustn't re-run per toast
  const value = useMemo(() => ({ confirm, notify }), [confirm, notify]);

  return (
    <DialogContext.Provider value={value}>
      {children}
      <Modal open={ask !== null} onClose={() => close(false)} title={ask?.title}>
        <ModalBodyPanel>
          <p className="modal-confirm-detail">{ask?.body}</p>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={() => close(false)}>Cancel</button>
          <button type="button" className={`btn ${ask?.destructive ? 'btn-destructive' : 'btn-save'}`} onClick={() => close(true)}>
            {ask?.confirmLabel}
          </button>
        </div>
      </Modal>
      {message && <div key={message.n} className="toast" role="status">{message.text}</div>}
    </DialogContext.Provider>
  );
}
