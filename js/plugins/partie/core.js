// Greffon « partie » — moteur pur (sans DOM, testé dans Node : tests/partie.test.mjs).
// Une partie joue un livre AVEC UNE SALLE : un animateur (la régie), 1 à 8 groupes, un écran projeté.
// L'animateur seul avec un groupe, c'est le livre dont vous êtes le héros augmenté ; plusieurs groupes, c'est la
// séance façon quiz projeté ou dilemme : on vote, on révèle, on débat, on revote, on mesure la bascule.
//
// Le livre décide toujours : chaque « piste » garde un état de partie ordinaire du moteur (rules.js) et avance par
// choose() / enter(). En chemin commun, tous les groupes partagent une piste ; en chemins séparés, une piste se
// divise selon les votes, et deux pistes qui arrivent au même paragraphe se rejoignent.
//
// Toutes les fonctions exportées prennent une partie et renvoient une partie NEUVE (jamais de modification en place).
// Conception : docs/PARTIE.md ; format pour les auteurs : docs/plugins/partie.md.

import { createHero, start, choicesFor, choose, enter, targetsOf } from '../../core/rules.js';

export const MAX_GROUPES = 8;

/** Les groupes se reconnaissent à une FORME et un NOM (jamais à la couleur seule) ; la couleur vient en renfort. */
export const FORMES = Object.freeze([
  { id: 'triangle', nom: 'Triangle', couleur: '#0072B2' },
  { id: 'rond', nom: 'Rond', couleur: '#D55E00' },
  { id: 'carre', nom: 'Carré', couleur: '#009E73' },
  { id: 'etoile', nom: 'Étoile', couleur: '#CC79A7' },
  { id: 'losange', nom: 'Losange', couleur: '#E69F00' },
  { id: 'hexagone', nom: 'Hexagone', couleur: '#56B4E9' },
  { id: 'croix', nom: 'Croix', couleur: '#8C6D31' },
  { id: 'coeur', nom: 'Cœur', couleur: '#6A3D9A' },
]);

export const LETTRES = 'ABCDEFGHIJKLMNOP';

/** Seuils de la règle de l'instruction par les pairs (Mazur) : sous 30 % on donne un indice, au-delà de 70 % on avance. */
export const SEUIL_BAS = 0.3;
export const SEUIL_HAUT = 0.7;

const clone = x => structuredClone(x);
const MAX_ANNULER = 30;

/* ------------------------------------------------------------------ */
/* Réglages d'une scène                                                 */
/* ------------------------------------------------------------------ */

/**
 * Réglages de partie d'un paragraphe : `adv.rules.partie` donne les valeurs par défaut, `sections[n].partie` les
 * précise. Le type est « vérifiable » dès qu'un choix porte `juste: true` (sauf `type` explicite).
 */
export function reglesScene(adv, sectionId) {
  const def = adv?.rules?.partie || {};
  const sec = adv?.sections?.[sectionId] || {};
  const own = sec.partie || {};
  const aJuste = (sec.choices || []).some(c => c.juste === true);
  const voulu = own.type || (aJuste ? 'verifiable' : 'opinion');
  return {
    decision: own.decision || def.decision || 'commun', // 'commun' | 'separes'
    type: voulu === 'verifiable' && aJuste ? 'verifiable' : 'opinion', // sans bonne réponse, pas de taux à calculer
    revelation: own.revelation || def.revelation || 'immediate', // 'immediate' | 'apres-debat'
    indice: own.indice || '',
    seuil: own.seuil || def.seuil || null, // { taux: 0.7, message: '…' }
    debat: own.debat || def.debat || null, // consigne du débat (texte)
  };
}

/* ------------------------------------------------------------------ */
/* Création                                                            */
/* ------------------------------------------------------------------ */

export function groupesParDefaut(n) {
  const k = Math.max(1, Math.min(MAX_GROUPES, Math.round(Number(n) || 1)));
  if (k === 1) return [{ id: 'g1', forme: 'rond', nom: 'La classe' }];
  return FORMES.slice(0, k).map((f, i) => ({ id: `g${i + 1}`, forme: f.id, nom: f.nom }));
}

