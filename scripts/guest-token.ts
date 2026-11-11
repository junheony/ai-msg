/**
 * 손님 토큰 발급·폐기. 값은 파일에만 쓰고 출력하지 않는다 (권한 600).
 *   npm run guest:token -- issue    새 토큰 (이미 있으면 교체 = 이전 손님 로그인 무효)
 *   npm run guest:token -- revoke   토큰 파일 삭제 (손님 로그인 꺼짐)
 *   npm run guest:token -- status   있음/없음과 허용 탭
 * 서버 재시작 없이 5초 안에 반영된다. 허용 탭은 ~/.msg/guest-scope.json ({"tabs":[…],"owners":["오너 Tailscale 로그인",…]}).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import { resolveConfigDir } from '../src/server/paths';
import { guestScopeFile, guestTokenFile, parseGuestScope, readGuestToken, writeGuestToken } from '../src/server/guest';

const home = os.homedir();
const configDir = resolveConfigDir(process.env, home);
const file = guestTokenFile(configDir);
const cmd = process.argv[2] ?? 'status';

if (cmd === 'issue') {
  await writeGuestToken(file);
  console.log(`손님 토큰을 ${file} 에 저장했습니다 (권한 600, 내용은 출력하지 않음). 전달: 파일을 열어 복사하세요.`);
} else if (cmd === 'revoke') {
  await fs.rm(file, { force: true });
  console.log('손님 토큰을 폐기했습니다 (손님 로그인 꺼짐).');
} else if (cmd === 'status') {
  const scope = parseGuestScope(await fs.readFile(guestScopeFile(home), 'utf8').catch(() => null));
  console.log(`손님 토큰: ${(await readGuestToken(file)) ? '있음' : '없음'} (${file})`);
  console.log(`허용 탭: ${scope.tabs.join(', ')} · 오너 계정 ${scope.owners.length}개(그 외 테일넷 사용자는 손님)`);
} else {
  console.error('usage: guest-token.ts issue|revoke|status');
  process.exit(2);
}
