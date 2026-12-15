// Greffon « partie » : votes de groupes, révélation, débat et bascule, chemins communs ou séparés, bilan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../js/plugins/core.js';
import { newAdventure, normalizeAdventure } from '../js/core/rules.js';
import * as P from '../js/plugins/partie/core.js';

/** Le gâteau de la soirée : une scène vérifiable (le lait), une opinion en chemins séparés, des fins. */
function gateau() {
  const a = newAdventure('Le gâteau');
  a.id = 'gateau';
  a.rules.stats = [];
  a.rules.economy = false;
  a.sections = {
    '1': { text: 'La recette dit 100 ml de lait. Le brick est presque vide.', partie: { indice: 'Regarde le frigo AVANT de commencer.' },
      choices: [
        { text: 'Vérifier les ingrédients avant de commencer', to: '2', juste: true },
        { text: 'Commencer, on verra bien', to: '14', pourquoi: 'Sans vérifier, on découvre le manque au pire moment.' },
        { text: 'Remplacer le lait par de l’eau', to: '14', pourquoi: 'L’eau ne donne ni le moelleux ni le goût.' },
      ] },
    '2': { text: 'Il manque du lait. Que faites-vous ?', partie: { decision: 'separes' },
      choices: [{ text: 'Aller chez le voisin', to: '3' }, { text: 'Courir à la boutique', to: '4' }] },
    '3': { text: 'Le voisin vous dépanne.', choices: [{ text: 'Enfourner', to: '20' }] },
    '4': { text: 'La boutique est ouverte.', choices: [{ text: 'Enfourner', to: '20' }] },
    '14': { text: 'Le gâteau est raté : la soirée aussi.', ending: 'death' },
    '20': { text: 'Le gâteau est réussi !', ending: 'victory' },
  };
  return normalizeAdventure(a);
}

test('partie : création, groupes par forme et nom, un seul groupe = la classe', () => {
  const adv = gateau();
  const p1 = P.creerPartie(adv, { groupes: 1 });
  assert.equal(p1.groupes.length, 1);
  assert.equal(p1.groupes[0].nom, 'La classe');
  const p = P.creerPartie(adv, { groupes: 3 });
  assert.deepEqual(p.groupes.map(g => g.forme), ['triangle', 'rond', 'carre']);
  assert.equal(p.pistes.length, 1);
  assert.equal(p.pistes[0].etat.section, '1');
  assert.equal(p.pistes[0].phase, 'lecture');
  assert.equal(P.groupesParDefaut(99).length, P.MAX_GROUPES);
});

test('partie : réglages de scène — vérifiable dès qu’un choix est juste, opinion sinon', () => {
  const adv = gateau();
  assert.equal(P.reglesScene(adv, '1').type, 'verifiable');
  assert.equal(P.reglesScene(adv, '1').decision, 'commun');
  assert.equal(P.reglesScene(adv, '2').type, 'opinion');
  assert.equal(P.reglesScene(adv, '2').decision, 'separes');
  // « vérifiable » demandé sans bonne réponse : pas de taux possible, reste une opinion
  adv.sections['2'].partie.type = 'verifiable';
  assert.equal(P.reglesScene(adv, '2').type, 'opinion');
});

test('partie : main levée, taux de bonnes réponses, conseil de Mazur', () => {
  const adv = gateau();
  let p = P.creerPartie(adv, { groupes: 2, saisie: 'main-levee' });
  p = P.ouvrirVote(p, 'p1');
  // Triangle : 1 juste, 4 « on verra bien » ; Rond : 1 juste, 4 « eau » → 20 % de bonnes réponses
  p = P.compter(p, 'p1', 'g1', 0, 1); p = P.compter(p, 'p1', 'g1', 1, 4);
  p = P.compter(p, 'p1', 'g2', 0, 1); p = P.fixerCompte(p, 'p1', 'g2', 2, 4);
  p = P.compter(p, 'p1', 'g2', 2, -10); p = P.fixerCompte(p, 'p1', 'g2', 2, 4); // jamais sous zéro
  const pi = P.piste(p, 'p1');
  const s = P.statsTour(adv, pi, pi.comptes, p);
  assert.equal(s.total, 10);
  assert.equal(s.taux, 0.2);
  assert.deepEqual(s.choix.map(c => c.lettre), ['A', 'B', 'C']);
  assert.equal(s.choix[0].juste, true);
  assert.equal(P.conseil(s, P.reglesScene(adv, '1')).code, 'indice');
  assert.match(P.conseil(s, P.reglesScene(adv, '1')).texte, /frigo/);
  assert.equal(P.conseil({ ...s, taux: 0.5 }).code, 'debat');
  assert.equal(P.conseil({ ...s, taux: 0.9 }).code, 'avancer');
  assert.equal(P.conseil({ total: 0 }).code, 'attendre');
});

