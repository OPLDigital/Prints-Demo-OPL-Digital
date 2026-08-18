const STORAGE_KEY = "printsDemoOplConfig";
const MAX_FILE_SIZE = 15 * 1024 * 1024;

const els = {
  enabled: document.querySelector("#enabled"),
  identifyAds: document.querySelector("#identifyAds"),
  pickAd: document.querySelector("#pickAd"),
  detectAgain: document.querySelector("#detectAgain"),
  clearAll: document.querySelector("#clearAll"),
  adList: document.querySelector("#adList"),
  adFilter: document.querySelector("#adFilter"),
  siteName: document.querySelector("#siteName"),
  foundCount: document.querySelector("#foundCount"),
  configuredCount: document.querySelector("#configuredCount"),
  visibleCount: document.querySelector("#visibleCount"),
  mobileBarEnabled: document.querySelector("#mobileBarEnabled"),
  mobileBarTheme: document.querySelector("#mobileBarTheme"),
  mobileBarText: document.querySelector("#mobileBarText"),
  customW: document.querySelector("#customW"),
  customH: document.querySelector("#customH"),
  customFile: document.querySelector("#customFile"),
  status: document.querySelector("#status"),
  emptyTemplate: document.querySelector("#emptyTemplate")
};

const defaultConfig = () => ({ version: 2, siteProfiles: {} });
const defaultProfile = () => ({
  enabled: true,
  sizeReplacements: {},
  slotReplacements: {},
  customSizes: [],
  mobileBar: { enabled: false, theme: "dark", text: "" }
});

let config = defaultConfig();
let legacyConfig = null;
let detectedSlots = [];
let siteKey = "";
let identifyMode = false;
let pickerMode = false;
let isolatedSlotKey = "";
let targetTabId = null;
let assetCache = new Map();
let mobileTextTimer = null;

function sizeKey(width, height) {
  return `${width}x${height}`;
}

function setStatus(text, isError = false) {
  els.status.textContent = text;
  document.querySelector(".workspace-card")?.classList.toggle("is-offline", isError);
}

function normalizeProfile(profile = {}) {
  return {
    ...defaultProfile(),
    ...profile,
    sizeReplacements: profile.sizeReplacements || {},
    slotReplacements: profile.slotReplacements || {},
    customSizes: profile.customSizes || [],
    mobileBar: { ...defaultProfile().mobileBar, ...(profile.mobileBar || {}) }
  };
}

function currentProfile() {
  if (!siteKey) return defaultProfile();
  config.siteProfiles[siteKey] = normalizeProfile(config.siteProfiles[siteKey]);
  return config.siteProfiles[siteKey];
}

async function getTargetTabId() {
  if (targetTabId) return targetTabId;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  targetTabId = tab?.id || null;
  return targetTabId;
}

async function askPage(message) {
  const tabId = await getTargetTabId();
  if (!tabId) return null;
  return chrome.tabs.sendMessage(tabId, message).catch(() => null);
}

async function loadConfig() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const stored = result[STORAGE_KEY] || {};
  if (stored.version === 2) {
    config = { ...defaultConfig(), ...stored, siteProfiles: stored.siteProfiles || {} };
    return;
  }
  legacyConfig = stored;
  config = defaultConfig();
  config.legacyEnabled = stored.enabled !== false;
}

async function saveConfig({ notify = true } = {}) {
  await chrome.storage.local.set({ [STORAGE_KEY]: config });
  if (notify) await askPage({ type: "PRINTS_DEMO_OPL_REFRESH" });
}

async function requestPageState() {
  const response = await askPage({ type: "PRINTS_DEMO_OPL_GET_DETECTED" });
  if (!response) {
    detectedSlots = [];
    setStatus("Não foi possível acessar esta página.", true);
    render();
    return false;
  }
  detectedSlots = response.slots || [];
  siteKey = response.siteKey || "site-desconhecido";
  identifyMode = Boolean(response.identifyMode);
  pickerMode = Boolean(response.pickerMode);
  isolatedSlotKey = response.isolatedSlotKey || "";
  els.siteName.textContent = response.hostname || siteKey;
  await migrateLegacyConfig();
  await hydrateAssets();
  setStatus(`${detectedSlots.length} anúncio${detectedSlots.length === 1 ? "" : "s"} encontrado${detectedSlots.length === 1 ? "" : "s"}.`);
  render();
  return true;
}

