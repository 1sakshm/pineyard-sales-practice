import { describe, expect, it } from 'vitest';
import { publicHttpUrl, publicUrlProblem } from '../src/lib/publicUrl.js';

/**
 * Pure: no database, no app. The validator is what stands between a typed URL
 * and the voice platform fetching it from inside its own network, so every
 * spelling of an internal address that the WHATWG parser accepts is here.
 */
describe('publicUrlProblem', () => {
  it.each([
    'https://api.acme.test/slots',
    'http://example.com/path?q=1',
    'https://8.8.8.8/',
    'https://[2001:4860:4860::8888]/',
    'https://172.32.0.1/', // just outside 172.16/12
    'https://100.128.0.1/', // just outside 100.64/10
    'https://localhost.example.com/', // a public name that merely starts with it
  ])('accepts %s', (url) => {
    expect(publicUrlProblem(url)).toBeNull();
  });

  it.each([
    'file:///etc/passwd',
    'ftp://example.com/',
    'data:text/plain,hi',
    'javascript:alert(1)',
    'not a url',
  ])('refuses a non-http(s) or unparseable %s', (url) => {
    expect(publicUrlProblem(url)).not.toBeNull();
  });

  it.each([
    'http://localhost/',
    'http://LOCALHOST:8080/',
    'http://localhost./',
    'http://admin.localhost/',
    'http://printer.local/',
    'http://metadata.google.internal/computeMetadata/v1/',
  ])('refuses the internal name %s', (url) => {
    expect(publicUrlProblem(url)).toMatch(/public address/);
  });

  it.each([
    'http://0.0.0.0/',
    'http://10.1.2.3/',
    'http://100.64.0.1/',
    'http://127.0.0.1/',
    'http://127.255.255.254/',
    'http://169.254.169.254/latest/meta-data/',
    'http://172.16.0.1/',
    'http://172.31.255.255/',
    'http://192.168.0.1/',
  ])('refuses the IPv4 range of %s', (url) => {
    expect(publicUrlProblem(url)).toMatch(/public address/);
  });

  it.each([
    'http://2130706433/', // 127.0.0.1 as one decimal
    'http://0x7f000001/', // and as hex
    'http://0x7f.1/',
    'http://0177.0.0.1/', // octal
    'http://127.1/', // short form
    'http://0xa9.0xfe.0xa9.0xfe/', // 169.254.169.254
    'http://2852039166/', // 169.254.169.254
  ])('refuses the numeric spelling %s, which the parser normalises', (url) => {
    expect(publicUrlProblem(url)).toMatch(/public address/);
  });

  it.each([
    'http://[::1]/',
    'http://[::]/',
    'http://[fc00::1]/',
    'http://[fd12:3456:789a::1]/',
    'http://[fe80::1]/',
    'http://[febf::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://[::ffff:a9fe:a9fe]/',
    'http://[::ffff:10.0.0.1]/',
    'http://[::127.0.0.1]/',
  ])('refuses the IPv6 address %s', (url) => {
    expect(publicUrlProblem(url)).toMatch(/public address/);
  });

  it('accepts an IPv4-mapped public address', () => {
    expect(publicUrlProblem('http://[::ffff:8.8.8.8]/')).toBeNull();
  });

  it.each(['https://user:pass@api.acme.test/', 'https://user@api.acme.test/'])(
    'refuses credentials in %s',
    (url) => {
      expect(publicUrlProblem(url)).toMatch(/username or password/);
    },
  );
});

describe('publicHttpUrl', () => {
  it('trims, and reports the problem as the issue message', () => {
    const schema = publicHttpUrl();

    expect(schema.parse('  https://api.acme.test/  ')).toBe('https://api.acme.test/');

    const result = schema.safeParse('http://127.0.0.1/');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toMatch(/public address/);
  });

  it('bounds the length', () => {
    expect(publicHttpUrl(30).safeParse(`https://a.test/${'x'.repeat(40)}`).success).toBe(false);
  });
});
