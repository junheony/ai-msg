/** next/font/local 대신 — 글꼴은 허브가 이미 싣는다(Pretendard 가변). 변수 이름만 비워 돌려준다. */
export default function localFont(_opts: unknown): { className: string; variable: string; style: { fontFamily: string } } {
  return { className: '', variable: '', style: { fontFamily: 'inherit' } };
}
