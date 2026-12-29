import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Modal, ModalBodyPanel } from './Modal';
import { DialogContext, type ConfirmOptions } from './dialogContext';

export function DialogProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<ConfirmOptions | null>(null);
  const answer = useRef<(yes: boolean) => void>(() => {});
  const [message, setMessage] = useState('');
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
    setMessage(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(''), 4000);
  }, []);

  return (
    <DialogContext.Provider value={{ confirm, notify }}>
      {children}
      <Modal open={ask !== null} onClose={() => close(false)} title={ask?.title}>
        <ModalBodyPanel>
          <p className="modal-confirm-detail">{ask?.body}</p>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={() => close(false)}>Cancel</button>
          <button type="button" className={`btn ${ask?.destructive ? 'btn-destructive' : 'btn-save'}`} onClick={() => close(true)} autoFocus>
            {ask?.confirmLabel}
          </button>
        </div>
      </Modal>
      {message && <div className="toast" role="status">{message}</div>}
    </DialogContext.Provider>
  );
}
