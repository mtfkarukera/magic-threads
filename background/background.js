/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { ThreadResolver } from "./threadResolver.js";
import { ManualLinksManager, normalizeMessageId } from "./manualLinksManager.js";

// État de l'association manuelle en cours (mode staging)
let pendingStagingState = null;

// ---- Gestionnaire d'état du bouton d'action message_display_action ----
async function updateActionState(isStaging, count = 1) {
  try {
    if (typeof browser.messageDisplayAction === "undefined") return;

    if (isStaging) {
      let badgeText = count > 1 ? String(count) : "🔗";
      await browser.messageDisplayAction.setBadgeText({ text: badgeText });
      await browser.messageDisplayAction.setBadgeBackgroundColor({ color: "#e65100" });
      let stagingTitle = browser.i18n.getMessage("messageDisplayActionStagingTooltip") ||
        "Mode liaison actif : sélectionnez un fil cible ou cliquez pour annuler";
      await browser.messageDisplayAction.setTitle({ title: stagingTitle });
    } else {
      await browser.messageDisplayAction.setBadgeText({ text: "" });
      let defaultTitle = browser.i18n.getMessage("messageDisplayActionTitle") || "Magic Threads";
      await browser.messageDisplayAction.setTitle({ title: defaultTitle });
      if (typeof browser.messageDisplayAction.setLabel === "function") {
        let defaultLabel = browser.i18n.getMessage("messageDisplayActionLabel") || "Fil";
        await browser.messageDisplayAction.setLabel({ label: defaultLabel });
      }
    }
  } catch (e) {
    // Les onglets autonomes ou fenêtres spécifiques peuvent lever si non supporté
  }
}

// Initialisation au chargement
updateActionState(false);

// Écouteur de clic sur le bouton de barre d'action du message
if (browser.messageDisplayAction?.onClicked) {
  browser.messageDisplayAction.onClicked.addListener(async (tab) => {
    try {
      if (pendingStagingState) {
        // Clic en mode staging = annulation immédiate du mode liaison
        pendingStagingState = null;
        await updateActionState(false);

        // Rafraîchir le panneau pour retirer la bannière ambre
        let targetMsgId = tabLastMessageId.get(tab.id);
        if (targetMsgId) {
          let targetMsg = await browser.messages.get(targetMsgId).catch(() => null);
          if (targetMsg) {
            tabLastMessageId.delete(tab.id);
            await showThreadForMessage(tab, targetMsg);
          }
        }
      } else {
        // En mode normal : rafraîchir / forcer l'affichage du fil du message actif
        let targetMsgId = tabLastMessageId.get(tab.id);
        if (!targetMsgId && tab?.id) {
          let selection = await browser.mailTabs.getSelectedMessages(tab.id).catch(() => null);
          if (selection?.messages?.length > 0) {
            targetMsgId = selection.messages[0].id;
          }
        }
        if (targetMsgId) {
          let targetMsg = await browser.messages.get(targetMsgId).catch(() => null);
          if (targetMsg) {
            tabLastMessageId.delete(tab.id);
            await showThreadForMessage(tab, targetMsg);
          }
        }
      }
    } catch (e) {
      console.error("Magic Threads: Erreur lors du clic sur messageDisplayAction :", e);
    }
  });
}

// ---- Préférences utilisateur ----
const storage = browser.storage.sync || browser.storage.local;

async function getNavigationMode() {
  try {
    let prefs = await storage.get({ navigationMode: "currentTab" });
    return prefs.navigationMode;
  } catch (e) {
    return "currentTab";
  }
}

async function getSidebarPosition() {
  try {
    let prefs = await storage.get({ sidebarPosition: "right" });
    return prefs.sidebarPosition;
  } catch (e) {
    return "right";
  }
}

async function getMainViewPosition() {
  try {
    let prefs = await storage.get({ mainViewPosition: "bottom" });
    return prefs.mainViewPosition;
  } catch (e) {
    return "bottom";
  }
}

// Migration (v2.2.0) : la position « left » en vue principale a été retirée.
// La valeur stockée est convertie une fois pour toutes — fin du remap silencieux.
const prefsMigrated = (async () => {
  try {
    let prefs = await storage.get({ mainViewPosition: "bottom" });
    if (prefs.mainViewPosition === "left") {
      await storage.set({ mainViewPosition: "right" });
    }
  } catch (e) {
    // storage indisponible : rien à migrer
  }
})();

