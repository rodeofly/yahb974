// Relais du mode partie en ligne (serveur/relais-partie.mjs) : salles, jeton de la régie, flux, bulletins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { creerRelais } from '../serveur/relais-partie.mjs';

const LIVRE = { id: 'essai', meta: { title: 'Essai' }, sections: { 1: { text: 'Début', choices: [{ text: 'A', to: '2' }, { text: 'B', to: '2' }] }, 2: { text: 'Fin', ending: 'victory' } } };
const ETAT = { format: 'livre-heros-partie/1', salle: '', pistes: [{ id: 'p1', groupes: ['g1'], phase: 'vote', tour: 1, comptes: {} }] };

async function demarrer(opts = {}) {
  const s = creerRelais({ statique: null, battement: 50, ...opts });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${s.address().port}`;
  const fin = () => new Promise(r => { s.closeAllConnections?.(); s.close(r); });
  return { s, base, fin };
}

/** Lit un flux SSE jusqu'à recevoir `n` événements du type voulu. */
async function evenements(url, type, n = 1, ms = 3000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  const res = await fetch(url, { signal: ctrl.signal });
  const lecteur = res.body.getReader();
  const dec = new TextDecoder();
  let tampon = '';
  const vus = [];
  try {
    while (vus.length < n) {
      const { value, done } = await lecteur.read();
      if (done) break;
      tampon += dec.decode(value, { stream: true });
      let i;
      while ((i = tampon.indexOf('\n\n')) >= 0) {
        const bloc = tampon.slice(0, i); tampon = tampon.slice(i + 2);
        const ev = /^event: (.+)$/m.exec(bloc)?.[1];
        const data = /^data: (.+)$/m.exec(bloc)?.[1];
        if (ev === type) vus.push(JSON.parse(data));
      }
    }
  } finally { clearTimeout(t); ctrl.abort(); }
  return vus;
}

const post = (url, corps, entetes = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(corps) });
const put = (url, corps, jeton) => fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jeton}` }, body: JSON.stringify(corps) });

test('relais : ouvrir une salle, lire le livre, seul le jeton de la régie écrit l’état', async () => {
  const { base, fin } = await demarrer();
  try {
    assert.equal((await post(`${base}/api/partie/salles`, {})).status, 400, 'il faut un livre');
    const r = await post(`${base}/api/partie/salles`, { livre: LIVRE });
    assert.equal(r.status, 201);
    const { salle, jeton } = await r.json();
    assert.match(salle, /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
    assert.equal(r.headers.get('access-control-allow-origin'), '*', 'une régie servie ailleurs peut l’appeler');
    assert.equal((await (await fetch(`${base}/api/partie/salles/${salle.toLowerCase()}/livre`)).json()).id, 'essai', 'le code se tape en minuscules');
    assert.equal((await put(`${base}/api/partie/salles/${salle}/etat`, ETAT, 'mauvais')).status, 403);
    assert.equal((await put(`${base}/api/partie/salles/${salle}/etat`, { n: 1 }, jeton)).status, 400, 'pas un état de partie');
    assert.equal((await put(`${base}/api/partie/salles/${salle}/etat`, ETAT, jeton)).status, 200);
    const [etat] = await evenements(`${base}/api/partie/salles/${salle}/flux`, 'etat');
    assert.equal(etat.pistes[0].phase, 'vote', 'une manette qui arrive reçoit l’état aussitôt');
    assert.equal((await fetch(`${base}/api/partie/salles/ZZZZ/livre`)).status, 404);
  } finally { await fin(); }
});

test('relais : le bulletin d’une manette arrive à la régie, même connectée après coup', async () => {
  const { base, fin } = await demarrer();
  try {
    const { salle, jeton } = await (await post(`${base}/api/partie/salles`, { livre: LIVRE })).json();
    const v = { piste: 'p1', joueur: 'abc123', groupe: 'g1', index: 1, tour: 1 };
    assert.equal((await post(`${base}/api/partie/salles/${salle}/vote`, { ...v, index: 'x' })).status, 400, 'bulletin illisible');
    const r = await post(`${base}/api/partie/salles/${salle}/vote`, v);
    assert.equal(r.status, 202);
    assert.equal((await r.json()).regie, false, 'pas de régie connectée : le bulletin attend');
    assert.equal((await fetch(`${base}/api/partie/salles/${salle}/flux?jeton=faux`)).status, 403, 'flux de régie protégé');
    const [recu] = await evenements(`${base}/api/partie/salles/${salle}/flux?jeton=${jeton}`, 'vote');
    assert.deepEqual(recu, v);
  } finally { await fin(); }
});

test('relais : présence des manettes, fermeture de la salle, salles gardées sur disque et effacées après le délai', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'relais-'));
  let { s, base, fin } = await demarrer({ data });
  const { salle, jeton } = await (await post(`${base}/api/partie/salles`, { livre: LIVRE })).json();
  const presence = evenements(`${base}/api/partie/salles/${salle}/flux?jeton=${jeton}`, 'presence', 2);
  await new Promise(r => setTimeout(r, 100));
  const manette = evenements(`${base}/api/partie/salles/${salle}/flux`, 'jamais', 1, 400).catch(() => []);
  const vus = await presence;
  assert.deepEqual(vus.map(x => x.manettes), [0, 1], 'la régie voit arriver une manette');
  await manette;
  await new Promise(r => setTimeout(r, 600)); // écriture différée du fichier
  await fin();
  ({ s, base, fin } = await demarrer({ data }));
  assert.equal((await fetch(`${base}/api/partie/salles/${salle}/livre`)).status, 200, 'la salle survit à un redémarrage');
  s.salles.get(salle).touche = Date.now() - 73 * 3600e3;
  assert.equal(s.purger(), 1, 'une salle inactive depuis plus de 72 h est effacée');
  const { salle: autre, jeton: j2 } = await (await post(`${base}/api/partie/salles`, { livre: LIVRE })).json();
  assert.equal((await fetch(`${base}/api/partie/salles/${autre}`, { method: 'DELETE', headers: { Authorization: 'Bearer x' } })).status, 403);
  assert.equal((await fetch(`${base}/api/partie/salles/${autre}`, { method: 'DELETE', headers: { Authorization: `Bearer ${j2}` } })).status, 200);
  assert.equal((await fetch(`${base}/api/partie/salles/${autre}/livre`)).status, 404);
  await fin();
  fs.rmSync(data, { recursive: true, force: true });
});

test('relais : sert l’application, jamais hors de son dossier ni ses outils', async () => {
  const { base, fin } = await demarrer({ statique: path.resolve(import.meta.dirname, '..') });
  try {
    const r = await fetch(`${base}/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.equal((await fetch(`${base}/js/plugins/partie/core.js`)).status, 200);
    for (const p of ['/serveur/relais-partie.mjs', '/tools/dev.py', '/%2e%2e/%2e%2e/etc/passwd', '/.git/config', '/tests/partie.test.mjs'])
      assert.equal((await fetch(base + p)).status, 404, p);
  } finally { await fin(); }
});
