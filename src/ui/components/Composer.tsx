import type { ReactNode } from 'react';
import { AttachMenu, type AttachExtra } from './AttachmentBar';
import { DictationButton } from './DictationButton';

/**
 * The one composer card (design §3.4), shared by a chat and the new-chat screen. R4 (2026-11-23, Claude-style): the
 * text first, then one bottom row — + and the permission chip on the left, the model as a ghost button, mic and
 * send/stop on the right (plus the two conditional buttons, 대기열에 추가 and 작업으로, when they apply). A status line
 * (the cache note), when given, sits over the card.
 */
export function Composer({ dragover, popup, chip, lead, menu, children, files, onFiles, text, onText, extra, hint, status, shortcut, action }: {
  dragover?: boolean;
  /** Slash / @file suggestions, anchored to the card. */
  popup?: ReactNode;
  /** The model / session settings ghost button (bottom row, left of send). */
  chip: ReactNode;
  /** Small controls right of + (the permission chip). */
  lead?: ReactNode;
  /** Extra items of the + menu (작업으로). */
  menu?: readonly AttachExtra[];
  /** The textarea. */
  children: ReactNode;
  /** Attachment chips (null = none). */
  files?: ReactNode;
  onFiles: (files: File[]) => void;
  /** Dictation reads and writes the draft. */
  text: string;
  onText: (t: string) => void;
  /** Conditional round buttons left of send (대기열에 추가 · 작업으로). */
  extra?: ReactNode;
  /** A small control right of + (the prompt suggestion's 채우기). */
  hint?: ReactNode;
  /** Context/cache hint integrated into the composer surface. */
  status?: ReactNode;
  shortcut?: string | null;
  /** Send or stop. */
  action: ReactNode;
}) {
  return (
    <>
    {status && <div className="composer-status">{status}</div>}
    <div className={`composer${dragover ? ' dragover' : ''}`}>
      {popup}
      {children}
      {files && <div className="composer-files">{files}</div>}
      <div className="composer-row">
        <AttachMenu onFiles={onFiles} {...(menu ? { extra: menu } : {})} />
        {lead}
        {hint}
        {shortcut && <span className="composer-shortcut">{shortcut}</span>}
        <div className="composer-send">
          <div className="composer-top">{chip}</div>
          <DictationButton text={text} onText={onText} />
          {extra}
          {action}
        </div>
      </div>
    </div>
    </>
  );
}
