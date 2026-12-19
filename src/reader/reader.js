// MINT: the reader view overlay.
// Injected on demand (toolbar icon or shortcut) into the active tab only.
// Exposes globalThis.__mint.toggle() for the service worker.
(() => {
  if (globalThis.__mint) return;
  const NS = globalThis.__mintNS;
  const S = NS.settings;
  const SP = NS.speech;

  const WORDS_PER_MINUTE = 230;
  const CJK_CHARS_PER_MINUTE = 500;
  const MIN_ARTICLE_WORDS = 150;

  let state = null; // non-null while the reader is open
  let busy = false;

  // ---------------------------------------------------------------- helpers

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v === null || v === undefined) continue;
      if (k === "text") node.textContent = v;
      else node.setAttribute(k, v === true ? "" : String(v));
    }
    for (const child of [].concat(children)) {
      if (child) node.append(child);
    }
    return node;
  }

  function svg(markup) {
    const t = document.createElement("template");
    t.innerHTML = markup.trim(); // static, extension-authored markup only
    return t.content.firstChild;
  }

  function readingMinutes(text) {
    const cjk = (text.match(/[぀-ヿ㐀-䶿一-鿿가-힯]/g) || []).length;
    const words = text.replace(/[぀-ヿ㐀-䶿一-鿿가-힯]/g, " ")
      .split(/\s+/).filter(Boolean).length;
    return { words: words + cjk / 2, minutes: Math.max(1, Math.round(words / WORDS_PER_MINUTE + cjk / CJK_CHARS_PER_MINUTE)) };
  }

  // Many sites lazy-load images by keeping the real URL in a data attribute.
  function promoteLazyImages(doc) {
    const srcAttrs = ["data-src", "data-lazy-src", "data-original", "data-url", "data-hi-res-src"];
    doc.querySelectorAll("img").forEach((img) => {
      const current = img.getAttribute("src") || "";
      const placeholder = !current || current.startsWith("data:") || /blank|spacer|placeholder|pixel\.gif/i.test(current);
      if (placeholder) {
        for (const a of srcAttrs) {
          const v = img.getAttribute(a);
          if (v && !v.startsWith("data:")) { img.setAttribute("src", v); break; }
        }
      }
      const lazySet = img.getAttribute("data-srcset") || img.getAttribute("data-lazy-srcset");
      if (lazySet && (!img.getAttribute("srcset") || placeholder)) img.setAttribute("srcset", lazySet);
    });
    doc.querySelectorAll("source[data-srcset]").forEach((s) => {
      s.setAttribute("srcset", s.getAttribute("data-srcset"));
    });
  }

  // ---------------------------------------------------------------- clutter

  // Readability keeps some page furniture that sits inside the article body.
  // Each rule below removes a block only while it stays short (BLOCK_MAX_WORDS)
  // and never climbs past the article itself, so real text is not at risk.
  const BLOCK_MAX_WORDS = 120;
  // data-nosnippet is an explicit publisher signal, so it gets more room
  // (consent overlays on embeds run long); article text is far longer still.
  const NOSNIPPET_MAX_WORDS = 200;
  const LABEL_MAX_CHARS = 40;
  const STOP_TAGS = new Set(["BODY", "MAIN", "ARTICLE", "HEADER"]);
  const IN_TEXT = "p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption, td, th";

  const AD_LABEL = /^(sponsored|sponsored content|sponsored post|paid content|paid post|paid partnership|partner content|advertisement|advertorial|sponsoris[ée]|contenu sponsoris[ée]|publicit[ée]|publi-?r[ée]dactionnel|anzeige|werbung|gesponsert|patrocinado|contenido patrocinado|publicidad|sponsorizzato|contenuto sponsorizzato|pubblicit[àa]|gesponsord|advertentie)$/i;
  const RELATED_LABEL = /^(pour aller plus loin|[àa] lire aussi|lire aussi|sur le m[êe]me sujet|read more|read next|related|related (articles|stories|posts|content|reading)|more stories|see also|you might also like|you may also like|recommended|recommended for you|mehr zum thema|weiterlesen|auch interessant|lee tambi[ée]n|te puede interesar|leggi anche|potrebbe interessarti|lees ook)$/i;

  // Visible words only: <noscript> fallbacks hold raw <img> markup as text.
  function wordCount(node) {
    let text = node.textContent || "";
    for (const hidden of node.querySelectorAll("noscript, script, style, template")) {
      text = text.replace(hidden.textContent, " ");
    }
    return text.split(/\s+/).filter(Boolean).length;
  }

  function labelText(node) {
    return (node.textContent || "").replace(/\s+/g, " ").trim().replace(/\s*:$/, "");
  }

  // Short standalone labels ("Sponsored", "Read more") matching `re`.
  // Returns the outermost element that holds nothing but the label.
  function findLabels(root, re, classHint) {
    const found = [];
    for (const leaf of root.querySelectorAll("*")) {
      if (leaf.children.length) continue;
      const text = labelText(leaf);
      if (!text || text.length > LABEL_MAX_CHARS) continue;
      if (!re.test(text) && !(classHint && Array.from(leaf.classList).some((c) => classHint.test(c)))) continue;
      let node = leaf;
      while (node.parentElement && node.parentElement !== root && labelText(node.parentElement) === text) {
        node = node.parentElement;
      }
      // Category chips, breadcrumbs and headings can legitimately say these
      // words, and a word inside a sentence is not a label.
      if (node.closest("a, button, nav, h1, h2, h3, h4, h5, h6")) continue;
      if (node.parentElement && node.parentElement.closest(IN_TEXT)) continue;
      found.push(node);
    }
    return found;
  }

  // The largest ancestor of `node` that is still short, stopping at `root`.
  function climb(node, root) {
    let block = node;
    for (let p = node.parentElement; p && p !== root && !STOP_TAGS.has(p.tagName); p = p.parentElement) {
      if (p.querySelector("h1") || wordCount(p) > BLOCK_MAX_WORDS) break;
      block = p;
    }
    return block;
  }

  // Collect first, then remove: a block may already sit inside another one.
  function removeAll(blocks) {
    for (const block of blocks) if (block.isConnected) block.remove();
  }

  // Before extraction, on the cloned page, while boxes are still intact:
  // sponsored boxes, whose small "Sponsored" label Readability drops (its
  // class matches Readability's filters) while keeping the box; and "Read
  // more" boxes, which Readability splits so the label no longer sits with
  // the linked titles.
  function removeLabelledBlocks(doc) {
    if (!doc.body) return;
    const labels = [
      ...findLabels(doc.body, AD_LABEL, /(^|[-_])sponsor/i),
      ...findLabels(doc.body, RELATED_LABEL),
    ];
    removeAll(new Set(labels.map((l) => climb(l, doc.body))));
  }

  // A short block that is almost all links: "latest news on…" lists, link
  // carousels. Running text and captions are never link-dense like this.
  function isLinkList(node) {
    const links = node.querySelectorAll("a[href]");
    if (links.length < 3) return false;
    const words = wordCount(node);
    if (!words || words > BLOCK_MAX_WORDS) return false;
    let linkWords = 0;
    for (const a of links) linkWords += wordCount(a);
    return linkWords / words >= 0.8;
  }

  // After extraction, on Readability's output only (so byline and metadata
  // detection are unaffected): page furniture that survived inside the body.
  function removeBoilerplate(root) {
    const blocks = new Set();
    // Publishers mark non-article furniture (consent overlays on embeds,
    // app-install cards, newsletter prompts) with Google's data-nosnippet.
    for (const n of root.querySelectorAll("div[data-nosnippet], section[data-nosnippet], aside[data-nosnippet]")) {
      if (n.parentElement && n.parentElement.closest(IN_TEXT)) continue;
      if (wordCount(n) <= NOSNIPPET_MAX_WORDS) blocks.add(n);
    }
    for (const n of root.querySelectorAll("div, section, aside")) {
      if (n.parentElement && n.parentElement.closest(IN_TEXT)) continue;
      if (isLinkList(n)) blocks.add(n);
    }
    removeAll(blocks);
  }

  function extract() {
    try {
      const clone = document.cloneNode(true);
      promoteLazyImages(clone);
      removeLabelledBlocks(clone);
      const article = new Readability(clone, { keepClasses: false }).parse();
      if (!article || !article.content) return null;
      // An inert document: nothing in it loads or runs.
      const body = new DOMParser().parseFromString(`<body>${article.content}</body>`, "text/html").body;
      removeBoilerplate(body);
      const { words, minutes } = readingMinutes(body.textContent || "");
      if (words < MIN_ARTICLE_WORDS) return null;
      return { ...article, content: body.innerHTML, textContent: body.textContent, minutes };
    } catch (_) {
      return null;
    }
  }

  // ---------------------------------------------------------------- building

  const ICON_PLAY = '<svg class="cr-ic-play" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3.6 2.1v9.8a.6.6 0 0 0 .92.5l7.7-4.9a.6.6 0 0 0 0-1L4.52 1.6a.6.6 0 0 0-.92.5z" fill="currentColor"/></svg>';
  const ICON_PAUSE = '<svg class="cr-ic-pause" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="2.8" y="2" width="3" height="10" rx=".8" fill="currentColor"/><rect x="8.2" y="2" width="3" height="10" rx=".8" fill="currentColor"/></svg>';
  const ICON_PREV = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="2" y="2" width="2" height="10" rx=".7" fill="currentColor"/><path d="M12 2.6v8.8a.6.6 0 0 1-.92.5L5 7.5a.6.6 0 0 1 0-1l6.08-4.4a.6.6 0 0 1 .92.5z" fill="currentColor"/></svg>';
  const ICON_NEXT = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="10" y="2" width="2" height="10" rx=".7" fill="currentColor"/><path d="M2 2.6v8.8a.6.6 0 0 0 .92.5L9 7.5a.6.6 0 0 0 0-1L2.92 2.1a.6.6 0 0 0-.92.5z" fill="currentColor"/></svg>';
  const ICON_STOP = '<svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true"><rect x="2.5" y="2.5" width="9" height="9" rx="1.2" fill="currentColor"/></svg>';

  function buildToolbar(withSettings) {
    const close = el("button", {
      class: "cr-btn cr-icon-btn cr-close",
      type: "button",
      "aria-label": "Close reader view (Esc)",
      title: "Close reader view (Esc)",
    }, svg('<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>'));

    const items = [];
    let aa = null;
    let listen = null;
    if (withSettings) {
      listen = el("button", {
        class: "cr-btn cr-icon-btn cr-listen",
        type: "button",
        "aria-label": "Listen (P)",
        title: "Listen (P)",
      }, [svg(ICON_PLAY), svg(ICON_PAUSE)]);
      items.push(listen);
      aa = el("button", {
        class: "cr-btn cr-icon-btn cr-aa",
        type: "button",
        "aria-label": "Text and display settings",
        title: "Text and display settings",
        "aria-haspopup": "dialog",
        "aria-expanded": "false",
        "aria-controls": "cr-popover",
      }, [el("span", { class: "cr-aa-small", "aria-hidden": "true", text: "A" }), el("span", { "aria-hidden": "true", text: "A" })]);
      items.push(aa);
    }
    items.push(close);
    return { toolbar: el("div", { class: "cr-toolbar" }, items), close, aa, listen };
  }

  // Shown in the dock while Listen is playing or paused.
  function buildPlayerBar() {
    const btn = (cls, label, icons) =>
      el("button", { class: `cr-btn cr-icon-btn ${cls}`, type: "button", "aria-label": label, title: label }, icons);
    const prev = btn("cr-prev", "Previous paragraph (\u2190)", svg(ICON_PREV));
    const play = btn("cr-player-play", "Pause (P)", [svg(ICON_PLAY), svg(ICON_PAUSE)]);
    const next = btn("cr-next", "Next paragraph (\u2192)", svg(ICON_NEXT));
    // Plain text, not a live region: announcing it would talk over the voice.
    const pos = el("span", { class: "cr-player-pos" });
    const stop = btn("cr-player-stop", "Stop listening", svg(ICON_STOP));
    const bar = el("div", { class: "cr-player", role: "group", "aria-label": "Listen controls", hidden: true },
      [prev, play, next, pos, stop]);
    return { bar, prev, play, next, pos, stop };
  }

  function radioGroup(className, label, options, current, render) {
    const group = el("div", { class: className, role: "radiogroup", "aria-label": label });
    for (const opt of options) {
      const btn = render(opt);
      btn.setAttribute("role", "radio");
      btn.setAttribute("type", "button");
      btn.dataset.value = opt.id;
      group.append(btn);
    }
    setRadio(group, current);
    return group;
  }

  function setRadio(group, value) {
    for (const btn of group.querySelectorAll('[role="radio"]')) {
      const on = btn.dataset.value === value;
      btn.setAttribute("aria-checked", on ? "true" : "false");
      btn.tabIndex = on ? 0 : -1; // roving tabindex: one tab stop per group
    }
  }

  const WIDTH_ICONS = {
    narrow: '<svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true"><path d="M8 3h6M8 7h6M8 11h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    medium: '<svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true"><path d="M5.5 3h11M5.5 7h11M5.5 11h11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    wide: '<svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true"><path d="M2 3h18M2 7h18M2 11h18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  };
  const SPACING_ICONS = {
    tight: '<svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true"><path d="M3 5h12M3 8h12M3 11h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    normal: '<svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true"><path d="M3 3.5h12M3 8h12M3 12.5h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    loose: '<svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true"><path d="M3 1.5h12M3 8h12M3 14.5h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  };

  function buildPopover(settings) {
    const dec = el("button", { class: "cr-ctl cr-size-dec", type: "button", "aria-label": "Smaller text", title: "Smaller text", text: "A" });
    const inc = el("button", { class: "cr-ctl cr-size-inc", type: "button", "aria-label": "Larger text", title: "Larger text", text: "A" });
    const sizeStatus = el("span", { class: "cr-visually-hidden", role: "status", "aria-live": "polite" });

    const themes = radioGroup("cr-themes", "Theme", S.THEMES, settings.theme, (t) =>
      el("button", { class: "cr-swatch", "aria-label": t.label, title: t.label }));

    const fonts = radioGroup("cr-fonts", "Font", S.FONTS, settings.font, (f) => {
      const btn = el("button", { class: "cr-font" }, [
        el("span", { text: f.label }),
        svg('<svg class="cr-check" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 7.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
      ]);
      btn.style.fontFamily = f.stack; // each font shown in its own typeface
      return btn;
    });

    const widths = radioGroup("cr-seg", "Column width", S.WIDTHS, settings.width, (w) => {
      const b = el("button", { class: "cr-ctl", "aria-label": `${w.label} column`, title: `${w.label} column` });
      b.append(svg(WIDTH_ICONS[w.id]));
      return b;
    });
    const spacings = radioGroup("cr-seg", "Line spacing", S.SPACINGS, settings.spacing, (s) => {
      const b = el("button", { class: "cr-ctl", "aria-label": `${s.label} line spacing`, title: `${s.label} line spacing` });
      b.append(svg(SPACING_ICONS[s.id]));
      return b;
    });

    const rates = radioGroup("cr-seg cr-rates", "Reading speed", S.RATES, settings.listenRate, (r) =>
      el("button", { class: "cr-ctl", "aria-label": `Speed ${r.label}`, title: `Speed ${r.label}`, text: r.label }));
    const voice = el("select", { class: "cr-select", id: "cr-voice", disabled: true }, el("option", { text: "Loading voices…" }));
    const hl = el("button", {
      class: "cr-switch-row",
      type: "button",
      role: "switch",
      "aria-checked": settings.listenHighlight ? "true" : "false",
    }, [el("span", { text: "Highlight while reading" }), el("span", { class: "cr-switch", "aria-hidden": "true" })]);
    const helpToggle = el("button", {
      class: "cr-link-btn",
      type: "button",
      "aria-expanded": "false",
      "aria-controls": "cr-voice-help",
      text: "Want a more natural voice?",
    });
    const help = el("div", { class: "cr-help", id: "cr-voice-help", hidden: true }, voiceHelp());

    const popover = el("div", {
      class: "cr-popover",
      id: "cr-popover",
      role: "dialog",
      "aria-label": "Text and display settings",
      hidden: true,
    }, [
      el("div", { class: "cr-section cr-size-row", role: "group", "aria-label": "Text size" }, [dec, inc, sizeStatus]),
      el("div", { class: "cr-section" }, themes),
      el("div", { class: "cr-section" }, fonts),
      el("div", { class: "cr-section" }, [
        el("div", { class: "cr-row" }, [el("span", { class: "cr-row-label", "aria-hidden": "true", text: "Width" }), widths]),
        el("div", { class: "cr-row" }, [el("span", { class: "cr-row-label", "aria-hidden": "true", text: "Spacing" }), spacings]),
      ]),
      el("div", { class: "cr-section cr-listen-section", role: "group", "aria-label": "Listen" }, [
        el("div", { class: "cr-section-title", "aria-hidden": "true", text: "Listen" }),
        el("div", { class: "cr-field" }, [el("span", { class: "cr-row-label", "aria-hidden": "true", text: "Speed" }), rates]),
        el("div", { class: "cr-field" }, [el("label", { class: "cr-row-label", for: "cr-voice", text: "Voice" }), voice]),
        hl,
        helpToggle,
        help,
      ]),
    ]);

    return {
      popover, dec, inc, sizeStatus, voice, hl, helpToggle, help,
      groups: { theme: themes, font: fonts, width: widths, spacing: spacings, listenRate: rates },
    };
  }

  function platform() {
    const p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    if (/mac/i.test(p)) return "mac";
    if (/win/i.test(p)) return "win";
    return "other";
  }

  const VOICE_STEPS = {
    mac: [
      "Open System Settings → Accessibility → Read & Speak.",
      "Open the System voice menu and choose Manage Voices…",
      "Download a voice marked Premium or Enhanced, such as Ava or Zoe.",
      "Restart your browser so it can use the new voice.",
    ],
    win: [
      "Open Settings → Time & language → Speech.",
      "Under Manage voices, choose Add voices and install one.",
      "Restart your browser so it can use the new voice.",
    ],
    other: [
      "Install more voices in your system's text-to-speech settings.",
      "Restart your browser so it can use the new voice.",
    ],
  };

  function voiceHelp() {
    return [
      el("ol", {}, VOICE_STEPS[platform()].map((t) => el("li", { text: t }))),
      el("p", { text: "MINT only uses voices installed on your computer, so the article never leaves it." }),
    ];
  }

  function buildArticle(article) {
    const meta = [article.byline, article.siteName].map((s) => (s || "").trim()).filter(Boolean);
    // Avoid "By Jane Doe · Jane Doe" when Readability finds the same string twice.
    const uniqueMeta = meta.filter((m, i) => meta.indexOf(m) === i);

    const content = el("div", { class: "cr-content" });
    content.append(NS.sanitize(article.content, document));
    setLinkTargets(content);

    // Readability often keeps the headline as the first heading of the body.
    const firstHeading = content.querySelector("h1, h2");
    const title = (article.title || document.title || "").trim();
    if (firstHeading && firstHeading.textContent.trim() === title) {
      const prev = firstHeading.previousElementSibling;
      if (!prev || !prev.textContent.trim()) firstHeading.remove();
    }

    const lang = article.lang || document.documentElement.lang || null;
    const dir = article.dir || null;

    return el("article", { class: "cr-article", lang, dir }, [
      el("header", { class: "cr-header" }, [
        el("h1", { class: "cr-title", text: title }),
        uniqueMeta.length ? el("p", { class: "cr-meta", text: uniqueMeta.join(" · ") }) : null,
        el("p", { class: "cr-meta cr-time", text: `${article.minutes} min read` }),
      ]),
      content,
    ]);
  }

  function buildEmpty() {
    const back = el("button", { class: "cr-btn cr-back", type: "button", text: "Back to page" });
    const view = el("div", { class: "cr-empty" }, el("div", { class: "cr-empty-inner" }, [
      el("h1", { text: "This page doesn't look like an article" }),
      el("p", { text: "Reader view works best on articles and blog posts. Try it on a story or post page." }),
      back,
    ]));
    return { view, back };
  }

  // ---------------------------------------------------------------- applying settings

  function apply(settings) {
    if (!state) return;
    state.settings = settings;
    state.root.dataset.theme = settings.theme;
    const art = state.articleEl;
    if (art) {
      const font = S.FONTS.find((f) => f.id === settings.font);
      art.style.setProperty("--font", font.stack);
      art.style.setProperty("--size", `${settings.fontSize}px`);
      art.style.setProperty("--measure", S.WIDTHS.find((w) => w.id === settings.width).value);
      art.style.setProperty("--leading", S.SPACINGS.find((s) => s.id === settings.spacing).value);
    }
    const p = state.pop;
    if (p) {
      p.dec.disabled = settings.fontSize <= S.FONT_SIZE.min;
      p.inc.disabled = settings.fontSize >= S.FONT_SIZE.max;
      for (const [key, group] of Object.entries(p.groups)) setRadio(group, settings[key]);
      p.hl.setAttribute("aria-checked", settings.listenHighlight ? "true" : "false");
    }
    applyListen(settings);
    updateProgress();
  }

  function change(patch) {
    const next = S.validate({ ...state.settings, ...patch });
    apply(next);
    S.save(next);
  }

  // ---------------------------------------------------------------- popover

  function popoverFocusables() {
    const p = state.pop.popover;
    return Array.from(p.querySelectorAll("button, select"))
      .filter((b) => !b.disabled && b.tabIndex !== -1 && !b.closest("[hidden]"));
  }

  function openPopover() {
    const { popover } = state.pop;
    popover.hidden = false;
    state.aa.setAttribute("aria-expanded", "true");
    const first = popoverFocusables()[0];
    if (first) first.focus();
  }

  function closePopover(returnFocus = true) {
    if (!state || !state.pop || state.pop.popover.hidden) return false;
    state.pop.popover.hidden = true;
    state.aa.setAttribute("aria-expanded", "false");
    if (returnFocus) state.aa.focus();
    return true;
  }

  function onPopoverClick(e) {
    const btn = e.target.closest("button");
    if (!btn || btn.disabled) return;
    const p = state.pop;
    if (btn === p.dec || btn === p.inc) {
      const delta = btn === p.inc ? S.FONT_SIZE.step : -S.FONT_SIZE.step;
      change({ fontSize: state.settings.fontSize + delta });
      p.sizeStatus.textContent = `Text size ${state.settings.fontSize} pixels`;
      if (btn.disabled) (btn === p.inc ? p.dec : p.inc).focus(); // keep focus off a disabled button
      return;
    }
    if (btn === p.hl) {
      change({ listenHighlight: !state.settings.listenHighlight });
      return;
    }
    if (btn === p.helpToggle) {
      setHelpOpen(p.help.hidden);
      return;
    }
    for (const [key, group] of Object.entries(p.groups)) {
      if (group.contains(btn) && btn.dataset.value) change({ [key]: btn.dataset.value });
    }
  }

  function setHelpOpen(open) {
    const p = state.pop;
    p.help.hidden = !open;
    p.helpToggle.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function onPopoverKeydown(e) {
    // Arrow keys move and select inside each radio group (like native radios).
    const btn = e.target.closest('[role="radio"]');
    if (btn && ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(e.key)) {
      const radios = Array.from(btn.parentElement.querySelectorAll('[role="radio"]'));
      let i = radios.indexOf(btn);
      if (e.key === "Home") i = 0;
      else if (e.key === "End") i = radios.length - 1;
      else i = (i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + radios.length) % radios.length;
      e.preventDefault();
      radios[i].click();
      radios[i].focus();
      return;
    }
    // Keep Tab inside the open popover.
    if (e.key === "Tab") {
      const items = popoverFocusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = state.shadow.activeElement;
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    }
  }

  // ---------------------------------------------------------------- listen

  const TOOLBAR_SPACE = 64; // the fixed toolbar covers the top of the reader
  const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

  function rateValue(settings) {
    return S.RATES.find((r) => r.id === settings.listenRate).value;
  }

  function languageName(tag) {
    try {
      return new Intl.DisplayNames(["en"], { type: "language" }).of(SP.primary(tag)) || tag;
    } catch (_) {
      return tag;
    }
  }

  function regionName(tag) {
    const r = SP.region(tag);
    if (!r) return "";
    try {
      return new Intl.DisplayNames(["en"], { type: "region" }).of(r) || r;
    } catch (_) {
      return r;
    }
  }

  // "Daniel (United Kingdom)" when the language has voices from several
  // regions; names like "Eddy (English (United Kingdom))" already say so.
  function voiceLabel(v, all) {
    const regions = new Set(all.map((x) => SP.region(x.lang)));
    if (regions.size < 2 || v.name.includes("(")) return v.name;
    const r = regionName(v.lang);
    return r ? `${v.name} (${r})` : v.name;
  }

  function setupListen() {
    const L = {
      status: "idle", // idle | playing | paused
      blocks: SP.collectBlocks(state.articleEl),
      items: [],
      lang: null,
      voices: [],
      voice: null,
      player: null,
      blockIndex: -1,
      following: true,
      highlight: state.settings.listenHighlight,
      forceScroll: false,
      starting: false,
      ended: false,
    };
    state.listen = L;
    state.fromHere = setupFromHere(L);
    L.ready = prepareListen(L).catch(() => {});
    state.cleanups.push(() => {
      if (L.player) L.player.stop();
      setReading(L, -1);
    });
  }

  // Language and voices load in the background while the user reads.
  async function prepareListen(L) {
    const text = L.blocks.map((b) => b.text).join(" ");
    const declared = state.articleEl.getAttribute("lang") || "";
    const [lang, all] = await Promise.all([
      SP.detectLanguage(text, declared, navigator.language),
      SP.loadVoices(),
    ]);
    if (!state || state.listen !== L) return;
    L.lang = lang;
    L.items = SP.buildItems(L.blocks, lang);
    L.player = SP.createPlayer({
      items: L.items,
      onItem: (i) => onListenItem(L, i),
      onState: (st) => onListenState(L, st),
    });
    L.player.setRate(rateValue(state.settings));
    refreshVoices(L, all);
    // Chrome may finish loading voices later.
    const synth = globalThis.speechSynthesis;
    if (synth && synth.addEventListener) {
      const onVoices = () => {
        if (state && state.listen === L) refreshVoices(L, synth.getVoices());
      };
      synth.addEventListener("voiceschanged", onVoices);
      state.cleanups.push(() => synth.removeEventListener("voiceschanged", onVoices));
    }
  }

  function refreshVoices(L, all) {
    const reg = SP.region(navigator.language);
    L.voices = SP.voicesFor(all, L.lang, reg);
    L.voice = SP.pickVoice(L.voices, L.lang, state.settings.listenVoices, reg);
    L.player.setVoice(L.voice);
    fillVoiceSelect(L);
  }

  function fillVoiceSelect(L) {
    const sel = state.pop.voice;
    sel.replaceChildren();
    if (!L.voices.length) {
      sel.append(el("option", { text: `No ${languageName(L.lang)} voice installed` }));
      sel.disabled = true;
      return;
    }
    for (const v of L.voices) sel.append(el("option", { value: v.voiceURI, text: voiceLabel(v, L.voices) }));
    sel.disabled = false;
    sel.value = L.voice.voiceURI;
  }

  function onVoiceChange() {
    const L = state.listen;
    const v = L && L.voices.find((x) => x.voiceURI === state.pop.voice.value);
    if (!v) return;
    L.voice = v;
    L.player.setVoice(v);
    change({ listenVoices: { ...state.settings.listenVoices, [SP.primary(L.lang)]: v.voiceURI } });
  }

  // Settings changed here, from the panel, or in another tab.
  function applyListen(settings) {
    state.root.dataset.highlight = settings.listenHighlight ? "on" : "off";
    const L = state.listen;
    if (!L || !L.player) return;
    L.player.setRate(rateValue(settings));
    const v = SP.pickVoice(L.voices, L.lang, settings.listenVoices, SP.region(navigator.language));
    if (v && v !== L.voice) {
      L.voice = v;
      L.player.setVoice(v);
      state.pop.voice.value = v.voiceURI;
    }
    // Highlighting switched on or off: follow along again from here.
    if (settings.listenHighlight !== L.highlight) {
      L.highlight = settings.listenHighlight;
      L.following = true;
      state.backBtn.hidden = true;
      if (L.highlight && L.status !== "idle") scrollToReading(L, true);
    }
  }

  async function toggleListen() {
    const L = state && state.listen;
    if (!L) return;
    if (L.status === "playing") {
      L.player.pause();
      return;
    }
    // Paused: continue. Finished: start over. Otherwise: where the user is.
    await startListen((l) => (l.status === "paused" ? l.player.index : l.ended ? 0 : firstVisibleItem(l)));
  }

  // `pick(L)` gives the item to start from; it runs once the items exist.
  // scroll: false when the user pointed at the paragraph (it's on screen).
  async function startListen(pick, { scroll = true } = {}) {
    const L = state && state.listen;
    if (!L) return;
    if (!SP.available()) {
      showNotice("This browser can't read pages aloud.");
      return;
    }
    if (L.starting) return;
    L.starting = true;
    try {
      await L.ready;
    } finally {
      L.starting = false;
    }
    if (!state || state.listen !== L || !L.player) return;
    if (!L.voice) {
      showNotice(`No ${languageName(L.lang)} voice is installed on this computer.`,
        { label: "How to add one", run: showVoiceHelp });
      return;
    }
    hideNotice();
    const from = pick(L);
    L.ended = false;
    L.following = true;
    L.forceScroll = scroll;
    state.backBtn.hidden = true;
    L.player.play(from);
    maybeShowTip(L);
  }

  // Moves the reading position to `pick(L)`. Idle: starts there. Paused:
  // moves there and stays paused, unless `play` (the margin button).
  function seekListen(pick, { play = false, scroll = true } = {}) {
    const L = state && state.listen;
    if (!L) return;
    if (L.status === "idle" || !L.player) {
      startListen(pick, { scroll });
      return;
    }
    const target = pick(L);
    if (target < 0) return;
    L.following = true;
    L.forceScroll = scroll;
    state.backBtn.hidden = true;
    L.player.seek(target);
    L.forceScroll = false;
    if (play && L.status === "paused") L.player.play();
  }

  // dir -1: previous paragraph (or the start of this one), +1: next.
  function skipParagraph(dir) {
    const L = state && state.listen;
    if (!L || L.status === "idle" || !L.player) return;
    const i = L.player.index;
    if (dir < 0 && i === 0) return;
    const target = dir < 0 ? SP.previousParagraph(L.items, i) : SP.nextParagraph(L.items, i);
    if (target < 0) return;
    seekListen(() => target);
  }

  function stopListen() {
    const L = state && state.listen;
    if (L && L.player) L.player.stop();
  }

  function firstItemOfBlock(L, b) {
    return L.items.findIndex((it) => it.block === b);
  }

  // Start where the reader is looking: the title at the top of the article,
  // otherwise the first paragraph still visible under the toolbar.
  function firstVisibleItem(L) {
    if (state.root.scrollTop < 8) return 0;
    const b = L.blocks.findIndex((x) => x.el.getBoundingClientRect().bottom > TOOLBAR_SPACE);
    const i = L.items.findIndex((it) => it.block === b);
    return i < 0 ? 0 : i;
  }

  function onListenState(L, st) {
    if (!state || state.listen !== L) return;
    L.status = st === "playing" ? "playing" : st === "paused" ? "paused" : "idle";
    if (st === "ended") L.ended = true;
    if (st === "stopped") L.ended = false; // the next play starts where the reader is
    syncPlayButtons(L);
    showPlayer(L.status !== "idle");
    if (L.status === "idle") {
      setReading(L, -1);
      L.following = true;
      state.backBtn.hidden = true;
    }
    if (st === "error") showNotice("MINT couldn't play this voice. Try another one in Aa → Listen.");
  }

  function syncPlayButtons(L) {
    const label = L.status === "playing" ? "Pause (P)" : "Listen (P)";
    for (const btn of [state.listenBtn, state.player.play]) {
      btn.dataset.playing = L.status === "playing" ? "true" : "false";
      btn.setAttribute("aria-label", label);
      btn.title = label;
    }
  }

  function showPlayer(on) {
    const P = state.player;
    if (P.bar.hidden === !on) return;
    // Hiding the bar under the focus would leave the keys with nowhere to go.
    if (!on && P.bar.contains(state.shadow.activeElement)) state.root.focus({ preventScroll: true });
    P.bar.hidden = !on;
    state.root.dataset.player = on ? "on" : "off";
  }

  // The counter and the ends of the range. Not `disabled`: a focused button
  // that becomes disabled swallows key presses in Chrome.
  function updatePlayerPosition(L, i) {
    const P = state.player;
    P.pos.textContent = `\u00b6 ${L.items[i].block + 1} of ${L.blocks.length}`;
    P.prev.setAttribute("aria-disabled", i === 0 ? "true" : "false");
    P.next.setAttribute("aria-disabled", SP.nextParagraph(L.items, i) < 0 ? "true" : "false");
  }

  function onListenItem(L, i) {
    if (!state || state.listen !== L) return;
    updatePlayerPosition(L, i); // before the early return: Previous changes sentence by sentence
    const b = L.items[i].block;
    if (b === L.blockIndex && !L.forceScroll) return;
    setReading(L, b);
    if (state.settings.listenHighlight && L.following) scrollToReading(L, L.forceScroll);
    L.forceScroll = false;
  }

  function setReading(L, b) {
    const old = L.blocks[L.blockIndex];
    if (old) old.el.classList.remove("cr-reading");
    L.blockIndex = b;
    const cur = L.blocks[b];
    if (cur) cur.el.classList.add("cr-reading");
  }

  // Keeps the paragraph being read in the upper part of the screen.
  function scrollToReading(L, force) {
    const cur = L.blocks[L.blockIndex];
    if (!cur) return;
    const root = state.root;
    const r = cur.el.getBoundingClientRect();
    const vh = root.clientHeight || window.innerHeight;
    const onScreen = r.top >= TOOLBAR_SPACE && r.top <= vh * 0.7;
    if (onScreen && !force) return;
    if (onScreen && force && r.bottom <= vh) return;
    const top = root.scrollTop + r.top - Math.max(TOOLBAR_SPACE, vh * 0.25);
    const smooth = !window.matchMedia || !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof root.scrollTo === "function") {
      try {
        root.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
        return;
      } catch (_) { /* fall through */ }
    }
    root.scrollTop = top;
  }

  // The user scrolled by hand while listening: stop following the voice
  // until they ask to go back.
  function onManualScroll(e) {
    if (e && e.composedPath && e.composedPath().includes(state.pop.popover)) return; // scrolling the Aa panel
    const L = state && state.listen;
    if (!L || L.status === "idle" || !state.settings.listenHighlight || !L.following) return;
    L.following = false;
    state.backBtn.hidden = false;
  }

  function onBackToReading() {
    const L = state.listen;
    L.following = true;
    state.backBtn.hidden = true;
    scrollToReading(L, true);
    state.root.focus({ preventScroll: true });
  }

  // ← / → while Listen is playing or paused, with the same guards as P.
  function listenNavKey(e) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return 0;
    const L = state.listen;
    if (!L || L.status === "idle") return 0;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.isComposing) return 0;
    const active = state.shadow.activeElement;
    if (active && (active.matches("input, select, textarea, [contenteditable]") || active.closest(".cr-popover"))) return 0;
    return e.key === "ArrowLeft" ? -1 : 1;
  }

  // "Read from here": one shared button that sits in the margin of the
  // paragraph under the pointer (or the one tapped).
  const FROM_HERE_SIZE = 28;
  const FROM_HERE_GAP = 8;
  const FROM_HERE_TIGHT = 22; // narrow windows: fits the gap between paragraphs

  function setupFromHere(L) {
    const art = state.articleEl;
    const btn = el("button", {
      class: "cr-from-here", type: "button", tabindex: "-1", hidden: true,
      "aria-label": "Read from here", title: "Read from here",
    }, svg(ICON_PLAY));
    art.append(btn);
    const blockOf = new WeakMap(L.blocks.map((b, i) => [b.el, i]));
    let target = -1;
    let timer = 0;

    // Walk up to a block Listen reads: closest() could stop on a wrapper
    // (an <li> whose text is all in child <p>s) that isn't one.
    const blockFor = (node) => {
      for (let n = node; n && n !== art; n = n.parentElement) {
        if (blockOf.has(n)) return blockOf.get(n);
      }
      return -1;
    };
    const hide = () => {
      clearTimeout(timer);
      btn.hidden = true;
      target = -1;
    };
    // A short delay, so the pointer can cross from the text to the margin.
    const hideSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(hide, 300);
    };
    const show = (b) => {
      clearTimeout(timer);
      target = b;
      const blockEl = L.blocks[b].el;
      const a = art.getBoundingClientRect();
      const r = blockEl.getBoundingClientRect();
      const dirEl = blockEl.closest("[dir]");
      const rtl = Boolean(dirEl && dirEl.getAttribute("dir").toLowerCase() === "rtl");
      const vw = state.root.clientWidth || window.innerWidth;
      const room = rtl ? vw - r.right : r.left;
      let x, y;
      if (room >= FROM_HERE_SIZE + FROM_HERE_GAP + 2) {
        // In the margin, level with the first line.
        x = rtl ? r.right + FROM_HERE_GAP : r.left - FROM_HERE_GAP - FROM_HERE_SIZE;
        const lh = parseFloat(window.getComputedStyle(blockEl).lineHeight);
        y = r.top + (lh > FROM_HERE_SIZE ? (lh - FROM_HERE_SIZE) / 2 : 0);
        delete btn.dataset.tight;
      } else {
        // Narrow window, no margin: smaller, in the gap above the block.
        x = rtl ? r.right - FROM_HERE_TIGHT : r.left;
        y = r.top - FROM_HERE_TIGHT;
        btn.dataset.tight = "";
      }
      btn.style.left = `${x - a.left}px`;
      btn.style.top = `${y - a.top}px`;
      btn.dataset.side = rtl ? "right" : "left";
      btn.hidden = false;
    };

    art.addEventListener("pointerover", (e) => {
      if (e.composedPath().includes(btn)) {
        clearTimeout(timer);
        return;
      }
      const b = blockFor(e.target);
      if (b < 0) hideSoon();
      else if (b !== target || btn.hidden) show(b);
      else clearTimeout(timer);
    });
    // A touch pointer "leaves" as soon as the finger lifts: keep the button.
    art.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "touch") hideSoon();
    });
    // A click would focus the button, which then hides: keep focus on the
    // reader so arrows, Space and P go on working.
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const b = target;
      if (b < 0) return;
      if (state.shadow.activeElement === btn) state.root.focus({ preventScroll: true });
      hide();
      seekListen((l) => firstItemOfBlock(l, b), { play: true, scroll: false });
    });
    state.cleanups.push(() => clearTimeout(timer));
    return btn;
  }

  function isListenKey(e) {
    if (!state.listen || (e.key !== "p" && e.key !== "P")) return false;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.isComposing) return false;
    const active = state.shadow.activeElement;
    return !(active && active.matches("input, select, textarea, [contenteditable]"));
  }

  function maybeShowTip(L) {
    if (state.settings.listenTipSeen || platform() !== "mac" || !SP.onlyBasicVoices(L.voices)) return;
    change({ listenTipSeen: true });
    showNotice("Tip: macOS has more natural voices you can download for free.", { label: "Show me", run: showVoiceHelp });
  }

  function showVoiceHelp() {
    if (state.pop.popover.hidden) openPopover();
    setHelpOpen(true);
    state.pop.helpToggle.focus();
    const help = state.pop.help;
    if (typeof help.scrollIntoView === "function") help.scrollIntoView({ block: "nearest" });
  }

  // ---------------------------------------------------------------- notices

  function showNotice(text, action) {
    const n = state.notice;
    const parts = [el("span", { class: "cr-notice-text", text })];
    if (action) {
      const b = el("button", { class: "cr-notice-action", type: "button", text: action.label });
      b.addEventListener("click", () => {
        hideNotice();
        action.run();
      });
      parts.push(b);
    }
    const close = el("button", { class: "cr-notice-close", type: "button", "aria-label": "Dismiss", title: "Dismiss" },
      svg('<svg width="10" height="10" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'));
    close.addEventListener("click", hideNotice);
    parts.push(close);
    n.replaceChildren(...parts);
    n.hidden = false;
  }

  function hideNotice() {
    if (!state || !state.notice) return;
    state.notice.hidden = true;
    state.notice.replaceChildren();
  }

  // ---------------------------------------------------------------- progress

  function updateProgress() {
    if (!state || !state.progress) return;
    const r = state.root;
    const max = r.scrollHeight - r.clientHeight;
    const ratio = max > 0 ? Math.min(1, Math.max(0, r.scrollTop / max)) : 1;
    state.progress.style.transform = `scaleX(${ratio})`;
  }

  function onScroll() {
    if (state.raf) return;
    state.raf = requestAnimationFrame(() => {
      state.raf = 0;
      updateProgress();
    });
  }

  // ---------------------------------------------------------------- open / close

  async function open() {
    const settings = await S.load(); // before first paint, so the theme never flashes
    const article = extract();

    const host = document.createElement("div");
    host.setAttribute("data-mint", "");
    host.style.cssText =
      "all: initial !important; position: fixed !important; inset: 0 !important;" +
      "z-index: 2147483647 !important; display: block !important;";
    const shadow = host.attachShadow({ mode: "closed" });

    const style = document.createElement("style");
    style.textContent = NS.styles;

    const root = el("div", { class: "cr-root", tabindex: "-1", role: "document" });
    root.dataset.theme = settings.theme;

    const html = document.documentElement;
    state = {
      host, shadow, root, settings,
      scrollX: window.scrollX, scrollY: window.scrollY,
      previousFocus: document.activeElement,
      overflow: [html.style.getPropertyValue("overflow"), html.style.getPropertyPriority("overflow"),
        document.body ? document.body.style.getPropertyValue("overflow") : "",
        document.body ? document.body.style.getPropertyPriority("overflow") : ""],
      cleanups: [],
      raf: 0,
    };

    if (article) {
      state.progress = el("div", { class: "cr-progress", "aria-hidden": "true" });
      const { toolbar, close, aa, listen } = buildToolbar(true);
      state.aa = aa;
      state.listenBtn = listen;
      state.pop = buildPopover(settings);
      state.articleEl = buildArticle(article);
      // Live region exists from the start so screen readers announce notices.
      state.notice = el("div", { class: "cr-notice", role: "status", hidden: true });
      state.backBtn = el("button", { class: "cr-btn cr-back-reading", type: "button", hidden: true, text: "Back to current paragraph" });
      state.player = buildPlayerBar();
      const dock = el("div", { class: "cr-dock" }, [state.notice, state.backBtn, state.player.bar]);
      root.setAttribute("aria-label", `Reader view: ${state.articleEl.querySelector(".cr-title").textContent}`);
      root.append(state.progress, toolbar, state.pop.popover, state.articleEl, dock);

      listen.addEventListener("click", () => toggleListen());
      state.player.play.addEventListener("click", () => toggleListen());
      state.player.prev.addEventListener("click", () => skipParagraph(-1));
      state.player.next.addEventListener("click", () => skipParagraph(1));
      state.player.stop.addEventListener("click", stopListen);
      state.pop.voice.addEventListener("change", onVoiceChange);
      state.backBtn.addEventListener("click", onBackToReading);
      root.addEventListener("wheel", onManualScroll, { passive: true });
      root.addEventListener("touchmove", onManualScroll, { passive: true });
      root.addEventListener("keydown", (e) => {
        if (SCROLL_KEYS.has(e.key) && !e.target.closest(".cr-popover, button, select")) onManualScroll();
      });
      // A press on the reader's own scrollbar.
      root.addEventListener("pointerdown", (e) => {
        if (e.composedPath()[0] === root) onManualScroll();
      });
      setupListen();
      // Leaving the page (or bfcache) stops the voice.
      const onHide = () => {
        if (state && state.listen && state.listen.player) state.listen.player.pause();
      };
      window.addEventListener("pagehide", onHide);
      state.cleanups.push(() => window.removeEventListener("pagehide", onHide));

      close.addEventListener("click", () => closeReader());
      aa.addEventListener("click", () => (state.pop.popover.hidden ? openPopover() : closePopover()));
      state.pop.popover.addEventListener("click", onPopoverClick);
      state.pop.popover.addEventListener("keydown", onPopoverKeydown);
      root.addEventListener("scroll", onScroll, { passive: true });
      state.articleEl.addEventListener("click", onArticleClick);
      // Outside click closes the popover.
      root.addEventListener("pointerdown", (e) => {
        const path = e.composedPath();
        if (!state.pop.popover.hidden && !path.includes(state.pop.popover) && !path.includes(state.aa)) {
          closePopover(false);
        }
      });
      state.cleanups.push(S.onChange((s) => apply(s))); // keep in sync with other tabs
    } else {
      const { toolbar } = buildToolbar(false);
      const empty = buildEmpty();
      root.setAttribute("aria-label", "Reader view unavailable");
      root.append(toolbar, empty.view);
      toolbar.querySelector(".cr-close").addEventListener("click", () => closeReader());
      empty.back.addEventListener("click", () => closeReader());
    }

    // Stop keystrokes inside the reader from reaching the page's own handlers.
    for (const type of ["keydown", "keyup", "keypress"]) {
      host.addEventListener(type, (e) => e.stopPropagation());
    }
    const onKey = (e) => {
      if (!state) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!closePopover()) closeReader();
      } else if (isListenKey(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleListen();
      } else if (state.listen && listenNavKey(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        skipParagraph(listenNavKey(e));
      }
    };
    window.addEventListener("keydown", onKey, true);
    state.cleanups.push(() => window.removeEventListener("keydown", onKey, true));

    shadow.append(style, root);
    html.style.setProperty("overflow", "hidden", "important");
    if (document.body) document.body.style.setProperty("overflow", "hidden", "important");
    html.appendChild(host);

    apply(settings);
    // Article: focus the scroller so arrow keys / space scroll right away.
    // Not an article: focus the way back.
    const back = root.querySelector(".cr-back");
    (back || root).focus({ preventScroll: true });
  }

  function linkUrl(a) {
    try { return new URL(a.getAttribute("href"), document.baseURI); } catch (_) { return null; }
  }

  // A link to the page being read: a #fragment (footnotes, "back to top")
  // or a placeholder like href="#".
  function isSameDocument(url) {
    const here = new URL(location.href);
    return url.origin === here.origin && url.pathname === here.pathname && url.search === here.search;
  }

  // Links to other pages open in a new tab, so following one doesn't
  // replace the article being read. noopener: the new page can't control
  // this tab. noreferrer: it isn't told which page the reader came from.
  // Links to this same page stay put (onArticleClick scrolls to #ids), and
  // non-web links (mailto:, tel:...) keep the browser's default behaviour.
  function setLinkTargets(root) {
    for (const a of root.querySelectorAll("a[href]")) {
      a.removeAttribute("target"); // never keep the page's own target (frames, _self...)
      const url = linkUrl(a);
      if (!url || isSameDocument(url) || (url.protocol !== "http:" && url.protocol !== "https:")) continue;
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    }
  }

  // In-article footnote links (#id) must scroll inside the reader, not the page.
  function onArticleClick(e) {
    const a = e.target.closest("a[href]");
    if (!a) return;
    const url = linkUrl(a);
    if (!url) return;
    if (url.hash && isSameDocument(url)) {
      const id = decodeURIComponent(url.hash.slice(1));
      const target = state.shadow.getElementById(id) || state.shadow.querySelector(`[name="${CSS.escape(id)}"]`);
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ block: "start" });
      }
    }
  }

  function closeReader() {
    if (!state) return;
    const s = state;
    state = null;
    if (s.raf) cancelAnimationFrame(s.raf);
    s.cleanups.forEach((fn) => { try { fn(); } catch (_) { /* ignore */ } });
    s.host.remove();

    const html = document.documentElement;
    restoreStyle(html, "overflow", s.overflow[0], s.overflow[1]);
    if (document.body) restoreStyle(document.body, "overflow", s.overflow[2], s.overflow[3]);
    window.scrollTo({ left: s.scrollX, top: s.scrollY, behavior: "instant" });

    if (s.previousFocus && typeof s.previousFocus.focus === "function" && document.contains(s.previousFocus)) {
      s.previousFocus.focus({ preventScroll: true });
    }
  }

  function restoreStyle(node, prop, value, priority) {
    if (value) node.style.setProperty(prop, value, priority);
    else node.style.removeProperty(prop);
  }

  async function toggle() {
    if (busy) return;
    busy = true;
    try {
      if (state) closeReader();
      else await open();
    } finally {
      busy = false;
    }
  }

  globalThis.__mint = { toggle, isOpen: () => Boolean(state) };
})();
