// Greffon « partie » — interface : la RÉGIE (l'animateur, sur son écran) et la PROJECTION (la salle, au
// vidéoprojecteur). Les deux fenêtres d'un même navigateur se parlent par BroadcastChannel : aucun réseau, aucun
// serveur (mode débranché). Le moteur (votes, débat, bascule, chemins communs ou séparés) est dans ./core.js.
// Voir docs/PARTIE.md (conception) et docs/plugins/partie.md (format pour les auteurs).

import { html, useState, useEffect, useMemo, useRef } from '../../lib/preact-htm.js';
import { Prose, AssetImg, Modal, toast, loadCSS } from '../../ui/common.js';
import { registerCardAction, registerEditorAction, registerLibraryAction, registerRoute } from '../../ui/registry.js';
import { loadAdventure, listLibrary, download } from '../../store/library.js';
import { normalizeAdventure } from '../../core/rules.js';
import { qrMatrix } from '../partage/core.js';
import * as P from './core.js';

loadCSS(new URL('./style.css', import.meta.url));

const CLE = salle => `yahb-partie|${salle}`;
const CANAL = salle => `yahb-partie|${salle}`;

/* ---------- formes des groupes (SVG : la forme porte l'information, la couleur la renforce) ---------- */
const TRACES = {
  triangle: '<path d="M12 3.5 21 20H3z"/>',
  rond: '<circle cx="12" cy="12" r="8.5"/>',
  carre: '<rect x="4" y="4" width="16" height="16" rx="1.5"/>',
  etoile: '<path d="M12 2.8l2.7 5.9 6.4.7-4.8 4.3 1.4 6.3L12 16.8 6.3 20l1.4-6.3L2.9 9.4l6.4-.7z"/>',
  losange: '<path d="M12 2.5 21.5 12 12 21.5 2.5 12z"/>',
  hexagone: '<path d="M7 3.5h10l5 8.5-5 8.5H7L2 12z"/>',
  croix: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  coeur: '<path d="M12 20.5S3 14.6 3 8.9A4.6 4.6 0 0 1 12 6.6a4.6 4.6 0 0 1 9 2.3c0 5.7-9 11.6-9 11.6z"/>',
};
export function Forme({ forme, taille = 22 }) {
  const f = P.forme(forme);
  return html`<svg class="pt-forme" width=${taille} height=${taille} viewBox="0 0 24 24" aria-hidden="true"
    style=${`--c:${f.couleur}`} dangerouslySetInnerHTML=${{ __html: TRACES[f.id] || TRACES.rond }}></svg>`;
}
const Groupe = ({ p, gid, taille }) => {
  const g = P.groupe(p, gid);
  return html`<span class="pt-groupe"><${Forme} forme=${g?.forme} taille=${taille} /><b>${g?.nom || gid}</b></span>`;
};
const Groupes = ({ p, ids, taille }) => html`<span class="pt-groupes">${ids.map(g => html`<${Groupe} p=${p} gid=${g} taille=${taille} />`)}</span>`;

const pct = x => (x == null ? '—' : `${Math.round(x * 100)} %`);

/* ---------- synchronisation des deux fenêtres ---------- */
function useCanal(salle, onMessage) {
  const ref = useRef(null);
  const cb = useRef(onMessage);
  cb.current = onMessage;
  useEffect(() => {
    if (!salle || typeof BroadcastChannel !== 'function') return undefined;
    const c = new BroadcastChannel(CANAL(salle));
    c.onmessage = e => cb.current?.(e.data);
    ref.current = c;
    return () => { c.close(); ref.current = null; };
  }, [salle]);
  return msg => { try { ref.current?.postMessage(msg); } catch { /* canal fermé */ } };
}

const lire = salle => { try { return JSON.parse(localStorage.getItem(CLE(salle)) || 'null'); } catch { return null; } };
const ecrire = (salle, p) => { try { localStorage.setItem(CLE(salle), JSON.stringify(p)); } catch { /* stockage plein ou refusé */ } };

/* ---------- en ligne : le relais (serveur/relais-partie.mjs), facultatif ---------- */
// Le jeton de la régie ne quitte jamais cet appareil (il n'est pas dans l'état diffusé aux manettes).
const CLE_JETON = salle => `yahb-partie-jeton|${salle}`;
const CLE_RELAIS = 'yahb-partie-relais';
const sansFin = u => String(u || '').trim().replace(/\/+$/, '');
const api = (relais, chemin) => `${sansFin(relais)}/api/partie/${chemin}`;
const hote = relais => { try { return new URL(relais).host; } catch { return relais; } };
const lienRejoindre = (relais, salle) => `${sansFin(relais)}/#/rejoindre/${salle}`;

/** Le relais qui sert cette page, s'il y en a un ; sinon celui que l'animateur a déjà utilisé sur cet appareil. */
async function trouverRelais() {
  try {
    const r = await fetch(`${location.origin}/api/partie/sante`, { cache: 'no-store' });
    if (r.ok && (await r.json()).ok) return { url: location.origin, ici: true };
  } catch { /* page servie sans relais */ }
  let url = '';
  try { url = localStorage.getItem(CLE_RELAIS) || ''; } catch { /* stockage refusé */ }
  return { url, ici: false };
}

async function ouvrirSalleEnLigne(relais, adv) {
  let r;
  try { r = await fetch(api(relais, 'salles'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ livre: adv }) }); }
  catch { throw new Error(`Le relais ${hote(relais)} ne répond pas. Vérifiez l'adresse et la connexion.`); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || `Le relais a refusé la salle (erreur ${r.status}).`);
  return j;
}

/**
 * Liaison d'une fenêtre avec la partie : toujours le canal local (fenêtres de ce navigateur) ; en plus, si la
 * partie est en ligne, le flux du relais (reçu) et ses adresses d'envoi. Avec le jeton, on est la régie :
 * on reçoit les bulletins des manettes et on publie l'état.
 */
