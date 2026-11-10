
## 집중 수리 (2026-11-11)
- 원인 1: FactoryBlockers "video audit owner priority" 첫 테스트가 옛 UI(공장 라벨, 전체 보기 버튼, sf-kpis, sf-views-plan)를 가정. 현재 main UI는 접힌 `<details>` 확인할 일 큐 하나(소스 라벨 "건축 뜯어보기 · 유튜브", 결정 대기 한 번만)이고 sf-kpis·sf-views-plan 은 제품에 없음. 제품 변경 없이 테스트 기대값만 현재 동작으로 수정.
- 원인 2: controls.test.tsx "정하실 일" 은 픽스처마다 Date.now() 를 따로 불러 createdAt 이 1ms 어긋나면 행 순서가 뒤집힘(부하 시 재현). 공유 타임스탬프로 고정.
- 나머지 실패(서버 9파일, UI hub·components·App 계열)는 단독/작은 묶음 maxWorkers=1 에서 모두 통과 → 고부하 timeout 으로 판단, 변경 없음.
- 변경 파일: src/ui/hub/FactoryBlockers.test.tsx, src/ui/hub/controls/controls.test.tsx
- 검증(maxWorkers=1): FactoryBlockers 14 passed (evidence/repair-factoryblockers.txt); controls 41 passed (repair-controls.txt); 서버 9파일 180 passed (repair-server-group.txt); UI hub 등 51파일 중 1 실패였다가 위 수정 후 통과 (repair-ui-hub-group.txt); App/components 8파일 209 passed (repair-ui-app-group.txt)
- 해시: 9587514d (이전 f7a1bd5c)
- 남긴 프로세스: 없음
- 남은 위험: 전체 병렬 실행에서는 고부하 timeout 이 다시 날 수 있음(오케스트레이터 전체 테스트·빌드 미실행). 확인할 일 큐가 운영 접힘 아래(맨 아래)에 있어 "결정 항목은 헤드라인 아래" 규칙과 어긋남 — 제품 UI라 건드리지 않음.
