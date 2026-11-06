/** Route keys of the 따리 scoring (today.real[].route) in the hub's words. */
const ROUTE_KO: Record<string, string> = { gap_exec_pass: '실행 따리', kr_gap: '국내갭', blocked: '막힌 경로' };

/** A route in Korean; an unknown ledger key (`snake_case`) says nothing rather than leak the key. */
export const routeKo = (key: string): string => ROUTE_KO[key] ?? (/^[a-z0-9_]+$/.test(key) ? '' : key);
