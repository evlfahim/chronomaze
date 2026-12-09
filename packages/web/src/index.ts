/**
 * @chronomaze/web — thin adapter over the pure core.
 *
 * This is the only package that touches the DOM. It re-exports the core API
 * so hosts can depend on a single package while still getting the pure core.
 */
export { CORE_VERSION, fnv1a } from '@chronomaze/core';

export {
  renderFrame,
  DEFAULT_PALETTE,
  RenderError,
} from './renderer.js';
export type { DrawContext, RenderOptions, Palette } from './renderer.js';

/** Returns the web adapter version string. */
export const WEB_VERSION = '0.1.0';