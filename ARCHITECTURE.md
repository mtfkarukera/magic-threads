# Architecture de Magic Threads

Ce document décrit l'architecture technique de l'extension Magic Threads pour Thunderbird.

## Flux de données global

```mermaid
flowchart TD
    A["Utilisateur sélectionne un message"] --> B1["mailTabs.onSelectedMessagesChanged (vue 3-pane)"]
    A --> B2["messageDisplay.onMessageDisplayed (onglet message)"]
    B1 --> C["background.js"]
    B2 --> C
    C --> D["threadResolver.js"]
    D --> E["browser.convGloda.getThreadMessages()"]
    E --> F["glodaApi.js (Experiment API)"]
    F --> G["XPCOM : Gloda.getMessageCollectionForHeaders + headerMessageID + nsIMsgThread"]
    G --> H["Données du fil (JSON)"]
    H --> D
    D --> C
    C --> I["browser.magicThreadsWindow.showBanner()"]
    I --> J["magicThreadsWindowApi.js (Experiment API)"]
    J --> K["Injection Shadow DOM dans le document"]
    K --> L["Panneau affiché avec métadonnées"]

    style A fill:#4a9eff,color:#fff
    style G fill:#ff6b6b,color:#fff
    style L fill:#51cf66,color:#fff
```

Deux écouteurs alimentent le même pipeline : `mailTabs.onSelectedMessagesChanged`
pour la vue 3-pane (avec masquage du panneau en cas de multi-sélection ou de
désélection) et `messageDisplay.onMessageDisplayed` pour les onglets message.

## Composants

### 1. Background Scripts (contexte WebExtension)

#### `background/background.js`

Point d'entrée de l'extension. Responsabilités :

- **Écoute des événements & Debounce (v2.9.0)** : `browser.messageDisplay.onMessageDisplayed` et `mailTabs.onSelectedMessagesChanged` avec temporisation intelligente de 120 ms par onglet pour filtrer les défilements clavier rapides
- **Réactivité Temps Réel (v2.9.0)** : écouteur `browser.storage.onChanged` réactualisant immédiatement les volets ouverts lors de la modification des options ou des liaisons manuelles
- **Coordination** : orchestre les appels entre le ThreadResolver et l'API Window
- **Préférences** : lit et applique les paramètres utilisateur via `browser.storage.sync` (avec fallback depuis `browser.storage.local`)
- **Navigation** : gère les clics sur les messages du fil (intra-onglet ou nouvel onglet)
- **Détection du contexte** : distingue la vue 3-pane des onglets message
- **Workflow de liaison manuelle (Staging)** : gère le menu contextuel `browser.menus` (`message_list`), conserve l'état de pré-liaison (`pendingStagingState`), maintient le panneau ouvert sur les messages cibles orphelins, et écoute les événements d'action (`onConfirmManualLink`, `onCancelManualLink`, `onDetachManualLink`)
- **Gestionnaire du bouton de barre d'outils (`messageDisplayAction`) (v2.10.3)** : Découplage strict entre `default_label` (`Fil` / `Thread`, libellé compact d'un seul mot évitant tout saut de ligne sur la barre d'outils du message) et `default_title` (info-bulle au survol `Magic Threads — Afficher / rafraîchir le fil`). Synchronisation dynamique via `updateActionState` avec mise à jour du badge/titre en mode staging et repli défensif sur `browser.messageDisplayAction.setLabel()`.

#### `background/manualLinksManager.js` (v2.8.0 - v2.10.1)

Gestionnaire CRUD de persistance pour l'Overlay Virtuel dans `browser.storage.local` basé sur un modèle de **Clusters de Conversation** (`ConversationCluster`) et immunisé contre les collisions de redémarrage :