function useLiaison({ salle, relais, jeton, onMessage }) {
  const cb = useRef(onMessage);
  cb.current = onMessage;
  const envoyerLocal = useCanal(salle, m => cb.current?.(m));
  const [statut, setStatut] = useState(relais ? 'connexion' : 'local');
  const [manettes, setManettes] = useState(0);
  const dernier = useRef(null);
  const minuteur = useRef(null);
  const publier = () => {
    const q = dernier.current;
    if (!relais || !jeton || !q) return;
    const { annuler, ...etat } = q; // l'historique d'annulation reste à la régie
    fetch(api(relais, `salles/${salle}/etat`), { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jeton}` }, body: JSON.stringify(etat) })
      .then(r => setStatut(r.ok ? 'en-ligne' : r.status === 404 ? 'fermee' : 'coupe'), () => setStatut('coupe'));
  };
  useEffect(() => {
    if (!relais || !salle || typeof EventSource !== 'function') return undefined;
    const es = new EventSource(api(relais, `salles/${salle}/flux${jeton ? `?jeton=${encodeURIComponent(jeton)}` : ''}`));
    const ecoute = (type, f) => es.addEventListener(type, e => { let d; try { d = JSON.parse(e.data); } catch { return; } f(d); });
    es.onopen = () => { setStatut('en-ligne'); publier(); }; // retour du réseau : la régie republie son dernier état
    es.onerror = () => setStatut(es.readyState === 2 ? 'fermee' : 'coupe');
    ecoute('etat', partie => cb.current?.({ type: 'etat', partie }));
    ecoute('vote', v => cb.current?.({ ...v, type: 'vote' }));
    ecoute('presence', x => setManettes(x.manettes || 0));
    ecoute('fermee', () => { setStatut('fermee'); es.close(); });
    return () => es.close();
  }, [salle, relais, jeton]);
  const envoyer = msg => {
    envoyerLocal(msg);
    if (!relais) return;
    if (msg.type === 'vote') {
      const { type, ...v } = msg;
      fetch(api(relais, `salles/${salle}/vote`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) })
        .then(r => { if (!r.ok && r.status !== 429) setStatut(r.status === 404 ? 'fermee' : 'coupe'); }, () => setStatut('coupe'));
    }
    if (msg.type === 'etat' && jeton) { dernier.current = msg.partie; clearTimeout(minuteur.current); minuteur.current = setTimeout(publier, 120); }
  };
  return { envoyer, statut, manettes };
}

const STATUTS = {
  connexion: 'connexion au relais…',
  'en-ligne': 'en ligne',
  coupe: 'liaison coupée : les votes reprendront à son retour',
  fermee: 'salle fermée par le relais',
};

function QrRejoindre({ relais, salle, taille = 220 }) {
  const lien = lienRejoindre(relais, salle);
  const qr = useMemo(() => qrMatrix(lien), [lien]);
  if (!qr) return null;
  return html`<svg class="pt-qr" width=${taille} height=${taille} viewBox=${`0 0 ${qr.size} ${qr.size}`} shape-rendering="crispEdges" role="img"
    aria-label=${`QR code pour rejoindre la salle ${salle} : ${lien}`}><rect width=${qr.size} height=${qr.size} fill="#fff" /><path fill="#000" d=${qr.path} /></svg>`;
}

/* ---------- page #/partie/<livre>/<regie|projection>?salle=XXXX ---------- */
function PartiePage({ id, sub, query }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { loadAdventure(id).then(setData, e => setErr(e.message)); }, [id]);
  if (err) return html`<main class="page pt-page"><p class="pt-alerte" role="alert">${err}</p></main>`;
  if (!data) return html`<main class="page pt-page"><p>Chargement du livre…</p></main>`;
  const adv = data.adventure;
  if (sub === 'projection') return html`<${Projection} adv=${adv} source=${data.source} salle=${query.salle} />`;
  if (sub === 'joueur') return html`<${Joueur} adv=${adv} source=${data.source} salle=${(query.salle || '').toUpperCase()} />`;
  if (!query.salle) return html`<${Preparer} adv=${adv} />`;
  return html`<${Regie} adv=${adv} source=${data.source} salle=${query.salle} />`;
}
registerRoute('partie', PartiePage);

/* ---------- #/rejoindre/<CODE> : un téléphone rejoint une partie en ligne (le livre vient du relais) ---------- */
function RejoindrePage({ id, query }) {
  const salle = String(id || '').toUpperCase();
  const relais = sansFin(query?.relais || location.origin);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [code, setCode] = useState('');
  useEffect(() => {
    if (!salle) return;
    fetch(api(relais, `salles/${salle}/livre`), { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(r.status === 404 ? `Aucune salle « ${salle} » : vérifiez le code projeté.` : `Le relais ne répond pas (erreur ${r.status}).`); return r.json(); })
      .then(l => setData(normalizeAdventure(l)), e => setErr(e.message === 'Failed to fetch' ? 'Pas de connexion au relais.' : e.message));
  }, [salle, relais]);
  if (!salle || err) {
    const entrer = e => { e.preventDefault(); const c = code.trim().toUpperCase(); if (c) location.hash = `#/rejoindre/${encodeURIComponent(c)}`; };
    return html`<main class="page pt-page pt-manette" lang="fr">
      <h1>Rejoindre une partie</h1>
      ${err && html`<p class="pt-alerte" role="alert">${err}</p>`}
      <form class="pt-code-form" onSubmit=${entrer}>
        <label for="pt-code">Code de la salle <span class="pt-note">(affiché sur la projection)</span></label>
        <input id="pt-code" class="pt-code-champ" autocomplete="off" autocapitalize="characters" maxlength="8" required
          value=${code} onInput=${e => setCode(e.currentTarget.value)} />
        <button type="submit" class="btn primary">Rejoindre</button>
      </form>
    </main>`;
  }
  if (!data) return html`<main class="page pt-page pt-manette"><p role="status">Connexion à la salle ${salle}…</p></main>`;
  return html`<${Manette} adv=${data} source="relais" salle=${salle} relais=${relais} />`;
}
registerRoute('rejoindre', RejoindrePage);

/* ---------- #/parties : la porte d'entrée « Jouer en partie » (je rejoins / j'anime) ---------- */
function PartiesPage() {
  const [relais, setRelais] = useState(null);
  const [livres, setLivres] = useState(null);
  const [code, setCode] = useState('');
  useEffect(() => {
    trouverRelais().then(setRelais);
    listLibrary().then(l => setLivres(l.filter(e => e.kind !== 'document')), () => setLivres([]));
  }, []);
  const entrer = e => { e.preventDefault(); const c = code.trim().toUpperCase(); if (c) location.hash = `#/rejoindre/${encodeURIComponent(c)}`; };
  return html`<main class="page pt-page pt-parties" lang="fr">
    <h1>Jouer en partie</h1>
    <p class="pt-lead">Un livre dont vous êtes le héros, joué par toute une salle : l'animateur projette, les groupes votent,
      débattent et revotent.</p>
    <div class="pt-portes">
      <section class="pt-porte" aria-labelledby="pt-je-rejoins">
        <h2 id="pt-je-rejoins">Je rejoins une partie</h2>
        ${relais?.ici
          ? html`<form class="pt-code-form" onSubmit=${entrer}>
              <label for="pt-code">Code de la salle <span class="pt-note">(affiché sur la projection)</span></label>
              <input id="pt-code" class="pt-code-champ" autocomplete="off" autocapitalize="characters" maxlength="8" required
                value=${code} onInput=${e => setCode(e.currentTarget.value)} />
              <button type="submit" class="btn primary">Rejoindre</button>
            </form>
            <p class="pt-note">Ou scannez le QR code projeté.</p>`
          : html`<p class="pt-note">Scannez le QR code projeté par l'animateur : il ouvre la partie sur votre téléphone.</p>`}
      </section>
      <section class="pt-porte" aria-labelledby="pt-j-anime">
        <h2 id="pt-j-anime">J'anime une partie</h2>
        <p class="pt-note">Choisissez le livre ; vous réglerez ensuite les groupes et la façon de voter.</p>
        ${livres === null ? html`<p>Chargement des livres…</p>` : html`<ul class="pt-livres">${livres.map(e => html`<li key=${e.source + e.id}>
          <span class="pt-livre-titre"><b>${e.title || e.id}</b>${e.author ? html`<span class="pt-note"> · ${e.author}</span>` : ''}</span>
          <a class="btn small primary" href=${`#/partie/${encodeURIComponent(e.id)}/regie`} aria-label=${`Animer « ${e.title || e.id} »`}>Animer</a></li>`)}</ul>`}
        <p class="pt-note">Votre livre n'est pas dans la liste ? Importez-le (.lhz) depuis la <a href="#/">bibliothèque</a> : il restera sur cet appareil.</p>
      </section>
    </div>
  </main>`;
}
registerRoute('parties', PartiesPage);
registerLibraryAction({ id: 'parties', order: 5, Action: () => html`<a class="btn" href="#/parties"><${IcoSalle} />Jouer en partie</a>` });

// Site servi par un relais (partie.ankor.re…) : on arrive directement sur « Jouer en partie ». Une seule fois, au
// chargement : revenir ensuite à la bibliothèque (#/) reste possible.
if (typeof location !== 'undefined' && (!location.hash || location.hash === '#' || location.hash === '#/')) {
  trouverRelais().then(r => { if (r.ici && (!location.hash || location.hash === '#' || location.hash === '#/')) location.replace('#/parties'); });
}

/* ---------- préparation : nombre de groupes, façon de voter ---------- */
function Preparer({ adv }) {
  const [n, setN] = useState(4);
  const [saisie, setSaisie] = useState('groupe');
  const [enLigne, setEnLigne] = useState(false);
  const [relais, setRelais] = useState({ url: '', ici: false });
  const [occupe, setOccupe] = useState(false);
  useEffect(() => { trouverRelais().then(r => { setRelais(r); if (r.ici) setEnLigne(true); }); }, []);
  const remarques = useMemo(() => P.verifierPartie(adv), [adv]);
  const lancer = async () => {
    let salle = P.codeSalle();
    let url = '';
    if (enLigne) {
      url = sansFin(relais.url);
      if (!/^https?:\/\//.test(url)) { toast('Indiquez l’adresse du relais (https://…).'); return; }
      setOccupe(true);
      try {
        const r = await ouvrirSalleEnLigne(url, adv);
        salle = r.salle;
        try { localStorage.setItem(CLE_JETON(salle), r.jeton); if (!relais.ici) localStorage.setItem(CLE_RELAIS, url); } catch { /* stockage refusé */ }
      } catch (e) { toast(e.message); setOccupe(false); return; }
    }
    const p = P.creerPartie(adv, { groupes: n, saisie, salle, seed: Math.floor(Math.random() * 1e9) });
    if (url) p.relais = url;
    ecrire(salle, p);
    location.hash = `#/partie/${encodeURIComponent(adv.id)}/regie?salle=${salle}`;
  };
  return html`<main class="page pt-page pt-preparer" lang="fr">
    <h1>Jouer « ${adv.meta?.title || adv.id} » en partie</h1>
    <p class="pt-lead">Vous êtes l'animateur : la régie reste sur votre écran, la projection va au vidéoprojecteur.
      Seul avec un groupe, c'est le livre dont vous êtes le héros ; avec plusieurs groupes, la salle vote, débat et revote.</p>
    <fieldset class="pt-champ"><legend>Combien de groupes ?</legend>
      <div class="pt-nombres">${Array.from({ length: P.MAX_GROUPES }, (_, i) => i + 1).map(k => html`
        <button type="button" class=${'btn' + (k === n ? ' primary' : '')} aria-pressed=${k === n} onClick=${() => setN(k)}>${k}</button>`)}</div>
      <p class="pt-apercu"><${Groupes} p=${{ groupes: P.groupesParDefaut(n) }} ids=${P.groupesParDefaut(n).map(g => g.id)} /></p>
    </fieldset>
    <fieldset class="pt-champ"><legend>Comment la salle vote-t-elle ?</legend>
      <label class="pt-radio"><input type="radio" name="saisie" checked=${saisie === 'groupe'} onChange=${() => setSaisie('groupe')} />
        <span><b>Un choix par groupe</b> : un porte-parole, une carte levée, un téléphone par groupe. Vous cliquez le choix du groupe.</span></label>
      <label class="pt-radio"><input type="radio" name="saisie" checked=${saisie === 'main-levee'} onChange=${() => setSaisie('main-levee')} />
        <span><b>Main levée</b> : vous comptez les mains, groupe par groupe. Le débat mesure alors combien ont changé d'avis.</span></label>
    </fieldset>
    <fieldset class="pt-champ"><legend>Les joueurs votent-ils aussi sur leur téléphone ?</legend>
      <label class="pt-radio"><input type="radio" name="reseau" checked=${!enLigne} onChange=${() => setEnLigne(false)} />
        <span><b>Non, tout se passe dans la salle</b> : sans réseau, sur cet ordinateur.</span></label>
      <label class="pt-radio"><input type="radio" name="reseau" checked=${enLigne} onChange=${() => setEnLigne(true)} />
        <span><b>Oui, en ligne</b> : chacun rejoint avec le code de la salle (QR code projeté) et vote sur son téléphone.
          Aucun nom ; la salle s'efface d'elle-même après trois jours sans activité.</span></label>
      ${enLigne && !relais.ici && html`<label class="pt-relais">Adresse du relais
        <input type="url" placeholder="https://…" value=${relais.url} onInput=${e => setRelais({ url: e.currentTarget.value, ici: false })} /></label>`}
      ${enLigne && relais.ici && html`<p class="pt-note">Relais : ${hote(relais.url)}.</p>`}
    </fieldset>
    ${remarques.length > 0 && html`<details class="pt-remarques"><summary>${remarques.length} remarque${remarques.length > 1 ? 's' : ''} sur le livre</summary>
      <ul>${remarques.map(r => html`<li>${r.message}</li>`)}</ul></details>`}
    <p><button type="button" class="btn primary" disabled=${occupe} onClick=${lancer}>${occupe ? 'Ouverture de la salle…' : 'Commencer la partie'}</button></p>
    <p class="pt-note">Les votes sont anonymes : des groupes et des comptes, aucun nom.</p>
    <p class="pt-note">Vous êtes joueur ? <a href=${`#/partie/${encodeURIComponent(adv.id)}/joueur`}>Rejoindre une partie avec le code de la salle</a>.</p>
  </main>`;
}

/* ---------- régie ---------- */
function Regie({ adv, source, salle }) {
  const [p, setP] = useState(() => lire(salle));
  const [bilan, setBilan] = useState(false);
  const [jeton] = useState(() => { try { return localStorage.getItem(CLE_JETON(salle)) || ''; } catch { return ''; } });
  const { envoyer, statut, manettes } = useLiaison({ salle, relais: p?.relais, jeton, onMessage: m => {
    if (m?.type === 'demande' && p) envoyer({ type: 'etat', partie: p });
    // Un joueur vote depuis sa manette : la régie est seule à écrire la partie, elle compte le bulletin.
    if (m?.type === 'vote') setP(q => (q ? P.voterJoueur(q, m.piste, m) : q));
  } });
  useEffect(() => { if (p) { ecrire(salle, p); envoyer({ type: 'etat', partie: p }); } }, [p]);
  if (!p) return html`<main class="page pt-page"><p class="pt-alerte" role="alert">Cette partie n'existe plus sur cet appareil.</p>
    <p><a class="btn primary" href=${`#/partie/${encodeURIComponent(adv.id)}/regie`}>Préparer une nouvelle partie</a></p></main>`;
  // Une erreur codée (égalité, aucun vote) remonte à la piste, qui propose de départager ; les autres → message.
  const faire = fn => { try { setP(fn(p)); } catch (e) { if (e.code) throw e; toast(e.message); } };
  const projeter = () => {
    const url = `${location.pathname}${location.search}#/partie/${encodeURIComponent(adv.id)}/projection?salle=${salle}`;
    const w = window.open(url, `yahb-projection-${salle}`, 'popup,width=1280,height=720');
    if (!w) toast('Le navigateur a bloqué la fenêtre : autorisez les fenêtres pour ce site, ou ouvrez la projection dans un autre onglet.');
  };
  const manette = () => {
    const url = p.relais ? lienRejoindre(p.relais, salle) : `${location.pathname}${location.search}#/partie/${encodeURIComponent(adv.id)}/joueur?salle=${salle}`;
    if (!window.open(url, '_blank')) toast('Le navigateur a bloqué l’onglet : ouvrez la manette à la main, code de salle ' + salle + '.');
  };
  return html`<main class="page pt-page pt-regie" lang="fr">
    <header class="pt-entete">
      <div><h1>${p.titre}</h1><p class="pt-sous">Régie · salle <b class="pt-code">${salle}</b> · ${p.saisie === 'main-levee' ? 'main levée' : 'un choix par groupe'}
        ${p.relais && html` · <span class=${'pt-statut ' + statut} role="status">${statut === 'en-ligne' ? `en ligne · ${manettes} manette${manettes > 1 ? 's' : ''} connectée${manettes > 1 ? 's' : ''}` : STATUTS[statut]}</span>`}</p></div>
      <div class="row pt-actions">
        <button type="button" class="btn primary" onClick=${projeter}>Ouvrir la projection</button>
        <button type="button" class="btn" disabled=${!P.peutAnnuler(p)} onClick=${() => setP(P.annuler(p))}>Annuler</button>
        <button type="button" class="btn" onClick=${manette} title="Un onglet où un joueur choisit son groupe et vote lui-même">Ouvrir une manette</button>
        <button type="button" class="btn" onClick=${() => setBilan(true)}>Bilan</button>
        <a class="btn ghost" href=${`#/partie/${encodeURIComponent(adv.id)}/regie`}>Nouvelle partie</a>
      </div>
    </header>
    ${p.relais
      ? html`<p class="pt-rejoindre">Les joueurs rejoignent sur <b>${hote(p.relais)}</b> avec le code <b class="pt-code">${salle}</b>
          (QR code sur la projection) : <a href=${lienRejoindre(p.relais, salle)} target="_blank" rel="noopener">${lienRejoindre(p.relais, salle)}</a></p>`
      : html`<p class="pt-rejoindre">Les joueurs peuvent aussi voter eux-mêmes : « Ouvrir une manette », puis le code <b class="pt-code">${salle}</b>.
          Partie sans réseau : les manettes marchent sur cet ordinateur (autres onglets). Pour les téléphones, choisissez « en ligne » en préparant la partie.</p>`}
    ${p.fin && html`<p class="pt-fin-partie" role="status"><b>Partie terminée.</b> Ouvrez le bilan pour voir où la salle a chuté et ce que le débat a fait bouger.</p>`}
    <div class=${'pt-pistes' + (p.pistes.length > 1 ? ' plusieurs' : '')}>
      ${p.pistes.map(pi => html`<${PisteRegie} key=${pi.id} adv=${adv} source=${source} p=${p} pi=${pi} faire=${faire} />`)}
    </div>
    ${bilan && html`<${Bilan} adv=${adv} p=${p} onClose=${() => setBilan(false)} />`}
  </main>`;
}

function PisteRegie({ adv, source, p, pi, faire }) {
  const sec = adv.sections[pi.etat.section] || {};
  const regles = P.reglesScene(adv, pi.etat.section);
  const votables = P.choixVotables(adv, pi);
  const issues = P.issuesManuelles(adv, pi);
  const [egalite, setEgalite] = useState(null);
  const decider = forcer => {
    try { faire(q => P.decider(q, adv, pi.id, { forcer })); setEgalite(null); } catch (e) { if (e.code) setEgalite(e); else toast(e.message); }
  };
  const lettre = idx => P.LETTRES[votables.findIndex(c => c.index === idx)] || '?';
  return html`<section class="pt-piste" aria-label=${`Piste de ${pi.groupes.map(g => P.groupe(p, g)?.nom).join(', ')}`}>
    <header class="pt-piste-tete">
      <${Groupes} p=${p} ids=${pi.groupes} />
      <span class="pt-num">§ ${pi.etat.section}${sec.title ? ` · ${sec.title}` : ''}</span>
      <span class="pt-etiquettes">
        <span class="pt-etiquette">${regles.type === 'verifiable' ? 'vérifiable' : 'opinion'}</span>
        ${regles.decision === 'separes' && html`<span class="pt-etiquette">chemins séparés</span>`}
      </span>
    </header>
    <details class="pt-texte" open=${pi.phase === 'lecture'}><summary>Texte du paragraphe</summary><${Prose} text=${sec.text || ''} /></details>

    ${pi.phase === 'fin' && html`<p class="pt-fin"><b>${pi.etat.ended === 'victory' ? 'Fin heureuse.' : 'Fin.'}</b> ${pi.etat.endReason || ''}</p>`}

    ${pi.phase === 'lecture' && html`<div class="pt-commandes">
      ${votables.length >= 2 && html`<button type="button" class="btn primary" onClick=${() => faire(q => P.ouvrirVote(q, pi.id))}>Ouvrir le vote</button>`}
      ${votables.length === 1 && html`<button type="button" class="btn primary" onClick=${() => decider(votables[0].index)}>Continuer : ${votables[0].text}</button>`}
      ${votables.length >= 2 && html`<details class="pt-sans-vote"><summary>Décider sans vote</summary>
        <div class="row">${votables.map(c => html`<button type="button" class="btn small" onClick=${() => decider(c.index)}>${lettre(c.index)}. ${c.text}</button>`)}</div></details>`}
      ${issues.length > 0 && html`<div class="pt-issues"><p>Issue décidée en salle (combat, test, défi…) :</p>
        <div class="row">${issues.map(t => html`<button type="button" class="btn small" onClick=${() => faire(q => P.aller(q, adv, pi.id, t.to))}>${t.label} → § ${t.to}</button>`)}</div></div>`}
      ${!votables.length && !issues.length && !sec.ending && html`<p class="pt-note">Ce paragraphe ne propose aucune suite disponible.</p>`}
    </div>`}

    ${pi.phase === 'vote' && html`<${Saisie} adv=${adv} p=${p} pi=${pi} votables=${votables} faire=${faire} />`}

    ${(pi.phase === 'revele' || pi.phase === 'cache' || pi.phase === 'correction') && html`<${Resultats} adv=${adv} p=${p} pi=${pi} regles=${regles} regie=${true} />
      <div class="pt-commandes">
        ${pi.phase === 'revele' && regles.type === 'verifiable' && html`<button type="button" class="btn" onClick=${() => faire(q => P.corriger(q, adv, pi.id))}>Montrer la bonne réponse</button>`}
        ${pi.tour === 1 && pi.phase !== 'correction' && html`<button type="button" class="btn" onClick=${() => faire(q => P.debattre(q, pi.id))}>Débattre, puis revoter</button>`}
        <button type="button" class="btn primary" onClick=${() => decider(null)}>Valider la suite</button>
      </div>`}

    ${pi.phase === 'debat' && html`<div class="pt-debat-regie">
      <p><b>Débat en cours.</b> ${regles.debat || 'Chaque groupe défend son choix : une raison, une minute.'}</p>
      ${regles.indice && html`<p class="pt-indice"><b>Indice à donner si besoin :</b> ${regles.indice}</p>`}
      <button type="button" class="btn primary" onClick=${() => faire(q => P.revoter(q, pi.id))}>Revoter</button>
    </div>`}

    ${egalite && html`<div class="pt-egalite" role="alert"><p><b>${egalite.message}</b></p>
      <div class="row">${egalite.candidats.map(idx => html`<button type="button" class="btn" onClick=${() => decider(idx)}>${lettre(idx)}. ${adv.sections[pi.etat.section].choices[idx].text}</button>`)}</div></div>`}
  </section>`;
}

/** Saisie des votes : un clic par groupe, ou les mains comptées (− / + / nombre). */
function Saisie({ adv, p, pi, votables, faire }) {
  const st = P.statsTour(adv, pi, pi.comptes, p);
  return html`<div class="pt-saisie">
    <p class="pt-tour"><b>Tour ${pi.tour}</b> · ${st.ontVote}/${st.groupes} groupe${st.groupes > 1 ? 's ont' : ' a'} voté${p.saisie === 'main-levee' ? ` · ${st.total} main${st.total > 1 ? 's' : ''}` : ''}${P.nbBulletins(pi) ? ` · ${P.nbBulletins(pi)} manette${P.nbBulletins(pi) > 1 ? 's ont' : ' a'} voté` : ''}</p>
    <div class="pt-table-wrap"><table class="pt-table">
      <thead><tr><th scope="col">Groupe</th>${votables.map((c, i) => html`<th scope="col" title=${c.text}><span class="pt-lettre">${P.LETTRES[i]}</span> <span class="pt-choix-court">${c.text}</span></th>`)}</tr></thead>
      <tbody>${pi.groupes.map(gid => {
        const g = pi.comptes[gid] || {};
        return html`<tr><th scope="row"><${Groupe} p=${p} gid=${gid} /></th>${votables.map((c, i) => {
          const n = g[c.index] || 0;
          const nom = `${P.groupe(p, gid)?.nom} : ${P.LETTRES[i]}`;
          return p.saisie === 'groupe'
            ? html`<td><button type="button" class=${'pt-case' + (n ? ' on' : '')} aria-pressed=${!!n} aria-label=${nom} onClick=${() => faire(q => P.choixDuGroupe(q, pi.id, gid, c.index))}>${n ? '✓' : ''}</button></td>`
            : html`<td><span class="pt-compteur">
                <button type="button" class="btn small" aria-label=${`${nom}, une main de moins`} onClick=${() => faire(q => P.compter(q, pi.id, gid, c.index, -1))}>−</button>
                <input type="number" min="0" inputmode="numeric" value=${n} aria-label=${`${nom}, nombre de mains`} onChange=${e => faire(q => P.fixerCompte(q, pi.id, gid, c.index, e.currentTarget.value))} />
                <button type="button" class="btn small" aria-label=${`${nom}, une main de plus`} onClick=${() => faire(q => P.compter(q, pi.id, gid, c.index, 1))}>+</button>
              </span></td>`;
        })}</tr>`;
      })}</tbody>
    </table></div>
    <div class="pt-commandes"><button type="button" class="btn primary" disabled=${!st.total} onClick=${() => faire(q => P.reveler(q, adv, pi.id))}>Clore le vote et révéler</button></div>
  </div>`;
}

/**
 * Résultats d'un vote. Côté régie : tout, plus le conseil. Côté salle : rien pendant un premier tour « caché »,
 * la bonne réponse et les « pourquoi » seulement en phase de correction.
 */
function Resultats({ adv, p, pi, regles, regie }) {
  const st = P.statsTour(adv, pi, pi.comptes, p);
  const st1 = pi.tour1 ? P.statsTour(adv, pi, pi.tour1, p) : null;
  const b = st1 ? P.bascule(st1, st) : null;
  const corrige = pi.phase === 'correction';
  const cache = pi.phase === 'cache' && !regie;
  const seuil = corrige ? P.seuilAtteint(st, regles) : null;
  if (cache) return html`<div class="pt-cache" role="status"><p><b>Les votes sont enregistrés.</b> Ils resteront secrets jusqu'après le débat.</p></div>`;
  // La longueur d'une barre est la PART des voix (50 % = demi-barre), jamais relative au plus grand vote.
  const part = (n, total) => (total ? (n / total) * 100 : 0);
  return html`<div class="pt-resultats">
    ${regie && html`<p class="pt-conseil"><b>Conseil :</b> ${P.conseil(st, regles).texte}${st.taux != null ? ` (${pct(st.taux)} de bonnes réponses)` : ''}</p>`}
    ${corrige && st.taux != null && html`<p class="pt-taux"><b>${pct(st.taux)}</b> de bonnes réponses</p>`}
    ${b && html`<p class="pt-bascule">${P.phraseBascule(b)}</p>`}
    ${seuil && html`<p class="pt-seuil" role="status"><span aria-hidden="true">★</span> ${seuil}</p>`}
    <ol class="pt-barres">${st.choix.map(c => {
      const avant = st1?.choix.find(x => x.index === c.index);
      const juste = (corrige || regie) && c.juste;
      const qui = st.parGroupe.filter(g => g.majoritaires.includes(c.index)).map(g => g.groupe);
      return html`<li class=${'pt-barre' + (juste ? ' juste' : '') + (corrige && c.juste === false ? ' faux' : '')}>
        <div class="pt-barre-tete"><span class="pt-lettre">${c.lettre}</span><span class="pt-barre-texte">${c.texte}</span>
          ${juste && html`<span class="pt-marque">✓ bonne réponse</span>`}</div>
        ${avant && html`<div class="pt-jauge avant" style=${`--w:${part(avant.n, st1.total)}%`}><span>avant : ${avant.n} · ${pct(avant.part)}</span></div>`}
        <div class="pt-jauge" style=${`--w:${part(c.n, st.total)}%`}><span>${st1 ? 'après : ' : ''}${c.n} · ${pct(c.part)}</span></div>
        ${qui.length > 0 && p.groupes.length > 1 && html`<div class="pt-qui"><${Groupes} p=${p} ids=${qui} taille=${18} /></div>`}
        ${corrige && c.juste === false && c.pourquoi && html`<p class="pt-pourquoi"><b>Pourquoi pas :</b> ${c.pourquoi}</p>`}
      </li>`;
    })}</ol>
  </div>`;
}

