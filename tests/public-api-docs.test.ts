import {
  deepCloneSafe,
  generateCSPHeader,
  getSecurityConfig,
  isSafeURL,
  sanitizeHTML,
  sanitizeInput,
  sanitizeStyleValue,
  sanitizeURL,
  updateSecurityConfig,
  validateJSON,
  validateSelector,
  validateStorageKey,
} from '../src/index';

// The V3 usage guide documents the security helpers as public root imports;
// keep them exported from the package entrypoint (docs/API_REFERENCE.md and
// `npm run verify:docs` cover the documentation side of this contract).
describe('documented public security helpers', () => {
  it('exports every documented helper from the root entrypoint', () => {
    for (const helper of [
      deepCloneSafe,
      generateCSPHeader,
      getSecurityConfig,
      isSafeURL,
      sanitizeHTML,
      sanitizeInput,
      sanitizeStyleValue,
      sanitizeURL,
      updateSecurityConfig,
      validateJSON,
      validateSelector,
      validateStorageKey,
    ]) {
      expect(typeof helper).toBe('function');
    }
  });

  it('behaves as documented for untrusted values', () => {
    expect(sanitizeURL('javascript:alert(1)')).toBe('');
    expect(sanitizeHTML('<p>ok</p><script>alert(1)</script>')).not.toContain('<script>');
    expect(validateJSON('{"ok":true}')).toBe(true);
    expect(validateJSON('{broken')).toBe(false);
    expect(generateCSPHeader({ 'script-src': ["'self'"] })).toContain("script-src 'self'");
  });
});
