/**
 * URL-encoded seed sharing for ChronoMaze (step 15).
 *
 * A shareable run is encoded as a compact query string:
 *
 *   ?seed=<12-char base36>&level=<level id>
 *
 * The seed is the run's 32-bit seed rendered as a 12-character base36 string
 * (zero-padded), so any run can be shared as a short link. The level id
 * selects the level from the level pack (hand-tuned or generated).
 *
 * Pure module: no DOM. Callers pass the query string (or full URL) in and get
 * a plain object out.
 */

import { GENERATED_LEVEL_COUNT, generateLevel } from '@chronomaze/core';
import type { Level } from '@chronomaze/core';

/** Length of the encoded seed string (32-bit seed in base36, zero-padded). */
export const SEED_LENGTH = 12;

/** Error thrown when a share string is malformed. */
export class ShareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ShareError';
  }
}

/** A parsed share string: which run to replay. */
export interface ShareInfo {
  /** The run seed (0..2^32-1). */
  readonly seed: number;
  /** The level id (e.g. 'hand-01' or 'gen-07'). */
  readonly levelId: string;
}

/** Encode a 32-bit seed as a fixed-length base36 string. */
export function encodeSeed(seed: number): string {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new ShareError(`seed must be an integer in [0, 2^32-1], got ${seed}`);
  }
  return (seed >>> 0).toString(36).toUpperCase().padStart(SEED_LENGTH, '0');
}

/** Decode a base36 seed string back to a 32-bit seed. */
export function decodeSeed(text: string): number {
  if (!/^[0-9A-Za-z]+$/.test(text) || text.length > SEED_LENGTH) {
    throw new ShareError(`malformed seed: ${text}`);
  }
  const seed = parseInt(text.toUpperCase(), 36);
  if (!Number.isFinite(seed) || seed > 0xffffffff) {
    throw new ShareError(`seed out of range: ${text}`);
  }
  return seed >>> 0;
}

/**
 * Build the share query string for a run.
 */
export function buildShareQuery(seed: number, levelId: string): string {
  return `seed=${encodeSeed(seed)}&level=${encodeURIComponent(levelId)}`;
}

/**
 * Parse a share query string (with or without a leading '?') into a
 * ShareInfo. Throws ShareError on malformed input.
 */
export function parseShareQuery(query: string): ShareInfo {
  const params = new URLSearchParams(query.startsWith('?') ? query.slice(1) : query);
  const seedText = params.get('seed');
  const levelId = params.get('level');
  if (seedText === null) {
    throw new ShareError('share query is missing the seed parameter');
  }
  if (levelId === null || levelId.length === 0) {
    throw new ShareError('share query is missing the level parameter');
  }
  return { seed: decodeSeed(seedText), levelId };
}

/**
 * Resolve a level id against the level pack. Accepts hand-tuned ids
 * ('hand-01'..'hand-12') and generated ids ('gen-01'..'gen-20').
 *
 * Generated levels are built on demand via the core's deterministic
 * generator. Hand-tuned ids are validated here but compiled by the host
 * (the UI adapter owns the ASCII source), so this function throws a
 * ShareError for them; use `isKnownLevelId` to check membership first.
 */
export function resolveLevelById(levelId: string): Level {
  if (isKnownLevelId(levelId)) {
    const gen = /^gen-(\d{2})$/.exec(levelId);
    if (gen) {
      // Generated ids are 1-based: 'gen-01'..'gen-20' map to indices 0..19.
      return generateLevel(Number(gen[1]) - 1);
    }
    // Hand-tuned ids are known but must be compiled by the host.
    throw new ShareError(`hand-tuned level "${levelId}" must be compiled by the host`);
  }
  throw new ShareError(`unknown level id: ${levelId}`);
}

/**
 * Whether a level id exists in the level pack (hand-tuned or generated).
 */
export function isKnownLevelId(levelId: string): boolean {
  if (/^hand-\d{2}$/.test(levelId)) {
    return Number(levelId.slice(5)) >= 1 && Number(levelId.slice(5)) <= 12;
  }
  const gen = /^gen-(\d{2})$/.exec(levelId);
  return gen !== null && Number(gen[1]!) >= 1 && Number(gen[1]!) <= GENERATED_LEVEL_COUNT;
}