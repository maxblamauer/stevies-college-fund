import { createContext, useContext } from 'react';

/** Settings › Preferences › Blur amounts, for places CSS can't reach (hover titles with dollar amounts) */
export const BlurContext = createContext(false);
export const useBlurAmounts = () => useContext(BlurContext);
