const STORAGE_KEY = "printsDemoOplConfig";
const ROOT_ATTR = "data-prints-demo-opl-id";
const TOLERANCE = 4;

let config = {
  enabled: true,
  replacements: {},
  customSizes: []
};

let observer = null;
let scanTimer = null;
let idCounter = 0;
const MOBILE_BAR_ID = "prints-demo-opl-mobile-bar";
let lastReplacementSignature = "";

const DEFAULT_SIZES = [
  [300, 250],
  [320, 480],
  [320, 50],
  [336, 280],
  [300, 600],
  [160, 600],
  [728, 90],
  [970, 250],
  [250, 250],
  [320, 100]
];

const EXTRA_AD_SIZES = [
  [970, 90],
  [468, 60],
  [300, 50],
  [320, 250],
  [320, 320],
  [320, 400],
  [360, 300],
  [414, 125],
  [120, 600],
  [120, 240]
];

const AD_WORD_PATTERN = /(^|[^a-z0-9])(ad|ads|adunit|adslot|adsbygoogle|advert|advertising|banner|dfp|gpt|pub|publicidade|anuncio|patrocinado|sponsor|sponsored|doubleclick|googlesyndication|taboola|outbrain|teads|criteo)([^a-z0-9]|$)/i;
const AD_URL_PATTERN = /(doubleclick|googlesyndication|googleadservices|securepubads|pagead|adservice|adnxs|criteo|taboola|outbrain|teads|rubiconproject|pubmatic|openx|smartadserver|yieldmo|amazon-adsystem|media\.net|serving-sys|flashtalking)/i;

function sizeKey(width, height) {
  return `${width}x${height}`;
}

function knownAdSizes() {
  const map = new Map();
  [...DEFAULT_SIZES, ...EXTRA_AD_SIZES, ...(config.customSizes || [])].forEach(([width, height]) => {
    map.set(sizeKey(width, height), [width, height]);
  });
  Object.keys(config.replacements || {}).forEach((key) => {
    const [width, height] = key.split("x").map(Number);
    if (width && height) map.set(key, [width, height]);
  });
  return [...map.values()];
}

function isKnownAdSize(width, height) {
  return knownAdSizes().some(([targetW, targetH]) => {
    return Math.abs(width - targetW) <= TOLERANCE && Math.abs(height - targetH) <= TOLERANCE;
  });
}

function replacementEntries() {
  return Object.entries(config.replacements || {}).filter(([, value]) => value?.dataUrl);
}

function selectedOnlyIds() {
  return config.onlyAdIds || [];
}

function replacementSignature() {
  return JSON.stringify({
    enabled: Boolean(config.enabled),
    replacements: config.replacements || {},
    onlyAdIds: config.onlyAdIds || []
  });
}