function Bilan({ adv, p, onClose }) {
  const md = useMemo(() => P.bilanMarkdown(p, adv), [p]);
  const s = P.saillants(p);
  return html`<${Modal} title="Bilan de la partie" onClose=${onClose}>
    <div class="pt-bilan">
      ${s.chute && html`<p><b>Où la salle a le plus chuté :</b> § ${s.chute.j.section}${s.chute.j.titre ? ` (${s.chute.j.titre})` : ''}, ${pct(s.chute.taux)} de bonnes réponses au premier vote.</p>`}
      ${s.debat?.bascule?.auMoins > 0 && html`<p><b>Le débat qui a le plus fait bouger :</b> § ${s.debat.section} — ${P.phraseBascule(s.debat.bascule)}</p>`}
      ${!s.decisions && html`<p>Aucune décision pour l'instant.</p>`}
      <pre class="pt-md">${md}</pre>
      <div class="row"><button type="button" class="btn primary" onClick=${() => download(new Blob([md], { type: 'text/markdown' }), `bilan-${adv.id}-${p.salle || 'partie'}.md`)}>Télécharger le bilan</button></div>
    </div>
  <//>`;
}

/* ---------- projection (la salle) ---------- */
function Projection({ adv, source, salle }) {
  const [p, setP] = useState(() => lire(salle));
  const envoyer = useCanal(salle, m => { if (m?.type === 'etat' && m.partie) setP(m.partie); });
  useEffect(() => { envoyer({ type: 'demande' }); }, []);
  useEffect(() => {
    // Repli sans BroadcastChannel : la régie écrit dans le stockage local, l'événement « storage » arrive ici.
    const on = e => { if (e.key === CLE(salle) && e.newValue) { try { setP(JSON.parse(e.newValue)); } catch { /* illisible */ } } };
    addEventListener('storage', on);
    document.documentElement.classList.add('lh-full', 'pt-projette');
    return () => { removeEventListener('storage', on); document.documentElement.classList.remove('lh-full', 'pt-projette'); };
  }, [salle]);
  const pleinEcran = () => { document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.().catch(() => {}); };
  if (!p) return html`<main class="pt-projection pt-attente" lang="fr"><p>En attente de la régie… salle <b>${salle}</b></p></main>`;
  return html`<main class="pt-projection" lang="fr">
    <header class="pt-proj-tete"><span class="pt-proj-titre">${p.titre}</span><span class="pt-proj-salle">${p.relais ? `${hote(p.relais)} · ` : ''}salle <b>${salle}</b></span>
      <button type="button" class="btn small" onClick=${pleinEcran} aria-label="Plein écran">⛶</button></header>
    ${p.relais && !p.journal.length && html`<aside class="pt-proj-rejoindre" aria-label="Rejoindre la partie">
      <${QrRejoindre} relais=${p.relais} salle=${salle} />
      <p>Sur ton téléphone :<br /><b>${hote(p.relais)}</b><br />code <b class="pt-code-grand">${salle}</b></p>
    </aside>`}
    <div class=${'pt-proj-pistes n' + p.pistes.length}>
      ${p.pistes.map(pi => html`<${PisteProjetee} key=${pi.id} adv=${adv} source=${source} p=${p} pi=${pi} />`)}
    </div>
  </main>`;
}