/**
 * Nouvelle partie. `saisie` : 'groupe' (chaque groupe donne UN choix : téléphone, carte levée, porte-parole) ou
 * 'main-levee' (l'animateur compte les mains, groupe par groupe ou pour toute la salle).
 */
export function creerPartie(adv, { groupes = 1, saisie = 'groupe', seed = 1, salle = '' } = {}) {
  const gs = Array.isArray(groupes) ? groupes.map((g, i) => ({ id: g.id || `g${i + 1}`, forme: g.forme || FORMES[i % FORMES.length].id, nom: g.nom || FORMES[i % FORMES.length].nom })) : groupesParDefaut(groupes);
  const hero = createHero(adv, { name: gs.length === 1 ? gs[0].nom : 'La salle', seed }).state;
  const etat = start(hero, adv).state;
  return {
    v: 1,
    format: 'livre-heros-partie/1',
    adventureId: adv.id,
    titre: adv.meta?.title || adv.id,
    salle,
    saisie: saisie === 'main-levee' ? 'main-levee' : 'groupe',
    groupes: gs,
    pistes: [nouvellePiste('p1', gs.map(g => g.id), etat)],
    prochainePiste: 2,
    journal: [],
    annuler: [],
    fin: false,
  };
}

function nouvellePiste(id, groupes, etat) {
  return { id, groupes, etat, phase: etat.ended ? 'fin' : 'lecture', tour: 0, comptes: {}, bulletins: {}, premiers: {}, tour1: null, message: null };
}

/* ------------------------------------------------------------------ */
/* Lecture de l'état                                                   */
/* ------------------------------------------------------------------ */

export const piste = (p, id) => p.pistes.find(x => x.id === id) || null;
export const groupe = (p, id) => p.groupes.find(g => g.id === id) || null;
export const forme = id => FORMES.find(f => f.id === id) || FORMES[0];

/** Choix proposés au vote : ceux que le livre rend disponibles (conditions vérifiées sur l'état de la piste). */
export function choixVotables(adv, pi) {
  return choicesFor(pi.etat, adv).filter(c => c.available && c.to);
}

/** Renvois hors choix du paragraphe (issue d'un combat, d'un test, d'un défi…) : l'animateur les tranche à la main. */
export function issuesManuelles(adv, pi) {
  const sec = adv.sections[pi.etat.section];
  if (!sec) return [];
  return targetsOf(sec).filter(t => t.kind !== 'choice' && adv.sections[t.to]);
}

/** Totaux par choix pour une piste : { [index]: n }, plus le total. */
export function totaux(comptes, groupes) {
  const parChoix = {};
  let total = 0;
  for (const g of groupes) {
    for (const [i, n] of Object.entries(comptes?.[g] || {})) {
      const k = Math.max(0, Number(n) || 0);
      if (!k) continue;
      parChoix[i] = (parChoix[i] || 0) + k;
      total += k;
    }
  }
  return { parChoix, total };
}

/** Le ou les choix majoritaires (plusieurs en cas d'égalité ; vide sans vote). */
export function majoritaires(parChoix) {
  const entries = Object.entries(parChoix).filter(([, n]) => n > 0);
  if (!entries.length) return [];
  const max = Math.max(...entries.map(([, n]) => n));
  return entries.filter(([, n]) => n === max).map(([i]) => Number(i)).sort((a, b) => a - b);
}

/**
 * Statistiques d'un tour de vote : par choix (nombre, part, juste), taux de bonnes réponses (scène vérifiable),
 * et par groupe (son choix majoritaire, son taux).
 */
