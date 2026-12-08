/** 40px 타일 안의 채널 표시. 계정 사진은 요약에 없어서 채널 로고만 그린다 (가짜 아바타 아님). */
export function XMark() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M5 4l14 16M19 4L5 20" /></svg>;
}
export function TgMark() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M21 4L3 11l6 2.2L11 20l3.2-4.4L19 19z" /><path d="M9 13.2L21 4" /></svg>;
}
