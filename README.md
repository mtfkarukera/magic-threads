# Magic Threads

Extension Thunderbird qui affiche le fil chronologique des e-mails (métadonnées, snippets, indicateur de pièces jointes) dans un panneau intégré au-dessous ou à côté du message.

> **Thunderbird 128+** requis — utilise des Experiment APIs (Gloda + Window API personnalisée).

## Fonctionnalités

- 📋 **Fil de discussion** : affiche tous les messages du fil avec expéditeur, date, extrait (snippet) de texte, dossier et tri configurable (antichronologique par défaut)
- 📎 **Indicateur de pièces jointes** : signale visuellement les messages contenant des fichiers joints
- 🖥️ **Panneau bottom** : s'affiche sous le message dans la vue 3-pane
- 📑 **Sidebar** : s'affiche à côté du message dans les onglets de message
- 🔄 **Position configurable** : choix entre bottom et droite en vue 3-pane
- ↕️ **Redimensionnable** : poignée de redimensionnement pour ajuster la hauteur/largeur du panneau
- 🌙 **Mode sombre** : adaptation automatique au thème de Thunderbird
- 🔒 **Isolation CSS** : Shadow DOM pour éviter les conflits avec l'interface native
- 🌍 **Multilingue** : interface traduite en 7 langues
- ♿ **Accessible** : navigation complète au clavier (touches fléchées, Roving Tabindex sans fatigue de tabulation, poignées de redimensionnement), contrastes WCAG 2.1 AA renforcés en thème sombre, annonces d'états aux lecteurs d'écran (non lu dynamique, panneau replié)
- 🧭 **Navigation intra-onglet** : clic sur un message ouvre celui-ci sans quitter l'onglet courant
- 🔗 **Rattachement manuel & Fusion de fils** : associe facilement des messages orphelins (expédiés sans "Répondre à") ou fusionne deux fils distincts via un clic droit contextuel et une confirmation interactive avec portée paramétrable (message unique ou fil complet).
- 📧 **Dédoublonnage intelligent** : fusionne automatiquement les doublons d'e-mails (par exemple, les copies stockées dans le dossier *Tous les messages* de Gmail) pour n'afficher qu'une seule entrée propre avec son extrait (snippet) de texte préservé.
- 🔍 **Résilience de recherche & Filtre rapide** : permet de consulter instantanément n'importe quel message du fil même lorsqu'un filtre rapide actif le masque dans la liste des messages, sans jamais altérer ni effacer votre saisie de recherche en cours.

## Installation & Mises à jour

### Installation initiale

