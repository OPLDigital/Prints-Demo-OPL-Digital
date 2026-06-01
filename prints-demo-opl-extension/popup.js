const STORAGE_KEY = "printsDemoOplConfig";

const els = {
  enabled: document.querySelector("#enabled"),
  refreshPage: document.querySelector("#refreshPage"),
  detectAgain: document.querySelector("#detectAgain"),
  pinPanel: document.querySelector("#pinPanel"),
  clearAll: document.querySelector("#clearAll"),
  adList: document.querySelector("#adList"),
  mobileBarEnabled: document.querySelector("#mobileBarEnabled"),
  mobileBarTheme: document.querySelector("#mobileBarTheme"),
  mobileBarText: document.querySelector("#mobileBarText"),
  customW: document.querySelector("#customW"),
  customH: document.querySelector("#customH"),
  customFile: document.querySelector("#customFile"),
  status: document.querySelector("#status")
};

let config = {
  enabled: true,
  replacements: {},
  customSizes: [],
  mobileBar: {
    enabled: false,
    theme: "dark",
    text: ""
  }
};

let detectedSlots = [];
let targetTabId = Number(new URLSearchParams(location.search).get("targetTabId")) || null;

function sizeKey(width, height) {
  return `${width}x${height}`;
}

function setStatus(text) {
  els.status.textContent = text;
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function readImageDimensions(dataUrl) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth || 0, height: image.naturalHeight || 0 });
    image.onerror = () => resolve({ width: 0, height: 0 });
    image.src = dataUrl;
  });
}

async function loadConfig() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  config = {
    ...config,
    ...(result[STORAGE_KEY] || {})
  };
  config.replacements ||= {};
  config.customSizes ||= [];
  config.onlyAdIds ||= [];
  config.mobileBar ||= { enabled: false, theme: "dark", text: "" };
  config.mobileBar.theme ||= "dark";
  config.mobileBar.text ||= "";
}

async function saveConfig() {
  await chrome.storage.local.set({ [STORAGE_KEY]: config });
  await notifyActiveTab();
}

async function getTargetTabId() {
  if (targetTabId) return targetTabId;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id && !tab.url?.startsWith(chrome.runtime.getURL(""))) {
    targetTabId = tab.id;
  }
  return targetTabId;
}

async function notifyActiveTab() {
  const tabId = await getTargetTabId();
  if (!tabId) return;
  chrome.tabs.sendMessage(tabId, { type: "PRINTS_DEMO_OPL_REFRESH" }).catch(() => {});
}

async function askActiveTab(message) {
  const tabId = await getTargetTabId();
  if (!tabId) return null;
  return chrome.tabs.sendMessage(tabId, message).catch(() => null);
}

async function requestDetectedSlots() {
  const response = await askActiveTab({ type: "PRINTS_DEMO_OPL_GET_DETECTED" });
  detectedSlots = response?.slots || [];
  syncDetectedSizes();
  renderAds();
}

function syncStaticControls() {
  els.enabled.checked = Boolean(config.enabled);
  els.mobileBarEnabled.checked = Boolean(config.mobileBar?.enabled);
  els.mobileBarEnabled.disabled = !config.enabled;
  els.mobileBarTheme.disabled = !config.enabled;
  els.mobileBarText.disabled = !config.enabled;
  els.mobileBarTheme.value = config.mobileBar?.theme || "dark";
  els.mobileBarText.value = config.mobileBar?.text || "";
}

function syncDetectedSizes() {
  const current = new Map((config.customSizes || []).map(([w, h]) => [sizeKey(w, h), [w, h]]));
  detectedSlots.forEach(({ width, height }) => {
    current.set(sizeKey(width, height), [width, height]);
  });
  config.customSizes = [...current.values()];
}

function ensureReplacement(key) {
  config.replacements[key] ||= {
    fillMode: "stretch",
    resizeSlot: false
  };
  config.replacements[key].fillMode ||= "stretch";
  config.replacements[key].resizeSlot = Boolean(config.replacements[key].resizeSlot);
  return config.replacements[key];
}

function selectedOnlyIds() {
  return config.onlyAdIds || [];
}

