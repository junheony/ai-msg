/** 디자인 갤러리: the reference list in ~/wiki/research/design-references.json, as the page reads it. */
export interface DesignRef {
  name: string;
  url: string;
  stars: number | null;
  license: string | null;
  category: string;
  descKo: string;
  useKo: string;
  /** Where we found it (shown nowhere; kept for the list's maintainer). */
  source: string;
  thumbnailUrl?: string;
}
export interface DesignRefsResponse {
  items: DesignRef[];
  file: 'ok' | 'missing' | 'invalid';
  skipped: number;
}