export function statsTour(adv, pi, comptes, p) {
  const sec = adv.sections[pi.etat.section] || {};
  const regles = reglesScene(adv, pi.etat.section);
  const votables = choixVotables(adv, pi);
  const { parChoix, total } = totaux(comptes, pi.groupes);
  const choix = votables.map((c, rang) => ({
    index: c.index,
    lettre: LETTRES[rang] || String(rang + 1),
    texte: c.text,
    juste: regles.type === 'verifiable' ? sec.choices?.[c.index]?.juste === true : null,
    pourquoi: sec.choices?.[c.index]?.pourquoi || '',
    n: parChoix[c.index] || 0,
    part: total ? (parChoix[c.index] || 0) / total : 0,
  }));
  const justes = choix.filter(c => c.juste).reduce((s, c) => s + c.n, 0);
  const parGroupe = pi.groupes.map(gid => {
    const t = totaux(comptes, [gid]);
    const m = majoritaires(t.parChoix);
    const j = regles.type === 'verifiable' ? choix.filter(c => c.juste).reduce((s, c) => s + (t.parChoix[c.index] || 0), 0) : 0;
    return { groupe: gid, total: t.total, majoritaires: m, taux: regles.type === 'verifiable' && t.total ? j / t.total : null };
  });
  return {
    type: regles.type,
    total,
    choix,
    taux: regles.type === 'verifiable' && total ? justes / total : null,
    parGroupe,
    ontVote: parGroupe.filter(g => g.total > 0).length,
    groupes: pi.groupes.length,
    nomsGroupes: p ? pi.groupes.map(g => groupe(p, g)?.nom || g) : null,
  };
}

/**
 * Le coup suivant conseillé à l'animateur.
 * Vérifiable (règle de Mazur) : < 30 % → indice puis revote ; 30 à 70 % → débat puis revote ; > 70 % → expliquer et avancer.
 * Opinion : jamais de « bonne réponse » ; un avis très partagé appelle un débat.
 */
export function conseil(stats, regles = {}) {
  if (!stats.total) return { code: 'attendre', texte: 'Personne n’a encore voté.' };
  if (stats.type === 'verifiable') {
    if (stats.taux < SEUIL_BAS) return { code: 'indice', texte: regles.indice ? `Moins de 30 % de bonnes réponses : donnez l’indice, puis faites revoter. Indice : « ${regles.indice} »` : 'Moins de 30 % de bonnes réponses : la salle n’a pas encore les éléments. Donnez un indice, puis faites revoter.' };
    if (stats.taux <= SEUIL_HAUT) return { code: 'debat', texte: 'Entre 30 et 70 % de bonnes réponses : c’est le moment du débat. Faites argumenter les groupes, puis revoter.' };
    return { code: 'avancer', texte: 'Plus de 70 % de bonnes réponses : expliquez en une phrase pourquoi, et avancez.' };
  }
  const max = Math.max(...stats.choix.map(c => c.part));
  if (max < 0.6) return { code: 'debat', texte: 'Les avis sont partagés : un débat peut faire émerger les raisons de chacun.' };
  return { code: 'consensus', texte: 'Un avis domine : demandez à la minorité de défendre le sien avant d’avancer.' };
}

/**
 * Ce qui a bougé entre deux tours (votes anonymes : on ne suit personne, on compte des écarts).
 * `auMoins` : au moins tant de personnes ont changé d'avis ; `versJuste` : écart des bonnes réponses (scène vérifiable).
 */
export function bascule(stats1, stats2) {
  if (!stats1 || !stats2) return null;
  let auMoins = 0;
  for (const c2 of stats2.choix) {
    const c1 = stats1.choix.find(c => c.index === c2.index);
    auMoins += Math.max(0, c2.n - (c1?.n || 0));
  }
  const justes = s => s.choix.filter(c => c.juste).reduce((t, c) => t + c.n, 0);
  const versJuste = stats2.type === 'verifiable' ? justes(stats2) - justes(stats1) : null;
  const pts = (a, b) => (a == null || b == null ? null : Math.round((b - a) * 100));
  return { auMoins, versJuste, ecartTaux: pts(stats1.taux, stats2.taux) };
}

/** Phrase de bascule à projeter. */
export function phraseBascule(b) {
  if (!b) return '';
  if (!b.auMoins) return 'Le débat n’a fait changer personne d’avis.';
  const qui = b.auMoins === 1 ? 'Au moins 1 personne a changé d’avis' : `Au moins ${b.auMoins} personnes ont changé d’avis`;
  if (b.versJuste == null) return `${qui}.`;
  if (b.versJuste > 0) return `${qui} : ${b.versJuste} bonne${b.versJuste > 1 ? 's' : ''} réponse${b.versJuste > 1 ? 's' : ''} de plus après le débat.`;
  if (b.versJuste < 0) return `${qui}, mais ${-b.versJuste} bonne${b.versJuste < -1 ? 's' : ''} réponse${b.versJuste < -1 ? 's' : ''} de moins : un argument trompeur a convaincu.`;
  return `${qui}, sans changer le nombre de bonnes réponses.`;
}