async function migrateLegacyConfig() {
  if (!legacyConfig || !siteKey) return;
  const profile = currentProfile();
  profile.enabled = config.legacyEnabled !== false;
  const legacyReplacements = legacyConfig.replacements || {};
  for (const [key, creative] of Object.entries(legacyReplacements)) {
    if (!creative?.dataUrl) continue;
    const assetId = `asset-${crypto.randomUUID()}`;
    await putAsset({ id: assetId, dataUrl: creative.dataUrl, name: creative.name || key, type: creative.type || "image/png" });
    profile.sizeReplacements[key] = creativeMetadata(assetId, creative);
  }
  profile.customSizes = legacyConfig.customSizes || [];
  profile.mobileBar = { ...profile.mobileBar, ...(legacyConfig.mobileBar || {}) };
  legacyConfig = null;
  delete config.legacyEnabled;
  await saveConfig();
}

function creativeMetadata(assetId, source) {
  return {
    assetId,
    name: source.name || "Criativo",
    type: source.type || "image/png",
    creativeWidth: source.creativeWidth || 0,
    creativeHeight: source.creativeHeight || 0,
    fillMode: source.fillMode || "stretch",
    resizeSlot: Boolean(source.resizeSlot),
    updatedAt: Date.now()
  };
}

async function putAsset(asset) {
  const response = await chrome.runtime.sendMessage({ type: "PRINTS_DEMO_ASSET_PUT", asset });
  if (!response?.ok) throw new Error(response?.error || "Não foi possível salvar o criativo.");
  assetCache.set(asset.id, asset);
}

async function hydrateAssets() {
  const profile = currentProfile();
  const ids = [...new Set([
    ...Object.values(profile.sizeReplacements),
    ...Object.values(profile.slotReplacements)
  ].map((creative) => creative?.assetId).filter(Boolean))];
  const missing = ids.filter((id) => !assetCache.has(id));
  if (!missing.length) return;
  const assets = await chrome.runtime.sendMessage({ type: "PRINTS_DEMO_ASSET_GET", ids: missing }).catch(() => ({}));
  Object.entries(assets || {}).forEach(([id, asset]) => {
    if (asset) assetCache.set(id, asset);
  });
}

function creativeFor(slot) {
  const profile = currentProfile();
  const slotCreative = profile.slotReplacements[slot.slotKey];
  if (slotCreative) return { creative: slotCreative, scope: "slot", storageKey: slot.slotKey };
  const key = sizeKey(slot.width, slot.height);
  const sizeCreative = profile.sizeReplacements[key];
  if (sizeCreative) return { creative: sizeCreative, scope: "size", storageKey: key };
  return { creative: null, scope: "", storageKey: "" };
}

function allAssetIds(profile = currentProfile()) {
  return new Set([...Object.values(profile.sizeReplacements), ...Object.values(profile.slotReplacements)].map((item) => item?.assetId).filter(Boolean));
}

async function deleteUnusedAsset(assetId) {
  if (!assetId || allAssetIds().has(assetId)) return;
  assetCache.delete(assetId);
  await chrome.runtime.sendMessage({ type: "PRINTS_DEMO_ASSET_DELETE", ids: [assetId] }).catch(() => {});
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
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

async function validateAndStoreFile(file) {
  const allowed = ["image/png", "image/jpeg", "image/gif", "image/webp"];
  if (!allowed.includes(file.type)) throw new Error("Use PNG, JPG, GIF ou WebP.");
  if (file.size > MAX_FILE_SIZE) throw new Error("O arquivo deve ter no máximo 15 MB.");
  const dataUrl = await readFile(file);
  const dimensions = await readImageDimensions(dataUrl);
  if (!dimensions.width || !dimensions.height) throw new Error("Não foi possível ler as dimensões da imagem.");
  const id = `asset-${crypto.randomUUID()}`;
  await putAsset({ id, dataUrl, name: file.name, type: file.type });
  return creativeMetadata(id, { name: file.name, type: file.type, creativeWidth: dimensions.width, creativeHeight: dimensions.height });
}

async function assignCreative(slot, scope, file) {
  try {
    setStatus("Salvando criativo…");
    const profile = currentProfile();
    const creative = await validateAndStoreFile(file);
    const collection = scope === "slot" ? profile.slotReplacements : profile.sizeReplacements;
    const key = scope === "slot" ? slot.slotKey : sizeKey(slot.width, slot.height);
    const previousAssetId = collection[key]?.assetId;
    collection[key] = creative;
    await saveConfig();
    await deleteUnusedAsset(previousAssetId);
    identifyMode = Boolean((await askPage({ type: "PRINTS_DEMO_OPL_GET_SESSION" }))?.identifyMode);
    await requestPageState();
    setStatus(scope === "slot" ? `Anúncio #${slot.index} substituído.` : `Todos os ${key} foram substituídos.`);
  } catch (error) {
    setStatus(error?.message || "Falha ao carregar o criativo.", true);
  }
}

function createButton(text, className, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `mini-button ${className || ""}`.trim();
  button.textContent = text;
  button.addEventListener("click", handler);
  return button;
}

function createUpload(text, handler) {
  const label = document.createElement("label");
  label.className = "upload-button";
  label.append(document.createTextNode(text));
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/gif,image/webp";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) handler(file);
    input.value = "";
  });
  label.append(input);
  return label;
}

