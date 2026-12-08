// 시크릿·토큰 커밋 금지. 상시 규칙(wiki §2 "Never show tokens/secrets"; wiki refresh.sh 도 같은 이유로 토큰 문자열이 있으면 실패). 반복 근거는 규칙 반복 + 12/7-8 로그인/Tailscale URL 노출 금지 지시.
// 오탐은 `guard-ok(no-secrets): 이유` (가짜 픽스처 등).
import { isTestFile, matchLines } from '../lib.mjs';

const PATTERNS = [
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, 'GitHub 토큰'],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}\b/g, 'GitHub PAT'],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, 'Anthropic 키'],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/g, 'OpenAI 류 키'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AWS access key'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, 'Slack 토큰'],
  [/\btskey-[A-Za-z0-9-]{10,}\b/g, 'Tailscale 키'],
  [/https:\/\/login\.tailscale\.com\/a\/[A-Za-z0-9]+/g, 'Tailscale 로그인 URL'],
  [/\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g, 'Telegram 봇 토큰'],
  [/-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g, '개인키(PEM)'],
  [/\b(?:private[_-]?key|secret[_-]?key|api[_-]?secret|wallet[_-]?key)\b["']?\s*[:=]\s*["'](?:0x)?[0-9a-fA-F]{64}["']/gi, '지갑/개인키 hex'],
];
const BAD_PATH = /(^|\/)(\.env(\.(?!example$|sample$)[\w.-]+)?|auth\.json|id_(?:rsa|ed25519|ecdsa)|[\w.-]+\.(?:pem|p12|pfx)|token|\.npmrc|credentials(?:\.json)?)$/;
const FIX = '이 값을 지우고 환경변수/Vault 로 읽게 해라. 이미 커밋됐다면 키를 폐기(rotate)하고 오너에게 알려라. 가짜 픽스처면 같은/윗 줄에 `guard-ok(no-secrets): 가짜 예시`.';

export default {
  id: 'no-secrets',
  title: '토큰·키·.env·auth.json 커밋 금지',
  evidence: ['wiki 00-start-here §2 "Never show tokens/secrets" (매 세션 규칙)', 'wiki tools/refresh.sh 토큰 문자열 검사(같은 이유)', 'cd289982 11/12 git read gate: secret 경로 차단'],
  ratchet: false,
  appliesTo: (p) => !/(^|\/)package-lock\.json$|\.(png|jpe?g|gif|webp|ico|woff2?|ttf|mp4|mov|pdf|tgz|gz|zip)$/i.test(p) && !isTestFile(p) || BAD_PATH.test(p),
  scan(path, raw) {
    const out = [];
    if (BAD_PATH.test(path)) out.push({ line: 1, found: `${path} — 시크릿 파일 이름`, fix: '파일을 git 에서 빼라(git rm --cached) 하고 .gitignore 에 추가. 값이 들어 있었다면 폐기(rotate).' });
    for (const [re, label] of PATTERNS) {
      for (const { line, m } of matchLines(raw, re)) {
        if (/x{4,}|\.{3}|<[^>]+>|example|placeholder|fake|dummy|your[_-]/i.test(m[0])) continue;
        out.push({ line, found: `${label} 모양 문자열 (${m[0].slice(0, 6)}…, 값은 숨김)`, fix: FIX });
      }
    }
    return out;
  },
};
