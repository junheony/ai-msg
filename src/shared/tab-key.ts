/** The server's tab key for a UI tab id: X and Telegram are one server tab (yapping). The only place this mapping is defined. */
export const serverTabKey = (id: string): string => (id === 'x' || id === 'telegram' ? 'yapping' : id);
