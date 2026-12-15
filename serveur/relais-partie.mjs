#!/usr/bin/env node
// Relais du mode « partie » en ligne : les téléphones des joueurs rejoignent une salle par son code.
// FACULTATIF : l'application marche sans lui (partie débranchée). Node ≥ 18, aucune dépendance.
//
//   node serveur/relais-partie.mjs             → http://localhost:9770 (l'application + le relais)
//   PORT=9770 HOST=127.0.0.1 PARTIE_DATA=/var/lib/partie node serveur/relais-partie.mjs
//
// Le relais ne décide rien : la RÉGIE (l'animateur) écrit l'état de la partie ; le relais le garde et le diffuse
// (flux SSE) ; les manettes envoient des bulletins de vote, que le relais transmet à la régie. Aucun nom, aucun
// compte : un code de salle, des numéros de manette tirés au hasard. Une salle inactive s'efface (72 h par défaut).
// Voir docs/plugins/partie.md (« En ligne »).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ICI = path.dirname(fileURLToPath(import.meta.url));
export const ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ'; // le même que codeSalle() : des consonnes, ni O ni I
const KO = 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8',
  '.lhz': 'application/zip', '.pdf': 'application/pdf',
};
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};
const SECU = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };

const hache = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const egal = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/**
 * Crée le relais (sans l'écouter) : utile aux tests. Options :
 * statique (dossier de l'application, ou null), data (dossier où garder les salles, ou null = en mémoire),
 * ttlHeures, maxSalles, maxLivre (octets), battement (ms entre deux signes de vie du flux).
 */
