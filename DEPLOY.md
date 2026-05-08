# Déploiement — Arbre Généalogique
## Netlify + Supabase + Realtime

---

## 1. Supabase — Base de données

### 1.1 Créer le projet
1. https://supabase.com → New project
2. **Settings > API** — noter les 3 valeurs :
   - `SUPABASE_URL`         → `https://xxxx.supabase.co`
   - `SUPABASE_SERVICE_KEY` → clé `service_role` (**jamais côté client**)
   - `SUPABASE_PUBLISHABLE_KEY`    → clé `anon` (publique, utilisée pour Realtime)

### 1.2 Exécuter le schema SQL
1. Dashboard → **Database > SQL Editor > New query**
2. Coller le contenu de `supabase/schema.sql` → **Run**

### 1.3 Créer le bucket photos
1. Dashboard → **Storage > New bucket**
   - Nom : `photos` — Public : **oui** ✓
2. **Policies** du bucket → New policy → For full customization :
```sql
create policy "Public read"
  on storage.objects for select
  using ( bucket_id = 'photos' );
```

### 1.4 Activer Realtime sur les tables
1. Dashboard → **Database > Replication**
2. Activer Realtime pour les 4 tables :
   - ✅ `members`
   - ✅ `unions`
   - ✅ `union_spouses`
   - ✅ `union_children`

---

## 2. Netlify — Hébergement + Functions

### 2.1 Installer les outils
```bash
npm install
```

### 2.2 Variables d'environnement sur Netlify
**Site > Environment variables** — ajouter les 4 variables :

| Variable               | Valeur                         | Utilisé par          |
|------------------------|--------------------------------|----------------------|
| `SUPABASE_URL`         | `https://xxxx.supabase.co`     | Functions + build    |
| `SUPABASE_SERVICE_KEY` | clé `service_role`             | Functions uniquement |
| `SUPABASE_PUBLISHABLE_KEY`    | clé `anon`                     | Build → _config.js   |
| `APP_PASSWORD`         | mot de passe partagé           | Functions            |

### 2.3 Déployer
```bash
# Option A — via GitHub (recommandé)
# Pousser sur GitHub → Netlify Dashboard → Add new site → Import from Git

# Option B — CLI direct
npx netlify deploy --prod
```

Le build Netlify exécute automatiquement `netlify/plugins/inject-config.js`
qui génère `public/_config.js` avec `SUPABASE_URL` et `SUPABASE_PUBLISHABLE_KEY`
pour le navigateur — sans les exposer dans le repo Git.

---

## 3. Développement local

```bash
# 1. Copier les variables
cp .env.example .env
# Remplir .env avec vos vraies valeurs

# 2. Remplir _config.js pour le navigateur
# Editer public/_config.js avec SUPABASE_URL et SUPABASE_PUBLISHABLE_KEY

# 3. Lancer
npm run dev
# → http://localhost:8888
```

> ⚠️ Ne jamais committer `.env` ni `public/_config.js` rempli.
> Ajouter dans `.gitignore` :
> ```
> .env
> public/_config.js
> ```

---

## 4. Structure du projet

```
family-tree/
├── public/
│   ├── index.html               ← Frontend complet
│   └── _config.js               ← Généré au build (SUPABASE_URL + ANON_KEY)
├── netlify/
│   ├── functions/
│   │   ├── members.js           ← CRUD membres
│   │   ├── unions.js            ← CRUD unions
│   │   └── upload.js            ← Upload photos → Storage
│   └── plugins/
│       └── inject-config.js     ← Génère _config.js au build
├── supabase/
│   └── schema.sql
├── netlify.toml
├── package.json
├── .env.example
└── DEPLOY.md
```

---

## 5. Fonctionnement Realtime

```
Utilisateur A ajoute "Marie"
       ↓
  POST /api/members → Supabase DB
       ↓
  Supabase détecte INSERT sur table members
       ↓
  WebSocket → Utilisateur B reçoit l'événement
       ↓
  state local mis à jour + render()
  toast("👤 Marie ajouté")
```

**Indicateur de connexion (header) :**
- 🟡 Connexion en cours…
- 🟢 Sync en direct
- 🔴 Hors ligne (reconnexion automatique Supabase)
- ⚫ Désactivé (_config.js non configuré)

**Tables surveillées en Realtime :**

| Table            | Événement            | Action                          |
|------------------|----------------------|---------------------------------|
| `members`        | INSERT               | Ajouter au state + re-render    |
| `members`        | UPDATE               | Mettre à jour nom/photo/offset  |
| `members`        | UPDATE deleted=true  | Retirer du state + re-render    |
| `unions`         | INSERT               | Recharger le state complet      |
| `union_spouses`  | INSERT               | Recharger le state complet      |
| `union_children` | INSERT               | Mettre à jour + recharger       |

---

## 6. Comportement des données

| Action               | DB                        | Storage               |
|----------------------|---------------------------|-----------------------|
| Ajouter membre       | INSERT members            | —                     |
| Ajouter photo        | UPDATE members (urls)     | original + thumb      |
| **Supprimer membre** | UPDATE `deleted=true`     | **Photos conservées** |
| Ajouter conjoint     | INSERT members + unions   | —                     |
| Ajouter enfant       | INSERT members + children | —                     |
| Déplacer vignette    | UPDATE `offset_x`         | —                     |

---

## 7. Restaurer un membre supprimé

```sql
-- Dans Supabase Dashboard > SQL Editor
UPDATE members
SET deleted = false, deleted_at = null
WHERE id = 'uuid-du-membre';
```

---

## 8. Limites plan gratuit

| Service           | Limite                      | Usage familial        |
|-------------------|-----------------------------|-----------------------|
| Supabase DB       | 500 Mo                      | ~10 000 membres       |
| Supabase Storage  | 1 Go                        | ~3 000 photos         |
| Supabase Realtime | 200 connexions simultanées  | Largement suffisant   |
| Netlify Functions | 125 000 appels/mois         | Illimité en pratique  |
| Netlify Bandwidth | 100 Go/mois                 | Illimité en pratique  |
