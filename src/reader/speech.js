// MINT: Listen. Reads the article aloud with the voices installed on this
// computer (speechSynthesis), never with online voices: see speakLocal().
// No permission is needed and nothing leaves the device.
(() => {
  const NS = (globalThis.__mintNS = globalThis.__mintNS || {});

  // ---------------------------------------------------------------- text

  // Leaf text blocks that are read, in document order. A paragraph inside a
  // list item or a quote is its own block, so it is read once.
  const BLOCKS = "h1, h2, h3, h4, h5, h6, p, li, blockquote, dt, dd";
  // Never read: image captions, code, tables, and the reader's own metadata
  // line (byline, reading time).
  const SKIP = "figure, figcaption, pre, table, svg, math, script, style, noscript, template, button, .cr-meta";
  const CHUNK_MAX = 280;

  // Footnote marks like <sup><a href="#fn1">1</a></sup>.
  function isFootnoteMark(node) {
    const sup = node.closest("sup");
    return Boolean(sup && sup.querySelector("a"));
  }

  // The text that belongs to `block` itself: nested blocks and skipped
  // elements are left out, <br> becomes a space.
  function ownText(block) {
    const doc = block.ownerDocument;
    const walker = doc.createTreeWalker(block, 1 | 4); // elements and text
    let text = "";
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 1) {
        if (n.tagName === "BR") text += " ";
        continue;
      }
      const parent = n.parentElement;
      if (!parent || parent.closest(BLOCKS) !== block) continue;
      if (parent.closest(SKIP) || isFootnoteMark(parent)) continue;
      text += n.data;
    }
    return text.replace(/\s+/g, " ").trim();
  }

  function collectBlocks(root) {
    const blocks = [];
    for (const el of root.querySelectorAll(BLOCKS)) {
      if (el.closest(SKIP)) continue;
      const text = ownText(el);
      if (text) blocks.push({ el, text });
    }
    return blocks;
  }

  function splitSentences(text, lang) {
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      try {
        const seg = new Intl.Segmenter(lang || undefined, { granularity: "sentence" });
        return Array.from(seg.segment(text), (s) => s.segment.trim()).filter(Boolean);
      } catch (_) { /* unknown locale: fall through */ }
    }
    return (text.match(/[^.!?。！？]+[.!?。！？]*/g) || [text]).map((s) => s.trim()).filter(Boolean);
  }

  // Sentences, with very long ones split at a comma or semicolon, or else at
  // a space, so a single utterance never runs on for too long.
  function chunk(text, lang) {
    const out = [];
    for (const sentence of splitSentences(text, lang)) {
      let rest = sentence;
      while (rest.length > CHUNK_MAX) {
        let cut = Math.max(rest.lastIndexOf(", ", CHUNK_MAX), rest.lastIndexOf("; ", CHUNK_MAX));
        if (cut < CHUNK_MAX / 3) cut = rest.lastIndexOf(" ", CHUNK_MAX);
        cut = cut <= 0 ? CHUNK_MAX : cut + 1; // no spaces at all (CJK): hard cut
        out.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      if (rest) out.push(rest);
    }
    return out;
  }

  // Everything to read, as utterance-sized items that know their block.
  function buildItems(blocks, lang) {
    const items = [];
    blocks.forEach((b, block) => {
      for (const text of chunk(b.text, lang)) items.push({ block, text });
    });
    return items;
  }

  // ---------------------------------------------------------------- paragraphs

  // The first item of the block (paragraph, heading…) that item i belongs to.
  function blockStart(items, i) {
    if (!items[i]) return 0;
    const b = items[i].block;
    while (i > 0 && items[i - 1].block === b) i--;
    return i;
  }

  // The first item of the next block, or -1 when i is in the last block.
  function nextParagraph(items, i) {
    if (!items[i]) return -1;
    const b = items[i].block;
    for (let j = i + 1; j < items.length; j++) if (items[j].block !== b) return j;
    return -1;
  }

  // Like a music player: past the first sentence, back to the start of this
  // paragraph; on its first sentence, the start of the previous one.
  function previousParagraph(items, i) {
    const start = blockStart(items, i);
    if (i > start) return start;
    return start > 0 ? blockStart(items, start - 1) : 0;
  }

  // ---------------------------------------------------------------- language

  // Old or alternative codes some detectors and voices still use.
  const LANG_ALIASES = { iw: "he", in: "id", ji: "yi", nb: "no", nn: "no" };

  function primary(tag) {
    const p = String(tag || "").toLowerCase().split(/[-_]/)[0];
    return LANG_ALIASES[p] || p;
  }

  function region(tag) {
    const parts = String(tag || "").split(/[-_]/);
    const r = parts.find((p, i) => i > 0 && /^([A-Za-z]{2}|\d{3})$/.test(p));
    return r ? r.toUpperCase() : "";
  }

  // chrome.i18n.detectLanguage runs Chrome's own detector on the device.
  function detect(text) {
    const i18n = globalThis.chrome && globalThis.chrome.i18n;
    if (!i18n || typeof i18n.detectLanguage !== "function") return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 1500);
      try {
        i18n.detectLanguage(text, (result) => {
          clearTimeout(timer);
          resolve(result || null);
        });
      } catch (_) {
        clearTimeout(timer);
        resolve(null);
      }
    });
  }

  // The language to read in: the detector when it is confident, then the
  // page's declared language, then the browser's. A declared tag with the
  // same language is preferred because it carries the region (en-GB).
  async function detectLanguage(text, declared, fallback) {
    const sample = String(text || "").slice(0, 4000);
    let detected = null;
    if (sample.trim()) {
      const r = await detect(sample);
      const top = r && r.isReliable && Array.isArray(r.languages) ? r.languages[0] : null;
      if (top && top.language && top.language !== "und" && (top.percentage === undefined || top.percentage >= 50)) {
        detected = top.language;
      }
    }
    if (detected) {
      if (declared && primary(declared) === primary(detected)) return declared;
      if (fallback && primary(fallback) === primary(detected)) return fallback;
      return detected;
    }
    return declared || fallback || "en";
  }

  // ---------------------------------------------------------------- voices

  function synth() {
    return globalThis.speechSynthesis || null;
  }

  // Chrome often returns an empty list at first and fills it in later.
  function loadVoices(timeout = 1500) {
    const s = synth();
    if (!s) return Promise.resolve([]);
    const now = s.getVoices();
    if (now.length) return Promise.resolve(now);
    return new Promise((resolve) => {
      let timer = 0;
      const finish = () => {
        clearTimeout(timer);
        s.removeEventListener("voiceschanged", finish);
        resolve(s.getVoices());
      };
      s.addEventListener("voiceschanged", finish);
      timer = setTimeout(finish, timeout);
    });
  }

  function baseName(name) {
    return String(name || "").replace(/\s*\(.*$/, "").trim();
  }

  // macOS sound-effect voices: never offered.
  const NOVELTY = new Set([
    "Albert", "Bad News", "Bahh", "Bells", "Boing", "Bubbles", "Cellos", "Deranged", "Good News",
    "Hysterical", "Jester", "Organ", "Pipe Organ", "Princess", "Superstar", "Trinoids", "Whisper",
    "Wobble", "Zarvox",
  ]);
  // Older, more robotic macOS voices: offered, but ranked last.
  const OLD = new Set(["Fred", "Junior", "Kathy", "Ralph", "Agnes", "Bruce", "Vicki", "Victoria"]);
  const ELOQUENCE = /^(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley) \(/;

  function quality(v) {
    const name = String(v.name || "");
    if (/\(Premium\)/i.test(name)) return 4;
    if (/\(Enhanced\)/i.test(name)) return 3;
    if (OLD.has(baseName(name)) || ELOQUENCE.test(name)) return 1;
    return 2;
  }

  function isNovelty(v) {
    return NOVELTY.has(baseName(v.name));
  }

  // The only voices MINT will ever speak with: installed on this computer.
  function isLocal(v) {
    return Boolean(v && v.localService === true);
  }

  // Local voices for `lang`, best first: Premium, Enhanced, standard, older;
  // then the preferred region (the user's, else the page's); then the system
  // default; then by name.
  function voicesFor(voices, lang, preferredRegion) {
    const want = primary(lang);
    const reg = preferredRegion || region(lang) || "";
    const list = Array.from(voices || []).filter((v) => isLocal(v) && primary(v.lang) === want && !isNovelty(v));
    return list.sort((a, b) =>
      quality(b) - quality(a) ||
      Number(region(b.lang) === reg) - Number(region(a.lang) === reg) ||
      Number(Boolean(b.default)) - Number(Boolean(a.default)) ||
      String(a.name).localeCompare(String(b.name)));
  }

  // The user's remembered voice for this language if it is still installed,
  // otherwise the best one. null when there is no local voice for it.
  function pickVoice(voices, lang, saved, preferredRegion) {
    const list = voicesFor(voices, lang, preferredRegion);
    const id = saved && Object.prototype.hasOwnProperty.call(saved, primary(lang)) ? saved[primary(lang)] : null;
    return (id && list.find((v) => v.voiceURI === id)) || list[0] || null;
  }

  // True when every voice for the language is a basic one (macOS names its
  // better voices "Premium" and "Enhanced").
  function onlyBasicVoices(list) {
    return list.length > 0 && list.every((v) => quality(v) < 3);
  }

  // ---------------------------------------------------------------- speaking

  // Every utterance goes through here. Speaking with no voice set lets the
  // browser choose one, possibly an online voice that sends the text to a
  // server, so a voice that isn't local is refused.
  function speakLocal(text, voice, rate) {
    if (!isLocal(voice)) throw new Error("MINT only speaks with voices installed on this computer");
    const s = synth();
    const Utterance = globalThis.SpeechSynthesisUtterance;
    if (!s || !Utterance) throw new Error("Speech isn't available in this browser");
    const u = new Utterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = rate;
    s.speak(u);
    return u;
  }

  // Plays `items` one utterance at a time. Pausing cancels and remembers the
  // item, because speechSynthesis.pause()/resume() are unreliable in Chrome.
  // Each start bumps `gen`, so events from cancelled utterances are ignored.
  const CANCEL_GAP_MS = 60;

  function createPlayer({ items, onItem = () => {}, onState = () => {} }) {
    let index = 0;
    let gen = 0;
    let playing = false;
    let voice = null;
    let rate = 1;
    let current = null; // keeps the utterance alive until it ends (Chrome can drop it otherwise)
    let cancelledAt = -Infinity;

    // Returns whether something had to be cancelled.
    function halt() {
      gen++;
      const s = synth();
      const busy = Boolean(s && (current || s.speaking || s.pending));
      if (busy) {
        s.cancel();
        cancelledAt = Date.now();
      }
      current = null;
      return busy;
    }

    // speak() in the same tick as cancel() is sometimes swallowed by Chrome
    // (seen on macOS: the new utterance never starts), so after a cancel the
    // next one waits a moment. A newer start or a pause makes it stale.
    // A second start inside the gap (quick skips) finds nothing left to
    // cancel, but the engine still needs the gap from the first cancel.
    function speakFrom(i) {
      const cancelled = halt() || Date.now() - cancelledAt < CANCEL_GAP_MS;
      const my = gen;
      if (!cancelled) return start(i, my);
      setTimeout(() => {
        if (my === gen) start(i, my);
      }, CANCEL_GAP_MS);
    }

    function start(i, my) {
      if (i >= items.length) {
        playing = false;
        index = 0;
        onState("ended");
        return;
      }
      index = i;
      let u;
      try {
        u = speakLocal(items[i].text, voice, rate);
      } catch (e) {
        playing = false;
        onState("error", e.message);
        return;
      }
      current = u;
      u.onend = () => {
        if (my !== gen) return;
        current = null;
        speakFrom(i + 1);
      };
      u.onerror = (e) => {
        if (my !== gen) return; // cancelled by MINT itself
        playing = false;
        current = null;
        // Interrupted from outside (the page, another tab): treat as paused.
        if (e && (e.error === "interrupted" || e.error === "canceled")) onState("paused");
        else onState("error", e && e.error);
      };
      onItem(i);
    }

    return {
      play(from) {
        playing = true;
        onState("playing");
        speakFrom(typeof from === "number" ? from : index);
      },
      pause() {
        if (!playing) return;
        playing = false;
        halt();
        onState("paused");
      },
      stop() {
        playing = false;
        index = 0;
        halt();
        onState("stopped");
      },
      // Moves to item i. The UI hears about it at once (onItem), even though
      // speaking resumes only after the cancel gap. Paused: just moves.
      seek(i) {
        if (!items.length) return;
        i = Math.max(0, Math.min(items.length - 1, Math.trunc(Number(i)) || 0));
        index = i;
        onItem(i);
        if (playing) speakFrom(i);
      },
      setRate(r) {
        if (r === rate) return;
        rate = r;
        if (playing) speakFrom(index); // restart the current sentence at the new speed
      },
      setVoice(v) {
        // The voice list can be refreshed with new objects for the same
        // voices: only a different voice restarts the sentence.
        const same = v === voice || Boolean(v && voice && v.voiceURI === voice.voiceURI);
        voice = v;
        if (playing && !same) speakFrom(index);
      },
      get playing() { return playing; },
      get index() { return index; },
      get voice() { return voice; },
      get rate() { return rate; },
      get current() { return current; },
    };
  }

  NS.speech = {
    collectBlocks,
    chunk,
    buildItems,
    blockStart,
    nextParagraph,
    previousParagraph,
    primary,
    region,
    detectLanguage,
    loadVoices,
    voicesFor,
    pickVoice,
    quality,
    onlyBasicVoices,
    isLocal,
    speakLocal,
    createPlayer,
    available: () => Boolean(synth() && globalThis.SpeechSynthesisUtterance),
  };
})();