function scheduleScan(options = {}) {
  const scanOptions = options?.reset ? { reset: true } : {};
  window.clearTimeout(scanTimer);
  scanTimer = window.setTimeout(() => scanPage(scanOptions), 180);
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

function parseCssPixels(value) {
  if (!value || value === "auto") return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getElementSize(element) {
  const rect = element.getBoundingClientRect();
  const computed = window.getComputedStyle(element);
  const attrWidth = Number(element.getAttribute("width"));
  const attrHeight = Number(element.getAttribute("height"));
  const cssWidth = parseCssPixels(computed.width);
  const cssHeight = parseCssPixels(computed.height);

  return {
    width: Math.round(rect.width || cssWidth || attrWidth || element.offsetWidth || 0),
    height: Math.round(rect.height || cssHeight || attrHeight || element.offsetHeight || 0)
  };
}

function findReplacement(width, height) {
  for (const [key, creative] of replacementEntries()) {
    const [slotW, slotH] = key.split("x").map(Number);
    if (Math.abs(width - slotW) <= TOLERANCE && Math.abs(height - slotH) <= TOLERANCE) {
      const renderW = creative.resizeSlot && creative.creativeWidth ? creative.creativeWidth : slotW;
      const renderH = creative.resizeSlot && creative.creativeHeight ? creative.creativeHeight : slotH;
      return { key, creative, slotW, slotH, renderW, renderH };
    }
  }
  return null;
}

function nodeSignalText(element) {
  return [
    element.id,
    typeof element.className === "string" ? element.className : "",
    element.getAttribute("aria-label"),
    element.getAttribute("title"),
    element.getAttribute("role"),
    element.getAttribute("src"),
    element.getAttribute("href"),
    element.getAttribute("data-src"),
    element.getAttribute("data-ad-slot"),
    element.getAttribute("data-ad-client"),
    element.getAttribute("data-google-query-id"),
    element.getAttribute("data-google-container-id")
  ].filter(Boolean).join(" ");
}

function hasAdSignal(element) {
  let current = element;
  let depth = 0;

  while (current instanceof HTMLElement && depth < 6) {
    const signalText = nodeSignalText(current);
    if (AD_WORD_PATTERN.test(signalText) || AD_URL_PATTERN.test(signalText)) return true;
    current = current.parentElement;
    depth += 1;
  }

  return false;
}

function isAdNetworkElement(element) {
  const signalText = nodeSignalText(element);
  return AD_URL_PATTERN.test(signalText) || element.matches?.("ins.adsbygoogle, iframe[id^='google_ads_iframe'], iframe[name^='google_ads_iframe']");
}

function isLikelyAdElement(element, width = 0, height = 0) {
  if (!(element instanceof HTMLElement)) return false;
  if (element.closest("[data-prints-demo-opl-replacement='true']")) return false;
  if (element.dataset.printsDemoOplHidden === "true") return false;

  const tag = element.tagName.toLowerCase();
  const hasKnownSize = width > 0 && height > 0 && isKnownAdSize(width, height);
  const hasSignal = hasAdSignal(element);
  const isNetwork = isAdNetworkElement(element);

  if (tag === "amp-ad") return true;
  if (tag === "ins") return hasSignal || element.classList.contains("adsbygoogle");
  if (tag === "iframe") return isNetwork || (hasKnownSize && hasSignal);
  if (["object", "embed"].includes(tag)) return hasKnownSize && (hasSignal || isNetwork);

  return hasKnownSize && hasSignal;
}

function createReplacementElement(source, match, width, height) {
  const wrapper = document.createElement("span");
  const image = document.createElement("img");
  const sourceDisplay = window.getComputedStyle(source).display;
  const renderWidth = match.renderW || width;
  const renderHeight = match.renderH || height;
  const objectFit = {
    stretch: "fill",
    contain: "contain",
    cover: "cover"
  }[match.creative.fillMode || "stretch"] || "fill";

  wrapper.dataset.printsDemoOplReplacement = "true";
  wrapper.dataset.printsDemoOplSize = match.key;
  wrapper.style.setProperty("display", sourceDisplay === "inline" ? "inline-block" : sourceDisplay || "block", "important");
  wrapper.style.setProperty("width", `${renderWidth}px`, "important");
  wrapper.style.setProperty("height", `${renderHeight}px`, "important");
  wrapper.style.setProperty("min-width", `${renderWidth}px`, "important");
  wrapper.style.setProperty("min-height", `${renderHeight}px`, "important");
  wrapper.style.setProperty("max-width", `${renderWidth}px`, "important");
  wrapper.style.setProperty("max-height", `${renderHeight}px`, "important");
  wrapper.style.setProperty("position", "relative", "important");
  wrapper.style.setProperty("overflow", "visible", "important");
  wrapper.style.setProperty("vertical-align", "top", "important");
  wrapper.style.setProperty("background", "#fff", "important");
  wrapper.style.setProperty("box-sizing", "content-box", "important");
  wrapper.style.setProperty("margin", "0 auto", "important");
  wrapper.style.setProperty("clear", "both", "important");

  image.src = match.creative.dataUrl;
  image.alt = `Prints Demo OPL ${match.key}`;
  image.width = renderWidth;
  image.height = renderHeight;
  image.style.setProperty("display", "block", "important");
  image.style.setProperty("width", `${renderWidth}px`, "important");
  image.style.setProperty("height", `${renderHeight}px`, "important");
  image.style.setProperty("min-width", `${renderWidth}px`, "important");
  image.style.setProperty("min-height", `${renderHeight}px`, "important");
  image.style.setProperty("max-width", `${renderWidth}px`, "important");
  image.style.setProperty("max-height", `${renderHeight}px`, "important");
  image.style.setProperty("object-fit", objectFit, "important");
  image.style.setProperty("border", "0", "important");
  image.style.setProperty("margin", "0", "important");
  image.style.setProperty("padding", "0", "important");

  wrapper.append(image);
  return wrapper;
}

function findReplacementTarget(element, width, height) {
  let target = element;
  let current = element.parentElement;
  let depth = 0;

  while (current instanceof HTMLElement && depth < 5) {
    const size = getElementSize(current);
    const closeWidth = Math.abs(size.width - width) <= 30;
    const closeHeight = Math.abs(size.height - height) <= 30;
    const currentHasAdSignal = hasAdSignal(current);

    if ((closeWidth && closeHeight) || currentHasAdSignal) {
      target = current;
    }

    if (!closeWidth && !closeHeight && !currentHasAdSignal) break;
    current = current.parentElement;
    depth += 1;
  }

  return target;
}

function hasContextLabelText(element) {
  const ownText = [...element.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent || "")
    .join(" ")
    .trim();

  return /(publicidade|anuncio|anúncio|patrocinado|sponsored|continua depois)/i.test(ownText);
}

function findCreativeElement(element, width, height) {
  if (!(element instanceof HTMLElement)) return element;

  const nestedCandidates = [...(element.querySelectorAll?.("iframe,img,ins,a,object,embed,amp-ad,div,span") || [])].reverse();
  for (const candidate of nestedCandidates) {
    if (!(candidate instanceof HTMLElement)) continue;
    if (candidate.closest("[data-prints-demo-opl-replacement='true']")) continue;
    if (hasContextLabelText(candidate)) continue;

    const size = getElementSize(candidate);
    const closeWidth = Math.abs(size.width - width) <= 30;
    const closeHeight = Math.abs(size.height - height) <= 30;
    if (!closeWidth || !closeHeight) continue;
    if (isAdNetworkElement(candidate) || hasAdSignal(candidate) || isKnownAdSize(size.width, size.height)) {
      return candidate;
    }
  }

  return element;
}

function rememberStyle(element, property) {
  const key = `printsDemoOplOriginal${property.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())}`;
  if (element.dataset[key] === undefined) {
    element.dataset[key] = element.style.getPropertyValue(property);
    element.dataset[`${key}Priority`] = element.style.getPropertyPriority(property);
  }
}

function restoreStyle(element, property) {
  const key = `printsDemoOplOriginal${property.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())}`;
  if (element.dataset[key] === undefined) return;
  const value = element.dataset[key];
  const priority = element.dataset[`${key}Priority`] || "";
  if (value) {
    element.style.setProperty(property, value, priority);
  } else {
    element.style.removeProperty(property);
  }
  delete element.dataset[key];
  delete element.dataset[`${key}Priority`];
}

function forceBoxSize(element, width, height) {
  ["width", "height", "min-width", "min-height", "max-width", "max-height", "overflow", "display", "position", "clip-path"].forEach((property) => {
    rememberStyle(element, property);
  });
  element.style.setProperty("width", `${width}px`, "important");
  element.style.setProperty("height", `${height}px`, "important");
  element.style.setProperty("min-width", `${width}px`, "important");
  element.style.setProperty("min-height", `${height}px`, "important");
  element.style.setProperty("max-width", `${width}px`, "important");
  element.style.setProperty("max-height", `${height}px`, "important");
  element.style.setProperty("overflow", "visible", "important");
  element.style.setProperty("display", "block", "important");
  element.style.setProperty("position", "relative", "important");
  element.style.setProperty("clip-path", "none", "important");
}

function restoreForcedBox(element) {
  ["width", "height", "min-width", "min-height", "max-width", "max-height", "overflow", "display", "position", "clip-path"].forEach((property) => {
    restoreStyle(element, property);
  });
}

function hideOriginal(element) {
  if (element.dataset.printsDemoOplHidden === "true") return;
  element.dataset.printsDemoOplOriginalDisplay = element.style.display;
  element.dataset.printsDemoOplHidden = "true";
  element.style.display = "none";
}

function restoreOriginal(element) {
  const originalDisplay = element.dataset.printsDemoOplOriginalDisplay || "";
  element.style.display = originalDisplay;
  restoreForcedBox(element);
  element.parentElement?.querySelectorAll?.("[data-prints-demo-opl-forced='true']").forEach((node) => {
    restoreForcedBox(node);
    delete node.dataset.printsDemoOplForced;
  });
  let current = element.parentElement;
  let depth = 0;
  while (current instanceof HTMLElement && depth < 5) {
    if (current.dataset.printsDemoOplForced === "true") {
      restoreForcedBox(current);
      delete current.dataset.printsDemoOplForced;
    }
    current = current.parentElement;
    depth += 1;
  }
  delete element.dataset.printsDemoOplOriginalDisplay;
  delete element.dataset.printsDemoOplHidden;
}

function removeReplacements() {
  document.querySelectorAll("[data-prints-demo-opl-hidden='true']").forEach((node) => {
    if (node instanceof HTMLElement) restoreOriginal(node);
  });
  document.querySelectorAll("[data-prints-demo-opl-replacement='true']").forEach((node) => {
    const sourceId = node.getAttribute(ROOT_ATTR);
    const source = sourceId ? document.querySelector(`[${ROOT_ATTR}='${sourceId}'][data-prints-demo-opl-hidden='true']`) : null;
    if (source) restoreOriginal(source);
    node.remove();
  });
}

function slotIdSeed(element, width, height) {
  return [
    sizeKey(width, height),
    element.tagName.toLowerCase(),
    nodeSignalText(element).slice(0, 80),
    element.getAttribute("src") || element.getAttribute("data-src") || ""
  ].join("|");
}

function ensureSlotId(element, width, height) {
  const target = findReplacementTarget(element, width, height);
  if (target.dataset.printsDemoOplSlotId) return target.dataset.printsDemoOplSlotId;

  const seed = slotIdSeed(target, width, height);
  const sameSeedCount = [...document.querySelectorAll("[data-prints-demo-opl-slot-seed]")].filter((node) => {
    return node instanceof HTMLElement && node.dataset.printsDemoOplSlotSeed === seed;
  }).length;
  const slotId = `slot-${Date.now()}-${idCounter++}-${sameSeedCount}`;
  target.dataset.printsDemoOplSlotSeed = seed;
  target.dataset.printsDemoOplSlotId = slotId;
  element.dataset.printsDemoOplSlotId = slotId;
  return slotId;
}

function mobileBarText() {
  return config.mobileBar?.text || location.hostname.replace(/^www\./, "");
}

function applyMobileBar() {
  document.getElementById(MOBILE_BAR_ID)?.remove();
  if (!config.enabled || !config.mobileBar?.enabled) return;

  const bar = document.createElement("div");
  const isLight = config.mobileBar.theme === "light";

  bar.id = MOBILE_BAR_ID;
  bar.textContent = mobileBarText();
  bar.style.setProperty("position", "fixed", "important");
  bar.style.setProperty("left", "50%", "important");
  bar.style.setProperty("bottom", "18px", "important");
  bar.style.setProperty("transform", "translateX(-50%)", "important");
  bar.style.setProperty("z-index", "2147483647", "important");
  bar.style.setProperty("display", "block", "important");
  bar.style.setProperty("max-width", "calc(100vw - 56px)", "important");
  bar.style.setProperty("padding", "7px 16px", "important");
  bar.style.setProperty("border-radius", "18px", "important");
  bar.style.setProperty("background", isLight ? "rgba(255, 255, 255, 0.96)" : "rgba(48, 48, 52, 0.92)", "important");
  bar.style.setProperty("color", isLight ? "#111111" : "#ffffff", "important");
  bar.style.setProperty("border", isLight ? "1px solid rgba(0, 0, 0, 0.1)" : "1px solid rgba(255, 255, 255, 0.16)", "important");
  bar.style.setProperty("box-shadow", "0 8px 24px rgba(0, 0, 0, 0.24)", "important");
  bar.style.setProperty("font", "500 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", "important");
  bar.style.setProperty("line-height", "1", "important");
  bar.style.setProperty("white-space", "nowrap", "important");
  bar.style.setProperty("overflow", "hidden", "important");
  bar.style.setProperty("text-overflow", "ellipsis", "important");
  bar.style.setProperty("pointer-events", "none", "important");

  document.documentElement.append(bar);
}

function extractUrlFromBackground(backgroundImage) {
  if (!backgroundImage || backgroundImage === "none") return "";
  const match = backgroundImage.match(/url\(["']?(.+?)["']?\)/);
  return match?.[1] || "";
}

function extractPreview(element) {
  const tag = element.tagName.toLowerCase();
  const image = tag === "img" ? element : element.querySelector?.("img");
  const computed = window.getComputedStyle(element);
  const backgroundUrl = extractUrlFromBackground(computed.backgroundImage);
  const sourceUrl = element.getAttribute("src") || element.getAttribute("data-src") || "";

  if (image instanceof HTMLImageElement) {
    return {
      previewUrl: image.currentSrc || image.src || image.getAttribute("data-src") || "",
      originalWidth: image.naturalWidth || Number(image.getAttribute("width")) || 0,
      originalHeight: image.naturalHeight || Number(image.getAttribute("height")) || 0,
      kind: tag === "img" ? "IMG" : "IMG interna"
    };
  }

  if (backgroundUrl) {
    return {
      previewUrl: backgroundUrl,
      originalWidth: 0,
      originalHeight: 0,
      kind: "Background"
    };
  }

  return {
    previewUrl: "",
    originalWidth: 0,
    originalHeight: 0,
    kind: tag.toUpperCase(),
    sourceUrl
  };
}

function applyReplacement(element, match, width, height) {
  const target = element;

  if (target.dataset.printsDemoOplSize === match.key && target.dataset.printsDemoOplHidden === "true") {
    return;
  }

  const existingId = target.getAttribute(ROOT_ATTR);
  if (existingId) {
    const existingReplacement = document.querySelector(`[data-prints-demo-opl-replacement='true'][${ROOT_ATTR}='${existingId}']`);
    existingReplacement?.remove();
  }

  const id = existingId || `opl-${Date.now()}-${idCounter++}`;
  target.setAttribute(ROOT_ATTR, id);

  const replacement = createReplacementElement(target, match, width, height);
  replacement.setAttribute(ROOT_ATTR, id);
  const layoutBox = document.createElement("div");
  layoutBox.dataset.printsDemoOplReplacement = "true";
  layoutBox.setAttribute(ROOT_ATTR, id);
  layoutBox.style.setProperty("display", "block", "important");
  layoutBox.style.setProperty("width", "100%", "important");
  layoutBox.style.setProperty("min-height", `${match.renderH}px`, "important");
  layoutBox.style.setProperty("height", `${match.renderH}px`, "important");
  layoutBox.style.setProperty("overflow", "visible", "important");
  layoutBox.style.setProperty("position", "relative", "important");
  layoutBox.style.setProperty("clear", "both", "important");
  layoutBox.append(replacement);
  target.insertAdjacentElement("beforebegin", layoutBox);
  target.dataset.printsDemoOplSize = match.key;

  if (match.creative.resizeSlot && target.parentElement) {
    forceBoxSize(target, match.renderW, match.renderH);

    let current = target.parentElement;
    let depth = 0;
    while (current instanceof HTMLElement && depth < 5) {
      const size = getElementSize(current);
      if (Math.abs(size.width - width) <= 40 || Math.abs(size.height - height) <= 40) {
        current.dataset.printsDemoOplForced = "true";
        rememberStyle(current, "min-height");
        rememberStyle(current, "height");
        rememberStyle(current, "max-height");
        rememberStyle(current, "overflow");
        rememberStyle(current, "position");
        rememberStyle(current, "clip-path");
        current.style.setProperty("min-height", `${match.renderH}px`, "important");
        current.style.setProperty("height", "auto", "important");
        current.style.setProperty("max-height", "none", "important");
        current.style.setProperty("overflow", "visible", "important");
        current.style.setProperty("position", "relative", "important");
        current.style.setProperty("clip-path", "none", "important");
      }
      current = current.parentElement;
      depth += 1;
    }
  }

  hideOriginal(target);
}

function hideAdOnly(element, slotId, width, height) {
  const target = findCreativeElement(element, width, height);
  if (target.dataset.printsDemoOplHidden === "true") return;
  const id = target.getAttribute(ROOT_ATTR) || `opl-filter-${Date.now()}-${idCounter++}`;
  target.setAttribute(ROOT_ATTR, id);
  target.dataset.printsDemoOplSize = sizeKey(width, height);
  target.dataset.printsDemoOplSlotId = slotId;
  hideOriginal(target);
}

function scanPage(options = {}) {
  observer?.disconnect();

  try {
    const signature = replacementSignature();
    if (options.reset || signature !== lastReplacementSignature) {
      removeReplacements();
      lastReplacementSignature = signature;
    }
    if (!config.enabled) return;

    const candidates = document.querySelectorAll("iframe,img,ins,div,section,aside,article,a,object,embed,amp-ad");
    const processedTargets = new Set();
    candidates.forEach((element) => {
      const { width, height } = getElementSize(element);
      if (width < 20 || height < 20) return;
      if (!isLikelyAdElement(element, width, height)) return;
      const target = findReplacementTarget(element, width, height);
      const slotId = ensureSlotId(element, width, height);
      const onlyIds = selectedOnlyIds();
      if (processedTargets.has(target)) return;
      processedTargets.add(target);

      if (onlyIds.length && !onlyIds.includes(slotId)) {
        hideAdOnly(element, slotId, width, height);
        return;
      }

      const match = findReplacement(width, height);
      if (!match) return;
      applyReplacement(findCreativeElement(element, width, height), match, width, height);
    });
  } finally {
    startObserver();
  }
}

function detectVisibleAds() {
  const seen = new Set();
  const detected = [];
  const candidates = document.querySelectorAll("iframe,img,ins,div,section,aside,article,a,object,embed,amp-ad");

  candidates.forEach((element) => {
    if (!(element instanceof HTMLElement)) return;
    if (element.closest("[data-prints-demo-opl-replacement='true']")) return;

    let width = 0;
    let height = 0;
    if (element.dataset.printsDemoOplSize) {
      [width, height] = element.dataset.printsDemoOplSize.split("x").map(Number);
    } else {
      const size = getElementSize(element);
      width = size.width;
      height = size.height;
      if (!isLikelyAdElement(element, width, height)) return;
    }

    if (width < 20 || height < 20) return;
    const rect = element.getBoundingClientRect();
    const key = sizeKey(width, height);
    const preview = extractPreview(element);
    const top = Math.round(rect.top + window.scrollY);
    const left = Math.round(rect.left + window.scrollX);
    const slotId = ensureSlotId(element, width, height);
    const fingerprint = slotId;

    if (seen.has(fingerprint)) return;
    seen.add(fingerprint);

    detected.push({
      width,
      height,
      key,
      slotId,
      tag: element.tagName.toLowerCase(),
      top,
      left,
      previewUrl: preview.previewUrl,
      sourceUrl: preview.sourceUrl || "",
      originalWidth: preview.originalWidth || width,
      originalHeight: preview.originalHeight || height,
      kind: preview.kind
    });
  });

  return detected
    .sort((a, b) => a.top - b.top || a.left - b.left || a.width - b.width || a.height - b.height)
    .slice(0, 30);
}

function startObserver() {
  observer?.disconnect();
  observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["style", "class", "src", "width", "height"]
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[STORAGE_KEY]) return;
  config = {
    ...config,
    ...(changes[STORAGE_KEY].newValue || {})
  };
  config.onlyAdIds ||= [];
  config.mobileBar ||= { enabled: false, theme: "dark", text: "" };
  applyMobileBar();
  scheduleScan({ reset: true });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "PRINTS_DEMO_OPL_REFRESH") {
    loadConfig().then(() => {
      applyMobileBar();
      scanPage({ reset: true });
    });
  }
  if (message?.type === "PRINTS_DEMO_OPL_GET_DETECTED") {
    sendResponse({ slots: detectVisibleAds() });
  }
});

loadConfig().then(() => {
  applyMobileBar();
  scanPage({ reset: true });
  window.addEventListener("scroll", scheduleScan, { passive: true });
  window.addEventListener("resize", scheduleScan);
});