async function getThreadOrder() {
  try {
    let prefs = await storage.get({ threadOrder: "antichronological" });
    return prefs.threadOrder;
  } catch (e) {
    return "antichronological";
  }
}

// ---- Chaînes i18n pour l'Experiment API ----
function getLabels(count) {
  const keys = [
    "panelTitle",
    "modeCurrentTab", "modeNewTab",
    "tooltipCurrentTab", "tooltipNewTab",
    "tooltipCollapseExpand",
    "tooltipResize", "tooltipAttachment",
    "folderInbox", "folderSent", "folderArchive",
    "folderDrafts", "folderTrash",
    "unknownAuthor", "unreadLabel",
    "stagingBannerTitle", "stagingBannerPromptSingle", "stagingBannerPromptThread",
    "stagingSourceLabel", "stagingOptionMergeThreads", "stagingOptionSingleMsg",
    "btnConfirmLink", "btnCancelLink", "badgeManualLink", "btnDetachLink",
    "optManualLinksDeletedFeedback", "messageRoleDescription"
  ];
  let labels = {};
  for (let key of keys) {
    let msg;
    if (key === "panelTitle" && typeof count !== "undefined") {
      msg = browser.i18n.getMessage(key, [String(count)]);
    } else {
      msg = browser.i18n.getMessage(key);
    }
    if (msg) {
      labels[key] = msg;
    }
    // Si getMessage retourne "", on n'ajoute pas la clé,
    // ce qui permet au DEFAULT_LABELS de l'Experiment API de prendre le relais.
  }
  return labels;
}

// ---- Logique commune d'affichage du fil ----
// Compteur de requêtes PAR ONGLET : une requête n'est invalidée que par une
// requête plus récente (ou un masquage) concernant le même onglet.
const tabRequestIds = new Map();
const tabLastMessageId = new Map();
// Minuteries de temporisation (debounce) par onglet pour filtrer les défilements clavier rapides
const tabSelectionDebounceTimers = new Map();
const SELECTION_DEBOUNCE_DELAY_MS = 120;

function nextRequestId(tabId) {
  const id = (tabRequestIds.get(tabId) || 0) + 1;
  tabRequestIds.set(tabId, id);
  return id;
}

// Invalide les requêtes en vol pour un onglet (appelé avant tout masquage).
function invalidateRequests(tabId) {
  nextRequestId(tabId);
}

// Éviter que les Maps ne grossissent indéfiniment et nettoyer l'état de staging orphelin
browser.tabs.onRemoved.addListener((tabId) => {
  tabRequestIds.delete(tabId);
  tabLastMessageId.delete(tabId);
  const debounceTimer = tabSelectionDebounceTimers.get(tabId);
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    tabSelectionDebounceTimers.delete(tabId);
  }
  if (pendingStagingState && pendingStagingState.sourceTabId === tabId) {
    pendingStagingState = null;
    updateActionState(false).catch(() => {});
  }
});

