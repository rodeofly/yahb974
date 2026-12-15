# Jouer en partie : un livre, une salle, des mécaniques, un monde

> **Statut** : conception de référence, 15 décembre 2026. La première brique est livrée : le greffon
> [partie](plugins/partie.md) (vote, révélation, débat et bascule, chemins communs ou séparés, débranché sur un
> seul ordinateur). Le reste de ce document est la feuille de route, dans l'ordre où l'on construit.

## 1. L'idée en une phrase

**Tout petit univers — un livre, un guide pratique, une séance, même un outil de maths — doit pouvoir se jouer
aussitôt en partie projetée : un mini-diaporama synchronisé, des groupes, un animateur. Si l'animateur est seul,
c'est simplement un livre dont vous êtes le héros augmenté.**

## 2. Trois dimensions indépendantes

```
UNIVERS              ×   MÉCANIQUE                 ×   MODE
(l'histoire, les          (comment se joue              (seul, classe, soirée ;
 scènes, les savoirs)      un tour)                      débranché ou en ligne)
```

On écrit l'univers une fois ; la mécanique et le mode se choisissent au moment de jouer, sans réécrire le livre.

| Places autour du livre | Ce que ça donne |
|---|---|
| l'animateur seul | le livre dont vous êtes le héros, tel qu'aujourd'hui |
| animateur + écran projeté + groupes | la séance : on vote, on révèle, on débat, on revote |
| animateur + groupes + rôles secrets | la soirée à rôles cachés |

## 3. Le mode : débranché d'abord, en ligne ensuite

- **Débranché (livré)** : un seul ordinateur, deux fenêtres (régie sur l'écran du portable, projection sur le
  vidéoprojecteur), synchronisées dans le navigateur. Aucun réseau, aucun compte, aucun serveur.
- **Voter sans téléphone (livré : main levée et un choix par groupe)** : l'animateur saisit. Les élèves manipulent
  du concret ; l'écran est l'outil de l'adulte.
- **Cartes-réponses lues à la caméra (à venir)** : chaque élève tourne une carte imprimée (A, B, C ou D selon le
  côté en haut) ; l'animateur balaie la salle avec la caméra. Marqueurs **ArUco** (standard ouvert), reconnus dans
  le navigateur, hors ligne. La saisie arrive par `fixerCompte` (déjà prête dans le moteur). Vérifier, avant d'en
  faire un produit, qu'aucun droit ne couvre ce principe de cartes.
- **Manettes (livré, sur un même ordinateur)** : un joueur ouvre `#/partie/<livre>/joueur`, tape le code de la
  salle, choisit son groupe (forme + nom) et vote lui-même. Il voit son propre retour : son vote, « ✓ bonne
  réponse » ou « ✗ pas la bonne réponse » à la correction, son premier vote pendant le débat, « tu as changé
  d'avis » après. La manette **envoie un bulletin** ; la régie reste seule à écrire la partie. Pour l'instant les
  manettes sont des onglets du même navigateur : de quoi tester seul, ou faire voter sur l'ordinateur qui tourne.
- **En ligne (livré)** : le même échange de messages porté par un petit relais (`serveur/relais-partie.mjs`), pour les téléphones (chacun le sien, ou un par groupe) — sur un serveur, ou sur l'ordinateur de l'animateur (réseau
  local) ou sur un serveur. Code de salle, aucun nom, parties effacées après quelques jours. Le relais ne transporte
  que l'état de partie déjà défini (`livre-heros-partie/1`) : la régie reste la seule à décider.

## 4. Les retours : ce que chacun voit, et quand

Règle de base : **on distingue l'opinion du vérifiable** ; jamais de « taux de bonnes réponses » sur une opinion.

| Pour qui | Vérifiable | Opinion |
|---|---|---|
| chaque groupe | la conséquence racontée, et le pourquoi d'une erreur | la conséquence, sans jugement |
| la salle (projection) | la répartition, puis la correction : bonne réponse, taux, pourquoi | la répartition |
| l'animateur (régie) | le conseil (règle 30 / 70 %), l'indice à donner | les écarts qui méritent un débat |