function createPreview(slot, configured) {
  const preview = document.createElement("div");
  preview.className = "ad-preview";
  const applied = creativeFor(slot).creative;
  const asset = applied ? assetCache.get(applied.assetId) : null;
  const src = asset?.dataUrl || slot.previewUrl;
  if (src) {
    const image = document.createElement("img");
    image.src = src;
    image.alt = configured ? `Criativo aplicado ao anúncio ${slot.index}` : `Prévia do anúncio ${slot.index}`;
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => {
      preview.classList.add("no-preview");
      image.remove();
      const placeholderSize = document.createElement("strong");
      placeholderSize.textContent = `${slot.width}×${slot.height}`;
      const placeholderKind = document.createElement("small");
      placeholderKind.textContent = "Sem prévia";
      preview.prepend(placeholderSize, placeholderKind);
    });
    preview.append(image);
  } else {
    preview.classList.add("no-preview");
    const placeholderSize = document.createElement("strong");
    placeholderSize.textContent = `${slot.width}×${slot.height}`;
    const placeholderKind = document.createElement("small");
    placeholderKind.textContent = slot.visible === false ? "Reserva" : (slot.kind || "Espaço");
    preview.append(placeholderSize, placeholderKind);
  }
  const number = document.createElement("span");
  number.className = "ad-number";
  number.textContent = slot.manual ? "M" : `#${slot.index}`;
  preview.append(number);
  return preview;
}

function createAdCard(slot) {
  const applied = creativeFor(slot);
  const configured = Boolean(applied.creative);
  const card = document.createElement("article");
  card.className = `ad-card${configured ? " is-configured" : ""}${isolatedSlotKey === slot.slotKey ? " is-isolated" : ""}`;
  card.append(createPreview(slot, configured));

  const body = document.createElement("div");
  body.className = "ad-body";
  const head = document.createElement("div");
  head.className = "ad-head";
  const title = document.createElement("div");
  title.className = "ad-title";
  const strong = document.createElement("strong");
  strong.textContent = `${slot.width} × ${slot.height}`;
  const meta = document.createElement("small");
  meta.textContent = slot.manual
    ? "Formato salvo para este site"
    : `${slot.locationLabel || "Página"} · ${slot.kind || "Elemento"}${slot.visible === false ? " · aguardando mídia" : ""}`;
  title.append(strong, meta);
  head.append(title);
  if (configured) {
    const badge = document.createElement("span");
    badge.className = "configured-badge";
    badge.textContent = applied.scope === "slot" ? "Individual" : "Por tamanho";
    head.append(badge);
  }

  const actions = document.createElement("div");
  actions.className = "card-actions";
  if (!slot.manual) {
    const locate = createButton("⌖ Localizar", "locate-button", async () => {
      await askPage({ type: "PRINTS_DEMO_OPL_FOCUS_SLOT", slotKey: slot.slotKey });
      setStatus(`Anúncio #${slot.index} destacado na página.`);
    });
    locate.disabled = slot.visible === false;
    actions.append(locate);
    actions.append(createButton(isolatedSlotKey === slot.slotKey ? "✓ Isolado" : "Isolar", isolatedSlotKey === slot.slotKey ? "is-active" : "", async () => {
      const response = await askPage({ type: "PRINTS_DEMO_OPL_SET_ISOLATED", slotKey: isolatedSlotKey === slot.slotKey ? "" : slot.slotKey });
      isolatedSlotKey = response?.isolatedSlotKey || "";
      render();
      setStatus(isolatedSlotKey ? `Exibindo apenas o anúncio #${slot.index}.` : "Todos os anúncios estão visíveis.");
    }));
  }
  const sameSizeCount = detectedSlots.filter((item) => item.width === slot.width && item.height === slot.height).length;
  const uploadRow = document.createElement("div");
  uploadRow.className = "upload-row";
  const scopeSelect = document.createElement("select");
  scopeSelect.setAttribute("aria-label", "Onde aplicar o criativo");
  const individualOption = document.createElement("option");
  individualOption.value = "slot";
  individualOption.textContent = "Somente este espaço";
  const sizeOption = document.createElement("option");
  sizeOption.value = "size";
  sizeOption.textContent = `Todos ${slot.width}×${slot.height}${sameSizeCount > 1 ? ` (${sameSizeCount})` : ""}`;
  if (!slot.manual) scopeSelect.append(individualOption);
  scopeSelect.append(sizeOption);
  scopeSelect.value = slot.manual ? "size" : (applied.scope || "slot");
  uploadRow.append(scopeSelect, createUpload(configured ? "Trocar imagem" : "Escolher imagem", (file) => assignCreative(slot, scopeSelect.value, file)));

  body.append(head);
  if (actions.childElementCount) body.append(actions);
  body.append(uploadRow);
  if (configured) body.append(createCreativeOptions(slot, applied));
  card.append(body);
  return card;
}

