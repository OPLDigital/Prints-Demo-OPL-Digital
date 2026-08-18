const STORAGE_KEY = "printsDemoOplConfig";
const ROOT_ATTR = "data-prints-demo-opl-id";
const SLOT_ATTR = "data-prints-demo-opl-slot-key";
const TOLERANCE = 4;
const MOBILE_BAR_ID = "prints-demo-opl-mobile-bar";
const MARKER_CLASS = "prints-demo-opl-marker";
const PICKER_CLASS = "prints-demo-opl-picker-ui";
const OWNED_SELECTOR = `[data-prints-demo-opl-replacement='true'], .${MARKER_CLASS}, .${PICKER_CLASS}, #${MOBILE_BAR_ID}`;
const CANDIDATE_SELECTOR = [
  "iframe", "img", "ins", "object", "embed", "amp-ad", "video", "canvas",
  "[data-ad-slot]", "[data-ad-client]", "[data-google-query-id]", "[data-google-container-id]",
  "[id*='google_ads' i]", "[id*='ad-' i]", "[id^='ad_' i]", "[class*='adsbygoogle' i]",
  "[class*='ad-slot' i]", "[class*='adunit' i]", "[class*='advert' i]", "[class*='banner' i]",
  "[id*='sponsor' i]", "[class*='sponsor' i]", "[id*='publicidade' i]", "[class*='publicidade' i]",
  "[id*='leaderboard' i]", "[class*='leaderboard' i]", "[id*='billboard' i]", "[class*='billboard' i]",
  "[id*='mrec' i]", "[class*='mrec' i]", "[aria-label*='advert' i]", "[aria-label*='publicidade' i]"
].join(",");

const DEFAULT_SIZES = [
  [300, 250], [320, 480], [320, 50], [336, 280], [300, 600], [160, 600],
  [728, 90], [970, 250], [250, 250], [320, 100], [970, 90], [468, 60],
  [300, 50], [320, 250], [320, 320], [320, 400], [360, 300], [414, 125],
  [120, 600], [120, 240]
];

const AD_WORD_PATTERN = /(^|[^a-z0-9])(ad|ads|adunit|adslot|adsbygoogle|advert|advertising|banner|billboard|leaderboard|mrec|rectangle|halfpage|skyscraper|interstitial|dfp|gpt|pub|publicidade|anuncio|anúncio|patrocinado|sponsor|sponsored|doubleclick|googlesyndication|taboola|outbrain|teads|criteo)([^a-z0-9]|$)/i;
const AD_URL_PATTERN = /(doubleclick|googlesyndication|googleadservices|securepubads|pagead|adservice|adnxs|criteo|taboola|outbrain|teads|rubiconproject|pubmatic|openx|smartadserver|yieldmo|amazon-adsystem|media\.net|serving-sys|flashtalking)/i;

let config = { version: 2, siteProfiles: {} };
let observer = null;
let scanTimer = null;
let scanIdleHandle = null;
let idCounter = 0;
let identifyMode = false;
let identifyTimer = null;
let isolatedSlotKey = "";
let assetCache = new Map();
let slotRegistry = new Map();
let lastSignature = "";
let markerFrame = null;
let pickerMode = false;
let pickerTarget = null;
let manualElements = new Map();

function siteKey() {
  return location.origin === "null" ? `file://${location.pathname.split("/").slice(0, 2).join("/")}` : location.origin;
}

function profile() {
  const stored = config.siteProfiles?.[siteKey()] || {};
  return {
    enabled: stored.enabled !== false,
    sizeReplacements: stored.sizeReplacements || {},
    slotReplacements: stored.slotReplacements || {},
    customSizes: stored.customSizes || [],
    mobileBar: { enabled: false, theme: "dark", text: "", ...(stored.mobileBar || {}) }
  };
}

function sizeKey(width, height) {
  return `${width}x${height}`;
}

function knownAdSizes() {
  const map = new Map();
  [...DEFAULT_SIZES, ...profile().customSizes].forEach(([width, height]) => map.set(sizeKey(width, height), [width, height]));
  Object.keys(profile().sizeReplacements).forEach((key) => {
    const [width, height] = key.split("x").map(Number);
    if (width && height) map.set(key, [width, height]);
  });
  return [...map.values()];
}

function isKnownAdSize(width, height) {
  return knownAdSizes().some(([targetWidth, targetHeight]) => Math.abs(width - targetWidth) <= TOLERANCE && Math.abs(height - targetHeight) <= TOLERANCE);
}