1. Télécharger la dernière version `magic-threads-VERSION.xpi` depuis les [Releases GitHub](https://github.com/mtfkarukera/magic-threads/releases).
2. Dans Thunderbird : **Modules complémentaires** → ⚙️ (icône engrenage) → **Installer depuis un fichier…**
3. Sélectionner le fichier `.xpi` téléchargé et valider l'installation.

### Mises à jour automatiques autonomes

Magic Threads intègre le protocole officiel de mise à jour Gecko (`update_url` + `updates.json`). Dès la version **2.5.11** installée :
- Thunderbird vérifie périodiquement les nouvelles versions en tâche de fond.
- Vous pouvez également forcer la vérification à tout moment : **Modules complémentaires** → ⚙️ → **Rechercher des mises à jour**.
- Les futures versions sont téléchargées et appliquées automatiquement avec vérification d'intégrité cryptographique SHA256.

### Depuis les sources

```bash
git clone https://github.com/mtfkarukera/magic-threads.git
cd magic-threads
bash build.sh
```

## Configuration

Accéder aux options via **Modules complémentaires** → **Magic Threads** → **Options** :

| Option | Description | Valeurs |
|--------|-------------|---------|
| Mode de navigation | Comportement au clic sur un message du fil | Intra-onglet / Nouvel onglet |
| Position du sidebar (onglet message) | Position du panneau latéral dans les onglets de message | Gauche / Droite |
| Position en vue principale (3-pane) | Position du panneau en vue 3-pane | Bottom / Droite |
| Ordre de tri | Sens d'affichage des messages du fil | Antichronologique (plus récent en haut) [Défaut] / Chronologique (plus ancien en haut) |

> [!NOTE]
> **Recherche globale requise :** Magic Threads repose sur l'index Gloda de Thunderbird. Si la recherche globale est désactivée, la page d'options affiche un avertissement (depuis la v2.3.0) — activez « Activer la recherche globale et l'indexation des messages » dans les paramètres de Thunderbird.

> [!NOTE]
> **Comportement des onglets ouverts :** Un changement de préférence est appliqué au prochain affichage de message — y compris dans les onglets déjà ouverts (depuis la v2.2.0, le panneau se repositionne du bon côté au message suivant).

## Langues supportées

| Code | Langue |
|------|--------|
| `fr` | Français |
| `en` | English |
| `de` | Deutsch |
| `ja` | 日本語 |
| `es` | Español |
| `pt` | Português |
| `vi` | Tiếng Việt |

### Rattachement manuel, Multi-sélection & Clusters de Conversation (v2.7.0)

Pour associer des messages orphelins ou réunifier des discussions :
1. **Liaison en 2 étapes (Staging)** :
   - Faites un clic droit sur un ou plusieurs messages dans la liste Thunderbird → **Rattacher à un fil de discussion...** (ou **Rattacher cette sélection (N messages)...**).
   - Le bouton **Fil** (Magic Threads) dans la barre d'action du message s'allume avec un **badge ambre `🔗`** (ou le décompte des messages) pour signaler que le mode sélection est actif. Vous pouvez annuler le mode à tout moment en cliquant directement sur ce bouton.
   - Sélectionnez la conversation cible et validez dans la bannière interactive avec la portée souhaitée (**Fil complet** ou **Message unique**).
2. **Fusion directe en multi-sélection** :
   - Sélectionnez plusieurs messages ($N \ge 2$) dans la liste avec `Maj` ou `Cmd/Ctrl` → Clic droit → **🔗 Fusionner les messages sélectionnés (N)**.
   - Les messages sont réunis instantanément dans un même fil consolidé sans étape intermédiaire.
3. **Modèle de Clusters de Conversation** :
   - La fusion s'applique de manière universelle : quel que soit le message sélectionné dans l'une quelconque des conversations réunies, l'ensemble des branches liées est affiché.
   - Les messages rattachés manuellement arborent un badge discret `🔗` avec un bouton de détachement rapide `×`.
   - Vous pouvez également consulter et supprimer vos liaisons actives depuis la page d'**Options** de l'extension.

## Architecture

L'extension utilise deux **Experiment APIs** pour accéder aux fonctionnalités internes de Thunderbird :

- **Gloda API** (`convGloda`) : interroge le moteur d'indexation Gloda via XPCOM pour récupérer les fils de discussion
- **Window API** (`magicThreadsWindow`) : injecte le panneau dans le DOM de Thunderbird via Shadow DOM

```
Sélection message → messageDisplay.onMessageDisplayed
    → background.js → ThreadResolver (Gloda + Overlay storage.local)
    → données unifiées → showBanner → Window API → Shadow DOM
```

### Structure du projet

```
magic-threads-b/
├── manifest.json                          # Manifest v2, TB 128+
├── background/
│   ├── background.js                      # Événements, navigation, staging, menus
│   ├── manualLinksManager.js              # Gestion CRUD de l'Overlay Virtuel (storage.local)
│   └── threadResolver.js                  # Couche d'accès aux données (Gloda + Overlay)
├── experiment-api/
│   ├── glodaApi.js                        # Experiment API Gloda (XPCOM)
│   ├── glodaSchema.json                   # Schéma de l'API Gloda
│   ├── magicThreadsWindowApi.js           # Experiment API Window (DOM, Shadow DOM, Staging)
│   └── magicThreadsWindowSchema.json      # Schéma de l'API Window
├── options/
│   ├── links.html                         # Gestionnaire dédié des liaisons manuelles (grand format)
│   ├── links.js                           # Recherche instantanée et synchronisation temps réel
│   ├── options.html                       # Page de paramètres & carte récapitulative
│   └── options.js                         # Persistance et synchronisation des options
├── _locales/                              # Fichiers de traduction i18n
├── LICENSE                                # Mozilla Public License 2.0
├── README.md                              # Ce fichier
├── CHANGELOG.md                           # Journal des modifications
├── ARCHITECTURE.md                        # Documentation d'architecture
├── build.sh                               # Script de construction du XPI
├── .eslintrc.json                         # Configuration ESLint
└── .gitignore                             # Fichiers ignorés par Git
```

## Développement

### Prérequis

- Thunderbird 128 ou supérieur
- `zip` (pour la construction du XPI)
- Node.js + ESLint (optionnel, pour le linting)

### Construction

```bash
bash build.sh
```

Le fichier XPI est généré dans `dist/magic-threads-VERSION.xpi` avec un lien symbolique `dist/magic-threads.xpi`.

### Linting

```bash
npx eslint background/ experiment-api/ options/
```

### Test

1. Construire le XPI : `bash build.sh`
2. Installer dans Thunderbird : **Modules complémentaires** → ⚙️ → **Installer depuis un fichier…**
3. Sélectionner un message faisant partie d'un fil de discussion
4. Vérifier l'apparition du panneau avec les métadonnées du fil

## Licence

Ce projet est sous licence [Mozilla Public License 2.0](LICENSE).

---
*Développé par **MTF Karukera**. Découvre toutes les solutions logicielles et outils de productivité de la suite **magic-softs** sur [magic-clipper.mtfk.fr](https://magic-clipper.mtfk.fr/).*