async function showThreadForMessage(tab, message) {
  // Éviter les requêtes redondantes pour le même message
  if (tabLastMessageId.get(tab.id) === message.id) {
    return;
  }
  tabLastMessageId.set(tab.id, message.id);

  // S'assurer que la migration des préférences est terminée avant toute lecture
  // (le schéma de showBanner n'accepte plus la valeur héritée "left").
  await prefsMigrated;
  const requestId = nextRequestId(tab.id);

  // Requête Gloda et lecture des préférences en parallèle :
  // plus aucun await entre le contrôle de fraîcheur et showBanner.
  let [threadData, order, navMode, sidebarPos, mainViewPos] = await Promise.all([
    ThreadResolver.getThreadMessages(message.id),
    getThreadOrder(),
    getNavigationMode(),
    getSidebarPosition(),
    getMainViewPosition()
  ]);

  // Vérifier que la requête est toujours d'actualité pour CET onglet
  // (pas de clic rapide ni de masquage entre-temps)
  if (requestId !== tabRequestIds.get(tab.id)) {
    return;
  }

  // Vérification de la validité temporelle du mode staging (TTL 10 min)
  const STAGING_TTL_MS = 10 * 60 * 1000;
  if (pendingStagingState && pendingStagingState.createdAt && (Date.now() - pendingStagingState.createdAt > STAGING_TTL_MS)) {
    pendingStagingState = null;
    updateActionState(false).catch(() => {});
  }

  // Vérifier le cloisonnement par compte : le staging n'est actif que sur le même compte email
  let isSameAccount = !pendingStagingState || !pendingStagingState.sourceAccountId ||
                      !message.folder || !message.folder.accountId ||
                      message.folder.accountId === pendingStagingState.sourceAccountId;

  // Déterminer si le message en cours d'affichage est la source de la liaison en cours
  let isCurrentSource = pendingStagingState && (
    (pendingStagingState.sourceMsgId && message.id === pendingStagingState.sourceMsgId) ||
    (message.headerMessageId && pendingStagingState.sourceHeaderId &&
      normalizeMessageId(message.headerMessageId) === normalizeMessageId(pendingStagingState.sourceHeaderId))
  );

  // La bannière de staging n'est active que sur un message de destination différent de la source et sur le même compte
  let stagingPayload = (pendingStagingState && !isCurrentSource && isSameAccount) ? {
    sourceHeaderId: pendingStagingState.sourceHeaderId,
    sourceSubject: pendingStagingState.sourceSubject,
    sourceAuthor: pendingStagingState.sourceAuthor,
    sourceCount: pendingStagingState.sourceCount,
    isSourceInThread: pendingStagingState.isSourceInThread,
    sourceThreadCount: pendingStagingState.sourceThreadCount
  } : null;

  // Message orphelin → masquer (sauf si mode association de fil en cours vers une destination)
  if (!threadData || threadData.length <= 1) {
    if (!stagingPayload) {
      tabLastMessageId.delete(tab.id);
      await browser.magicThreadsWindow.hideBanner(tab.id).catch(() => {});
      return;
    }

    // En mode association actif sur message unique : garantir un tableau non vide pour afficher la bannière
    if (!threadData || threadData.length === 0) {
      threadData = [{
        id: message.id,
        headerMessageId: message.headerMessageId || message.messageId,
        author: message.author,
        date: new Date(message.date).getTime(),
        folder: message.folder ? {
          accountId: message.folder.accountId,
          path: message.folder.path,
          type: message.folder.type
        } : { accountId: "", path: "?", type: "" },
        snippet: "...",
        isRead: message.read,
        hasAttachments: false,
        tags: []
      }];
    }
  }

  // Trier les messages selon l'ordre défini dans les préférences
  if (order === "antichronological") {
    threadData.sort((a, b) => b.date - a.date);
  } else {
    threadData.sort((a, b) => a.date - b.date);
  }

  let labels = getLabels(threadData.length);

  await browser.magicThreadsWindow.showBanner(
    tab.id,
    threadData,
    message.id,
    navMode,
    sidebarPos,
    mainViewPos,
    labels,
    stagingPayload
  );
}

// ---- Écouteur 3-pane : changement de sélection de messages (avec debounce clavier) ----
browser.mailTabs.onSelectedMessagesChanged.addListener(async (tab, messageList) => {
  try {
    // Annuler tout debounce précédent sur cet onglet
    const existingTimer = tabSelectionDebounceTimers.get(tab.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      tabSelectionDebounceTimers.delete(tab.id);
    }

    if (!messageList || !messageList.messages || messageList.messages.length === 0) {
      // Invalider les requêtes en vol : sinon un fil parti avant la
      // désélection pourrait réafficher le panneau après le masquage.
      invalidateRequests(tab.id);
      tabLastMessageId.delete(tab.id);
      await browser.magicThreadsWindow.hideBanner(tab.id).catch(() => {});
      return;
    }
    if (messageList.messages.length > 1) {
      invalidateRequests(tab.id);
      tabLastMessageId.delete(tab.id);
      await browser.magicThreadsWindow.hideBanner(tab.id).catch(() => {});
      return;
    }

    // Invalider immédiatement toute requête en vol précédente avant la fenêtre de debounce
    invalidateRequests(tab.id);

    // Temporisation (debounce) pour filtrer les défilements clavier rapides
    const targetMsg = messageList.messages[0];
    const timer = setTimeout(async () => {
      tabSelectionDebounceTimers.delete(tab.id);
      try {
        await showThreadForMessage(tab, targetMsg);
      } catch (e) {
        console.error("Magic Threads: error in showThreadForMessage (debounced):", e);
      }
    }, SELECTION_DEBOUNCE_DELAY_MS);
    tabSelectionDebounceTimers.set(tab.id, timer);
  } catch (e) {
    console.error("Magic Threads: error in onSelectedMessagesChanged:", e);
  }
});