/** Message de récompense collective si le seuil de la scène est atteint. */
export function seuilAtteint(stats, regles) {
  const s = regles?.seuil;
  if (!s || stats.type !== 'verifiable' || stats.taux == null) return null;
  return stats.taux >= (Number(s.taux) || SEUIL_HAUT) ? (s.message || 'Objectif collectif atteint !') : null;
}

/* ------------------------------------------------------------------ */
/* Actions de l'animateur                                              */
/* ------------------------------------------------------------------ */

/** Garde une copie pour « Annuler » (sans l'historique d'annulation lui-même). */
function memo(p) {
  const { annuler, ...rest } = p;
  return { ...clone(p), annuler: [...(annuler || []), clone(rest)].slice(-MAX_ANNULER) };
}

function avecPiste(p, id, fn) {
  const q = memo(p);
  const i = q.pistes.findIndex(x => x.id === id);
  if (i < 0) throw new Error(`Piste inconnue : ${id}`);
  q.pistes[i] = fn(q.pistes[i]) || q.pistes[i];
  return q;
}

export function annuler(p) {
  if (!p.annuler?.length) return p;
  const prev = p.annuler[p.annuler.length - 1];
  return { ...clone(prev), annuler: p.annuler.slice(0, -1) };
}

export const peutAnnuler = p => !!p.annuler?.length;

/** Ouvre le vote sur une piste (tour 1). */
export function ouvrirVote(p, id) {
  return avecPiste(p, id, pi => { pi.phase = 'vote'; pi.tour = 1; pi.comptes = {}; pi.bulletins = {}; pi.premiers = {}; pi.tour1 = null; pi.message = null; });
}

/** Saisie « un choix par groupe » : le groupe choisit (remplace son choix précédent ; re-cliquer l'efface). */
export function choixDuGroupe(p, id, gid, index) {
  return avecPiste(p, id, pi => {
    if (pi.phase !== 'vote') return;
    const avant = pi.comptes[gid] || {};
    pi.comptes = { ...pi.comptes, [gid]: avant[index] === 1 && Object.keys(avant).length === 1 ? {} : { [index]: 1 } };
  });
}

/**
 * Vote venu d'une MANETTE (un joueur qui a rejoint la salle). `tour` est celui que la manette a vu : un bulletin
 * d'un tour clos est ignoré. `index` null retire le bulletin.
 * - Saisie « un choix par groupe » : la manette est le téléphone du groupe ; son dernier vote fait le choix du groupe.
 * - Saisie « main levée » : chaque manette compte pour une main, ajoutée aux mains que l'animateur a comptées.
 * Pas de copie pour « Annuler » : trente téléphones rempliraient l'historique de l'animateur.
 */
export function voterJoueur(p, id, { joueur, groupe: gid, index = null, tour } = {}) {
  const src = piste(p, id);
  if (!src || src.phase !== 'vote' || (tour != null && tour !== src.tour)) return p;
  if (!joueur || !src.groupes.includes(gid)) return p;
  const q = clone(p);
  const pi = piste(q, id);
  const bulletins = { ...(pi.bulletins || {}) };
  const avant = bulletins[joueur];
  if (avant && avant.g === gid && avant.i === index) return p;
  const comptes = { ...pi.comptes };
  const retirer = b => {
    const g = { ...(comptes[b.g] || {}) };
    const n = Math.max(0, (Number(g[b.i]) || 0) - 1);
    if (n) g[b.i] = n; else delete g[b.i];
    comptes[b.g] = g;
  };
  if (q.saisie === 'groupe') {
    // Le téléphone retire son vote, ou passe dans un autre groupe : l'ancien choix qu'il avait fait tombe.
    if (avant && (index == null || avant.g !== gid) && comptes[avant.g]?.[avant.i]) comptes[avant.g] = {};
    if (index != null) comptes[gid] = { [index]: 1 };
  } else {
    if (avant) retirer(avant);
    if (index != null) comptes[gid] = { ...(comptes[gid] || {}), [index]: (Number(comptes[gid]?.[index]) || 0) + 1 };
  }
  if (index == null) delete bulletins[joueur]; else bulletins[joueur] = { g: gid, i: index };
  pi.comptes = comptes;
  pi.bulletins = bulletins;
  return q;
}