test('partie : opinion — jamais de taux, un avis partagé appelle le débat', () => {
  const adv = gateau();
  let p = P.creerPartie(adv, { groupes: 2 });
  p = P.aller(p, adv, 'p1', '2');
  p = P.ouvrirVote(p, 'p1');
  p = P.choixDuGroupe(p, 'p1', 'g1', 0);
  p = P.choixDuGroupe(p, 'p1', 'g2', 1);
  const pi = P.piste(p, 'p1');
  const s = P.statsTour(adv, pi, pi.comptes, p);
  assert.equal(s.taux, null);
  assert.equal(s.choix[0].juste, null);
  assert.equal(P.conseil(s).code, 'debat');
});

test('partie : un choix par groupe — re-cliquer efface, un seul choix gardé', () => {
  const adv = gateau();
  let p = P.ouvrirVote(P.creerPartie(adv, { groupes: 2 }), 'p1');
  p = P.choixDuGroupe(p, 'p1', 'g1', 1);
  p = P.choixDuGroupe(p, 'p1', 'g1', 0);
  assert.deepEqual(P.piste(p, 'p1').comptes.g1, { 0: 1 });
  p = P.choixDuGroupe(p, 'p1', 'g1', 0);
  assert.deepEqual(P.piste(p, 'p1').comptes.g1, {});
});

test('partie : débat puis revote — la bascule compte au moins les changements d’avis', () => {
  const adv = gateau();
  let p = P.creerPartie(adv, { groupes: 1, saisie: 'main-levee' });
  p = P.ouvrirVote(p, 'p1');
  p = P.fixerCompte(p, 'p1', 'g1', 0, 10); p = P.fixerCompte(p, 'p1', 'g1', 1, 12); p = P.fixerCompte(p, 'p1', 'g1', 2, 6);
  p = P.reveler(p, adv, 'p1');
  assert.equal(P.piste(p, 'p1').phase, 'revele');
  p = P.debattre(p, 'p1');
  assert.equal(P.piste(p, 'p1').phase, 'debat');
  p = P.revoter(p, 'p1');
  assert.equal(P.piste(p, 'p1').tour, 2);
  p = P.fixerCompte(p, 'p1', 'g1', 0, 18); p = P.fixerCompte(p, 'p1', 'g1', 1, 7); p = P.fixerCompte(p, 'p1', 'g1', 2, 3);
  p = P.reveler(p, adv, 'p1');
  const pi = P.piste(p, 'p1');
  const b = P.bascule(P.statsTour(adv, pi, pi.tour1), P.statsTour(adv, pi, pi.comptes));
  assert.equal(b.auMoins, 8);
  assert.equal(b.versJuste, 8);
  assert.match(P.phraseBascule(b), /Au moins 8 personnes.*8 bonnes réponses de plus/);
  assert.match(P.phraseBascule({ auMoins: 2, versJuste: -2 }), /trompeur/);
  assert.match(P.phraseBascule({ auMoins: 0 }), /personne/);
});

test('partie : la correction vient après la révélation, et seulement sur une scène vérifiable', () => {
  const adv = gateau();
  let p = P.ouvrirVote(P.creerPartie(adv, { groupes: 1, saisie: 'main-levee' }), 'p1');
  p = P.fixerCompte(p, 'p1', 'g1', 0, 3);
  assert.equal(P.piste(P.corriger(p, adv, 'p1'), 'p1').phase, 'vote'); // pas pendant le vote
  p = P.corriger(P.reveler(p, adv, 'p1'), adv, 'p1');
  assert.equal(P.piste(p, 'p1').phase, 'correction');
  let o = P.ouvrirVote(P.aller(P.creerPartie(adv, { groupes: 1 }), adv, 'p1', '2'), 'p1');
  o = P.corriger(P.reveler(P.choixDuGroupe(o, 'p1', 'g1', 0), adv, 'p1'), adv, 'p1');
  assert.equal(P.piste(o, 'p1').phase, 'revele'); // une opinion n'a pas de correction
});