function createCreativeOptions(slot, applied) {
  const wrapper = document.createElement("div");
  wrapper.className = "creative-options";
  const left = document.createElement("div");
  left.style.minWidth = "0";
  const meta = document.createElement("div");
  meta.className = "creative-meta";
  meta.textContent = `${applied.creative.name} · ${applied.creative.creativeWidth}×${applied.creative.creativeHeight}`;
  meta.title = applied.creative.name;
  const select = document.createElement("select");
  select.setAttribute("aria-label", "Modo de encaixe");
  [["stretch", "Esticar"], ["contain", "Conter"], ["cover", "Cobrir"]].forEach(([value, text]) => {
    const option = document.createElement("option"); option.value = value; option.textContent = text; select.append(option);
  });
  select.value = applied.creative.fillMode || "stretch";
  select.addEventListener("change", async () => { applied.creative.fillMode = select.value; await saveConfig(); setStatus("Encaixe atualizado."); });
  left.append(meta, select);

  const right = document.createElement("div");
  right.style.display = "grid";
  right.style.gap = "5px";
  const resize = document.createElement("label");
  resize.className = "resize-check";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = Boolean(applied.creative.resizeSlot);
  checkbox.addEventListener("change", async () => { applied.creative.resizeSlot = checkbox.checked; await saveConfig(); setStatus(checkbox.checked ? "Usando tamanho real do criativo." : "Mantendo o tamanho do espaço."); });
  resize.append(checkbox, document.createTextNode("Tamanho real"));
  const remove = createButton("Remover", "remove-button", async () => {
    const collection = applied.scope === "slot" ? currentProfile().slotReplacements : currentProfile().sizeReplacements;
    const assetId = collection[applied.storageKey]?.assetId;
    delete collection[applied.storageKey];
    await saveConfig();
    await deleteUnusedAsset(assetId);
    await requestPageState();
    setStatus("Criativo removido.");
  });
  right.append(resize, remove);
  wrapper.append(left, right);
  return wrapper;
}

function render() {
  const profile = currentProfile();
  document.body.classList.toggle("is-disabled", !profile.enabled);
  els.enabled.checked = profile.enabled !== false;
  els.identifyAds.classList.toggle("is-active", identifyMode);
  els.identifyAds.querySelector("strong").textContent = identifyMode ? "Ocultar etiquetas" : "Identificar espaços";
  els.pickAd.classList.toggle("is-active", pickerMode);
  els.pickAd.querySelector("strong").textContent = pickerMode ? "Cancelar seleção" : "Selecionar na página";
  els.identifyAds.disabled = !profile.enabled;
  els.pickAd.disabled = !profile.enabled;
  els.detectAgain.disabled = !profile.enabled;
  els.mobileBarEnabled.checked = Boolean(profile.mobileBar.enabled);
  els.mobileBarTheme.value = profile.mobileBar.theme || "dark";
  els.mobileBarText.value = profile.mobileBar.text || "";

  const filter = els.adFilter.value.trim().toLowerCase();
  const detectedSizeKeys = new Set(detectedSlots.map((slot) => sizeKey(slot.width, slot.height)));
  const savedFormats = Object.keys(profile.sizeReplacements).filter((key) => !detectedSizeKeys.has(key)).map((key) => {
    const [width, height] = key.split("x").map(Number);
    return { width, height, slotKey: `manual-${key}`, index: "manual", kind: "Formato salvo", top: 0, left: 0, manual: true };
  });
  const displayedSlots = [...detectedSlots, ...savedFormats];
  const filtered = displayedSlots.filter((slot) => !filter || sizeKey(slot.width, slot.height).includes(filter) || String(slot.index).includes(filter));
  const configured = detectedSlots.filter((slot) => creativeFor(slot).creative).length;
  els.foundCount.textContent = detectedSlots.length;
  els.configuredCount.textContent = configured;
  const visibleSlots = detectedSlots.filter((slot) => slot.visible !== false).length;
  els.visibleCount.textContent = isolatedSlotKey ? Math.min(1, visibleSlots) : visibleSlots;
  els.adList.textContent = "";
  if (!filtered.length) {
    els.adList.append(els.emptyTemplate.content.cloneNode(true));
    return;
  }
  filtered.forEach((slot) => els.adList.append(createAdCard(slot)));
}

