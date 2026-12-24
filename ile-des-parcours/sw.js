// L'appli 3D « L'île des parcours » n'est plus publiée à cette adresse (retirée le 24 décembre 2026).
// Elle avait inscrit ici un service worker qui la gardait entière en cache, pour marcher hors ligne : sans ce
// fichier, elle s'ouvrirait encore, depuis leur appareil, chez les lecteurs déjà venus. Ce service worker de
// remplacement ne met rien en cache et ne répond à aucune requête : il efface le cache de l'appli, recharge les
// pages ouvertes, qui reçoivent alors la réponse du site (page introuvable), et se désinscrit.
// À garder tant que l'appli n'est pas republiée ici : son propre sw.js reprendra alors cette place.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Même préfixe que l'ancien service worker : seuls les caches de l'appli 3D sont effacés.
    const prefixe = `ile-des-parcours:${encodeURIComponent(new URL(self.registration.scope).pathname)}:`;
    for (const cle of await caches.keys()) if (cle.startsWith(prefixe)) await caches.delete(cle);
    // Les pages ouvertes de l'appli passent sous ce service worker : sans cela, il n'a pas le droit de les recharger.
    await self.clients.claim().catch(() => {});
    const pages = await self.clients.matchAll({ type: 'window' }).catch(() => []);
    // Rechargement lancé sans être attendu : il ne part qu'une fois cette activation finie.
    for (const page of pages) page.navigate(page.url).catch(() => {});
    await self.registration.unregister();
  })());
});