function PisteProjetee({ adv, source, p, pi }) {
  const sec = adv.sections[pi.etat.section] || {};
  const regles = P.reglesScene(adv, pi.etat.section);
  const votables = P.choixVotables(adv, pi);
  const st = P.statsTour(adv, pi, pi.comptes, p);
  const plusieurs = p.pistes.length > 1;
  return html`<section class="pt-proj-piste" aria-live="polite">
    ${(plusieurs || p.groupes.length > 1) && html`<div class="pt-proj-groupes"><${Groupes} p=${p} ids=${pi.groupes} taille=${plusieurs ? 22 : 26} /></div>`}
    ${sec.title && html`<h2 class="pt-proj-h">${sec.title}</h2>`}
    ${sec.image && !plusieurs && html`<div class="pt-proj-image"><${AssetImg} adv=${adv} source=${source} path=${sec.image} alt="" eager=${true} /></div>`}
    ${(pi.phase === 'lecture' || pi.phase === 'vote' || pi.phase === 'fin') && html`<div class="pt-proj-texte"><${Prose} text=${sec.text || ''} /></div>`}
    ${pi.phase === 'fin' && html`<p class="pt-proj-fin">${pi.etat.ended === 'victory' ? 'Fin heureuse !' : 'Fin.'}</p>`}
    ${(pi.phase === 'lecture' || pi.phase === 'vote') && votables.length >= 2 && html`<ol class="pt-proj-choix">${votables.map((c, i) => html`
      <li><span class="pt-lettre">${P.LETTRES[i]}</span> ${c.text}</li>`)}</ol>`}
    ${pi.phase === 'vote' && html`<p class="pt-proj-bandeau"><b>À vous de choisir !</b> ${pi.tour === 2 ? 'Second vote, après le débat. ' : ''}${st.ontVote}/${st.groupes} groupe${st.groupes > 1 ? 's ont' : ' a'} voté.</p>`}
    ${(pi.phase === 'revele' || pi.phase === 'cache' || pi.phase === 'correction') && html`<${Resultats} adv=${adv} p=${p} pi=${pi} regles=${regles} regie=${false} />`}
    ${pi.phase === 'debat' && html`<div class="pt-proj-debat"><p class="pt-proj-bandeau"><b>Débat !</b> ${regles.debat || 'Chaque groupe défend son choix : une raison, une minute.'}</p>
      <ol class="pt-proj-choix">${votables.map((c, i) => html`<li><span class="pt-lettre">${P.LETTRES[i]}</span> ${c.text}</li>`)}</ol></div>`}
  </section>`;
}

