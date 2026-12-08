// UI 에 IP·인스턴스 ID 를 보여 주지 않기 (오너 12/7-8 인프라 구조도: "IP 나 인스턴스 ID 는 화면에 보이지 마"). 구조도·인프라 카드가 새로 생길 때마다(v1~v8 + AWS 마이그레이션 카드) 같은 주의를 브리프에 반복했다.
import { isUiSource, matchLines, stripComments } from '../lib.mjs';

const OCT = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`(?<![\\w.])${OCT}(?:\\.${OCT}){3}(?![\\w.]*\\d)`, 'g');
const AWS_ID = /(?<![\w-])i-(?:[0-9a-f]{17}|[0-9a-f]{8})(?![\w-])|\bec2-\d+-\d+-\d+-\d+\b|\.compute(?:-\d)?\.amazonaws\.com|\b(?:vol|sg|subnet|vpc|eni|ami)-[0-9a-f]{8,17}\b/g;
const OK_IP = /^(?:0\.0\.0\.0|127\.0\.0\.1|255\.255\.255\.\d+|1\.2\.3\.4|10\.0\.0\.0|192\.0\.2\.\d+)$/;
const FIX = 'UI 글자에는 장비 "이름·역할"(서울 AWS, 맥북, NAS)만 써라. IP·인스턴스 ID 는 서버가 빼고 내려주거나 아예 UI 코드에 넣지 마라. 예시 값이 필요하면 192.0.2.x(문서용) 사용.';

export default {
  id: 'no-infra-ids',
  title: 'UI 코드에 IPv4 주소·AWS 인스턴스/볼륨 ID 금지',
  evidence: ['오너 12/7-8 인프라 구조도 "IP·인스턴스 ID 화면에 보이지 마" (v2~v8, AWS 마이그레이션 카드마다 브리프에 반복)'],
  ratchet: true,
  appliesTo: (p) => isUiSource(p),
  scan(path, raw) {
    const text = stripComments(raw, path);
    const out = [];
    for (const { line, m } of matchLines(text, IPV4)) if (!OK_IP.test(m[0])) out.push({ line, found: `${m[0]} — IP 주소`, fix: FIX });
    for (const { line, m } of matchLines(text, AWS_ID)) out.push({ line, found: `${m[0]} — AWS 리소스 ID/호스트`, fix: FIX });
    return out;
  },
};