function isPlausibleResponsiveSize(width, height) {
  if (isKnownAdSize(width, height)) return true;
  if (width < 100 || height < 40 || width > 2000 || height > 1400) return false;
  const ratio = width / height;
  return knownAdSizes().some(([targetWidth, targetHeight]) => {
    const targetRatio = targetWidth / targetHeight;
    const scale = width / targetWidth;
    return Math.abs(ratio - targetRatio) / targetRatio <= 0.055 && scale >= 0.6 && scale <= 1.65;
  });
}

function collectCandidates() {
  manualElements.forEach((_size, element) => { if (!element.isConnected) manualElements.delete(element); });
  const candidates = new Set(manualElements.keys());
  const roots = [document];
  for (let rootIndex = 0; rootIndex < roots.length; rootIndex += 1) {
    const root = roots[rootIndex];
    root.querySelectorAll?.(CANDIDATE_SELECTOR).forEach((element) => candidates.add(element));
    root.querySelectorAll?.("*").forEach((element) => {
      if (element.shadowRoot && !roots.includes(element.shadowRoot)) roots.push(element.shadowRoot);
    });
  }
  return [...candidates];
}

async function loadConfig() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const stored = result[STORAGE_KEY] || {};
  config = stored.version === 2
    ? { version: 2, siteProfiles: stored.siteProfiles || {} }
    : { version: 2, siteProfiles: {} };
  await hydrateAssets();
}

async function hydrateAssets() {
  const current = profile();
  const ids = [...new Set([...Object.values(current.sizeReplacements), ...Object.values(current.slotReplacements)].map((item) => item?.assetId).filter(Boolean))];
  const missing = ids.filter((id) => !assetCache.has(id));
  if (!missing.length) return;
  const assets = await chrome.runtime.sendMessage({ type: "PRINTS_DEMO_ASSET_GET", ids: missing }).catch(() => ({}));
  Object.entries(assets || {}).forEach(([id, asset]) => { if (asset?.dataUrl) assetCache.set(id, asset); });
}

function replacementFor(slotKeyValue, width, height) {
  const current = profile();
  const creative = current.slotReplacements[slotKeyValue] || current.sizeReplacements[sizeKey(width, height)];
  if (!creative) return null;
  const asset = assetCache.get(creative.assetId);
  if (!asset?.dataUrl) return null;
  const slotWidth = width;
  const slotHeight = height;
  return {
    key: sizeKey(width, height),
    creative: { ...creative, dataUrl: asset.dataUrl },
    renderWidth: creative.resizeSlot && creative.creativeWidth ? creative.creativeWidth : slotWidth,
    renderHeight: creative.resizeSlot && creative.creativeHeight ? creative.creativeHeight : slotHeight
  };
}

function configSignature() {
  const current = profile();
  return JSON.stringify({ enabled: current.enabled, size: current.sizeReplacements, slots: current.slotReplacements, isolatedSlotKey });
}

