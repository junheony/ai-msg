/// <reference types="vite/client" />
import type { Feature } from '../shared/protocol';

/**
 * What the connected server can do (hello.features, see docs/protocol.md). The one place the UI tells an older server
 * from a newer one: everything else asks `has()`. A server that sends no list has nothing.
 */
let current: ReadonlySet<string> = new Set();

/** From every hello (a reconnect may reach another server version). */
export function setFeatures(list: readonly string[] | undefined): void {
  current = new Set(Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []);
}

export function has(feature: Feature): boolean {
  return current.has(feature);
}

/**
 * 확인 필요 is shown: the server says so ('attention', MSG_HUB_ATTENTION=1), or a preview build was started with
 * VITE_HUB_ATTENTION=1 (a dev UI over a server that does not say it). Off = no rail entry, no badge, no page.
 */
export function attentionOn(): boolean {
  return current.has('attention') || import.meta.env?.VITE_HUB_ATTENTION === '1';
}

/** 개요 경보판: the server says so ('overviewBoard'; on by default, MSG_HUB_OVERVIEW_BOARD=0 turns it off), or a preview build with VITE_HUB_OVERVIEW_BOARD=1. */
export function overviewBoardOn(): boolean {
  return current.has('overviewBoard') || import.meta.env?.VITE_HUB_OVERVIEW_BOARD === '1';
}
