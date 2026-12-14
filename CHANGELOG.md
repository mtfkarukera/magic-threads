# Journal des modifications

Toutes les modifications notables de Magic Threads sont documentées dans ce fichier.

Le format est basé sur [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/),
et ce projet adhère au [Versionnage Sémantique](https://semver.org/lang/fr/).

## [2.10.4] - 2026-12-14

### Corrigé
- **Remédiation Définitive de la Navigation 3-Pane Inter-Dossiers & Intégrité `about:message` ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js), [magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js), [magicThreadsWindowSchema.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowSchema.json))** :
  - **Orchestration atomique inter-dossiers (`navigateToMessage` & `switchToFolderAndSettle`)** : remplacement du pilotage via `mailTabs.setSelectedMessages()` (qui déclenchait la sélection 0,1 ms après `clearAll()` et entrait en collision avec `about:blank` et `updateFolder()` IMAP) par une bascule orchestrée : effacement rétro-compatible de la sélection mémorisée (`forgetSavedSelection` / `forgetSelection`), écoute synchronisée de `folderURIChanged`, puis stabilisation sur `allMessagesLoaded` bornée à 450 ms (et 35 ms en dossier déjà chargé pour le commit propre d'`about:blank`).
  - **Watchdog d'intégrité réel d'`about:message` (`monitorMessageDisplay`)** : remplacement d'`ensureHeaderPaneVisible` par un moniteur complet actif sur tous les chemins (navigation 3-pane nominale, fallback Quick Filter et onglet message) vérifiant l'invariant 5 points (`gMessageURI`, `msgLoaded === true`, `#msgHeaderView` visible avec `currentHeaderData` non vide, `currentURI` du visualiseur non figée sur `about:blank` ou l'ancien corps de message, et visibilité de `messageBrowser`).
  - **Auto-guérison respectueuse des gros mails IMAP** : écoute de `MsgLoaded` et ré-évaluation déterministe à `allMessagesLoaded` (50 ms) avec sondes temporisées (`650 ms` / `1500 ms`, max 2 réparations). Exploite `webProgress.isLoadingDocument` (immunisé contre le bug `window.msgLoading` de Thunderbird 140 ESR) pour ne jamais interrompre un téléchargement IMAP légitime en cours (borne 5 s).
  - **Résolution d'index sécurisée (`findSafeViewIndex`)** : vérification de concordance `(messageKey, folder.URI)` avec seconde interrogation après expansion de fil replié (protection contre le décalage d'indices Bug 1953713 sur TB 128/140 ESR) et gestion explicite du cas où la ligne cible est déjà sélectionnée (`wasAlreadySelected`).
  - **Jeton anti-race & cycle de vie propre** : jetons de navigation par onglet (`tabNavigationIds` côté background, `tabNavigationTokens` et `activeNavigationCleanups` côté Experiment API) avec gestion des minuteries via `Timer.sys.mjs` et purge intégrale dans `onShutdown` et `tabs.onRemoved`.
  - **Isolation IIFE hermétique des Experiment APIs ([glodaApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/glodaApi.js), [magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** : encapsulation complète des deux modules dans des IIFE dédiées n'exposant que `var convGloda` et `var magicThreadsWindow`, éradiquant toute collision sur le global partagé `ExtensionCommon.LazyAPIManager` (crash `SyntaxError: redeclaration of const setTimeout` et collision de `safeSetTimeout` / `safeClearTimeout`).

## [2.10.3] - 2026-10-27

### Modifié
- **Compactage du Bouton d'Action & Découplage Info-Bulle ([manifest.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/manifest.json), [background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js), [_locales/](file:///Users/mtfkarukera/Scripts/magic-threads-b/_locales/))** :
  - **Découplage `default_label` et `default_title`** : déclaration explicite de `default_label` dans `manifest.json` et synchronisation dynamique via `browser.messageDisplayAction.setLabel()` dans `updateActionState`, éliminant le repli automatique de Thunderbird qui affichait l'info-bulle complète sur le bouton.
  - **Libellé Ultra-Court & Élimination du Saut de Ligne** : passage du texte affiché de 42 caractères (`Magic Threads — Afficher / rafraîchir le fil`) à un libellé concis d'un seul mot (`Fil` en français, `Thread` en anglais, etc.), réduisant l'encombrement du bouton de ~300 px à ~55 px et prévenant le basculement des boutons d'actions sur une seconde ligne.
  - **Préservation Intégrale de l'Info-Bulle** : conservation du descriptif complet (`Magic Threads — Afficher / rafraîchir le fil`) au survol de la souris via `default_title` et `setTitle()`.
  - **Support Multilingue Homogène** : ajout de la clé `messageDisplayActionLabel` dans les 7 catalogues de langues (`fr`, `en`, `de`, `es`, `ja`, `pt`, `vi`).

## [2.10.2] - 2026-10-16

### Corrigé
- **Navigation Inter-Dossiers & Intégrité du Volet de Message ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js), [magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - **Élimination de la collision asynchrone lors du changement de dossier** : suppression de l'appel manuel concurrent `mailTabs.update({ displayedFolder })` dans `handleOpenMessage`, permettant à `mailTabs.setSelectedMessages` d'exécuter un basculement atomique de dossier avec réinitialisation complète de l'ancienne sélection (`clearPreviousSelection = true` / `forgetSavedSelection`).
  - **Sélection avec tolérance apaisée (`setSelectedMessagesWithRetry`)** : remplacement de la rafale de 6 tentatives espacées de 30 ms par 2 tentatives calmes espacées de 150 ms en cas de changement de dossier, évitant tout conflit d'écriture ou d'indexation avec `updateFolder` sur les dossiers IMAP volumineux.
  - **Priorité au pipeline natif Thunderbird (`threadTree`)** : sélection directe de la ligne dans l'arbre des messages (`threadTree.selectedIndex = viewIndex` + `threadTree.scrollToIndex`) lorsque le message est présent dans la vue active, garantissant le respect de la chaîne de chargement native `_onSelect()`.
  - **Préservation stricte de `gViewWrapper` lors de l'affichage direct** : suppression du second appel destructeur `msgBrowser.contentWindow.displayMessage(msgURI)` sans `viewWrapper`, et transmission systématique de `contentWin.gViewWrapper` pour préserver le contexte d'en-têtes.
  - **Filet de sécurité d'affichage des en-têtes (`ensureHeaderPaneVisible`)** : détection et rétablissement automatique de `#msgHeaderView` (`collapsed = false` et `ShowMessageHeaderPane()`) lors du chargement (`MsgLoaded`) pour immuniser l'interface contre tout masquage accidentel de l'en-tête du message.

## [2.10.1] - 2026-10-14

### Corrigé
- **Concurrence & Verrou de Stockage (`withStorageLock`) ([manualLinksManager.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/manualLinksManager.js))** :
  - Élimination d'un deadlock réentrant dans `detachMessageFromCluster` lorsqu'un cluster comptait 2 messages ou moins (suppression directe en mémoire/stockage sans rappel récursif à `removeLink`).
  - Déport de la résolution asynchrone Gloda (`getThreadByHeaderId`) hors de la section critique de `withStorageLock` pour prévenir toute famine du verrou en cas de latence d'indexation.
  - Protection défensive (`Array.isArray(l.allHeaderIds)`) dans `removeLinksByHeaderId` et synchronisation atomique des ancres RAM dans `healCluster`.
- **Respect Strict de la Portée « Message Unique » (`single_message`) ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js), [threadResolver.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/threadResolver.js), [manualLinksManager.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/manualLinksManager.js))** :
  - Restriction des ancres source et de la résolution `ThreadResolver` aux seuls messages explicitement rattachés dans le cluster lorsque `scope === "single_message"`, évitant toute absorption involontaire du fil natif source complet.
  - Désactivation de l'expansion automatique (`healCluster`) sur les clusters à portée `single_message`.
- **Cohérence du Badge et du Bouton de Détachement ([threadResolver.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/threadResolver.js), [magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Marquage systématique (`isManualLink: true`, `manualLinkId`) sur tous les messages appartenant à un cluster manuel, y compris le message initialement sélectionné (`baseMessages`).
  - Enrichissement de la signature DOM (`computeThreadSignature`) avec l'état de liaison manuelle pour rafraîchir instantanément les badges et boutons `×` après fusion ou détachement sans changement d'IDs.
  - Restauration automatique des dimensions dépliées lors de la reconstruction d'un panneau précédemment replié.
- **Fiabilité & Ergonomie du Gestionnaire Dédié ([options/links.html](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/links.html), [options/links.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/links.js), [options/options.html](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.html), [options/options.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.js))** :
  - Suppression du double appel concurrent `loadLinks()` à la suppression et désactivation immédiate du bouton corbeille cliqué.
  - Mise en page `table-layout: fixed` avec troncature élégante (`text-overflow: ellipsis` + info-bulle `title`), compteur dynamique `filtrés / total`, recherche étendue aux `Message-ID` et touche `Échap` pour vider le filtre.
  - Correction de la double flèche `← ←` sur le lien retour dans les 7 catalogues de langues (`linksPageBackToOptions`).

### Accessibilité (WCAG 2.1 AA) & Sécurité
- **Conformité WCAG 2.1 AA Renforcée** :
  - Restauration intelligente du focus clavier sur le bouton de suppression suivant (ou précédent, ou champ de recherche) après suppression d'une ligne dans `links.html`.
  - Contraste AA garanti ($\ge 4.5:1$) sur le bouton de suppression au survol (`#d70022` en clair, `#ff6961` en sombre), cible cliquable `.thread-detach-btn` portée à `22×22px`, ordre `aria-label` conforme WCAG 2.5.3 sur `.threads-nav-mode-btn`, et préservation de `#threads-live-region` lors des reconstructions du Shadow DOM.
  - Ajout de la clé `messageRoleDescription` dans les 7 catalogues i18n, attribution dynamique de `document.documentElement.lang` et prise en charge de `@media (prefers-reduced-motion: reduce)`.
- **Cloisonnement Multi-Comptes & Validation IPC ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js), [release.sh](file:///Users/mtfkarukera/Scripts/magic-threads-b/release.sh))** :
  - Vérification `isSameAccount` étendue au workflow de staging (`magic-threads-link-to-thread` et `onConfirmManualLink`), validation stricte de `sender.id` dans `runtime.onMessage` et renforcement de `SENSITIVE_FILES` dans `release.sh`.

## [2.10.0] - 2026-10-11

### Ajouté
- **Gestionnaire Dédié des Fils Associés Manuellement ([options/links.html](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/links.html), [options/links.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/links.html))** :
  - Création d'une page d'administration grand format (~1000px) dédiée à la consultation, la recherche et la gestion des liaisons de fils manuels.
  - Champ de recherche instantané filtrant en temps réel sur les sujets et expéditeurs des messages sources et cibles.
  - Compteur dynamique de liaisons actives et bouton retour rapide vers les préférences.
  - Suppression unitaire avec retour vocal (`role="status"` / `aria-live="polite"`) et synchronisation temps réel inter-onglets via `browser.storage.onChanged`.
- **Allègement de la Page d'Options Principale ([options/options.html](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.html), [options/options.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.js))** :
  - Remplacement de l'ancien tableau compressé de 600px par une carte récapitulative élégante affichant le nombre de liaisons actives et un bouton d'accès direct vers le gestionnaire complet.

### Sécurité & Robustesse
- **Conformité DOM & CSP Stricte (Règles 6, 11 & 12)** :
  - Zéro injection `innerHTML`, `outerHTML` ou `insertAdjacentHTML` : 100% de la page et du tableau sont construits via des méthodes DOM pures (`createElement`, `createElementNS` et `textContent`).
  - Zéro dialogue bloquant `window.confirm`/`window.alert` (Règle 14).
  - Mutex transactionnel de stockage `withStorageLock` préservé lors des suppressions asynchrones.

## [2.9.3] - 2026-10-11

### Corrigé
- **Harmonisation des Indicateurs de Statut & Scannabilité des Cartes ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Regroupement de l'indicateur de pièces jointes (`📎`) et du badge de lien manuel (`🔗`) au sein d'un conteneur flex unifié (`.thread-indicators`) occupant la cellule supérieure droite de l'en-tête de carte.
  - Résolution de la création d'une ligne intermédiaire orpheline dans la grille CSS de la sidebar lorsque le message possédait à la fois une pièce jointe et un lien manuel.
  - Garantie d'une hauteur d'en-tête rigoureusement constante de **2 lignes nettes** sur toutes les cartes, rétablissant un rythme vertical uniforme et une scannabilité visuelle instantanée.

## [2.9.2] - 2026-10-11

### Corrigé
- **Ancrage & Ergonomie du Bouton de Détachement ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Positionnement absolu constant de la croix de dissociation (`×`) dans le coin inférieur droit de chaque carte de message (`.thread-item`), quel que soit le mode d'affichage (Bottom panel ou Sidebar latérale à gauche/droite).
  - Résolution du problème de disposition en Sidebar latérale où le bouton flottait sur une ligne orpheline intermédiaire dans la grille CSS.
  - Ajout d'une marge de protection de sécurité (`padding-right: 20px`) sur le snippet de texte des messages rattachés manuellement pour empêcher tout chevauchement textuel avec la croix.
  - Préservation intégrale de l'accessibilité clavier (roving tabindex, touches `Suppr` / `Backspace` directes, focus visible contrasté).

## [2.9.1] - 2026-10-11

### Corrigé
- **Unification & Responsivité du Sélecteur de Navigation ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Remplacement de l'ancien couple inerte `<span>` (« Onglet courant ») + bouton engrenage ambigu `⚙️` par un bouton toggle interactif unique `<button class="threads-nav-mode-btn">`.
  - Résolution de la disparition en volet latéral étroit (< 260px) : la Container Query masque désormais uniquement le libellé textuel `.threads-nav-mode-label`. Le bouton et son icône SVG restent visibles, centrés et cliquables en permanence dans la sidebar.
  - Intégration de deux icônes SVG dédiées : commutation intra-onglet (flèches en boucle) et nouvel onglet (flèche externe ↗️).
- **Persistance & Synchronisation Globale Immédiate ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js), [magicThreadsWindowSchema.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowSchema.json))** :
  - Déclaration de l'événement `onNavigationModeChanged` dans le schéma de l'Experiment API.
  - Sauvegarde immédiate du mode sélectionné dans `browser.storage.local` au clic sur le bouton, réactualisant tous les volets ouverts et la page d'options en temps réel via `storage.onChanged`.
- **Éradication des Emojis Résiduels dans l'i18n ([_locales/](file:///Users/mtfkarukera/Scripts/magic-threads-b/_locales/))** :
  - Nettoyage des emojis `🔁` et `↗️` dans les libellés `modeCurrentTab` et `modeNewTab` pour les 7 catalogues de langues, désormais pris en charge par le rendu vectoriel SVG monochrome.

## [2.9.0] - 2026-10-11

### Performance & Réactivité
- **Debounce Intelligent sur la Navigation Clavier ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Temporisation de 120 ms sur `mailTabs.onSelectedMessagesChanged` lors des défilements rapides au clavier.
  - Élimination des requêtes intermédiaires redondantes vers l'indexeur XPCOM de Gloda, tout en préservant le masquage immédiat (`hideBanner`) sur désélection ou multi-sélection.
- **Réactivité Temps Réel des Options ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Intégration d'un écouteur `browser.storage.onChanged` réactualisant immédiatement les volets actifs ouverts lors de la modification des préférences (mode de navigation, position du volet, tri chronologique) ou des liaisons manuelles, sans nécessiter de re-sélectionner un e-mail.

### Interface & Design Natif Supernova
- **Responsivité Sidebar Étroite via Container Queries ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Déclaration de `container-type: inline-size` sur `.threads-wrapper` et règle `@container (max-width: 260px)`.
  - Adaptation fluide du volet latéral sur les petites largeurs (jusqu'à la borne minimale de 150px) avec compactage de l'en-tête et masquage élégant des indicateurs superflus.
- **Modernisation CSS (`light-dark()`, `color-mix()`) ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Factorisation de la palette CSS `:host` exploitant les fonctions standard `color-scheme: light dark;`, `light-dark()` et `color-mix()`, adossées aux tokens natifs de Thunderbird Supernova.
- **Icônes SVG Vectorielles Monochromes ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js), [options.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.js))** :
  - Remplacement de tous les emojis système (⚙️, ◀, ▶, ▼, ▲, 🔗, 📎, 🗑️) par des glyphes SVG vectoriels monochromes (`currentColor`) créés de manière sécurisée via `createElementNS` (zéro `innerHTML`, conformité CSP stricte).