els.enabled.addEventListener("change", async () => {
  currentProfile().enabled = els.enabled.checked;
  if (!currentProfile().enabled) identifyMode = false;
  await saveConfig();
  render();
  setStatus(currentProfile().enabled ? "Extensão ativada neste site." : "Extensão desativada neste site.");
});

els.identifyAds.addEventListener("click", async () => {
  const response = await askPage({ type: "PRINTS_DEMO_OPL_SET_IDENTIFY", enabled: !identifyMode });
  identifyMode = Boolean(response?.identifyMode);
  render();
  setStatus(identifyMode ? "Identificadores temporários exibidos na página." : "Identificadores ocultados.");
});

els.pickAd.addEventListener("click", async () => {
  const response = await askPage({ type: "PRINTS_DEMO_OPL_SET_PICKER", enabled: !pickerMode });
  pickerMode = Boolean(response?.pickerMode);
  render();
  setStatus(pickerMode ? "Clique no anúncio desejado dentro da página." : "Seleção manual cancelada.");
});

els.detectAgain.addEventListener("click", async () => {
  setStatus("Buscando anúncios…");
  await askPage({ type: "PRINTS_DEMO_OPL_REFRESH" });
  await requestPageState();
});

els.adFilter.addEventListener("input", render);

els.mobileBarEnabled.addEventListener("change", async () => {
  currentProfile().mobileBar.enabled = els.mobileBarEnabled.checked;
  await saveConfig();
  setStatus(els.mobileBarEnabled.checked ? "Barra mobile ativada." : "Barra mobile desativada.");
});

els.mobileBarTheme.addEventListener("change", async () => {
  currentProfile().mobileBar.theme = els.mobileBarTheme.value;
  await saveConfig();
  setStatus("Estilo da barra atualizado.");
});

els.mobileBarText.addEventListener("input", () => {
  window.clearTimeout(mobileTextTimer);
  mobileTextTimer = window.setTimeout(async () => {
    currentProfile().mobileBar.text = els.mobileBarText.value.trim();
    await saveConfig();
    setStatus("Texto da barra atualizado.");
  }, 400);
});

els.customFile.addEventListener("change", async () => {
  const width = Number(els.customW.value);
  const height = Number(els.customH.value);
  const file = els.customFile.files?.[0];
  if (!file) return;
  if (!width || !height || width > 4000 || height > 4000) {
    setStatus("Informe largura e altura entre 1 e 4000.", true);
    els.customFile.value = "";
    return;
  }
  const pseudoSlot = { width, height, slotKey: `manual-${sizeKey(width, height)}`, index: "manual" };
  await assignCreative(pseudoSlot, "size", file);
  const profile = currentProfile();
  if (!profile.customSizes.some(([w, h]) => w === width && h === height)) profile.customSizes.push([width, height]);
  await saveConfig();
  els.customW.value = "";
  els.customH.value = "";
  els.customFile.value = "";
});

els.clearAll.addEventListener("click", async () => {
  if (!confirm("Remover todos os criativos configurados para este site?")) return;
  const profile = currentProfile();
  const ids = [...allAssetIds(profile)];
  config.siteProfiles[siteKey] = { ...defaultProfile(), mobileBar: profile.mobileBar };
  await saveConfig();
  if (ids.length) await chrome.runtime.sendMessage({ type: "PRINTS_DEMO_ASSET_DELETE", ids }).catch(() => {});
  ids.forEach((id) => assetCache.delete(id));
  await requestPageState();
  setStatus("Criativos deste site removidos.");
});

Promise.all([loadConfig(), getTargetTabId()]).then(requestPageState).catch((error) => {
  setStatus(error?.message || "Não foi possível iniciar a extensão.", true);
  render();
});