export function creerRelais({ statique = path.resolve(ICI, '..'), data = null, ttlHeures = 72, maxSalles = 300,
  maxLivre = 4 * KO * KO, maxEtat = 1 * KO * KO, battement = 20000, journal = () => {} } = {}) {
  const TTL = ttlHeures * 3600e3;
  const FICHIER = data ? path.join(data, 'salles.json') : null;
  /** code → { code, jeton (haché), livre, etat, cree, touche, attente: {joueur: vote}, flux: Set, debit } */
  const salles = new Map();

  if (FICHIER) {
    try {
      for (const s of JSON.parse(fs.readFileSync(FICHIER, 'utf8'))) salles.set(s.code, { ...s, flux: new Set(), debit: { t: 0, n: 0 } });
    } catch { /* premier démarrage */ }
  }
  let minuteur = null;
  const sauver = () => {
    if (!FICHIER) return;
    clearTimeout(minuteur);
    minuteur = setTimeout(() => {
      const tout = [...salles.values()].map(({ flux, debit, ...s }) => s);
      const tmp = FICHIER + '.tmp';
      // Écriture atomique : un arrêt brutal ne laisse jamais un fichier à moitié écrit.
      fs.writeFile(tmp, JSON.stringify(tout), { mode: 0o600 }, err => { if (!err) fs.rename(tmp, FICHIER, () => {}); });
    }, 400);
  };
  const purger = (now = Date.now()) => {
    let n = 0;
    for (const [c, s] of salles) if (now - s.touche > TTL) { for (const r of s.flux) r.end(); salles.delete(c); n++; }
    if (n) sauver();
    return n;
  };
  purger();
  const purge = setInterval(purger, 3600e3); purge.unref?.();

  const nouveauCode = () => {
    for (;;) {
      const c = Array.from(crypto.randomBytes(4), b => ALPHABET[b % ALPHABET.length]).join('');
      if (!salles.has(c)) return c;
    }
  };

  const envoyer = (res, statut, corps, extra = {}) => {
    res.writeHead(statut, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECU, ...CORS, ...extra });
    res.end(JSON.stringify(corps));
  };
  const lireCorps = (req, max) => new Promise((ok, ko) => {
    let taille = 0; const morceaux = [];
    req.on('data', c => { taille += c.length; if (taille > max) { ko(Object.assign(new Error('Envoi trop volumineux.'), { statut: 413 })); req.destroy(); } else morceaux.push(c); });
    req.on('end', () => { try { ok(morceaux.length ? JSON.parse(Buffer.concat(morceaux).toString('utf8')) : {}); } catch { ko(Object.assign(new Error('JSON illisible.'), { statut: 400 })); } });
    req.on('error', ko);
  });
  const erreur = (statut, message) => Object.assign(new Error(message), { statut });
  const salleDe = code => {
    const s = salles.get(String(code || '').toUpperCase());
    if (!s) throw erreur(404, 'Salle inconnue : vérifiez le code projeté.');
    return s;
  };
  const verifierJeton = (s, jeton) => { if (!jeton || !egal(hache(jeton), s.jeton)) throw erreur(403, 'Seule la régie de cette salle peut faire cela.'); };
  const jetonDe = req => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');

  const pousser = (res, evenement, donnees) => { res.write(`event: ${evenement}\ndata: ${JSON.stringify(donnees)}\n\n`); };
  const presence = s => {
    const n = [...s.flux].filter(r => !r.regie).length;
    for (const r of s.flux) if (r.regie) pousser(r, 'presence', { manettes: n });
  };
  /** Débit des bulletins par salle (une classe entière derrière une seule adresse : on ne limite pas par adresse). */
  const tropVite = s => {
    const t = Math.floor(Date.now() / 1000);
    if (s.debit.t !== t) s.debit = { t, n: 0 };
    return ++s.debit.n > 80;
  };

  const re = {
    sante: /^\/api\/partie\/sante$/,
    salles: /^\/api\/partie\/salles$/,
    salle: /^\/api\/partie\/salles\/([A-Za-z]{4})(?:\/(livre|etat|flux|vote))?$/,
  };
  const CHAMP = /^[A-Za-z0-9_-]{1,40}$/;

  async function api(req, res, url) {
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...CORS }); return res.end(); }
    if (re.sante.test(url.pathname)) return envoyer(res, 200, { ok: true, salles: salles.size });

    if (re.salles.test(url.pathname) && req.method === 'POST') {
      purger();
      if (salles.size >= maxSalles) throw erreur(503, 'Trop de salles ouvertes en ce moment : réessayez plus tard.');
      const { livre } = await lireCorps(req, maxLivre);
      if (!livre || typeof livre !== 'object' || !livre.sections || typeof livre.sections !== 'object') throw erreur(400, 'Il faut le livre à jouer.');
      const code = nouveauCode();
      const jeton = crypto.randomBytes(24).toString('base64url');
      const now = Date.now();
      salles.set(code, { code, jeton: hache(jeton), livre, etat: null, cree: now, touche: now, attente: {}, flux: new Set(), debit: { t: 0, n: 0 } });
      sauver();
      journal(`salle ${code} ouverte (${salles.size} en tout)`);
      return envoyer(res, 201, { salle: code, jeton });
    }

    const m = url.pathname.match(re.salle);
    if (!m) throw erreur(404, 'Adresse inconnue.');
    const s = salleDe(m[1]);
    const quoi = m[2] || '';

    if (!quoi && req.method === 'DELETE') {
      verifierJeton(s, jetonDe(req));
      for (const r of s.flux) { pousser(r, 'fermee', {}); r.end(); }
      salles.delete(s.code); sauver();
      return envoyer(res, 200, { ok: true });
    }
    if (quoi === 'livre' && req.method === 'GET') return envoyer(res, 200, s.livre);

    if (quoi === 'etat' && req.method === 'PUT') {
      verifierJeton(s, jetonDe(req));
      const etat = await lireCorps(req, maxEtat);
      if (!etat || etat.format !== 'livre-heros-partie/1' || !Array.isArray(etat.pistes)) throw erreur(400, 'État de partie illisible.');
      s.etat = etat; s.touche = Date.now();
      for (const r of s.flux) pousser(r, 'etat', etat);
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (quoi === 'vote' && req.method === 'POST') {
      const v = await lireCorps(req, 2 * KO);
      const index = v.index == null ? null : Number(v.index);
      if (!CHAMP.test(v.joueur || '') || !CHAMP.test(v.piste || '') || !CHAMP.test(v.groupe || '')
        || (index !== null && !(Number.isInteger(index) && index >= 0 && index < 100))
        || !(Number.isInteger(v.tour) && v.tour >= 0 && v.tour < 10)) throw erreur(400, 'Bulletin illisible.');
      if (tropVite(s)) throw erreur(429, 'Trop de votes à la fois : réessayez dans une seconde.');
      const bulletin = { piste: v.piste, joueur: v.joueur, groupe: v.groupe, index, tour: v.tour };
      // Le dernier bulletin de chaque manette est gardé : une régie qui se reconnecte le reçoit (le moteur ignore
      // ceux d'un tour clos). Au plus 600 manettes par salle.
      delete s.attente[v.joueur];
      s.attente[v.joueur] = bulletin;
      const cles = Object.keys(s.attente);
      if (cles.length > 600) delete s.attente[cles[0]];
      s.touche = Date.now();
      let recu = false;
      for (const r of s.flux) if (r.regie) { pousser(r, 'vote', bulletin); recu = true; }
      return envoyer(res, 202, { ok: true, regie: recu });
    }

    if (quoi === 'flux' && req.method === 'GET') {
      const regie = url.searchParams.has('jeton');
      if (regie) verifierJeton(s, url.searchParams.get('jeton'));
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive',
        'X-Accel-Buffering': 'no', ...SECU, ...CORS });
      res.write('retry: 2000\n\n');
      res.regie = regie;
      s.flux.add(res);
      if (s.etat) pousser(res, 'etat', s.etat);
      if (regie) for (const b of Object.values(s.attente)) pousser(res, 'vote', b);
      presence(s);
      const vie = setInterval(() => res.write(': ici\n\n'), battement);
      req.on('close', () => { clearInterval(vie); s.flux.delete(res); presence(s); });
      return undefined;
    }
    throw erreur(405, 'Méthode non autorisée.');
  }

  function servirFichier(req, res, url) {
    if (!statique) return envoyer(res, 404, { erreur: 'Rien ici.' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return envoyer(res, 405, { erreur: 'Méthode non autorisée.' });
    let p;
    try { p = decodeURIComponent(url.pathname); } catch { return envoyer(res, 400, { erreur: 'Adresse illisible.' }); }
    if (p.endsWith('/')) p += 'index.html';
    const fichier = path.resolve(statique, '.' + path.posix.normalize(p));
    const rel = path.relative(statique, fichier);
    // Jamais hors du dossier, jamais un fichier caché, jamais le relais lui-même ni les outils.
    if (rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep).some(x => x.startsWith('.'))
      || /^(serveur|tools|tests|node_modules)(\/|\\|$)/.test(rel)) return envoyer(res, 404, { erreur: 'Introuvable.' });
    fs.stat(fichier, (err, st) => {
      if (err || !st.isFile()) return envoyer(res, 404, { erreur: 'Introuvable.' });
      const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
      const entetes = { 'Content-Type': TYPES[path.extname(fichier).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache', ETag: etag, ...SECU };
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, entetes); return res.end(); }
      res.writeHead(200, { ...entetes, 'Content-Length': st.size });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(fichier).pipe(res);
      return undefined;
    });
    return undefined;
  }

  const serveur = http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://relais'); } catch { return envoyer(res, 400, { erreur: 'Adresse illisible.' }); }
    if (url.pathname.startsWith('/api/')) {
      try { await api(req, res, url); } catch (e) { if (!res.headersSent) envoyer(res, e.statut || 500, { erreur: e.statut ? e.message : 'Erreur du relais.' }); if (!e.statut) journal(e.stack); }
      return undefined;
    }
    return servirFichier(req, res, url);
  });
  serveur.on('close', () => { clearInterval(purge); clearTimeout(minuteur); });
  serveur.salles = salles;
  serveur.purger = purger;
  return serveur;
}

// Lancé directement : écoute.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const PORT = Number(process.env.PORT) || 9770;
  const HOST = process.env.HOST || '127.0.0.1';
  const data = process.env.PARTIE_DATA || null;
  if (data) fs.mkdirSync(data, { recursive: true });
  const s = creerRelais({
    statique: process.env.PARTIE_STATIQUE ? path.resolve(process.env.PARTIE_STATIQUE) : path.resolve(ICI, '..'),
    data,
    ttlHeures: Number(process.env.PARTIE_TTL_HOURS) || 72,
    maxSalles: Number(process.env.PARTIE_MAX_SALLES) || 300,
    journal: m => console.log(m),
  });
  s.listen(PORT, HOST, () => console.log(`Relais des parties : http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
  const arret = () => s.close(() => process.exit(0));
  process.on('SIGTERM', arret); process.on('SIGINT', arret);
}