- **Toast Flottant Moderne dans les Options ([options.html](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.html), [options.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.js))** :
  - Transformation de l'indicateur de statut en composant toast flottant (`position: fixed; bottom: 24px; right: 24px`) avec ombre douce et animation d'apparition fluide, tout en préservant le rôle sémantique `role="status"` pour l'accessibilité vocale.

## [2.8.2] - 2026-10-11

### Corrigé
- **Restauration de la conformité du schéma Experiment API (`showBanner`) ([magicThreadsWindowSchema.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowSchema.json))** :
  - Déclaration explicite des propriétés `optManualLinksDeletedFeedback` et `messageRoleDescription` dans la liste blanche `properties` du paramètre `labels` sous `showBanner`.
  - Résolution d'un `TypeError` bloquant levé par le validateur de schéma WebExtension de Gecko (`ExtensionParent.sys.mjs:329:38`) qui empêchait l'affichage du volet lors de la sélection d'un e-mail.

## [2.8.1] - 2026-10-11

### Internationalisation (i18n)
- **Parité Linguistique Totale sur l'ensemble des 7 catalogues ([_locales/](file:///Users/mtfkarukera/Scripts/magic-threads-b/_locales/))** :
  - Complétion des 29 clés d'interface introduites en v2.7.x dans les catalogues allemand (`de`), espagnol (`es`), japonais (`ja`), portugais (`pt`) et vietnamien (`vi`).
  - Élimination complète de l'affichage forcé en français pour les utilisateurs de ces locales lors de l'affichage des bandeaux d'association, menus contextuels et paramètres de liaisons manuelles.
  - Chaque catalogue compte désormais exactement 69 clés traduites et validées syntaxiquement.