function parseCssPixels(value) {
  if (!value || value === "auto") return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getElementSize(element) {
  const rect = element.getBoundingClientRect();
  const computed = window.getComputedStyle(element);
  return {
    width: Math.round(rect.width || parseCssPixels(computed.width) || Number(element.getAttribute("width")) || element.offsetWidth || 0),
    height: Math.round(rect.height || parseCssPixels(computed.height) || Number(element.getAttribute("height")) || element.offsetHeight || 0)
  };
}

function nodeSignalText(element) {
  return [
    element.id,
    typeof element.className === "string" ? element.className : "",
    element.getAttribute("aria-label"), element.getAttribute("title"), element.getAttribute("role"),
    element.getAttribute("src"), element.getAttribute("href"), element.getAttribute("data-src"),
    element.getAttribute("data-ad-slot"), element.getAttribute("data-ad-client"),
    element.getAttribute("data-google-query-id"), element.getAttribute("data-google-container-id")
  ].filter(Boolean).join(" ");
}

function parentAcrossShadow(element) {
  if (element?.parentElement) return element.parentElement;
  const root = element?.getRootNode?.();
  return root instanceof ShadowRoot ? root.host : null;
}

function hasAdSignal(element) {
  let current = element;
  for (let depth = 0; current instanceof HTMLElement && depth < 6; depth += 1) {
    const signal = nodeSignalText(current);
    if (AD_WORD_PATTERN.test(signal) || AD_URL_PATTERN.test(signal)) return true;
    current = parentAcrossShadow(current);
  }
  return false;
}

function isAdNetworkElement(element) {
  const signal = nodeSignalText(element);
  return AD_URL_PATTERN.test(signal) || element.matches?.("ins.adsbygoogle, iframe[id^='google_ads_iframe'], iframe[name^='google_ads_iframe']");
}

function isLikelyAdElement(element, width, height) {
  if (!(element instanceof HTMLElement) || element.closest(OWNED_SELECTOR)) return false;
  if (element.dataset.printsDemoOplHidden === "true") return false;
  const tag = element.tagName.toLowerCase();
  const attrWidth = Number(element.getAttribute("width")) || 0;
  const attrHeight = Number(element.getAttribute("height")) || 0;
  const known = width > 0 && height > 0 && isPlausibleResponsiveSize(width, height);
  const knownAttributes = attrWidth > 0 && attrHeight > 0 && isPlausibleResponsiveSize(attrWidth, attrHeight);
  const signal = hasAdSignal(element);
  const network = isAdNetworkElement(element);
  if (tag === "amp-ad") return true;
  if (tag === "ins") return signal || element.classList.contains("adsbygoogle");
  if (tag === "iframe") return network || signal || known || knownAttributes;
  if (["object", "embed"].includes(tag)) return known && (signal || network);
  return known && signal;
}

function findReplacementTarget(element, width, height) {
  let target = element;
  let current = parentAcrossShadow(element);
  for (let depth = 0; current instanceof HTMLElement && depth < 4; depth += 1) {
    const size = getElementSize(current);
    const closeWidth = Math.abs(size.width - width) <= 30;
    const closeHeight = Math.abs(size.height - height) <= 30;
    const directSignal = AD_WORD_PATTERN.test(nodeSignalText(current)) || AD_URL_PATTERN.test(nodeSignalText(current));
    if (closeWidth && closeHeight && directSignal) target = current;
    if ((!closeWidth || !closeHeight) && !directSignal) break;
    current = parentAcrossShadow(current);
  }
  return target;
}

function hasContextLabelText(element) {
  const text = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent || "").join(" ").trim();
  return /(publicidade|anuncio|anúncio|patrocinado|sponsored|continua depois)/i.test(text);
}

function findCreativeElement(element, width, height) {
  if (!(element instanceof HTMLElement)) return element;
  const nested = [...(element.querySelectorAll?.("iframe,img,ins,a,object,embed,amp-ad,div,span") || [])].reverse();
  for (const candidate of nested) {
    if (!(candidate instanceof HTMLElement) || candidate.closest(OWNED_SELECTOR) || hasContextLabelText(candidate)) continue;
    const size = getElementSize(candidate);
    if (Math.abs(size.width - width) > 30 || Math.abs(size.height - height) > 30) continue;
    if (isAdNetworkElement(candidate) || hasAdSignal(candidate) || isKnownAdSize(size.width, size.height)) return candidate;
  }
  return element;
}

function elementPath(element) {
  const parts = [];
  let current = element;
  for (let depth = 0; current instanceof HTMLElement && depth < 6; depth += 1) {
    let part = current.tagName.toLowerCase();
    if (current.id) part += `#${current.id}`;
    const adToken = [...current.classList].find((name) => AD_WORD_PATTERN.test(name));
    if (adToken) part += `.${adToken}`;
    const parent = parentAcrossShadow(current);
    if (!current.id && parent) {
      const siblings = [...parent.children].filter((node) => node.tagName === current.tagName);
      part += `:nth-of-type(${Math.max(1, siblings.indexOf(current) + 1)})`;
    }
    parts.unshift(part);
    if (current.id) break;
    current = parent;
  }
  return parts.join(">");
}

