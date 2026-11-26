// FlatTrack — acceso con usuario y contraseña en una web estática.
// El token de GitHub se guarda CIFRADO en data/auth.json (AES-GCM 256, clave derivada con PBKDF2-SHA256
// de «usuario + contraseña»). Al iniciar sesión se descifra en el navegador y se usa para guardar en el repo.
// Ojo: data/auth.json es público. La seguridad depende de que la contraseña sea difícil de adivinar.
const Auth = (() => {
  const PATH = 'data/auth.json';
  const ITER = 600000;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  async function deriveKey(user, pass, salt, iter) {
    const base = await crypto.subtle.importKey('raw', enc.encode(`${user.trim()}\u0000${pass}`), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  // Cifra el token con usuario + contraseña.
  async function seal(token, user, pass, extra = {}) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(user, pass, salt, ITER);
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify({ token, ...extra })));
    return { v: 1, kdf: 'PBKDF2-SHA256', cipher: 'AES-GCM-256', iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(data), updatedAt: new Date().toISOString() };
  }

  // Descifra; si usuario o contraseña no son correctos, AES-GCM falla y se lanza un error.
  async function open(blob, user, pass) {
    try {
      const key = await deriveKey(user, pass, unb64(blob.salt), blob.iter || ITER);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.data));
      return JSON.parse(dec.decode(plain));
    } catch (e) { throw new Error('Usuario o contraseña incorrectos.'); }
  }

  const load = async () => (await GH.getFile(PATH, null)).data;
  const publish = (blob) => GH.mutate(PATH, null, () => blob, 'FlatTrack: actualizar acceso (token cifrado)');
  return { seal, open, load, publish, PATH };
})();