- **Exclusion mutuelle asynchrone sans blocage I/O (`withStorageLock` - v2.10.1)** : sérialise toutes les mutations de `storage.local` via une file de promesses pour éliminer toute condition de course (R1). Les résolutions XPCOM/Gloda (`getThreadMessages`, `getThreadByHeaderId`) sont exécutées en amont hors de la section critique, et la dissolution de cluster s'exécute directement in-place sans appel réentrant (`removeLink`), éliminant tout risque d'expiration du verrou (5s)
- **Persistance pure RFC 822 (SEC-01 / B1)** : les identifiants numériques de session (`message.id`) ne sont JAMAIS enregistrés sur disque, éliminant tout risque de collision avec des e-mails tiers après redémarrage de Thunderbird
- **Gestionnaire d'ancres en mémoire vive (`sessionClusterAnchorsMap`)** : maintien d'une table volatile en RAM reliant les clusters aux IDs numériques actifs pour la session en cours, purgée automatiquement à la fermeture
- **Migration nettoyante transparente** : suppression automatique en arrière-plan des anciens `anchorMessageIds` résiduels dans `storage.local` au démarrage
- Clés universelles basées sur les `headerMessageId` RFC 822 normalisés (sans chevrons)
- Fusion automatique des clusters connexes (Union-Find) : si deux fils liés rejoignent un autre fil, l'ensemble des branches est consolidé sans rupture
- Support de la multi-sélection directe (`addMultiMessageCluster`) pour réunir plusieurs e-mails d'un seul clic
- **Auto-consolidation (Self-Healing Overlay)** via `healCluster()` : réinjecte asynchronement dans le cluster les seuls Message-IDs authentifiés découverts lors des résolutions dynamiques de Gloda (uniquement pour les clusters de portée `entire_thread`)
- **Recherche résiliente** : `getClustersForMessage()` et `getClustersForHeaderIds()` interrogent à la fois la collection de Message-IDs et les ancres de la session active en RAM
- **Déliaison intelligente & Découplage sémantique** via `detachMessageFromCluster()` : différencie le retrait chirurgical d'un message orphelin du découplage de branches complètes, avec dissolution automatique des clusters résiduels
- Méthodes exposées : `getAllLinks()`, `addLink()`, `addMultiMessageCluster()`, `removeLink()`, `removeLinksByHeaderId()`, `getClustersForHeaderIds()`, `getClustersForMessage()`, `healCluster()`, `detachMessageFromCluster()`, `withStorageLock()`, `getSessionAnchors()`

#### `background/threadResolver.js` (v2.8.0 - v2.10.1)

Couche d'accès aux données (DAL) unifiant Gloda et les Clusters de Conversation avec Garde d'Intégrité Strict :

- Appelle `browser.convGloda.getThreadMessages()` avec l'identifiant du message sélectionné
- Interroge les clusters actifs via `ManualLinksManager.getClustersForMessage()` (en-têtes RFC 822 et ancres de session en RAM)
- **Garde d'Intégrité Strict (SEC-01 / B1)** : lors de la résolution via une ancre de session, valide systématiquement qu'au moins un message retourné correspond aux `allHeaderIds` du cluster. Si l'ancre est invalide ou recyclée, le fil est rejeté immédiatement
- **Respect strict de la portée (`single_message` vs `entire_thread` - v2.10.1)** : lorsque `cluster.scope === "single_message"`, filtre les messages rapatriés pour ne conserver que ceux explicitement listés dans `cluster.allHeaderIds` sans déclencher d'expansion transitive Gloda ni d'auto-consolidation (`healCluster`)
- **Résolution canonique inter-sessions par RFC 822** : s'appuie sur `convGloda.getThreadByHeaderId` pour restaurer les conversations de manière infaillible après un redémarrage
- Fusionne les ensembles de messages, élimine les doublons stricts par `headerMessageId`, et marque de manière homogène tous les messages appartenant à un cluster manuel (`isManualLink: true`, `manualLinkId`), y compris ceux déjà présents dans `baseMessages`
- Trie l'ensemble chronologiquement de manière uniforme
- **Auto-consolidation (Self-Healing)** : notifie `ManualLinksManager.healCluster()` pour mémoriser les nouveaux Message-IDs découverts (et enregistrer les ancres numériques en RAM uniquement)
- **Assainissement des journaux (SEC-02)** : aucun Message-ID, sujet ou auteur n'est exposé en clair dans les logs console en cas d'erreur de résolution

### 2. Experiment APIs (contexte chrome)

#### `experiment-api/glodaApi.js`

Experiment API pour l'accès à Gloda :

```mermaid
flowchart LR
    A["background.js"] -->|"browser.convGloda.getThreadMessages(msgId)"| B["glodaApi.js"]
    B --> C["Gloda.getMessageCollectionForHeaders + requête headerMessageID + nsIMsgThread"]
    C --> D["Base Gloda (SQLite) + bases locales des dossiers"]
    D --> C
    C --> B
    B -->|"JSON: messages du fil"| A

    style B fill:#ffa94d,color:#fff
    style D fill:#ff6b6b,color:#fff
```