/* ---------- manette d'un joueur : #/partie/<livre>/joueur?salle=XXXX ---------- */
// Le joueur choisit son groupe et vote lui-même. Il ENVOIE un bulletin ; seule la régie écrit la partie, puis la
// renvoie à tout le monde. Identité : un numéro tiré au hasard, propre à l'onglet (aucun nom, aucun compte).
const CLE_MOI = salle => `yahb-joueur|${salle}`;
const lireMoi = salle => {
  try { const m = JSON.parse(sessionStorage.getItem(CLE_MOI(salle)) || 'null'); if (m?.id) return m; } catch { /* illisible */ }
  return { id: Math.random().toString(36).slice(2, 10), g: null };
};
const ecrireMoi = (salle, m) => { try { sessionStorage.setItem(CLE_MOI(salle), JSON.stringify(m)); } catch { /* refusé */ } };

function Joueur({ adv, source, salle }) {
  const [code, setCode] = useState('');
  if (salle) return html`<${Manette} adv=${adv} source=${source} salle=${salle} />`;
  const entrer = e => {
    e.preventDefault();
    const c = code.trim().toUpperCase();
    if (c) location.hash = `#/partie/${encodeURIComponent(adv.id)}/joueur?salle=${encodeURIComponent(c)}`;
  };
  return html`<main class="page pt-page pt-manette" lang="fr">
    <h1>Rejoindre « ${adv.meta?.title || adv.id} »</h1>
    <form class="pt-code-form" onSubmit=${entrer}>
      <label for="pt-code">Code de la salle <span class="pt-note">(affiché sur la projection)</span></label>
      <input id="pt-code" class="pt-code-champ" autocomplete="off" autocapitalize="characters" maxlength="8" required
        value=${code} onInput=${e => setCode(e.currentTarget.value)} />
      <button type="submit" class="btn primary">Rejoindre</button>
    </form>
  </main>`;
}

