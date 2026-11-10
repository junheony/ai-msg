/** 허브가 넘긴 NEXUS 요약(mode)과 시각 — 홈 밖의 네이티브 화면(시스템 탭의 접힌 '자기수리·루프')도 읽는다. NexusApp 이 채운다. */
import { createContext, useContext } from 'react';
import type { HubMode } from '../../shared/hub-types';

export const NexusModeCtx = createContext<{ mode?: HubMode; now: number } | null>(null);
export const useNexusMode = () => useContext(NexusModeCtx);