### Accessibilité (WCAG 2.1 AA)
- **Conformité des Contrastes de Couleurs (WCAG 1.4.3 & 1.4.11) ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - **Bouton de confirmation en Dark Mode** : contraste renforcé à un ratio de **4,95:1** ($\ge 4{,}5:1$) via texte sombre `#1e222b` avec `font-weight: 600` sur fond d'accent `#528bff`.
  - **Poignée de redimensionnement** : suppression de `opacity: 0.7` et adoption de motifs de points SVG contrastés (`#666666` en mode clair, `#aaaaaa` en mode sombre) garantissant un ratio $\ge 3:1$ sur élément interactif.
  - **Badge de liaison manuelle** : migration vers la variable d'accent textuelle `--accent-text` (`#2b6cb0` en clair, `#82aaff` en sombre) avec un ratio $\ge 4{,}98:1$.
- **Restructuration Sémantique ARIA & Navigation Clavier (WCAG 4.1.2 & 2.1.1) ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - **Élimination du contrôle interactif imbriqué** : remplacement de `role="button"` par `role="article"` et `aria-roledescription="message"` sur la carte `.thread-item`, éliminant l'imbrication illégale d'un sous-bouton d'action (`.thread-detach-btn`) au sein d'un bouton.
  - **Roving Tabindex étanche sur le bouton de détachement** : initialisation et maintien de `tabIndex = -1` sur les boutons détacher des cartes inactives, évitant toute pollution de la séquence de tabulation (`Tab`).
  - **Raccourci clavier de détachement direct** : déclenchement immédiat de la déliaison d'un message lié via les touches `Suppr` (`Delete`) ou `Retour arrière` (`Backspace`) depuis la carte active au clavier.
  - **Indicateurs de focus nets** : extension de la règle `:focus-visible` aux boutons de détachement et d'action de staging.
- **Repères Sémantiques (Landmarks) & Région Vocale Directe ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js), [background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Déclaration de `role="complementary"` et de l'étiquette accessible `aria-label` sur le conteneur du volet injecté.
  - Encapsulation des options de fusion de fil dans un groupe `role="radiogroup"` avec `aria-label`.
  - Intégration d'une région invisible `aria-live="polite"` (`role="status"`) pour annoncer vocalement les confirmations, annulations et détachements de messages.
- **Typographie Adaptative Relative (WCAG 1.4.4 — Zoom) ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js), [options.html](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.html))** :
  - Remplacement des tailles de police rigides en pixels par des unités relatives (`em` dans le Shadow DOM, `rem` dans la page d'options), respectant parfaitement les préférences de zoom et d'accessibilité typographique de Thunderbird.

## [2.8.0] - 2026-10-11

### Sécurité & Intégrité
- **Intégrité Cryptographique & Élimination des Collisions Post-Reboot ([manualLinksManager.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/manualLinksManager.js), [threadResolver.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/threadResolver.js))** :
  - **Suppression définitive de la persistance de `anchorMessageIds` sur disque** : les identifiants numériques WebExtension éphémères (qui changent à chaque redémarrage de session Thunderbird) ne sont plus jamais enregistrés dans `browser.storage.local`.
  - **Cache volatil en mémoire vive (`sessionClusterAnchorsMap`)** : maintien d'un index RAM éphémère par session pour l'accélération des requêtes, automatiquement purgé à chaque redémarrage de Thunderbird.
  - **Garde d'Intégrité Strict anti-pollution (SEC-01 / B1)** : dans `ThreadResolver.getThreadMessages`, vérification formelle que tout fil résolu via une ancre contient au moins un message appartenant authentiquement à `cluster.allHeaderIds`. Tout ID recyclé post-reboot est rejeté immédiatement.
  - **Résolution canonique inter-sessions par RFC 822** : les clusters s'appuient exclusivement sur les Message-IDs universels immuables via `getThreadByHeaderId`.
  - **Migration nettoyante transparente** : purge automatique des anciens `anchorMessageIds` résiduels dans `storage.local` au démarrage sous mutex.
- **Verrou d'Exclusion Mutuelle Asynchrone ([manualLinksManager.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/manualLinksManager.js))** :
  - Implémentation du mutex `withStorageLock` avec file d'attente de promesses sérialisées et timeout de sécurité (5s). Élimine les conditions de course (R1) et pertes d'écritures concurrentes lors des détachements asynchrones, consolidations ou suppressions.
- **Cloisonnement Multi-Comptes Direct ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Vérification systématique de l'homogénéité du compte email (`folder.accountId`) lors de la fusion directe multi-sélection (`magic-threads-merge-selected`) (SEC-05).
- **Communication Inter-Scripts & Délégation Options ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js), [options.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.js))** :
  - Ajout de l'écouteur `browser.runtime.onMessage` dans le background pour déléguer les lectures et suppressions de liaisons sous le mutex centralisé.
- **Confidentialité & Assainissement des Journaux ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js), [threadResolver.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/threadResolver.js))** :
  - Élimination de l'affichage en clair des `Message-ID`, sujets et auteurs dans les logs de la console d'erreurs (SEC-02).

## [2.7.2] - 2026-10-11