// ---- Écouteur de modifications du stockage (Options & Liaisons manuelles) ----
browser.storage.onChanged.addListener(async (changes) => {
  try {
    const watchedKeys = [
      "navigationMode",
      "sidebarPosition",
      "mainViewPosition",
      "threadOrder",
      "manualThreadLinks"
    ];
    const hasWatchedKey = watchedKeys.some(k => k in changes);
    if (!hasWatchedKey) {
      return;
    }

    // Réactualiser tous les onglets actifs affichant actuellement un fil
    for (const [tabId, msgId] of Array.from(tabLastMessageId.entries())) {
      const tab = await browser.tabs.get(tabId).catch(() => null);
      if (!tab || tabLastMessageId.get(tabId) !== msgId) continue;
      const msg = await browser.messages.get(msgId).catch(() => null);
      if (msg && tabLastMessageId.get(tabId) === msgId) {
        tabLastMessageId.delete(tabId);
        await showThreadForMessage(tab, msg);
      }
    }
  } catch (e) {
    console.error("Magic Threads: error in storage.onChanged handler:", e);
  }
});

// ---- Écouteur onglet message : message affiché dans un onglet dédié ----
browser.messageDisplay.onMessageDisplayed.addListener(async (tab, message) => {
  try {
    await showThreadForMessage(tab, message);
  } catch (e) {
    console.error("Magic Threads: error in onMessageDisplayed:", e);
  }
});

// ---- Écouteur de clics sur les éléments du fil ----
browser.magicThreadsWindow.onBannerItemClicked.addListener(async (messageId, mode) => {
  try {
    await handleOpenMessage(messageId, mode);
  } catch (e) {
    console.error("Magic Threads: navigation error:", e);
  }
});

// ---- Écouteur de bascule du mode de navigation ----
browser.magicThreadsWindow.onNavigationModeChanged.addListener(async (newMode) => {
  try {
    await storage.set({ navigationMode: newMode });
  } catch (e) {
    console.error("Magic Threads: error updating navigationMode:", e);
  }
});

// ---- Menus contextuels pour la gestion des liaisons de fils ----
try {
  browser.menus.create({
    id: "magic-threads-merge-selected",
    title: browser.i18n.getMessage("menuMergeSelectedMessages", ["2"]) || "🔗 Fusionner les messages sélectionnés",
    contexts: ["message_list"],
    visible: false
  });

  browser.menus.create({
    id: "magic-threads-link-to-thread",
    title: browser.i18n.getMessage("menuLinkToThread") || "Rattacher à un fil de discussion...",
    contexts: ["message_list"]
  });
} catch (e) {
  // Ignorer si les menus existent déjà lors d'un rechargement
}

// Mise à jour dynamique des libellés et de la visibilité des menus selon la sélection
if (browser.menus?.onShown) {
  browser.menus.onShown.addListener(async (info, tab) => {
    try {
      let count = info.selectedMessages?.messages?.length;
      if (typeof count === "undefined" && tab?.id) {
        let sel = await browser.mailTabs.getSelectedMessages(tab.id).catch(() => null);
        count = sel?.messages?.length;
      }
      count = count || 1;

      if (count > 1) {
        let mergeTitle = browser.i18n.getMessage("menuMergeSelectedMessages", [String(count)]) ||
          `🔗 Fusionner les messages sélectionnés (${count})`;
        let linkTitle = browser.i18n.getMessage("menuLinkSelectedToThread", [String(count)]) ||
          `🎯 Rattacher cette sélection (${count} messages) à un autre fil...`;

        await browser.menus.update("magic-threads-merge-selected", {
          visible: true,
          title: mergeTitle
        });
        await browser.menus.update("magic-threads-link-to-thread", {
          title: linkTitle
        });
      } else {
        let singleLinkTitle = browser.i18n.getMessage("menuLinkToThread") || "Rattacher à un fil de discussion...";
        await browser.menus.update("magic-threads-merge-selected", {
          visible: false
        });
        await browser.menus.update("magic-threads-link-to-thread", {
          title: singleLinkTitle
        });
      }
      await browser.menus.refresh();
    } catch (e) {
      // Ignorer si le rafraîchissement menus échoue
    }
  });
}

