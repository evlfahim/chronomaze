import { describe, expect, it } from 'vitest';
import { CORE_VERSION, fnv1a } from '../src/index.js';
describe('@chronomaze/core smoke test', () => {
    it('exports the core version', () => {
        expect(CORE_VERSION).toBe('0.1.0');
    });
    it('produces a stable deterministic hash', () => {
        expect(fnv1a('chronomaze')).toBe(fnv1a('chronomaze'));
        expect(fnv1a('chronomaze')).not.toBe(fnv1a('chronomaze-2'));
    });
});
//# sourceMappingURL=smoke.test.js.map