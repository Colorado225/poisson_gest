# Guide de déploiement

## Mode actuel (SPA statique + stockage local)
```bash
npm install
npm run lint     # Vérification TypeScript
npm test         # Tests de non-régression A à G
npm run build    # Production build dans dist/
```

Déployer le contenu du répertoire `dist/` via AI Studio Publish ou tout hébergeur statique HTTPS.

## Évolution future avec base PostgreSQL hébergée
Si vous décidez ultérieurement d'activer une base PostgreSQL (Cloud SQL ou Neon) :
1. Provisionner la base et configurer l'authentification côté serveur.
2. Migrer les fonctions pures de `src/lib/erp/services.ts` vers des endpoints API transactionnels serveur.
3. Remplacer `localStorage` dans `src/lib/erp/store.tsx` par des appels API authentifiés.
