/**
 * Lines the Claude CLI writes into the transcript with role `user` when a turn is cut ("[Request interrupted by user]",
 * "[Request interrupted by user for tool use]"), e.g. when the server restarts mid-turn. The person never typed them.
 */
const INTERRUPT_LINE = /\[Request interrupted by user(?: for tool use)?\]/;
const ONLY_INTERRUPT = new RegExp(`^\\s*${INTERRUPT_LINE.source}\\s*$`);
const LEADING_INTERRUPT = new RegExp(`^(?:\\s*${INTERRUPT_LINE.source})+\\s*`);

/** The whole text is just the harness's interrupt marker. */
export const isInterruptLine = (text: string): boolean => ONLY_INTERRUPT.test(text);

/** The thin system row shown in place of an interrupt marker. */
export const INTERRUPT_LABEL = '서버 재시작으로 잠깐 끊김 — 이어서 진행';

/** Text with any leading interrupt marker removed ("[Request interrupted by user] 이건 왜자꾸 뜨지…" → "이건 왜자꾸 뜨지…"). */
export const stripInterruptPrefix = (text: string): string => text.replace(LEADING_INTERRUPT, '');