function stableHash(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function ensureSlotKey(element, width, height) {
  const target = findReplacementTarget(element, width, height);
  if (target.getAttribute(SLOT_ATTR)) return target.getAttribute(SLOT_ATTR);
  const seed = [siteKey(), sizeKey(width, height), nodeSignalText(target).slice(0, 160), elementPath(target)].join("|");
  const key = `slot-${stableHash(seed)}`;
  target.setAttribute(SLOT_ATTR, key);
  element.setAttribute(SLOT_ATTR, key);
  return key;
}

function extractBackgroundUrl(backgroundImage) {
  if (!backgroundImage || backgroundImage === "none") return "";
  return backgroundImage.match(/url\(["']?(.+?)["']?\)/)?.[1] || "";
}

function extractPreview(element) {
  const tag = element.tagName.toLowerCase();
  const image = tag === "img" ? element : element.querySelector?.("img");
  if (image instanceof HTMLImageElement) {
    return {
      previewUrl: image.currentSrc || image.src || image.getAttribute("data-src") || "",
      originalWidth: image.naturalWidth || Number(image.getAttribute("width")) || 0,
      originalHeight: image.naturalHeight || Number(image.getAttribute("height")) || 0,
      kind: tag === "img" ? "Imagem" : "Imagem interna"
    };
  }
  const backgroundUrl = extractBackgroundUrl(window.getComputedStyle(element).backgroundImage);
  return {
    previewUrl: backgroundUrl,
    originalWidth: 0,
    originalHeight: 0,
    kind: backgroundUrl ? "Background" : tag.toUpperCase(),
    sourceUrl: element.getAttribute("src") || element.getAttribute("data-src") || ""
  };
}

function pageLocationLabel(top, visible) {
  if (!visible) return "Reserva ainda não exibida";
  const documentHeight = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0, window.innerHeight);
  const center = top + window.innerHeight / 2;
  const progress = Math.max(0, Math.min(1, center / documentHeight));
  if (progress < 0.25) return "Topo da página";
  if (progress > 0.75) return "Final da página";
  return "Meio da página";
}

function registerSlot(element, width, height) {
  const target = findReplacementTarget(element, width, height);
  const slotKeyValue = ensureSlotKey(element, width, height);
  const rect = target.getBoundingClientRect();
  const preview = extractPreview(element);
  const visible = rect.width >= 20 && rect.height >= 20 && window.getComputedStyle(target).visibility !== "hidden";
  const top = Math.round(rect.top + window.scrollY);
  const left = Math.round(rect.left + window.scrollX);
  slotRegistry.set(slotKeyValue, {
    element: target,
    width,
    height,
    slotKey: slotKeyValue,
    tag: element.tagName.toLowerCase(),
    top,
    left,
    renderedWidth: Math.round(rect.width),
    renderedHeight: Math.round(rect.height),
    visible,
    locationLabel: pageLocationLabel(top, visible),
    previewUrl: preview.previewUrl || "",
    sourceUrl: preview.sourceUrl || "",
    originalWidth: preview.originalWidth || width,
    originalHeight: preview.originalHeight || height,
    kind: preview.kind
  });
  return { target, slotKeyValue };
}

function rememberStyle(element, property) {
  const key = `printsDemoOplOriginal${property.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())}`;
  if (element.dataset[key] !== undefined) return;
  element.dataset[key] = element.style.getPropertyValue(property);
  element.dataset[`${key}Priority`] = element.style.getPropertyPriority(property);
}

function restoreStyle(element, property) {
  const key = `printsDemoOplOriginal${property.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())}`;
  if (element.dataset[key] === undefined) return;
  const value = element.dataset[key];
  if (value) element.style.setProperty(property, value, element.dataset[`${key}Priority`] || "");
  else element.style.removeProperty(property);
  delete element.dataset[key];
  delete element.dataset[`${key}Priority`];
}

function hideOriginal(element) {
  if (element.dataset.printsDemoOplHidden === "true") return;
  rememberStyle(element, "display");
  element.dataset.printsDemoOplHidden = "true";
  element.style.setProperty("display", "none", "important");
}

function restoreOriginal(element) {
  restoreStyle(element, "display");
  ["width", "height", "min-width", "min-height", "max-width", "max-height", "overflow", "position", "clip-path"].forEach((property) => restoreStyle(element, property));
  delete element.dataset.printsDemoOplHidden;
  delete element.dataset.printsDemoOplSize;
}

function forceContainer(element, height) {
  ["min-height", "height", "max-height", "overflow", "position", "clip-path"].forEach((property) => rememberStyle(element, property));
  element.dataset.printsDemoOplForced = "true";
  element.style.setProperty("min-height", `${height}px`, "important");
  element.style.setProperty("height", "auto", "important");
  element.style.setProperty("max-height", "none", "important");
  element.style.setProperty("overflow", "visible", "important");
  element.style.setProperty("position", "relative", "important");
  element.style.setProperty("clip-path", "none", "important");
}

function removeReplacements() {
  document.querySelectorAll("[data-prints-demo-opl-hidden='true']").forEach((node) => { if (node instanceof HTMLElement) restoreOriginal(node); });
  document.querySelectorAll("[data-prints-demo-opl-replacement='true']").forEach((node) => node.remove());
  document.querySelectorAll("[data-prints-demo-opl-forced='true']").forEach((node) => {
    if (!(node instanceof HTMLElement)) return;
    ["min-height", "height", "max-height", "overflow", "position", "clip-path"].forEach((property) => restoreStyle(node, property));
    delete node.dataset.printsDemoOplForced;
  });
}

function createReplacement(match, slotKeyValue) {
  const layout = document.createElement("div");
  const wrapper = document.createElement("span");
  const image = document.createElement("img");
  layout.dataset.printsDemoOplReplacement = "true";
  layout.setAttribute(SLOT_ATTR, slotKeyValue);
  layout.style.cssText = `display:block!important;width:100%!important;height:${match.renderHeight}px!important;min-height:${match.renderHeight}px!important;overflow:visible!important;position:relative!important;clear:both!important;`;
  wrapper.dataset.printsDemoOplReplacement = "true";
  wrapper.setAttribute(SLOT_ATTR, slotKeyValue);
  wrapper.style.cssText = `display:block!important;width:${match.renderWidth}px!important;height:${match.renderHeight}px!important;overflow:hidden!important;position:relative!important;background:#fff!important;margin:0 auto!important;`;
  image.src = match.creative.dataUrl;
  image.alt = `Prints Demo OPL ${match.key}`;
  image.width = match.renderWidth;
  image.height = match.renderHeight;
  const objectFit = { stretch: "fill", contain: "contain", cover: "cover" }[match.creative.fillMode] || "fill";
  image.style.cssText = `display:block!important;width:100%!important;height:100%!important;object-fit:${objectFit}!important;border:0!important;margin:0!important;padding:0!important;`;
  wrapper.append(image);
  layout.append(wrapper);
  return layout;
}

function applyReplacement(element, match, width, height, slotKeyValue) {
  const target = findCreativeElement(element, width, height);
  if (target.dataset.printsDemoOplHidden === "true") return;
  const layout = createReplacement(match, slotKeyValue);
  const id = `opl-${Date.now()}-${idCounter++}`;
  target.setAttribute(ROOT_ATTR, id);
  layout.setAttribute(ROOT_ATTR, id);
  target.insertAdjacentElement("beforebegin", layout);
  target.dataset.printsDemoOplSize = match.key;
  target.setAttribute(SLOT_ATTR, slotKeyValue);
  if (match.creative.resizeSlot) {
    let current = target.parentElement;
    for (let depth = 0; current instanceof HTMLElement && depth < 4; depth += 1) {
      const size = getElementSize(current);
      if (Math.abs(size.width - width) <= 40 || Math.abs(size.height - height) <= 40) forceContainer(current, match.renderHeight);
      current = current.parentElement;
    }
  }
  hideOriginal(target);
}

function cleanRegistry() {
  slotRegistry.forEach((slot, key) => { if (!slot.element?.isConnected) slotRegistry.delete(key); });
}

function repairMissingReplacements() {
  document.querySelectorAll("[data-prints-demo-opl-hidden='true']").forEach((node) => {
    if (!(node instanceof HTMLElement)) return;
    const key = node.getAttribute(SLOT_ATTR);
    if (!key || (isolatedSlotKey && isolatedSlotKey !== key)) return;
    const replacement = document.querySelector(`[data-prints-demo-opl-replacement='true'][${SLOT_ATTR}='${key}']`);
    if (!replacement) restoreOriginal(node);
  });
}

function scanPage({ reset = false } = {}) {
  observer?.disconnect();
  try {
    const signature = configSignature();
    if (reset || signature !== lastSignature) {
      removeReplacements();
      lastSignature = signature;
    }
    cleanRegistry();
    repairMissingReplacements();
    if (!profile().enabled) {
      clearMarkers();
      return;
    }
    const processedTargets = new WeakSet();
    collectCandidates().forEach((element) => {
      if (!(element instanceof HTMLElement)) return;
      const storedManualSize = manualElements.get(element);
      const measured = getElementSize(element);
      const width = storedManualSize?.width || measured.width;
      const height = storedManualSize?.height || measured.height;
      if (width < 20 || height < 20 || (!storedManualSize && !isLikelyAdElement(element, width, height))) return;
      const { target, slotKeyValue } = registerSlot(element, width, height);
      if (processedTargets.has(target)) return;
      processedTargets.add(target);
      if (isolatedSlotKey && isolatedSlotKey !== slotKeyValue) {
        hideOriginal(findCreativeElement(target, width, height));
        return;
      }
      const match = replacementFor(slotKeyValue, width, height);
      if (match) applyReplacement(target, match, width, height, slotKeyValue);
    });
    renderMarkers();
    applyMobileBar();
  } finally {
    startObserver();
  }
}

function scheduleScan(options = {}) {
  window.clearTimeout(scanTimer);
  if (scanIdleHandle && "cancelIdleCallback" in window) window.cancelIdleCallback(scanIdleHandle);
  scanTimer = window.setTimeout(() => {
    const run = () => scanPage(options);
    if ("requestIdleCallback" in window) scanIdleHandle = window.requestIdleCallback(run, { timeout: 700 });
    else run();
  }, options.reset ? 40 : 280);
}

function detectedSlots() {
  cleanRegistry();
  const slots = [...slotRegistry.values()].map((slot) => {
    if (slot.element?.isConnected && slot.element.dataset.printsDemoOplHidden !== "true") {
      const rect = slot.element.getBoundingClientRect();
      if (rect.width >= 20 && rect.height >= 20) {
        slot.top = Math.round(rect.top + window.scrollY);
        slot.left = Math.round(rect.left + window.scrollX);
        slot.renderedWidth = Math.round(rect.width);
        slot.renderedHeight = Math.round(rect.height);
        slot.visible = window.getComputedStyle(slot.element).visibility !== "hidden";
        slot.locationLabel = pageLocationLabel(slot.top, slot.visible);
      } else {
        slot.visible = false;
        slot.locationLabel = pageLocationLabel(slot.top, false);
      }
    }
    return slot;
  }).sort((a, b) => Number(b.visible) - Number(a.visible) || a.top - b.top || a.left - b.left || a.width - b.width);

  const unique = [];
  const hiddenSizes = new Set();
  slots.forEach((slot) => {
    if (!slot.visible) {
      const key = sizeKey(slot.width, slot.height);
      if (hiddenSizes.has(key)) return;
      hiddenSizes.add(key);
    }
    const duplicate = unique.some((existing) => {
      if (!slot.visible || !existing.visible) return false;
      const samePosition = Math.abs(existing.top - slot.top) <= 8 && Math.abs(existing.left - slot.left) <= 8;
      const sameBox = Math.abs(existing.renderedWidth - slot.renderedWidth) <= 8 && Math.abs(existing.renderedHeight - slot.renderedHeight) <= 8;
      return samePosition && sameBox;
    });
    if (!duplicate) unique.push(slot);
  });

  return unique.slice(0, 60).map(({ element, ...slot }, index) => ({ ...slot, index: index + 1 }));
}

function clearMarkers() {
  document.querySelectorAll(`.${MARKER_CLASS}`).forEach((node) => node.remove());
}

function renderMarkers() {
  clearMarkers();
  if (!identifyMode || !profile().enabled) return;
  detectedSlots().forEach((slot) => {
    if (replacementFor(slot.slotKey, slot.width, slot.height)) return;
    const registrySlot = slotRegistry.get(slot.slotKey);
    const element = registrySlot?.element;
    if (!element?.isConnected || element.dataset.printsDemoOplHidden === "true") return;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const marker = document.createElement("div");
    marker.className = MARKER_CLASS;
    marker.dataset.slotKey = slot.slotKey;
    marker.textContent = `#${slot.index}  ·  ${slot.width}×${slot.height}`;
    marker.style.cssText = `position:fixed!important;left:${rect.left}px!important;top:${rect.top}px!important;width:${rect.width}px!important;height:${rect.height}px!important;z-index:2147483646!important;display:grid!important;place-items:center!important;border:3px solid #12c8ed!important;border-radius:7px!important;background:repeating-linear-gradient(135deg,rgba(2,16,23,.74) 0,rgba(2,16,23,.74) 9px,rgba(18,200,237,.22) 9px,rgba(18,200,237,.22) 18px)!important;color:#fff!important;box-shadow:inset 0 0 0 1px rgba(255,255,255,.18),0 8px 24px rgba(0,0,0,.3)!important;text-shadow:0 2px 5px #000!important;font:950 15px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif!important;letter-spacing:.02em!important;pointer-events:none!important;`;
    document.documentElement.append(marker);
  });
}

function scheduleMarkerUpdate() {
  if (!identifyMode || markerFrame) return;
  markerFrame = requestAnimationFrame(() => { markerFrame = null; renderMarkers(); });
}

function setIdentify(enabled) {
  identifyMode = Boolean(enabled) && profile().enabled;
  window.clearTimeout(identifyTimer);
  if (identifyMode) identifyTimer = window.setTimeout(() => { identifyMode = false; clearMarkers(); }, 120000);
  renderMarkers();
  return identifyMode;
}

function removePickerUi() {
  document.querySelectorAll(`.${PICKER_CLASS}`).forEach((node) => node.remove());
}

function choosePickerTarget(start) {
  if (!(start instanceof HTMLElement)) return null;
  const choices = [];
  let current = start;
  for (let depth = 0; current instanceof HTMLElement && depth < 8; depth += 1) {
    if (current.matches(OWNED_SELECTOR)) return null;
    const size = getElementSize(current);
    if (size.width >= 80 && size.height >= 40 && size.width <= 2000 && size.height <= 1400) {
      const tag = current.tagName.toLowerCase();
      let score = 0;
      if (tag === "iframe" || tag === "amp-ad" || tag === "ins") score += 120;
      if (hasAdSignal(current) || isAdNetworkElement(current)) score += 80;
      if (isPlausibleResponsiveSize(size.width, size.height)) score += 60;
      if (["img", "video", "canvas"].includes(tag)) score += 30;
      score -= depth * 3;
      choices.push({ element: current, size, score });
    }
    current = parentAcrossShadow(current);
  }
  return choices.sort((a, b) => b.score - a.score || (a.size.width * a.size.height) - (b.size.width * b.size.height))[0] || null;
}

function positionPickerOutline(choice) {
  const outline = document.querySelector(`.${PICKER_CLASS}[data-picker-outline='true']`);
  if (!outline || !choice?.element?.isConnected) return;
  const rect = choice.element.getBoundingClientRect();
  outline.style.left = `${rect.left}px`;
  outline.style.top = `${rect.top}px`;
  outline.style.width = `${rect.width}px`;
  outline.style.height = `${rect.height}px`;
  outline.textContent = `${Math.round(choice.size.width)}×${Math.round(choice.size.height)} · clique para selecionar`;
}

function onPickerMove(event) {
  pickerTarget = choosePickerTarget(event.composedPath?.()[0] || event.target);
  positionPickerOutline(pickerTarget);
}

function finishPicker() {
  pickerMode = false;
  pickerTarget = null;
  document.removeEventListener("pointermove", onPickerMove, true);
  document.removeEventListener("click", onPickerClick, true);
  document.removeEventListener("keydown", onPickerKeyDown, true);
  removePickerUi();
}

function onPickerClick(event) {
  const choice = pickerTarget || choosePickerTarget(event.composedPath?.()[0] || event.target);
  if (!choice) return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  const target = choice.element;
  const width = Math.round(choice.size.width);
  const height = Math.round(choice.size.height);
  manualElements.set(target, { width, height });
  target.dataset.printsDemoOplManual = "true";
  registerSlot(target, width, height);
  finishPicker();
  scanPage({ reset: true });
  focusSlot(ensureSlotKey(target, width, height));
}

function onPickerKeyDown(event) {
  if (event.key === "Escape") finishPicker();
}

function setPicker(enabled) {
  finishPicker();
  pickerMode = Boolean(enabled) && profile().enabled;
  if (!pickerMode) return false;
  setIdentify(false);
  const banner = document.createElement("div");
  banner.className = PICKER_CLASS;
  banner.textContent = "Prints Demo · Clique no anúncio que deseja adicionar · Esc para cancelar";
  banner.style.cssText = "position:fixed!important;top:14px!important;left:50%!important;transform:translateX(-50%)!important;z-index:2147483647!important;padding:11px 16px!important;border:1px solid rgba(255,255,255,.22)!important;border-radius:10px!important;background:#07141b!important;color:#fff!important;box-shadow:0 12px 36px rgba(0,0,0,.45)!important;font:800 13px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif!important;pointer-events:none!important;";
  const outline = document.createElement("div");
  outline.className = PICKER_CLASS;
  outline.dataset.pickerOutline = "true";
  outline.style.cssText = "position:fixed!important;z-index:2147483646!important;display:grid!important;place-items:center!important;border:3px solid #12c8ed!important;border-radius:8px!important;background:rgba(18,200,237,.16)!important;color:#fff!important;text-shadow:0 1px 3px #000!important;font:900 12px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif!important;pointer-events:none!important;transition:left .06s linear,top .06s linear,width .06s linear,height .06s linear!important;";
  document.documentElement.append(banner, outline);
  document.addEventListener("pointermove", onPickerMove, true);
  document.addEventListener("click", onPickerClick, true);
  document.addEventListener("keydown", onPickerKeyDown, true);
  return true;
}

function focusSlot(slotKeyValue) {
  const slot = slotRegistry.get(slotKeyValue);
  const replacement = document.querySelector(`[data-prints-demo-opl-replacement='true'][${SLOT_ATTR}='${slotKeyValue}']`);
  const element = replacement || slot?.element;
  if (!(element instanceof HTMLElement)) return false;
  element.scrollIntoView({ behavior: "auto", block: "center", inline: "center" });
  const pulse = document.createElement("div");
  pulse.className = MARKER_CLASS;
  pulse.style.cssText = "position:fixed!important;z-index:2147483647!important;border:4px solid #12c8ed!important;border-radius:10px!important;box-shadow:0 0 0 6px rgba(18,200,237,.2)!important;pointer-events:none!important;transition:opacity .35s ease!important;";
  const rect = element.getBoundingClientRect();
  pulse.style.left = `${rect.left}px`;
  pulse.style.top = `${rect.top}px`;
  pulse.style.width = `${Math.max(20, rect.width)}px`;
  pulse.style.height = `${Math.max(20, rect.height)}px`;
  document.documentElement.append(pulse);
  window.setTimeout(() => { pulse.style.opacity = "0"; window.setTimeout(() => pulse.remove(), 400); }, 1300);
  return true;
}

function applyMobileBar() {
  document.getElementById(MOBILE_BAR_ID)?.remove();
  const settings = profile().mobileBar;
  if (!profile().enabled || !settings.enabled) return;
  const light = settings.theme === "light";
  const bar = document.createElement("div");
  bar.id = MOBILE_BAR_ID;
  bar.textContent = settings.text || location.hostname.replace(/^www\./, "");
  bar.style.cssText = `position:fixed!important;left:50%!important;bottom:18px!important;transform:translateX(-50%)!important;z-index:2147483647!important;display:block!important;max-width:calc(100vw - 56px)!important;padding:7px 16px!important;border-radius:18px!important;background:${light ? "rgba(255,255,255,.96)" : "rgba(48,48,52,.92)"}!important;color:${light ? "#111" : "#fff"}!important;border:1px solid ${light ? "rgba(0,0,0,.1)" : "rgba(255,255,255,.16)"}!important;box-shadow:0 8px 24px rgba(0,0,0,.24)!important;font:500 12px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif!important;line-height:1!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;pointer-events:none!important;`;
  document.documentElement.append(bar);
}

function startObserver() {
  observer?.disconnect();
  observer = new MutationObserver((mutations) => {
    const externalChange = mutations.some((mutation) => {
      const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
      return !target?.closest?.(OWNED_SELECTOR);
    });
    if (externalChange) scheduleScan();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "src", "width", "height"] });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[STORAGE_KEY]) return;
  loadConfig().then(() => {
    if (!profile().enabled) {
      setIdentify(false);
      setPicker(false);
    }
    applyMobileBar();
    scheduleScan({ reset: true });
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "PRINTS_DEMO_OPL_GET_DETECTED") {
    scanPage();
    sendResponse({ slots: detectedSlots(), siteKey: siteKey(), hostname: location.hostname || "Arquivo local", identifyMode, pickerMode, isolatedSlotKey });
    return false;
  }
  if (message?.type === "PRINTS_DEMO_OPL_GET_SESSION") {
    sendResponse({ identifyMode, pickerMode, isolatedSlotKey });
    return false;
  }
  if (message?.type === "PRINTS_DEMO_OPL_SET_IDENTIFY") {
    if (message.enabled) setPicker(false);
    sendResponse({ identifyMode: setIdentify(message.enabled) });
    return false;
  }
  if (message?.type === "PRINTS_DEMO_OPL_SET_PICKER") {
    sendResponse({ pickerMode: setPicker(message.enabled) });
    return false;
  }
  if (message?.type === "PRINTS_DEMO_OPL_FOCUS_SLOT") {
    sendResponse({ ok: focusSlot(message.slotKey) });
    return false;
  }
  if (message?.type === "PRINTS_DEMO_OPL_SET_ISOLATED") {
    isolatedSlotKey = message.slotKey || "";
    scanPage({ reset: true });
    sendResponse({ isolatedSlotKey });
    return false;
  }
  if (message?.type === "PRINTS_DEMO_OPL_REFRESH") {
    loadConfig().then(() => { applyMobileBar(); scanPage({ reset: true }); sendResponse({ ok: true }); });
    return true;
  }
  return false;
});

loadConfig().then(() => {
  applyMobileBar();
  scanPage({ reset: true });
  window.addEventListener("scroll", () => { scheduleMarkerUpdate(); scheduleScan(); }, { passive: true });
  window.addEventListener("resize", () => { scheduleMarkerUpdate(); scheduleScan(); });
  [900, 2600, 6500].forEach((delay) => window.setTimeout(() => scheduleScan(), delay));
});