### Corrigé
- **Déliaison Intelligente & Découplage Sémantique ([manualLinksManager.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/manualLinksManager.js), [magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js), [magicThreadsWindowSchema.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowSchema.json), [background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - **Détachement granulaire des messages orphelins (`detachMessageFromCluster`)** : sortir un e-mail orphelin d'une conversation ne supprime plus l'ensemble du cluster. Seul le message sélectionné est extrait unitairement de `storage.local`, préservant l'intégrité de tous les autres messages et fils rattachés.
  - **Découplage propre des branches fusionnées** : lorsqu'un e-mail appartenant à un fil natif (taille > 1) est détaché, l'intégralité des messages de cette branche native est désolidarisée en bloc, restaurant l'indépendance mutuelle des deux conversations sans scission partielle artificielle.
  - **Auto-dissolution des clusters résiduels** : détection et nettoyage automatique des clusters ne reliant plus qu'une seule entité native pour éliminer les liaisons fantômes orphelines.
  - **Transmission du contexte de message** : enrichissement de l'événement `onDetachManualLink` avec `messageId` et `headerMessageId` pour cibler avec exactitude l'e-mail cliqué.
  - **Accessibilité clavier [A11Y-01]** : correction de l'interception clavier pour permettre l'activation native du bouton détacher `×` via les touches Espace et Entrée.

## [2.7.1] - 2026-10-11

### Corrigé
- **Self-Healing Overlay & Résolution Bidirectionnelle Totale ([manualLinksManager.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/manualLinksManager.js), [threadResolver.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/threadResolver.js))** :
  - **Auto-consolidation dynamique (`healCluster`)** : réinjection asynchrone dans `browser.storage.local` de l'intégralité des Message-IDs et ancres numériques découverts lors de la résolution Gloda d'un fil unifié. Élimine la disparition du panneau lors du clic ultérieur sur un message rattaché manuellement.
  - **Recherche par ancre numérique de secours** : `getClustersForHeaderIds` et `getClustersForMessage` interrogent désormais en parallèle les identifiants d'ancres numériques WebExtension pour identifier immédiatement le cluster même si Gloda n'a pas encore indexé le Message-ID du message actif.
  - **Harmonisation et symétrie du graphe de conversation** : traitement équilibré de l'ensemble des branches associées lors de la fusion pour garantir la navigabilité quel que soit le sens de la liaison initiale.
- **Sécurisation de la navigation et invalidation de cache ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Invalidation systématique du cache `tabLastMessageId` lors d'un clic de navigation dans le volet afin d'imposer un recalcul frais et complet du fil consolidé.
  - Transmission exhaustive de l'ensemble des ancres source et cible lors de la confirmation d'association.
- **Durcissement de type et sécurité ([manualLinksManager.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/manualLinksManager.js), [glodaApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/glodaApi.js), [background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Protection de `normalizeMessageId` contre les arguments non-string pour écarter tout risque de `TypeError` inattendu.
  - Cloisonnement du mode staging par compte email (`sourceAccountId`) et ajout d'un TTL d'expiration automatique de 10 minutes.
  - Nettoyage automatique de l'état de staging orphelin dans `tabs.onRemoved`.

## [2.7.0] - 2026-10-10

### Ajouté
- **Modèle de Clusters de Conversation & Propagation Universelle ([manualLinksManager.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/manualLinksManager.js), [threadResolver.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/threadResolver.js))** :
  - Remplacement du stockage de paires isolées par un modèle de **Clusters de Conversation** (`ConversationCluster`) garantissant que la fusion est effective et visible quel que soit le message sélectionné dans l'une quelconque des conversations réunies.
  - Enregistrement de l'ensemble de tous les Message-IDs connus des deux fils (`allHeaderIds`) ainsi que des identifiants numériques WebExtension de contact (`anchorMessageIds`).
  - Fusion automatique des clusters connexes (Union-Find) : si une conversation liée rejoint un nouveau fil, l'ensemble des branches est consolidé sans rupture de continuité.
  - Rapatriement DAL hautement résilient combinant la résolution native par ancres (`convGloda.getThreadMessages`) et la recherche par en-tête Gloda (`getThreadByHeaderId`).
- **Bouton d'action persistant & Indicateur de mode sélection ([manifest.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/manifest.json), [background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Déclaration du composant natif `message_display_action` dans la barre d'outils du visualiseur de messages de Thunderbird.
  - **Mode repos** : icône neutre, un clic force le rafraîchissement ou le déploiement du fil sur le message actif.
  - **Mode sélection actif (staging)** : affichage d'un **badge ambre `🔗`** (ou nombre d'e-mails mis en attente), tooltip descriptif d'aide à la sélection, et annulation immédiate du mode sélection en un seul clic sur le bouton.
- **Multi-sélection intelligente & Double intention ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js), [_locales/](file:///Users/mtfkarukera/Scripts/magic-threads-b/_locales/))** :
  - Adaptation dynamique du menu contextuel selon la sélection (`menus.onShown`) :
    - `🔗 Fusionner les messages sélectionnés (N)` : crée immédiatement un cluster réunifiant tous les messages sélectionnés sans étape intermédiaire de staging.
    - `🎯 Rattacher cette sélection (N messages) à un autre fil...` : place l'ensemble des messages sélectionnés en attente (badge ambre) pour les associer en bloc à une conversation cible distante.

### Corrigé
- **Élimination des échecs silencieux lors de la confirmation ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js), [magicThreadsWindowSchema.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowSchema.json), [background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Transmission directe du contexte cible (`targetContext` : `tabId`, `targetMessageId`, `targetHeaderId`, liste des en-têtes du fil affiché) par le Shadow DOM lors du clic sur `[Confirmer l'association]`.
  - Suppression de la dépendance fragile à `browser.tabs.query` et `tabLastMessageId` qui provoquait l'abandon silencieux de la liaison lors des changements de focus.
  - Traitement sécurisé avec logs explicites en cas d'anomalie.

## [2.6.2] - 2026-10-09

### Corrigé
- **Résolution Gloda & Constante NOUN_MESSAGE ([glodaApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/glodaApi.js), [.eslintrc.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/.eslintrc.json), [eslint.config.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/eslint.config.js))** :
  - Importation explicite du module `GlodaConstants` (`resource:///modules/gloda/GlodaConstants.sys.mjs`) dans l'API Experiment. Dans Thunderbird 128+ ESR, la constante `NOUN_MESSAGE` (valeur `102`) n'est plus exposée sur l'objet public `Gloda`, ce qui provoquait l'exception fatale `TypeError: can't access property "queryClass", nounDef is undefined` lors de l'appel à `Gloda.newQuery` et bloquait la récupération des messages distants dans `convGloda.getThreadByHeaderId`.
  - Blindage de l'instanciation de requête avec fallback sur `102` invariant (`GlodaConstants?.NOUN_MESSAGE ?? 102`).
  - Élargissement des critères de recherche par Message-ID (`query.headerMessageID`) aux variantes RFC 822 (forme nettoyée sans chevrons, forme standardisée `<id>` et forme brute d'origine) pour garantir une correspondance SQLite instantanée quel que soit le format d'indexation.
- **Affichage dynamique du décompte dans la bannière de staging ([_locales/](file:///Users/mtfkarukera/Scripts/magic-threads-b/_locales/), [magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Retrait du bloc `placeholders` sur la clé `stagingBannerPromptThread` en français et en anglais afin d'empêcher le moteur i18n Gecko de remplacer prématurément le paramètre manquant par la valeur textuelle littérale `"null"`.
  - Préservation du jeton `$COUNT$` pour une substitution dynamique déterministe dans le Shadow DOM.
  - Conversion et sécurisation numérique stricte de `count` (`Math.max(1, Number(...) || 1)`).

## [2.6.1] - 2026-10-08

### Corrigé
- **Validation du schéma de staging & Robustesse ([magicThreadsWindowSchema.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowSchema.json), [background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Déclaration de `sourceHeaderId` dans les propriétés autorisées de `stagingData` dans le schéma de l'API Experiment, éliminant l'erreur `TypeError: Unexpected property "sourceHeaderId"` levée par le validateur strict de Thunderbird lors du déclenchement du rattachement manuel.
  - Filtrage explicite et assainissement du payload `stagingPayload` transmis au composant d'injection DOM.
  - Conditionnement de la bannière d'association : la bannière de staging interactive n'est présentée que lors de la navigation vers un message cible distinct du message source, évitant les auto-références.
  - Récupération fiabilisée des métadonnées du message source lors du clic droit via `browser.messages.get()` pour garantir un `headerMessageId` RFC 822 valide.

## [2.6.0] - 2026-10-08

### Ajouté
- **Rattachement manuel de messages & fusion de fils de discussion ([manualLinksManager.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/manualLinksManager.js), [threadResolver.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/threadResolver.js))** :
  - Capacité d'associer manuellement des messages orphelins (qui n'ont pas fait l'objet d'un "Répondre à") ou de fusionner deux fils de discussion scindés.
  - Modèle d'Overlay Virtuel persistant dans `browser.storage.local` basé sur les en-têtes universels `Message-ID` RFC 822 normalisés, 100% résilient face aux réindexations de Gloda et sans altération des bases Thunderbird.
  - Deux portées de liaison : fusion complète des deux conversations (`entire_thread`) ou intégration d'un message unique isolé (`single_message`).
  - Déduplication stricte et protection contre les boucles récursives de liaison.
- **Workflow d'association en deux temps (Staging) ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js), [magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Déclenchement naturel par clic droit sur la liste de messages : `Magic Threads > Rattacher à un fil de discussion...` (permission `"menus"`).
  - Bannière contextuelle interactive en tête de panneau avec prévisualisation de la source, choix de la portée et boutons d'action `[Confirmer l'association]` et `[Annuler]`.
  - Maintien du panneau ouvert en mode staging pour permettre d'associer deux messages orphelins uniques.
- **Indicateurs visuels et réversibilité totale ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Badge discret `🔗` indiquant les messages rattachés manuellement.
  - Bouton de détachement rapide `×` sur chaque carte rattachée pour séparer les fils ou délier un message en un clic.
- **Gestionnaire centralisé des liaisons manuelles ([options.html](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.html), [options.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.js))** :
  - Tableau récapitulatif accessible (WCAG AA) dans les préférences de l'extension listant toutes les liaisons actives (Source, Cible, Portée, Date).
  - Bouton de suppression 🗑️ avec notification de confirmation vocale (`role="status"`).
- **Extension de l'API Experiment Gloda ([glodaApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/glodaApi.js), [glodaSchema.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/glodaSchema.json))** :
  - Nouvelle méthode `convGloda.getThreadByHeaderId(headerId)` permettant la résolution et l'expansion d'une conversation Gloda arbitraire depuis un Message-ID.

## [2.5.14] - 2026-09-16

### Amélioré
- **Fluidité 60/120 fps du redimensionnement ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Cadencement des calculs de dimensionnement par `requestAnimationFrame` sur les événements de pointeur (`pointermove`). Élimination complète du "reflow thrashing" lors du glisser de la poignée, assurant un rendu visuel soyeux et parfaitement réactif même sur les écrans à haute fréquence de rafraîchissement.
  - Application immédiate et déterministe de la dimension cible finale lors de la fin de manipulation (`pointerup` / `pointercancel`).
- **Repliement horizontal et libération d'espace en mode Sidebar ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - En mode Sidebar (vue 3-pane et onglet de message autonome), le clic sur le bouton de repli réduit la largeur du volet à un ruban discret de 36 px et restitue l'espace libéré au visualiseur de message (`messageBrowser` ou `body`).
  - Restauration instantanée de la largeur précédente lors du redéploiement.
  - Adaptation dynamique des glyphes de repli/dépliement directionnels (`▼`/`▲` en vue inférieure, `▶`/`◀` en vue latérale droite et `◀`/`▶` en vue latérale gauche).
- **Compacité et hiérarchie visuelle des cartes en Sidebar ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Réorganisation de l'en-tête de carte `.thread-meta` en grille CSS compacte 2x2 : Auteur et icône trombone 📎 sur la première ligne, Date et badge de dossier sur la deuxième ligne.
  - Élimination de l'isolement du trombone sur une ligne dédiée et réduction de plus de 40% de l'encombrement vertical des cartes pour un aperçu immédiat d'un plus grand nombre de messages sans défilement.

## [2.5.13] - 2026-09-16

### Ajouté
- **Navigation au clavier & Roving Tabindex WAI-ARIA ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Parcours fluide du fil de discussion aux touches fléchées (`↓` / `↑`) ainsi que début/fin (`Home` / `End`) avec défilement automatique doux (`scrollIntoView`).
  - Élimination de la fatigue de tabulation : un seul appui sur `Tab` permet d'entrer dans la liste sur le message actif, et le prochain appui sur `Tab` en sort directement vers les contrôles d'options ou la poignée de redimensionnement.
  - Déclenchement au clavier par `Entrée` ou `Espace`.
- **Défense en profondeur CSP ([manifest.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/manifest.json))** :
  - Déclaration explicite de `content_security_policy: script-src 'self'; object-src 'none';` verrouillant l'extension contre l'injection d'objets ou de plugins tiers.

### Amélioré
- **Conformité des contrastes WCAG 2.1 AA ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Rehaussement de la variable `--text-muted` en thème sombre de `#8d98a9` à `#9fa8b7`, assurant un ratio de contraste de **4.63:1** sur les fonds de survol (`--card-hover-bg`), satisfaisant pleinement le seuil d'accessibilité minimal (≥ 4.5:1).
- **Accessibilité des lecteurs d'écran & DOM Patching ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Régénération dynamique de l'élément masqué `<span class="visually-hidden">` si un message redevient non lu lors d'une mise à jour in-place, garantissant que l'état non lu est toujours annoncé vocalement.
- **Internationalisation de la page d'options ([options.html](file:///Users/mtfkarukera/Scripts/magic-threads-b/options/options.html))** :
  - Déclaration de l'attribut `lang="fr"` sur la balise `<html>` pour la détection automatique de langue par les technologies d'assistance (critère WCAG 3.1.1).

## [2.5.12] - 2026-09-16

### Corrigé
- **Optimisation de la navigation et élimination des 180 ms de latence ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Correction de la détection `isFolderChange` en comparant les attributs canoniques `{ accountId, path }` de `MailFolder` au lieu d'une comparaison de références d'objets (qui retournait toujours `true`).
  - Suppression des rechargements de dossier redondants et passage immédiat (0 ms) lors de la navigation intra-dossier.
  - Résolution précise de l'onglet 3-pane actif (`activeTab.id`) au lieu d'un ciblage aveugle de `mailTabs[0]`.
  - Protection contre les dates futures dans le calcul de temporisation des messages récents.
  - Nettoyage du cache `tabLastMessageId` sur message orphelin pour permettre le rafraîchissement.
- **Élimination de la duplication du message actif ([glodaApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/glodaApi.js))** :
  - Harmonisation des Message-IDs avec et sans chevrons `<>` et comparaison numérique par identifiant WebExtension (`r.id === messageId`). Le message actuellement sélectionné n'apparaît plus en double exemplaire dans la liste.
- **Restauration de l'expansion du fil par `References` ([glodaApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/glodaApi.js))** :
  - Normalisation des références d'en-tête via `normalizeMessageId` avant interrogation de la base SQLite de Gloda, rétablissant la découverte des messages parents.
- **Fiabilisation de l'UI optimiste ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Conditionnement de l'application immédiate de l'état actif `.current` au mode de navigation intra-onglet (`currentTab`). En mode nouvel onglet (`newTab`), l'onglet d'origine conserve son état actif réel sans désynchronisation.
- **Robustesse du cycle de vie XPCOM & gestion d'erreurs ([glodaApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/glodaApi.js), [magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Implémentation de `onShutdown(isAppShutdown)` dans `convGloda` pour purger les timers XPCOM en attente.
  - Sécurisation de `formatDate` contre les valeurs d'horodatage non finies ou invalides (`NaN`), évitant les interruptions d'affichage.

## [2.5.11] - 2026-09-15

### Ajouté
- **Système d'auto-update autonome ([manifest.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/manifest.json), [updates.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/updates.json))** :
  - Déclaration de la clé `update_url` dans `browser_specific_settings.gecko` pointant vers le manifeste distant sur GitHub.
  - Création du manifeste Gecko `updates.json` avec intégrité cryptographique SHA256 (`update_hash`) et filtrage de compatibilité Thunderbird.
  - Prise en charge des mises à jour automatiques transparentes en tâche de fond par Thunderbird (ou via le bouton *Rechercher des mises à jour*).
- **Outillage de compilation et de release ([build.sh](file:///Users/mtfkarukera/Scripts/magic-threads-b/build.sh), [release.sh](file:///Users/mtfkarukera/Scripts/magic-threads-b/release.sh))** :
  - Calcul et affichage automatique de l'empreinte SHA256 du `.xpi` généré dans `build.sh`.
  - Automatisation dans `release.sh` du contrôle et de la mise à jour synchronisée de `updates.json` lors de chaque cycle de release.
- **Workflow GitHub Actions ([.github/workflows/release.yml](file:///Users/mtfkarukera/Scripts/magic-threads-b/.github/workflows/release.yml))** :
  - Pipeline automatisé déclenché sur push de tag `v*` pour valider le build, vérifier l'intégrité SHA256 et publier l'archive `.xpi` sur GitHub Releases.

## [2.5.10] - 2026-09-14

### Modifié
- **Suppression du plafond `strict_max_version` ([manifest.json](file:///Users/mtfkarukera/Scripts/magic-threads-b/manifest.json))** :
  - Suppression de la contrainte `strict_max_version: "154.*"` dans la configuration Gecko du manifest.
  - Résolution définitive des échecs d'installation et faux positifs d'incompatibilité sur les distributions Linux (Debian, Ubuntu LTS, Fedora, openSUSE) utilisant des paquets Thunderbird ESR spécifiques ou personnalisés.
  - Pérennisation des mises à jour majeures de Thunderbird sans désactivation intempestive de l'extension ni nécessité de livraisons cosmétiques intermédiaires.
  - Conservation exclusive de `strict_min_version: "128.0"` pour garantir les prérequis modernes de l'API (custom elements `about:3pane` et Gloda).

## [2.5.9] - 2026-09-04

### Optimisé
- **Transition ultra-rapide et tolérance de sélection différenciée ([background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Élimination des 10 tentatives de sélection successives (~800 ms de latence) lorsque le message cible se situe dans le même dossier : bascule instantanée (0 ms d'attente) vers le fallback direct si le message est masqué par le filtre rapide.
  - Resserrage de la boucle de retry lors d'un changement réel de dossier (6 tentatives de 30 ms = 180 ms max au lieu de 500 ms) pour une navigation réactive à 60 fps.
  - Temps de transition réduit de ~1 000 ms à ~200 ms lors de la navigation dans les fils filtrés.

## [2.5.8] - 2026-09-04

### Ajouté
- **Fallback d'affichage direct en cas de filtre rapide actif ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js), [background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js))** :
  - Détection automatique lorsqu'un message ciblé dans le fil ne peut pas être sélectionné dans la liste 3-pane en raison d'un filtre rapide actif de l'utilisateur (ex: recherche par expéditeur).
  - Invocation prioritaire de l'API de haut niveau `messagePane.displayMessage(msgURI)` de Thunderbird 128+ avec démasquage inconditionnel du visualiseur natif (`messageBrowser.hidden = false`) et masquage de la multi-sélection.
  - Préservation intégrale du filtre rapide de l'utilisateur sans remise à zéro intempestive ni désynchronisation visuelle.
  - Mise à jour immédiate du panneau Magic Threads pour synchroniser le fil de discussion sans écran noir ni interruption du travail en cours.

## [2.5.6] - 2026-08-19

### Corrigé
- **Éradication du panneau fantôme et nettoyage robuste des marges ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** :
  - Sanctuarisation de `dataset.layoutMode` et utilisation des attributs dédiés `bannerLayout` et `bannerSide` pour le Shadow DOM, éliminant toute collision de métadonnées.
  - Nettoyage inconditionnel et immédiat des marges (`marginLeft`/`marginRight` du `messageBrowser`) et des paddings du `body` dans `hideBanner`. Les e-mails orphelins (sans fil) et les désélections réinitialisent instantanément l'affichage sur 100 % de la largeur sans laisser de couloir blanc vide.

## [2.5.5] - 2026-08-19

### Optimisé
- **Zéro scintillement & DOM Patching in-place ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js))** : Implémentation de la fonction `tryUpdateBannerDOM` effectuant une mise à jour chirurgicale in-place des nœuds DOM du fil sans destruction du Shadow DOM lors de la navigation au sein d'une même conversation. Élimination totale des micro-flashs visuels et préservation des états de scroll.
- **Retour tactile instantané (Optimistic UI)** : Application immédiate de l'état sélectionné (`.current` / `aria-current`) dès l'événement `click`/`keydown` au sein du fil pour une réactivité instantanée à 60 fps.

## [2.5.4] - 2026-08-19

### Corrigé
- **Navigation intra-onglet (onglets de message)** : Remplacement de l'ancienne logique d'ouverture/fermeture d'onglets (`openTab`/`closeTab`) par l'appel direct à la fonction native `contentWin.displayMessage(msgURI)` dans `navigateMessageTab` ([magicThreadsWindowApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/magicThreadsWindowApi.js)). La navigation au clic au sein d'un fil s'effectue désormais instantanément sur place sans duplication ni empilement d'onglets dans la barre supérieure.
- **Routage de navigation (background.js)** : Prise en compte prioritaire du mode `newTab` (configuré ou basculé à la volée via le bouton ⚙️) quel que soit le type d'onglet, avec repli de secours sécurisé en cas d'onglet inaccessible.

## [2.5.3] - 2026-07-31

### Modifié
- **Compatibilité Thunderbird 153+** : Relevé de `strict_max_version` de `152.*` à `154.*` dans `manifest.json` suite à la sortie de Thunderbird 153 (résolution du blocage d'installation sur Thunderbird 153.0.1).

## [2.5.2] - 2026-06-27

### Corrigé
- **Sélection intra-dossier robuste (background.js)** : Application systématique du délai de sécurité de 250 ms et de la boucle de retry de sélection pour les e-mails envoyés récents, y compris lorsque la navigation s'effectue au sein du même dossier (ex : clics successifs dans "Messages envoyés"), résolvant définitivement les cas de page blanche lors du premier clic.

### Modifié
- **Documentation** : Mise à jour de `README.md` (fonctionnalité de dédoublonnage intelligent) et de `ARCHITECTURE.md` (section Résilience de la sélection, dédoublonnage Gmail, correction des diagrammes Mermaid).
- **Dépôt** : Retrait de `JUSTIFICATION_ATN.md` du suivi Git (fichier conservé localement, ajouté au `.gitignore`).

## [2.5.1] - 2026-06-27

### Corrigé
- **Robustesse & Dédoublonnage Gmail** :
  - Dédoublonnage robuste : normalisation de la détection du dossier virtuel *Tous les messages* (Gmail All Mail) indépendamment de la casse, avec support étendu de plus de 20 langues (dont l'espagnol, l'allemand, l'italien, etc.) et traitement correct des paramètres de requête et slashs terminaux dans [glodaApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/glodaApi.js).
  - Préservation du snippet : fiabilisation de la logique de fusion de messages de [glodaApi.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/experiment-api/glodaApi.js) pour conserver le snippet indexé de l'email quelle que soit la copie analysée.
  - Sélection résiliente : implémentation d'une boucle de retry avec tolérance temporelle (jusqu'à 10 essais sur 500 ms) dans [background.js](file:///Users/mtfkarukera/Scripts/magic-threads-b/background/background.js) pour garantir la sélection effective du message après changement de dossier dans la vue 3-pane.
- **Accessibilité & Contraste WCAG AA** :
  - Rehausse du contraste de la couleur du dossier *Envoyé* (`--sent-text`) en mode clair (de `#2f855a` à `#276f4a` sur fond `#f0fff4`, atteignant un contraste conforme de 6,1:1).
  - Rehausse du contraste du texte secondaire (`--text-muted`) en mode sombre (de `#8a93a3` à `#8d98a9` sur fond `#282c34`, atteignant un contraste conforme de 4,7:1).
  - Rétablissement de la continuité de navigation au clavier : le message courant est désormais focusable (`tabIndex="0"`) et déclaré comme un bouton inactif (`role="button"`, `aria-disabled="true"`), supprimant la rupture de tabulation au sein de la liste.
  - Amélioration des options : ajout d'associations explicites `<label for="...">` pour tous les boutons radio de la page de préférences.
  - Sémantique du tri : association de la description globale de tri au groupe d'options (`aria-describedby` sur le `<fieldset>` parent).
  - Retour vocal sur l'en-tête du fil : ajout d'une zone `aria-live="polite"` sur l'indicateur de mode et liaison via `aria-describedby` sur le bouton de configuration ⚙️.
  - Ajout de la liaison `aria-controls` reliant le bouton de repli (▼) à la liste de discussion.

## [2.5.0] - 2026-06-27

### Ajouté
- **Accessibilité & Sémantique** :
  - Rehausse du contraste du badge Archive en mode clair (valeur `#8f5700` sur fond `#fefcbf` conforme WCAG AA à 5,1:1).
  - Ajout des rôles structurels de titre `role="heading"` et `aria-level="2"` au titre du fil de discussion.
  - Ajout d'attributs `aria-label` descriptifs sur les boutons emoji d'en-tête (Configuration et Réduction).
  - Intégration des attributs de séparation ARIA (`role="separator"`, `aria-orientation`, `aria-valuemin`, `aria-valuemax` et `aria-valuenow` dynamique) sur la poignée de redimensionnement pour l'accessibilité au clavier.
  - Liaison des boutons radio de configuration à leurs descriptions textuelles respectives via `aria-describedby` dans la page d'options.

### Corrigé
- **Discussions groupées (vue 3-pane)** : Élargissement de l'écouteur `messageDisplay.onMessageDisplayed` à tous les onglets pour résoudre l'absence d'affichage du panneau lors de l'expansion d'une discussion groupée dans la vue principale.
- **Robustesse & Dédoublonnage Gmail** :
  - Implémentation du dédoublonnage intelligent dans `glodaApi.js` : normalisation des Message-IDs (chevrons et espaces) et filtrage prioritaire des dossiers Gmail (les dossiers spécifiques comme *Envoyés* ou *Boîte de réception* priment sur le dossier virtuel global *Tous les messages*).
  - Protection contre la faille d'injection de sélecteurs CSS dans `options.js` par validation des préférences par rapport à une liste blanche (`ALLOWED_VALUES`).
  - Résolution de la race condition inter-dossiers (page blanche sous Linux ESR) : le délai de sécurité de 250 ms n'est désormais appliqué qu'aux e-mails envoyés de moins de 5 minutes.

## [2.4.1] - 2026-06-22

### Modifié
- **Compatibilité Thunderbird 152** : Relevé de `strict_max_version` de `151.*` à `152.*` dans `manifest.json` suite à la sortie de Thunderbird 152.

## [2.4.0] - 2026-06-13

Phase 4 du [plan d'action](PLAN_ACTION.md) (pérennité & publication). **Aucun changement de comportement utilisateur** : refactoring interne, outillage, documentation et préparation de soumission.

### Ajouté
- **Conception de l'après-Gloda** (`CONCEPTION_POST-GLODA.md`) : résolveur de fil à trois étages derrière `threadResolver.js` (Gloda → Experiment API sans Gloda via `nsIMsgThread`/`References` → filet 100 % WebExtension prêt MV3). Module de référence non câblé `background/threadResolverFallback.js`. Veille Panorama : pas de retrait imminent de Gloda.
- **Justification ATN** (`JUSTIFICATION_ATN.md`) : argumentaire des deux Experiment APIs pour le relecteur Mozilla (pourquoi elles ne sont pas remplaçables par le SDK standard), avec résumé anglais prêt à coller.
- **Veille de compatibilité** (`VEILLE_COMPATIBILITE.md`) : checklist par beta/ESR (points d'appui DOM, Gloda, 3 modes), anticipation MV3.
- **Config ESLint « flat »** (`eslint.config.js`) + `package.json` de dev (outillage uniquement, exclu du XPI) : prêt pour ESLint 9, coexiste avec `.eslintrc.json`.

### Modifié
- **Refactoring de `magicThreadsWindowApi.js`** : feuilles de style hissées en constantes de module (`SHARED_CSS`/`BOTTOM_CSS`/`SIDEBAR_CSS`), construction d'un item de fil factorisée en `buildThreadItem()`, magic numbers nommés (`SIDEBAR_DEFAULT_WIDTH`, `BOTTOM_DEFAULT_HEIGHT`, `PANEL_Z_INDEX`). Lisibilité accrue, risque de récidive du bug de portée réduit.
- **`build.sh`** : extraction de version robuste (parsing JSON via node, repli grep/sed ne confondant plus `version` et `manifest_version`).
- **Documentation alignée sur le code** : `ARCHITECTURE.md` (Gloda `getMessageCollectionForHeaders` au lieu de `GlodaMsgSearcher`, deux écouteurs réels, trois chemins de navigation, retrait de l'option « gauche » 3-pane), `AGENTS.md` (`onMessagesDisplayOff` inexistant corrigé), `CHANGELOG` (« beside » corrigé).

## [2.3.0] - 2026-06-13

Accessibilité et i18n issus de la phase 3 du [plan d'action](PLAN_ACTION.md).

### Ajouté
- **Navigation clavier du panneau** : les messages du fil sont focusables (Tab) et activables à Entrée/Espace (`role="list"`/`listitem`/`button`, `aria-current` sur le message affiché), anneau de focus visible (`:focus-visible`) sur les items, les boutons d'en-tête et la poignée — qui se pilote désormais aussi aux flèches du clavier (`role="separator"`, pas de 16 px).
- **Avertissement Gloda** : si la recherche globale est désactivée dans Thunderbird, la page d'options affiche un bandeau d'alerte (`role="alert"`, nouvelle fonction `convGloda.isGlodaAvailable`) au lieu de laisser l'extension silencieusement inerte.
- **État « non lu » accessible** : libellé annoncé aux lecteurs d'écran (clé i18n `unreadLabel`, 7 locales) en complément du point rouge ; `aria-expanded` sur le bouton réduire/déplier.

### Corrigé
- **Contrastes WCAG AA** : palette du panneau adossée aux variables de thème Thunderbird (`--layout-*`, `--color-accent-primary`) avec fallbacks relevés à ≥ 4,5:1 (`--text-muted` : `#5a6675` clair / `#8a93a3` sombre).
- **Traductions** : es/pt « anticroonológico » → « anticronológico », « Archivos »/« Arquivos » (faux-sens) → « Archivados »/« Arquivadas » ; vi : « luồng » unifié en « chuỗi », « thẻ gốc mới » reformulé ; libellés de secours (`DEFAULT_LABELS`) passés en anglais.
- **Page d'options** : groupes de radios en `<fieldset>`/`<legend>`, confirmation d'enregistrement annoncée (`role="status"`), couleurs codées en dur remplacées par les couleurs système (lisible en thème sombre).

### Modifié
- **Manifest** : déclaration `data_collection_permissions: ["none"]` (aucune collecte de données) requise par les linters récents.

## [2.2.2] - 2026-06-13

### Corrigé
- **Compteur de fil dépendant du point d'entrée** : les en-têtes `References` ne pointant que vers les ancêtres, la réunification 2.2.1 pouvait rester partielle selon le message cliqué (17 vs 63 sur le même fil, typiquement depuis un transfert dans Envoyés). Le fil local `nsIMsgThread` est désormais absorbé pour **chaque** message ramené — et non plus seulement pour le message cliqué — ce qui relie les branches dans les deux sens (ancêtres ET descendants). Passes d'expansion portées de 3 à 4.

## [2.2.1] - 2026-06-13

### Corrigé
- **Fil incomplet (conversations Gloda fragmentées)** : Gloda affecte la conversation à l'indexation et ne fusionne jamais rétroactivement — une même chaîne de réponses pouvait être éclatée en plusieurs conversations (indexation dans le désordre, reconstruction d'index), et le panneau n'affichait alors qu'un fragment variant selon le message cliqué (constaté en recette : 2/5/10/14 pour un fil de ~50). Le résolveur réunit désormais la conversation Gloda du message, le fil local du dossier (`nsIMsgThread`, soit exactement ce que la liste de messages affiche) et les conversations sœurs retrouvées en suivant les en-têtes `References` (requêtes Gloda `headerMessageID`), avec dédoublonnage par `Message-ID`. Expansion bornée (3 passes, 100 identifiants par requête, 500 messages max) pour préserver la réactivité.

## [2.2.0] - 2026-06-12

Durcissement sécurité et nettoyages issus de la phase 2 du [plan d'action](PLAN_ACTION.md).

### Sécurité
- **Schémas Experiment strictement typés** : `showBanner` reçoit désormais des structures validées par le schéma WebExtension (tableau de messages à propriétés typées, objet de libellés à clés énumérées, `additionalProperties: false`, `enum` sur les modes et positions) au lieu de chaînes JSON opaques (`JSON.parse` supprimé du contexte chrome). Défense en profondeur à la frontière privilégiée.

### Corrigé
- **Nettoyage à la désactivation** : `onShutdown` couvre désormais toutes les fenêtres, y compris les fenêtres message autonomes (`mail:messageWindow`), et restaure `position` sur le `messagePane` (style résiduel).
- **Changement de position du panneau en onglet message** : le panneau latéral est recréé du bon côté si la préférence change pendant que l'onglet est ouvert (avant : panneau d'un côté, marge de l'autre).
- **Navigation en onglet message** : le nouvel onglet est ouvert avant la fermeture de l'ancien — plus de perte d'onglet si l'ouverture échoue.
- **Message sans date** : classé en fin de fil (epoch) au lieu de prendre la première place avec la date courante.

### Modifié
- **Redimensionnement en Pointer Events** avec capture (`setPointerCapture`) : plus de listeners orphelins sur le document si le panneau est reconstruit pendant un glisser, relâchement hors fenêtre géré, support tactile (`touch-action: none`).
- **Option « panneau à gauche » en vue principale définitivement retirée** : la valeur stockée `left` est migrée vers `right` au démarrage (fin du remap silencieux qui rendait la page d'options mensongère), code mort et clés i18n `optMainViewLeft*` supprimés des 7 locales.
- **Logs** : suppression des `console.log` de routine ; les `warn`/`error` conservés sont en anglais.
- **Qualité** : flag pièce jointe via `Ci.nsMsgMessageFlags.Attachment` (au lieu de `0x10000000` en dur), bornes de redimensionnement en constantes nommées, snippet à 700 caractères pleins (off-by-one).

## [2.1.2] - 2026-06-12

Correctifs issus de la phase 1 du [plan d'action](PLAN_ACTION.md) (audit du 12 juin 2026).

### Corrigé
- **Poignée de redimensionnement absente en sidebar gauche** : la variable `pendingResizeHandle` était déclarée dans un bloc `if` et hors de portée au moment de l'insertion dans le Shadow DOM — la poignée n'était jamais ajoutée.
- **Conditions de course à l'affichage du fil** : le compteur de requêtes, global, est remplacé par un compteur **par onglet** ; les requêtes en vol sont invalidées lors du masquage du panneau (désélection, multi-sélection) ; plus aucun `await` entre le contrôle de fraîcheur et l'affichage (préférences chargées en parallèle de la requête Gloda via `Promise.all`).
- **Requête Gloda de conversation sans timeout** : `getConversationMessages` bénéficie du même délai maximal (10 s) que la requête initiale ; le timer est annulé en cas d'exception synchrone de Gloda.

### Sécurité
- Suppression du log de l'URI complète du message lors de la navigation (fuite de métadonnées dans la console globale).

### Qualité
- Lint ESLint au vert (0 erreur, 0 avertissement) : suppression des commentaires `/* global */` redondants, configuration dédiée pour `experiment-api/` (contexte chrome : `sourceType: script`, pas de `setTimeout`/`clearTimeout` globaux) ; correction d'une indentation trompeuse dans le handler de redimensionnement.

### Modifié
- **ID de l'extension** : `magicthreads-b@xulforum.org` → `magic-threads@mtfkarukera.net` (domaine `xulforum.org` non possédé ; l'ID est définitif après publication sur ATN). Thunderbird traitera cette version comme une nouvelle extension : désinstaller l'ancienne, les préférences repartent aux valeurs par défaut.
- **`strict_max_version: "151.*"`** ajouté au manifest : exigé par le validateur ATN pour les extensions utilisant des Experiment APIs. À relever à chaque version de Thunderbird validée (testé sur 140 ESR et 151).

### Ajouté
- **Icône de l'extension** (16/32/48/64/128 px, dossier `icons/`), déclarée dans le manifest — affichée dans le gestionnaire de modules et sur la fiche ATN.
- **LICENSE incluse dans le XPI** (exigence de distribution MPL-2.0 relevée par l'audit).

## [2.1.1] - 2026-06-12

### Corrigé
- **Nettoyage au déchargement de l'extension** : `cleanupSidebar3PaneContainer` était inaccessible depuis `onShutdown()` (portée limitée à `getAPI()`), empêchant la restauration des marges du `messageBrowser` à la désactivation/désinstallation. La fonction est déplacée au niveau du module.

### Modifié
- **Logs de démarrage** : la version affichée est lue dynamiquement depuis le manifest au lieu d'être codée en dur.

## [2.1.0] - 2026-06-12

### Ajouté
- **Internationalisation (i18n)** : support de 7 langues (fr, en, de, ja, es, pt, vi)
- **Fichiers de structure projet** : LICENSE, README, CHANGELOG, AGENTS.md, ARCHITECTURE.md, build.sh, .gitignore, .eslintrc.json
- **Position configurable en 3-pane** : choix entre panneau inférieur (bas) et panneau latéral (côté)
- **Poignée horizontale** pour redimensionner le panneau sidebar

## [2.0.0] - 2026-06-11

### Ajouté
- **Panneau bottom** dans la vue 3-pane : affichage du fil de discussion sous le message
- **Sidebar** en onglet message : affichage latéral du fil dans les onglets de message
- **Gloda thread retrieval** : récupération des fils de discussion via l'API Gloda (Experiment API XPCOM)
- **Shadow DOM** : isolation CSS complète du panneau injecté
- **Mode sombre** : adaptation automatique au thème de Thunderbird
- **Poignée de redimensionnement** : redimensionnement vertical du panneau bottom
- **Indicateur de pièces jointes** : icône 📎 pour les messages avec pièces jointes
- **Navigation intra-onglet** : clic sur un message du fil ouvre le message dans le même onglet
- **Métadonnées affichées** : expéditeur, date, snippet, dossier, pièces jointes
- **Page d'options** : configuration du mode de navigation et de la position du panneau