test('partie : révélation « après débat » — le premier tour reste caché à la salle', () => {
  const adv = gateau();
  adv.sections['1'].partie.revelation = 'apres-debat';
  let p = P.ouvrirVote(P.creerPartie(adv, { groupes: 1, saisie: 'main-levee' }), 'p1');
  p = P.fixerCompte(p, 'p1', 'g1', 0, 3);
  p = P.reveler(p, adv, 'p1');
  assert.equal(P.piste(p, 'p1').phase, 'cache');
  p = P.revoter(P.debattre(p, 'p1'), 'p1');
  p = P.fixerCompte(p, 'p1', 'g1', 0, 5);
  p = P.reveler(p, adv, 'p1');
  assert.equal(P.piste(p, 'p1').phase, 'revele');
});

test('partie : chemin commun — la majorité décide, l’égalité se départage', () => {
  const adv = gateau();
  let p = P.ouvrirVote(P.creerPartie(adv, { groupes: 2 }), 'p1');
  p = P.choixDuGroupe(p, 'p1', 'g1', 0);
  p = P.choixDuGroupe(p, 'p1', 'g2', 1);
  p = P.reveler(p, adv, 'p1');
  assert.throws(() => P.decider(p, adv, 'p1'), e => e.code === 'egalite' && e.candidats.length === 2);
  const q = P.decider(p, adv, 'p1', { forcer: 0 });
  assert.equal(q.pistes.length, 1);
  assert.equal(q.pistes[0].etat.section, '2');
  assert.deepEqual(q.pistes[0].groupes, ['g1', 'g2']);
  assert.equal(q.journal.length, 1);
  assert.equal(q.journal[0].force, true);
  assert.equal(q.journal[0].tours[0].taux, 0.5);
});

test('partie : chemins séparés — la piste se divise, puis se rejoint au même paragraphe', () => {
  const adv = gateau();
  let p = P.aller(P.creerPartie(adv, { groupes: 3 }), adv, 'p1', '2');
  p = P.ouvrirVote(p, 'p1');
  p = P.choixDuGroupe(p, 'p1', 'g1', 0); // voisin
  p = P.choixDuGroupe(p, 'p1', 'g2', 1); // boutique
  p = P.choixDuGroupe(p, 'p1', 'g3', 1); // boutique
  p = P.decider(P.reveler(p, adv, 'p1'), adv, 'p1');
  assert.equal(p.pistes.length, 2);
  const voisin = p.pistes.find(x => x.etat.section === '3');
  const boutique = p.pistes.find(x => x.etat.section === '4');
  assert.deepEqual(voisin.groupes, ['g1']);
  assert.deepEqual(boutique.groupes, ['g2', 'g3']);
  // un seul choix disponible : la décision passe sans vote, et les deux pistes se rejoignent au 20
  p = P.decider(p, adv, voisin.id);
  p = P.decider(p, adv, boutique.id);
  assert.equal(p.pistes.length, 1);
  assert.equal(p.pistes[0].etat.section, '20');
  assert.deepEqual([...p.pistes[0].groupes].sort(), ['g1', 'g2', 'g3']);
  assert.equal(p.pistes[0].phase, 'fin');
  assert.equal(p.fin, true);
});

test('partie : annuler revient à l’état précédent ; rien n’est modifié en place', () => {
  const adv = gateau();
  const p0 = P.creerPartie(adv, { groupes: 2 });
  const gel = JSON.stringify(p0);
  const p1 = P.ouvrirVote(p0, 'p1');
  assert.equal(JSON.stringify(p0), gel);
  assert.ok(P.peutAnnuler(p1));
  const p2 = P.annuler(p1);
  assert.equal(P.piste(p2, 'p1').phase, 'lecture');
  assert.equal(P.peutAnnuler(p2), false);
});

