/* global chrome */
(function () {
  "use strict";

  const statusBadge = document.getElementById("statusBadge");
  const globalToggle = document.getElementById("globalToggle");
  const siteToggle = document.getElementById("siteToggle");
  const siteDomainEl = document.getElementById("siteDomain");
  const aiToggle = document.getElementById("aiToggle");
  const apiKeyForm = document.getElementById("apiKeyForm");
  const apiKeyInput = document.getElementById("apiKeyInput");
  const saveKeyBtn = document.getElementById("saveKeyBtn");
  const aiStatus = document.getElementById("aiStatus");
  const languageSelect = document.getElementById("languageSelect");
  const dictForm = document.getElementById("dictForm");
  const dictInput = document.getElementById("dictInput");
  const dictList = document.getElementById("dictList");
  const dictCount = document.getElementById("dictCount");

  let currentHostname = null;
  let keySaveTimer = null;
  let currentState = {
    enabled: true,
    language: "en-US",
    aiEnabled: true,
    geminiApiKey: "",
    aiLastStatus: null,
    disabledDomains: [],
    personalDictionary: [],
  };

  function updateStatusBadge() {
    if (!currentState.enabled) {
      statusBadge.textContent = "Paused";
      statusBadge.className = "status-badge status-paused";
      return;
    }
    if (
      currentHostname &&
      currentState.disabledDomains.includes(currentHostname)
    ) {
      statusBadge.textContent = "Disabled on site";
      statusBadge.className = "status-badge status-site-off";
      return;
    }
    if (currentState.aiEnabled && currentState.geminiApiKey.trim()) {
      statusBadge.textContent = "✨ AI Active";
      statusBadge.className = "status-badge status-ai";
      return;
    }
    statusBadge.textContent = "Classic Mode";
    statusBadge.className = "status-badge status-active";
  }

  function updateAiStatus(customMsg, kind) {
    if (customMsg) {
      aiStatus.textContent = customMsg;
      aiStatus.className =
        kind === "ok"
          ? "ai-status ai-status-ok"
          : kind === "err"
          ? "ai-status ai-status-err"
          : "ai-status";
      return;
    }

    const hasKey = Boolean(currentState.geminiApiKey.trim());
    if (!hasKey) {
      aiStatus.textContent = "Classic mode (add free key to enable AI)";
      aiStatus.className = "ai-status";
    } else if (!currentState.aiEnabled) {
      aiStatus.textContent = "AI paused — using Classic mode";
      aiStatus.className = "ai-status";
    } else if (
      currentState.aiLastStatus &&
      currentState.aiLastStatus.ok === false &&
      currentState.aiLastStatus.error
    ) {
      aiStatus.textContent = `AI fallback: ${currentState.aiLastStatus.error}`;
      aiStatus.className = "ai-status ai-status-err";
    } else if (
      currentState.aiLastStatus &&
      currentState.aiLastStatus.ok === true &&
      currentState.aiLastStatus.model
    ) {
      aiStatus.textContent = `✓ Connected (${currentState.aiLastStatus.model})`;
      aiStatus.className = "ai-status ai-status-ok";
    } else {
      aiStatus.textContent = "✓ AI Sentence Mode ready";
      aiStatus.className = "ai-status ai-status-ok";
    }
  }

  function renderDictionary() {
    const words = currentState.personalDictionary || [];
    dictCount.textContent = String(words.length);
    dictList.replaceChildren();

    if (words.length === 0) {
      const empty = document.createElement("div");
      empty.className = "dict-empty";
      empty.textContent = "No custom words saved yet.";
      dictList.appendChild(empty);
      return;
    }

    words.forEach((word) => {
      const chip = document.createElement("span");
      chip.className = "dict-chip";

      const label = document.createElement("span");
      label.textContent = word;

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "dict-remove";
      removeBtn.textContent = "×";
      removeBtn.title = `Remove "${word}"`;
      removeBtn.addEventListener("click", () => {
        const next = currentState.personalDictionary.filter((w) => w !== word);
        currentState.personalDictionary = next;
        chrome.storage.local.set({ personalDictionary: next });
        renderDictionary();
      });

      chip.appendChild(label);
      chip.appendChild(removeBtn);
      dictList.appendChild(chip);
    });
  }

  function renderAll() {
    globalToggle.checked = Boolean(currentState.enabled);
    aiToggle.checked = Boolean(currentState.aiEnabled);
    apiKeyInput.value = currentState.geminiApiKey || "";
    languageSelect.value = currentState.language || "en-US";

    if (currentHostname) {
      siteDomainEl.textContent = currentHostname;
      siteToggle.disabled = false;
      siteToggle.checked = !currentState.disabledDomains.includes(
        currentHostname
      );
    } else {
      siteDomainEl.textContent = "Restricted browser page";
      siteToggle.disabled = true;
      siteToggle.checked = false;
    }

    updateStatusBadge();
    updateAiStatus();
    renderDictionary();
  }

  function init() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (tab && tab.url) {
        try {
          const url = new URL(tab.url);
          if (
            (url.protocol === "http:" || url.protocol === "https:") &&
            url.hostname
          ) {
            currentHostname = url.hostname;
            if (tab.id) {
              chrome.runtime.sendMessage(
                { type: "ENSURE_TAB_INJECTED", tabId: tab.id },
                () => void chrome.runtime.lastError
              );
            }
          }
        } catch {
          currentHostname = null;
        }
      }

      chrome.storage.local.get(
        [
          "enabled",
          "language",
          "aiEnabled",
          "geminiApiKey",
          "aiLastStatus",
          "disabledDomains",
          "personalDictionary",
        ],
        (data) => {
          currentState = {
            enabled: typeof data.enabled === "boolean" ? data.enabled : true,
            language: data.language || "en-US",
            aiEnabled:
              typeof data.aiEnabled === "boolean" ? data.aiEnabled : true,
            geminiApiKey:
              typeof data.geminiApiKey === "string" ? data.geminiApiKey : "",
            aiLastStatus:
              data.aiLastStatus && typeof data.aiLastStatus === "object"
                ? data.aiLastStatus
                : null,
            disabledDomains: Array.isArray(data.disabledDomains)
              ? data.disabledDomains
              : [],
            personalDictionary: Array.isArray(data.personalDictionary)
              ? data.personalDictionary
              : [],
          };
          renderAll();
        }
      );
    });

    globalToggle.addEventListener("change", () => {
      currentState.enabled = globalToggle.checked;
      chrome.storage.local.set({ enabled: currentState.enabled });
      updateStatusBadge();
    });

    siteToggle.addEventListener("change", () => {
      if (!currentHostname) return;
      const set = new Set(currentState.disabledDomains);
      if (siteToggle.checked) {
        set.delete(currentHostname);
      } else {
        set.add(currentHostname);
      }
      currentState.disabledDomains = Array.from(set);
      chrome.storage.local.set({
        disabledDomains: currentState.disabledDomains,
      });
      updateStatusBadge();
    });

    aiToggle.addEventListener("change", () => {
      currentState.aiEnabled = aiToggle.checked;
      chrome.storage.local.set({ aiEnabled: currentState.aiEnabled });
      updateStatusBadge();
      updateAiStatus();
    });

    apiKeyInput.addEventListener("input", () => {
      const key = apiKeyInput.value.trim();
      currentState.geminiApiKey = key;
      if (keySaveTimer) clearTimeout(keySaveTimer);
      keySaveTimer = setTimeout(() => {
        chrome.storage.local.set({ geminiApiKey: key, aiLastStatus: null });
        currentState.aiLastStatus = null;
        updateStatusBadge();
        updateAiStatus();
      }, 200);
    });

    apiKeyForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (keySaveTimer) {
        clearTimeout(keySaveTimer);
        keySaveTimer = null;
      }
      const key = apiKeyInput.value.trim();
      currentState.geminiApiKey = key;
      chrome.storage.local.set({ geminiApiKey: key });

      if (!key) {
        chrome.storage.local.set({ geminiApiKey: "", aiLastStatus: null });
        currentState.aiLastStatus = null;
        updateStatusBadge();
        updateAiStatus();
        return;
      }

      saveKeyBtn.disabled = true;
      updateStatusBadge();
      updateAiStatus("Checking key…");

      chrome.runtime.sendMessage(
        { type: "TEST_GEMINI_KEY", apiKey: key },
        (res) => {
          saveKeyBtn.disabled = false;
          if (chrome.runtime.lastError) {
            updateStatusBadge();
            updateAiStatus("Key saved (could not verify right now)");
            return;
          }
          if (res && res.ok) {
            currentState.aiLastStatus = { ok: true, model: res.model, error: "" };
            updateStatusBadge();
            updateAiStatus(`✓ Connected (${res.model})`, "ok");
          } else {
            const errMsg = (res && res.error) || "Invalid API key";
            currentState.aiLastStatus = { ok: false, error: errMsg };
            updateAiStatus(errMsg, "err");
          }
        }
      );
    });

    languageSelect.addEventListener("change", () => {
      currentState.language = languageSelect.value;
      chrome.storage.local.set({ language: currentState.language });
    });

    dictForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const raw = dictInput.value.trim().toLowerCase();
      if (!raw) return;
      if (!currentState.personalDictionary.includes(raw)) {
        currentState.personalDictionary = [
          ...currentState.personalDictionary,
          raw,
        ].sort();
        chrome.storage.local.set({
          personalDictionary: currentState.personalDictionary,
        });
      }
      dictInput.value = "";
      renderDictionary();
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