function createPreview(slot, key) {
  const preview = document.createElement("div");
  preview.className = "ad-preview";

  if (slot.previewUrl) {
    const image = document.createElement("img");
    image.src = slot.previewUrl;
    image.alt = `Preview ${key}`;
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => {
      preview.classList.add("no-preview");
      preview.textContent = "Sem preview";
    });
    preview.append(image);
  } else {
    preview.classList.add("no-preview");
    preview.textContent = slot.kind || "Sem preview";
    preview.title = slot.sourceUrl || "";
  }

  return preview;
}

function renderAds() {
  syncStaticControls();
  els.adList.textContent = "";

  if (!detectedSlots.length) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "Nenhum anuncio encontrado nesta pagina.";
    els.adList.append(empty);
    return;
  }

  detectedSlots.forEach((slot) => {
    const key = sizeKey(slot.width, slot.height);
    const replacement = ensureReplacement(key);
    const hasCreative = Boolean(replacement.dataUrl);
    const isOnlySelected = selectedOnlyIds().includes(slot.slotId);

    const card = document.createElement("article");
    card.className = `ad-card${hasCreative ? " has-creative" : ""}${isOnlySelected ? " is-solo" : ""}`;

    const preview = createPreview(slot, key);

    const body = document.createElement("div");
    body.className = "ad-body";

    const head = document.createElement("div");
    head.className = "ad-head";

    const title = document.createElement("div");
    title.className = "ad-title";
    title.innerHTML = `<strong>${key}</strong><span>Slot original: ${slot.originalWidth || slot.width}x${slot.originalHeight || slot.height}</span>`;

    const meta = document.createElement("small");
    meta.textContent = `${slot.kind || "Elemento"} - x:${Math.round(slot.left || 0)} y:${Math.round(slot.top || 0)}`;
    meta.title = slot.sourceUrl || slot.previewUrl || meta.textContent;

    head.append(title, meta);

    const controls = document.createElement("div");
    controls.className = "ad-controls";

    const soloLabel = document.createElement("label");
    soloLabel.className = "solo-row";
    const soloInput = document.createElement("input");
    soloInput.type = "checkbox";
    soloInput.checked = isOnlySelected;
    soloInput.addEventListener("change", async () => {
      config.onlyAdIds = soloInput.checked ? [slot.slotId] : [];
      await saveConfig();
      renderAds();
      setStatus(soloInput.checked ? "Mostrando apenas este anuncio." : "Todos os anuncios estao visiveis.");
    });
    soloLabel.append(soloInput, document.createElement("span"));
    soloLabel.lastElementChild.textContent = "Mostrar apenas este anuncio";
    controls.append(soloLabel);

    const upload = document.createElement("label");
    upload.className = "file-pill";
    upload.innerHTML = `<span>${hasCreative ? "Trocar criativo" : "Subir criativo"}</span>`;

    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (!["image/png", "image/jpeg", "image/gif"].includes(file.type)) {
        setStatus("Use PNG, JPG ou GIF.");
        return;
      }
      const dataUrl = await readFile(file);
      const dimensions = await readImageDimensions(dataUrl);
      config.replacements[key] = {
        ...ensureReplacement(key),
        dataUrl,
        name: file.name,
        type: file.type,
        creativeWidth: dimensions.width,
        creativeHeight: dimensions.height,
        updatedAt: Date.now()
      };
      await saveConfig();
      renderAds();
      setStatus(`${key} configurado com ${dimensions.width || "?"}x${dimensions.height || "?"}.`);
    });

    upload.append(input);
    controls.append(upload);

    if (hasCreative) {
      const creativeMeta = document.createElement("div");
      creativeMeta.className = "creative-meta";
      creativeMeta.textContent = `${replacement.name} - ${replacement.creativeWidth || "?"}x${replacement.creativeHeight || "?"}`;
      creativeMeta.title = replacement.name;
      controls.append(creativeMeta);

      const options = document.createElement("div");
      options.className = "option-grid";

      const fitLabel = document.createElement("label");
      fitLabel.className = "select-row";
      fitLabel.innerHTML = "<span>Encaixe</span>";
      const fitSelect = document.createElement("select");
      fitSelect.innerHTML = `
        <option value="stretch">Esticar no slot</option>
        <option value="contain">Conter sem cortar</option>
        <option value="cover">Cobrir cortando</option>
      `;
      fitSelect.value = replacement.fillMode || "stretch";
      fitSelect.addEventListener("change", async () => {
        ensureReplacement(key).fillMode = fitSelect.value;
        await saveConfig();
        setStatus(`Encaixe ${key} atualizado.`);
      });
      fitLabel.append(fitSelect);

      const resizeLabel = document.createElement("label");
      resizeLabel.className = "check-row";
      const resizeInput = document.createElement("input");
      resizeInput.type = "checkbox";
      resizeInput.checked = Boolean(replacement.resizeSlot);
      resizeInput.addEventListener("change", async () => {
        ensureReplacement(key).resizeSlot = resizeInput.checked;
        await saveConfig();
        setStatus(resizeInput.checked ? "Usando tamanho real do criativo." : "Mantendo tamanho original do slot.");
      });
      resizeLabel.append(resizeInput, document.createElement("span"));
      resizeLabel.lastElementChild.textContent = "Usar tamanho real no site";

      options.append(fitLabel, resizeLabel);
      controls.append(options);

      const remove = document.createElement("button");
      remove.className = "remove";
      remove.type = "button";
      remove.textContent = "Remover";
      remove.addEventListener("click", async () => {
        delete config.replacements[key];
        await saveConfig();
        renderAds();
        setStatus(`${key} removido.`);
      });
      controls.append(remove);
    }

    body.append(head, controls);
    card.append(preview, body);
    els.adList.append(card);
  });
}