test('partie : renvois manuels (issue d’un défi) et bilan sans nom', () => {
  const adv = gateau();
  adv.sections['1'].blocks = [{ type: 'test', stat: 'chance', success: '2', failure: '14' }];
  let p = P.creerPartie(adv, { groupes: 2, saisie: 'main-levee' });
  const issues = P.issuesManuelles(adv, P.piste(p, 'p1'));
  assert.deepEqual(issues.map(t => t.to), ['2', '14']);
  p = P.ouvrirVote(p, 'p1');
  p = P.fixerCompte(p, 'p1', 'g1', 1, 9); p = P.fixerCompte(p, 'p1', 'g2', 0, 3);
  p = P.decider(P.reveler(p, adv, 'p1'), adv, 'p1');
  assert.equal(p.pistes[0].etat.section, '14');
  assert.equal(p.fin, true);
  const md = P.bilanMarkdown(p, adv);
  assert.match(md, /Où l'on a le plus chuté/);
  assert.match(md, /25 %/);
  assert.match(md, /Triangle, Rond/);
});

test('partie : vérifications — scène vérifiable sans bonne réponse, mauvaise réponse sans pourquoi', () => {
  const adv = gateau();
  adv.sections['3'].partie = { type: 'verifiable' };
  delete adv.sections['1'].choices[2].pourquoi;
  const v = P.verifierPartie(adv);
  assert.ok(v.some(r => r.where === '3' && r.level === 'warning'));
  assert.ok(v.some(r => r.where === '1' && /choix 3/.test(r.message)));
  assert.ok(!v.some(r => r.where === '1' && /choix 2/.test(r.message)));
});

test('partie : code de salle lisible (4 lettres, sans O ni I)', () => {
  const c = P.codeSalle();
  assert.match(c, /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
});

test('partie : manettes — un téléphone par groupe, le dernier vote fait le choix du groupe', () => {
  const adv = gateau();
  let p = P.creerPartie(adv, { groupes: 2 });
  const vote = (q, joueur, groupe, index, tour = 1) => P.voterJoueur(q, 'p1', { joueur, groupe, index, tour });
  assert.equal(vote(p, 'j1', 'g1', 0), p, 'vote fermé : bulletin ignoré');
  p = P.ouvrirVote(p, 'p1');
  const annulables = p.annuler.length;
  p = vote(p, 'j1', 'g1', 1);
  p = vote(p, 'j2', 'g1', 0);
  assert.deepEqual(p.pistes[0].comptes.g1, { 0: 1 }, 'le dernier téléphone du groupe décide');
  assert.equal(p.annuler.length, annulables, 'les votes des manettes ne remplissent pas « Annuler »');
  assert.equal(vote(p, 'j3', 'g9', 0), p, 'groupe inconnu ignoré');
  assert.equal(vote(p, 'j3', 'g2', 0, 2), p, 'bulletin d’un autre tour ignoré');
  p = vote(p, 'j2', 'g1', null);
  assert.deepEqual(p.pistes[0].comptes.g1, {}, 'le téléphone retire son vote');
  p = vote(p, 'j3', 'g2', 0);
  assert.equal(P.nbBulletins(p.pistes[0]), 2);
  p = P.debattre(P.reveler(p, adv, 'p1'), 'p1');
  assert.equal(P.nbBulletins(p.pistes[0]), 0, 'nouveau tour, urne vide');
  assert.equal(p.pistes[0].premiers.j3.i, 0, 'le premier vote de chacun est gardé pour la bascule individuelle');
});

test('partie : manettes en main levée — une manette = une main, ajoutée aux mains comptées', () => {
  const adv = gateau();
  let p = P.ouvrirVote(P.creerPartie(adv, { groupes: 1, saisie: 'main-levee' }), 'p1');
  p = P.compter(p, 'p1', 'g1', 0, 3);
  p = P.voterJoueur(p, 'p1', { joueur: 'a', groupe: 'g1', index: 0, tour: 1 });
  p = P.voterJoueur(p, 'p1', { joueur: 'b', groupe: 'g1', index: 1, tour: 1 });
  assert.deepEqual(p.pistes[0].comptes.g1, { 0: 4, 1: 1 });
  p = P.voterJoueur(p, 'p1', { joueur: 'b', groupe: 'g1', index: 0, tour: 1 });
  assert.deepEqual(p.pistes[0].comptes.g1, { 0: 5 }, 'changer d’avis déplace la main');
  p = P.voterJoueur(p, 'p1', { joueur: 'a', groupe: 'g1', index: null, tour: 1 });
  assert.deepEqual(p.pistes[0].comptes.g1, { 0: 4 });
});
