import { describe, expect, it } from 'vitest';
import { CORE_VERSION, WEB_VERSION } from '../src/index.js';
describe('@chronomaze/web smoke test', () => {
    it('re-exports the core version', () => {
        expect(CORE_VERSION).toBe('0.1.0');
    });
    it('exports the web adapter version', () => {
        expect(WEB_VERSION).toBe('0.1.0');
    });
});
//# sourceMappingURL=smoke.test.js.map