/** Nombre de manettes connues dans une piste (pour l'animateur : « 3 téléphones ont voté »). */
export const nbBulletins = pi => Object.keys(pi.bulletins || {}).length;

/** Saisie « main levée » : ajoute (ou retire) des voix pour un choix, dans un groupe. Jamais sous zéro. */
export function compter(p, id, gid, index, delta = 1) {
  return avecPiste(p, id, pi => {
    if (pi.phase !== 'vote') return;
    const g = { ...(pi.comptes[gid] || {}) };
    const n = Math.max(0, (Number(g[index]) || 0) + Number(delta || 0));
    if (n) g[index] = n; else delete g[index];
    pi.comptes = { ...pi.comptes, [gid]: g };
  });
}

/** Saisie directe d'un nombre de mains (cartes lues à la caméra, comptage fait ailleurs). */
export function fixerCompte(p, id, gid, index, n) {
  return avecPiste(p, id, pi => {
    if (pi.phase !== 'vote') return;
    const g = { ...(pi.comptes[gid] || {}) };
    const k = Math.max(0, Math.round(Number(n) || 0));
    if (k) g[index] = k; else delete g[index];
    pi.comptes = { ...pi.comptes, [gid]: g };
  });
}

/**
 * Clôt le tour en cours. Révélation « après débat » au premier tour : les comptes restent cachés à la salle
 * (phase 'cache'), l'animateur les voit et lance le débat.
 */
export function reveler(p, adv, id) {
  return avecPiste(p, id, pi => {
    if (pi.phase !== 'vote') return;
    const r = reglesScene(adv, pi.etat.section);
    pi.phase = r.revelation === 'apres-debat' && pi.tour === 1 ? 'cache' : 'revele';
  });
}

/**
 * Correction (scène vérifiable) : la bonne réponse et le « pourquoi » des mauvaises s'affichent. Elle vient APRÈS la
 * révélation des votes, et après le débat s'il y en a un : montrée trop tôt, elle couperait court à la discussion.
 */
export function corriger(p, adv, id) {
  return avecPiste(p, id, pi => {
    if (pi.phase !== 'revele') return;
    if (reglesScene(adv, pi.etat.section).type === 'verifiable') pi.phase = 'correction';
  });
}

/** Débat : les comptes du tour 1 sont mis de côté ; la salle argumente. */
export function debattre(p, id) {
  return avecPiste(p, id, pi => {
    if (pi.phase !== 'revele' && pi.phase !== 'cache') return;
    pi.tour1 = pi.comptes; pi.premiers = pi.bulletins || {}; pi.comptes = {}; pi.bulletins = {}; pi.phase = 'debat';
  });
}

/** Après le débat : second tour de vote. */
export function revoter(p, id) {
  return avecPiste(p, id, pi => { if (pi.phase === 'debat') { pi.phase = 'vote'; pi.tour = 2; pi.comptes = {}; pi.bulletins = {}; } });
}

/**
 * Applique la décision et fait avancer le livre.
 * - Chemin commun : le choix majoritaire de toute la piste ; en cas d'égalité, `forcer` (index) départage, sinon erreur.
 * - Chemins séparés : chaque groupe suit SON choix majoritaire (égalité dans un groupe ou groupe sans vote : le
 *   choix de la piste) ; une piste par destination ; deux pistes au même paragraphe se rejoignent.
 * `forcer` sans vote : l'animateur décide seul (livre joué en solo, ou par la salle sans saisie).
 */
