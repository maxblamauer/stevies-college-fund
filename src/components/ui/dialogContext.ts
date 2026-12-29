import { createContext, useContext, type ReactNode } from 'react';

/**
 * The app's own confirm window and error message, in place of the browser's grey pop-ups.
 * `await confirm({...})` resolves true when the person goes ahead; `notify(text)` shows a short message.
 */
export interface ConfirmOptions {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
}

interface Dialogs {
  confirm: (o: ConfirmOptions) => Promise<boolean>;
  notify: (text: string) => void;
}

export const DialogContext = createContext<Dialogs>({
  confirm: async () => false,
  notify: () => {},
});

export const useDialogs = () => useContext(DialogContext);