browser.menus.onClicked.addListener(async (info, tab) => {
  let selectedMessages = [];
  if (info.selectedMessages?.messages?.length > 0) {
    selectedMessages = info.selectedMessages.messages;
  } else if (tab?.id) {
    let selection = await browser.mailTabs.getSelectedMessages(tab.id).catch(() => null);
    if (selection?.messages?.length > 0) {
      selectedMessages = selection.messages;
    }
  }
  if (selectedMessages.length === 0) return;

  if (info.menuItemId === "magic-threads-merge-selected") {
    // Intention 1 : Fusion directe immédiate des messages sélectionnés dans un cluster
    try {
      let firstAccount = selectedMessages[0]?.folder?.accountId;
      let isSameAccount = selectedMessages.every(m => !m.folder?.accountId || !firstAccount || m.folder.accountId === firstAccount);
      if (!isSameAccount) {
        console.warn("Magic Threads: Refus de fusion directe - les messages sélectionnés appartiennent à des comptes différents.");
        return;
      }

      await ManualLinksManager.addMultiMessageCluster(selectedMessages, "entire_thread");
      console.log("Magic Threads: Cluster direct créé pour", selectedMessages.length, "messages.");

      if (tab?.id) {
        tabLastMessageId.delete(tab.id);
        await showThreadForMessage(tab, selectedMessages[0]);
      }
    } catch (e) {
      console.error("Magic Threads: Erreur lors de la fusion directe des messages :", e);
    }
    return;
  }

  if (info.menuItemId === "magic-threads-link-to-thread") {
    // Intention 2 : Mise en attente (staging) pour rattachement à un autre fil distant
    try {
      let primaryMsg = selectedMessages[0];
      let firstAccountId = primaryMsg.folder?.accountId;
      let isSameAccount = selectedMessages.every(
        m => !firstAccountId || !m.folder?.accountId || m.folder.accountId === firstAccountId
      );
      if (!isSameAccount) {
        console.warn("Magic Threads: Mise en attente inter-comptes refusée pour des raisons de sécurité.");
        return;
      }

      let fullMsg = await browser.messages.get(primaryMsg.id).catch(() => primaryMsg);
      let headerId = normalizeMessageId(fullMsg.headerMessageId || fullMsg.messageId || primaryMsg.headerMessageId || primaryMsg.messageId);

      let sourceThread = await ThreadResolver.getThreadMessages(primaryMsg.id).catch(() => []);
      let hasThread = Array.isArray(sourceThread) && sourceThread.length > 1;

      let allSourceHeaders = new Set();
      let allSourceAnchors = new Set();
      if (hasThread) {
        for (let m of sourceThread) {
          let h = normalizeMessageId(m.headerMessageId);
          if (h) allSourceHeaders.add(h);
          if (typeof m.id === "number" && m.id > 0) allSourceAnchors.add(m.id);
        }
      }
      for (let m of selectedMessages) {
        let h = normalizeMessageId(m.headerMessageId || m.messageId);
        if (h) allSourceHeaders.add(h);
        if (typeof m.id === "number" && m.id > 0) allSourceAnchors.add(m.id);
      }
      if (headerId) allSourceHeaders.add(headerId);
      if (typeof primaryMsg.id === "number" && primaryMsg.id > 0) allSourceAnchors.add(primaryMsg.id);

      pendingStagingState = {
        sourceTabId: tab?.id,
        sourceAccountId: primaryMsg.folder?.accountId || fullMsg.folder?.accountId || "",
        sourceMsgId: primaryMsg.id,
        sourceHeaderId: headerId,
        sourceSubject: fullMsg.subject || primaryMsg.subject || "",
        sourceAuthor: fullMsg.author || primaryMsg.author || "",
        sourceCount: selectedMessages.length,
        isSourceInThread: hasThread,
        sourceThreadCount: hasThread ? sourceThread.length : selectedMessages.length,
        sourceThreadHeaderIds: Array.from(allSourceHeaders),
        sourceThreadAnchorIds: Array.from(allSourceAnchors),
        createdAt: Date.now()
      };

      await updateActionState(true, selectedMessages.length);
      console.log("Magic Threads: mode liaison activé pour", selectedMessages.length, "message(s).");
    } catch (e) {
      console.error("Magic Threads: Erreur lors de l'activation du mode liaison :", e);
    }
  }
});