export function decider(p, adv, id, { forcer = null } = {}) {
  const q = memo(p);
  const i = q.pistes.findIndex(x => x.id === id);
  if (i < 0) throw new Error(`Piste inconnue : ${id}`);
  const pi = q.pistes[i];
  const regles = reglesScene(adv, pi.etat.section);
  const votables = choixVotables(adv, pi);
  if (!votables.length) throw new Error('Aucun choix disponible ici.');
  const ok = idx => votables.some(c => c.index === idx);
  const stats2 = pi.tour ? statsTour(adv, pi, pi.comptes, q) : null;
  const stats1 = pi.tour1 ? statsTour(adv, pi, pi.tour1, q) : null;
  const { parChoix } = totaux(pi.comptes, pi.groupes);
  const maj = majoritaires(parChoix).filter(ok);
  let principal = forcer != null && ok(Number(forcer)) ? Number(forcer) : maj.length === 1 ? maj[0] : null;
  if (principal == null && votables.length === 1) principal = votables[0].index;
  if (principal == null) {
    const e = new Error(maj.length > 1 ? 'Égalité : départagez.' : 'Aucun vote : choisissez la suite.');
    e.code = maj.length > 1 ? 'egalite' : 'sans-vote';
    e.candidats = maj.length > 1 ? maj : votables.map(c => c.index);
    throw e;
  }
  // Qui va où ?
  const destinations = new Map(); // index → [groupes]
  if (regles.decision === 'separes') {
    for (const gid of pi.groupes) {
      const m = majoritaires(totaux(pi.comptes, [gid]).parChoix).filter(ok);
      const idx = m.length === 1 ? m[0] : principal;
      destinations.set(idx, [...(destinations.get(idx) || []), gid]);
    }
  } else destinations.set(principal, [...pi.groupes]);
  // Journal de la décision.
  const sec = adv.sections[pi.etat.section] || {};
  q.journal = [...q.journal, {
    section: pi.etat.section,
    titre: sec.title || '',
    question: sec.partie?.question || '',
    type: regles.type,
    decision: regles.decision,
    tours: [stats1, stats2].filter(Boolean).map(s => ({ total: s.total, taux: s.taux, choix: s.choix.map(c => ({ index: c.index, lettre: c.lettre, texte: c.texte, juste: c.juste, n: c.n })) })),
    bascule: stats1 && stats2 ? bascule(stats1, stats2) : null,
    suites: [...destinations].map(([idx, gs]) => ({ index: idx, texte: sec.choices?.[idx]?.text || '', groupes: gs })),
    force: forcer != null,
  }];
  // Faire avancer le livre, une piste par destination.
  const nouvelles = [];
  let premier = true;
  for (const [idx, gs] of destinations) {
    const r = choose(pi.etat, adv, idx);
    const pid = premier ? pi.id : `p${q.prochainePiste++}`;
    premier = false;
    nouvelles.push(nouvellePiste(pid, gs, r.state));
  }
  q.pistes.splice(i, 1, ...nouvelles);
  q.pistes = rejoindre(q.pistes);
  q.fin = q.pistes.every(x => x.phase === 'fin');
  return q;
}

/** Renvoi manuel (issue d'un combat, d'un test, d'un défi…) : l'animateur fait aller la piste au paragraphe dit. */
export function aller(p, adv, id, to) {
  const q = memo(p);
  const i = q.pistes.findIndex(x => x.id === id);
  if (i < 0) throw new Error(`Piste inconnue : ${id}`);
  if (!adv.sections[to]) throw new Error(`Le paragraphe ${to} n'existe pas.`);
  const pi = q.pistes[i];
  q.pistes[i] = nouvellePiste(pi.id, pi.groupes, enter(pi.etat, adv, String(to)).state);
  q.pistes = rejoindre(q.pistes);
  q.fin = q.pistes.every(x => x.phase === 'fin');
  return q;
}

