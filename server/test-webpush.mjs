// Проверка шифрования по примеру из RFC 8291, приложение A, и подписи VAPID.
import assert from 'node:assert/strict';
import { encrypt, vapid, b64u } from './src/webpush.js';

const S = (s) => b64u.dec(s.replace(/\s+/g, ''));
const asPublic = S('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
const jwk = (pub, d) => ({ kty: 'EC', crv: 'P-256', x: b64u.enc(pub.slice(1, 33)), y: b64u.enc(pub.slice(33, 65)), d, ext: true });
const privateKey = await crypto.subtle.importKey('jwk', jwk(asPublic, 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
const out = await encrypt(S('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24'),
  S('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'),
  S('BTBZMqHH6r4Tts7J_aSIgg'), { publicRaw: asPublic, privateKey }, S('DGv6ra1nlYgDCS1FRnbzlw'));
const want = 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z 9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml mlMoZIIgDll6e3vCYLocInmYWAmS6Tlz AC8wEqKK6PBru3jl7A8'.replace(/\s+/g, '')
  + '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrd irN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs bI_0LpXMuGvnzQ'.replace(/\s+/g, '');
// Заголовок и шифротекст в RFC разбиты по границе base64, поэтому сравниваем байты.
assert.deepEqual(b64u.enc(out.slice(0, 86)), want.slice(0, 115));
assert.deepEqual(b64u.enc(out.slice(86)), b64u.enc(S(want.slice(115))));
console.log('RFC 8291 ok');

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
const env = { VAPID_PRIVATE: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)), VAPID_PUBLIC: b64u.enc(pub), VAPID_SUBJECT: 'https://rryumon.github.io/mypay/' };
const h = await vapid('https://web.push.apple.com/abc', env, 1_000_000_000_000);
const [, t, k] = h.match(/^vapid t=([^,]+), k=(.+)$/);
assert.equal(k, env.VAPID_PUBLIC);
const [a, b, sig] = t.split('.');
assert.deepEqual(JSON.parse(new TextDecoder().decode(b64u.dec(b))), { aud: 'https://web.push.apple.com', exp: 1_000_043_200, sub: env.VAPID_SUBJECT });
assert.equal(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, b64u.dec(sig), new TextEncoder().encode(`${a}.${b}`)), true);
console.log('VAPID ok');