// ---- Écouteurs pour les événements d'association manuelle ----
browser.magicThreadsWindow.onConfirmManualLink.addListener(async (scope, targetContext) => {
  try {
    if (!pendingStagingState) return;

    let targetTabId = targetContext?.tabId;
    let targetMsgId = targetContext?.targetMessageId;
    let targetHeaderId = targetContext?.targetHeaderId ? normalizeMessageId(targetContext.targetHeaderId) : "";
    let targetThreadHeaders = Array.isArray(targetContext?.targetThreadHeaderIds)
      ? targetContext.targetThreadHeaderIds.map(normalizeMessageId).filter(Boolean)
      : [];

    let targetTab = null;

    if (typeof targetTabId === "number") {
      targetTab = await browser.tabs.get(targetTabId).catch(() => null);
    }
    if (!targetTab) {
      let [active] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => []);
      targetTab = active;
      if (targetTab && typeof targetTabId === "undefined") {
        targetTabId = targetTab.id;
      }
    }

    if (!targetMsgId && targetTabId) {
      targetMsgId = tabLastMessageId.get(targetTabId);
    }

    let targetMsg = null;
    if (targetMsgId) {
      targetMsg = await browser.messages.get(targetMsgId).catch(() => null);
    }

    // Garde de cloisonnement multi-comptes à la confirmation
    if (
      pendingStagingState.sourceAccountId &&
      targetMsg?.folder?.accountId &&
      targetMsg.folder.accountId !== pendingStagingState.sourceAccountId
    ) {
      console.warn("Magic Threads: Confirmation d'association inter-comptes refusée.");
      pendingStagingState = null;
      await updateActionState(false);
      return;
    }

    if (!targetHeaderId && targetMsg) {
      targetHeaderId = normalizeMessageId(targetMsg.headerMessageId || targetMsg.messageId);
    }

    let normSourceId = normalizeMessageId(pendingStagingState.sourceHeaderId);
    if (!targetHeaderId || targetHeaderId === normSourceId) {
      console.warn("Magic Threads: targetHeaderId manquant ou identique à la source. Annulation de liaison.");
      pendingStagingState = null;
      await updateActionState(false);
      return;
    }

    let targetAnchors = new Set();
    if (targetMsgId) targetAnchors.add(targetMsgId);
    if (targetMsg?.id) targetAnchors.add(targetMsg.id);

    if (targetThreadHeaders.length === 0 && targetMsg) {
      let thread = await ThreadResolver.getThreadMessages(targetMsg.id).catch(() => []);
      for (let m of thread) {
        let h = normalizeMessageId(m.headerMessageId);
        if (h) targetThreadHeaders.push(h);
        if (typeof m.id === "number" && m.id > 0) targetAnchors.add(m.id);
      }
    }
    if (!targetThreadHeaders.includes(targetHeaderId)) {
      targetThreadHeaders.push(targetHeaderId);
    }

    const effectiveScope = scope || "entire_thread";
    const sourceAnchors = effectiveScope === "single_message"
      ? []
      : (pendingStagingState.sourceThreadAnchorIds || []);

    let combinedAnchors = new Set([
      ...sourceAnchors,
      ...targetAnchors
    ]);
    if (typeof pendingStagingState.sourceMsgId === "number" && pendingStagingState.sourceMsgId > 0) {
      combinedAnchors.add(pendingStagingState.sourceMsgId);
    }
    let effTargetMsgId = targetMsgId || targetMsg?.id;
    if (typeof effTargetMsgId === "number" && effTargetMsgId > 0) {
      combinedAnchors.add(effTargetMsgId);
    }

    await ManualLinksManager.addLink({
      sourceHeaderId: pendingStagingState.sourceHeaderId,
      sourceSubject: pendingStagingState.sourceSubject,
      sourceAuthor: pendingStagingState.sourceAuthor,
      sourceThreadHeaderIds: pendingStagingState.sourceThreadHeaderIds || [normSourceId],
      sourceMsgId: pendingStagingState.sourceMsgId,
      targetHeaderId,
      targetSubject: targetContext?.targetSubject || targetMsg?.subject || "",
      targetAuthor: targetContext?.targetAuthor || targetMsg?.author || "",
      targetThreadHeaderIds: targetThreadHeaders,
      targetMsgId: effTargetMsgId,
      anchorMessageIds: Array.from(combinedAnchors),
      scope: effectiveScope
    });

    console.log("Magic Threads: Association confirmée avec succès.");
    pendingStagingState = null;
    await updateActionState(false);

    // Forcer le rafraîchissement complet du panneau avec le fil fusionné
    if (targetTab && targetMsg) {
      tabLastMessageId.delete(targetTab.id);
      await showThreadForMessage(targetTab, targetMsg);
    } else if (targetTabId && targetMsg) {
      tabLastMessageId.delete(targetTabId);
      await showThreadForMessage({ id: targetTabId }, targetMsg);
    }
  } catch (e) {
    console.error("Magic Threads: Erreur lors de la confirmation d'association :", e);
    pendingStagingState = null;
    await updateActionState(false);
  }
});