- S'exécute dans le contexte chrome avec accès XPCOM complet
- `resolveFullThread` réunit trois sources : la conversation Gloda du message
  (`getMessageCollectionForHeaders`), le fil local du dossier (`nsIMsgThread`,
  ce qu'affiche la liste de messages) et les conversations sœurs retrouvées en
  suivant les en-têtes `References` (requête Gloda `headerMessageID`), avec
  dédoublonnage par `Message-ID` et expansion bornée.
- **Normalisation des Message-IDs** : Les identifiants extraits des en-têtes XPCOM (contenant des chevrons `<...>`) sont systématiquement normalisés sans chevrons pour garantir la parfaite correspondance avec les IDs indexés dans Gloda (anti-doublon strict et reconstitution intégrale des chaînes `References`).
- **Dédoublonnage intelligent Gmail** : La détection `isAllMailFolder` normalise les URIs IMAP (nettoyage des paramètres et slashs terminaux) et identifie le dossier virtuel *Tous les messages* de Gmail de manière insensible à la casse dans 22 langues. La logique fusionne les doublons en privilégiant les e-mails dans des dossiers précis (Boîte de réception, Envoyés) tout en préservant le snippet indexé de Gloda.
- **Gestion du cycle de vie** : Implémente `onShutdown` pour purger immédiatement tous les timers asynchrones (`safeSetTimeout`) lors du déchargement ou de la mise à jour de l'extension.
- Retourne un tableau JSON sérialisable de métadonnées de messages
- **Résolution par Message-ID arbitraire (`getThreadByHeaderId`) (v2.6.0)** : Permet à `ThreadResolver` de reconstruire le fil complet associé à un `headerMessageId` sans passer par un identifiant numérique de message (`msgId`), essentiel pour la fusion d'e-mails liés via l'Overlay.
- Expose aussi `isGlodaAvailable()` (v2.3.0) : vérifie la préférence `mailnews.database.global.indexer.enabled` et le chargement du module Gloda — utilisé par la page d'options pour avertir si l'index est désactivé
- Schéma défini dans `glodaSchema.json`

#### `experiment-api/magicThreadsWindowApi.js` (v2.9.1 - v2.10.1)

Experiment API pour l'injection DOM :

- Accède au document de la fenêtre Thunderbird active
- Crée et injecte le panneau dans un **Shadow DOM**
- Gère les trois modes d'affichage (bottom panel en 3-pane / sidebar en 3-pane / sidebar en onglet message)
- Injecte les styles CSS dans le Shadow DOM
- **Bannière d'association en Staging (v2.6.0)** : Construit et insère en tête de panneau l'interface de pré-liaison interactive avec prévisualisation du message source, choix de la portée (`entire_thread` / `single_message`) dans un conteneur sémantique `role="radiogroup"` et boutons `[Confirmer l'association]` et `[Annuler]`.
- **Badges et dissociation rapide (v2.6.0, v2.9.2, v2.9.3 & v2.10.1)** : Regroupement unifié des indicateurs (pièce jointe `📎` et lien manuel `🔗`) dans un conteneur flex dédié (`.thread-indicators`) en cellule `(col 2, row 1)` de la grille, garantissant une hauteur d'en-tête de carte strictement constante de 2 lignes. Le bouton `×` de détachement direct (`22×22px`) reste ancré de façon fixe et absolue dans le coin inférieur droit de la carte (`.thread-item`) avec protection anti-chevauchement sur le snippet de texte, sans rupture de mise en page en vue latérale et sans dialogue bloquant (conforme Règle 14).
- **Communication bidirectionnelle d'événements** : Expose les événements `onConfirmManualLink`, `onCancelManualLink`, `onDetachManualLink` et `onNavigationModeChanged` via `EventManager` pour notifier le background.
- **Bouton de navigation unifié et réactif (v2.9.1)** : Remplacement de l'ancien couple indicateur inerte + engrenage par un unique bouton toggle interactif `<button class="threads-nav-mode-btn">` avec icônes SVG contextuelles (switch / external-tab). La Container Query compacte élégamment le bouton en masquant son texte sous 260px sans jamais faire disparaître le contrôle. L'événement `onNavigationModeChanged` persiste immédiatement le mode dans `browser.storage.local` et synchronise toutes les fenêtres ouvertes.
- **Accessibilité WCAG 2.1 AA (v2.8.1 - v2.10.1)** :
  - **Élimination du contrôle interactif imbriqué (WCAG 4.1.2)** : Les cartes de messages utilisent `role="article"` avec `aria-roledescription` localisé au lieu de `role="button"` parent, permettant la cohabitation sémantique légale du bouton de détachement interne.
  - **Roving Tabindex étanche & Navigation Flèches** : Seule la carte active et son éventuel bouton de détachement possèdent `tabIndex = 0` ; la navigation par flèches (`ArrowUp`/`ArrowDown`/`Home`/`End`) fonctionne aussi bien depuis la carte que lorsque le focus est sur son bouton de détachement.
  - **Raccourci clavier de détachement** : Touches `Suppr` ou `Retour arrière` actives directement sur la carte sélectionnée.
  - **Repère sémantique Landmark & Région vocale persistante** : Déclaration de `role="complementary"` sur le conteneur du volet et région `#threads-live-region` (`aria-live="polite"`) préservée lors des reconstructions DOM pour garantir les annonces vocales de confirmation et de détachement.
  - **Conformité des contrastes (WCAG 1.4.3 & 1.4.11)** : Bouton de confirmation dark mode à ratio 4.95:1, poignée de redimensionnement sans opacité avec points contrastés $\ge 3:1$, badge manuel sur `--accent-text` ($\ge 4{,}98:1$).
  - **Typographie adaptative (WCAG 1.4.4)** : Unités relatives `em` s'adaptant fidèlement à la taille de police définie dans Thunderbird.
- **Intégration Visuelle Supernova & Modernisation (v2.9.0 - v2.10.1)** :
  - **Responsivité Volet Étroit via Container Queries** : Déclaration de `container-type: inline-size` sur `.threads-wrapper` et règle `@container (max-width: 260px)` compactant automatiquement l'en-tête et les métadonnées sur sidebar étroite (150px-260px).
  - **Colorimétrie Moderne** : Factorisation CSS de la palette `:host` avec les fonctions standard `color-scheme: light dark;`, `light-dark()` et `color-mix()` calquées sur les tokens natifs Thunderbird, sans bloc `@media (prefers-color-scheme: dark)` redondant.
  - **Icônes Vectorielles SVG Monochromes** : Remplacement de tous les emojis par des glyphes SVG sécurisés (`createElementNS`) adoptant la couleur courante (`currentColor`).
- Gère le nettoyage du DOM quand le message change et restaure fidèlement l'état replié (`collapsed`) lors des reconstructions de bannière
- Schéma défini dans `magicThreadsWindowSchema.json` (avec typage strict des labels i18n et validation conforme Gecko `ExtensionParent.sys.mjs` v2.8.2)

### 3. Options (contexte WebExtension)

#### `options/options.html` + `options.js`

Page de paramètres accessible depuis le gestionnaire de modules complémentaires :

- **Mode de navigation** : intra-onglet ou nouvel onglet
- **Position du sidebar** en onglet message : gauche ou droite
- **Position du panneau** en vue 3-pane : bottom, gauche ou droite
- **Ordre de tri** : antichronologique ou chronologique
- **Toast Flottant Moderne (v2.9.0)** : Composant fixe animé (`position: fixed; bottom: 24px; right: 24px`) avec ombre douce, respect de `role="status"` (`aria-live="polite"`) et adaptation `@media (prefers-reduced-motion: reduce)`.
- **Carte Récapitulative des Liaisons (v2.10.0)** : Remplacement de l'ancien tableau compressé par une carte moderne affichant le nombre de liaisons actives et un bouton d'accès direct vers le gestionnaire dédié pleine page.
- Persistance des préférences via `browser.storage.sync` (avec fallback depuis `browser.storage.local`) et synchronisation temps réel avec `browser.storage.onChanged`.

#### `options/links.html` + `links.js` (v2.10.0 - v2.10.1)

Gestionnaire dédié des fils associés manuellement (grand format ~1000px) :
- **Interface Pleine Page Accessible (WCAG 2.1 AA)** : Page dédiée ouverte dans un onglet autonome avec repères sémantiques complets (`nav`, `header`, `main`), attribut `lang` dynamique, tokens système Supernova (`Canvas`, `CanvasText`), tableau à colonnes stables (`table-layout: fixed` avec troncature et info-bulles `title`), restauration intelligente du focus clavier après suppression et contraste certifié (`#d70022` / `#ff6961`) sur le bouton corbeille.
- **Recherche Instantanée In-Memory** : Filtrage en temps réel ultra-rapide sur le sujet, l'expéditeur et les Message-IDs des messages source et cible, raccourci clavier `Escape` pour réinitialiser le filtre et compteur dynamique affichant le ratio `filtrés / total`.
- **Sécurité & Intégrité Strictes** : Rendu DOM 100% sécurisé (strictement aucun `innerHTML`, usage exclusif de `createElement` et `textContent`), conformité totale CSP MV2 (`script-src 'self'`).
- **Opérations Atomiques & Anti-Rebond** : Suppression de liaisons déléguée au background via `removeManualLink` avec désactivation immédiate du bouton au clic, synchronisation sous mutex `withStorageLock`, garde `isMutating` évitant tout double rechargement DOM et synchronisation instantanée inter-onglets via `browser.storage.onChanged`.

## Structure du Shadow DOM

Le panneau injecté utilise un Shadow DOM pour l'isolation CSS complète :

```mermaid
flowchart TD
    A["Document Thunderbird (XUL/HTML)"] --> B["Conteneur hôte (div/vbox)"]
    B --> C["Shadow Root (mode: open)"]
    C --> D["Feuille de style CSS du panneau"]
    C --> E["Conteneur principal"]
    E --> F["En-tête (titre, compteur)"]
    E --> G["Liste des messages"]
    G --> H["Message 1 : expéditeur, date, snippet, dossier, pièce jointe"]
    G --> I["Message 2 : expéditeur, date, snippet, dossier"]
    G --> J["Message N : ..."]
    E --> K["Poignée de redimensionnement"]

    style C fill:#be4bdb,color:#fff
    style D fill:#ffa94d,color:#fff
```

### Pourquoi Shadow DOM ?

1. **Isolation CSS** : les styles du panneau ne peuvent pas affecter l'interface native de Thunderbird
2. **Protection contre les styles externes** : les styles de Thunderbird ne polluent pas le panneau
3. **Encapsulation** : le DOM interne n'est pas accessible par d'autres extensions ou scripts

## Architecture CSS

### Styles partagés

Les styles communs aux trois modes (bottom, sidebar 3-pane et sidebar onglet message) sont définis dans une base commune :

- Typographie et couleurs (variables CSS)
- Styles des éléments de message (expéditeur, date, snippet)
- Indicateur de pièces jointes
- Mise en surbrillance du message courant
- Adaptation au thème sombre via `prefers-color-scheme` et variables `--lwt-*`

### Styles spécifiques au mode

| Mode | Contexte | Disposition | Redimensionnement |
|------|----------|-------------|-------------------|
| **Bottom** | Vue 3-pane | Vertical, sous le message | Poignée verticale (hauteur) |
| **Sidebar (3-pane)** | Vue 3-pane | Horizontal, à côté du message | Poignée horizontale (largeur) |
| **Sidebar (onglet message)** | Onglet message | Horizontal, à côté du message | Poignée horizontale (largeur) |

## Logique de navigation

```mermaid
flowchart TD
    A["Sélection / affichage d'un message"] --> B{"mailTab ?"}
     B -->|"Oui (vue 3-pane)"| C["Lire préférence mainViewPosition"]
     C --> D{"Position ?"}
     D -->|"bottom"| E["Injecter panneau bottom"]
     D -->|"right"| F2["Injecter sidebar droite"]
     B -->|"Non (onglet message)"| G["Lire préférence sidebarPosition"]
     G --> G1{"Position ?"}
     G1 -->|"left"| G2["Injecter sidebar gauche"]
     G1 -->|"right"| G3["Injecter sidebar droite"]

     E --> H["Poignée redimensionnement vertical"]
     F2 --> I["Poignée redimensionnement horizontal"]
     G2 --> I
     G3 --> I

    style B fill:#4a9eff,color:#fff
    style D fill:#ffa94d,color:#fff
```

> **Note.** En vue 3-pane, `mainViewPosition` ne prend que `bottom` ou `right` :
> l'option « gauche » a été retirée en v2.2.0 (valeur stockée migrée vers
> `right`). La position gauche reste disponible en **onglet message**
> (`sidebarPosition`).

