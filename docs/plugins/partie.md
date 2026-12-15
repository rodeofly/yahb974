# Greffon « partie » : jouer un livre avec une salle

Une **partie** joue n'importe quel livre avec une salle : un **animateur** (la régie, sur son écran), **1 à 8
groupes**, et un **écran projeté**. L'animateur seul avec un groupe, c'est le livre dont vous êtes le héros ; avec
plusieurs groupes, c'est une séance façon quiz projeté ou dilemme : on vote, on révèle, on débat, on revote, et l'on
voit ce que le débat a fait bouger.

**Aucun champ n'est obligatoire** : un livre existant se joue en partie tel quel (ses choix deviennent des votes
d'opinion, en chemin commun). Les champs ci-dessous l'enrichissent. Conception d'ensemble : [../PARTIE.md](../PARTIE.md).

## Lancer une partie

- Bouton **Partie** sur la carte du livre (bibliothèque) ou dans la barre de l'éditeur → `#/partie/<livre>/regie`.
- Choisir le nombre de groupes et la façon de voter :
  - **un choix par groupe** : un porte-parole, une carte levée, un téléphone par groupe ; l'animateur clique le choix
    du groupe (re-cliquer l'efface) ;
  - **main levée** : l'animateur compte les mains, groupe par groupe (− / + ou le nombre tapé).
- **Ouvrir la projection** ouvre une seconde fenêtre à placer sur le vidéoprojecteur (bureau étendu). Les deux
  fenêtres se parlent dans le navigateur (`BroadcastChannel`) : **aucun réseau, aucun serveur**. La partie est gardée
  sur l'appareil (`localStorage`, clé `yahb-partie|<salle>`) : recharger la régie ne perd rien.

**Manettes** : « Ouvrir une manette » (régie) ou `#/partie/<livre>/joueur` puis le code de la salle. Le joueur
choisit son groupe et vote lui-même ; il peut changer tant que le vote est ouvert (re-toucher son choix le retire).
En saisie « un choix par groupe », la manette est le téléphone du groupe : son dernier vote fait le choix du groupe.
En « main levée », chaque manette compte pour une main, ajoutée à celles que l'animateur a comptées. Les manettes
d'aujourd'hui sont des onglets du même navigateur (le relais en ligne, pour les téléphones, est à venir).

**En ligne (téléphones)** : à la préparation, « Oui, en ligne ». La régie ouvre une salle sur un **relais**
(`serveur/relais-partie.mjs`, Node sans dépendance, facultatif : `node serveur/relais-partie.mjs` sert l'application
et le relais sur le port 9770). La projection affiche un QR code vers `<relais>/#/rejoindre/<CODE>` ; le téléphone
y reçoit le livre et l'état de la partie (flux SSE) et envoie ses bulletins. La régie reste seule à écrire la partie
(jeton gardé sur son appareil, jamais diffusé) ; aucun nom ; une salle s'efface après 72 h sans activité. Servie
par le relais, la page le trouve seule ; ailleurs, l'animateur tape son adresse une fois.

Les groupes se reconnaissent à une **forme et un nom** (Triangle, Rond, Carré, Étoile, Losange, Hexagone, Croix,
Cœur) ; la couleur ne vient qu'en renfort. Un seul groupe s'appelle « La classe ».

## Le déroulé d'une décision

```
lecture ──Ouvrir le vote──▶ vote ──Clore et révéler──▶ révélé ──Montrer la bonne réponse──▶ correction
                                  │                       │                                     │
                                  │ (révélation            └──Débattre, puis revoter──▶ débat ──Revoter──▶ vote (tour 2)
                                  │  après débat)                                                    │
                                  └──────────▶ caché ──Débattre──▶ débat                             ▼
                                                                                   révélé + « bascule » ──Valider la suite──▶ paragraphe suivant
```

- Pendant le vote, la salle voit **combien de groupes ont voté**, jamais les comptes (pas d'effet moutonnier).
- **Révélé** : la répartition des voix, par choix, avec les formes des groupes qui l'ont choisi.
- **Correction** (scène vérifiable seulement) : la bonne réponse (« ✓ bonne réponse », bordure épaisse), le taux de
  bonnes réponses et le **pourquoi** de chaque mauvaise réponse (bordure en tirets). Elle vient après la révélation,
  et après le débat s'il y en a un : montrée trop tôt, elle couperait court à la discussion.
- **Bascule** (après un second tour) : « Au moins 8 personnes ont changé d'avis : 6 bonnes réponses de plus après le
  débat. » Les votes sont anonymes : on compte des écarts, on ne suit personne.
- **Conseil à l'animateur** (régie seulement), règle de l'instruction par les pairs : moins de 30 % de bonnes
  réponses → donner l'indice puis revoter ; de 30 à 70 % → débattre puis revoter ; plus de 70 % → expliquer en une
  phrase et avancer. Sur une opinion : un avis très partagé appelle un débat.
- **Égalité** en chemin commun : la régie demande à l'animateur de départager. **Décider sans vote** reste possible.
- Un paragraphe à **un seul choix** se passe d'un clic (« Continuer »). Les **renvois hors choix** (combat, test,
  défi…) sont tranchés par l'animateur : la régie propose « réussite → § 12 », « échec → § 30 »…
- **Annuler** revient en arrière d'une action (30 au plus). **Bilan** : où la salle a le plus chuté, quel débat a le
  plus fait bouger, et le détail de chaque décision, à télécharger en Markdown.

## Format

### Sur un choix

```jsonc
"choices": [
  { "text": "Je vérifie les ingrédients", "to": "2", "juste": true },
  { "text": "Je commence, on verra bien", "to": "14",
    "pourquoi": "Sans vérifier, on découvre le manque au pire moment." }
]
```

| Champ | Effet |
|---|---|
| `juste: true` | la bonne réponse : la scène devient **vérifiable** (taux de bonnes réponses, correction) |
| `pourquoi` | une phrase qui dit pourquoi ce choix est une erreur, projetée à la correction |

### Sur un paragraphe : `sections[n].partie`

```jsonc
"partie": {
  "decision": "separes",          // "commun" (défaut) : la majorité décide pour tous ; "separes" : chaque groupe suit son choix
  "type": "verifiable",           // facultatif : déduit de la présence d'un choix « juste » (sinon : opinion)
  "revelation": "apres-debat",    // "immediate" (défaut) ; "apres-debat" : le 1er tour reste caché jusqu'au débat
  "indice": "Regarde le frigo AVANT de commencer.",   // soufflé à l'animateur quand moins de 30 % ont juste
  "debat": "Chaque groupe donne UNE raison, en une minute.",  // consigne projetée pendant le débat
  "seuil": { "taux": 0.7, "message": "La salle a l'œil du chef !" }  // récompense collective si le taux est atteint
}
```

**Chemins séparés** : chaque groupe suit le choix majoritaire de SES voix (égalité dans un groupe, ou groupe sans
vote : il suit la majorité de la salle). La piste se divise ; la projection montre les pistes côte à côte. **Deux
pistes qui arrivent au même paragraphe se rejoignent** (l'état de la première est gardé : objets, marques…).

### Valeurs par défaut du livre : `rules.partie`

Les mêmes champs (`decision`, `revelation`, `seuil`, `debat`) donnés pour tout le livre ; un paragraphe les précise.

## Vérifications

La régie liste, avant de commencer : une scène déclarée « vérifiable » sans aucun choix `juste` (avertissement) et
une mauvaise réponse sans `pourquoi` (conseil). Le moteur est testé dans `tests/partie.test.mjs`.

## État d'une partie (`livre-heros-partie/1`)

`{ salle, saisie, groupes: [{id, forme, nom}], pistes: [{ id, groupes, etat, phase, tour, comptes, tour1, bulletins, premiers }],
journal: [...], fin }` — chaque piste porte un **état de partie ordinaire du moteur** (`createHero` + `start`,
puis `choose` / `enter`) : les conditions des choix, les effets, les fins fonctionnent comme en lecture seule.
`comptes` : `{ [groupe]: { [index du choix]: nombre de voix } }`. `bulletins` : les votes des manettes du tour en
cours, `{ [numéro de manette]: { g: groupe, i: index } }` (un numéro tiré au hasard par onglet, aucun nom) ;
`premiers` : ceux du premier tour, gardés pendant le débat pour dire à chacun s'il a changé d'avis.