/** Deux pistes au même paragraphe et en lecture se rejoignent : l'état de la première est gardé. */
export function rejoindre(pistes) {
  const out = [];
  for (const pi of pistes) {
    const deja = out.find(o => o.etat.section === pi.etat.section && o.phase === pi.phase && (o.phase === 'lecture' || o.phase === 'fin'));
    if (deja) deja.groupes = [...deja.groupes, ...pi.groupes];
    else out.push(pi);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Bilan                                                               */
/* ------------------------------------------------------------------ */

const pct = x => (x == null ? '—' : `${Math.round(x * 100)} %`);

/** Points saillants : où l'on a le plus chuté, quel débat a le plus fait bouger. */
export function saillants(p) {
  const verif = p.journal.filter(j => j.type === 'verifiable' && j.tours.length);
  const chute = verif.map(j => ({ j, taux: j.tours[0].taux })).filter(x => x.taux != null).sort((a, b) => a.taux - b.taux)[0] || null;
  const debat = p.journal.filter(j => j.bascule).sort((a, b) => b.bascule.auMoins - a.bascule.auMoins)[0] || null;
  return { chute, debat, decisions: p.journal.length };
}

/** Bilan de fin de partie, en Markdown (export pour l'animateur). Pas de nom : des groupes et des comptes. */
export function bilanMarkdown(p, adv) {
  const nom = gid => groupe(p, gid)?.nom || gid;
  const L = [`# Bilan — ${p.titre}`, '', `Groupes : ${p.groupes.map(g => g.nom).join(', ')} · saisie : ${p.saisie === 'main-levee' ? 'main levée' : 'un choix par groupe'}`, ''];
  const s = saillants(p);
  if (s.chute) L.push(`- **Où l'on a le plus chuté** : paragraphe ${s.chute.j.section}${s.chute.j.titre ? ` (${s.chute.j.titre})` : ''}, ${pct(s.chute.taux)} de bonnes réponses au premier vote.`);
  if (s.debat?.bascule?.auMoins) L.push(`- **Le débat qui a le plus fait bouger** : paragraphe ${s.debat.section} — ${phraseBascule(s.debat.bascule)}`);
  if (s.chute || s.debat) L.push('');
  p.journal.forEach((j, k) => {
    L.push(`## ${k + 1}. Paragraphe ${j.section}${j.titre ? ` — ${j.titre}` : ''} (${j.type === 'verifiable' ? 'vérifiable' : 'opinion'}${j.decision === 'separes' ? ', chemins séparés' : ''})`);
    j.tours.forEach((t, n) => {
      L.push(`- Tour ${n + 1} : ${t.total} voix${t.taux != null ? `, ${pct(t.taux)} de bonnes réponses` : ''}`);
      for (const c of t.choix) L.push(`  - ${c.lettre}. ${c.texte}${c.juste ? ' ✓' : ''} : ${c.n}`);
    });
    if (j.bascule) L.push(`- ${phraseBascule(j.bascule)}`);
    for (const su of j.suites) L.push(`- Suite : « ${su.texte} » (${su.groupes.map(nom).join(', ')})${j.force ? ' — décidé par l’animateur' : ''}`);
    L.push('');
  });
  const fins = p.pistes.map(pi => `- ${pi.groupes.map(nom).join(', ')} : paragraphe ${pi.etat.section}${pi.etat.ended ? ` (${pi.etat.ended === 'victory' ? 'fin heureuse' : 'fin'})` : ' (partie en cours)'}`);
  L.push('## Où en sont les groupes', '', ...fins, '');
  return L.join('\n');
}

/* ------------------------------------------------------------------ */
/* Salle et vérification                                               */
/* ------------------------------------------------------------------ */

/** Code de salle : 4 lettres sans voyelle ambiguë (pas de O/0, I/1). */
export function codeSalle(rand = Math.random) {
  const A = 'BCDFGHJKLMNPQRSTVWXZ';
  return Array.from({ length: 4 }, () => A[Math.floor(rand() * A.length)]).join('');
}

/** Vérifications propres à la partie : affichées par la régie et l'éditeur, vérifiées par les tests. */
export function verifierPartie(adv) {
  const out = [];
  for (const [id, sec] of Object.entries(adv.sections || {})) {
    const justes = (sec.choices || []).filter(c => c.juste === true);
    if (sec.partie?.type === 'verifiable' && !justes.length) out.push({ level: 'warning', where: id, message: `Paragraphe ${id} : scène « vérifiable » sans bonne réponse (aucun choix « juste »).` });
    if (justes.length) for (const [i, c] of (sec.choices || []).entries()) {
      if (c.juste !== true && !c.pourquoi) out.push({ level: 'info', where: id, message: `Paragraphe ${id}, choix ${i + 1} : une mauvaise réponse gagne à dire pourquoi (« pourquoi »).` });
    }
  }
  return out;
}
