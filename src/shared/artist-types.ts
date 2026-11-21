/** AI 아티스트 (Suno 작곡): what `GET /api/hub/artist` answers. Read-only. A value the bot has not written is `null`. */
export const ARTIST_STAGES = ['reference', 'concept', 'prompt', 'generate', 'measure', 'learn'] as const;
export type ArtistStage = (typeof ARTIST_STAGES)[number];
export type ArtistFileState = 'ok' | 'missing' | 'invalid';

export interface ArtistReference { artist: string | null; track: string | null; url: string | null; notes: string | null }
export interface ArtistConcept { name: string | null; summary: string | null; chosen: boolean }
export interface ArtistPrompt {
  concept: string | null;
  stylePrompt: string | null;
  /** The lyrics document's name in the round's `docs`, when the bot wrote one and it can be read. */
  lyricsDoc: string | null;
}
export interface ArtistTrack { title: string | null; status: string | null; sunoUrl: string | null; publishedUrl: string | null }
export interface ArtistMetric { title: string; plays: number | null; likes: number | null; comments: number | null; asOf: string | null }

/** A markdown document kept next to the round. `name` only tells documents apart; the page shows `title`. */
export interface ArtistDoc { name: string; title: string; markdown: string }

export interface ArtistRound {
  id: string;
  title: string | null;
  startedAt: string | null;
  updatedAt: string | null;
  /** null when the stage is missing or not one of the six. */
  stage: ArtistStage | null;
  references: ArtistReference[];
  concepts: ArtistConcept[];
  prompts: ArtistPrompt[];
  tracks: ArtistTrack[];
  metrics: ArtistMetric[];
  lessons: string[];
  docs: ArtistDoc[];
  /** Entries left out because they could not be read. */
  skipped: number;
}

export interface ArtistRoundLink { id: string; title: string | null }

export interface ArtistResponse {
  /** Oldest first, as the index lists them. */
  rounds: ArtistRoundLink[];
  /** The asked-for round, else the newest; null when there is none to read. */
  round: ArtistRound | null;
  roundState: ArtistFileState;
  playbook: { state: ArtistFileState; markdown: string | null };
  /** Operating docs under the pipeline folder. Missing folder → state missing and docs empty (the page shows nothing). */
  pipeline: { state: ArtistFileState; docs: ArtistDoc[] };
  updatedAt: string | null;
}