function Manette({ adv, source, salle, relais = null }) {
  const [p, setP] = useState(() => lire(salle));
  const [moi, setMoiBrut] = useState(() => lireMoi(salle));
  const [envoi, setEnvoi] = useState(null); // dernier bulletin envoyé : { cle, index }
  const setMoi = m => { setMoiBrut(m); ecrireMoi(salle, m); };
  const { envoyer, statut } = useLiaison({ salle, relais, jeton: '', onMessage: m => { if (m?.type === 'etat' && m.partie) setP(m.partie); } });
  useEffect(() => {
    ecrireMoi(salle, moi);
    envoyer({ type: 'demande' });
    const on = e => { if (e.key === CLE(salle) && e.newValue) { try { setP(JSON.parse(e.newValue)); } catch { /* illisible */ } } };
    addEventListener('storage', on);
    return () => removeEventListener('storage', on);
  }, [salle]);

  const groupes = p?.groupes || [];
  const g = groupes.find(x => x.id === moi.g) || (groupes.length === 1 ? groupes[0] : null);
  const pi = g ? p.pistes.find(x => x.groupes.includes(g.id)) : null;
  const cle = pi ? `${pi.id}|${pi.etat.section}|${pi.tour}` : '';
  const recu = pi?.bulletins?.[moi.id];
  const monVote = recu && recu.g === g?.id ? recu.i : null;
  const enAttente = pi?.phase === 'vote' && envoi?.cle === cle && envoi.index !== monVote;

  // Bulletin pas encore compté (régie fermée un instant, message perdu) : on le renvoie à chaque nouvel état.
  useEffect(() => {
    if (enAttente) envoyer({ type: 'vote', piste: pi.id, joueur: moi.id, groupe: g.id, index: envoi.index, tour: pi.tour });
  }, [p]);

  if (!p) return html`<main class="page pt-page pt-manette" lang="fr"><p class="pt-attente-joueur" role="status">On attend la régie… salle <b class="pt-code">${salle}</b></p>
    <p class="pt-note">${relais ? 'L’animateur n’a pas encore lancé la partie.' : 'La régie doit être ouverte sur cet ordinateur, avec ce code.'}
      <a href=${relais ? '#/rejoindre' : `#/partie/${encodeURIComponent(adv.id)}/joueur`}>Changer de code</a></p></main>`;
  if (p.adventureId !== adv.id) return html`<main class="page pt-page pt-manette" lang="fr"><p class="pt-alerte" role="alert">La salle ${salle} joue un autre livre.</p></main>`;

  if (!g) return html`<main class="page pt-page pt-manette" lang="fr">
    <h1>${p.titre}</h1>
    <fieldset class="pt-champ"><legend>Quel est ton groupe ?</legend>
      <div class="pt-choix-groupe">${groupes.map(x => html`<button type="button" class="btn pt-gros" onClick=${() => setMoi({ ...moi, g: x.id })}>
        <${Forme} forme=${x.forme} taille=${34} /><span>${x.nom}</span></button>`)}</div>
    </fieldset>
  </main>`;

  const sec = adv.sections[pi.etat.section] || {};
  const regles = P.reglesScene(adv, pi.etat.section);
  const votables = P.choixVotables(adv, pi);
  const lettre = idx => P.LETTRES[votables.findIndex(c => c.index === idx)] || '?';
  const voter = index => {
    const i = index === (envoi?.cle === cle ? envoi.index : monVote) ? null : index; // re-toucher son choix le retire
    setEnvoi({ cle, index: i });
    envoyer({ type: 'vote', piste: pi.id, joueur: moi.id, groupe: g.id, index: i, tour: pi.tour });
  };
  const affiche = envoi?.cle === cle ? envoi.index : monVote;
  const premier = pi.premiers?.[moi.id]?.i;
  const choixJuste = idx => sec.choices?.[idx]?.juste === true;
  const unSeulTel = p.saisie === 'groupe' && p.groupes.length > 1;

  return html`<main class="page pt-page pt-manette" lang="fr">
    <header class="pt-manette-tete">
      <span class="pt-groupe"><${Forme} forme=${g.forme} taille=${26} /><b>${g.nom}</b></span>
      ${groupes.length > 1 && html`<button type="button" class="btn small ghost" onClick=${() => setMoi({ ...moi, g: null })}>Changer de groupe</button>`}
    </header>
    ${sec.title && html`<h1 class="pt-manette-h">${sec.title}</h1>`}

    ${pi.phase === 'fin' && html`<div class="pt-proj-texte"><${Prose} text=${sec.text || ''} /></div>
      <p class="pt-fin"><b>${pi.etat.ended === 'victory' ? 'Fin heureuse !' : 'Fin.'}</b></p>`}

    ${pi.phase === 'lecture' && html`<div class="pt-proj-texte"><${Prose} text=${sec.text || ''} /></div>
      <p class="pt-note" role="status">Lisez ensemble : le vote va s’ouvrir.</p>`}

    ${pi.phase === 'vote' && html`<details class="pt-texte"><summary>Relire le paragraphe</summary><${Prose} text=${sec.text || ''} /></details>
      <p class="pt-consigne" role="status"><b>${pi.tour === 2 ? 'Second vote, après le débat.' : 'À toi de choisir.'}</b>
        ${unSeulTel ? ' Ton vote compte pour tout ton groupe : mettez-vous d’accord.' : ''}</p>
      <div class="pt-boutons-vote">${votables.map((c, i) => html`<button type="button" class=${'pt-vote' + (affiche === c.index ? ' on' : '')}
        aria-pressed=${affiche === c.index} onClick=${() => voter(c.index)}>
        <span class="pt-lettre">${P.LETTRES[i]}</span><span class="pt-vote-texte">${c.text}</span>${affiche === c.index ? html`<span class="pt-vote-marque">✓ mon choix</span>` : ''}</button>`)}</div>
      <p class="pt-note" aria-live="polite">${affiche == null ? 'Touche un choix. Tu pourras changer tant que le vote est ouvert.'
        : enAttente ? (relais && statut === 'coupe' ? 'Connexion perdue : ton vote partira dès son retour.' : 'Envoi…') : `Vote reçu : ${lettre(affiche)}. Tu peux encore changer.`}</p>`}

    ${pi.phase === 'cache' && html`<p class="pt-cache" role="status"><b>Vote enregistré${monVote != null ? ` (${lettre(monVote)})` : ''}.</b> Les résultats restent secrets jusqu’après le débat.</p>`}

    ${pi.phase === 'debat' && html`<div class="pt-proj-debat"><p class="pt-consigne"><b>Débat !</b> ${regles.debat || 'Chaque groupe défend son choix : une raison, une minute.'}</p>
      ${premier != null && html`<p>Ton premier vote : <b>${lettre(premier)}</b>. Prêt à le défendre… ou à changer d’avis ?</p>`}
      <ol class="pt-proj-choix">${votables.map((c, i) => html`<li><span class="pt-lettre">${P.LETTRES[i]}</span> ${c.text}</li>`)}</ol></div>`}

    ${(pi.phase === 'revele' || pi.phase === 'correction') && html`
      ${monVote != null && html`<p class="pt-mon-vote">
        Ton vote : <b>${lettre(monVote)}</b>${premier != null && premier !== monVote ? html` (au premier tour : ${lettre(premier)}, tu as changé d’avis)` : ''}
        ${pi.phase === 'correction' && regles.type === 'verifiable' && (choixJuste(monVote)
          ? html`<span class="pt-verdict juste">✓ bonne réponse</span>`
          : html`<span class="pt-verdict faux">✗ pas la bonne réponse</span>`)}</p>`}
      <${Resultats} adv=${adv} p=${p} pi=${pi} regles=${regles} regie=${false} />`}
  </main>`;
}

/* ---------- portes d'entrée : la carte du livre et l'éditeur ---------- */
const ouvrir = id => { location.hash = `#/partie/${encodeURIComponent(id)}/regie`; };
const IcoSalle = () => html`<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="11" rx="1.5"/><path d="M7 21v-2a2 2 0 0 1 2-2h0a2 2 0 0 1 2 2v2M13 21v-2a2 2 0 0 1 2-2h0a2 2 0 0 1 2 2v2"/></svg>`;
registerCardAction({ id: 'partie', order: 15, Action: ({ entry }) => html`<button type="button" class="btn small" onClick=${() => ouvrir(entry.id)}
  aria-label=${`Jouer « ${entry.title} » en partie, avec une salle`} title="Jouer en partie : groupes, vote, débat, projection"><${IcoSalle} />Partie</button>` });
registerEditorAction({ id: 'partie', order: 15, Action: ({ adv }) => html`<button type="button" class="btn small" onClick=${() => ouvrir(adv.id)}
  title="Jouer ce livre en partie, avec une salle"><${IcoSalle} />Partie</button>` });