els.enabled.addEventListener("change", async () => {
  config.enabled = els.enabled.checked;
  await saveConfig();
  setStatus(config.enabled ? "Modo de edicao ligado." : "Modo de edicao desligado.");
});

els.refreshPage.addEventListener("click", async () => {
  await notifyActiveTab();
  await requestDetectedSlots();
  setStatus("Alteracoes aplicadas na aba.");
});

els.detectAgain.addEventListener("click", async () => {
  await requestDetectedSlots();
  setStatus("Busca de anuncios atualizada.");
});

els.pinPanel.addEventListener("click", async () => {
  const tabId = await getTargetTabId();
  const url = chrome.runtime.getURL(`popup.html${tabId ? `?targetTabId=${tabId}` : ""}`);
  await chrome.windows.create({
    url,
    type: "popup",
    width: 500,
    height: 760,
    focused: true
  });
  setStatus("Painel fixo aberto.");
});

els.clearAll.addEventListener("click", async () => {
  config.replacements = {};
  await saveConfig();
  renderAds();
  setStatus("Criativos limpos.");
});

els.mobileBarEnabled.addEventListener("change", async () => {
  config.mobileBar.enabled = els.mobileBarEnabled.checked;
  await saveConfig();
  setStatus(config.mobileBar.enabled ? "Barra mobile ligada." : "Barra mobile desligada.");
});

els.mobileBarTheme.addEventListener("change", async () => {
  config.mobileBar.theme = els.mobileBarTheme.value;
  await saveConfig();
  setStatus("Estilo da barra atualizado.");
});

els.mobileBarText.addEventListener("input", async () => {
  config.mobileBar.text = els.mobileBarText.value.trim();
  await saveConfig();
  setStatus("Texto da barra atualizado.");
});

els.customFile.addEventListener("change", async () => {
  const width = Number(els.customW.value);
  const height = Number(els.customH.value);
  const file = els.customFile.files?.[0];
  if (!width || !height || width < 1 || height < 1) {
    setStatus("Informe largura e altura validas.");
    return;
  }
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/gif"].includes(file.type)) {
    setStatus("Use PNG, JPG ou GIF.");
    return;
  }

  const key = sizeKey(width, height);
  const dataUrl = await readFile(file);
  const dimensions = await readImageDimensions(dataUrl);
  const exists = config.customSizes.some(([w, h]) => w === width && h === height);
  if (!exists) config.customSizes.push([width, height]);
  config.replacements[key] = {
    ...ensureReplacement(key),
    dataUrl,
    name: file.name,
    type: file.type,
    creativeWidth: dimensions.width,
    creativeHeight: dimensions.height,
    updatedAt: Date.now()
  };

  els.customW.value = "";
  els.customH.value = "";
  els.customFile.value = "";
  await saveConfig();
  renderAds();
  setStatus(`${key} adicionado.`);
});

loadConfig().then(() => {
  renderAds();
  requestDetectedSlots();
}).catch(() => {
  setStatus("Nao foi possivel carregar as configuracoes.");
});