browser.magicThreadsWindow.onCancelManualLink.addListener(async () => {
  try {
    pendingStagingState = null;
    await updateActionState(false);

    let [activeTab] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    if (!activeTab) return;
    let targetMsgId = tabLastMessageId.get(activeTab.id);
    if (targetMsgId) {
      let targetMsg = await browser.messages.get(targetMsgId).catch(() => null);
      if (targetMsg) {
        tabLastMessageId.delete(activeTab.id);
        await showThreadForMessage(activeTab, targetMsg);
      }
    }
  } catch (e) {
    console.error("Magic Threads: Erreur lors de l'annulation d'association :", e);
  }
});

browser.magicThreadsWindow.onDetachManualLink.addListener(async (manualLinkId, messageId, headerMessageId) => {
  try {
    if (!manualLinkId) return;
    await ManualLinksManager.detachMessageFromCluster({
      clusterId: manualLinkId,
      messageId,
      headerMessageId
    });
    await updateActionState(false);

    let [activeTab] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    if (!activeTab) return;

    let targetMsg = null;
    let targetMsgId = tabLastMessageId.get(activeTab.id);
    if (targetMsgId) {
      targetMsg = await browser.messages.get(targetMsgId).catch(() => null);
    }
    if (!targetMsg && browser.mailTabs?.getSelectedMessages) {
      let selection = await browser.mailTabs.getSelectedMessages(activeTab.id).catch(() => null);
      if (selection?.messages?.length > 0) {
        targetMsg = selection.messages[0];
      }
    }
    if (targetMsg) {
      tabLastMessageId.delete(activeTab.id);
      await showThreadForMessage(activeTab, targetMsg);
    }
  } catch (e) {
    console.error("Magic Threads: Erreur lors de la dissociation :", e);
  }
});

// Sélectionne un message avec tolérance adaptée (immédiate si même dossier, retry différé si changement de dossier)
async function setSelectedMessagesWithRetry(tabId, messageId, isFolderChange = false) {
  // Dans le même dossier, la vue est stable : une seule tentative immédiate.
  // Lors d'un changement de dossier : 2 tentatives espacées de 150 ms pour laisser Thunderbird ouvrir la base sans surcharger l'indexation.
  const maxAttempts = isFolderChange ? 2 : 1;
  const retryDelayMs = 150;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await browser.mailTabs.setSelectedMessages(tabId, [messageId]);
      let selection = await browser.mailTabs.getSelectedMessages(tabId).catch(() => null);
      if (selection && selection.messages && selection.messages.some(m => m.id === messageId)) {
        return true;
      }
    } catch (e) {
      // Ignorer l'erreur transitoire lors du chargement de la base du dossier
    }
    if (attempt < maxAttempts - 1) {
      await new Promise(resolve => setTimeout(resolve, retryDelayMs));
    }
  }
  return false;
}