### Clic sur un message du fil

Quand l'utilisateur clique sur un message dans le panneau, `handleOpenMessage`
suit l'un de **trois chemins** selon le contexte et le mode de navigation :

1. **Onglet message** (`activeTab` non `mailTab`) : navigation dans le même
   onglet via `magicThreadsWindow.navigateMessageTab` (déléguée à `navigateInTab`
   avec moniteur d'intégrité `monitorMessageDisplay`) ; repli sur
   `browser.messageDisplay.open()` en nouvel onglet si l'appel échoue.
2. **Vue 3-pane, mode « nouvel onglet »** : `browser.messageDisplay.open()`
   ouvre le message dans un nouvel onglet.
3. **Vue 3-pane, mode « onglet courant »** : `magicThreadsWindow.navigateToMessage`
   orchestre atomiquement la bascule de dossier éventuelle, la sélection dans
   `threadTree` (ou l'affichage direct sans altérer un filtre rapide actif) et la
   vérification d'intégrité d'`about:message` (repli ultime sur `messageDisplay.open()`).

### Résilience de la sélection & Intégrité du volet de message

La sélection programmée de messages (en particulier après un envoi récent ou lors d'un basculement inter-dossiers volumineux en IMAP) fait face aux limites asynchrones de l'indexation de Thunderbird, du chargement asynchrone d'`about:blank` après `clearAll()` et des collisions avec `updateFolder()`.

1. **Délai de sécurité des messages récents & Jeton anti-race** : Si l'e-mail a été envoyé depuis moins de 5 minutes, une temporisation fixe de 250 ms est systématiquement appliquée pour laisser l'écriture locale de l'index se terminer. Les clics rapides successifs sont arbitrés par jeton de navigation par onglet (`tabNavigationIds` / `tabNavigationTokens`) afin d'annuler immédiatement toute opération supplantée.
2. **Synchronisation inter-dossiers (`switchToFolderAndSettle`)** : En vue 3-pane, si le message réside dans un autre dossier, l'API efface la sélection mémorisée (`forgetSavedSelection` avec repli `forgetSelection` pour TB 128 ESR), bascule le dossier via `folderTree.updateSelection()`, attend `folderURIChanged`, puis laisse une fenêtre de stabilisation (`35 ms` pour le commit `about:blank` si le dossier est déjà prêt, sinon jusqu'à `450 ms` sur `allMessagesLoaded`).
3. **Sélection robuste (`findSafeViewIndex`) & Pipeline natif** : L'indice dans `threadTree` est validé par concordance stricte `(messageKey, folder.URI)` (avec seconde passe après expansion d'un fil replié pour éviter les décalages d'indices sur TB 128/140 ESR). Si la ligne cible est déjà sélectionnée avec un visualiseur désynchronisé (`wasAlreadySelected`), `messagePane.displayMessage()` est déclenché explicitement.
4. **Watchdog d'intégrité `about:message` (`monitorMessageDisplay`)** : Actif sur tous les chemins (3-pane nominal, repli filtre rapide et onglet message), il vérifie en continu l'invariant 5 points (`gMessageURI`, `msgLoaded === true`, `#msgHeaderView` déplié avec `currentHeaderData` peuplé, `currentURI` du visualiseur interne distincte de `about:blank` et de l'ancien message, et `messageBrowser.hidden === false`). Grâce à `webProgress.isLoadingDocument` (immunisé contre `window.msgLoading` figé dans TB 140 ESR), il n'interrompt jamais un téléchargement IMAP en cours (borne `5000 ms`) et déclenche jusqu'à 2 réparations ciblées (`messagePane.displayMessage` / `ReloadMessage`) dès `allMessagesLoaded` ou aux sondes temporisées (`650 ms` / `1500 ms`) en cas de blocage silencieux. Tous les écouteurs et minuteries (`Timer.sys.mjs`) sont purgés automatiquement au changement d'onglet et dans `onShutdown`.

### Zéro scintillement & DOM Patching in-place

Pour garantir une expérience 60 fps et éliminer tout clignotement lors de la navigation intra-fil :

1. **DOM Patching in-place (`tryUpdateBannerDOM`)** : Lors de la navigation au sein d'une même conversation, le panneau compare la signature des identifiants du fil (`threadSignature`). Si le fil est identique, le Shadow DOM n'est pas détruit : seuls les états actifs (`.current`, `aria-current`, `aria-disabled`), les points d'entrée de tabulation (`tabIndex`) et les pastilles de lecture (`unread` + libellé vocal `.visually-hidden`) sont mis à jour chirurgicalement.
2. **UI Optimiste (Instant Feedback)** : Dès l'événement utilisateur (`click`/`keydown`), la pastille de sélection active bascule immédiatement sur l'item cliqué avant même que Thunderbird ne traite le chargement effectif du corps du message (réservé au mode `currentTab`).
3. **Navigation Clavier & Roving Tabindex (WCAG 2.1 AA)** : La liste `#threads-list` implémente le patron de conception WAI-ARIA *Roving Tabindex*. Seul le message actif (ou le premier message par défaut) est dans l'ordre de tabulation séquentielle (`tabIndex = 0`) ; tous les autres portent `tabIndex = -1`. L'utilisateur navigue d'un élément à l'autre via les touches fléchées `ArrowDown` / `ArrowUp` ou `Home` / `End` avec défilement fluide, et peut quitter la liste au prochain appui sur `Tab` sans traverser individuellement l'ensemble des messages.

### Fallback d'Affichage Direct (Quick Filter & Messages Filtrés)

Lorsqu'une recherche ou un filtre rapide est actif dans la vue 3-pane de Thunderbird (ex: filtrage sur un expéditeur spécifique) :
- Un message appartenant au même fil mais ne répondant pas aux critères du filtre est absent de la liste affichée dans l'arbre des messages (`treeView`).
- `mailTabs.setSelectedMessages` échoue à sélectionner ce message hors vue.
- **Résolution** : `handleOpenMessage` déclenche automatiquement le fallback `browser.magicThreadsWindow.displayMessageDirectly(mailTab.id, messageId)`. Celui-ci accède directement au visualiseur via le composant de haut niveau `messagePane.displayMessage(msgURI)` (ou `msgBrowser.contentWindow.displayMessage`), tout en restaurant impérativement la visibilité du visualiseur natif (`messageBrowser.hidden = false`) masqué par Thunderbird lors d'un résultat de filtre vide. Le filtre rapide de l'utilisateur n'est ni altéré ni réinitialisé, préservant son contexte de recherche tout en affichant instantanément l'e-mail désiré.

## Overlay Virtuel, Multi-sélection & Clusters de Conversation (v2.7.0 - v2.7.1)

Pour pallier l'absence d'API de réassignation interne dans Gloda et garantir la persistance des regroupements même après une réindexation globale de Thunderbird, Magic Threads utilise un **Overlay Virtuel** fondé sur des **Clusters de Conversation**.

### Architecture de la liaison et du staging

```mermaid
flowchart TD
    A["Clic droit liste : 1 message ou multi-selection"] --> B{"Intention de l'utilisateur"}
    B -->|"Fusion directe (N messages)"| C["addMultiMessageCluster : creation immediate"]
    B -->|"Rattacher a un fil..."| D["pendingStagingState + Badge ambre message_display_action"]
    D --> E["Selection de la conversation cible"]
    E --> F["Shadow DOM : banniere staging interactive"]
    F --> G{"Validation"}
    G -->|"Annuler ou Clic Action"| H["onCancelManualLink : reset staging et badge"]
    G -->|"Confirmer"| I["onConfirmManualLink avec targetContext direct"]
    I --> J["ManualLinksManager : creation ou fusion de cluster"]
    C --> J
    J --> K["ThreadResolver : rapatriement prioritaire par ancres et en-tetes"]
    K --> L["Panneau reunifie pour toutes les branches du cluster"]
    L --> M["Self-Healing Overlay : persistance des decouverts via healCluster"]
    M -.-> J
```

1. **Isolation et Intégrité** : La base de données SQLite de Gloda n'est jamais modifiée directement. Les liaisons sont stockées dans `browser.storage.local` sous la clé `manualThreadLinks`.
2. **Identification universelle RFC 822 & Ancres WebExtension** : Les clusters combinent l'ensemble des `allHeaderIds` normalisés (résistance aux déplacements/compactages de dossiers) et les `anchorMessageIds` (identifiants WebExtension des e-mails pivots pour un rapatriement instantané). En cas d'e-mail non encore indexé dans Gloda, la résolution bascule automatiquement sur l'ancre numérique de secours.
3. **Propagation bidirectionnelle intégrale & Self-Healing (v2.7.1)** : Contrairement au modèle de paires ponctuelles, le cluster englobe toutes les conversations fusionnées. Le mécanisme d'**Auto-consolidation dynamique (`healCluster`)** réinjecte asynchronement dans `browser.storage.local` l'intégralité des Message-IDs et ancres découverts lors de la résolution du fil unifié. Quel que soit le message affiché (source, cible, ou message secondaire de l'un des fils), l'intégralité du fil combiné s'affiche de façon pérenne et symétrique.
4. **Bouton persistant `message_display_action` & Cloisonnement Staging (v2.7.1)** :
   - Indique visuellement l'état de staging via un **badge ambre `🔗`** (ou nombre d'e-mails mis en attente).
   - Offre une annulation ergonomique en un clic sans friction.
   - Cloisonnement par compte de messagerie (`sourceAccountId`) et expiration automatique avec TTL de 10 minutes pour prévenir toute association involontaire inter-comptes.
5. **Fiabilisation de l'événement de confirmation** : Le Shadow DOM passe un `targetContext` explicite (`tabId`, `targetMessageId`, `targetHeaderId`, liste des en-têtes cibles) lors du clic sur `[Confirmer l'association]`, éliminant les devinettes asynchrones sur l'onglet actif.
6. **Réversibilité instantanée & Déliaison Intelligente (v2.7.2)** :
   - Clic sur le bouton de détachement rapide `×` d'un message : déclenche `onDetachManualLink(manualLinkId, messageId, headerMessageId)`.
   - Si le message est un e-mail orphelin, seul cet e-mail est extrait du cluster (retrait unitaire).
   - Si le message appartient à un fil natif Thunderbird (taille > 1), l'ensemble de la branche native est découplée en bloc.
   - Les clusters ne reliant plus qu'une seule entité native sont automatiquement dissous pour éviter tout cluster résiduel fantôme.
   - Tableau de gestion dans les Options : suppression unitaire de cluster complet avec rafraîchissement dynamique.

## Distribution & Auto-Update Autonome

En raison du refus d'ATN (addons.thunderbird.net) d'accepter les nouveaux add-ons exploitant des Experiment APIs, Magic Threads s'appuie sur le mécanisme natif Mozilla Gecko d'auto-hébergement et de distribution autonome.

### Protocole de mise à jour Gecko

```mermaid
flowchart TD
    TB["Thunderbird Client"] -->|"Verification periodique ou manuelle"| URL["update_url (GitHub Raw)"]
    URL --> MANIFEST["updates.json"]
    MANIFEST -->|"Comparaison de version"| EVAL{"Nouvelle version disponible ?"}
    EVAL -->|"Non"| IDLE["Fin de verification"]
    EVAL -->|"Oui"| DL["Telechargement securise du XPI (GitHub Releases HTTPS)"]
    DL --> INSTALL["Mise a jour transparente appliquee par Gecko"]
```

1. **Point d'amorce (`manifest.json`)** : Déclare `update_url` dans `browser_specific_settings.gecko` pointant vers `updates.json`.
2. **Manifeste distant (`updates.json`)** : Renseigne la dernière version stable, l'URL de téléchargement HTTPS de l'archive `.xpi` dans GitHub Releases et la compatibilité `strict_min_version`.
3. **Livraison sécurisée HTTPS sans contrainte de hash** : Conforme aux spécifications Mozilla pour les URL sécurisées (`update_hash` omis), éliminant tout blocage de cache HTTP local ou CDN lors de mises à jour successives.

## Contraintes et problèmes connus

### Contraintes techniques

| Contrainte | Impact | Solution |
|-----------|--------|----------|
| Experiment APIs en contexte chrome | Pas d'accès à `browser.i18n` | Passer les traductions depuis le background |
| Dates cross-compartment XPCOM | `instanceof Date` échoue | Convertir en timestamp avant transmission |
| DOM en vue 3-pane | `messagePane` est un custom element HTML dans un grid CSS, `messageBrowser` est un élément XUL `browser` | Sidebar 3-pane utilise `position:absolute` dans le `messagePane` + marge sur `messageBrowser` |
| Shadow DOM ouvert | Accès possible au DOM interne pour le debugging | Toute la logique DOM dans l'Experiment API |
| Timer.sys.mjs obligatoire | `setTimeout`/`clearTimeout` non disponibles dans le contexte chrome | Import explicite depuis `resource://gre/modules/Timer.sys.mjs` |

### Limitations actuelles

- **Pas de mise à jour en temps réel** : si un nouveau message arrive dans le fil pendant l'affichage, le panneau ne se met pas à jour automatiquement
- **Dépendance à Gloda** : les messages non indexés par Gloda n'apparaissent pas dans le fil
- **Experiment APIs** : nécessitent une mise à jour si les APIs internes de Thunderbird changent entre versions majeures

## Diagramme des dépendances

```mermaid
graph LR
    subgraph "WebExtension (background)"
        BG["background.js"]
        TR["threadResolver.js"]
        MLM["manualLinksManager.js"]
    end

    subgraph "Experiment APIs (chrome)"
        GA["glodaApi.js"]
        WA["magicThreadsWindowApi.js"]
    end

    subgraph "Thunderbird Internals"
        GLODA["Gloda (XPCOM)"]
        DOM["DOM natif (XUL/HTML)"]
    end

    subgraph "Stockage & Configuration"
        OPT["options.js"]
        LNK["links.js"]
        STORAGE_SYNC["browser.storage.sync"]
        STORAGE_LOCAL["browser.storage.local (Overlay & fallback)"]
    end

    BG --> TR
    BG --> MLM
    TR --> GA
    TR --> MLM
    GA --> GLODA
    BG --> WA
    WA --> DOM
    BG --> STORAGE_SYNC
    OPT --> STORAGE_SYNC
    MLM --> STORAGE_LOCAL
    OPT --> STORAGE_LOCAL
    LNK --> BG
    LNK --> STORAGE_LOCAL

    style GLODA fill:#ff6b6b,color:#fff
    style DOM fill:#ff6b6b,color:#fff
    style STORAGE_LOCAL fill:#51cf66,color:#fff
```
