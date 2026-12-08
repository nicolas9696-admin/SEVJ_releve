/* SEVJ · Relevé chantier — service worker (mode hors-ligne)
   ⚠ Après chaque mise à jour de l'app, incrémente la version (CACHE) ci-dessous
   pour forcer le rafraîchissement du cache sur les téléphones. */
const CACHE = 'sevj-v171-arbre';
const DELAI_RESEAU = 2500;   // ms d'attente du réseau avant de servir le cache (chantier mal couvert)
const ASSETS = [
  './',
  './index.html',
  './materiel.js',
  './eca.js',                       // module Subvention ECA
  './eca-declaration-conformite.pdf', // formulaire officiel ECA « Déclaration de conformité » (rempli par l'app)
  './fiche-travail.pdf',            // gabarit de la fiche de travail (rempli par-dessus)
  './manifest.webmanifest',
  './logo.png',
  './fonts/inter-var.woff2',        // police de l'interface (Inter, licence OFL)
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png',
  './apple-touch-icon.png',
  './regie-logo.png',
  './regie-band.png',
  './regie-deco.png',
  './regles-5plus5.png',            // roue 5+5 des règles vitales (accueil)
  './couleur-THFWG.png',
  './couleur-EDIZIOliv-AP.png',
  './couleur-EDIZIOliv-ENC.png',
  './couleur-EDIZIOdue-ENC-1.png',
  './couleur-EDIZIOdue-ENC-2.png',
  './vendor/jspdf.umd.min.js',
  './vendor/jspdf.plugin.autotable.min.js',
  './vendor/pdf.min.js',            // lecture des PDF (onglet OIBT)
  './vendor/pdf.worker.min.js',
  './vendor/pdf-lib.min.js',        // écriture sur le PDF d'origine
];

/* addAll() passe par le cache HTTP du navigateur : après un redéploiement, un fichier
   encore en cache (materiel.js, index.html…) était remis tel quel dans le cache du SW,
   et le téléphone gardait l'ancienne version malgré le changement de CACHE.
   cache:'reload' force chaque asset à repartir du réseau. Un asset injoignable ne fait
   plus échouer toute l'installation : le reste est quand même mis en cache. */
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => Promise.all(ASSETS.map(u =>
      fetch(new Request(u, {cache: 'reload'}))
        .then(r => r.ok ? c.put(u, r) : null)
        .catch(() => null)
    ))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;

  /* Navigation (index.html) : réseau d'abord POUR RECEVOIR LES MISES À JOUR, mais avec un
     délai maximum. Sans ce délai, une barre de réseau dans un sous-sol fait attendre le
     navigateur plusieurs secondes avant d'abandonner — alors que l'app est entièrement en
     cache. Passé le délai on sert le cache, et le réseau continue en arrière-plan pour
     rafraîchir la version stockée (prête au prochain démarrage). */
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const reseau = fetch(req)
        .then(r => { if (r && r.ok) cache.put('./index.html', r.clone()); return r; })
        .catch(() => null);
      e.waitUntil(reseau);                         // le rafraîchissement survit à la réponse
      const enCache = await cache.match('./index.html');
      if (!enCache) return (await reseau) || Response.error();
      const delai = new Promise(res => setTimeout(() => res(null), DELAI_RESEAU));
      return (await Promise.race([reseau, delai])) || enCache;
    })());
    return;
  }

  // Autres ressources : cache d'abord, réseau en secours (et on met en cache au passage)
  e.respondWith(
    caches.match(req).then(cached => cached || fetch(req).then(r => {
      if (r && r.status === 200 && new URL(req.url).origin === location.origin) {
        const copy = r.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return r;
    }).catch(() => cached))
  );
});