// ---- Navigation vers un message ----
async function handleOpenMessage(messageId, mode) {
  if (mode === "newTab") {
    await browser.messageDisplay.open({ messageId, active: true });
    return;
  }

  // Détecter si on est dans un onglet message (pas un 3-pane)
  let [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  let isInMessageTab = activeTab && !activeTab.mailTab;

  // Dans un onglet message : utiliser l'API Experiment pour naviguer dans le même onglet
  if (isInMessageTab) {
    try {
      let success = await browser.magicThreadsWindow.navigateMessageTab(activeTab.id, messageId);
      if (success) return;
    } catch (e) {
      console.warn("Magic Threads: falling back to a new tab:", e);
    }
    // Fallback de sécurité si l'onglet est inaccessible
    await browser.messageDisplay.open({ messageId, active: true });
    return;
  }

  // Mode "currentTab" : naviguer dans le 3-pane
  let mailTabs = await browser.mailTabs.query({ currentWindow: true });
  if (!mailTabs || mailTabs.length === 0) {
    await browser.messageDisplay.open({ messageId, active: true });
    return;
  }

  let mailTab = mailTabs.find(t => t.id === activeTab?.id) || mailTabs[0];
  let targetMsg = await browser.messages.get(messageId);
  if (!targetMsg) {
    throw new Error("Target message not found.");
  }

  // Détection d'un message envoyé de moins de 5 minutes
  const FIVE_MINUTES_MS = 5 * 60 * 1000;
  let msgDate = new Date(targetMsg.date).getTime();
  let age = Date.now() - msgDate;
  let isRecentSent = targetMsg.folder && 
                     targetMsg.folder.type === "sent" && 
                     age >= 0 && age < FIVE_MINUTES_MS;

  // Pause de sécurité pour laisser l'écriture locale de l'index se terminer si le message est récent
  if (isRecentSent) {
    await new Promise(resolve => setTimeout(resolve, 250));
  }

  let isFolderChange = !!(
    mailTab.displayedFolder &&
    targetMsg.folder &&
    (mailTab.displayedFolder.accountId !== targetMsg.folder.accountId ||
     mailTab.displayedFolder.path !== targetMsg.folder.path)
  );

  // Sélection avec tolérance différenciée.
  // Note : browser.mailTabs.setSelectedMessages gère nativement le changement de dossier de façon atomique
  // avec réinitialisation de la sélection précédente (clearPreviousSelection = true).
  // Ne pas appeler manuellement mailTabs.update({ displayedFolder }) avant pour éviter les collisions avec updateFolder IMAP.
  let selected = await setSelectedMessagesWithRetry(mailTab.id, messageId, isFolderChange);
  if (selected) {
    // Invalider le cache pour forcer un recalcul frais du fil et la découverte des liaisons
    tabLastMessageId.delete(mailTab.id);
  } else {
    // Le message n'a pas pu être sélectionné dans la liste (ex: masqué par un filtre rapide actif)
    // Fallback d'affichage direct dans le visualiseur sans toucher au filtre
    let directOk = await browser.magicThreadsWindow.displayMessageDirectly(mailTab.id, messageId).catch(() => false);
    if (directOk) {
      // Invalider le cache de sélection d'onglet pour forcer la mise à jour de la bannière
      tabLastMessageId.delete(mailTab.id);
      await showThreadForMessage(mailTab, targetMsg);
    } else {
      // Fallback de dernier recours si l'affichage direct échoue
      await browser.messageDisplay.open({ messageId, active: true });
    }
  }
}

// ---- Communication inter-scripts (Options -> Background) ----
if (typeof browser.runtime?.onMessage !== "undefined") {
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender && sender.id && sender.id !== browser.runtime.id) {
      return false;
    }

    if (message?.action === "removeManualLink") {
      if (typeof message.linkId !== "string" || !message.linkId.trim()) {
        sendResponse({ success: false, error: "Identifiant de liaison invalide." });
        return false;
      }
      ManualLinksManager.removeLink(message.linkId).then(success => {
        sendResponse({ success });
      }).catch(err => {
        sendResponse({ success: false, error: err?.message || String(err) });
      });
      return true; // Retour synchrone obligatoire pour traitement asynchrone (Règle 13)
    }

    if (message?.action === "getManualLinks") {
      ManualLinksManager.getAllLinks().then(links => {
        sendResponse({ links });
      }).catch(() => {
        sendResponse({ links: [] });
      });
      return true; // Retour synchrone obligatoire pour traitement asynchrone (Règle 13)
    }
  });
}


