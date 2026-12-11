/* global chrome */
(function () {
  "use strict";

  const statusBadge = document.getElementById("statusBadge");
  const globalToggle = document.getElementById("globalToggle");
  const siteToggle = document.getElementById("siteToggle");
  const siteDomainEl = document.getElementById("siteDomain");
  const languageSelect = document.getElementById("languageSelect");
  const dictForm = document.getElementById("dictForm");
  const dictInput = document.getElementById("dictInput");
  const dictList = document.getElementById("dictList");
  const dictCount = document.getElementById("dictCount");

  let currentHostname = null;
  let currentState = {
    enabled: true,
    language: "en-US",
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
    statusBadge.textContent = "Active";
    statusBadge.className = "status-badge status-active";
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
          }
        } catch {
          currentHostname = null;
        }
      }

      chrome.storage.local.get(
        ["enabled", "language", "disabledDomains", "personalDictionary"],
        (data) => {
          currentState = {
            enabled: typeof data.enabled === "boolean" ? data.enabled : true,
            language: data.language || "en-US",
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