- Les votes restent **cachés pendant le vote** ; la correction vient **après** le débat.
- **La bascule** (vote → débat → revote) est l'indicateur central : ce que le débat a fait bouger.
- **Récompenses collectives**, pas de classement nominatif : on joue ensemble contre l'histoire (`seuil`).
- **Livré** : bilan de fin de partie (où l'on a chuté, quel débat a fait bouger), en Markdown.
- **À venir** : statistiques anonymes **entre parties** (« 62 % des joueurs oublient le lait ») et, pour l'auteur,
  ce qui ne marche pas : une scène que 90 % ratent est trop dure ; un choix que personne ne débat ne sert à rien ;
  une mauvaise fin que tout le monde prend est un piège réussi… ou une consigne mal écrite.

**Écrire pour la partie** : chaque mauvaise fin dit **pourquoi** et ramène au choix fautif ; la bonne fin, dans les
livres pratiques, **produit une vraie chose** (le CV, le courriel du rendez-vous, la liste de courses).

## 5. Les mécaniques, une à la fois

Une mécanique est un petit module de règles : ce qu'est un tour, ses ressources (cartes, pions, rôles), ce qui fait
gagner, et comment elle appelle les scènes du livre. Chacune garde une **version débranchée imprimable** (le moteur
imprime déjà en A4 : plateau, cartes, rôles). Les mécaniques sont libres ; **les noms et les visuels des jeux
existants ne le sont pas** : chaque mécanique a son nom et ses graphismes à elle.

| Ordre | Mécanique | En jeu | Ce qu'elle fait apprendre |
|---|---|---|---|
| 1 — **livrée** | **Le vote** | chaque groupe choisit ; révélation, débat, revote | décider, argumenter, changer d'avis pour une raison |
| 2 | **Les masques** (rôles cachés) | dans chaque groupe, un saboteur reçoit en secret une mauvaise réponse et la défend ; le groupe doit le démasquer | repérer un raisonnement faux, argumenter |
| 3 | **Le plateau** | les groupes avancent aux dés ; chaque case est une scène (défi, chance, dilemme) ; des ressources se gagnent et se dépensent | le parcours lui-même ; le moteur a déjà dés, carte, compteurs, boutiques |
| 4 | **Les cartes à poser** | chaque groupe a une main ; on pose la carte qui « va » sur la pile ; des cartes spéciales donnent un défi à un autre groupe | reconnaître des équivalences, vite |
| 5 | **Dessine-moi** | un joueur dessine une notion, son groupe devine ; au tableau en débranché | se représenter une notion |

Un **outil de maths** devient une scène comme une autre : l'animateur manipule la figure projetée, les groupes
répondent.

## 6. Le monde en 3D : la partie dans l'île

Le lecteur sait déjà afficher une **télé** synchronisée ([TELE.md](TELE.md)) : « le livre raconte et décide, la
télé montre ; les boutons sont les mêmes des deux côtés ». Une partie projetée, c'est la télé en mode cinéma au
vidéoprojecteur. Tout le reste en découle :

- **chaque groupe est un personnage** de la troupe, avec sa forme et son nom ; l'animateur est le narrateur ;
- **un choix est une fourche du sentier** : pendant le vote, les personnages hésitent ; à la révélation, **ils se
  rangent devant chaque chemin selon les votes — le diagramme, ce sont eux** ; en chemin commun la troupe suit la
  majorité ; en chemins séparés elle se divise, et se retrouve plus loin ;
- **un défi est une borne qui s'allume** ; un seuil collectif atteint **ouvre le coffre** ;
- **le débat se tient autour d'un feu** ; **la bascule se voit** : ceux qui changent d'avis traversent ;
- **les mécaniques prennent corps** : l'île est le plateau, les bornes en sont les cases ; la nuit tombe pour les
  masques ; une course en relais dans une ravine, où chaque bonne réponse donne un tremplin ;
- **écrire en posant des bornes** : l'auteur trace son itinéraire sur l'île et accroche une scène à chaque borne.

**Protocole (à venir)** : en plus de `livre-heros:tele` (repère, boutons), la régie envoie à la télé
`{ type: "livre-heros:partie", phase, groupes: [{id, forme, nom, piste}], repartition: {index: n}, bascule }` ; la
page compagnon anime la troupe en conséquence. **La 3D reste une couche** : toute partie marche sans elle (diapos),
sur un vieux portable, sans réseau.

## 7. Un plan de caméra par scène

Les vues de la télé existent déjà (hélico, papangue, loup, panorama, stratégie, yeux, derrière, libre), et le
« grand saut » a fixé une grammaire : caméra immobile pendant que le sujet file, caméra fantôme qui part d'avance
vers un poste d'hélico, regard relevé vers le sujet à l'arrivée, piqué vu par les yeux une seconde seulement.
On la généralise : **chaque scène peut porter son plan.**

```jsonc
"plan": {
  "vue": "helico",              // une vue déclarée par la télé
  "cible": "sentier-3:etape-2", // un repère du monde (sinon : celui de la scène)
  "mouvement": "approche",      // fixe | orbite | approche | survol | travelling | plongee
  "duree": 6,                   // secondes
  "prompt": "Vue d'hélicoptère au crépuscule sur la case créole, la troupe arrive par le sentier."
}
```

Un même champ sert deux rendus : **aujourd'hui** la caméra de l'île 3D ; **demain** une image ou une séquence
générée (le `prompt` décrit le plan comme on le décrirait à un illustrateur). Le moteur de rendu est
interchangeable — monde 3D, illustrations, images générées — le livre ne change pas.

## 8. Le générateur de scénarios

Un **méta-prompteur** transforme une demande courte en livre jouable :

- **entrée** : thème, savoir visé (une notion, un savoir-faire de la vie, une séance), public, durée, mécanique,
  mode (seul, classe, soirée) ;
- **sortie** : un `adventure.json` complet — scènes, choix, `juste` et `pourquoi`, champs `partie`, `plan` de chaque
  scène, fins qui disent pourquoi — et, en option, la version **carrousel court** (6 à 8 diapos) pour les réseaux ;
- **contrôle** : rien ne sort sans passer l'onglet **Vérifier** et les vérifications de la partie ; l'auteur relit,
  retouche dans l'éditeur, puis joue.

Le méta-prompteur d'origine (écrit pour les histoires-carrousels) est à reprendre ici ; ce document en fixe le
**contrat de sortie**, pas le texte.

## 9. Exigences techniques (rappel)

- **Rétrocompatible** : un livre sans champ de partie se joue en partie tel quel.
- **Accessibilité** : forme + nom pour chaque groupe, jamais la couleur seule ; texte projeté lisible du fond de la
  salle ; lecture à voix haute ; régie au clavier ; `prefers-reduced-motion` respecté.
- **Données** : aucun nom, des groupes et des comptes ; rien ne quitte l'appareil en mode débranché.
- **Hors ligne** : aucune ressource externe ; fichiers du greffon dans `SHELL` de `sw.js`.
- **Moteur pur testé** : `js/plugins/partie/core.js` ne touche jamais au DOM ; chaque mécanique aura le sien.
