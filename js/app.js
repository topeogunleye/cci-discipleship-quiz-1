(function () {
  'use strict';
  var P = window.DeckParser, StudyLogic = window.StudyLogic, Storage = window.StudyStorage, MobileStudy = window.MobileStudy, ProgressSync = window.CCIProgressSync, Account = window.CCIAccount, TranscriptTools = window.CCITranscripts, LET = P.LETTERS, KEY = 'flashdecks.v1', DATA_VERSION = 14;
  var app = document.getElementById('app'), modal = document.getElementById('modal'), toastEl = document.getElementById('toast');
  var podcastData = document.getElementById('plug-podcast-data');
  var podcast = podcastData && podcastData.textContent ? JSON.parse(podcastData.textContent) : null;
  var nationalsData = document.getElementById('discipleship-nationals-data');
  var nationals = nationalsData && nationalsData.textContent ? JSON.parse(nationalsData.textContent) : null;
  var triumph30Data = document.getElementById('triumph30-data');
  var triumph30 = triumph30Data && triumph30Data.textContent ? JSON.parse(triumph30Data.textContent) : null;
  var standaloneEdition = !!(podcast || nationals || triumph30);
  var studyBrand = podcast ? 'Plug Podcast' : nationals ? 'Discipleship Nationals' : triumph30 ? 'Triumph30' : 'CCI Discipleship';
  function defaultStudyState() { return { decks: [], progress: {}, watchHistory: {}, settings: { theme: 'light', bibleVersion: 'APIBIBLE_NKJV', shuffle: false, showStreak: true, showDraftDevotionals: false }, onboarding: { completed: false, goal: 'habit', dailyMinutes: 5, sessionSize: 5, startingLessonId: null, startingTopic: 'soteriology', preferredTime: 'anytime', committed: false }, onboardingDraft: null, streak: { lastStreakDate: null }, devotions: { read: {}, saved: {}, carouselHiddenOn: null }, completedToday: {}, cloudSyncDeviceId: null, seeded: false, dataVersion: 0, pausedSession: null }; }
  var S = defaultStudyState();
  var STARTER_DECKS = [], DEVOTIONALS = [], LESSON_VIDEOS = [];
  var activeBiblePreview = null, biblePreviewCloseTimer = null, biblePreviewSequence = 0, biblePreviewRequestSequence = 0, biblePreviewRequest = null, suppressBiblePreviewFocus = null, suppressBiblePreviewHover = null;
  var storageOk = true, storageMessage = '', storageBackend = 'loading', preserveStorage = false, saveQueue = Promise.resolve(), activeStorageOwnerId = null, requestedStorageOwnerId = null, guestProgressForImport = null, account = Account ? Account.create() : null, accountStatus = { configured: false, user: null, videoReady: false, videoSessionVersion: 0 }, accountBootReady = false, accountMessage = '', accountEmailDraft = '', accountBusy = false, accountSwitchQueue = Promise.resolve(), cloudSyncQueue = Promise.resolve(), cloudSyncTimer = null, lessonTranscriptCache = Object.create(null), lessonTranscriptRequests = Object.create(null), lastVideoSessionVersion = 0, V = { name: 'home' }, SEL = new Set(), pendingAsk = null, returnFocus = null, homeFilter = '', seriesFilter = 'all', examTimer = null, waitingWorker = null, updateAvailable = false, updateDeferred = false, updateApplying = false, reloadForUpdate = false, rocketMenuOpen = false, IMP = { decks: [], errors: [], warnings: [], text: '', parsed: false, backup: null };
  if (podcast) {
    account = null;
    KEY = 'plug-podcast.study.v1';
  } else if (nationals) {
    account = null;
    KEY = 'discipleship-nationals.study.v1';
  } else if (triumph30) {
    account = null;
    KEY = 'triumph30.study.v1';
  }
  var browserLocalStorage = null, browserIndexedDB = null, animateRouteChange = false;
  var rocketScrollLock = null, rocketTriggerSelector = '#rocket-fab-btn';
  var lessonTranscriptGeneration = 0;
  try { browserLocalStorage = window.localStorage; } catch (e) {}
  if (!browserLocalStorage) { try { if (typeof localStorage !== 'undefined') browserLocalStorage = localStorage; } catch (e) {} }
  try { browserIndexedDB = window.indexedDB; } catch (e) {}
  var storageAdapter = Storage.createStorage({ indexedDB: browserIndexedDB, localStorage: browserLocalStorage, legacyKey: KEY, databaseName: podcast ? 'plug-podcast-study-data' : nationals ? 'discipleship-nationals-study-data' : triumph30 ? 'triumph30-study-data' : undefined });

  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var linkify = function (s) { return esc(s).replace(/https?:\/\/[^\s)]+/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + u + '</a>'; }); };
  var renderBible = function (value) {
    function renderCitation(citation) {
      var reference = citation.replace(/\s+(?:\(https?:\/\/[^)]+\)|<https?:\/\/[^>]+>)\s*$/, '').trim();
      if (!reference) return '';
      var url = 'https://www.bible.com/search/bible?q=' + encodeURIComponent(reference);
      var previewId = 'bible-reference-preview-' + (++biblePreviewSequence);
      var titleId = previewId + '-title';
      var messageId = previewId + '-message';
      return '<span class="bible-reference-wrap">' +
        '<a class="bible-reference-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" data-bible-reference-link="true" aria-haspopup="dialog" aria-controls="' + previewId + '" aria-describedby="' + messageId + '" aria-expanded="false">' + esc(reference) + '</a>' +
        '<span class="bible-reference-preview" id="' + previewId + '" role="dialog" aria-labelledby="' + titleId + '">' +
          '<span class="bible-preview-heading"><strong id="' + titleId + '">' + esc(reference) + '</strong><span class="bible-preview-version">Bible</span><button class="bible-preview-close" type="button" data-bible-preview-close aria-label="Close Bible passage preview">×</button></span>' +
          '<span class="bible-preview-content" tabindex="0" role="region" aria-label="Bible passage and translation">' + bibleVersionPicker(false) +
          '<span class="bible-preview-notice" role="status"></span>' +
          '<span class="bible-preview-text" hidden></span>' +
          '<span class="bible-preview-copyright meta"></span>' +
          '<a class="bible-preview-esv-link meta" href="https://www.esv.org/" target="_blank" rel="noopener noreferrer" hidden>ESV.org</a>' +
          '<span class="bible-preview-fallback" id="' + messageId + '" role="status"></span>' +
          '<span class="bible-preview-parts" hidden></span></span>' +
          '<span class="bible-preview-actions">' +
          '<a class="btn sm primary bible-preview-open" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">Open passage on YouVersion</a>' +
          '<a class="bible-preview-youversion-link meta" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" hidden>More translations on YouVersion</a>' +
          '</span>' +
        '</span>' +
      '</span>';
    }
    return String(value).split(/\s+\|\s+/).map(function (segment) {
      var labeled = /^(Confirmed in lesson and deck|Also cited in lesson segment|Added from online research):\s*(.*)$/.exec(segment);
      var label = labeled ? labeled[1] + ': ' : '', citations = (labeled ? labeled[2] : segment).split(/;\s*/);
      return esc(label) + citations.map(renderCitation).join('; ');
    }).join(' | ');
  };
  var bibleNote = function (c) { return c && c.bible ? '<p class="card-note card-ref card-bible"><strong>Bible References:</strong> ' + renderBible(c.bible) + '</p>' : ''; };
  function positionBiblePreview(link, preview) {
    if (!link || !preview) return;
    var anchor = link.getBoundingClientRect(), margin = 12, gap = 8;
    var visual = window.visualViewport;
    var leftEdge = visual ? visual.offsetLeft : 0;
    var topEdge = visual ? visual.offsetTop : 0;
    var viewportWidth = visual ? visual.width : document.documentElement.clientWidth;
    var viewportHeight = visual ? visual.height : window.innerHeight;
    var rightEdge = leftEdge + viewportWidth, bottomEdge = topEdge + viewportHeight;
    var maxWidth = Math.max(1, viewportWidth - margin * 2);
    preview.style.width = Math.min(340, maxWidth) + 'px';
    preview.style.maxHeight = Math.max(1, viewportHeight - margin * 2) + 'px';
    preview.style.left = (leftEdge + margin) + 'px';
    preview.style.top = (topEdge + margin) + 'px';
    var panel = preview.getBoundingClientRect();
    var controls = Array.prototype.slice.call(document.querySelectorAll('.btn-continue, .study-navigation, .flash-rating, .study-close-btn')).filter(function (control) {
      if (preview.contains(control) || control.disabled) return false;
      var rect = control.getBoundingClientRect(), style = window.getComputedStyle(control);
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    });
    // Subtract the study controls from the usable viewport. Shrink the scrollable
    // passage into a free region instead of accepting a least-bad overlap.
    var regions = [{ left: leftEdge + margin, top: topEdge + margin, right: rightEdge - margin, bottom: bottomEdge - margin }];
    controls.forEach(function (control) {
      var rect = control.getBoundingClientRect();
      var block = { left: rect.left - gap, top: rect.top - gap, right: rect.right + gap, bottom: rect.bottom + gap };
      var free = [];
      regions.forEach(function (r) {
        var l = Math.max(r.left, block.left), t = Math.max(r.top, block.top);
        var right = Math.min(r.right, block.right), bottom = Math.min(r.bottom, block.bottom);
        if (l >= right || t >= bottom) { free.push(r); return; }
        if (r.top < t) free.push({ left: r.left, top: r.top, right: r.right, bottom: t });
        if (bottom < r.bottom) free.push({ left: r.left, top: bottom, right: r.right, bottom: r.bottom });
        if (r.left < l) free.push({ left: r.left, top: t, right: l, bottom: bottom });
        if (right < r.right) free.push({ left: right, top: t, right: r.right, bottom: bottom });
      });
      regions = free;
    });
    var best = null;
    regions.forEach(function (r) {
      var width = Math.min(340, r.right - r.left), height = Math.min(panel.height, r.bottom - r.top);
      // Leave room for the heading, persistent links and a usable passage area.
      if (width < Math.min(240, maxWidth) || height < Math.min(panel.height, 280, viewportHeight - margin * 2)) return;
      var left = Math.max(r.left, Math.min(anchor.left, r.right - width));
      var top = Math.max(r.top, Math.min(anchor.bottom + gap, r.bottom - height));
      var above = Math.max(r.top, Math.min(anchor.top - height - gap, r.bottom - height));
      if (Math.abs(above + height - anchor.top) < Math.abs(top - anchor.bottom)) top = above;
      var score = Math.min(width, Math.min(200, maxWidth)) * 10000 + width * height;
      var distance = Math.abs(top - anchor.bottom) + Math.abs(left - anchor.left);
      if (!best || score > best.score || (score === best.score && distance < best.distance)) best = { left: left, top: top, width: width, height: height, score: score, distance: distance };
    });
    // On very short screens the underlying study controls may leave no usable
    // region. Let the dismissible preview use the viewport rather than clip it.
    if (!best) best = { width: Math.min(340, maxWidth), height: Math.max(1, viewportHeight - margin * 2), left: leftEdge + margin, top: topEdge + margin };
    preview.style.width = best.width + 'px';
    preview.style.maxHeight = best.height + 'px';
    preview.style.left = best.left + 'px';
    preview.style.top = best.top + 'px';
  }
  function updateBiblePreviewText(preview, text, fallbackMessage) {
    if (!preview) return;
    var passage = preview.querySelector('.bible-preview-text'), fallback = preview.querySelector('.bible-preview-fallback');
    if (text) {
      passage.textContent = text;
      passage.hidden = false;
      fallback.hidden = true;
      fallback.textContent = '';
    } else {
      passage.textContent = '';
      passage.hidden = true;
      fallback.textContent = fallbackMessage || 'Passage text is unavailable. Change translation or open the passage to continue.';
      fallback.hidden = false;
    }
  }
  var bibleVersions = [], bibleVersionsRequest = null, bibleVersionsLoaded = false;
  var builtinBibleVersions = [
    { id: '1588', abbreviation: 'AMP', title: 'Amplified Bible' },
    { id: '111', abbreviation: 'NIV', title: 'New International Version' },
    { id: 'APIBIBLE_NKJV', abbreviation: 'NKJV', title: 'New King James Version' },
    { id: 'APIBIBLE_KJV', abbreviation: 'KJV', title: 'King James Version' },
    { id: 'APIBIBLE_MSG', abbreviation: 'MSG', title: 'The Message' },
    { id: 'ESV', abbreviation: 'ESV', title: 'English Standard Version (Crossway)' }];
  function validBibleVersion(value) { return /^(?:[1-9]\d{0,9}|NKJV|ASV|ESV|APIBIBLE_(?:KJV|NKJV|MSG|GNT|RV|DRA|T4T|LXXUP|OJPS|OKE))$/.test(String(value || '')) ? String(value) : 'APIBIBLE_NKJV'; }
  function bibleTranslationKey(abbreviation) { return String(abbreviation || '').replace(/^eng/i, '').toUpperCase().replace(/^NIV(?:UK)?11$/, 'NIV'); }
  function bibleVersionInfo(id) {
    var found = builtinBibleVersions.concat(bibleVersions).find(function (version) { return version.id === id; });
    if (found) return found;
    // Keep legacy preferences intact even when YouVersion's licensed catalog omits NKJV.
    // YouVersion identifies NKJV as 114: https://www.bible.com/versions/114-nkjv-new-king-james-version
    if (id === 'NKJV' || id === '114') return { id: id, abbreviation: 'NKJV', title: 'New King James Version' };
    var legacy = { '1': 'KJV', '97': 'MSG', '59': 'ESV', '113': 'NIV' };
    if (legacy[id]) return { id: id, abbreviation: legacy[id] };
    if (id === 'APIBIBLE_GNT') return { id: id, abbreviation: 'GNT', title: 'Good News Translation (currently unavailable)' };
    return null;
  }
  function allBibleVersions(selected) {
    var saved = bibleVersionInfo(selected);
    return builtinBibleVersions.map(function (version) {
      return saved && bibleTranslationKey(saved.abbreviation) === version.abbreviation
        ? Object.assign({}, version, { id: selected }) : version;
    });
  }
  function pickerBibleVersion(saved) {
    return allBibleVersions(saved).some(function (version) { return version.id === saved; }) ? saved : 'APIBIBLE_NKJV';
  }
  var apiBibleTrackerLoading = false;
  function reportApiBibleView(tokens) {
    if (!tokens || !tokens.length) return;
    window.fumsData = window.fumsData || [];
    window.fums = window.fums || function () { window.fumsData.push(arguments); };
    window.fums('trackView', tokens);
    if (!apiBibleTrackerLoading) {
      apiBibleTrackerLoading = true;
      var script = document.createElement('script');
      script.src = 'https://pkg.api.bible/fumsV3.min.js';
      script.async = true;
      script.onerror = function () { apiBibleTrackerLoading = false; script.remove(); };
      document.head.appendChild(script);
    }
  }
  function apiBase() { return account ? account.apiBase : (window.CCI_API_BASE || (Account && Account.DEFAULT_API_BASE) || ''); }
  function bibleApiUrl() { return apiBase() + '/api/bible'; }
  function esvApiUrl() { return apiBase() + '/api/esv-passage'; }
  function esvPassageLink(reference) {
    return 'https://www.esv.org/' + encodeURIComponent(reference.replace(/[–—]/g, '-')).replace(/%20/g, '+').replace(/%3A/gi, ':') + '/';
  }
  var ESV_COPYRIGHT = 'Scripture quotations are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved.';
  // ESV terms allow caching at most 500 verses. Keep a small per-session, in-memory copy
  // (never persisted) so reopening a passage does not spend ESV API quota.
  var ESV_CACHE_MAX_ENTRIES = 8, ESV_CACHE_MAX_CHARS = 40000, ESV_CACHE_MAX_VERSES = 500, esvPassageCache = [];
  function esvCacheKey(reference) { return String(reference).toLowerCase().replace(/\s+/g, ' ').trim(); }
  function esvCacheGet(reference) {
    var key = esvCacheKey(reference), index = esvPassageCache.findIndex(function (entry) { return entry.key === key; });
    if (index < 0) return null;
    var entry = esvPassageCache.splice(index, 1)[0];
    esvPassageCache.push(entry);
    return entry.text;
  }
  function esvCachePut(reference, text, metadata) {
    if (typeof text !== 'string' || !text || text.length > ESV_CACHE_MAX_CHARS) return;
    if (!metadata || !Number.isSafeInteger(metadata.book) || metadata.book < 1 || metadata.book > 66 || !Number.isSafeInteger(metadata.verseCount) || metadata.verseCount < 1 || metadata.verseCount > ESV_CACHE_MAX_VERSES || !Number.isSafeInteger(metadata.bookLimit) || metadata.bookLimit < metadata.verseCount) return;
    var key = esvCacheKey(reference);
    esvPassageCache = esvPassageCache.filter(function (entry) { return entry.key !== key; });
    esvPassageCache.push({ key: key, text: text, book: metadata.book, verseCount: metadata.verseCount, bookLimit: metadata.bookLimit });
    function total() { return esvPassageCache.reduce(function (sum, entry) { return sum + entry.text.length; }, 0); }
    function overVerseLimit() {
      var totalVerses = 0, byBook = {}, limits = {};
      esvPassageCache.forEach(function (entry) {
        totalVerses += entry.verseCount;
        byBook[entry.book] = (byBook[entry.book] || 0) + entry.verseCount;
        limits[entry.book] = Math.min(limits[entry.book] || entry.bookLimit, entry.bookLimit);
      });
      return totalVerses > ESV_CACHE_MAX_VERSES || Object.keys(byBook).some(function (book) { return byBook[book] > limits[book]; });
    }
    while (esvPassageCache.length > ESV_CACHE_MAX_ENTRIES || total() > ESV_CACHE_MAX_CHARS || overVerseLimit()) esvPassageCache.shift();
  }
  var bibleProviderCooldowns = Object.create(null);
  // Try the selection, then ESV, then AMP, without repeating an edition.
  // Timeouts apply per attempt; closing/switching aborts both without a retry.
  function requestBiblePassage(reference, version, signal) {
    function jsonPassage(url, provider) {
      if (signal && signal.aborted) return Promise.reject(new Error('Bible request cancelled'));
      var retryUntil = bibleProviderCooldowns[provider] || 0;
      if (retryUntil > Date.now()) {
        var limited = biblePassageError({ status: 429 });
        limited.retryAfter = Math.ceil((retryUntil - Date.now()) / 1000);
        return Promise.reject(limited);
      }
      var controller = new AbortController(), timedOut = false;
      var abort = function () { controller.abort(); };
      if (signal) {
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      }
      var timeout = window.setTimeout(function () { timedOut = true; controller.abort(); }, 20000);
      return fetch(url, { cache: 'no-store', headers: { Accept: 'application/json' }, signal: controller.signal }).then(function (response) {
        if (!response.ok) {
          var error = biblePassageError(response);
          if (error.status === 429) bibleProviderCooldowns[provider] = Date.now() + (error.retryAfter || 60) * 1000;
          throw error;
        }
        return response.json();
      }).catch(function (error) {
        if (timedOut) { var timeoutError = new Error('Bible passage timed out'); timeoutError.timedOut = true; throw timeoutError; }
        throw error;
      }).finally(function () {
        window.clearTimeout(timeout);
        if (signal) signal.removeEventListener('abort', abort);
      });
    }
    function fromApiBible(requested) {
      return jsonPassage(apiBase() + '/api/api-bible?q=' + encodeURIComponent(reference) + '&version=' + encodeURIComponent(requested), 'api-bible').then(function (result) {
        if (typeof result.text !== 'string' || !result.text.trim() || !result.version || result.provider !== 'api-bible' || bibleTranslationKey(result.version.abbreviation) !== requested.slice(9)) throw biblePassageError({ status: 404 });
        return result;
      });
    }
    var requestedVersion = bibleVersionInfo(version);
    var requestedKey = bibleTranslationKey(requestedVersion ? requestedVersion.abbreviation : version.replace(/^APIBIBLE_/, ''));
    function fromYouVersion(requested, expectedKey) {
      // A distinct URL also bypasses previously cached ASV/BSB substitutions.
      return jsonPassage(bibleApiUrl() + '?q=' + encodeURIComponent(reference) + '&version=' + encodeURIComponent(requested) + '&fallback=none', 'youversion').then(function (result) {
        if (typeof result.text !== 'string' || !result.text.trim() || !result.version) throw biblePassageError({ status: 404 });
        var actualKey = bibleTranslationKey(result.version.abbreviation);
        if (/^\d+$/.test(expectedKey) ? String(result.version.id) !== requested : actualKey !== expectedKey) throw biblePassageError({ status: 404 });
        if (result.fallback) throw biblePassageError({ status: 404 });
        return result;
      });
    }
    function fromEsv() {
      var cached = esvCacheGet(reference);
      var text = cached ? Promise.resolve(cached) : jsonPassage(esvApiUrl() + '?q=' + encodeURIComponent(reference), 'esv').then(function (result) {
        var passage = result && typeof result.text === 'string' ? result.text.trim() : '';
        if (!passage) throw biblePassageError({ status: 404 });
        esvCachePut(reference, passage, result.cache);
        return passage;
      });
      return text.then(function (passage) {
        return { text: passage, provider: 'esv', fallback: false, version: { id: 'ESV', abbreviation: 'ESV', title: 'English Standard Version', copyright: ESV_COPYRIGHT, publisher: '' } };
      });
    }
    function selectedPassage() {
      if (requestedKey === 'NKJV') return fromApiBible('APIBIBLE_NKJV');
      if (/^APIBIBLE_(KJV|MSG|GNT|RV|DRA|T4T|LXXUP|OJPS|OKE)$/.test(version)) return fromApiBible(version);
      if (requestedKey !== 'ESV') return fromYouVersion(version, requestedKey);
      return fromEsv();
    }
    var attempts = [{ key: requestedKey, load: selectedPassage }];
    if (requestedKey !== 'ESV') attempts.push({ key: 'ESV', load: fromEsv });
    if (requestedKey !== 'AMP' && version !== '1588') attempts.push({ key: 'AMP', load: function () { return fromYouVersion('1588', 'AMP'); } });
    var failures = [];
    function attempt(index) {
      return attempts[index].load().then(function (result) {
        result.fallback = index > 0;
        result.rateLimited = failures.length > 0 && failures[0].status === 429;
        return result;
      }).catch(function (error) {
        if (signal && signal.aborted) throw error;
        failures.push(error);
        if (index + 1 < attempts.length) return attempt(index + 1);
        error.failedTranslations = attempts.map(function (entry) { return entry.key; });
        throw error;
      });
    }
    return attempt(0);
  }
  function biblePassageError(response) {
    var error = new Error('Bible passage request failed');
    error.status = response.status;
    var retry = response.headers && response.headers.get('Retry-After');
    if (/^\d+$/.test(retry || '')) error.retryAfter = Math.min(2678400, Math.max(1, Number(retry)));
    return error;
  }
  function biblePassageErrorMessage(error) {
    if (error && error.status === 400) return 'This Bible reference cannot be previewed. Open the passage to read it.';
    if (error && error.status === 404) return 'No passage text was found for this reference and translation. Choose another translation or open the passage.';
    if (error && error.status === 429) return 'The Bible service request limit was reached. ' + (error.retryAfter ? 'Try again in ' + error.retryAfter + ' seconds' : 'Wait a moment and try again') + ', or open the passage.';
    if (error && error.status === 403) return 'This translation cannot be previewed right now. Choose another translation or open the passage.';
    if (error && error.status >= 500) return 'The Bible service is temporarily unavailable. Try again later or open the passage.';
    return 'Could not connect to the Bible service. Check your connection and try again, or open the passage.';
  }
  function bibleVersionOptions(selected) {
    var activeSelection = pickerBibleVersion(selected);
    return allBibleVersions(selected).map(function (v) {
      return '<option value="' + esc(v.id) + '"' + (v.id === activeSelection ? ' selected' : '') + '>' + esc(v.abbreviation + ' — ' + v.title) + '</option>';
    }).join('');
  }
  function biblePickerNoticeText(saved, temporaryChoice) {
    return pickerBibleVersion(saved) !== saved && !temporaryChoice ? 'Your saved translation is no longer offered. Choose a translation from the list.' : '';
  }
  function updateBiblePickerNotice(picker) {
    if (!picker) return;
    var select = picker.querySelector('[data-bible-version]'), notice = picker.querySelector('[data-bible-picker-notice]');
    if (!select || !notice) return;
    var ds = select.dataset || {};
    notice.textContent = biblePickerNoticeText(validBibleVersion(S.settings.bibleVersion), ds.bibleVersion === 'preview' && ds.userSelected === 'true');
    notice.hidden = !notice.textContent;
  }
  function updateBiblePickerSelect(picker) {
    if (!picker) return;
    var select = picker.querySelector('[data-bible-version]');
    if (!select) return;
    var ds = select.dataset || {};
    var baseSelected = ds.bibleVersion === 'default'
      ? validBibleVersion(S.settings.bibleVersion)
      : (ds.currentVersion || select.value || validBibleVersion(S.settings.bibleVersion));
    select.innerHTML = bibleVersionOptions(baseSelected);
    updateBiblePickerNotice(picker);
  }
  function bibleVersionPicker(settings) {
    var saved = validBibleVersion(S.settings.bibleVersion), selected = pickerBibleVersion(saved);
    var notice = biblePickerNoticeText(saved, false);
    return '<span class="bible-version-picker">' +
      '<label class="bible-version-select-label">' + (settings ? 'Default Bible translation' : 'Translation for this preview') + '<select data-bible-version="' + (settings ? 'default' : 'preview') + '" data-current-version="' + esc(selected) + '">' + bibleVersionOptions(selected) + '</select></label>' +
      '<span class="meta" data-bible-picker-notice role="status"' + (notice ? '' : ' hidden') + '>' + esc(notice) + '</span>' +
      '<span class="meta">More translations are available on YouVersion.</span></span>';
  }
  function loadBibleVersions() {
    if (bibleVersionsLoaded || bibleVersions.length) return Promise.resolve();
    if (bibleVersionsRequest) return bibleVersionsRequest;
    var controller = new AbortController(), timeout = window.setTimeout(function () { controller.abort(); }, 20000);
    bibleVersionsRequest = fetch(bibleApiUrl(), { cache: 'no-store', signal: controller.signal }).then(function (response) {
      if (!response.ok) throw new Error('Catalog unavailable');
      return response.json();
    }).then(function (result) {
      bibleVersions = (result.versions || []).filter(function (version) { return /^[1-9]\d*$/.test(version.id); });
      bibleVersionsLoaded = true;
      document.querySelectorAll('.bible-version-picker').forEach(updateBiblePickerSelect);
    }).catch(function () { /* The six fixed choices work independently of catalog discovery. */ })
      .finally(function () { window.clearTimeout(timeout); bibleVersionsRequest = null; });
    return bibleVersionsRequest;
  }
  function loadBiblePreviewText(link, preview, chosen) {
    var reference = link.textContent.trim();
    if (!reference || !activeBiblePreview || activeBiblePreview.link !== link) return;
    if (biblePreviewRequest && biblePreviewRequest.preview === preview && !chosen) return;
    if (biblePreviewRequest) biblePreviewRequest.controller.abort();
    var select = preview.querySelector('[data-bible-version]');
    var version = chosen || validBibleVersion(select ? select.value : '');
    if (select && select.dataset) select.dataset.currentVersion = version;
    loadBibleVersions();
    updateBiblePreviewText(preview, '', 'Loading Bible passage…');
    preview.querySelector('.bible-preview-version').textContent = 'Loading';
    preview.querySelector('.bible-preview-notice').textContent = '';
    preview.querySelector('.bible-preview-copyright').textContent = '';
    var openLink = preview.querySelector('.bible-preview-open'), esvLink = preview.querySelector('.bible-preview-esv-link');
    var youVersionLink = preview.querySelector('.bible-preview-youversion-link');
    var parts = preview.querySelector('.bible-preview-parts');
    if (parts) { parts.innerHTML = ''; parts.hidden = true; }
    if (esvLink) esvLink.hidden = true;
    openLink.href = 'https://www.bible.com/search/bible?q=' + encodeURIComponent(reference);
    openLink.textContent = 'Open passage on YouVersion';
    if (youVersionLink) { youVersionLink.hidden = true; youVersionLink.href = openLink.href; }
    var controller = new AbortController();
    var request = { id: ++biblePreviewRequestSequence, controller: controller, link: link, preview: preview };
    biblePreviewRequest = request;
    requestBiblePassage(reference, version, controller.signal).then(function (result) {
      if (biblePreviewRequest !== request || !activeBiblePreview || activeBiblePreview.link !== link) return;
      updateBiblePreviewText(preview, result.text);
      preview.querySelector('.bible-preview-version').textContent = result.version.abbreviation;
      var selectedLabel = bibleVersionInfo(version);
      var actualLabel = bibleTranslationKey(result.version.abbreviation) === 'AMP' ? 'Amplified (AMP)' : result.version.abbreviation;
      preview.querySelector('.bible-preview-notice').textContent = result.fallback ? (selectedLabel ? selectedLabel.abbreviation : (version === 'ASV' || version === 'NKJV' || version === 'ESV') ? version : 'Selected translation') + (result.rateLimited ? ' temporarily rate-limited' : ' unavailable') + ' — showing ' + actualLabel + '. Your saved default is unchanged.' : '';
      if (result.provider === 'esv') {
        preview.querySelector('.bible-preview-copyright').textContent = result.version.copyright;
        if (esvLink) esvLink.hidden = false;
        openLink.href = esvPassageLink(reference);
        openLink.textContent = 'Open passage on ESV';
        if (youVersionLink) youVersionLink.hidden = false;
      } else if (result.provider === 'api-bible') {
        preview.querySelector('.bible-preview-copyright').textContent = (result.version.coverage ? result.version.coverage + '. ' : '') + result.version.copyright + ' Provided by API.Bible.';
        reportApiBibleView(result.fumsTokens);
      } else {
        preview.querySelector('.bible-preview-copyright').textContent = result.version.title + '. ' + result.version.copyright + (result.version.publisher ? ' ' + result.version.publisher : '') + ' Provided by YouVersion.';
      }
      if (result.provider !== 'esv') {
        if (/^https:\/\/www\.bible\.com\/bible\/[0-9]+\//.test(result.url || '')) openLink.href = result.url;
        var links = (result.links || []).filter(function (part) { return /^https:\/\/www\.bible\.com\/bible\/[0-9]+\//.test(part.url || '') && part.label; });
        if (links.length > 1 && parts) {
          openLink.href = links[0].url;
          openLink.textContent = 'Open ' + links[0].label + ' on YouVersion';
          parts.innerHTML = links.slice(1).map(function (part) { return '<a class="btn sm primary" href="' + esc(part.url) + '" target="_blank" rel="noopener noreferrer">Open ' + esc(part.label) + ' on YouVersion</a>'; }).join('');
          parts.hidden = false;
        }
      }
      positionBiblePreview(link, preview);
    }).catch(function (error) {
      if (controller.signal.aborted || biblePreviewRequest !== request) return;
      preview.querySelector('.bible-preview-version').textContent = 'Unavailable';
      if (error.failedTranslations) {
        var failed = error.failedTranslations.map(function (key) { return key === 'AMP' ? 'Amplified (AMP)' : /^\d+$/.test(key) ? 'Selected translation' : key; });
        preview.querySelector('.bible-preview-notice').textContent = failed.slice(0, -1).join(', ') + ' and ' + failed[failed.length - 1] + ' are unavailable. Your saved default is unchanged.';
      }
      updateBiblePreviewText(preview, '', error.timedOut ? 'The Bible service took too long. Change translation or reopen this preview to retry.' : biblePassageErrorMessage(error));
      positionBiblePreview(link, preview);
    }).finally(function () {
      if (biblePreviewRequest === request) biblePreviewRequest = null;
    });
  }
  function closeBiblePreview(restoreFocus, suppressHover) {
    if (biblePreviewCloseTimer) { window.clearTimeout(biblePreviewCloseTimer); biblePreviewCloseTimer = null; }
    if (!activeBiblePreview) return false;
    var current = activeBiblePreview;
    if (suppressHover) suppressBiblePreviewHover = current.link;
    if (biblePreviewRequest && biblePreviewRequest.preview === current.preview) {
      biblePreviewRequest.controller.abort();
      biblePreviewRequest = null;
    }
    current.wrapper.classList.remove('is-open', 'is-pinned');
    current.preview.classList.remove('is-open');
    current.link.setAttribute('aria-expanded', 'false');
    if (current.originalParent && current.link.isConnected && current.wrapper.contains(current.link)) {
      if (current.originalNextSibling && current.originalNextSibling.parentNode === current.originalParent) current.originalParent.insertBefore(current.preview, current.originalNextSibling);
      else current.originalParent.appendChild(current.preview);
    } else if (current.preview.parentNode) {
      current.preview.parentNode.removeChild(current.preview);
    }
    activeBiblePreview = null;
    if (restoreFocus && current.link.isConnected) {
      suppressBiblePreviewFocus = current.link;
      current.link.focus();
      window.setTimeout(function () { if (suppressBiblePreviewFocus === current.link) suppressBiblePreviewFocus = null; }, 0);
    }
    return true;
  }
  function isWithinActiveBiblePreview(target) {
    return !!(activeBiblePreview && target && (activeBiblePreview.wrapper.contains(target) || activeBiblePreview.preview.contains(target)));
  }
  function repositionActiveBiblePreview(event) {
    if (!activeBiblePreview) return;
    // Captured scroll events also come from the passage itself. Moving/resizing
    // its scroll container during that gesture can interrupt mobile scrolling.
    if (event && event.type === 'scroll' && event.target && activeBiblePreview.preview.contains(event.target)) return;
    if (!activeBiblePreview.link.isConnected) { closeBiblePreview(false); return; }
    var rect = activeBiblePreview.link.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) { closeBiblePreview(false); return; }
    positionBiblePreview(activeBiblePreview.link, activeBiblePreview.preview);
  }
  function openBiblePreview(link, pinned) {
    var wrapper = link && link.closest('.bible-reference-wrap'), previewId = link && link.getAttribute('aria-controls');
    var preview = previewId && document.getElementById(previewId);
    if (!wrapper || !preview) return;
    if (pinned) suppressBiblePreviewHover = null;
    if (biblePreviewCloseTimer) { window.clearTimeout(biblePreviewCloseTimer); biblePreviewCloseTimer = null; }
    if (activeBiblePreview && activeBiblePreview.link !== link) closeBiblePreview(false);
    if (activeBiblePreview && activeBiblePreview.link === link) {
      if (pinned) { activeBiblePreview.pinned = true; wrapper.classList.add('is-pinned'); }
    } else {
      activeBiblePreview = {
        link: link,
        wrapper: wrapper,
        preview: preview,
        originalParent: preview.parentNode,
        originalNextSibling: preview.nextSibling,
        pinned: !!pinned
      };
      document.body.appendChild(preview);
      var previewSelect = preview.querySelector('[data-bible-version]');
      var previewVersion = pickerBibleVersion(validBibleVersion(S.settings.bibleVersion));
      if (previewSelect) {
        if (previewSelect.dataset) { previewSelect.dataset.currentVersion = previewVersion; previewSelect.dataset.userSelected = 'false'; }
        previewSelect.innerHTML = bibleVersionOptions(previewVersion);
      }
      updateBiblePickerNotice(preview.querySelector('.bible-version-picker'));
    }
    wrapper.classList.add('is-open');
    preview.classList.add('is-open');
    if (pinned) wrapper.classList.add('is-pinned');
    link.setAttribute('aria-expanded', 'true');
    positionBiblePreview(link, preview);
    loadBiblePreviewText(link, preview);
  }
  function scheduleBiblePreviewClose() {
    if (!activeBiblePreview || activeBiblePreview.pinned) return;
    if (biblePreviewCloseTimer) window.clearTimeout(biblePreviewCloseTimer);
    biblePreviewCloseTimer = window.setTimeout(function () {
      biblePreviewCloseTimer = null;
      if (!activeBiblePreview || activeBiblePreview.pinned) return;
      if (isWithinActiveBiblePreview(document.activeElement)) return;
      closeBiblePreview(false);
    }, 180);
  }
  function isTouchLayout() {
    return !!(window.matchMedia && window.matchMedia('(hover: none)').matches);
  }
  var uid = function () { return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4); };
  var slug = function (t) { return t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'deck'; };
  var shuffle = function (a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; };
  var deck = function (id) { return S.decks.filter(function (d) { return d.id === id; })[0]; };
  var prog = function (id) {
    var p = S.progress[id];
    if (!p || typeof p !== 'object' || Array.isArray(p) || !p.cards || typeof p.cards !== 'object' || Array.isArray(p.cards)) p = S.progress[id] = { best: null, cards: {} };
    return p;
  };
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  function allCardItems() {
    var items = [];
    S.decks.forEach(function (d) {
      var p = prog(d.id);
      d.cards.forEach(function (card) { items.push({ deckId: d.id, card: card, record: p.cards[card.id] }); });
    });
    return items;
  }
  function dueReviewItems(items, now) {
    var scheduled = items.filter(function (item) {
      var record = item && item.record;
      return record === 'known' || record === 'unknown' || (record && typeof record === 'object' && !Array.isArray(record));
    });
    return StudyLogic.dueItems(scheduled, now);
  }
  function deckIdsFor(items) {
    return Array.from(new Set(items.map(function (item) { return item.deckId; })));
  }
  function isMastered(deckId, cardId) {
    return StudyLogic.normalizeRecord(prog(deckId).cards[cardId]).box >= 2;
  }
  function trackStudied(count) {
    S.backupReminder = StudyLogic.recordStudied(S.backupReminder, count || 1, Date.now());
  }

  function inlineStarterText() {
    var el = document.getElementById('starter-fallback');
    if (!el) return '';
    try {
      var text = JSON.parse(el.textContent || '""');
      return typeof text === 'string' ? text : '';
    } catch (e) { return ''; }
  }
  function loadStarterFallbackScript() {
    return new Promise(function (resolve) {
      if (typeof window !== 'undefined' && window.CCI_STARTER_DECKS) return resolve(window.CCI_STARTER_DECKS);
      if (typeof document === 'undefined' || !document.createElement || !document.head) return resolve('');
      var s = document.createElement('script');
      s.src = 'decks/starter-decks.js';
      s.onload = function () { resolve((typeof window !== 'undefined' && window.CCI_STARTER_DECKS) || ''); };
      s.onerror = function () { resolve(''); };
      document.head.appendChild(s);
    });
  }
  function loadStarterText() {
    var fallback = inlineStarterText() || (typeof window !== 'undefined' && window.CCI_STARTER_DECKS) || '';
    if (standaloneEdition) return Promise.resolve(fallback);
    if (!window.location || window.location.protocol === 'file:' || typeof window.fetch !== 'function') return fallback ? Promise.resolve(fallback) : loadStarterFallbackScript();

    return window.fetch('decks/manifest.json').then(function (response) {
      if (!response.ok) throw new Error('Could not load deck manifest');
      return response.json();
    }).then(function (files) {
      if (!Array.isArray(files) || !files.length) throw new Error('Deck manifest is empty');
      return Promise.all(files.map(function (file) {
        if (typeof file !== 'string' || file.indexOf('/') >= 0 || file.indexOf('..') >= 0) throw new Error('Invalid deck file name');
        return window.fetch('decks/' + file).then(function (response) {
          if (!response.ok) throw new Error('Could not load ' + file);
          return response.text();
        });
      }));
    }).then(function (texts) { return texts.join('\n\n'); }).catch(function () { return fallback ? fallback : loadStarterFallbackScript(); });
  }

  function inlineDevotionalsData() {
    var el = document.getElementById('devotionals-fallback');
    if (!el) return [];
    try {
      var data = JSON.parse(el.textContent || '[]');
      return Array.isArray(data) ? data : [];
    } catch (e) { return []; }
  }
  function loadDevotionals() {
    var el = document.getElementById('devotionals-fallback');
    if (!el) return Promise.resolve([]);
    var fallback = inlineDevotionalsData();
    if (!window.location || window.location.protocol === 'file:' || typeof window.fetch !== 'function') return Promise.resolve(fallback);

    return window.fetch('content/devotionals.json').then(function (response) {
      if (!response.ok) throw new Error('Could not load devotionals');
      return response.json();
    }).then(function (data) {
      return Array.isArray(data) && data.length ? data : fallback;
    }).catch(function () { return fallback; });
  }

  function inlineLessonVideosData() {
    var el = document.getElementById('lesson-videos-fallback');
    if (!el) return { schemaVersion: 1, videos: [] };
    try { return JSON.parse(el.textContent || '{"schemaVersion":1,"videos":[]}'); } catch (e) { return { schemaVersion: 1, videos: [] }; }
  }
  function inlineLessonTranscriptsData() {
    var el = document.getElementById('lesson-transcripts-fallback');
    if (!el) return { schemaVersion: 1, transcripts: [] };
    try { return JSON.parse(el.textContent || '{"schemaVersion":1,"transcripts":[]}'); } catch (e) { return { schemaVersion: 1, transcripts: [] }; }
  }
  function normalizeLessonVideos(data, transcriptData) {
    if (!data || data.schemaVersion !== 1 || !Array.isArray(data.videos)) return [];
    var transcriptFiles = Object.create(null);
    if (transcriptData && transcriptData.schemaVersion === 1 && Array.isArray(transcriptData.transcripts)) {
      transcriptData.transcripts.forEach(function (item) {
        if (item && /^[a-zA-Z0-9._-]{1,120}$/.test(item.videoId || '') && typeof item.file === 'string' && /^[a-zA-Z0-9._-]{1,240}\.srt$/i.test(item.file)) {
          transcriptFiles[item.videoId] = item.file.replace(/\.srt$/i, '.vtt');
        }
      });
    }
    function mediaUrl(value) {
      if (typeof value !== 'string' || !value.trim()) return '';
      try {
        var parsed = new URL(value.trim(), window.location && window.location.href || 'http://localhost/');
        if (parsed.protocol !== 'https:' && !(window.location && parsed.origin === window.location.origin && parsed.protocol === 'http:')) return '';
        return value.trim();
      } catch (e) { return ''; }
    }
    return data.videos.filter(function (item) {
      return item && /^[a-zA-Z0-9._-]{1,120}$/.test(item.id || '') && /^d-[a-z0-9-]{1,120}$/.test(item.deckId || '') && typeof item.title === 'string';
    }).map(function (item) {
      var objectKey = typeof item.objectKey === 'string' && item.objectKey.length <= 1024 && !item.objectKey.startsWith('/') && item.objectKey.split('/').every(function (part) { return part && part !== '.' && part !== '..'; }) && /\.mp4$/i.test(item.objectKey) ? item.objectKey : '';
      var apiBase = account ? account.apiBase : (window.CCI_API_BASE || (Account && Account.DEFAULT_API_BASE) || '');
      var mappedTranscript = transcriptFiles[item.id] ? apiBase + '/transcript/' + encodeURIComponent(transcriptFiles[item.id]) : '';
      var captionsUrl = mediaUrl(item.captionsUrl) || mappedTranscript;
      return {
        id: item.id,
        deckId: item.deckId,
        title: item.title.trim(),
        group: typeof item.group === 'string' ? item.group.trim() : '',
        videoUrl: objectKey ? apiBase + '/api/videos?key=' + encodeURIComponent(objectKey) : '',
        objectKey: objectKey,
        posterUrl: mediaUrl(item.posterUrl),
        captionsUrl: captionsUrl,
        transcriptUrl: mediaUrl(item.transcriptUrl) || captionsUrl,
        captionsLanguage: typeof item.captionsLanguage === 'string' && /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(item.captionsLanguage) ? item.captionsLanguage : (transcriptData && /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(transcriptData.language || '') ? transcriptData.language : 'en'),
        captionsLabel: typeof item.captionsLabel === 'string' && item.captionsLabel.trim() ? item.captionsLabel.trim() : 'English'
      };
    }).filter(function (item) { return !!item.objectKey && !!item.videoUrl; });
  }
  function loadLessonVideos() {
    var fallback = inlineLessonVideosData(), transcriptFallback = inlineLessonTranscriptsData();
    if (!window.location || window.location.protocol === 'file:' || typeof window.fetch !== 'function') return Promise.resolve(normalizeLessonVideos(fallback, transcriptFallback));
    var videosRequest = window.fetch('content/lesson-videos.json').then(function (response) {
      if (!response.ok) throw new Error('Could not load lesson videos');
      return response.json();
    }).catch(function () { return fallback; });
    var transcriptsRequest = window.fetch('content/lesson-transcripts.json').then(function (response) {
      if (!response.ok) throw new Error('Could not load lesson transcripts');
      return response.json();
    }).catch(function () { return transcriptFallback; });
    return Promise.all([videosRequest, transcriptsRequest]).then(function (results) {
      var data = results[0], transcripts = results[1], normalized = normalizeLessonVideos(data, transcripts);
      return normalized.length || (data && Array.isArray(data.videos) && data.videos.length === 0) ? normalized : normalizeLessonVideos(fallback, transcriptFallback);
    }).catch(function () { return normalizeLessonVideos(fallback, transcriptFallback); });
  }
  function lessonVideosForDeck(deckId) {
    return LESSON_VIDEOS.filter(function (item) {
      return item.deckId === deckId || (deckId && item.deckId && (item.deckId.indexOf(deckId) === 0 || deckId.indexOf(item.deckId) === 0));
    });
  }
  function lessonVideoRouteFromSearch(search) {
    var videoId = '', timeValue = '', contextValue = '', isReferenceTab = false;
    String(search || '').replace(/^\?/, '').split('&').forEach(function (parameter) {
      var separator = parameter.indexOf('=');
      var key = separator < 0 ? parameter : parameter.slice(0, separator);
      var value = separator < 0 ? '' : parameter.slice(separator + 1);
      if (key === 'lessonVideo') videoId = value;
      if (key === 'lessonTime') timeValue = value;
      if (key === 'lessonRef' && value === '1') isReferenceTab = true;
      if (key === 'lessonContext') {
        try { contextValue = decodeURIComponent(value); } catch (_) { contextValue = ''; }
      }
    });
    if (!/^[A-Za-z0-9._-]{1,120}$/.test(videoId) || !/^\d{1,5}$/.test(timeValue)) return null;
    var time = Number(timeValue);
    if (!Number.isInteger(time) || time < 0 || time > 86400) return null;
    var video = LESSON_VIDEOS.find(function (item) { return item.id === videoId; });
    if (!video || !video.deckId) return null;
    var deckVideos = lessonVideosForDeck(video.deckId);
    var videoIndex = deckVideos.findIndex(function (item) { return item.id === videoId; });
    if (videoIndex < 0) return null;
    if (contextValue.length > 160 || /[\u0000-\u001f\u007f]/.test(contextValue)) contextValue = '';
    var route = { name: 'lesson-video', id: video.deckId, videoIndex: videoIndex, videoTime: time, lessonContext: contextValue };
    if (isReferenceTab) {
      route.autoPlayVideo = true;
      route.referenceTab = true;
    }
    return route;
  }
  function clearLessonVideoSearch(search) {
    if (!window.history || typeof window.history.replaceState !== 'function' || !window.location) return;
    var remaining = String(search || '').replace(/^\?/, '').split('&').filter(function (parameter) {
      if (!parameter) return false;
      var separator = parameter.indexOf('=');
      var key = separator < 0 ? parameter : parameter.slice(0, separator);
      return key !== 'lessonVideo' && key !== 'lessonTime' && key !== 'lessonContext' && key !== 'lessonRef';
    });
    var targetUrl = (window.location.pathname || '') + (remaining.length ? '?' + remaining.join('&') : '') + (window.location.hash || '');
    window.history.replaceState(window.history.state || null, '', targetUrl);
  }
  // Visit-only selection; deliberately separate from persisted learner progress.
  var lessonVideoVisits = Object.create(null);
  var activePlaybackCheckpoint = null;
  var lessonVideoLayoutQuery = null;
  var lessonVideoLayoutListening = false;
  function rememberLessonVideoVisit(deckId, video, time) {
    if (!video) return;
    var previous = lessonVideoVisits[deckId];
    lessonVideoVisits[deckId] = {
      videoId: video.id,
      time: Number.isFinite(time) ? Math.max(0, time) : (previous && previous.videoId === video.id ? previous.time : 0)
    };
  }
  function lessonVideoVisitRoute(deckId, videos) {
    var visit = lessonVideoVisits[deckId];
    if (!visit) {
      var recent = recentWatching(deckId);
      if (recent) visit = { videoId: recent.video.id, time: recent.time };
    }
    var index = visit ? videos.findIndex(function (video) { return video.id === visit.videoId; }) : -1;
    return { name: 'lesson-video', id: deckId, videoIndex: index < 0 ? 0 : index, videoTime: index < 0 ? 0 : visit.time };
  }
  function playbackClock(seconds) {
    seconds = Math.max(0, Math.floor(seconds || 0));
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }
  function recordingPosition(video) {
    var record = S.watchHistory && S.watchHistory[video.id];
    return record && record.deckId === video.deckId ? record : null;
  }
  function resumeTime(record) {
    return record && !(record.duration && record.time >= record.duration - 2) ? record.time : 0;
  }
  function recentWatching(deckId) {
    var history = S.watchHistory || {};
    var ids = Object.keys(history).sort(function (a, b) { return history[b].updatedAt - history[a].updatedAt; });
    for (var i = 0; i < ids.length; i++) {
      var record = history[ids[i]], d = deck(record.deckId);
      if (!d || (deckId && deckId !== d.id)) continue;
      var videos = lessonVideosForDeck(d.id);
      var index = videos.findIndex(function (video) { return video.id === ids[i]; });
      if (index >= 0) return { deck: d, video: videos[index], index: index, time: resumeTime(record), record: record };
    }
    return null;
  }
  function savePlaybackPosition(deckId, video, player, owner) {
    if (!video || owner !== activeStorageOwnerId || requestedStorageOwnerId !== owner ||
        !Number.isFinite(player.currentTime) || player.currentTime <= 0 || player.currentTime > 86400) return false;
    var duration = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : null;
    S.watchHistory = MobileStudy.normalizeWatchHistory(Object.assign({}, S.watchHistory, {
      [video.id]: { deckId: deckId, time: player.currentTime, duration: duration, updatedAt: Date.now() }
    }));
    return true;
  }
  function checkpointPlayback(force) {
    if (activePlaybackCheckpoint) activePlaybackCheckpoint(!!force);
  }
  function studyIcon(name, extraClass) {
    return '<img class="study-icon icon-' + name + (extraClass ? ' ' + extraClass : '') + '" src="icons/ui/' + name + '.svg" width="22" height="22" alt="" aria-hidden="true">';
  }
  function recordingTitle(value) {
    var title = String(value || '');
    if (title !== title.toUpperCase()) return title;
    return title.replace(/\b[A-Z][A-Z']*\b/g, function (word) {
      return /^(?:I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII|XIII|XIV|XV|XX|CCI|ESV|NKJV|KJV|NIV|AMP|MSG|RCCG|DNA)$/.test(word)
        ? word : word.charAt(0) + word.slice(1).toLowerCase();
    });
  }
  function recordingRow(video, index, selected, deckId, chapter) {
    var record = recordingPosition(video), time = resumeTime(record);
    var status = selected ? 'Current' : (record ? (time ? 'Resume at ' + playbackClock(time) : 'Replay') : 'Available');
    var duration = record && record.duration ? playbackClock(record.duration) : 'Duration unavailable';
    return '<button type="button" class="lesson-video-segment recording-row' + (selected ? ' is-active' : '') + '" data-act="' + (chapter ? 'open-lesson-video' : 'lesson-video-select') + '" data-id="' + esc(deckId) + '" data-index="' + index + '"' + (selected ? ' aria-current="' + (chapter ? 'step' : 'true') + '"' : '') + ' aria-label="' + esc(recordingTitle(video.title) + ', ' + status + (selected && chapter ? ' selection' : '')) + '">' +
      '<span class="recording-row-number" aria-hidden="true">' + studyIcon('play-circle') + '</span><span class="recording-row-copy"><strong>' + esc(recordingTitle(video.title)) + '</strong><small>' + esc(duration) + '</small></span><span class="recording-row-status">' + esc(status) + '</span></button>';
  }
  function studyPageHeader(backDeckId, extra, desktopActions, backTarget) {
    var target = backTarget || (V.name === 'lesson-video'
      ? { act: 'lesson-video-back', label: 'Back to lesson', id: backDeckId }
      : { act: 'nav-tab', tab: 'journey', label: 'Back to Journey', id: backDeckId });
    var backLabel = target.label || 'Back to Journey';
    var showBack = !!(backDeckId || backTarget);
    return '<header class="concept-header">' + (showBack ? '<button type="button" class="concept-back" data-act="' + esc(target.act) + '"' + (target.tab ? ' data-tab="' + esc(target.tab) + '"' : '') + (target.id ? ' data-id="' + esc(target.id) + '"' : '') + ' aria-label="' + esc(backLabel) + '">' + studyIcon('chevron-left') + '<span class="concept-back-label" aria-hidden="true">' + esc(backLabel) + '</span></button>' : '') +
      (showBack ? '<strong class="concept-header-brand">' + studyBrand + '</strong>' : '<h1 class="concept-header-brand">' + studyBrand + '</h1>') +
      (desktopActions || '') +
      '<details class="study-page-navigation"><summary aria-label="Open navigation">' + studyIcon('menu') + '</summary><div class="study-page-navigation-panel"><nav aria-label="Study navigation">' +
      ['home', 'journey', 'practice', 'progress', 'settings'].map(function (tab) {
        var active = V.name === tab || (tab === 'journey' && (V.name === 'book' || V.name === 'chapter' || V.name === 'lesson-video'));
        return '<button type="button" data-act="nav-tab" data-tab="' + tab + '"' + (active ? ' aria-current="page"' : '') + '>' + tab.charAt(0).toUpperCase() + tab.slice(1) + '</button>';
      }).join('') + '</nav>' + (extra || '') + '</div></details></header>';
  }
  function compactSessionContext(session) {
    if (!session) return '';
    var ids = session.ids || [], d = deck(ids[0] || (session.cards && session.cards[0] && session.cards[0].deckId));
    var matchedBook = ids.length > 1 && typeof triumph30BookForIds === 'function' ? triumph30BookForIds(ids) : null;
    var label = matchedBook ? matchedBook.title + ' (' + ids.length + ' sessions)' : ids.length > 1 ? ids.length + ' lessons' : (d ? MobileStudy.parseChapterTitle(d.title).topic : 'Saved study session');
    var videoId = session.opts && session.opts.videoId;
    var video = d && videoId ? lessonVideosForDeck(d.id).find(function (item) { return item.id === videoId; }) : null;
    return label + (video ? ' · ' + recordingTitle(video.title) : '');
  }
  function nextRecordingChoices(watching) {
    var choices = [];
    S.decks.forEach(function (d) {
      lessonVideosForDeck(d.id).forEach(function (video, index) { choices.push({ deck: d, video: video, index: index }); });
    });
    var current = watching ? choices.findIndex(function (item) { return item.deck.id === watching.deck.id && item.video.id === watching.video.id; }) : -1;
    return choices.slice(current + 1, current + 4);
  }
  function selectWatchTool(tool, focus) {
    if (V.name !== 'lesson-video' || ['transcript', 'recordings'].indexOf(tool) < 0) return;
    var side = app.querySelector('.lesson-video-side');
    if (!side) return;
    var requestedTab = side.querySelector('[data-act="watch-tool"][data-tool="' + tool + '"]');
    if (!requestedTab || requestedTab.disabled) return;
    V.watchTool = tool;
    side.dataset.watchTool = tool;
    side.querySelectorAll('[data-act="watch-tool"]').forEach(function (tab) {
      var active = tab.dataset.tool === tool;
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus();
    });
    var panel = side.querySelector('#watch-' + tool + '-panel');
    if (panel) panel.open = true;
  }
  function adjacentLessonDestination(deckId, direction) {
    // Use the curriculum order, including missing lessons; never skip to a later recording.
    var index = STARTER_DECKS.findIndex(function (source) { return 'd-' + slug(source.title) === deckId; });
    if (index < 0) return { kind: 'unknown' };
    var targetIndex = index + (direction === 'previous' ? -1 : 1);
    if (targetIndex < 0) return { kind: 'first' };
    if (targetIndex >= STARTER_DECKS.length) return { kind: 'last' };
    var source = STARTER_DECKS[targetIndex], id = 'd-' + slug(source.title), next = deck(id);
    var title = MobileStudy.parseChapterTitle(source.title).topic;
    if (!next) return { kind: 'missing', title: title };
    return { kind: lessonVideosForDeck(id).length ? 'video' : 'chapter', id: id, title: title };
  }
  function nextLessonDestination(deckId) { return adjacentLessonDestination(deckId, 'next'); }
  function previousLessonDestination(deckId) { return adjacentLessonDestination(deckId, 'previous'); }
  function openAdjacentLesson(direction) {
    if (V.name !== 'lesson-video' || pendingSessionStart || pendingSessionResume) return;
    var videos = lessonVideosForDeck(V.id);
    var index = Math.max(0, Math.min(V.videoIndex || 0, videos.length - 1));
    if (videos.length && (direction === 'previous' ? index !== 0 : index !== videos.length - 1)) return;
    var next = adjacentLessonDestination(V.id, direction);
    if (next.kind !== 'video' && next.kind !== 'chapter') return;
    var player = document.getElementById('lesson-video-player');
    rememberLessonVideoVisit(V.id, videos[V.videoIndex || 0], player ? player.currentTime : undefined);
    if (player) player.pause();
    // Preserve practice snapshots; this navigation does not submit or finish study.
    if (V.videoStudy && !V.videoStudy.results) saveActiveSession();
    closeModal();
    go(next.kind === 'video'
      ? { name: 'lesson-video', id: next.id, videoIndex: direction === 'previous' ? lessonVideosForDeck(next.id).length - 1 : 0, videoTime: 0 }
      : { name: 'chapter', id: next.id });
    if (next.kind === 'video') restoreLessonVideoSelectionFocus('lesson');
    else {
      var heading = app.querySelector('.chapter-view-title');
      if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
    }
  }
  function openNextLesson() { openAdjacentLesson('next'); }
  function openPreviousLesson() { openAdjacentLesson('previous'); }
  function lessonVideoDirectionButton(direction, videos, index, deckId) {
    var previous = direction === 'previous', label = previous ? 'Previous' : 'Next';
    var boundary = !videos.length || (previous ? index === 0 : index === videos.length - 1);
    if (!boundary) {
      var target = index + (previous ? -1 : 1);
      return '<button type="button" class="btn lesson-video-nav-button" data-act="lesson-video-select" data-video-nav="' + direction + '" data-index="' + target + '" aria-label="' + label + ' recording: ' + esc(recordingTitle(videos[target].title)) + '">' + (previous ? '‹ ' : '') + label + ' recording: ' + esc(recordingTitle(videos[target].title)) + (previous ? '' : ' ›') + '</button>';
    }
    var adjacent = adjacentLessonDestination(deckId, direction), available = adjacent.kind === 'video' || adjacent.kind === 'chapter';
    var title = adjacent.title || (adjacent.kind === 'first' ? 'First lesson' : adjacent.kind === 'last' ? 'Final lesson' : 'No adjacent lesson');
    var note = adjacent.kind === 'chapter' ? 'No video available · Open lesson overview' : adjacent.kind === 'missing' ? 'Unavailable on this device' : '';
    var name = label + ' lesson' + (adjacent.title ? ': ' + adjacent.title : ' · ' + title) + (note ? '. ' + note : '');
    return '<button type="button" class="btn lesson-video-nav-button lesson-video-lesson-button' + (available && !previous ? ' primary' : '') + '" data-video-nav="' + direction + '"' + (available ? ' data-act="lesson-video-' + direction + '-lesson"' : ' disabled') + ' aria-label="' + esc(name) + '"><span>' + (previous ? '‹ ' : '') + label + ' lesson' + (adjacent.title ? ':' : '') + '</span><span class="lesson-video-destination">' + esc(title) + (previous || !available ? '' : ' ›') + '</span>' + (note ? '<span class="lesson-video-boundary-note">' + esc(note) + '</span>' : '') + '</button>';
  }
  function restoreLessonVideoSelectionFocus(direction) {
    var navigation = app.querySelector('.lesson-video-navigation');
    if (navigation && direction) {
      var button = direction === 'next' || direction === 'previous' ? navigation.querySelector('[data-video-nav="' + direction + '"]') : null;
      var contextHeading = document.getElementById('lesson-video-navigation-context');
      navigation.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      if (button && !button.disabled) button.focus({ preventScroll: true });
      else if (contextHeading) contextHeading.focus({ preventScroll: true });
      return;
    }
    var header = app.querySelector('.lesson-video-topbar');
    if (header) {
      var title = document.getElementById('lesson-video-title');
      var target = navigation && navigation.parentNode === header ? header : title;
      if (target) target.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
      if (title) title.focus({ preventScroll: true });
      return;
    }
    returnToLessonVideo();
  }
  function syncLessonVideoLayout() {
    if (V.name !== 'lesson-video') return;
    var page = app.querySelector('.lesson-video-page');
    if (!page || typeof page.querySelector !== 'function') return;
    if (!lessonVideoLayoutListening && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', syncLessonVideoLayout);
      lessonVideoLayoutListening = true;
    }
    if (!lessonVideoLayoutQuery && typeof window.matchMedia === 'function') {
      lessonVideoLayoutQuery = window.matchMedia('(min-width: 1024px)');
      if (lessonVideoLayoutQuery.addEventListener) lessonVideoLayoutQuery.addEventListener('change', syncLessonVideoLayout);
      else if (lessonVideoLayoutQuery.addListener) lessonVideoLayoutQuery.addListener(syncLessonVideoLayout);
    }
    var navigation = page.querySelector('.lesson-video-navigation');
    var navigationTarget = page.querySelector('.lesson-video-navigation-slot');
    var watchingTools = page.querySelector('.lesson-video-side');
    if (watchingTools && watchingTools.dataset && window.innerWidth >= 1024) selectWatchTool(watchingTools.dataset.watchTool || 'transcript', false);
    var focused = document.activeElement;
    if (navigation && navigationTarget && navigation.parentNode !== navigationTarget) navigationTarget.appendChild(navigation);
    var frame = page.querySelector('.lesson-video-frame');
    if (frame && page.style && Number.isFinite(window.innerHeight)) {
      var frameTop = frame.getBoundingClientRect().top + (window.scrollY || 0);
      var fitWidth = Math.max(144, (window.innerHeight - frameTop - 12) * 16 / 9);
      page.style.setProperty('--lesson-video-fit-width', fitWidth + 'px');
    }
    if (focused && focused !== document.activeElement && page.contains(focused)) focused.focus({ preventScroll: true });
    if (focused && navigation && typeof navigation.contains === 'function' && navigation.contains(focused)) {
      navigation.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
  }
  function lessonVideoStudyHeading(session, section, videos) {
    var mode = session.name === 'flash' ? 'Flashcards' : 'Quiz';
    var options = session.opts || {};
    var index = options.videoId ? videos.findIndex(function (video) { return video.id === options.videoId; }) : -1;
    if (index >= 0) return { title: 'Video ' + (index + 1) + ' · ' + mode, subtitle: videos[index].title };
    if (Object.prototype.hasOwnProperty.call(options, 'videoId') && options.videoId === null) return { title: 'Lesson ' + section + ' ' + mode, subtitle: 'All lesson study material' };
    return { title: mode, subtitle: 'Lesson ' + section + ' · Saved study session' };
  }
  function lessonVideoGroups(videos, selectedIndex, chapter) {
    var groups = [];
    videos.forEach(function (item, itemIndex) {
      var name = item.group || '';
      if (!groups.length || groups[groups.length - 1].name !== name) groups.push({ name: name, start: itemIndex, items: [] });
      groups[groups.length - 1].items.push(item);
    });
    var selected = videos[selectedIndex];
    var html = !chapter && selected && selected.group ? '<p class="lesson-video-current-group">Current group: <strong>' + esc(selected.group) + '</strong></p>' : '';
    groups.forEach(function (group) {
      var isCurrent = selectedIndex >= group.start && selectedIndex < group.start + group.items.length;
      if (group.name) html += '<details class="lesson-video-group"' + (isCurrent ? ' open' : '') + '><summary><h3>' + esc(group.name) + '</h3><span class="lesson-video-group-count">' + group.items.length + ' videos' + (isCurrent && !chapter ? ' · Current group' : '') + '</span></summary><div class="lesson-video-group-buttons">';
      group.items.forEach(function (item, offset) {
        var itemIndex = group.start + offset, active = itemIndex === selectedIndex;
        html += recordingRow(item, itemIndex, active, item.deckId, chapter);
      });
      if (group.name) html += '</div></details>';
    });
    return html;
  }
  function showLessonVideoFeedback(feedback, message, retryable) {
    if (!feedback) return;
    feedback.querySelector('[role="status"]').textContent = message;
    feedback.querySelector('button').hidden = !retryable;
  }
  function bindLessonVideoFeedback(player, feedback) {
    if (!player || !feedback) return;
    var restoredTime = null;
    function show(message, retryable) { showLessonVideoFeedback(feedback, message, retryable); }
    function ready() {
      if (player.error) return;
      if (restoredTime !== null && player.readyState >= 1) {
        var time = restoredTime;
        restoredTime = null;
        try { player.currentTime = Math.min(time, Number.isFinite(player.duration) ? player.duration : time); } catch (e) {}
      }
      show('', false);
    }
    player.addEventListener('loadstart', function () { show('Loading video…', false); });
    player.addEventListener('waiting', function () { show('Buffering video. Playback will continue when ready.', false); });
    player.addEventListener('stalled', function () { show('The video connection is slow. Check your connection or retry the video.', true); });
    ['loadedmetadata', 'canplay', 'playing'].forEach(function (event) { player.addEventListener(event, ready); });
    function failed() {
      var code = player.error && player.error.code;
      show(code === 3 || code === 4 ? 'This video could not be played. Retry, or try another browser if the problem continues.' : 'The video could not load. Check your connection and retry. If access has expired, sign in again through Settings.', true);
    }
    player.addEventListener('error', failed);
    // A failed <source> does not necessarily raise an error on the video itself.
    var source = player.querySelector && player.querySelector('source');
    if (source) source.addEventListener('error', failed);
    feedback.querySelector('button').addEventListener('click', function () {
      restoredTime = Number.isFinite(player.currentTime) ? player.currentTime : 0;
      player.pause();
      show('Retrying video…', false);
      player.load();
    });
    if (player.error) failed();
    else if (player.readyState >= 3) ready();
    else show('Loading video…', false);
  }
  function seekLessonTranscript(player, details, time) {
    if (!player || !details || !Number.isFinite(time) || time < 0) return;
    var target = Number.isFinite(player.duration) ? Math.min(time, player.duration) : time;
    var status = details.querySelector('.lesson-transcript-status');
    var back = details.querySelector('[data-act="lesson-video-return"]');
    if (back) back.hidden = false;
    if (player.readyState === 0 || player.error) {
      if (status) status.textContent = 'The video is not ready to seek yet. Load or retry the video, then try again.';
      return;
    }
    try { player.currentTime = target; } catch (e) {
      if (status) status.textContent = 'The video is not ready to seek yet. Wait for it to load and try again.';
      return;
    }
    var seconds = Math.floor(target), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
    var timestamp = [hours, minutes % 60, seconds % 60].map(function (value) { return String(value).padStart(2, '0'); }).join(':');
    if (status) status.textContent = 'Moved video to ' + timestamp + '. ' + (player.paused ? 'Playback remains paused.' : 'Playback continues.');
  }
  function cardMatchesVideo(card, video) {
    if (!card || !video || !card.ref) return false;
    var normTitle = String(video.title).toLowerCase().replace(/[^a-z0-9]/g, '');
    var normId = String(video.id).replace(/^section-\d+-/, '').toLowerCase().replace(/[^a-z0-9]/g, '');

    var refPrefix = card.ref.split(/[—–\[\(\-]/)[0].trim();
    var normRefPrefix = refPrefix.toLowerCase().replace(/[^a-z0-9]/g, '');

    if (normRefPrefix && (normRefPrefix === normTitle || normRefPrefix === normId)) return true;

    var titleParts = video.title.trim().split(/\s+/);
    var lastWord = titleParts[titleParts.length - 1].replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (/^[IVXLCDM]+$/.test(lastWord)) {
      var baseTitle = titleParts.slice(0, -1).join(' ').replace(/[^a-zA-Z0-9]/g, '');
      var romanRegex = new RegExp('\\b' + baseTitle.split('').join('[^a-zA-Z0-9]*') + '[^a-zA-Z0-9]+' + lastWord + '\\b', 'i');
      if (romanRegex.test(card.ref)) return true;
    }

    if (/^\d+$/.test(lastWord)) {
      var baseTitleNum = titleParts.slice(0, -1).join(' ').replace(/[^a-zA-Z0-9]/g, '');
      var numRegex = new RegExp('\\b' + baseTitleNum.split('').join('[^a-zA-Z0-9]*') + '[^a-zA-Z0-9]+' + lastWord + '\\b', 'i');
      if (numRegex.test(card.ref)) return true;
    }

    var cleanTitle = video.title.replace(/[^a-zA-Z0-9]/g, '');
    var boundaryRegex = new RegExp('\\b' + cleanTitle.split('').join('[^a-zA-Z0-9]*') + '\\b', 'i');
    return boundaryRegex.test(card.ref);
  }
  function cardsForVideo(deckItem, video) {
    if (!deckItem || !video || !Array.isArray(deckItem.cards)) return [];
    return deckItem.cards.filter(function (card) { return cardMatchesVideo(card, video); });
  }
  function parseTimeToSeconds(timeStr) {
    if (!timeStr) return 0;
    var parts = timeStr.trim().split(':').map(Number);
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  }
  function resolveVideoForRef(refSegment, currentDeckId) {
    if (!refSegment) return null;
    var candidateVideos = currentDeckId ? lessonVideosForDeck(currentDeckId) : LESSON_VIDEOS;
    for (var i = 0; i < candidateVideos.length; i++) {
      if (cardMatchesVideo({ ref: refSegment }, candidateVideos[i])) return candidateVideos[i];
    }
    if (candidateVideos !== LESSON_VIDEOS) {
      for (var j = 0; j < LESSON_VIDEOS.length; j++) {
        if (cardMatchesVideo({ ref: refSegment }, LESSON_VIDEOS[j])) return LESSON_VIDEOS[j];
      }
    }
    return null;
  }
  function parseReferenceLinks(refText, currentDeckId) {
    if (!refText || typeof refText !== 'string') return [];
    var parts = refText.split(';');
    var results = [];
    var lastResolvedVideo = null;
    parts.forEach(function (part) {
      var trimmed = part.trim();
      if (!trimmed) return;
      var timeMatch = trimmed.match(/(?:\[|\()?\s*\b(\d{1,2}:\d{2}(?::\d{2})?)\b\s*(?:\]|\))?(?:\s*(?:–|-|to)\s*(?:\[|\()?\s*\b(\d{1,2}:\d{2}(?::\d{2})?)\b\s*(?:\]|\))?)?/);
      var timeStr = timeMatch ? timeMatch[1] : null;
      var endTimeStr = (timeMatch && timeMatch[2]) ? timeMatch[2] : null;
      var rangeStr = timeStr ? (endTimeStr ? (timeStr + '–' + endTimeStr) : timeStr) : null;
      var timeSec = timeStr ? parseTimeToSeconds(timeStr) : 0;
      var video = resolveVideoForRef(trimmed, currentDeckId);
      if (!video && lastResolvedVideo) video = lastResolvedVideo;
      if (video) lastResolvedVideo = video;
      results.push({
        raw: trimmed,
        video: video,
        timeStr: timeStr,
        endTimeStr: endTimeStr,
        rangeStr: rangeStr,
        timeSec: timeSec
      });
    });
    return results;
  }
  function youtubeWatchUrl(videoId, playlistId, timestamp) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId || '')) return '';
    var url = 'https://www.youtube.com/watch?v=' + videoId;
    if (playlistId) url += '&amp;list=' + playlistId;
    if (/^\d{2}:[0-5]\d:[0-5]\d$/.test(timestamp || '')) {
      var parts = timestamp.split(':').map(Number);
      url += '&amp;t=' + (parts[0] * 3600 + parts[1] * 60 + parts[2]);
    }
    return url;
  }
  function podcastEpisodeUrl(d, timestamp) {
    var videoId = podcast && d && podcast.episodes[d.title];
    return youtubeWatchUrl(videoId, podcast && podcast.playlistId, timestamp);
  }
  function triumph30Meta(d) {
    return triumph30 && triumph30.meta && d && triumph30.meta[d.title] ? triumph30.meta[d.title] : null;
  }
  function triumph30SessionUrl(d, timestamp, partKey) {
    var meta = triumph30Meta(d);
    var videoId = (meta && meta.parts && partKey && meta.parts[partKey]) || (triumph30 && d && triumph30.episodes[d.title]);
    return youtubeWatchUrl(videoId, (meta && meta.playlistId) || (triumph30 && triumph30.playlistId), timestamp);
  }
  function studySourceUrl(d, timestamp, partKey) {
    if (podcast) return podcastEpisodeUrl(d, timestamp);
    if (triumph30) return triumph30SessionUrl(d, timestamp, partKey);
    var videoId = nationals && nationals.videoId;
    return youtubeWatchUrl(videoId, '', timestamp);
  }
  function lessonVideoAppPath() {
    if (nationals || podcast || triumph30 || typeof window === 'undefined' || !window.location) return '/app/';
    var pathname = String(window.location.pathname || '');
    if (!pathname) return '/app/';
    if (/^\/app(?:\/index\.html)?\/?$/i.test(pathname)) return '/app/';
    return pathname.replace(/index\.html$/i, '') || '/';
  }
  function lessonVideoHandoffUrl(video, timeSec, context, isReferenceTab) {
    if (!video || !/^[A-Za-z0-9._-]{1,120}$/.test(video.id || '') || !/^d-[a-z0-9-]{1,120}$/.test(video.deckId || '') ||
        !Number.isFinite(timeSec) || timeSec < 0 || !window.location || !/^https?:$/.test(window.location.protocol) || !window.location.origin) return '';
    var url = window.location.origin + lessonVideoAppPath() + '?lessonVideo=' + encodeURIComponent(video.id) + '&lessonTime=' + Math.floor(timeSec);
    if (context) url += '&lessonContext=' + encodeURIComponent(context);
    if (isReferenceTab) url += '&lessonRef=1';
    return url;
  }
  function isStandaloneDisplayMode() {
    try {
      if (typeof window === 'undefined') return false;
      if (window.navigator && window.navigator.standalone === true) return true;
      if (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) return true;
    } catch (e) {}
    return false;
  }
  function shouldOpenVideoRefInNewTab() {
    if (typeof window === 'undefined' || !window.location || !/^https?:$/.test(window.location.protocol || '') || !window.location.origin) return false;
    if (window.CciNative && window.CciNative.isNative) return false;
    if (isStandaloneDisplayMode()) return false;
    if (V && (V.videoStudy || V.name === 'lesson-video')) return false;
    return true;
  }
  function referenceContextText(card) {
    if (!card || typeof card.question !== 'string') return '';
    var text = card.question.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (text.length > 120) text = text.slice(0, 117).replace(/\s+$/, '') + '…';
    return text;
  }
  function renderNationalsSupportingSource(source, currentDeckId) {
    if (!source) return '';
    var match = /^(?:(Core deck: .+?) \| )?Lesson video: (.+?) \[(\d{1,2}:\d{2}(?::\d{2})?)(?:-(\d{1,2}:\d{2}(?::\d{2})?))?\]$/.exec(source);
    if (!match) {
      return '<span class="ref-supporting-sources"><strong>Supporting source could not be linked:</strong> ' + esc(source) + '</span>';
    }
    var sourceRange = match[2] + ' [' + match[3] + (match[4] ? '-' + match[4] : '') + ']';
    var sourceLink = parseReferenceLinks(sourceRange, currentDeckId).filter(function (link) {
      return link.video && link.timeStr;
    })[0];
    var deckLabel = match[1] ? match[1].replace(/^Core deck:\s*/, '') : '';
    var href = sourceLink ? lessonVideoHandoffUrl(sourceLink.video, sourceLink.timeSec, deckLabel) : '';
    if (!href) {
      return '<span class="ref-supporting-sources"><strong>Supporting video unavailable; citation retained:</strong> ' + esc(source) + '</span>';
    }
    deckLabel = deckLabel ? deckLabel + ' · ' : '';
    var rangeLabel = match[3] + (match[4] ? '–' + match[4] : '');
    var linkLabel = deckLabel + match[2] + ' · ' + rangeLabel;
    return '<span class="ref-supporting-sources"><strong>Supporting lesson video:</strong> <a class="ref-lesson-video-link" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer" aria-label="Open lesson video: ' + esc(linkLabel) + '">' + esc(linkLabel) + '</a></span>';
  }
  function renderReferenceNote(card, currentDeckId) {
    var sourceTime = (podcast || triumph30) && card && /(?:^| — )(\d{2}:[0-5]\d:[0-5]\d)$/.exec(card.ref || '');
    var nationalsReference = nationals && card && /^Nationals video - (\d{2}:\d{2}:\d{2})-(\d{2}:\d{2}:\d{2})(?:;\s*(.+))?$/.exec(card.ref || '');
    var timestamp = sourceTime ? sourceTime[1] : nationalsReference ? nationalsReference[1] : '';
    var sourceSegment = triumph30 && sourceTime && /^(.+?) — \d{2}:[0-5]\d:[0-5]\d$/.exec(card.ref || '');
    var partMatch = sourceSegment && /\((Part \d+)\)$/.exec(sourceSegment[1]);
    var episodeUrl = studySourceUrl(deck(currentDeckId), timestamp, partMatch ? partMatch[1] : '');
    if (episodeUrl) {
      var timeLabel = nationalsReference ? nationalsReference[1] + '-' + nationalsReference[2] : timestamp;
      var supportingSources = nationalsReference ? renderNationalsSupportingSource(nationalsReference[3], currentDeckId) : '';
      var sourcePrefix = sourceSegment ? '<strong>' + esc(sourceSegment[1]) + ':</strong> ' : '';
      return '<p class="card-note card-ref">' + sourcePrefix + '<a href="' + episodeUrl + '" target="_blank" rel="noopener noreferrer">' + (timestamp ? 'Watch on YouTube at ' + esc(timeLabel) : 'Watch the source video on YouTube') + '</a>' + supportingSources + '</p>';
    }
    if (!card || !card.ref) return '';
    var links = parseReferenceLinks(card.ref, currentDeckId);
    var hasClickable = links.some(function (l) { return l.video && l.timeStr; });
    if (!hasClickable) {
      return '<p class="card-note card-ref"><strong>Reference:</strong> ' + esc(card.ref) + '</p>';
    }
    var openInNewTab = shouldOpenVideoRefInNewTab();
    var refContext = openInNewTab ? referenceContextText(card) : '';
    var partsHtml = links.map(function (link) {
      if (!link.video || !link.timeStr) {
        return esc(link.raw);
      }
      var preRollSec = Math.max(0, link.timeSec - 3);
      var displayRange = link.rangeStr || link.timeStr;
      var label = (link.video.title ? link.video.title + ' ' : '') + '· ' + displayRange;
      var timeDesc = 'Watch video from ' + link.timeStr + (link.endTimeStr ? ' to ' + link.endTimeStr : '');
      var handoffUrl = openInNewTab ? lessonVideoHandoffUrl(link.video, preRollSec, refContext, true) : '';
      if (handoffUrl) {
        var linkTitle = timeDesc + ' (with 3s lead-in, opens in a new tab)';
        return '<a class="ref-timestamp-btn" href="' + esc(handoffUrl) + '" target="_blank" rel="noopener noreferrer" data-video-id="' + esc(link.video.id) + '" data-time="' + preRollSec + '" aria-label="' + esc(timeDesc + ' (opens in a new tab)') + '" title="' + esc(linkTitle) + '">' +
          '<span class="ref-play-icon" aria-hidden="true">▶</span> ' + esc(label) +
        '</a>';
      }
      var titleText = timeDesc + ' (with 3s lead-in)';
      return '<button type="button" class="ref-timestamp-btn" data-act="seek-video-reference" data-deck-id="' + esc(link.video.deckId) + '" data-video-id="' + esc(link.video.id) + '" data-time="' + preRollSec + '" aria-label="' + esc(timeDesc) + '" title="' + esc(titleText) + '">' +
        '<span class="ref-play-icon" aria-hidden="true">▶</span> ' + esc(label) +
      '</button>';
    }).join(' <span class="ref-separator">·</span> ');

    return '<p class="card-note card-ref"><strong>Reference:</strong> ' + partsHtml + '</p>';
  }
  function nativeTicketUrl(value, ticket) {
    if (!value || !ticket || !account || !account.apiBase) return '';
    try {
      var url = new URL(value, account.apiBase + '/');
      var api = new URL(account.apiBase);
      if (url.origin !== api.origin || (url.pathname !== '/api/videos' && !/^\/transcript\/[A-Za-z0-9._-]+\.vtt$/i.test(url.pathname))) return '';
      url.searchParams.set('ticket', ticket);
      return url.toString();
    } catch (e) { return ''; }
  }
  function refreshNativeVideoTicket(force) {
    if (!account || !window.CciNative || !window.CciNative.isNative || V.name !== 'lesson-video' || !accountStatus.user || !accountStatus.videoReady || typeof account.preparePlaybackTicket !== 'function') return;
    var video = lessonVideosForDeck(V.id)[Number.isInteger(V.videoIndex) ? V.videoIndex : 0];
    if (!video) return;
    account.preparePlaybackTicket(video.id, !!force).then(function (ticket) {
      if (!ticket || V.name !== 'lesson-video' || V.id !== video.deckId || lessonVideosForDeck(V.id)[V.videoIndex] !== video) return;
      var player = document.getElementById('lesson-video-player');
      if (!player) { render(true); return; }
      var videoUrl = nativeTicketUrl(video.videoUrl, ticket);
      var captionsUrl = nativeTicketUrl(video.captionsUrl, ticket);
      if (!videoUrl) return;
      var source = player.querySelector('source');
      if (!source || source.src === videoUrl) return;
      var currentTime = Number.isFinite(player.currentTime) ? player.currentTime : 0;
      var wasPlaying = !player.paused && !player.ended;
      var restored = false;
      var restorePlayback = function () {
        if (restored) return;
        restored = true;
        try { player.currentTime = Math.min(currentTime, Number.isFinite(player.duration) ? player.duration : currentTime); } catch (e) {}
        if (wasPlaying) {
          var playbackAttempt = player.play();
          if (playbackAttempt && playbackAttempt.catch) playbackAttempt.catch(function () {});
        }
      };
      source.src = videoUrl;
      var track = player.querySelector('track');
      if (track && captionsUrl) track.src = captionsUrl;
      var transcript = app.querySelector('.lesson-transcript');
      if (transcript && captionsUrl) {
        transcript.dataset.transcriptUrl = captionsUrl;
        transcript.dataset.loaded = 'false';
        var cues = transcript.querySelector('.lesson-transcript-cues');
        if (cues) { cues.replaceChildren(); cues.hidden = true; }
        var status = transcript.querySelector('.lesson-transcript-status');
        if (status) status.textContent = 'Open to load transcript segments.';
      }
      player.addEventListener('loadedmetadata', restorePlayback, { once: true });
      player.load();
      if (player.readyState >= 1) restorePlayback();
    }).catch(function () {});
  }
  function loadLessonTranscript(url) {
    if (lessonTranscriptCache[url]) return Promise.resolve(lessonTranscriptCache[url]);
    if (lessonTranscriptRequests[url]) return lessonTranscriptRequests[url];
    if (!TranscriptTools || typeof TranscriptTools.parseWebVtt !== 'function') return Promise.reject(new Error('Transcript support is unavailable.'));
    var generation = lessonTranscriptGeneration;
    lessonTranscriptRequests[url] = window.fetch(url, { credentials: 'include', cache: 'no-store' }).then(function (response) {
      if (!response.ok) throw new Error('Transcript could not be loaded.');
      return response.text();
    }).then(function (text) {
      if (generation !== lessonTranscriptGeneration) throw new Error('The account changed. Reopen the transcript after signing in.');
      var cues = TranscriptTools.parseWebVtt(text);
      lessonTranscriptCache[url] = cues;
      delete lessonTranscriptRequests[url];
      return cues;
    }).catch(function (error) {
      if (generation === lessonTranscriptGeneration) delete lessonTranscriptRequests[url];
      throw error;
    });
    return lessonTranscriptRequests[url];
  }
  function clearLessonTranscriptCache() {
    lessonTranscriptGeneration++;
    lessonTranscriptCache = Object.create(null);
    lessonTranscriptRequests = Object.create(null);
  }
  function updateLessonTranscript(details, cues, query) {
    var list = details.querySelector('.lesson-transcript-cues'), status = details.querySelector('.lesson-transcript-status');
    if (!list || !status) return;
    var normalizedQuery = String(query || '').trim().toLowerCase();
    var visible = cues.filter(function (cue) { return !normalizedQuery || cue.text.toLowerCase().indexOf(normalizedQuery) >= 0; });
    list.innerHTML = visible.map(function (cue) {
      var time = cue.startText.slice(0, 8);
      return '<li><button type="button" class="lesson-transcript-cue" data-act="lesson-transcript-seek" data-time="' + (cue.start / 1000) + '" aria-label="Jump to ' + esc(time) + ': ' + esc(cue.text.replace(/\s+/g, ' ')) + '"><time>' + esc(time) + '</time><span>' + esc(cue.text.replace(/\s+/g, ' ')) + '</span></button></li>';
    }).join('');
    list.hidden = visible.length === 0;
    status.textContent = visible.length
      ? (normalizedQuery ? 'Showing ' + visible.length + ' matching transcript ' + (visible.length === 1 ? 'segment.' : 'segments.') : 'Showing all ' + visible.length + ' transcript segments.')
      : 'No transcript segments match that search.';
  }

  function returnToLessonVideo(focusPlayer) {
    var frame = document.querySelector('.lesson-video-frame');
    var title = document.getElementById('lesson-video-title');
    var target = frame || title;
    if (target) {
      var nextTop = Math.max(0, window.scrollY + target.getBoundingClientRect().top - 12);
      window.scrollTo(window.scrollX, nextTop);
    }
    var focusTarget = (focusPlayer && document.getElementById('lesson-video-player')) || title;
    if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus({ preventScroll: true });
  }

  /* ---------- storage ---------- */
  function loadSavedState(raw) {
    S = defaultStudyState();
    try {
      if (raw === null || raw === undefined) return;
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('Invalid saved data');
      S.decks = (Array.isArray(o.decks) ? o.decks : []).filter(function (d) {
        return d && typeof d.id === 'string' && /^[a-zA-Z0-9._-]{1,120}$/.test(d.id) && typeof d.title === 'string' && Array.isArray(d.cards);
      }).map(function (d) {
        return { id: d.id, title: d.title, cards: d.cards.filter(function (c) {
          return c && typeof c.id === 'string' && /^[a-zA-Z0-9._-]{1,180}$/.test(c.id) && typeof c.question === 'string' && Array.isArray(c.options) && c.options.length === 4 && c.options.every(function (x) { return typeof x === 'string'; }) && LET.indexOf(c.answer) >= 0;
        }).map(function (c) { return { id: c.id, question: c.question, options: c.options.slice(), answer: c.answer, explanation: typeof c.explanation === 'string' ? c.explanation : '', ref: typeof c.ref === 'string' ? c.ref : '', bible: typeof c.bible === 'string' ? c.bible : '' }; }) };
      });
      var savedProgress = o.progress && typeof o.progress === 'object' && !Array.isArray(o.progress) ? o.progress : {};
      S.progress = {};
      S.decks.forEach(function (d) {
        var old = savedProgress[d.id]; if (!old || typeof old !== 'object' || Array.isArray(old)) return;
        var cards = {}, oldCards = old.cards && typeof old.cards === 'object' && !Array.isArray(old.cards) ? old.cards : {};
        d.cards.forEach(function (c) {
          var value = oldCards[c.id];
          if (value === 'known' || value === 'unknown' || (value && typeof value === 'object' && !Array.isArray(value))) cards[c.id] = value;
        });
        var best = old.best && Number.isFinite(+old.best.pct) && +old.best.pct >= 0 && +old.best.pct <= 100 ? old.best : null;
        S.progress[d.id] = { best: best, cards: cards };
      });
      S.settings = Object.assign({ theme: 'auto', shuffle: false, showStreak: true, showDraftDevotionals: false }, o.settings && typeof o.settings === 'object' ? o.settings : {});
      S.settings.bibleVersion = validBibleVersion(S.settings.bibleVersion);
      if (['auto', 'light', 'dark'].indexOf(S.settings.theme) < 0) S.settings.theme = 'auto';
      S.settings.shuffle = !!S.settings.shuffle;
      S.settings.showStreak = S.settings.showStreak !== false;
      S.settings.showDraftDevotionals = !!S.settings.showDraftDevotionals;
      delete S.settings.showDraftSermons;
      delete S.settings.experience;
      var hasPriorData = !!o.seeded || (Array.isArray(o.decks) && o.decks.length > 0);
      S.onboarding = MobileStudy.normalizeOnboarding(o.onboarding, hasPriorData);
      S.onboardingDraft = MobileStudy.normalizeOnboardingDraft(o.onboardingDraft);
      S.streak = MobileStudy.normalizeStreak(o.streak);
      S.devotions = (o.devotions && typeof o.devotions === 'object' && !Array.isArray(o.devotions)) ? {
        read: (o.devotions.read && typeof o.devotions.read === 'object' && !Array.isArray(o.devotions.read)) ? o.devotions.read : {},
        saved: (o.devotions.saved && typeof o.devotions.saved === 'object' && !Array.isArray(o.devotions.saved)) ? o.devotions.saved : {},
        carouselHiddenOn: typeof o.devotions.carouselHiddenOn === 'string' ? o.devotions.carouselHiddenOn : null
      } : { read: {}, saved: {}, carouselHiddenOn: null };
      S.completedToday = (o.completedToday && typeof o.completedToday === 'object' && !Array.isArray(o.completedToday)) ? o.completedToday : {};
      S.cloudSyncDeviceId = typeof o.cloudSyncDeviceId === 'string' && /^[a-zA-Z0-9._-]{16,120}$/.test(o.cloudSyncDeviceId) ? o.cloudSyncDeviceId : null;
      S.seeded = !!o.seeded;
      S.dataVersion = Number.isInteger(o.dataVersion) && o.dataVersion >= 0 ? o.dataVersion : 0;
      S.backupReminder = o.backupReminder;
      S.pausedSession = o.pausedSession && typeof o.pausedSession === 'object' && !Array.isArray(o.pausedSession) ? o.pausedSession : null;
      S.watchHistory = MobileStudy.normalizeWatchHistory(o.watchHistory);
    } catch (e) { preserveStorage = true; storageOk = false; storageMessage = 'Saved study data could not be read. To protect it, this app will not overwrite browser storage automatically. Export what you can before deciding whether to clear site data.'; }
  }
  function applyStorageResult(result) {
    var changed = storageOk !== result.ok || storageBackend !== result.backend || storageMessage !== (result.notice || '');
    storageOk = result.ok;
    storageBackend = result.backend;
    storageMessage = result.notice || '';
    if (changed && app.innerHTML) render(true);
  }
  function load() {
    return storageAdapter.load(activeStorageOwnerId).then(function (result) {
      storageOk = result.ok;
      storageBackend = result.backend;
      storageMessage = result.notice || '';
      loadSavedState(result.raw);
    }).catch(function () {
      storageOk = false; storageBackend = 'unavailable';
      storageMessage = 'Study data could not be loaded. Export a backup before continuing.';
    });
  }
  function save(skipCloudSchedule) {
    if (preserveStorage) return Promise.resolve({ ok: false, backend: storageBackend, notice: storageMessage });
    var raw = JSON.stringify(S), owner = activeStorageOwnerId;
    saveQueue = saveQueue.catch(function () {}).then(function () { return storageAdapter.save(raw, owner); }).then(function (result) {
      applyStorageResult(result);
      if (!skipCloudSchedule && owner && accountStatus.user && accountStatus.user.id === owner && !preserveStorage) scheduleCloudProgressSync();
      return result;
    }).catch(function () {
      var result = { ok: false, backend: 'unavailable', notice: 'Study data could not be saved. Export a backup before closing this page.' };
      applyStorageResult(result);
      return result;
    });
    return saveQueue;
  }
  function progressSnapshot(state) {
    state = state || S;
    var currentDeckIds = new Set((state.decks || []).map(function (item) { return item.id; }));
    var starterIds = STARTER_DECKS.map(function (item) { return 'd-' + slug(item.title); }).filter(function (id) { return currentDeckIds.has(id); });
    return ProgressSync ? ProgressSync.extract(state, starterIds) : null;
  }
  var lastCloudSyncTime = 0;
  var MIN_STUDY_SYNC_INTERVAL_MS = 15000;
  var IDLE_SYNC_DELAY_MS = 1500;
  function isInteractiveStudyActive() {
    return V && (V.name === 'quiz' || V.name === 'flash' || (V.name === 'lesson-video' && !!V.videoStudy));
  }
  function scheduleCloudProgressSync(immediate) {
    if (!account || !accountStatus.user || !navigator.onLine || preserveStorage || (V && V.referenceTab)) return;
    if (immediate) {
      if (cloudSyncTimer) { window.clearTimeout(cloudSyncTimer); cloudSyncTimer = null; }
      syncCloudProgress();
      return;
    }
    if (cloudSyncTimer) window.clearTimeout(cloudSyncTimer);
    var delay = IDLE_SYNC_DELAY_MS;
    if (isInteractiveStudyActive()) {
      var elapsed = Date.now() - lastCloudSyncTime;
      delay = Math.max(IDLE_SYNC_DELAY_MS, MIN_STUDY_SYNC_INTERVAL_MS - elapsed);
    }
    cloudSyncTimer = window.setTimeout(function () { cloudSyncTimer = null; syncCloudProgress(); }, delay);
  }
  function syncCloudProgress(importSnapshot) {
    if (!account || !accountStatus.user || !ProgressSync) return Promise.resolve(false);
    if (!navigator.onLine) { accountMessage = 'You are offline. Progress is saved on this device and will sync when you reconnect.'; if (V.name === 'settings') render(true); return Promise.resolve(false); }
    if (cloudSyncTimer) { window.clearTimeout(cloudSyncTimer); cloudSyncTimer = null; }
    var owner = accountStatus.user.id, current = null;
    lastCloudSyncTime = Date.now();
    accountMessage = 'Syncing study progress…';
    if (V.name === 'settings') render(true);
    cloudSyncQueue = cloudSyncQueue.catch(function () {}).then(function () {
      if (!accountStatus.user || accountStatus.user.id !== owner) return false;
      current = progressSnapshot();
      return account.syncProgress(current, ProgressSync, importSnapshot || null, S.cloudSyncDeviceId);
    }).then(function (result) {
      if (!result || !accountStatus.user || accountStatus.user.id !== owner) return false;
      var currentDeckIds = new Set(S.decks.map(function (item) { return item.id; }));
      var starterIds = STARTER_DECKS.map(function (item) { return 'd-' + slug(item.title); }).filter(function (id) { return currentDeckIds.has(id); });
      var latest = progressSnapshot(), changedDuringSync = JSON.stringify(latest) !== JSON.stringify(current);
      var mergedSnapshot = changedDuringSync ? ProgressSync.merge(current, latest, result.snapshot) : result.snapshot;
      S = ProgressSync.apply(S, mergedSnapshot, starterIds);
      S.cloudSyncDeviceId = result.deviceId || S.cloudSyncDeviceId || null;
      accountMessage = result.checkpointSaved === false
        ? 'Progress synced, but this device could not save its sync checkpoint. Local progress is preserved; reconnect to storage before syncing again.'
        : 'Progress synced. Your study data is also saved on this device.';
      if (importSnapshot) guestProgressForImport = null;
      save(true);
      // Background sync must not replace the playing video or its caption/transcript state.
      if (V.name !== 'lesson-video' || !accountStatus.videoReady || !document.getElementById('lesson-video-player')) render(true);
      if (changedDuringSync) scheduleCloudProgressSync();
      return true;
    }).catch(function (error) {
      accountMessage = navigator.onLine ? (error && error.message || 'Progress could not sync. Your local progress is safe; try again.') : 'You are offline. Progress is saved on this device and will sync when you reconnect.';
      if (V.name === 'settings') render(true);
      return false;
    });
    return cloudSyncQueue;
  }
  function switchStorageOwner(owner) {
    owner = typeof owner === 'string' && owner ? owner : null;
    if (owner === requestedStorageOwnerId) return accountSwitchQueue;
    checkpointPlayback(true);
    activePlaybackCheckpoint = null;
    // Finish saving under the old owner before opening another local profile.
    if (activeStorageOwnerId === requestedStorageOwnerId && (isStudySession(V.name) || V.videoStudy)) {
      if (V.name === 'exam' && V.deadline) V.remaining = Math.max(0, V.deadline - Date.now());
      saveActiveSession();
      stopExamTimer();
      pendingSessionStart = null; pendingSessionResume = null;
      closeModal();
      V = { name: 'home' };
      syncHashWithView(V, true);
    } else if (pendingSessionStart || pendingSessionResume) closeModal();
    clearLessonTranscriptCache();
    lessonVideoVisits = Object.create(null);
    requestedStorageOwnerId = owner;
    accountSwitchQueue = accountSwitchQueue.catch(function () {}).then(function () {
      if (owner === activeStorageOwnerId) return;
      return saveQueue.catch(function () {}).then(function () {
        if (!activeStorageOwnerId && owner) {
          var guest = progressSnapshot();
          guestProgressForImport = ProgressSync && ProgressSync.hasProgress(guest) ? guest : null;
        }
        activeStorageOwnerId = owner;
        preserveStorage = false;
        loadSavedState(null);
        return storageAdapter.load(owner).then(function (result) {
          storageOk = result.ok; storageBackend = result.backend; storageMessage = result.notice || '';
          loadSavedState(result.raw);
          seed();
          var reconcile = S.seeded && S.dataVersion >= DATA_VERSION - 3;
          if (reconcile && syncStarterDecks()) save();
          return applyDataMigrations().then(function () {
            if (S.pausedSession) {
              var restoredSession = MobileStudy.restore(S.pausedSession, S.decks);
              S.pausedSession = restoredSession ? MobileStudy.snapshot(restoredSession) : null;
            }
            applyTheme();
            // Resolve setup from the new owner's state; never keep the previous
            // profile's in-memory lesson/answers across sign-in or sign-out.
            if (V.name === 'onboarding') {
              V = S.onboarding.completed ? { name: 'home' } : onboardingView(false);
              syncHashWithView(V, true);
            }
          });
        });
      });
    }).then(function () {
      if (owner && accountStatus.user && accountStatus.user.id === owner) {
        save();
        syncCloudProgress();
      } else if (!owner) {
        guestProgressForImport = null;
        save();
      }
      render(true);
    }).catch(function (error) {
      accountMessage = 'This device’s saved study data could not be opened. It has been left untouched.';
      if (typeof console !== 'undefined' && console.error) console.error('Account storage switch failed:', error);
      render(true);
    });
    return accountSwitchQueue;
  }
  function initializeAccount() {
    if (!account) return Promise.resolve(accountStatus);
    return account.init(function (status) {
      var hadVideoAccess = !!(accountStatus.user && accountStatus.videoReady);
      var priorUserId = accountStatus.user && accountStatus.user.id;
      var sessionRefreshed = Number(status.videoSessionVersion) > lastVideoSessionVersion;
      lastVideoSessionVersion = Number(status.videoSessionVersion) || 0;
      accountStatus = status;
      if (!accountBootReady) return;
      // Remove protected media on account changes, but keep an existing player mounted for same-user renewal outcomes.
      var preserveActivePlayer = V.name === 'lesson-video' && priorUserId && status.user && priorUserId === status.user.id && !!document.getElementById('lesson-video-player');
      if (V.name === 'lesson-video' && hadVideoAccess !== !!(status.user && status.videoReady) && !preserveActivePlayer) render(true);
      var nextOwner = status.user && status.user.id || null;
      if (nextOwner !== requestedStorageOwnerId) switchStorageOwner(nextOwner);
      else if (nextOwner && nextOwner === activeStorageOwnerId && status.videoReady && !cloudSyncTimer) scheduleCloudProgressSync();
      else if (V.name === 'settings') render(true);
      if (sessionRefreshed) refreshNativeVideoTicket(true);
    }).catch(function () {});
  }
  var pendingVideoReturnKey = 'cci-pending-video-return';
  function readPendingVideoReturn() {
    try {
      var saved = JSON.parse(window.sessionStorage.getItem(pendingVideoReturnKey) || 'null');
      if (saved && typeof saved.deckId === 'string' && saved.deckId) return {
        deckId: saved.deckId,
        videoIndex: Number.isInteger(saved.videoIndex) && saved.videoIndex >= 0 ? saved.videoIndex : 0,
        videoId: typeof saved.videoId === 'string' ? saved.videoId : ''
      };
    } catch (e) {}
    return null;
  }
  function savePendingVideoReturn(deckId, videoIndex, videoId) {
    try {
      if (deckId) window.sessionStorage.setItem(pendingVideoReturnKey, JSON.stringify({
        deckId: String(deckId),
        videoIndex: Number.isInteger(videoIndex) && videoIndex >= 0 ? videoIndex : 0,
        videoId: typeof videoId === 'string' ? videoId : ''
      }));
      else window.sessionStorage.removeItem(pendingVideoReturnKey);
    } catch (e) {}
  }
  function returnToPendingVideo(pending) {
    if (!pending || typeof pending.deckId !== 'string' || !pending.deckId) return false;
    var videos = lessonVideosForDeck(pending.deckId);
    var videoIndex = pending.videoId ? videos.findIndex(function (item) { return item.id === pending.videoId; }) : -1;
    if (videoIndex < 0) videoIndex = Number.isInteger(pending.videoIndex) && pending.videoIndex >= 0 ? pending.videoIndex : 0;
    savePendingVideoReturn(null);
    go({ name: 'lesson-video', id: pending.deckId, videoIndex: videoIndex });
    return true;
  }
  function accountAction(action, form) {
    if (!account) { accountMessage = 'Account support is not available in this app build.'; render(true); return; }
    if (action === 'account-retry') {
      if (accountBusy) return;
      accountBusy = true;
      accountMessage = '';
      render(true);
      account.retry().then(function (status) {
        accountStatus = status;
        accountBusy = false;
        render(true);
      }).catch(function () {
        accountBusy = false;
        accountMessage = 'Account services could not be reached. Check your connection and try again.';
        render(true);
      });
      return;
    }
    if (action === 'account-signup' || action === 'account-signin') {
      if (accountBusy) return;
      var emailInput = form && form.elements.email || document.getElementById('account-email');
      var passwordInput = form && form.elements.password || document.getElementById('account-password');
      var email = emailInput ? emailInput.value.trim() : '', password = passwordInput ? passwordInput.value : '';
      if (!email.trim() || !password) { accountMessage = 'Enter your email and password to continue.'; render(true); return; }
      if (action === 'account-signup' && password.length < 8) {
        if (passwordInput) { passwordInput.setAttribute('aria-invalid', 'true'); passwordInput.focus(); }
        accountMessage = 'Use at least 8 characters for a new password.';
        var shortPasswordStatus = document.getElementById('account-message');
        if (shortPasswordStatus) shortPasswordStatus.textContent = accountMessage;
        return;
      }
      if (passwordInput) passwordInput.removeAttribute('aria-invalid');
      accountEmailDraft = email;
      accountBusy = true;
      accountMessage = action === 'account-signup' ? 'Creating your account…' : 'Signing in…';
      var statusNode = document.getElementById('account-message');
      if (statusNode) statusNode.textContent = accountMessage;
      if (form) {
        form.setAttribute('aria-busy', 'true');
        Array.prototype.forEach.call(form.querySelectorAll('input'), function (input) { input.disabled = true; });
        Array.prototype.forEach.call(form.querySelectorAll('button[type="submit"]'), function (button) {
          if (button.value === action) {
            button.setAttribute('aria-disabled', 'true');
            button.textContent = action === 'account-signup' ? 'Creating account…' : 'Signing in…';
          } else button.disabled = true;
        });
      }
      function finishAccountRequest(message, failed, result) {
        accountBusy = false;
        accountMessage = message;
        var pendingReturn = V.name === 'settings' && V.returnToVideoId
          ? { deckId: V.returnToVideoId, videoIndex: Number.isInteger(V.returnVideoIndex) ? V.returnVideoIndex : 0, videoId: V.returnVideoAssetId || '' }
          : readPendingVideoReturn();
        if (!failed && result && !result.confirmationRequired && pendingReturn) {
          accountEmailDraft = '';
          accountMessage = '';
          if (returnToPendingVideo(pendingReturn)) return;
        }
        render(true);
        if (failed) {
          var retryPassword = document.getElementById('account-password');
          if (retryPassword) retryPassword.focus();
        }
      }
      (action === 'account-signup' ? account.signUp(email, password) : account.signIn(email, password)).then(function (result) {
        if (result.error) finishAccountRequest(result.error, true, result);
        else if (result.confirmationRequired) finishAccountRequest('Check your email for a confirmation link, then return here to sign in.', false, result);
        else finishAccountRequest(result.videoReady ? 'Signed in. Your lesson videos are ready.' : (result.videoAccessError || 'Signed in. Video access is being prepared; local study and progress sync are available.'), false, result);
      }).catch(function () { finishAccountRequest('The account request failed. Check your connection and try again.', true); });
      return;
    }
    if (action === 'account-sync') { syncCloudProgress(); return; }
    if (action === 'account-import') {
      if (!guestProgressForImport || !accountStatus.user) return;
      ask('Merge this device’s study progress into your account? Existing account progress and this device’s progress will be combined. Nothing on this device will be erased.', 'Import and merge', function () {
        var source = guestProgressForImport;
        syncCloudProgress(source).then(function (ok) {
          if (ok) toast('This device’s progress was merged into your account.');
        });
      });
      return;
    }
    if (action === 'account-video-session') {
      accountBusy = true; render(true);
      account.syncVideoSession(accountStatus.session, true).then(function (ready) {
        accountBusy = false; accountStatus = account.status();
        if (ready && V.name === 'settings' && returnToPendingVideo(readPendingVideoReturn())) return;
        accountMessage = ready ? 'Video access is ready.' : (accountStatus.videoAccessError || 'Video access could not be prepared. Try again.'); render(true);
      });
      return;
    }
    if (action === 'account-signout') {
      accountBusy = true; render(true);
      account.signOut().then(function (result) {
        accountBusy = false; accountMessage = result.error || 'Signed out. Guest progress remains on this device.'; render(true);
      }).catch(function () { accountBusy = false; accountMessage = 'Sign out could not be completed. Try again.'; render(true); });
    }
  }
  function accountSettingsSection() {
    if (standaloneEdition) return '';
    var user = accountStatus && accountStatus.user, configured = !!(accountStatus && accountStatus.configured);
    var connectionState = accountStatus && accountStatus.initializationState;
    var connectionMessage = connectionState === 'loading' || accountBusy ? 'Connecting to account services…' : (accountStatus && accountStatus.initializationError || 'Account services are not configured yet. Guest study remains available on this device.');
    var message = accountMessage || (configured ? (user ? 'CCI lesson progress syncs when you are online. Custom decks remain local.' : '') : connectionMessage);
    var controls;
    if (!configured) controls = (!accountBusy && connectionState === 'unconfigured' ? '<p class="meta">Account sign-in is not configured for this app deployment. You can keep studying as a guest.</p>' : '') +
      (account && !accountBusy && connectionState !== 'loading' ? '<button type="button" class="btn sm" data-act="account-retry">Retry account connection</button>' : '');
    else if (user) {
      controls = '<p><strong>Signed in as</strong> ' + esc(user.email || 'CCI Study learner') + '</p>' +
        (!accountStatus.videoReady ? '<p class="meta">' + esc(accountStatus.videoAccessError || 'Lesson-video access is not ready on this device yet.') + '</p><button type="button" class="btn sm" data-act="account-video-session"' + (accountBusy ? ' disabled' : '') + '>Prepare video access</button>' : '<p class="meta">Private lesson videos are available to your account.</p>') +
        (guestProgressForImport ? '<div class="note"><strong>CCI lesson progress from this device is available.</strong><p>Import explicitly to merge it with your account. Your guest copy will remain on this device.</p><button type="button" class="btn sm primary" data-act="account-import"' + (accountBusy ? ' disabled' : '') + '>Import this device’s progress</button></div>' : '') +
        '<div class="row"><button type="button" class="btn sm" data-act="account-sync"' + (accountBusy ? ' disabled' : '') + '>Sync now</button><button type="button" class="btn sm ghost" data-act="account-signout"' + (accountBusy ? ' disabled' : '') + '>Sign out</button></div>';
    } else {
      controls = '<form class="account-auth-form" data-account-form aria-describedby="account-guidance account-message">' +
        '<label class="field"><span>Email address</span><input id="account-email" name="email" type="email" autocomplete="username" inputmode="email" required maxlength="254" value="' + esc(accountEmailDraft) + '"></label>' +
        '<label class="field"><span>Password</span><input id="account-password" name="password" type="password" autocomplete="current-password" required maxlength="128" aria-describedby="account-guidance account-message"></label>' +
        '<p class="account-guidance" id="account-guidance">New accounts: at least 8 characters.</p>' +
        '<div class="account-auth-actions"><button type="submit" class="btn primary" name="account-action" value="account-signin">Sign in</button><button type="submit" class="btn" name="account-action" value="account-signup">Create account</button></div>' +
      '</form>';
    }
    return '<div class="settings-group account-settings-group"><h2 class="settings-group-title">Account &amp; Sync</h2>' +
      '<p class="meta">A free account syncs CCI lesson progress and gives you video access. Custom decks stay on this device. You can study as a guest.</p>' + controls +
      '<p class="account-message meta" id="account-message" role="status" aria-live="polite">' + esc(message) + '</p></div>';
  }
  var pendingSessionStart = null, pendingSessionResume = null;
  function sessionScopeLabel(session) {
    var options = session.opts || {}, ids = session.ids || [];
    var matchedBook = ids.length > 1 && typeof triumph30BookForIds === 'function' ? triumph30BookForIds(ids) : null;
    var labels = ids.map(function (id) { var d = deck(id); return d ? MobileStudy.parseChapterTitle(d.title).topic : 'Unavailable lesson'; });
    var scope = matchedBook
      ? matchedBook.title + ' (' + ids.length + ' sessions)'
      : labels.length > 3
        ? labels.slice(0, 2).join(', ') + ' +' + (labels.length - 2) + ' more'
        : (labels.length ? labels.join(', ') : 'Selected questions');
    if (options.videoId) {
      var video = LESSON_VIDEOS.find(function (item) { return item.id === options.videoId; });
      scope += ' · Video: ' + (video ? video.title : 'Saved recording');
    } else if (!matchedBook && Object.prototype.hasOwnProperty.call(options, 'videoId') && options.videoId === null) scope += ids.length > 1 ? ' · Whole lessons' : ' · Whole lesson';
    else if (matchedBook && Object.prototype.hasOwnProperty.call(options, 'videoId') && options.videoId === null) scope += ' · Whole book';
    else if (!options.sessionScopeKey) scope += ' · Earlier saved session';
    var source = options.entryPoint === 'mixed-practice' ? 'Mixed practice' : { daily: 'Daily study', due: 'Scheduled review', weak: 'Weak spots', challenge: 'Challenge' }[options.studySource];
    var count = (session.cards || []).length;
    if (options.limit > 0) count = Math.min(count, options.limit);
    var settings = (options.unk ? ' · Skip mastered ' + (session.name === 'flash' ? 'cards' : 'questions') : '') + (options.shuf ? ' · Shuffled' : ' · In order');
    if (options.duration) settings += ' · ' + Math.round(options.duration / 60000) + ' minutes';
    return (session.name === 'flash' ? 'Flashcards' : session.name === 'exam' ? 'Timed exam' : 'Quiz') + ' · ' + (source ? source + ' · ' : '') + scope + ' · ' + count + (session.name === 'flash' ? ' cards' : ' questions') + settings;
  }
  function confirmSessionStart(request, launch) {
    if (requestedStorageOwnerId !== activeStorageOwnerId) { toast('Your profile is loading. Try again shortly.'); return; }
    var active = V.videoStudy || (isStudySession(V.name) ? V : null);
    var saved = active && !active.results ? MobileStudy.snapshot(active) : S.pausedSession;
    if (!saved || !saved.cards || !saved.cards.length) { launch(); return; }
    var owner = requestedStorageOwnerId;
    var same = !!(saved.opts && saved.opts.sessionScopeKey && saved.opts.sessionScopeKey === request.opts.sessionScopeKey);
    var unchangedOwner = function () {
      if (owner === requestedStorageOwnerId && owner === activeStorageOwnerId) return true;
      toast('Your account changed. Choose a session again.');
      return false;
    };
    pendingSessionStart = function () { if (unchangedOwner()) { S.pausedSession = null; launch(); } };
    pendingSessionResume = function () { if (unchangedOwner()) { S.pausedSession = saved; resumeStudySession(); } };
    openModal('<div class="scrim" data-act="close"></div><section class="sheet session-switch-dialog" role="dialog" aria-modal="true" aria-labelledby="session-switch-title" aria-describedby="session-switch-consequences"><div class="session-switch-header"><h2 id="session-switch-title" tabindex="-1">' + (same ? 'Resume or start fresh?' : 'You have an unfinished session') + '</h2><button type="button" class="btn sm" data-act="close" aria-label="Cancel switching">Cancel</button></div>' +
      '<h3>Saved session</h3><p class="session-scope-label">' + esc(sessionScopeLabel(saved)) + '</p><p>Question ' + (Math.min((saved.i || 0) + 1, saved.cards.length)) + ' of ' + saved.cards.length + ' · ' + (saved.name === 'flash' ? Object.keys(saved.marks || {}).length + ' rated cards' : (saved.answers || []).length + ' submitted answers') + '</p>' +
      '<h3>Requested session</h3><p class="session-scope-label">' + esc(sessionScopeLabel(request)) + '</p>' +
      '<p id="session-switch-consequences">This device keeps one unfinished session per profile. Replacing it clears its saved position and session history. Recorded ratings and learning progress stay saved.</p>' +
      '<div class="session-switch-actions"><button type="button" class="btn primary" data-act="resume-unfinished-session">Resume saved session</button><button type="button" class="btn danger" data-act="replace-unfinished-session">Replace saved session and start</button><button type="button" class="btn" data-act="close">Cancel</button></div></section>', { preserveReturnFocus: !!returnFocus, focusSelector: '#session-switch-title' });
  }
  function isStudySession(name) { return name === 'flash' || name === 'quiz' || name === 'exam'; }
  function savedSessionResumeButton() {
    return S.pausedSession && S.pausedSession.cards && S.pausedSession.cards.length
      ? '<button type="button" class="btn resume-study-btn" data-act="resume-paused-study" aria-label="Resume study: ' + esc(sessionScopeLabel(S.pausedSession)) + ' · ' + Math.min((S.pausedSession.i || 0) + 1, S.pausedSession.cards.length) + ' of ' + S.pausedSession.cards.length + '">Resume study</button>'
      : '';
  }
  function syncVideoStudyResume() {
    var sidebarResume = typeof app.querySelectorAll === 'function'
      ? Array.from(app.querySelectorAll('.desktop-sidebar-resume')).find(function (node) { return node && typeof node.insertAdjacentHTML === 'function'; })
      : null;
    var targets = [];
    var actions = app.querySelector('.watch-saved-session');
    if (actions && typeof actions.insertAdjacentHTML === 'function') targets.push(actions);
    if (sidebarResume) targets.push(sidebarResume);
    if (!targets.length) return;
    var restoreTarget = null;
    targets.forEach(function (container) {
      var previous = typeof container.querySelector === 'function' ? container.querySelector('.resume-study-btn') : null;
      var hadFocus = previous && document.activeElement === previous;
      if (previous) previous.remove();
      container.insertAdjacentHTML('afterbegin', savedSessionResumeButton());
      if (hadFocus) restoreTarget = container;
    });
    if (restoreTarget) {
      var replacement = (typeof restoreTarget.querySelector === 'function' && restoreTarget.querySelector('.resume-study-btn')) ||
        (restoreTarget === sidebarResume ? app.querySelector('.desktop-sidebar .desktop-nav-item') : app.querySelector('.study-page-navigation > summary'));
      if (replacement) replacement.focus({ preventScroll: true });
    }
  }
  function saveActiveSession() {
    if (V.videoStudy) {
      if (V.videoStudy.results) return Promise.resolve();
      S.pausedSession = MobileStudy.snapshot(V.videoStudy);
      return save();
    }
    if (!isStudySession(V.name)) return Promise.resolve();
    S.pausedSession = MobileStudy.snapshot(V);
    return save();
  }
  function pauseStudySession() {
    if (!isStudySession(V.name)) return;
    if (V.name === 'exam' && V.deadline) V.remaining = Math.max(0, V.deadline - Date.now());
    stopExamTimer();
    S.pausedSession = MobileStudy.snapshot(V);
    save();
    go({ name: 'home' });
    toast('Study paused. Your progress is saved.');
  }
  function resumeStudySession() {
    if (requestedStorageOwnerId !== activeStorageOwnerId) { toast('Your profile is loading. Try again shortly.'); return; }
    var session = MobileStudy.restore(S.pausedSession, S.decks);
    if (!session) { S.pausedSession = null; save(); render(true); toast('That saved session is no longer available.'); return; }
    var currentPlayer = document.getElementById('lesson-video-player');
    if (currentPlayer && !currentPlayer.paused) currentPlayer.pause();
    if (session.returnToVideo) {
      go({ name: 'lesson-video', id: session.returnToVideo.deckId, videoIndex: session.returnToVideo.videoIndex, videoTime: session.returnToVideo.currentTime });
      startVideoStudyModal(session.name, session.cards, session.opts, session.ids, session.returnToVideo, session);
      return;
    }
    go(session);
    if (session.name === 'exam') startExamTimer();
    saveActiveSession();
  }
  function discardPausedSession() {
    S.pausedSession = null;
    save();
    render(true);
  }
  function addParsed(pd, stable) {
    var id = stable ? 'd-' + slug(pd.title) : 'd' + uid(), n = 2, base = id;
    while (deck(id)) id = base + '-' + n++;
    S.decks.push({ id: id, title: pd.title, cards: pd.questions.map(function (q) { return { id: id + '.' + q.id, question: q.question, options: q.options, answer: q.answer, explanation: q.explanation || '', ref: q.ref || '', bible: q.bible || '' }; }) });
  }
  function seed() {
    if (S.seeded) return;
    STARTER_DECKS.forEach(function (d) { if (d.questions.length) addParsed(d, true); });
    S.seeded = true; save();
  }

  function syncStarterDecks() {
    var changed = false;
    STARTER_DECKS.forEach(function (source) {
      if (!source.questions.length) return;
      var id = 'd-' + slug(source.title), saved = deck(id);
      if (!saved) { addParsed(source, true); changed = true; return; }
      var previous = Object.create(null), next = [], deckChanged = false, reviewSetChanged = false;
      saved.cards.forEach(function (card) { previous[card.id] = card; });
      if (/predestination.*trinity/i.test(source.title)) {
        var formerWorkersId = id + '.q71', currentWorkersId = id + '.q72';
        var formerWorkers = previous[formerWorkersId];
        var currentWorkers = source.questions.filter(function (question) { return question.id === 'q72'; })[0];
        if (formerWorkers && !previous[currentWorkersId] && currentWorkers &&
            /workers hired at the eleventh hour/i.test(formerWorkers.question) &&
            /workers hired at the eleventh hour/i.test(currentWorkers.question)) {
          var topicProgress = S.progress[id];
          if (topicProgress && topicProgress.cards && topicProgress.cards[formerWorkersId] !== undefined) {
            topicProgress.cards[currentWorkersId] = topicProgress.cards[formerWorkersId];
            delete topicProgress.cards[formerWorkersId];
          }
          previous[currentWorkersId] = Object.assign({}, formerWorkers, { id: currentWorkersId, question: currentWorkers.question });
          delete previous[formerWorkersId];
        }
      }
      source.questions.forEach(function (question) {
        var cardId = id + '.' + question.id, existing = previous[cardId];
        if (!existing || existing.question !== question.question) deckChanged = true;
        // Teacher-name edits do not invalidate the learner’s answer history.
        var titleOnlyEdit = podcast && existing && existing.question === question.question.replace(/\bApostle Okafor\b/g, 'Okafor');
        var attributionOnlyEdit = !podcast && StudyLogic.isTeacherAttributionOnlyEdit(existing, question);
        if (existing && existing.question !== question.question && !titleOnlyEdit && !attributionOnlyEdit) {
          reviewSetChanged = true;
          if (S.progress[id] && S.progress[id].cards) delete S.progress[id].cards[cardId];
        }
        next.push({ id: cardId, question: question.question, options: question.options.slice(), answer: question.answer, explanation: question.explanation || '', ref: question.ref || '', bible: question.bible || '' });
        delete previous[cardId];
      });
      saved.cards.forEach(function (card) {
        if (previous[card.id] && !/^q\d+$/.test(card.id.slice((id + '.').length))) next.push(card);
      });
      Object.keys(previous).forEach(function (cardId) {
        if (cardId.indexOf(id + '.q') === 0) {
          deckChanged = true;
          reviewSetChanged = true;
          if (S.progress[id] && S.progress[id].cards) delete S.progress[id].cards[cardId];
        }
      });
      if (reviewSetChanged && S.progress[id]) S.progress[id].best = null;
      if (deckChanged) changed = true;
      if (JSON.stringify(saved.cards) !== JSON.stringify(next)) changed = true;
      saved.cards = next;
    });
    return changed;
  }

  function starterDeck(deckId) {
    return STARTER_DECKS.filter(function (d) { return 'd-' + slug(d.title) === deckId; })[0];
  }
  function addMigratedCard(deckId, questionId, at) {
    var d = deck(deckId), source = starterDeck(deckId);
    if (!d || !source) return;
    var q = source.questions.filter(function (item) { return item.id === questionId; })[0];
    if (!q || d.cards.some(function (card) { return card.question === q.question; })) return;
    var id = d.id + '.' + q.id;
    if (d.cards.some(function (card) { return card.id === id; })) id += '-migration';
    d.cards.splice(Math.min(at, d.cards.length), 0, { id: id, question: q.question, options: q.options.slice(), answer: q.answer, explanation: q.explanation || '', ref: q.ref || '', bible: q.bible || '' });
  }
  function removeMigratedDuplicate(deckId, questionId, questionText) {
    var d = deck(deckId); if (!d) return;
    var cardId = d.id + '.' + questionId;
    var index = d.cards.findIndex(function (card) { return card.id === cardId && card.question === questionText; });
    if (index < 0) return;
    d.cards.splice(index, 1);
    var p = S.progress[d.id];
    if (p && p.cards) delete p.cards[cardId];
    var prefix = d.id + '.q', removedNumber = parseInt(questionId.slice(1), 10);
    d.cards.forEach(function (card) {
      if (card.id.indexOf(prefix) !== 0) return;
      var oldNumber = /^\d+$/.test(card.id.slice(prefix.length)) ? +card.id.slice(prefix.length) : 0;
      if (oldNumber <= removedNumber) return;
      var oldId = card.id, newId = prefix + (oldNumber - 1);
      card.id = newId;
      if (p && p.cards && p.cards[oldId] !== undefined) {
        if (p.cards[newId] === undefined) p.cards[newId] = p.cards[oldId];
        delete p.cards[oldId];
      }
    });
  }
  var DATA_MIGRATIONS = [
    { version: 1, run: function () {
      addMigratedCard('d-discipleship-experience-section-1-soteriology', 'q27', 26);
      addMigratedCard('d-discipleship-experience-section-7-bible-experience-i', 'q9', 8);
    } },
    { version: 2, run: function () {
      removeMigratedDuplicate('d-discipleship-experience-section-6-prayer', 'q25', 'Why does the lesson warn against making "God, help me" the entirety of one\'s prayer life?');
      removeMigratedDuplicate('d-discipleship-experience-section-8-bible-experience-ii', 'q29', 'What is the danger of reading Scripture without a Christ-centered lens?');
    } },
    { version: 3, run: function () {
      var now = Date.now();
      S.decks.forEach(function (d) {
        var p = S.progress[d.id]; if (!p || !p.cards) return;
        d.cards.forEach(function (card) {
          var value = p.cards[card.id];
          if (value === 'known' || value === 'unknown') p.cards[card.id] = StudyLogic.migrateLegacyMark(value, now);
          else if (value && typeof value === 'object' && !Array.isArray(value)) p.cards[card.id] = StudyLogic.normalizeRecord(value, now);
        });
      });
    } },
    { version: 4, run: function () {
      S.backupReminder = StudyLogic.normalizeBackupReminder(S.backupReminder, Date.now());
    } },
    { version: 5, run: function () {
      S.decks.forEach(function (d) {
        var source = starterDeck(d.id); if (!source) return;
        d.cards.forEach(function (card) {
          var sourceCard = source.questions.filter(function (q) { return card.id === d.id + '.' + q.id || card.question === q.question; })[0];
          if (!sourceCard) return;
          if (!card.explanation && sourceCard.explanation) card.explanation = sourceCard.explanation;
          if (!card.ref && sourceCard.ref) card.ref = sourceCard.ref;
        });
      });
    } },
    { version: 6, run: function () {
      var id = 'd-discipleship-experience-section-12-church-history';
      for (var number = 20; number <= 30; number++) addMigratedCard(id, 'q' + number, number - 1);
    } },
    { version: 7, run: function () {
      S.decks.forEach(function (d) {
        var source = starterDeck(d.id); if (!source) return;
        d.cards.forEach(function (card) {
          var sourceCard = source.questions.filter(function (q) { return card.id === d.id + '.' + q.id || card.question === q.question; })[0];
          if (!sourceCard) return;
          if (sourceCard.explanation && card.explanation !== sourceCard.explanation) card.explanation = sourceCard.explanation;
          if (sourceCard.ref && card.ref !== sourceCard.ref) card.ref = sourceCard.ref;
        });
      });
    } },
    { version: 8, run: function () {
      S.decks.forEach(function (d) {
        var source = starterDeck(d.id); if (!source) return;
        d.cards.forEach(function (card) {
          var sourceCard = source.questions.filter(function (q) { return card.id === d.id + '.' + q.id || card.question === q.question; })[0];
          if (!sourceCard) return;
          if (sourceCard.bible && card.bible !== sourceCard.bible) card.bible = sourceCard.bible;
        });
      });
    } },
    { version: 9, run: function () {
      var hasActivity = (S.decks && S.decks.length > 0) || Object.keys(S.progress || {}).length > 0;
      S.onboarding = MobileStudy.normalizeOnboarding(S.onboarding, hasActivity);
      S.streak = MobileStudy.normalizeStreak(S.streak);
    } },
    { version: 10, run: function () {
      if (!S.devotions || typeof S.devotions !== 'object' || Array.isArray(S.devotions)) {
        S.devotions = { read: {}, saved: {}, carouselHiddenOn: null };
      } else {
        if (!S.devotions.read || typeof S.devotions.read !== 'object') S.devotions.read = {};
        if (!S.devotions.saved || typeof S.devotions.saved !== 'object') S.devotions.saved = {};
        if (typeof S.devotions.carouselHiddenOn !== 'string') S.devotions.carouselHiddenOn = null;
      }
      if (!S.completedToday || typeof S.completedToday !== 'object') S.completedToday = {};
      if (S.settings.showDraftDevotionals === undefined) S.settings.showDraftDevotionals = false;
    } },
    { version: 12, run: function () {
      function titleKey(title) {
        var topic = MobileStudy.parseChapterTitle(title).topic;
        return String(topic || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
      }
      STARTER_DECKS.forEach(function (source) {
        if (!source.questions.length) return;
        var key = titleKey(source.title), canonicalId = 'd-' + slug(source.title), canonical = deck(canonicalId);
        if (!canonical) {
          addParsed(source, true);
          canonical = deck(canonicalId);
        }
        if (!canonical) return;

        var cardByQuestion = Object.create(null);
        canonical.cards.forEach(function (card) {
          cardByQuestion[String(card.question || '').toLowerCase().replace(/\s+/g, ' ').trim()] = card.id;
        });
        S.decks.slice().forEach(function (duplicate) {
          if (duplicate.id === canonicalId || titleKey(duplicate.title) !== key) return;
          var duplicateProgress = S.progress[duplicate.id], canonicalProgress = prog(canonicalId);
          if (duplicateProgress && duplicateProgress.cards) {
            duplicate.cards.forEach(function (card) {
              var targetId = cardByQuestion[String(card.question || '').toLowerCase().replace(/\s+/g, ' ').trim()];
              var record = duplicateProgress.cards[card.id];
              if (targetId && record && !canonicalProgress.cards[targetId]) canonicalProgress.cards[targetId] = record;
            });
            var duplicatePct = duplicateProgress.best && Number(duplicateProgress.best.pct);
            var canonicalPct = canonicalProgress.best && Number(canonicalProgress.best.pct);
            if (Number.isFinite(duplicatePct) && (!Number.isFinite(canonicalPct) || duplicatePct > canonicalPct)) {
              canonicalProgress.best = duplicateProgress.best;
            }
          }
          S.decks = S.decks.filter(function (item) { return item.id !== duplicate.id; });
          delete S.progress[duplicate.id];
        });
      });
    } },
    { version: 14, run: function () {
      syncStarterDecks();
      var starterIds = Object.create(null), ordered = [];
      STARTER_DECKS.forEach(function (source) {
        if (!source.questions.length) return;
        var id = 'd-' + slug(source.title), saved = deck(id);
        if (!saved) return;
        starterIds[id] = true;
        ordered.push(saved);
      });
      S.decks.forEach(function (saved) {
        if (!starterIds[saved.id]) ordered.push(saved);
      });
      S.decks = ordered;
    } }
  ];
  function applyDataMigrations() {
    if (!S.seeded) { S.dataVersion = DATA_VERSION; return Promise.resolve(); }
    if (S.dataVersion > DATA_VERSION) return Promise.resolve();
    DATA_MIGRATIONS.forEach(function (migration) {
      if (S.dataVersion >= migration.version) return;
      migration.run();
      S.dataVersion = migration.version;
    });
    S.dataVersion = DATA_VERSION;
    return save();
  }

  /* ---------- helpers ---------- */
  function applyTheme() { var t = S.settings.theme; if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t); }
  var toastT; function toast(m) { toastEl.textContent = m; toastEl.className = 'show'; clearTimeout(toastT); toastT = setTimeout(function () { toastEl.className = ''; }, 3200); }
  function openModal(html, options) {
    options = options || {};
    closeBiblePreview(false);
    if (!options.preserveReturnFocus) returnFocus = document.activeElement;
    modal.innerHTML = html;
    var rocketEl = document.querySelector('.rocket-container');
    if (rocketEl) rocketEl.style.display = 'none';
    var first = options.focusSelector ? modal.querySelector(options.focusSelector) : null;
    if (!first || first.disabled) first = modal.querySelector('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])');
    if (first) first.focus();
  }
  function openLessonDetailSheet(lessonId, focusAction) {
    var detailDeck = deck(lessonId);
    if (!detailDeck) return;
    var detailProgress = prog(detailDeck.id);
    var detailMastered = detailDeck.cards.filter(function (card) { return isMastered(detailDeck.id, card.id); }).length;
    var detailWeak = detailDeck.cards.filter(function (card) {
      var record = detailProgress.cards[card.id];
      return record && typeof record === 'object' && record.attempts > 0 && record.misses > 0;
    }).length;
    var parsedDetail = MobileStudy.parseChapterTitle(detailDeck.title);
    var sectionNumber = parsedDetail.sectionNum || 1;
    var progressPct = detailDeck.cards.length ? Math.round(100 * detailMastered / detailDeck.cards.length) : 0;
    var gradient = 'deck-grad-' + (((sectionNumber - 1) % 12) + 1);
    var lessonDecks = STARTER_DECKS.map(function (source) { return deck('d-' + slug(source.title)); }).filter(Boolean);
    var lessonIndex = lessonDecks.findIndex(function (lessonDeck) { return lessonDeck.id === detailDeck.id; });
    var lessonNavigation = '';
    if (lessonIndex >= 0 && lessonDecks.length > 1) {
      var previousLesson = lessonIndex > 0 ? lessonDecks[lessonIndex - 1] : null;
      var nextLesson = lessonIndex < lessonDecks.length - 1 ? lessonDecks[lessonIndex + 1] : null;
      lessonNavigation = '<div class="lesson-detail-navigation" role="group" aria-label="Navigate lessons">' +
        (previousLesson
          ? '<button type="button" class="btn lesson-detail-previous" data-act="lesson-detail-prev" data-id="' + previousLesson.id + '" aria-label="Previous lesson: ' + esc(MobileStudy.parseChapterTitle(previousLesson.title).topic) + '">← Previous</button>'
          : '<button type="button" class="btn lesson-detail-previous" disabled aria-label="No previous lesson">← Previous</button>') +
        '<span class="lesson-detail-position">Lesson ' + (lessonIndex + 1) + ' of ' + lessonDecks.length + '</span>' +
        (nextLesson
          ? '<button type="button" class="btn lesson-detail-next" data-act="lesson-detail-next" data-id="' + nextLesson.id + '" aria-label="Next lesson: ' + esc(MobileStudy.parseChapterTitle(nextLesson.title).topic) + '">Next →</button>'
          : '<button type="button" class="btn lesson-detail-next" disabled aria-label="No next lesson">Next →</button>') +
        '</div>';
    }
    openModal('<div class="scrim" data-act="close"></div><section class="sheet lesson-detail-sheet" role="dialog" aria-modal="true" aria-labelledby="lesson-detail-title">' +
      '<span class="lesson-detail-handle" aria-hidden="true"></span>' +
      '<div class="lesson-detail-hero ' + gradient + '">' +
        '<h2 id="lesson-detail-title">' + esc(parsedDetail.topic) + '</h2>' +
        '<p>Lesson ' + sectionNumber + '</p>' +
        '<div class="lesson-detail-progress" role="progressbar" aria-label="' + esc(parsedDetail.topic) + ' mastery" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + progressPct + '"><i style="width:' + progressPct + '%"></i></div>' +
      '</div>' +
      '<div class="lesson-detail-stats" aria-label="Lesson statistics">' +
        '<div><b>' + detailDeck.cards.length + '</b><span>Cards</span></div>' +
        '<div><b>' + detailMastered + '</b><span>Mastered</span></div>' +
        '<div><b>' + detailWeak + '</b><span>Weak spots</span></div>' +
      '</div>' +
      lessonNavigation +
      '<div class="lesson-detail-actions">' +
        '<button type="button" class="btn primary lesson-detail-study" data-act="lesson-detail-study" data-id="' + detailDeck.id + '">Open lesson</button>' +
        '<button type="button" class="btn lesson-detail-close" data-act="close">Close</button>' +
      '</div>' +
    '</section>', focusAction ? { preserveReturnFocus: true, focusSelector: '[data-act="' + focusAction + '"]' } : null);
  }
  function ask(msg, label, fn) { pendingAsk = fn; openModal('<div class="scrim" data-act="close"></div><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title" class="dialog-title">Please confirm</h2><p>' + esc(msg) + '</p><div class="row end"><button class="btn" data-act="close">Cancel</button><button class="btn danger" data-act="askok">' + esc(label) + '</button></div></div>'); }
  function closeModal() {
    var restoreVideoStudy = (pendingSessionStart || pendingSessionResume) && V.videoStudy;
    closeBiblePreview(false);
    modal.innerHTML = ''; pendingAsk = null;
    pendingSessionStart = null; pendingSessionResume = null;
    var rocketEl = document.querySelector('.rocket-container');
    if (rocketEl) rocketEl.style.display = '';
    if (returnFocus && document.contains(returnFocus)) returnFocus.focus(); returnFocus = null;
    if (restoreVideoStudy) renderVideoStudyModal();
  }
  function download(filename, text) {
    var viaBlob = function () {
      try { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = filename; document.body.appendChild(a); a.click(); a.remove(); }
      catch (e) { toast('Download is not available here.'); }
    };
    if (window.CciNative && window.CciNative.isNative) {
      window.CciNative.shareFile(filename, text).then(function (shared) {
        if (!shared) viaBlob();
      }).catch(function () { toast('Could not prepare the file to share.'); });
      return;
    }
    if (window.claude && window.claude.use) {
      window.claude.use('downloads').then(function (dl) {
        if (!dl) return viaBlob();
        dl.save({ filename: filename, data: text }).then(function () { toast('Saved ' + filename); }, function (e) { if (e && e.code !== 'declined') toast('Could not save the file (' + (e.code || 'error') + ').'); });
      }, viaBlob);
    } else viaBlob();
  }
  function exportDeck(d) { download(slug(d.title) + '.txt', P.serializeDeck(d)); }
  function exportBackup() {
    var payload = { format: 'cci-discipleship-quiz-backup', version: 1, exportedAt: new Date().toISOString(), data: { decks: S.decks, progress: S.progress, settings: S.settings, seeded: S.seeded, dataVersion: S.dataVersion, backupReminder: S.backupReminder, onboarding: S.onboarding, streak: S.streak, devotions: S.devotions } };
    download('cci-study-backup-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(payload, null, 2));
  }
  function resetBackupReminder() {
    S.backupReminder = StudyLogic.resetBackupReminder(Date.now());
    save();
  }
  function validateBackup(text) {
    var raw = JSON.parse(text);
    if (!raw || raw.format !== 'cci-discipleship-quiz-backup' || raw.version !== 1 || !raw.data || !Array.isArray(raw.data.decks)) throw new Error('This is not a supported CCI Study Decks backup.');
    var dataVersion = Number.isInteger(raw.data.dataVersion) && raw.data.dataVersion >= 0 ? raw.data.dataVersion : 0;
    if (dataVersion > DATA_VERSION) throw new Error('This backup was created with a newer deck-data version.');
    var ids = new Set(), decks = raw.data.decks.map(function (d) {
      if (!d || typeof d.id !== 'string' || !/^[a-zA-Z0-9._-]{1,120}$/.test(d.id) || typeof d.title !== 'string' || !d.title.trim() || !Array.isArray(d.cards)) throw new Error('A deck in this backup is malformed.');
      if (ids.has(d.id)) throw new Error('This backup contains duplicate deck IDs.'); ids.add(d.id);
      var cardIds = new Set();
      var cards = d.cards.map(function (c) {
        var isDangerousKey = c && (c.id === '__proto__' || c.id === 'constructor' || c.id === 'prototype');
        if (!c || isDangerousKey || typeof c.id !== 'string' || !/^[a-zA-Z0-9._-]{1,180}$/.test(c.id) || typeof c.question !== 'string' || !c.question.trim() || !Array.isArray(c.options) || c.options.length !== 4 || !c.options.every(function (x) { return typeof x === 'string' && x.trim(); }) || LET.indexOf(c.answer) < 0) throw new Error('A question in "' + d.title + '" is malformed.');
        if (cardIds.has(c.id)) throw new Error('A deck in this backup contains duplicate question IDs.'); cardIds.add(c.id);
        return { id: c.id, question: c.question, options: c.options.slice(), answer: c.answer, explanation: typeof c.explanation === 'string' ? c.explanation : '', ref: typeof c.ref === 'string' ? c.ref : '', bible: typeof c.bible === 'string' ? c.bible : '' };
      });
      return { id: d.id, title: d.title, cards: cards };
    });
    var oldProgress = raw.data.progress && typeof raw.data.progress === 'object' && !Array.isArray(raw.data.progress) ? raw.data.progress : {}, progress = {};
    decks.forEach(function (d) {
      var old = oldProgress[d.id]; if (!old || typeof old !== 'object' || Array.isArray(old)) return;
      var oldCards = old.cards && typeof old.cards === 'object' && !Array.isArray(old.cards) ? old.cards : {}, cards = {};
      d.cards.forEach(function (c) {
        var value = oldCards[c.id];
        if (value === 'known' || value === 'unknown' || (value && typeof value === 'object' && !Array.isArray(value))) cards[c.id] = value;
      });
      var pct = old.best && Number(old.best.pct);
      progress[d.id] = { cards: cards, best: Number.isFinite(pct) && pct >= 0 && pct <= 100 ? { pct: pct } : null };
    });
    var settings = Object.assign({ theme: 'auto', shuffle: false, showDraftDevotionals: false }, raw.data.settings && typeof raw.data.settings === 'object' ? raw.data.settings : {});
    settings.bibleVersion = validBibleVersion(settings.bibleVersion);
    if (['auto', 'light', 'dark'].indexOf(settings.theme) < 0) settings.theme = 'auto'; settings.shuffle = !!settings.shuffle;
    settings.showDraftDevotionals = !!settings.showDraftDevotionals;
    delete settings.showDraftSermons;
    delete settings.experience;
    var devotions = (raw.data.devotions && typeof raw.data.devotions === 'object' && !Array.isArray(raw.data.devotions)) ? {
      read: (raw.data.devotions.read && typeof raw.data.devotions.read === 'object') ? raw.data.devotions.read : {},
      saved: (raw.data.devotions.saved && typeof raw.data.devotions.saved === 'object') ? raw.data.devotions.saved : {},
      carouselHiddenOn: typeof raw.data.devotions.carouselHiddenOn === 'string' ? raw.data.devotions.carouselHiddenOn : null
    } : { read: {}, saved: {}, carouselHiddenOn: null };
    return { decks: decks, progress: progress, settings: settings, seeded: !!raw.data.seeded, dataVersion: dataVersion, backupReminder: StudyLogic.normalizeBackupReminder(raw.data.backupReminder), onboarding: MobileStudy.normalizeOnboarding(raw.data.onboarding, true), streak: MobileStudy.normalizeStreak(raw.data.streak), devotions: devotions };
  }

  /* ---------- views ---------- */
  var views = {};
  function banner() {
    var storageNotice = storageMessage ? '<div class="note warn" role="alert">' + esc(storageMessage) + '</div>' : (storageOk ? '' : '<div class="note warn" role="alert">Study data could not be saved. Export a backup before closing this page.</div>');
    var updateNotice = updateAvailable && !updateDeferred
      ? '<div class="note update-prompt" role="status" aria-live="polite" aria-atomic="true">' +
          '<div class="update-prompt-copy"><strong>CCI Study update ready</strong><span>' + (updateApplying ? 'Saving your study progress before updating…' : 'Install the latest app and lesson files. Your saved progress stays on this device.') + '</span></div>' +
          (!updateApplying ? '<div class="update-prompt-actions"><button type="button" class="btn sm primary" data-act="update-app">Update now</button><button type="button" class="btn sm ghost" data-act="defer-update">Remind me later</button></div>' : '') +
        '</div>'
      : '';
    return storageNotice + updateNotice;
  }
  function offerUpdate(worker) {
    if (!worker) return;
    if (worker !== waitingWorker) { updateDeferred = false; updateApplying = false; }
    waitingWorker = worker;
    updateAvailable = true;
    if (app.innerHTML) render(true);
  }
  function registerServiceWorker() {
    if (window.CciNative && window.CciNative.isNative) return;
    var protocol = window.location && window.location.protocol;
    var serviceWorker = window.navigator && window.navigator.serviceWorker;
    if ((protocol !== 'http:' && protocol !== 'https:') || !serviceWorker) return;
    serviceWorker.register('service-worker.js').then(function (registration) {
      if (registration.waiting && serviceWorker.controller) offerUpdate(registration.waiting);
      registration.addEventListener('updatefound', function () {
        var installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', function () {
          if (installing.state === 'installed' && serviceWorker.controller) offerUpdate(registration.waiting || installing);
        });
      });
      serviceWorker.addEventListener('controllerchange', function () {
        if (reloadForUpdate) window.location.reload();
      });
    }).catch(function () {});
  }

  function formatDeckHeading(title) {
    var m = /^(?:Discipleship Experience\s*)?\(Section\s*(\d+)\)\s*(.+)$/i.exec(title);
    if (m) {
      return '<span class="deck-sec-badge">Lesson ' + m[1] + '</span><span class="deck-topic">' + esc(m[2].trim()) + '</span>';
    }
    return '<span class="deck-topic">' + esc(title) + '</span>';
  }

  var DISCIPLESHIP_TABS = ['home', 'journey', 'book', 'chapter', 'practice', 'progress', 'settings'];
  var MAIN_TABS = DISCIPLESHIP_TABS;

  function getStudyTimestamps() {
    var timestamps = [];
    S.decks.forEach(function (d) {
      var p = prog(d.id);
      Object.keys(p.cards).forEach(function (cardId) {
        var r = p.cards[cardId];
        if (r && typeof r === 'object' && r.lastSeen) timestamps.push(r.lastSeen);
      });
    });
    return timestamps;
  }

  function tabIconSvg(icon) {
    switch (icon) {
      case 'home':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>';
      case 'journey':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h14l-3 4 3 4H5"/></svg>';
      case 'practice':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2 4.5 13h6L9 22l10.5-13H13z"/></svg>';
      case 'progress':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>';
      case 'settings':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="3" x2="12" y2="8"/><line x1="12" y1="16" x2="12" y2="21"/><line x1="3" y1="12" x2="8" y2="12"/><line x1="16" y1="12" x2="21" y2="12"/><circle cx="12" cy="12" r="3"/></svg>';
      default:
        return '';
    }
  }

  function planIconSvg(icon) {
    switch (icon) {
      case 'review':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2"/></svg>';
      case 'target':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>';
      case 'spark':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z"/></svg>';
      case 'trophy':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3M18 9h3a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-3M4 3h16v8a8 8 0 0 1-16 0V3zM12 17v4M8 21h8"/></svg>';
      default:
        return '';
    }
  }

  function renderTabBar(currentTab) {
    var tabs = [
      { id: 'home', label: 'Home', icon: 'home' },
      { id: 'journey', label: 'Journey', icon: 'journey' },
      { id: 'practice', label: 'Practice', icon: 'practice' },
      { id: 'progress', label: 'Progress', icon: 'progress' },
      { id: 'settings', label: 'Settings', icon: 'settings' }
    ];
    var activeTab = currentTab === 'book' || currentTab === 'chapter' ? 'journey' : currentTab;
    return '<nav class="bottom-tab-bar" aria-label="Main Navigation">' +
      tabs.map(function (tab) {
        var isActive = tab.id === activeTab;
        return '<button class="tab-btn' + (isActive ? ' active' : '') + '" data-act="nav-tab" data-tab="' + tab.id + '"' + (isActive ? ' aria-current="page"' : '') + ' aria-label="' + tab.label + ' tab">' +
          tabIconSvg(tab.icon) +
          '<span class="tab-label">' + tab.label + '</span>' +
        '</button>';
      }).join('') +
    '</nav>';
  }

  function renderStudySwitch() {
    var native = window.CciNative && window.CciNative.isNative;
    if (native || !window.location || !/^https?:$/.test(window.location.protocol)) return '';
    var current = podcast ? 'podcast' : nationals ? 'nationals' : triumph30 ? 'triumph30' : 'core';
    var editions = [
      { id: 'core', name: 'CCI Discipleship', path: 'app/' },
      { id: 'podcast', name: 'Plug Podcast', path: 'plug-podcast/' },
      { id: 'nationals', name: 'D.Nationals', path: 'discipleship-nationals/' },
      { id: 'triumph30', name: 'Triumph30', path: 'triumph30/' }
    ];
    var links = editions.filter(function (edition) { return edition.id !== current; }).map(function (edition) {
      return '<a class="study-switch" href="' + edition.path + '" aria-label="Switch to ' + edition.name + '">' +
        '<span><small>Switch study</small><strong>' + edition.name + '</strong></span>' +
        studyIcon('chevron-right') + '</a>';
    }).join('');
    return '<div class="study-switch-links" role="group" aria-label="Switch study edition">' + links + '</div>';
  }

  function renderDesktopSidebar(currentTab) {
    var tabs = [
      { id: 'home', label: 'Home', icon: 'home' },
      { id: 'journey', label: 'Journey', icon: 'journey' },
      { id: 'practice', label: 'Practice', icon: 'practice' },
      { id: 'progress', label: 'Progress', icon: 'progress' },
      { id: 'settings', label: 'Settings', icon: 'settings' }
    ];
    var activeTab = currentTab === 'book' || currentTab === 'chapter' ? 'journey' : currentTab;
    return '<aside class="desktop-sidebar">' +
      '<div class="desktop-logo"><span class="desktop-logo-name">' + studyBrand + '</span></div>' +
      renderStudySwitch() +
      '<nav class="desktop-nav" aria-label="Main navigation">' +
        tabs.map(function (tab) {
          var isActive = tab.id === activeTab;
          return '<button class="desktop-nav-item' + (isActive ? ' active' : '') + '" type="button" data-act="nav-tab" data-tab="' + tab.id + '"' +
            (isActive ? ' aria-current="page"' : '') + '>' +
            tabIconSvg(tab.icon) +
            '<span>' + tab.label + '</span>' +
          '</button>';
        }).join('') +
      '</nav>' +
      '<div class="desktop-sidebar-resume">' + savedSessionResumeButton() + '</div>' +
    '</aside>';
  }

  views.home = function () {
    var totalCards = S.decks.reduce(function (n, d) { return n + d.cards.length; }, 0);
    var totalKnown = S.decks.reduce(function (n, d) { return n + d.cards.filter(function (c) { return isMastered(d.id, c.id); }).length; }, 0);
    var now = Date.now();
    var all = allCardItems();
    var dueItems = dueReviewItems(all, now);
    var dueCount = dueItems.length;
    var unmasteredCount = Math.max(totalCards - totalKnown, 0);
    var dailyMinutes = (S.onboarding && S.onboarding.dailyMinutes) || 10;
    var dailyFocusCount = Math.min(dueCount || unmasteredCount, dailyMinutes);
    var masterPct = totalCards ? Math.round(100 * totalKnown / totalCards) : 0;
    var streak = MobileStudy.calculateStreak(getStudyTimestamps(), now);
    var showStreak = S.settings.showStreak !== false;

    var backupReminder = StudyLogic.backupReminderDue(S.backupReminder, now)
      ? '<aside class="note backup-reminder" role="status" aria-labelledby="backup-reminder-title"><div><b id="backup-reminder-title">Back up now?</b><p>Keep a copy of your decks and study progress safe.</p></div><div class="row"><button class="btn sm primary" data-act="backup">Back up now</button><button class="btn sm ghost" data-act="backup-dismiss">Dismiss</button></div></aside>'
      : '';

    // Top bar: title, streak flame counter, settings icon
    var topBar = '<header class="home-top-bar">' +
      '<div class="home-brand">' +
        '<h1 class="home-title">' + studyBrand + '</h1>' +
      '</div>' +
      '<div class="home-top-actions">' +
        (showStreak ? '<button class="streak-flame-btn" data-act="streak-info" aria-label="Streak: ' + streak + ' days"><span class="flame-icon" aria-hidden="true">🔥</span><span class="streak-count">' + streak + '</span></button>' : '') +
        '<button class="top-icon-btn" data-act="nav-tab" data-tab="settings" aria-label="Settings">' +
          tabIconSvg('settings') +
        '</button>' +
      '</div>' +
    '</header>';

    // Hero Card: Continue (resumes saved session if there is one) or Today Focus
    var heroCard = '';
    if (S.pausedSession) {
      var pausedCardNum = Math.min((S.pausedSession.i || 0) + 1, (S.pausedSession.cards || []).length);
      heroCard = '<section class="hero-card hero-continue" aria-label="Continue saved study">' +
        '<div class="hero-card-header">' +
          '<span class="hero-chip">CONTINUE</span>' +
          '<span class="hero-meta">Card ' + pausedCardNum + ' of ' + S.pausedSession.cards.length + '</span>' +
        '</div>' +
        '<h2 class="hero-card-title">Pick up where you left off</h2>' +
        '<p class="hero-card-desc">' + esc(sessionScopeLabel(S.pausedSession)) + '</p>' +
        '<div class="hero-card-actions">' +
          '<button class="btn primary full" data-act="resume-study">Resume study</button>' +
          '<button class="btn sm ghost" data-act="discard-study">End session</button>' +
        '</div>' +
      '</section>';
    } else if (S.decks.length) {
      var heroTitle = dueCount > 0 ? 'Start Today’s Focus' : (unmasteredCount > 0 ? 'Begin Your Journey' : 'All Cards Mastered!');
      var heroDesc = dueCount > 0
        ? dueCount + ' ' + (dueCount === 1 ? 'card is' : 'cards are') + ' scheduled for review today. Start with your ' + dailyFocusCount + '-card focus.'
        : (unmasteredCount > 0
          ? 'A ' + dailyFocusCount + '-card session from your library.'
          : 'Outstanding! You have mastered all ' + plural(hasTriumph30Books() ? triumph30BookEntries().books.length : S.decks.length, 'lesson') + '. Challenge yourself with a comprehensive exam.');
      var heroAction = (totalKnown >= totalCards && totalCards > 0) ? 'exam' : 'daily-study';
      var heroBtnText = heroAction === 'exam' ? 'Take Comprehensive Exam' : (dueCount > 0 ? 'Review Today’s Focus' : 'Study ' + dailyFocusCount + ' Cards');
      heroCard = '<section class="hero-card hero-today" aria-label="Today’s focus">' +
        '<div class="hero-card-header">' +
          '<span class="hero-chip">TODAY’S FOCUS</span>' +
          (dueCount > 0 ? '<span class="hero-meta">' + dueCount + ' scheduled</span>' : '<span class="hero-meta">' + dailyFocusCount + ' cards</span>') +
        '</div>' +
        '<h2 class="hero-card-title">' + heroTitle + '</h2>' +
        '<p class="hero-card-desc">' + heroDesc + '</p>' +
        '<div class="hero-card-actions">' +
          '<button class="btn primary full" data-act="' + heroAction + '">' + heroBtnText + '</button>' +
        '</div>' +
      '</section>';
    } else {
      heroCard = '<div class="empty"><h2>Welcome to CCI Study Decks</h2><p>Begin your discipleship journey. Add a deck from a text file or paste its content to start studying.</p><button class="btn primary sm" data-act="import" style="margin-top:14px">Add your first deck</button></div>';
    }

    // Daily Devotionals swipeable row (between hero and plan)
    var activeDevotionals = MobileStudy.filterDevotionals(DEVOTIONALS, S.settings.showDraftDevotionals);
    var todayDevotion = MobileStudy.getTodayDevotional(activeDevotionals, now);
    var isDevotionHiddenToday = !!(S.devotions && S.devotions.carouselHiddenOn === todayString(now));

    var devotionSection = '';
    if (activeDevotionals.length > 0 && !isDevotionHiddenToday) {
      var todayIdx = todayDevotion ? activeDevotionals.indexOf(todayDevotion) : 0;
      var orderedDevotionals = todayIdx > 0
        ? activeDevotionals.slice(todayIdx).concat(activeDevotionals.slice(0, todayIdx))
        : activeDevotionals;

      devotionSection = '<section class="devotion-feed-section" aria-label="Daily Devotionals">' +
        '<div class="section-head">' +
          '<div>' +
            '<h2 class="section-title">Daily Devotionals</h2>' +
            '<span class="section-sub">Spiritual food rooted in Scripture</span>' +
          '</div>' +
          '<button class="devotion-dismiss-btn" data-act="dismiss-devotions" aria-label="Hide devotionals until tomorrow" title="Hide until tomorrow">✕</button>' +
        '</div>' +
        '<div class="devotion-carousel" role="region" aria-label="Devotional articles carousel">' +
          orderedDevotionals.map(function (dev, i) {
            var isToday = dev.id === (todayDevotion && todayDevotion.id);
            var isRead = !!(S.devotions && S.devotions.read && S.devotions.read[dev.id]);
            var gradClass = dev.gradient || 'deck-grad-1';
            return '<article class="devotion-card ' + gradClass + '" role="group" aria-label="' + (i + 1) + ' of ' + orderedDevotionals.length + ': ' + esc(dev.title) + '">' +
              '<div class="devotion-card-top">' +
                '<span class="devotion-badge' + (isToday ? ' is-today' : '') + '">' + (isToday ? "Today's Devotion" : esc(dev.scripture)) + '</span>' +
                (isRead ? '<span class="devotion-read-badge" aria-label="Read">✓ Read</span>' : '<span class="devotion-time">' + dev.readMinutes + ' min</span>') +
              '</div>' +
              '<button class="devotion-card-hit" data-act="open-devotional" data-id="' + dev.id + '" aria-label="Read ' + esc(dev.title) + '">' +
                '<h3 class="devotion-card-title">' + esc(dev.title) + '</h3>' +
                '<p class="devotion-card-sub">' + esc(dev.subtitle) + '</p>' +
              '</button>' +
              '<div class="devotion-card-footer">' +
                '<span class="devotion-scripture-pill">' + esc(dev.scripture) + '</span>' +
                '<button class="devotion-card-action-btn" data-act="open-devotional" data-id="' + dev.id + '">Read →</button>' +
              '</div>' +
            '</article>';
          }).join('') +
        '</div>' +
      '</section>';
    }

    // Your Plan for Today: short cards with icon, one-line title, minute estimate and state
    var planCards = MobileStudy.selectPlanCards({
      dueItems: dueItems,
      weakItems: StudyLogic.weakSpots(all, 10),
      allItems: all,
      isMastered: function (it) { return isMastered(it.deckId, it.card.id); },
      decks: S.decks,
      completedToday: S.completedToday || {},
      dailyMinutes: (S.onboarding && S.onboarding.dailyMinutes) || 10,
      startingTopic: (S.onboarding && S.onboarding.startingTopic) || 'soteriology',
      startingLessonId: S.onboarding && S.onboarding.startingLessonId,
      todayDevotion: todayDevotion,
      isDevotionRead: function (devId) { return !!(S.devotions && S.devotions.read && S.devotions.read[devId]); }
    });

    var planSection = '<section class="plan-section" aria-labelledby="plan-section-title">' +
      '<div class="section-head">' +
        '<h2 id="plan-section-title" class="section-title">Your Plan for Today</h2>' +
        '<span class="section-sub">Personalized coaching</span>' +
      '</div>' +
      '<div class="plan-card-list">' +
        planCards.map(function (c) {
          return '<button class="plan-card state-' + c.state + '" data-act="' + c.action + '"' + (c.mode ? ' data-mode="' + c.mode + '"' : '') + (c.deckId ? ' data-id="' + c.deckId + '"' : '') + (c.devotionalId ? ' data-id="' + c.devotionalId + '"' : '') + ' aria-label="' + esc(c.oneLine) + '">' +
            '<div class="plan-card-icon" aria-hidden="true">' + planIconSvg(c.icon) + '</div>' +
            '<div class="plan-card-body">' +
              '<div class="plan-card-title">' + esc(c.title) + '</div>' +
              '<div class="plan-card-meta">' + esc(c.statusText || (c.minuteEstimate ? c.minuteEstimate + ' min estimate' : (c.state === 'done' ? 'Completed today' : 'Ready'))) + '</div>' +
            '</div>' +
            '<div class="plan-card-badge ' + c.state + '">' + (c.state === 'done' ? 'Done ✓' : 'Ready') + '</div>' +
          '</button>';
        }).join('') +
      '</div>' +
    '</section>';

    var desktopTopBar = '<header class="desktop-home-header">' +
      '<h1>' + studyBrand + '</h1>' +
      '<button class="start-practising-btn" type="button" data-act="toggle-rocket" aria-haspopup="menu" aria-expanded="' + (rocketMenuOpen ? 'true' : 'false') + '">' +
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4 13h6l-1 8 11-12h-7l-1-6Z"/></svg><span>Study options</span>' +
      '</button>' +
    '</header>';

    var backupAgeDays = S.backupReminder && S.backupReminder.anchorAt
      ? Math.floor((now - S.backupReminder.anchorAt) / (24 * 60 * 60 * 1000))
      : 0;
    var desktopBackupCopy = backupAgeDays >= 14
      ? 'Last backup was ' + backupAgeDays + ' days ago.'
      : 'You have studied ' + ((S.backupReminder && S.backupReminder.cardsStudied) || 50) + ' cards since your last backup.';
    var desktopBackupReminder = StudyLogic.backupReminderDue(S.backupReminder, now)
      ? '<aside class="desktop-backup-reminder" role="status" aria-labelledby="desktop-backup-reminder-title">' +
          '<p id="desktop-backup-reminder-title">' + esc(desktopBackupCopy) + '</p>' +
          '<button class="desktop-backup-action" type="button" data-act="backup">Back up now</button>' +
          '<button class="desktop-backup-dismiss" type="button" data-act="backup-dismiss" aria-label="Dismiss backup reminder">×</button>' +
        '</aside>'
      : '';

    var dailyAction = totalCards > 0 && totalKnown >= totalCards ? 'exam' : 'daily-study';
    var watching = recentWatching();
    if (!watching && S.pausedSession && S.pausedSession.returnToVideo) {
      var savedVideo = S.pausedSession.returnToVideo;
      var savedDeck = deck(savedVideo.deckId), savedVideos = lessonVideosForDeck(savedVideo.deckId);
      if (savedDeck && savedVideos[savedVideo.videoIndex]) watching = { deck: savedDeck, video: savedVideos[savedVideo.videoIndex], index: savedVideo.videoIndex, time: savedVideo.currentTime || 0 };
    }
    var watchingButton = watching ? '<button type="button" class="home-continue-watching" data-act="continue-watching" data-id="' + esc(watching.deck.id) + '" data-index="' + watching.index + '" data-time="' + watching.time + '" aria-label="Continue watching: ' + esc(recordingTitle(watching.video.title)) + (watching.time ? ' · ' + playbackClock(watching.time) : '') + '">Continue watching</button>' : '';
    var desktopHeroTitle = S.pausedSession
      ? 'Continue ' + (S.pausedSession.name === 'flash' ? 'flashcards' : S.pausedSession.name === 'exam' ? 'timed exam' : 'quiz')
      : (dueCount ? 'Your next step: ' + plural(dailyFocusCount, 'card') : (unmasteredCount > 0 ? 'Start your ' + dailyFocusCount + '-card daily focus' : 'You’ve mastered every card'));
    var desktopHeroDescription = S.pausedSession
      ? compactSessionContext(S.pausedSession)
      : (dueCount
        ? plural(dueCount, 'card') + ' scheduled for review today. Start with your ' + dailyFocusCount + '-card focus.'
        : (unmasteredCount > 0
          ? 'A ' + dailyFocusCount + '-card session from your library.'
          : 'Nothing is scheduled for review today. Your study library is complete.'));
    var desktopHeroAction = S.pausedSession ? 'resume-study' : dailyAction;
    var desktopHeroButtonText = S.pausedSession ? 'Resume study' : (dailyAction === 'exam' ? 'Take Comprehensive Exam' : (dueCount ? 'Review Today’s Focus' : 'Study ' + dailyFocusCount + ' Cards'));
    var desktopHero = '<section class="desktop-today-card" aria-label="Today’s study">' +
      '<div class="desktop-today-copy">' +
        '<p class="desktop-today-eyebrow">Today’s study</p>' +
        '<div class="home-resume-heading">' + (S.pausedSession ? studyIcon(S.pausedSession.name === 'flash' ? 'copy' : S.pausedSession.name === 'exam' ? 'clock' : 'check-square', 'home-session-icon') : '') +
          '<div class="home-resume-text"><h2>' + esc(desktopHeroTitle) + '</h2>' +
          '<p>' + esc(desktopHeroDescription) + '</p>' +
          (S.pausedSession ? '<p class="study-resume-position">' + (S.pausedSession.name === 'flash' ? 'Card ' : 'Question ') + Math.min((S.pausedSession.i || 0) + 1, S.pausedSession.cards.length) + ' of ' + S.pausedSession.cards.length + '</p>' : '') + '</div>' +
        '</div>' +
        '<div class="desktop-today-actions"><button type="button" class="desktop-today-action" data-act="' + desktopHeroAction + '"' + (S.pausedSession ? ' aria-label="Resume study: ' + esc(sessionScopeLabel(S.pausedSession)) + '"' : '') + '>' + desktopHeroButtonText + '</button>' +
          (S.pausedSession ? '<button type="button" class="btn home-session-end" data-act="discard-study">End session</button>' : '') + '</div>' +
        watchingButton +
      '</div>' +
      '<img class="home-study-landscape" src="icons/home-study-landscape.svg" width="440" height="170" alt="" aria-hidden="true">' +
    '</section>';

    var desktopStats = '<section class="desktop-home-stats" aria-label="Study statistics">' +
      '<div class="desktop-stat-card"><strong>' + masterPct + '%</strong><span>Mastered</span></div>' +
      '<div class="desktop-stat-card"><strong>' + dueCount + '</strong><span>Scheduled review</span></div>' +
      '<div class="desktop-stat-card"><strong>' + totalCards.toLocaleString() + '</strong><span>In library</span></div>' +
    '</section>';

    var desktopLessons = (function () {
      if (hasTriumph30Books()) {
        var homeBooks = triumph30BookEntries().books;
        var bookCards = homeBooks.filter(function (book) { return book.masteredCards < book.totalCards; });
        if (!bookCards.length) bookCards = homeBooks;
        return '<section class="desktop-lessons" aria-label="Next lessons">' +
          '<div class="desktop-section-heading"><h2>Next lessons</h2><button type="button" class="home-view-all" data-act="nav-tab" data-tab="journey">View all lessons</button></div>' +
          '<div class="desktop-lesson-grid">' +
            bookCards.slice(0, 3).map(function (book) {
              var gradient = 'deck-grad-' + (((book.lessonNum - 1) % 12) + 1);
              return '<article class="desktop-lesson-card ' + gradient + '">' +
                '<div class="desktop-lesson-card-top">' +
                  '<span class="desktop-lesson-section">' + book.lessonNum + '/' + homeBooks.length + '</span>' +
                '</div>' +
                '<button type="button" class="desktop-lesson-open" data-act="open-book" data-id="' + esc(book.key) + '" aria-label="Open lesson ' + esc(book.title) + '">' +
                  studyIcon('play-circle', 'home-lesson-icon') +
                  '<span class="home-lesson-text">' +
                  '<strong class="desktop-lesson-title">' + esc(book.title) + '</strong>' +
                  '<span class="desktop-lesson-card-bottom"><span>' + plural(book.entries.length, 'recording') + ' · ' + plural(book.totalCards, 'card') + '</span> <strong>' + book.pct + '%</strong></span>' +
                  '<span class="desktop-lesson-progress" role="progressbar" aria-label="' + esc(book.title) + ' mastery" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + book.pct + '"><i style="width:' + book.pct + '%"></i></span>' +
                  '</span>' +
                '</button>' +
              '</article>';
            }).join('') +
          '</div>' +
        '</section>';
      }
      var nextLessons = S.decks.filter(function (d) {
        return d.cards.some(function (c) { return !isMastered(d.id, c.id); });
      });
      if (!nextLessons.length) nextLessons = S.decks;
      return '<section class="desktop-lessons" aria-label="Next lessons">' +
        '<div class="desktop-section-heading"><h2>Next lessons</h2><button type="button" class="home-view-all" data-act="nav-tab" data-tab="journey">View all lessons</button></div>' +
        '<div class="desktop-lesson-grid">' +
          nextLessons.slice(0, 3).map(function (d) {
            var parsed = MobileStudy.parseChapterTitle(d.title);
            var sectionNum = parsed.sectionNum || (S.decks.indexOf(d) + 1);
            var mastered = d.cards.filter(function (c) { return isMastered(d.id, c.id); }).length;
            var total = d.cards.length;
            var pct = total ? Math.round(100 * mastered / total) : 0;
            var gradient = 'deck-grad-' + (((sectionNum - 1) % 12) + 1);
            return '<article class="desktop-lesson-card ' + gradient + '">' +
              '<div class="desktop-lesson-card-top">' +
                '<span class="desktop-lesson-section">' + sectionNum + '/' + S.decks.length + '</span>' +
                '<button type="button" class="chapter-icon-btn chapter-info-btn desktop-lesson-info-btn" data-act="lesson-detail-open" data-id="' + d.id + '" aria-label="Details for ' + esc(parsed.topic) + '" title="View deck details">' +
                  '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
                '</button>' +
              '</div>' +
              '<button type="button" class="desktop-lesson-open" data-act="open-chapter" data-id="' + d.id + '" aria-label="Open lesson ' + esc(parsed.topic) + '">' +
                studyIcon(lessonVideosForDeck(d.id).length ? 'play-circle' : 'copy', 'home-lesson-icon') +
                '<span class="home-lesson-text">' +
                '<strong class="desktop-lesson-title">' + esc(parsed.topic) + '</strong>' +
                '<span class="desktop-lesson-card-bottom"><span>' + (lessonVideosForDeck(d.id).length ? plural(lessonVideosForDeck(d.id).length, 'recording') + ' · ' : '') + plural(total, 'card') + '</span> <strong>' + pct + '%</strong></span>' +
                '<span class="desktop-lesson-progress" role="progressbar" aria-label="' + esc(parsed.topic) + ' mastery" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><i style="width:' + pct + '%"></i></span>' +
                '</span>' +
              '</button>' +
            '</article>';
          }).join('') +
        '</div>' +
      '</section>';
    })();

    var nextRecordings = nextRecordingChoices(watching);
    if (nextRecordings.length) {
      desktopLessons = '<section class="desktop-lessons next-recordings" aria-label="Next lessons"><h2>Next lessons</h2><div class="next-recording-list">' + nextRecordings.map(function (item) {
        var topic = MobileStudy.parseChapterTitle(item.deck.title).topic;
        var recordingColor = 'deck-grad-' + ((S.decks.indexOf(item.deck) % 12) + 1);
        return '<button type="button" class="next-recording-row ' + recordingColor + '" data-act="open-lesson-video" data-id="' + esc(item.deck.id) + '" data-index="' + item.index + '" aria-label="Watch ' + esc(topic + ': ' + recordingTitle(item.video.title)) + '">' + studyIcon('play-circle') + '<span><strong>' + esc(topic) + '</strong><small>' + esc(recordingTitle(item.video.title)) + '</small></span>' + studyIcon('chevron-right') + '</button>';
      }).join('') + '</div></section>';
    }
    var desktopPlanCards = [];
    var devotionalTask = planCards.filter(function (c) { return c.type === 'devotion'; })[0];
    var reviewTask = planCards.filter(function (c) { return c.type === 'review'; })[0];
    var nextTask = planCards.filter(function (c) { return c.type === 'lesson' || c.type === 'exam'; })[0];
    if (devotionalTask) desktopPlanCards.push(devotionalTask);
    if (reviewTask) desktopPlanCards.push(reviewTask);
    if (nextTask) desktopPlanCards.push(nextTask);
    if (desktopPlanCards.length < 3) {
      planCards.forEach(function (c) {
        if (desktopPlanCards.length < 3 && desktopPlanCards.indexOf(c) < 0) desktopPlanCards.push(c);
      });
    }

    var desktopPlan = '<details class="desktop-plan-section">' +
      '<summary>Your plan for today</summary>' +
      '<div class="desktop-plan-list">' +
        desktopPlanCards.slice(0, 3).map(function (c, index) {
          var duplicateDailyAction = c.action === 'daily-study' && desktopHeroAction === 'daily-study';
          var contents =
            '<span class="desktop-plan-icon desktop-plan-icon-' + index + '" aria-hidden="true">' + planIconSvg(c.icon) + '</span>' +
            '<span class="desktop-plan-copy"><strong>' + esc(c.title) + '</strong><small>' + esc(c.statusText || (c.minuteEstimate ? c.minuteEstimate + ' min' : (c.state === 'done' ? 'Completed today' : 'Ready'))) + '</small></span>' +
            '<span class="desktop-plan-count">' + (index + 1) + '/3</span>';
          return '<button type="button" class="desktop-plan-row"' + (duplicateDailyAction ? ' data-home-daily-shortcut' : '') + ' data-act="' + c.action + '"' + (c.mode ? ' data-mode="' + c.mode + '"' : '') + (c.deckId ? ' data-id="' + c.deckId + '"' : '') + (c.devotionalId ? ' data-id="' + c.devotionalId + '"' : '') + ' aria-label="' + esc(c.oneLine) + '">' + contents + '</button>' +
            (duplicateDailyAction ? '<div class="desktop-plan-row desktop-plan-summary" data-home-daily-summary hidden>' + contents + '</div>' : '');
        }).join('') +
      '</div>' +
    '</details>';

    var desktopDevotionFeature = todayDevotion && !isDevotionHiddenToday
      ? '<article class="desktop-featured-devotion">' +
          '<p>Today’s devotion · ' + todayDevotion.readMinutes + ' min</p>' +
          '<h2>' + esc(todayDevotion.title) + '</h2>' +
          '<p class="desktop-featured-scripture">' + esc(todayDevotion.scripture) + '</p>' +
          '<button type="button" data-act="open-devotional" data-id="' + todayDevotion.id + '">Read now</button>' +
        '</article>'
      : '';

    var desktopDevotionList = activeDevotionals.length && !isDevotionHiddenToday
      ? '<section class="desktop-devotion-list" aria-labelledby="desktop-devotions-title">' +
          '<h2 id="desktop-devotions-title">Daily devotionals</h2>' +
          '<div class="desktop-devotion-rows">' +
            orderedDevotionals.slice(0, 3).map(function (dev) {
              var isRead = !!(S.devotions && S.devotions.read && S.devotions.read[dev.id]);
              return '<article class="desktop-devotion-row ' + (dev.gradient || 'deck-grad-1') + '">' +
                '<span><small>' + dev.readMinutes + ' min</small><strong>' + esc(dev.title) + '</strong></span>' +
                '<button type="button" data-act="open-devotional" data-id="' + dev.id + '" aria-label="' + (isRead ? 'Read again: ' : 'Read: ') + esc(dev.title) + '">' + (isRead ? 'Read again' : 'Read') + '</button>' +
              '</article>';
            }).join('') +
          '</div>' +
        '</section>'
      : '';

    var homeStudyDetails = '<details class="home-extra-details"><summary>Study details</summary>' + desktopStats + '</details>';
    var desktopHome = '<div class="desktop-home-content">' +
      desktopTopBar +
      desktopBackupReminder +
      '<div class="desktop-home-columns">' +
        '<div class="desktop-home-primary">' + desktopHero + '</div>' +
        '<aside class="desktop-home-rail" aria-label="Your daily study">' +
          desktopDevotionFeature + desktopPlan + desktopDevotionList +
        '</aside>' +
      '</div>' + desktopLessons + homeStudyDetails +
    '</div>';

    var mobileStudyHeader = '<header class="concept-header home-mobile-header"><h1>' + studyBrand + '</h1></header>';

    var milestoneCard = S.decks.length ? '<section class="home-milestone-card">' +
      '<div class="milestone-content">' +
        '<div class="milestone-title">Progress Overview</div>' +
        '<div class="milestone-stats">' +
          '<span>' + S.decks.length + ' Lessons</span> · ' +
          '<span>' + totalCards + ' Cards</span> · ' +
          '<span>' + masterPct + '% Mastered</span>' +
        '</div>' +
      '</div>' +
      '<button class="btn sm ghost" data-act="nav-tab" data-tab="progress">View Details →</button>' +
    '</section>' : '';

    return '<div class="home-view">' +
      '<div class="mobile-home-content">' + mobileStudyHeader + renderStudySwitch() + backupReminder + desktopHero + desktopLessons + devotionSection + homeStudyDetails + '</div>' +
      desktopHome +
    '</div>';
  };

  
  function chapterSvgIllustration(seed) {
    var s = (seed || 1) % 4;
    if (s === 1) {
      // Sunrise & rolling hills
      return '<svg viewBox="0 0 120 70" class="chapter-ill" aria-hidden="true"><circle cx="60" cy="24" r="16" fill="rgba(255,255,255,0.2)"/><path d="M-10 70 Q30 35 70 70 Z" fill="rgba(255,255,255,0.15)"/><path d="M40 70 Q85 30 130 70 Z" fill="rgba(255,255,255,0.25)"/></svg>';
    } else if (s === 2) {
      // Mountain peaks
      return '<svg viewBox="0 0 120 70" class="chapter-ill" aria-hidden="true"><polygon points="20,70 55,25 90,70" fill="rgba(255,255,255,0.18)"/><polygon points="60,70 85,35 110,70" fill="rgba(255,255,255,0.12)"/><polygon points="-5,70 25,40 55,70" fill="rgba(255,255,255,0.12)"/></svg>';
    } else if (s === 3) {
      // Pathway
      return '<svg viewBox="0 0 120 70" class="chapter-ill" aria-hidden="true"><circle cx="95" cy="20" r="10" fill="rgba(255,255,255,0.2)"/><path d="M10 70 Q45 50 60 25 Q75 50 110 70 Z" fill="rgba(255,255,255,0.18)"/><path d="M48 70 Q55 45 60 25 Q65 45 72 70 Z" fill="rgba(255,255,255,0.22)"/></svg>';
    } else {
      // Serene horizon & waves/hills
      return '<svg viewBox="0 0 120 70" class="chapter-ill" aria-hidden="true"><circle cx="25" cy="22" r="12" fill="rgba(255,255,255,0.15)"/><path d="M0 55 Q35 40 70 55 T140 55 L140 70 L0 70 Z" fill="rgba(255,255,255,0.18)"/><path d="M0 62 Q35 50 70 62 T140 62 L140 70 L0 70 Z" fill="rgba(255,255,255,0.22)"/></svg>';
    }
  }

  function getStepIconSvg(icon) {
    switch (icon) {
      case 'practice-challenge':
        return '<svg viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 21V4"/><path d="M6 4h12l-3.5 4 3.5 4H6"/></svg>';
      case 'practice-exam':
        return '<svg viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="1"/></svg>';
      case 'practice-quiz':
        return '<svg viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="6" r="1"/><line x1="9" y1="6" x2="20" y2="6"/><circle cx="5" cy="12" r="1"/><line x1="9" y1="12" x2="20" y2="12"/><circle cx="5" cy="18" r="1"/><line x1="9" y1="18" x2="20" y2="18"/></svg>';
      case 'practice-flash':
        return '<svg viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2"/><line x1="8" y1="12" x2="16" y2="12"/></svg>';
      case 'flash':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><line x1="7" y1="8" x2="17" y2="8"/><line x1="7" y1="12" x2="13" y2="12"/></svg>';
      case 'quiz':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
      case 'target':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>';
      case 'trophy':
        return '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3M18 9h3a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-3M4 3h16v8a8 8 0 0 1-16 0V3zM12 17v4M8 21h8"/></svg>';
      default:
        return '';
    }
  }

  var journeyReturnDeckId = null, journeyReturnBookKey = null, bookReturnDeckId = null;
  var TRIUMPH30_BOOK_NOTES = {
    '1 Samuel': 'Missing from the @t30devotion First Samuel playlist: chapters 8, 9, and 19.',
    'Genesis': 'Missing from the @t30devotion archive: Genesis 10 and Genesis 40 had no livestream recordings.'
  };
  function hasTriumph30Books() {
    return !!(triumph30 && Array.isArray(triumph30.series) && triumph30.series.length);
  }
  function triumph30BookKey(name) {
    return 'book-' + String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }
  function triumph30DeckMeta(d) {
    return triumph30 && triumph30.meta && d && triumph30.meta[d.title] ? triumph30.meta[d.title] : null;
  }
  function deckMatchesQuery(d, query) {
    if (!query) return true;
    var parsed = MobileStudy.parseChapterTitle(d.title);
    var meta = triumph30DeckMeta(d);
    var q = query.toLowerCase();
    return parsed.topic.toLowerCase().indexOf(q) >= 0 ||
      d.title.toLowerCase().indexOf(q) >= 0 ||
      ('section ' + (parsed.sectionNum || '')).indexOf(q) >= 0 ||
      ('lesson ' + (parsed.sectionNum || '')).indexOf(q) >= 0 ||
      !!(meta && meta.speaker && meta.speaker.toLowerCase().indexOf(q) >= 0) ||
      !!(meta && meta.series && meta.series.toLowerCase().indexOf(q) >= 0);
  }
  function triumph30BookEntries() {
    var journey = journeyProgress();
    var seriesList = hasTriumph30Books() ? triumph30.series : [];
    var bySeries = Object.create(null);
    var customEntries = [];
    seriesList.forEach(function (name) { bySeries[name] = []; });
    journey.entries.forEach(function (entry) {
      var meta = triumph30DeckMeta(entry.deck);
      var series = meta && meta.series ? meta.series : '';
      if (series && Object.prototype.hasOwnProperty.call(bySeries, series)) bySeries[series].push(entry);
      else customEntries.push(entry);
    });
    var books = seriesList.map(function (name, idx) {
      var entries = bySeries[name] || [];
      var decks = entries.map(function (e) { return e.deck; });
      var deckIds = decks.map(function (d) { return d.id; });
      var totalCards = 0, masteredCards = 0, masteredSessions = 0, started = false, lastSeen = 0;
      var speakers = [], seenSpeakers = Object.create(null);
      entries.forEach(function (entry) {
        totalCards += entry.total;
        masteredCards += entry.mastered;
        if (entry.state === 'mastered') masteredSessions++;
        if (entry.state === 'started' || entry.state === 'mastered') started = true;
        if (entry.lastSeen > lastSeen) lastSeen = entry.lastSeen;
        var m = triumph30DeckMeta(entry.deck);
        var sp = (m && m.speaker) || 'Apostle Emmanuel Iren';
        if (!seenSpeakers[sp]) { seenSpeakers[sp] = true; speakers.push(sp); }
      });
      var pct = totalCards ? Math.round(100 * masteredCards / totalCards) : 0;
      var state = totalCards && masteredCards === totalCards ? 'mastered' : started ? 'started' : totalCards ? 'ready' : 'empty';
      var activeEntry = (journey.current && deckIds.indexOf(journey.current.deck.id) >= 0 && journey.current)
        || (journey.next && deckIds.indexOf(journey.next.deck.id) >= 0 && journey.next)
        || entries.find(function (e) { return e.total && e.state !== 'mastered'; })
        || entries[0] || null;
      return {
        key: triumph30BookKey(name),
        index: idx,
        lessonNum: idx + 1,
        title: name,
        entries: entries,
        decks: decks,
        deckIds: deckIds,
        totalCards: totalCards,
        masteredCards: masteredCards,
        pct: pct,
        masteredSessions: masteredSessions,
        state: state,
        speakers: speakers,
        guestSpeakers: speakers.filter(function (s) { return s !== 'Apostle Emmanuel Iren'; }),
        note: TRIUMPH30_BOOK_NOTES[name] || '',
        continueEntry: activeEntry
      };
    });
    var activeBook = books.find(function (b) { return journey.current && b.deckIds.indexOf(journey.current.deck.id) >= 0; }) || null;
    var nextBook = activeBook
      || books.find(function (b) { return journey.next && b.deckIds.indexOf(journey.next.deck.id) >= 0; })
      || books.find(function (b) { return b.totalCards && b.state !== 'mastered'; })
      || null;
    return {
      journey: journey,
      books: books,
      customEntries: customEntries,
      masteredBooks: books.filter(function (b) { return b.state === 'mastered'; }).length,
      currentBook: activeBook,
      nextBook: nextBook
    };
  }
  function triumph30BookByKey(key) {
    if (!key || !hasTriumph30Books()) return null;
    return triumph30BookEntries().books.find(function (b) { return b.key === key; }) || null;
  }
  function triumph30BookForDeck(deckOrId) {
    if (!hasTriumph30Books()) return null;
    var d = typeof deckOrId === 'string' ? S.decks.find(function (item) { return item.id === deckOrId; }) : deckOrId;
    var meta = triumph30DeckMeta(d);
    return meta && meta.series ? triumph30BookByKey(triumph30BookKey(meta.series)) : null;
  }
  function triumph30BookForIds(ids) {
    if (!hasTriumph30Books() || !Array.isArray(ids) || !ids.length) return null;
    return triumph30BookEntries().books.find(function (b) {
      return b.deckIds.length === ids.length && b.deckIds.every(function (id) { return ids.indexOf(id) >= 0; });
    }) || null;
  }
  function triumph30SearchMatchRow(entry, book) {
    var d = entry.deck;
    var parsed = MobileStudy.parseChapterTitle(d.title);
    var meta = triumph30DeckMeta(d);
    var guestBadge = meta && meta.speaker && meta.speaker !== 'Apostle Emmanuel Iren'
      ? '<span class="chapter-best-badge chapter-speaker-badge">' + esc(meta.speaker) + '</span>' : '';
    var pct = entry.total ? Math.round(100 * entry.mastered / entry.total) : 0;
    return '<button type="button" class="book-search-row" data-act="open-chapter" data-id="' + esc(d.id) + '" aria-label="Open ' + esc(parsed.topic) + ' inside ' + esc(book.title) + '">' +
      '<span class="book-search-copy">' +
        '<span class="book-search-badges"><span class="chapter-sec-pill">' + esc(book.title) + '</span>' + guestBadge + '</span>' +
        '<strong>' + esc(parsed.topic) + '</strong>' +
        '<small>' + entry.mastered + ' / ' + entry.total + ' cards mastered · ' + pct + '%</small>' +
      '</span>' +
      studyIcon('chevron-right') +
    '</button>';
  }
  function renderTriumph30SearchMatches(bookState, query) {
    var q = String(query || '').trim();
    if (!q) return { count: 0, html: '' };
    var matches = [];
    bookState.books.forEach(function (book) {
      book.entries.forEach(function (entry) {
        if (deckMatchesQuery(entry.deck, q)) matches.push({ entry: entry, book: book });
      });
    });
    return {
      count: matches.length,
      html: matches.length
        ? '<div class="journey-search-matches-head"><h2>Matching sessions</h2><span>' + matches.length + ' ' + (matches.length === 1 ? 'session' : 'sessions') + '</span></div>' +
          '<div class="journey-search-match-list">' + matches.map(function (m) { return triumph30SearchMatchRow(m.entry, m.book); }).join('') + '</div>'
        : ''
    };
  }
  function renderTriumph30Journey(totalCards) {
    var bookState = triumph30BookEntries();
    var journey = bookState.journey;
    var books = bookState.books;
    var customEntries = bookState.customEntries;
    var query = String(homeFilter || '').trim().toLowerCase();
    var visibleLessons = 0;

    var bookRows = books.map(function (book) {
      var directMatch = book.title.toLowerCase().indexOf(query) >= 0 ||
        ('lesson ' + book.lessonNum).indexOf(query) >= 0 ||
        book.speakers.some(function (s) { return s.toLowerCase().indexOf(query) >= 0; });
      var chapterMatch = book.entries.some(function (entry) { return deckMatchesQuery(entry.deck, query); });
      var hidden = !!(query && !directMatch && !chapterMatch);
      if (!hidden) visibleLessons++;
      var gradClass = 'deck-grad-' + (((book.lessonNum - 1) % 12) + 1);
      var speakerBadges = book.guestSpeakers.map(function (sp) {
        return '<span class="chapter-best-badge chapter-speaker-badge">' + esc('with ' + sp) + '</span>';
      }).join('');
      var isCurrent = bookState.currentBook && bookState.currentBook.key === book.key;
      var isNext = !bookState.currentBook && bookState.nextBook && bookState.nextBook.key === book.key;
      var stateLabel = book.state === 'mastered' ? 'Mastered' : book.state === 'started' ? 'In progress' : book.state === 'empty' ? 'No study cards' : 'Ready to start';
      var positionLabel = isCurrent ? 'Current lesson' : isNext ? 'Start here' : '';
      var stateIcon = book.state === 'mastered' ? 'check-circle' : isCurrent || isNext ? 'play-circle' : book.state === 'started' ? 'clock' : 'file-text';
      return '<article class="chapter-card journey-card journey-book-card ' + gradClass + (isCurrent || isNext ? ' journey-position' : '') + '" data-state="' + book.state + '" data-book-key="' + esc(book.key) + '"' + (hidden ? ' hidden' : '') + '>' +
        '<div class="chapter-card-top">' +
          '<div class="chapter-badges">' +
            '<span class="chapter-sec-pill">Lesson ' + book.lessonNum + '</span>' +
            speakerBadges +
          '</div>' +
          '<span class="chapter-pct-desktop">' + book.pct + '%</span>' +
        '</div>' +
        '<button class="chapter-card-main-hit" data-act="open-book" data-id="' + esc(book.key) + '" aria-label="Open ' + esc(book.title) + ', ' + plural(book.entries.length, 'recording') + '" aria-describedby="book-state-' + book.lessonNum + ' book-count-' + book.lessonNum + '"' + (isCurrent ? ' aria-current="step"' : '') + '>' +
          '<span class="journey-title-row"><h2 class="chapter-title">' + esc(book.title) + '</h2>' + studyIcon('chevron-right') + '</span>' +
          '<span class="journey-state" id="book-state-' + book.lessonNum + '">' + studyIcon(stateIcon) + (positionLabel ? '<strong>' + positionLabel + '</strong><span aria-hidden="true"> · </span>' : '') + '<span>' + stateLabel + ' · ' + plural(book.entries.length, 'recording') + '</span></span>' +
          '<div class="chapter-card-bottom">' +
            '<div class="chapter-progress-info">' +
              '<span class="chapter-count" id="book-count-' + book.lessonNum + '">' + book.masteredCards + ' / ' + book.totalCards + ' cards mastered · ' + book.masteredSessions + '/' + book.entries.length + ' sessions</span>' +
              '<span class="chapter-pct">' + book.pct + '%</span>' +
            '</div>' +
            '<div class="deck-progress chapter-progress-bar" role="progressbar" aria-label="' + esc(book.title) + ' mastery" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + book.pct + '" aria-valuetext="' + book.masteredCards + ' of ' + book.totalCards + ' study cards mastered"><i style="width:' + book.pct + '%"></i></div>' +
          '</div>' +
        '</button>' +
        chapterSvgIllustration(book.lessonNum) +
      '</article>';
    }).join('');

    var customRows = customEntries.map(function (entry) {
      var d = entry.deck, index = journey.entries.indexOf(entry);
      var hidden = !!(query && !deckMatchesQuery(d, query));
      if (!hidden) visibleLessons++;
      var parsed = MobileStudy.parseChapterTitle(d.title);
      var p = prog(d.id);
      var pct = entry.total ? Math.round(100 * entry.mastered / entry.total) : 0;
      var bestBadge = p.best ? '<span class="chapter-best-badge">Quiz best ' + p.best.pct + '%</span>' : '';
      return '<article class="chapter-card journey-card deck-grad-' + ((index % 12) + 1) + '" data-state="' + entry.state + '" data-deck-name="' + esc(parsed.topic.toLowerCase()) + '" data-id="' + esc(d.id) + '"' + (hidden ? ' hidden' : '') + '>' +
        '<div class="chapter-card-top"><div class="chapter-badges"><span class="chapter-sec-pill">Custom deck</span>' + bestBadge + '</div><span class="chapter-pct-desktop">' + pct + '%</span></div>' +
        '<button class="chapter-card-main-hit" data-act="open-chapter" data-id="' + esc(d.id) + '"><span class="journey-title-row"><h2 class="chapter-title">' + esc(parsed.topic) + '</h2>' + studyIcon('chevron-right') + '</span>' +
        '<div class="chapter-card-bottom"><div class="chapter-progress-info"><span class="chapter-count">' + entry.mastered + ' / ' + entry.total + ' cards mastered</span><span class="chapter-pct">' + pct + '%</span></div>' +
        '<div class="deck-progress chapter-progress-bar" role="progressbar" aria-valuenow="' + pct + '"><i style="width:' + pct + '%"></i></div></div></button>' +
      '</article>';
    }).join('');

    var searchMatches = renderTriumph30SearchMatches(bookState, query);
    var totalLessons = books.length + customEntries.length;
    var masteredTotal = bookState.masteredBooks + customEntries.filter(function (e) { return e.state === 'mastered'; }).length;
    var featuredBook = bookState.nextBook;
    var featuredChapter = featuredBook && featuredBook.continueEntry
      ? MobileStudy.parseChapterTitle(featuredBook.continueEntry.deck.title).topic : '';
    var overview = books.length ? '<section class="journey-overview" aria-label="Your journey progress"><div class="journey-overview-icon" aria-hidden="true">' + studyIcon(featuredBook ? 'play-circle' : 'check-circle') + '</div><div class="journey-overview-copy"><p>' + masteredTotal + ' of ' + totalLessons + ' lessons mastered</p>' +
      '<h2>' + (featuredBook ? (bookState.currentBook ? 'Continue: ' : 'Start: ') + esc(featuredBook.title) : 'Every study card mastered') + '</h2><span>' + (featuredChapter ? esc(featuredChapter) + ' · ' : '') + 'Based on study cards.</span></div>' +
      (featuredBook ? '<button type="button" class="btn primary" data-act="open-book" data-id="' + esc(featuredBook.key) + '">' + (bookState.currentBook ? 'Continue' : 'Explore') + studyIcon('chevron-right') + '</button>' : '') + '</section>' : '';
    var countText = query && searchMatches.count
      ? visibleLessons + ' ' + (visibleLessons === 1 ? 'lesson' : 'lessons') + ' · ' + searchMatches.count + ' ' + (searchMatches.count === 1 ? 'session' : 'sessions')
      : visibleLessons + ' ' + (visibleLessons === 1 ? 'lesson' : 'lessons');

    return '<header class="view-header journey-header">' +
      '<div class="row spread">' +
        '<div><h1 id="journey-title" tabindex="-1">Journey</h1><p class="view-sub journey-subtitle-mobile">Discipleship lessons · ' + plural(totalLessons, 'lesson') + ' · ' + plural(S.decks.length, 'session') + ' · ' + plural(totalCards, 'card') + '</p><p class="view-sub journey-subtitle-desktop">' + plural(totalLessons, 'lesson') + ' · ' + plural(S.decks.length, 'session') + ' · ' + plural(totalCards, 'card') + '. Choose a lesson to explore.</p></div>' +
        '<button class="btn sm" data-act="import">Add deck</button>' +
      '</div>' +
    '</header>' + '<div class="journey-study-switch">' + renderStudySwitch() + '</div>' + overview +
    '<div class="decks-section-bar">' +
      '<div class="home-tools">' +
        '<label class="sr-only" for="deck-search">Search books, chapters, speakers, or topics</label>' +
        '<input id="deck-search" type="search" placeholder="Search books, chapters, speakers, or topics…" value="' + esc(homeFilter) + '" autocomplete="off">' +
        '<span class="meta" id="deck-result-count" role="status" aria-live="polite">' + esc(countText) + '</span>' +
      '</div>' +
      '<p class="search-empty' + (visibleLessons ? '' : ' on') + '" id="search-empty">No lessons match. Try a book name, chapter number, speaker, or topic.</p>' +
    '</div>' +
    '<div class="chapter-grid journey-grid journey-book-grid">' + bookRows + customRows + '</div>' +
    '<section class="journey-search-matches" id="journey-search-matches" aria-label="Matching sessions"' + (searchMatches.count ? '' : ' hidden') + '>' + searchMatches.html + '</section>';
  }
  function journeyProgress() {
    var entries = S.decks.map(function (d) {
      var p = S.progress[d.id] || {}, records = p.cards || {}, lastSeen = 0;
      var mastered = 0, studied = !!p.best;
      d.cards.forEach(function (c) {
        var raw = records[c.id], r = StudyLogic.normalizeRecord(raw);
        if (r.box >= 2) mastered++;
        if (r.attempts > 0 || r.box >= 2 || raw === 'unknown') studied = true;
        if (Number.isFinite(r.lastSeen)) lastSeen = Math.max(lastSeen, r.lastSeen);
      });
      return { deck: d, mastered: mastered, total: d.cards.length, lastSeen: lastSeen,
        state: d.cards.length && mastered === d.cards.length ? 'mastered' : studied ? 'started' : d.cards.length ? 'ready' : 'empty' };
    });
    var savedIds = S.pausedSession && Array.isArray(S.pausedSession.cards)
      ? S.pausedSession.cards.map(function (item) { return item.deckId; }) : [];
    if (S.pausedSession && S.pausedSession.returnToVideo) savedIds.unshift(S.pausedSession.returnToVideo.deckId);
    var savedCard = S.pausedSession && Array.isArray(S.pausedSession.cards) && S.pausedSession.cards[S.pausedSession.i || 0];
    if (savedCard) savedIds.unshift(savedCard.deckId);
    var current = savedIds.map(function (id) { return entries.find(function (entry) { return entry.deck.id === id; }); }).find(function (entry) { return !!entry; });
    var watching = recentWatching();
    if (!current) {
      var latest = entries.reduce(function (chosen, entry) { return entry.lastSeen > (chosen ? chosen.lastSeen : 0) ? entry : chosen; }, null);
      if (watching && watching.time > 0 && (!latest || watching.record.updatedAt > latest.lastSeen)) {
        current = entries.find(function (entry) { return entry.deck.id === watching.deck.id; });
      } else if (latest && latest.state !== 'mastered') current = latest;
    }
    var next = current || entries.find(function (entry) { return entry.deck.id === S.onboarding.startingLessonId && entry.state !== 'mastered' && entry.total; })
      || entries.find(function (entry) { return entry.total && entry.state !== 'mastered'; });
    return { entries: entries, current: current, next: next,
      masteredLessons: entries.filter(function (entry) { return entry.state === 'mastered'; }).length };
  }

  views.journey = function () {
    var totalCards = S.decks.reduce(function (n, d) { return n + d.cards.length; }, 0);
    if (hasTriumph30Books()) return renderTriumph30Journey(totalCards);
    var journey = journeyProgress(), visibleCount = 0;
    var currentSeries = typeof seriesFilter !== 'undefined' ? seriesFilter : 'all';
    var seriesList = triumph30 && Array.isArray(triumph30.series) ? triumph30.series : [];
    var activeSeries = currentSeries !== 'all' && seriesList.indexOf(currentSeries) >= 0 ? currentSeries : 'all';
    var seriesCounts = Object.create(null);
    S.decks.forEach(function (d) {
      var m = typeof triumph30Meta === 'function' ? triumph30Meta(d) : null;
      if (m && m.series) seriesCounts[m.series] = (seriesCounts[m.series] || 0) + 1;
    });
    var rows = S.decks.map(function (d, index) {
      var p = prog(d.id);
      var entry = journey.entries[index];
      var mastered = entry.mastered;
      var total = d.cards.length;
      var pct = total ? Math.round(100 * mastered / total) : 0;
      var parsed = MobileStudy.parseChapterTitle(d.title);
      var secNum = parsed.sectionNum || (index + 1);
      var gradClass = 'deck-grad-' + (((secNum - 1) % 12) + 1);
      var meta = typeof triumph30Meta === 'function' ? triumph30Meta(d) : null;
      var deckSeries = meta && meta.series ? meta.series : '';
      var seriesMismatch = activeSeries !== 'all' && deckSeries !== activeSeries;
      var searchMismatch = homeFilter && (
        parsed.topic.toLowerCase().indexOf(homeFilter.toLowerCase()) < 0 &&
        d.title.toLowerCase().indexOf(homeFilter.toLowerCase()) < 0 &&
        ('section ' + (parsed.sectionNum || '')).indexOf(homeFilter.toLowerCase()) < 0 &&
        ('lesson ' + (parsed.sectionNum || '')).indexOf(homeFilter.toLowerCase()) < 0
      );
      var hidden = !!(seriesMismatch || searchMismatch);

      if (!hidden) visibleCount++;
      var bestBadge = p.best ? '<span class="chapter-best-badge">Quiz best ' + p.best.pct + '%</span>' : '';
      var speakerBadge = meta && meta.speaker && meta.speaker !== 'Apostle Emmanuel Iren' ? '<span class="chapter-best-badge chapter-speaker-badge">' + esc(meta.speaker) + '</span>' : '';
      var isCurrent = journey.current === entry, isNext = !journey.current && journey.next === entry;
      var stateLabel = entry.state === 'mastered' ? 'Mastered' : entry.state === 'started' ? 'In progress' : entry.state === 'empty' ? 'No study cards' : 'Ready to start';
      var positionLabel = isCurrent ? 'Current lesson' : isNext ? 'Start here' : '';
      var stateIcon = entry.state === 'mastered' ? 'check-circle' : isCurrent || isNext ? 'play-circle' : entry.state === 'started' ? 'clock' : 'file-text';

      return '<article class="chapter-card journey-card ' + gradClass + (isCurrent || isNext ? ' journey-position' : '') + '" data-state="' + entry.state + '" data-series="' + esc(deckSeries) + '" data-deck-name="' + esc(parsed.topic.toLowerCase()) + '" data-id="' + esc(d.id) + '"' + (hidden ? ' hidden' : '') + '>' +
        '<div class="chapter-card-top">' +
          '<div class="chapter-badges">' +
            '<span class="chapter-sec-pill">' + (parsed.sectionNum ? 'Lesson ' + secNum : 'Custom deck') + '</span>' +
            speakerBadge +
            bestBadge +
          '</div>' +
          '<span class="chapter-pct-desktop">' + pct + '%</span>' +
          '<div class="chapter-card-actions">' +
            '<button class="chapter-icon-btn chapter-info-btn" data-act="chapter-info" data-id="' + d.id + '" aria-label="Deck info for ' + esc(parsed.topic) + '" title="View deck details">' +
              '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
            '</button>' +
            '<button class="chapter-icon-btn" data-act="chapter-menu" data-id="' + d.id + '" aria-label="Options for ' + esc(parsed.topic) + '">' +
              '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/></svg>' +
            '</button>' +
          '</div>' +
        '</div>' +
        '<button class="chapter-card-main-hit" data-act="open-chapter" data-id="' + esc(d.id) + '" aria-label="Open lesson ' + esc(parsed.topic) + '" aria-describedby="journey-state-' + index + ' journey-count-' + index + '"' + (isCurrent ? ' aria-current="step"' : '') + '>' +
          '<span class="journey-title-row"><h2 class="chapter-title">' + esc(parsed.topic) + '</h2>' + studyIcon('chevron-right') + '</span>' +
          '<span class="journey-state" id="journey-state-' + index + '">' + studyIcon(stateIcon) + (positionLabel ? '<strong>' + positionLabel + '</strong><span aria-hidden="true"> · </span>' : '') + '<span>' + stateLabel + '</span></span>' +
          '<div class="chapter-card-bottom">' +
            '<div class="chapter-progress-info">' +
              '<span class="chapter-count" id="journey-count-' + index + '">' + mastered + ' / ' + total + ' cards mastered</span>' +
              '<span class="chapter-pct">' + pct + '%</span>' +
            '</div>' +
            '<div class="deck-progress chapter-progress-bar" role="progressbar" aria-label="' + esc(parsed.topic) + ' mastery" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-valuetext="' + mastered + ' of ' + total + ' study cards mastered"><i style="width:' + pct + '%"></i></div>' +
          '</div>' +
        '</button>' +
        chapterSvgIllustration(secNum) +
      '</article>';
    }).join('');

    var seriesBar = seriesList.length > 1 ? '<div class="journey-series-filter" role="group" aria-label="Filter by Bible series">' +
      '<button type="button" class="btn sm series-filter-btn" data-act="series-filter" data-series="all" aria-pressed="' + (activeSeries === 'all') + '">All (' + S.decks.length + ')</button>' +
      seriesList.map(function (name) {
        return '<button type="button" class="btn sm series-filter-btn" data-act="series-filter" data-series="' + esc(name) + '" aria-pressed="' + (activeSeries === name) + '">' + esc(name) + ' (' + (seriesCounts[name] || 0) + ')</button>';
      }).join('') +
    '</div>' : '';

    var empty = '<div class="empty"><h2>Welcome to CCI Study Decks</h2><p>Begin your discipleship journey. Add a deck from a text file or paste its content to start studying.</p><button class="btn primary sm" data-act="import" style="margin-top:14px">Add your first deck</button></div>';

    var nextLesson = journey.next && journey.next.deck;
    var nextTitle = nextLesson ? MobileStudy.parseChapterTitle(nextLesson.title).topic : '';
    var overview = journey.entries.length ? '<section class="journey-overview" aria-label="Your journey progress"><div class="journey-overview-icon" aria-hidden="true">' + studyIcon(nextLesson ? 'play-circle' : 'check-circle') + '</div><div class="journey-overview-copy"><p>' + journey.masteredLessons + ' of ' + S.decks.length + ' lessons mastered</p>' +
      '<h2>' + (nextLesson ? (journey.current ? 'Continue: ' : 'Start: ') + esc(nextTitle) : totalCards ? 'Every study card mastered' : 'Your lessons are ready to explore') + '</h2><span>Based on study cards.</span></div>' +
      (nextLesson ? '<button type="button" class="btn primary" data-act="open-chapter" data-id="' + esc(nextLesson.id) + '">' + (journey.current ? 'Continue' : 'Explore') + studyIcon('chevron-right') + '</button>' : '') + '</section>' : '';

    return '<header class="view-header journey-header">' +
      '<div class="row spread">' +
        '<div><h1 id="journey-title" tabindex="-1">Journey</h1><p class="view-sub journey-subtitle-mobile">Discipleship lessons · ' + plural(S.decks.length, 'lesson') + ' · ' + plural(totalCards, 'card') + '</p><p class="view-sub journey-subtitle-desktop">Choose a lesson to explore.</p></div>' +
        '<button class="btn sm" data-act="import">Add deck</button>' +
      '</div>' +
    '</header>' + '<div class="journey-study-switch">' + renderStudySwitch() + '</div>' + overview + seriesBar +
    (S.decks.length ? '<div class="decks-section-bar">' +
      '<div class="home-tools">' +
        '<label class="sr-only" for="deck-search">Search lessons</label>' +
        '<input id="deck-search" type="search" placeholder="Search lessons by number or topic…" value="' + esc(homeFilter) + '" autocomplete="off">' +
        '<span class="meta" id="deck-result-count" role="status" aria-live="polite">' + visibleCount + ' ' + (visibleCount === 1 ? 'lesson' : 'lessons') + '</span>' +
      '</div>' +
      '<p class="search-empty' + (visibleCount ? '' : ' on') + '" id="search-empty">No lessons match. Try a lesson number or topic.</p>' +
    '</div>' : '') +
    (rows ? '<div class="chapter-grid journey-grid">' + rows + '</div>' : empty);
  };

  views.chapter = function () {
    var d = deck(V.id);
    if (!d) return '<div class="empty"><h2>Lesson not found</h2><button class="btn primary sm" data-act="nav-tab" data-tab="journey">Back to Journey</button></div>';
    var p = prog(d.id);
    var mastered = d.cards.filter(function (c) { return isMastered(d.id, c.id); }).length;
    var total = d.cards.length;
    var pct = total ? Math.round(100 * mastered / total) : 0;
    var parsed = MobileStudy.parseChapterTitle(d.title);
    var secNum = parsed.sectionNum || 1;
    var episodeUrl = studySourceUrl(d);
    var chapterMeta = triumph30 ? triumph30Meta(d) : null;
    var partKeys = chapterMeta && chapterMeta.parts && typeof chapterMeta.parts === 'object' ? Object.keys(chapterMeta.parts) : [];
    var watchLinksHtml = partKeys.length
      ? partKeys.map(function (partLabel) {
          var partUrl = triumph30SessionUrl(d, '', partLabel);
          return partUrl ? '<a class="btn" href="' + partUrl + '" target="_blank" rel="noopener noreferrer">Watch ' + esc(partLabel) + ' on YouTube</a>' : '';
        }).join('')
      : '<a class="btn" href="' + episodeUrl + '" target="_blank" rel="noopener noreferrer">' + (podcast ? 'Watch episode on YouTube' : triumph30 ? 'Watch session on YouTube' : 'Watch Nationals video on YouTube') + '</a>';
    var gradClass = 'deck-grad-' + (((secNum - 1) % 12) + 1);

    var steps = MobileStudy.getChapterSteps(d, p, {
      isMastered: function (c) { return isMastered(d.id, c.id); }
    });

    var timelineHtml = steps.map(function (s, idx) {
      var stateClass = 'step-' + s.state;
      var stateBadge = s.state === 'complete'
        ? '<span class="step-badge complete">Complete ✓</span>'
        : (s.state === 'attempted' ? '<span class="step-badge attempted">Quiz attempted</span>'
          : (s.state === 'in-progress' ? '<span class="step-badge in-progress">In progress</span>' : (s.state === 'empty' ? '<span class="step-badge empty">No weak spots yet</span>' : '')));
      var stepActions = s.state === 'empty' && s.id === 'weak' ? ''
        : '<button class="btn sm" data-act="' + s.action + '" data-mode="' + s.mode + '" data-id="' + d.id + '">' + (s.mode === 'flash' ? 'Set up flashcards' : s.mode === 'quiz' ? 'Set up quiz' : s.mode === 'exam' ? 'Set up exam' : 'Practise weak spots') + '</button>';

      return (s.id === 'exam' ? '<details class="chapter-extra-practice"><summary>Timed exam</summary>' : '') + '<div class="timeline-step ' + stateClass + '">' +
        '<div class="timeline-node" aria-hidden="true">' +
          '<div class="node-circle">' + (s.state === 'complete' ? '✓' : (idx + 1)) + '</div>' +
          (idx < steps.length - 1 ? '<div class="node-line"></div>' : '') +
        '</div>' +
        '<div class="timeline-card">' +
          '<div class="timeline-card-head">' +
            '<div class="timeline-step-icon">' + studyIcon(s.mode === 'flash' ? 'copy' : s.mode === 'quiz' ? 'check-square' : s.mode === 'weak' ? 'target' : 'clock') + '</div>' +
            '<div class="timeline-step-info">' +
              '<h3 class="timeline-step-title">' + esc(s.title) + '</h3>' +
              '<p class="timeline-step-meta">' + esc(s.meta) + '</p>' +
            '</div>' +
            stateBadge +
          '</div>' +
          '<details class="chapter-practice-description"><summary>About ' + esc(s.title.toLowerCase()) + '</summary><p class="timeline-step-desc">' + esc(s.desc) + '</p></details>' +
          '<div class="timeline-step-act' + (s.state === 'empty' && s.id === 'weak' ? ' timeline-step-act-empty' : '') + '">' + stepActions + '</div>' +
        '</div>' +
      '</div>' + (s.id === 'exam' ? '</details>' : '');
    }).join('');

    var flashStep = steps.find(function (step) { return step.mode === 'flash'; });
    var weakStep = steps.find(function (step) { return step.id === 'weak'; });
    var compactPractice = '<section class="chapter-practice-summary" aria-label="Lesson practice"><button type="button" class="chapter-practice-entry" data-act="setup" data-mode="flash" data-id="' + esc(d.id) + '">' + studyIcon('copy') + '<span><strong>Flashcards</strong><small>' + esc(flashStep ? flashStep.meta : '') + '</small></span>' + studyIcon('chevron-right') + '</button>' +
      '<button type="button" class="review-weak-spots" data-act="chapter-weak" data-id="' + esc(d.id) + '"' + (weakStep && weakStep.state === 'empty' ? ' disabled aria-describedby="chapter-weak-empty"' : '') + '>Review weak spots</button>' + (weakStep && weakStep.state === 'empty' ? '<p id="chapter-weak-empty" class="sr-only">No weak spots yet. Attempt a quiz to identify questions to review.</p>' : '') + '</section>';
    var chapterBook = triumph30BookForDeck(d);
    var chapterHeader = studyPageHeader(
      d.id,
      '<button type="button" class="btn" data-act="chapter-info" data-id="' + esc(d.id) + '">Lesson information</button><button type="button" class="btn" data-act="chapter-menu" data-id="' + esc(d.id) + '">Manage lesson</button><p>' + total + ' questions · ' + mastered + ' mastered (' + pct + '%)</p>',
      '<div class="chapter-desktop-actions"><button type="button" class="btn sm ghost" data-act="chapter-info" data-id="' + esc(d.id) + '">Lesson information</button><button type="button" class="btn sm ghost" data-act="chapter-menu" data-id="' + esc(d.id) + '">Manage lesson</button></div>',
      chapterBook ? { act: 'open-book', id: chapterBook.key, label: 'Back to ' + chapterBook.title } : null
    );
    return chapterHeader + '<header class="chapter-view-header ' + gradClass + '">' +
      '<div class="chapter-view-hero">' +
        '<h1 class="chapter-view-title">' + esc(parsed.topic) + '</h1>' +
        '<p class="chapter-view-sub">' + (episodeUrl ? (podcast ? 'Apostle Stephanie Ike Okafor · Episode ' + secNum : triumph30 ? esc((triumph30Meta(d) && triumph30Meta(d).speaker) || 'Apostle Emmanuel Iren') + ' · Morning Devotion' : 'Discipleship Nationals video') : plural(lessonVideosForDeck(d.id).length, 'recording')) + '</p>' +
      '</div>' +
      chapterSvgIllustration(secNum) +
    '</header>' +
    '<section class="chapter-recordings" aria-labelledby="chapter-video-title">' +
      '<h2 class="sr-only" id="chapter-video-title">Recordings</h2>' +
      (episodeUrl ? '<div class="row">' + watchLinksHtml + '<button type="button" class="btn primary" data-act="setup" data-mode="quiz" data-id="' + esc(d.id) + '">Take the quiz</button></div>' : lessonVideosForDeck(d.id).length ? '<div class="chapter-recording-list">' + lessonVideoGroups(lessonVideosForDeck(d.id), lessonVideoVisitRoute(d.id, lessonVideosForDeck(d.id)).videoIndex, true) + '</div><p class="sr-only">Current identifies the selected recording, separately from playback and mastery. Watching positions are saved on this device.</p>' : '<p class="meta">No recording is linked yet. You can still study with flashcards or take the lesson quiz.</p>') +
    '</section>' +
    compactPractice + '<details class="chapter-more-practice"><summary>More practice</summary><section class="chapter-timeline-section" aria-label="Study Steps">' +
      '<div class="timeline-intro">' +
        '<h2>Practise this lesson</h2>' +
        '<p class="meta">Choose a study mode. You can start anywhere.</p>' +
      '</div>' +
      '<div class="chapter-timeline">' + timelineHtml + '</div>' +
    '</section></details>';
  };

  function bookWeakCards(book) {
    var items = [];
    book.decks.forEach(function (d) {
      var cardsMap = prog(d.id).cards || {};
      d.cards.forEach(function (c) { items.push({ deckId: d.id, card: c, record: cardsMap[c.id] }); });
    });
    return StudyLogic.weakSpots(items, 10);
  }

  views.book = function () {
    var book = triumph30BookByKey(V.id);
    if (!book) return '<div class="empty"><h2>Book lesson not found</h2><button class="btn primary sm" data-act="nav-tab" data-tab="journey">Back to Journey</button></div>';
    var gradClass = 'deck-grad-' + (((book.lessonNum - 1) % 12) + 1);
    var weakCount = bookWeakCards(book).length;
    var speakersText = book.speakers.length > 1 ? book.speakers.join(' & ') : (book.speakers[0] || 'Apostle Emmanuel Iren');
    var header = studyPageHeader(
      book.key,
      '<p>' + plural(book.entries.length, 'session') + ' · ' + plural(book.totalCards, 'card') + ' · ' + book.pct + '% mastered</p>',
      '',
      { act: 'nav-tab', tab: 'journey', id: book.key, label: 'Back to Journey' }
    );
    var rows = book.entries.map(function (entry, idx) {
      var d = entry.deck;
      var parsed = MobileStudy.parseChapterTitle(d.title);
      var p = prog(d.id);
      var pct = entry.total ? Math.round(100 * entry.mastered / entry.total) : 0;
      var meta = triumph30DeckMeta(d);
      var speakerBadge = meta && meta.speaker && meta.speaker !== 'Apostle Emmanuel Iren'
        ? '<span class="chapter-best-badge chapter-speaker-badge">' + esc(meta.speaker) + '</span>' : '';
      var bestBadge = p.best ? '<span class="chapter-best-badge">Quiz best ' + p.best.pct + '%</span>' : '';
      var partKeys = meta && meta.parts && typeof meta.parts === 'object' ? Object.keys(meta.parts) : [];
      var watchLinks = partKeys.length
        ? partKeys.map(function (partLabel) {
            var partUrl = triumph30SessionUrl(d, '', partLabel);
            return partUrl ? '<a class="btn sm ghost" href="' + partUrl + '" target="_blank" rel="noopener noreferrer">Watch ' + esc(partLabel) + '</a>' : '';
          }).join('')
        : (function () {
            var url = studySourceUrl(d);
            return url ? '<a class="btn sm ghost" href="' + url + '" target="_blank" rel="noopener noreferrer">Watch</a>' : '';
          })();
      return '<article class="book-recording-item' + (entry.state === 'mastered' ? ' is-mastered' : '') + '" data-id="' + esc(d.id) + '">' +
        '<button type="button" class="book-recording-main" data-act="open-chapter" data-id="' + esc(d.id) + '" aria-label="Open ' + esc(parsed.topic) + ', ' + entry.mastered + ' of ' + entry.total + ' cards mastered">' +
          '<span class="book-recording-index" aria-hidden="true">' + (entry.state === 'mastered' ? '✓' : (idx + 1)) + '</span>' +
          '<span class="book-recording-copy">' +
            '<strong>' + esc(parsed.topic) + '</strong>' +
            '<span class="book-recording-meta">' + entry.mastered + ' / ' + entry.total + ' cards mastered (' + pct + '%)' + speakerBadge + bestBadge + '</span>' +
          '</span>' +
          studyIcon('chevron-right') +
        '</button>' +
        '<div class="book-recording-actions" role="group" aria-label="Actions for ' + esc(parsed.topic) + '">' +
          watchLinks +
          '<button type="button" class="btn sm" data-act="setup" data-mode="flash" data-id="' + esc(d.id) + '">Flashcards</button>' +
          '<button type="button" class="btn sm primary" data-act="setup" data-mode="quiz" data-id="' + esc(d.id) + '">Quiz</button>' +
        '</div>' +
      '</article>';
    }).join('');

    return header + '<header class="chapter-view-header ' + gradClass + '">' +
      '<div class="chapter-view-hero">' +
        '<p class="book-hero-eyebrow">Lesson ' + book.lessonNum + ' · ' + plural(book.entries.length, 'recording') + '</p>' +
        '<h1 class="chapter-view-title" id="book-title" tabindex="-1">' + esc(book.title) + '</h1>' +
        '<p class="chapter-view-sub">' + esc(speakersText) + ' · ' + plural(book.totalCards, 'card') + ' · ' + book.pct + '% mastered</p>' +
        '<div class="deck-progress book-hero-progress" role="progressbar" aria-label="' + esc(book.title) + ' mastery" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + book.pct + '"><i style="width:' + book.pct + '%"></i></div>' +
      '</div>' +
      chapterSvgIllustration(book.lessonNum) +
    '</header>' +
    '<section class="chapter-recordings book-practice-section" aria-label="Whole-book study">' +
      '<div class="chapter-recordings-heading"><h2>Whole-book practice</h2><span>' + book.masteredCards + ' / ' + book.totalCards + ' cards mastered</span></div>' +
      '<div class="book-practice-bar">' +
        '<button type="button" class="btn primary" data-act="setup-book" data-mode="quiz" data-id="' + esc(book.key) + '">Take whole-book quiz</button>' +
        '<button type="button" class="btn" data-act="setup-book" data-mode="flash" data-id="' + esc(book.key) + '">Whole-book flashcards</button>' +
        '<button type="button" class="btn" data-act="book-weak" data-id="' + esc(book.key) + '"' + (weakCount ? '' : ' disabled') + '>Review weak spots' + (weakCount ? ' (' + weakCount + ')' : '') + '</button>' +
        '<button type="button" class="btn ghost" data-act="book-exam" data-id="' + esc(book.key) + '">Timed exam</button>' +
      '</div>' +
    '</section>' +
    '<section class="chapter-recordings" aria-labelledby="book-recordings-title">' +
      '<div class="chapter-recordings-heading"><h2 id="book-recordings-title">Recordings &amp; chapters</h2><span>' + plural(book.entries.length, 'session') + ' · ' + book.masteredSessions + ' mastered</span></div>' +
      '<div class="chapter-recording-list book-recording-list">' + rows + '</div>' +
      (book.note ? '<p class="chapter-recordings-note">' + esc(book.note) + '</p>' : '') +
    '</section>';
  };

  views['lesson-video'] = function () {
    var d = deck(V.id);
    if (!d) return '<div class="lesson-video-page"><p class="lesson-video-alert" role="status">This lesson is unavailable.</p><button type="button" class="btn" data-act="nav-tab" data-tab="journey">Back to Journey</button></div>';
    var parsed = MobileStudy.parseChapterTitle(d.title), section = parsed.sectionNum || 1;
    var videos = lessonVideosForDeck(d.id), index = Math.max(0, Math.min(Number.isInteger(V.videoIndex) ? V.videoIndex : 0, videos.length - 1));
    var video = videos[index] || null, title = video ? recordingTitle(video.title) : parsed.topic + ' video lesson';
    var lessonContext = typeof V.lessonContext === 'string' ? V.lessonContext : '';
    rememberLessonVideoVisit(d.id, video, V.videoTime);
    var adjacentNext = nextLessonDestination(d.id), adjacentPrevious = previousLessonDestination(d.id);
    var showJourney = !videos.length || (index === videos.length - 1 && ['last', 'missing', 'unknown'].indexOf(adjacentNext.kind) >= 0) || (index === 0 && ['missing', 'unknown'].indexOf(adjacentPrevious.kind) >= 0);
    var contextLabel = 'Lesson ' + section + ': ' + parsed.topic + '. ' + (video ? 'Video ' + (index + 1) + ' of ' + videos.length + ': ' + title : 'No recordings available');
    var videoNavigation = '<nav class="lesson-video-navigation" aria-label="Video and lesson navigation">' +
      lessonVideoDirectionButton('previous', videos, index, d.id) +
      lessonVideoDirectionButton('next', videos, index, d.id) +
      (showJourney ? '<div class="lesson-video-boundary"><button type="button" class="btn" data-act="nav-tab" data-tab="journey">' + (adjacentNext.kind === 'last' && index === videos.length - 1 ? 'Final lesson · ' : '') + 'Back to Journey</button></div>' : '') + '</nav>';
    var canWatchVideo = !!(accountStatus.user && accountStatus.videoReady);
    var isNative = typeof window !== 'undefined' && window.CciNative && window.CciNative.isNative;
    var tokenParam = canWatchVideo && isNative && account && typeof account.playbackTicket === 'function' ? account.playbackTicket(video && video.id) : '';
    var ticketError = isNative && account && typeof account.playbackTicketError === 'function' ? account.playbackTicketError(video && video.id) : '';
    if (canWatchVideo && isNative && video && !tokenParam && !ticketError && account && typeof account.preparePlaybackTicket === 'function') {
      account.preparePlaybackTicket(video.id).then(function () {
        if (V.name === 'lesson-video' && V.id === d.id && lessonVideosForDeck(V.id)[V.videoIndex] && lessonVideosForDeck(V.id)[V.videoIndex].id === video.id) render(true);
      });
    }
    var videoSourceUrl = video ? video.videoUrl : '';
    var captionsSourceUrl = video ? video.captionsUrl : '';
    var transcriptSourceUrl = video ? video.transcriptUrl : '';
    if (tokenParam && isNative) {
      videoSourceUrl = nativeTicketUrl(videoSourceUrl, tokenParam);
      captionsSourceUrl = nativeTicketUrl(captionsSourceUrl, tokenParam);
      transcriptSourceUrl = nativeTicketUrl(transcriptSourceUrl, tokenParam);
    }
    var canStartPlayback = canWatchVideo && (!isNative || !!tokenParam);
    var player = video
      ? (canStartPlayback
          ? '<video class="lesson-video-player" id="lesson-video-player" controls playsinline preload="metadata" crossorigin="use-credentials"' + (video.posterUrl ? ' poster="' + esc(video.posterUrl) + '"' : '') + ' aria-label="Video lesson: ' + esc(title) + '"><source src="' + esc(videoSourceUrl) + '" type="video/mp4">' + (captionsSourceUrl ? '<track kind="captions" src="' + esc(captionsSourceUrl) + '" srclang="' + esc(video.captionsLanguage) + '" label="' + esc(video.captionsLabel) + '" default>' : '') + '<span>Your browser does not support video playback.</span></video>'
          : '<div class="lesson-video-unavailable lesson-video-auth-required" role="status"><strong>' + (canWatchVideo ? (ticketError ? 'Secure video access needs attention' : 'Preparing secure video access') : (accountStatus.user ? 'Preparing secure video access' : 'Sign in to watch')) + '</strong><p>' + (ticketError ? esc(ticketError) : (accountStatus.user ? 'Your lesson files stay private. ' + (isNative ? 'A short-lived ticket for this lesson is being prepared.' : 'Video access is being prepared for your account.') : 'A free account is required for video. Flashcards and quizzes work offline without an account.')) + '</p>' + (canWatchVideo && isNative ? '<button type="button" class="btn primary" data-act="video-ticket-retry" data-video-id="' + esc(video.id) + '"' + (ticketError ? '' : ' disabled') + '>' + (ticketError ? 'Retry secure access' : 'Preparing…') + '</button>' : '<button type="button" class="btn primary" data-act="nav-tab" data-tab="settings" data-return-video="' + esc(d.id) + '" data-return-video-index="' + index + '" data-return-video-asset-id="' + esc(video.id) + '">' + (accountStatus.user ? 'Account settings' : 'Sign in or create account') + '</button>') + '</div>')
      : '<div class="lesson-video-unavailable" role="status"><strong>Lesson video not available yet</strong><p>The ' + esc(parsed.topic) + ' video has not been added yet. Use Flashcards or Take quiz below.</p></div>';
    var transcriptPanel = video && transcriptSourceUrl
      ? (canWatchVideo
          ? '<details class="lesson-transcript" id="watch-transcript-panel" role="tabpanel" aria-labelledby="watch-transcript-tab"' + (window.innerWidth >= 1024 ? ' open' : '') + ' data-video-id="' + esc(video.id) + '" data-transcript-url="' + esc(transcriptSourceUrl) + '"><summary>' + studyIcon('file-text') + 'Transcript</summary><div class="lesson-transcript-body"><label for="lesson-transcript-search">Search transcript</label><input id="lesson-transcript-search" type="search" placeholder="Search transcript" autocomplete="off" aria-controls="lesson-transcript-cues"><p class="lesson-transcript-status" role="status" aria-live="polite">Open to load transcript segments.</p><button type="button" class="btn sm lesson-transcript-back" data-act="lesson-video-return" hidden>Back to video</button><ol class="lesson-transcript-cues" id="lesson-transcript-cues" hidden></ol></div></details>'
          : '<details class="lesson-transcript-gate" id="watch-transcript-panel" role="tabpanel" aria-labelledby="watch-transcript-tab"' + (window.innerWidth >= 1024 ? ' open' : '') + '><summary>' + studyIcon('file-text') + 'Transcript</summary><p class="lesson-transcript-note">Captions and transcript available after sign-in. Open navigation to sign in through Settings.</p></details>')
      : (video && canStartPlayback ? '<p class="lesson-transcript-note">Captions and a searchable transcript are not available for this recording yet.</p>' : '');
    var videoNav = videos.length ? '<details class="lesson-recordings" id="watch-recordings-panel" role="tabpanel" aria-labelledby="watch-recordings-tab"' + (window.innerWidth >= 1024 ? ' open' : '') + '><summary>' + studyIcon('list') + 'Recordings<span class="recording-count sr-only">, ' + videos.length + ' recordings</span></summary><nav class="lesson-video-segments" aria-label="Videos in this lesson">' + lessonVideoGroups(videos, index) + '</nav></details>' : '';
    var watchTool = V.watchTool === 'recordings' || !transcriptSourceUrl ? 'recordings' : 'transcript';
    var toolTabs = '<div class="watch-tool-tabs" role="tablist" aria-label="Watching tools">' + ['transcript', 'recordings'].map(function (tool) {
      return '<button type="button" role="tab" id="watch-' + tool + '-tab" data-act="watch-tool" data-tool="' + tool + '" aria-controls="watch-' + tool + '-panel" aria-selected="' + (watchTool === tool ? 'true' : 'false') + '" tabindex="' + (watchTool === tool ? '0' : '-1') + '"' + (tool === 'transcript' && !transcriptSourceUrl ? ' disabled' : '') + '>' + (tool === 'transcript' ? 'Transcript' : 'Recordings') + '</button>';
    }).join('') + '</div>';
    return '<section class="lesson-video-page" aria-labelledby="lesson-video-title">' +
      studyPageHeader(d.id, '<div class="watch-saved-session">' + savedSessionResumeButton() + '</div>') +
      '<div class="lesson-video-content"><div class="lesson-video-main">' +
      '<section class="lesson-video-frame' + (video && canStartPlayback ? '' : ' is-unavailable') + '" aria-label="Lesson video player">' + player + '</section>' +
      '<header class="lesson-video-topbar watch-title-block"><h1 id="lesson-video-title" tabindex="-1"><span class="watch-lesson-context">' + esc(parsed.topic) + ' / </span>' + esc(title) + '</h1><h2 class="lesson-video-position" id="lesson-video-navigation-context" data-video-nav="lesson" tabindex="-1" aria-live="polite" aria-label="' + esc(contextLabel) + '">' + (video ? 'Video ' + (index + 1) + ' of ' + videos.length : 'No recordings') + '</h2>' + (lessonContext ? '<p class="lesson-video-source-context">' + (V.referenceTab ? 'From study: ' : 'Supporting quiz question: ') + esc(lessonContext) + '</p>' : '') + '</header>' +
      (video && canStartPlayback ? '<div class="lesson-video-feedback"><p role="status" aria-live="polite" aria-atomic="true"></p><button type="button" class="btn sm" hidden>Retry video</button></div>' : '') +
      '<aside class="lesson-video-side" aria-label="Videos and transcript" data-watch-tool="' + watchTool + '">' + toolTabs + transcriptPanel + videoNav + '</aside>' +
      (function () {
        var videoCards = video ? cardsForVideo(d, video) : [];
        var isLastVideo = !videos.length || index >= videos.length - 1;
        var videoStudyButtons = videoCards.length
          ? '<button type="button" class="btn primary" data-act="setup" data-mode="flash" data-id="' + esc(d.id) + '" data-video-id="' + esc(video.id) + '" data-count="' + videoCards.length + '" aria-label="Flashcards for this recording, ' + plural(videoCards.length, 'card') + '">' + studyIcon('copy') + '<span>Flashcards</span></button>' +
            '<button type="button" class="btn" data-act="setup" data-mode="quiz" data-id="' + esc(d.id) + '" data-video-id="' + esc(video.id) + '" data-count="' + videoCards.length + '" aria-label="Quiz for this recording, ' + plural(videoCards.length, 'question') + '">' + studyIcon('check-square') + '<span>Quiz</span></button>'
          : (isLastVideo ? '' : '<p class="note" style="margin:var(--space-xs) 0;">Video practice questions in preparation · Lesson quiz available on the final video</p>');
        var chapterStudyButtons = isLastVideo
          ? '<button type="button" class="btn' + (videoCards.length ? ' ghost sm' : '') + '" data-act="setup" data-mode="flash" data-id="' + esc(d.id) + '" aria-label="Study Lesson ' + section + ' (' + esc(parsed.topic) + ') Flashcards, ' + d.cards.length + ' cards">Lesson Flashcards (' + d.cards.length + ')</button>' +
            '<button type="button" class="btn' + (videoCards.length ? ' ghost sm' : '') + '" data-act="setup" data-mode="quiz" data-id="' + esc(d.id) + '" aria-label="Take Lesson ' + section + ' (' + esc(parsed.topic) + ') Quiz, ' + d.cards.length + ' questions">Lesson Quiz (' + d.cards.length + ')</button>'
          : '';
        return '<div class="lesson-video-study-actions" role="group" aria-label="Study Lesson ' + section + ' (' + esc(parsed.topic) + ')">' + (videoStudyButtons ? '<div class="lesson-video-practice-group" role="group" aria-label="Practise this recording"><h2>Practise this recording</h2>' + videoStudyButtons + '</div>' : '') + (chapterStudyButtons ? '<details class="lesson-video-chapter-options"><summary>Whole lesson review</summary><div class="lesson-video-practice-group lesson-video-chapter-practice" role="group" aria-label="Whole lesson review"><h2 class="sr-only">Whole lesson review</h2>' + chapterStudyButtons + '</div></details>' : '') + '</div>';
      })() +
      '<div class="lesson-video-navigation-slot">' + videoNavigation + '</div>' +
      '</div></div>' +
    '</section>';
  };


  var PRACTICE_MODES = [
    { id: 'quiz', title: 'Quiz', icon: 'check-square', description: 'Review answers as you go.' },
    { id: 'flash', title: 'Flashcards', icon: 'copy', description: 'Recall answers at your own pace.' },
    { id: 'exam', title: 'Timed exam', icon: 'clock', description: 'Choose questions and a time limit.' },
    { id: 'challenge', title: 'Challenge', icon: 'target', description: 'A quick round of up to 10 questions.' }
  ];
  function practiceLessonLabel(d) {
    var parsed = MobileStudy.parseChapterTitle(d.title);
    var topic = parsed.sectionNum === 11 && parsed.topic === "Believers' Authority/Charisma" ? 'Authority & Charisma' : parsed.topic;
    if (hasTriumph30Books() && triumph30BookForDeck(d)) return topic || d.title;
    return parsed.sectionNum ? 'Lesson ' + parsed.sectionNum + ' · ' + topic : d.title;
  }
  // Builder drafts live in the route, never in learner progress or preferences.
  function practiceSelection() {
    var mode = PRACTICE_MODES.some(function (m) { return m.id === V.practiceMode; }) ? V.practiceMode : 'quiz';
    var meta = PRACTICE_MODES.find(function (m) { return m.id === mode; });
    var available = S.decks.filter(function (d) { return d.cards.length; });
    var selected = available.filter(function (d) { return SEL.has(d.id); });
    var allSelected = available.length > 0 && selected.length === available.length;
    V.practiceOptions = V.practiceOptions || {};
    var options = V.practiceOptions[mode] || (V.practiceOptions[mode] = { skip: false, shuffle: !!S.settings.shuffle, minutes: '30', limit: mode === 'exam' ? 20 : 0 });
    var all = allCardItems(), mixed = !!V.practiceMixed;
    var items = mixed ? all : all.filter(function (item) { return SEL.has(item.deckId); });
    var fixed = mode === 'challenge' || (mixed && mode !== 'exam');
    if (mixed && mode === 'exam') {
      var keys = new Set();
      items = dueReviewItems(all, Date.now()).concat(StudyLogic.weakSpots(all, 10)).filter(function (item) {
        var key = JSON.stringify([item.deckId, item.card.id]);
        if (keys.has(key)) return false;
        keys.add(key); return true;
      });
    } else if (fixed) {
      items = MobileStudy.selectChallengeItems(dueReviewItems(items, Date.now()), StudyLogic.weakSpots(items, 10), items, function (item) { return isMastered(item.deckId, item.card.id); }, 10);
    }
    if (!fixed && mode !== 'exam' && options.skip) items = items.filter(function (item) { return !isMastered(item.deckId, item.card.id); });
    var count = items.length;
    var choices = mode === 'exam' ? [10, 20, 30, 60].filter(function (n) { return n <= count; })
      : (count <= 10 ? (count >= 6 ? [5] : []) : [10, 20, 30, 50].filter(function (n) { return n < count; }));
    if (count && choices.indexOf(options.limit) < 0 && options.limit !== 0) options.limit = mode === 'exam' ? (choices.indexOf(20) >= 0 ? 20 : choices[0] || 0) : 0;
    var minutes = Number(options.minutes), validTime = Number.isInteger(minutes) && minutes >= 1 && minutes <= 180;
    var size = !fixed && mode !== 'flash' && options.limit ? Math.min(options.limit, count) : count;
    var label = mixed ? 'Mixed practice' : allSelected ? 'All lessons' : selected.map(practiceLessonLabel).join(', ') || 'No lessons selected';
    var coverage = mixed ? 'Mixed review' : allSelected ? 'All lessons' : plural(selected.length, 'lesson');
    var summary = coverage + ' · ' + plural(size, mode === 'flash' ? 'card' : 'question') + (mode === 'exam' ? ' · ' + (validTime ? minutes + ' min' : 'set time') : fixed ? ' · quick round' : ' · no timer');
    var hint = !count ? mixed && mode === 'exam' ? 'No due or weak questions available yet. Answer some questions first, or choose lessons.' : options.skip ? 'No unmastered cards in this selection. Change lessons or turn off Skip mastered.' : 'Choose a lesson, All lessons, or Mixed practice before starting.' : '';
    return { mode: mode, meta: meta, options: options, available: available, selected: selected, allSelected: allSelected, mixed: mixed, fixed: fixed, items: items, count: count, size: size, choices: choices, minutes: minutes, validTime: validTime, ready: count > 0 && (mode !== 'exam' || validTime), label: label, summary: summary, hint: hint };
  }
  function practiceCountOptions(p) {
    return '<option value="0"' + (!p.options.limit ? ' selected' : '') + '>All ' + p.count + '</option>' + p.choices.map(function (n) {
      return '<option value="' + n + '"' + (p.options.limit === n ? ' selected' : '') + '>' + n + '</option>';
    }).join('');
  }
  function practiceSelectedCard(d) {
    var parsed = MobileStudy.parseChapterTitle(d.title), index = S.decks.indexOf(d);
    return '<li class="builder-selected-card deck-grad-' + (((parsed.sectionNum || index + 1) - 1) % 12 + 1) + '"><span class="builder-icon">' + studyIcon('file-text') + '</span><strong>' + esc(practiceLessonLabel(d)) + '</strong><span class="builder-check">' + studyIcon('check-circle') + '<span class="sr-only">Selected</span></span></li>';
  }
  views.practice = function () {
    var p = practiceSelection();
    var saved = S.pausedSession;
    var selectedCards = '';
    var more = '';
    if (p.mixed || p.allSelected) {
      selectedCards = '<li class="builder-selected-card"><span class="builder-icon">' + studyIcon(p.mixed ? 'target' : 'list') + '</span><div><strong>' + (p.mixed ? 'Mixed practice' : 'All lessons') + '</strong><small>' + (p.mixed ? p.mode === 'exam' ? 'Due and weak questions' : 'Due, missed and new questions' : plural(p.selected.length, hasTriumph30Books() ? 'session' : 'lesson')) + '</small></div><span class="builder-check">' + studyIcon('check-circle') + '<span class="sr-only">Selected</span></span></li>';
    } else if (hasTriumph30Books()) {
      var bookStateP = triumph30BookEntries();
      var summaryItems = [], coveredIds = Object.create(null);
      bookStateP.books.forEach(function (book) {
        var availBook = book.decks.filter(function (d) { return d.cards.length; });
        var selInBook = availBook.filter(function (d) { return SEL.has(d.id); });
        if (availBook.length && selInBook.length === availBook.length) {
          availBook.forEach(function (d) { coveredIds[d.id] = true; });
          summaryItems.push('<li class="builder-selected-card deck-grad-' + (((book.lessonNum - 1) % 12) + 1) + '"><span class="builder-icon">' + studyIcon('file-text') + '</span><div><strong>' + esc(book.title) + '</strong><small>Whole book · ' + plural(selInBook.length, 'session') + '</small></div><span class="builder-check">' + studyIcon('check-circle') + '<span class="sr-only">Selected</span></span></li>');
        }
      });
      p.selected.forEach(function (d) { if (!coveredIds[d.id]) summaryItems.push(practiceSelectedCard(d)); });
      selectedCards = summaryItems.slice(0, 2).join('');
      more = summaryItems.length > 2 ? '<details class="builder-selected-more"><summary>' + (summaryItems.length - 2) + ' more selected</summary><ul class="builder-selected-list">' + summaryItems.slice(2).join('') + '</ul></details>' : '';
    } else {
      selectedCards = p.selected.slice(0, 2).map(practiceSelectedCard).join('');
      more = p.selected.length > 2 ? '<details class="builder-selected-more"><summary>' + (p.selected.length - 2) + ' more selected lessons</summary><ul class="builder-selected-list">' + p.selected.slice(2).map(practiceSelectedCard).join('') + '</ul></details>' : '';
    }
    var settings = p.fixed ? '<p class="builder-round-note">A fixed round of up to 10 ' + (p.mode === 'flash' ? 'cards' : 'questions') + ', prioritising due, missed and new material.</p>'
      : '<div class="builder-settings-grid">' + (p.mode !== 'flash' ? '<label class="field"><span>Question count</span><select id="practice-count">' + practiceCountOptions(p) + '</select></label>' : '<label class="check builder-shuffle"><input id="practice-shuffle" type="checkbox"' + (p.options.shuffle ? ' checked' : '') + '> Shuffle cards</label>') +
        (p.mode === 'exam' ? '<label class="field"><span>Time limit <span class="sr-only">in minutes</span></span><span class="builder-minutes"><input id="practice-minutes" type="number" min="1" max="180" step="1" value="' + esc(p.options.minutes) + '" aria-describedby="practice-time-error" aria-invalid="' + !p.validTime + '"><span aria-hidden="true">min</span></span></label>' : '') + '</div>' +
        (p.mode === 'exam' ? '<p class="builder-time-error" id="practice-time-error"' + (p.validTime ? ' hidden' : '') + '>Enter a whole number from 1 to 180 minutes.</p>' : '<details class="builder-more-options" id="practice-more"' + (V.practiceMore ? ' open' : '') + '><summary>More options</summary><label class="check"><input id="practice-skip" type="checkbox"' + (p.options.skip ? ' checked' : '') + '> Skip mastered ' + (p.mode === 'flash' ? 'cards' : 'questions') + '</label><p>Mastered cards are left out of this session.</p></details>');
    return '<section class="practice-selection-view practice-builder" aria-labelledby="practice-title"><header class="builder-header"><h1 id="practice-title" tabindex="-1">Practice</h1><p>Build a study session.</p></header>' +
      (saved ? '<aside class="builder-resume">' + studyIcon('file-text') + '<span>Unfinished ' + esc({ flash: 'flashcards', quiz: 'quiz', exam: 'exam' }[saved.name] || 'study') + ' · ' + esc(saved.ids && saved.ids.length === 1 && deck(saved.ids[0]) ? MobileStudy.parseChapterTitle(deck(saved.ids[0]).title).topic : 'Saved session') + '</span><button type="button" data-act="resume-study" aria-label="Resume ' + esc(sessionScopeLabel(saved)) + '">Resume</button></aside>' : '') +
      '<div class="builder-mode"><span class="builder-icon">' + studyIcon(p.meta.icon) + '</span><strong>' + p.meta.title + '</strong><button type="button" id="practice-change-mode" data-act="practice-choose-mode" aria-label="Change practice mode">Change</button></div>' +
      '<div class="builder-body"><section class="builder-coverage" aria-labelledby="practice-coverage-title"><div class="builder-section-heading"><h2 id="practice-coverage-title">Coverage</h2><button type="button" id="practice-change-lessons" data-act="practice-choose-lessons">Change lessons</button></div><p class="builder-availability">' + plural(p.count, p.mode === 'flash' ? 'card' : 'question') + ' available' + (p.options.skip && !p.fixed && p.mode !== 'exam' ? ' after skipping mastered' : '') + '</p>' +
      (selectedCards ? '<ul class="builder-selected-list" aria-label="Selected coverage">' + selectedCards + '</ul>' + more : '<div class="builder-empty"><p>' + (p.available.length ? 'Choose what you want to practise.' : 'No study cards yet. Add a deck from Journey to begin.') + '</p><button type="button" class="btn" data-act="practice-choose-lessons"' + (p.available.length ? '' : ' disabled') + '>Choose lessons</button></div>') + '</section>' +
      '<section class="builder-settings" aria-labelledby="practice-settings-title"><h2 id="practice-settings-title">Session settings</h2>' + settings + '</section></div>' +
      '<footer class="builder-footer"><p id="practice-session-summary" role="status" aria-live="polite" aria-atomic="true">' + esc(p.summary) + '</p><p class="builder-start-hint" id="practice-start-hint"' + (p.hint ? '' : ' hidden') + '>' + esc(p.hint) + '</p><button type="button" class="btn primary" data-act="practice-start" aria-describedby="practice-session-summary practice-start-hint"' + (p.ready ? '' : ' disabled') + '>Start ' + (p.mode === 'exam' ? 'exam' : p.mode === 'flash' ? 'flashcards' : p.mode) + '</button></footer></section>';
  };
  function openPracticeModeChooser() {
    var p = practiceSelection();
    openModal('<div class="scrim" data-act="close"></div><section class="sheet practice-builder-sheet" role="dialog" aria-modal="true" aria-labelledby="builder-mode-title"><header><h2 id="builder-mode-title">Choose a mode</h2><button type="button" class="btn" data-act="close">Cancel</button></header><div class="builder-mode-choices">' + PRACTICE_MODES.map(function (m) {
      return '<button type="button" class="builder-mode-choice" data-act="practice-mode" data-mode="' + m.id + '" aria-pressed="' + (p.mode === m.id) + '"><span class="builder-icon">' + studyIcon(m.icon) + '</span><span><strong>' + m.title + '</strong><small>' + m.description + '</small></span>' + (p.mode === m.id ? studyIcon('check-circle') : '') + '</button>';
    }).join('') + '</div></section>', { focusSelector: '[data-act="practice-mode"][aria-pressed="true"]' });
  }
  function openPracticeCoverage(focusSelector, preserve) {
    var previousSheet = preserve && modal.querySelector('.builder-coverage-sheet');
    var previousScroll = previousSheet ? previousSheet.scrollTop : 0;
    if (!V.practiceCoverage) V.practiceCoverage = { ids: Array.from(SEL), mixed: !!V.practiceMixed, multi: V.practiceMulti !== false };
    var draft = V.practiceCoverage, ids = draft.ids;
    var available = S.decks.filter(function (d) { return d.cards.length; });
    var every = available.length > 0 && available.every(function (d) { return ids.indexOf(d.id) >= 0; });
    var unit = V.practiceMode === 'flash' ? 'card' : 'question';
    function optionHtml(d) {
      var checked = !draft.mixed && ids.indexOf(d.id) >= 0 && (draft.multi || ids.length === 1);
      return '<label class="builder-lesson-option' + (!d.cards.length ? ' is-unavailable' : '') + '"><input type="' + (draft.multi ? 'checkbox' : 'radio') + '" name="practice-coverage" data-practice-lesson="' + esc(d.id) + '"' + (checked ? ' checked' : '') + (d.cards.length ? '' : ' disabled') + '><span><strong>' + esc(practiceLessonLabel(d)) + '</strong><small>' + (d.cards.length ? plural(d.cards.length, unit) : 'No cards yet') + '</small></span></label>';
    }
    var optionsHtml = '';
    if (hasTriumph30Books()) {
      var bookState = triumph30BookEntries();
      if (!draft.openBooks) {
        draft.openBooks = Object.create(null);
        var anySelectedBook = false;
        bookState.books.forEach(function (book) {
          var hasSel = book.deckIds.some(function (id) { return ids.indexOf(id) >= 0; });
          if (hasSel) { draft.openBooks[book.key] = true; anySelectedBook = true; }
        });
        if (!anySelectedBook && bookState.books[0]) draft.openBooks[bookState.books[0].key] = true;
      }
      optionsHtml = bookState.books.map(function (book) {
        var availIds = book.decks.filter(function (d) { return d.cards.length; }).map(function (d) { return d.id; });
        var selCount = availIds.filter(function (id) { return ids.indexOf(id) >= 0; }).length;
        var allBookSelected = availIds.length > 0 && selCount === availIds.length;
        var isOpen = !!draft.openBooks[book.key];
        return '<details class="builder-book-group" data-book="' + esc(book.key) + '"' + (isOpen ? ' open' : '') + '>' +
          '<summary>' +
            '<span><strong>Lesson ' + book.lessonNum + ' · ' + esc(book.title) + '</strong><small>' + (draft.mixed ? plural(availIds.length, 'session') : selCount + ' / ' + availIds.length + ' selected') + ' · ' + plural(book.totalCards, unit) + '</small></span>' +
          '</summary>' +
          '<div class="builder-book-body">' +
            (draft.multi && availIds.length ? '<button type="button" class="btn sm builder-book-toggle" data-act="practice-draft-book" data-id="' + esc(book.key) + '">' + (allBookSelected ? 'Deselect entire book' : 'Select entire book (' + availIds.length + ')') + '</button>' : '') +
            '<div class="builder-book-options">' + book.decks.map(optionHtml).join('') + '</div>' +
          '</div>' +
        '</details>';
      }).join('') + bookState.customEntries.map(function (entry) { return optionHtml(entry.deck); }).join('');
    } else {
      optionsHtml = S.decks.map(optionHtml).join('');
    }
    openModal('<div class="scrim" data-act="close"></div><section class="sheet practice-builder-sheet builder-coverage-sheet" role="dialog" aria-modal="true" aria-labelledby="builder-coverage-title"><header><h2 id="builder-coverage-title">Choose lessons</h2><button type="button" class="btn" data-act="close">Cancel</button></header><p>Choose one lesson, several, all, or a mixed review.</p><label class="check builder-multi"><input type="checkbox" id="practice-coverage-multi"' + (draft.multi ? ' checked' : '') + '> Select several lessons</label><div class="builder-scope-choices"><button type="button" class="btn" data-act="practice-draft-scope" data-id="all" aria-pressed="' + every + '"' + (available.length ? '' : ' disabled') + '>All lessons</button><button type="button" class="btn" data-act="practice-draft-scope" data-id="mixed" aria-pressed="' + draft.mixed + '"' + (available.length ? '' : ' disabled') + '>Mixed practice</button></div><div class="builder-lesson-options">' + optionsHtml + (S.decks.length ? '' : '<p>No study cards yet.</p>') + '</div><footer><p role="status" aria-live="polite">' + (draft.mixed ? 'Mixed practice' : every ? 'All lessons' : plural(ids.length, hasTriumph30Books() ? 'session' : 'lesson') + ' selected') + '</p><button type="button" class="btn primary" data-act="practice-use-lessons"' + (!draft.mixed && !ids.length ? ' disabled' : '') + '>Use lessons</button></footer></section>', { preserveReturnFocus: !!preserve, focusSelector: focusSelector || '#practice-coverage-multi' });
    var currentSheet = modal.querySelector('.builder-coverage-sheet');
    if (currentSheet && preserve) currentSheet.scrollTop = previousScroll;
  }
  function focusPracticeControl(id) {
    var control = document.getElementById(id);
    if (control && control.focus) control.focus({ preventScroll: true });
  }
  function openRocketPractice(mode) {
    closeRocketMenu(); SEL.clear();
    if (mode === 'exam') S.decks.forEach(function (d) { if (d.cards.length) SEL.add(d.id); });
    go({ name: 'practice', practiceMode: mode, practiceMulti: false });
    if (mode !== 'exam') { focusPracticeControl('practice-change-lessons'); openPracticeCoverage(); }
  }
  function startPracticeSession() {
    var p = practiceSelection();
    if (!p.ready) { toast(p.hint || 'Set a time limit from 1 to 180 minutes.'); return; }
    if (p.fixed) { startChallenge(p.mixed ? null : p.selected.map(function (d) { return d.id; }), p.mode === 'flash' ? 'flash' : 'quiz', p.mixed ? 'mixed-practice' : 'challenge'); return; }
    var opts = { unk: p.mode !== 'exam' && p.options.skip, limit: p.mode === 'flash' ? 0 : p.options.limit, shuf: p.mode !== 'flash' || p.options.shuffle, videoId: null, studySource: 'chapter' };
    if (p.mode === 'exam') { opts.duration = p.minutes * 60000; opts.saveBest = false; }
    begin(p.mode, p.mode === 'exam' || !opts.shuf ? p.items : shuffle(p.items), opts, p.mixed ? deckIdsFor(p.items) : p.selected.map(function (d) { return d.id; }));
  }


  views.progress = function () {
    var totalCards = S.decks.reduce(function (n, d) { return n + d.cards.length; }, 0);
    var totalKnown = S.decks.reduce(function (n, d) { return n + d.cards.filter(function (c) { return isMastered(d.id, c.id); }).length; }, 0);
    var now = Date.now();
    var dueCount = dueReviewItems(allCardItems(), now).length;
    var masterPct = totalCards ? Math.round(100 * totalKnown / totalCards) : 0;
    var streak = MobileStudy.calculateStreak(getStudyTimestamps(), now);
    var backupReminder = StudyLogic.backupReminderDue(S.backupReminder, now)
      ? '<aside class="note backup-reminder" role="status" aria-labelledby="backup-reminder-title-p"><div><b id="backup-reminder-title-p">Back up now?</b><p>Keep a copy of your decks and study progress safe.</p></div><div class="row"><button class="btn sm primary" data-act="backup">Back up now</button><button class="btn sm ghost" data-act="backup-dismiss">Dismiss</button></div></aside>'
      : '';

    function chapterProgressRow(d) {
      var p = prog(d.id);
      var mastered = d.cards.filter(function (c) { return isMastered(d.id, c.id); }).length;
      var pct = d.cards.length ? Math.round(100 * mastered / d.cards.length) : 0;
      var bestText = p.best ? 'Best ' + p.best.pct + '%' : 'Not taken';
      var parsed = MobileStudy.parseChapterTitle(d.title);
      return '<li class="progress-deck-item">' +
        '<div class="progress-deck-head">' +
          '<strong>' + esc(parsed.topic) + '</strong>' +
          '<span class="meta">' + pct + '% · ' + bestText + '</span>' +
        '</div>' +
        '<div class="deck-progress" role="progressbar" aria-label="' + esc(parsed.topic) + '" aria-valuenow="' + pct + '"><i style="width:' + pct + '%"></i></div>' +
      '</li>';
    }
    var lessonStatCount = S.decks.length;
    var deckRows = '';
    if (hasTriumph30Books()) {
      var progressBooks = triumph30BookEntries();
      lessonStatCount = progressBooks.books.length + progressBooks.customEntries.length;
      deckRows = progressBooks.books.map(function (book) {
        return '<li class="progress-deck-item progress-book-item">' +
          '<details class="progress-book-details">' +
            '<summary>' +
              '<div class="progress-deck-head">' +
                '<strong>Lesson ' + book.lessonNum + ' · ' + esc(book.title) + '</strong>' +
                '<span class="meta">' + book.pct + '% · ' + book.masteredCards + ' / ' + book.totalCards + ' cards · ' + book.masteredSessions + '/' + book.entries.length + ' sessions</span>' +
              '</div>' +
              '<div class="deck-progress" role="progressbar" aria-label="' + esc(book.title) + '" aria-valuenow="' + book.pct + '"><i style="width:' + book.pct + '%"></i></div>' +
            '</summary>' +
            '<ul class="progress-book-chapters">' + book.decks.map(chapterProgressRow).join('') + '</ul>' +
          '</details>' +
        '</li>';
      }).join('') + progressBooks.customEntries.map(function (entry) { return chapterProgressRow(entry.deck); }).join('');
    } else {
      deckRows = S.decks.map(chapterProgressRow).join('');
    }

    return '<header class="view-header">' +
      '<h1>Progress &amp; Stats</h1>' +
      '<p class="view-sub">Track your discipleship knowledge and retention</p>' +
    '</header>' +
    backupReminder +
    '<div class="statline">' +
      '<div class="stat"><b>' + lessonStatCount + '</b><span>Lessons</span></div>' +
      '<div class="stat"><b>' + totalCards + '</b><span>Cards</span></div>' +
      '<div class="stat"><b>' + masterPct + '%</b><span>Mastered</span></div>' +
      '<div class="stat stat-due"><b>' + dueCount + '</b><span>Scheduled review</span></div>' +
    '</div>' +
    (streak > 0 ? '<div class="streak-card"><span class="flame-icon">🔥</span><div><b>' + streak + ' Day Study Streak</b><p>Keep studying daily to maintain momentum.</p></div></div>' : '') +
    '<div class="progress-decks-card">' +
      '<h2 class="decks-heading">Lesson mastery</h2>' +
      '<ul class="progress-deck-list">' + deckRows + '</ul>' +
    '</div>';
  };

  views.settings = function () {
    var theme = S.settings.theme;
    var showStreak = S.settings.showStreak !== false;
    return '<section class="settings-view" aria-labelledby="settings-title"><header class="view-header">' +
      '<h1 id="settings-title">Settings</h1>' +
      '<p class="view-sub">Preferences, backups, and app information</p>' +
    '</header>' +
    (V.returnToOnboarding ? '<div class="onboarding-account-return"><button type="button" class="btn" data-act="onboarding-return">' + (S.onboarding.completed ? 'Continue to Home' : 'Back to setup') + '</button><p class="meta">An account is optional for flashcards and quizzes.</p></div>' : '') +
    accountSettingsSection() +
    '<div class="settings-group"><h2 class="settings-group-title">Bible translations</h2><p class="meta">Preview changes won’t change this default. Unavailable translations use a labelled fallback.</p>' + bibleVersionPicker(true) + '</div>' +
    '<div class="settings-group">' +
      '<h2 class="settings-group-title">Appearance</h2>' +
      '<div class="settings-row">' +
        '<div><strong>Theme</strong><p class="meta">Select light, dark, or follow system</p></div>' +
        '<div class="theme-pill-group" role="group" aria-label="Theme selection">' +
          '<button type="button" class="theme-pill' + (theme === 'auto' ? ' active' : '') + '" data-act="set-theme" data-theme="auto" aria-pressed="' + (theme === 'auto') + '">Auto</button>' +
          '<button type="button" class="theme-pill' + (theme === 'light' ? ' active' : '') + '" data-act="set-theme" data-theme="light" aria-pressed="' + (theme === 'light') + '">Light</button>' +
          '<button type="button" class="theme-pill' + (theme === 'dark' ? ' active' : '') + '" data-act="set-theme" data-theme="dark" aria-pressed="' + (theme === 'dark') + '">Dark</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="settings-group">' +
      '<h2 class="settings-group-title">Study Preferences</h2>' +
      '<div class="settings-row">' +
        '<div><strong>Study preferences</strong><p class="meta">' + esc(studyPreferenceLabel()) + '</p></div>' +
        '<button class="btn sm" data-act="retake-onboarding">Edit study preferences</button>' +
      '</div>' +
      '<div class="settings-row">' +
        '<div><strong>Daily Streak Counter</strong><p class="meta">Show flame counter in top bar</p></div>' +
        '<button class="btn sm' + (showStreak ? ' primary' : '') + '" data-act="toggle-streak" aria-label="Show daily streak: ' + (showStreak ? 'On' : 'Off') + '" aria-pressed="' + !!showStreak + '">' + (showStreak ? 'On' : 'Off') + '</button>' +
      '</div>' +
      '<div class="settings-row">' +
        '<div><strong>Shuffle Flashcards</strong><p class="meta">Randomize card order on start</p></div>' +
        '<button class="btn sm' + (S.settings.shuffle ? ' primary' : '') + '" data-act="toggle-shuffle" aria-label="Shuffle flashcards: ' + (S.settings.shuffle ? 'On' : 'Off') + '" aria-pressed="' + !!S.settings.shuffle + '">' + (S.settings.shuffle ? 'On' : 'Off') + '</button>' +
      '</div>' +
    '</div>' +
    '<div class="settings-group">' +
      '<h2 class="settings-group-title">Content</h2>' +
      '<div class="settings-row">' +
        '<div><strong>Show Draft Devotionals</strong><p class="meta">Preview devotional articles before leader review</p></div>' +
        '<button class="btn sm' + (S.settings.showDraftDevotionals ? ' primary' : '') + '" data-act="toggle-draft-devotionals" aria-label="Show draft devotionals: ' + (S.settings.showDraftDevotionals ? 'On' : 'Off') + '" aria-pressed="' + !!S.settings.showDraftDevotionals + '">' + (S.settings.showDraftDevotionals ? 'On' : 'Off') + '</button>' +
      '</div>' +
    '</div>' +
    '<div class="settings-group">' +
      '<h2 class="settings-group-title">Data &amp; Backup</h2>' +
      '<div class="settings-row">' +
        '<div><strong>Export JSON Backup</strong><p class="meta">Save all decks, history, and settings</p></div>' +
        '<button class="btn sm" data-act="backup">Back up now</button>' +
      '</div>' +
      '<div class="settings-row">' +
        '<div><strong>Restore Backup</strong><p class="meta">Import a previously saved .json backup file</p></div>' +
        '<button class="btn sm" data-act="import">Restore</button>' +
      '</div>' +
      '<div class="settings-row">' +
        '<div><strong>Export All as Text</strong><p class="meta">Download .txt format of all decks</p></div>' +
        '<button class="btn sm" data-act="exportall">Export .txt</button>' +
      '</div>' +
    '</div>' +
    '<div class="settings-group">' +
      '<h2 class="settings-group-title">About</h2>' +
      '<p class="meta">' + studyBrand + ' Quiz &amp; Study App · Offline PWA</p>' +
      '<details class="storage-details"><summary>Troubleshooting</summary><p class="meta">Storage engine: ' + esc(storageBackend) + '</p></details>' +
      '<p class="meta">Existing ESV quotations in study materials are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved. The ESV text may not be quoted in any publication made available to the public by a Creative Commons license. The ESV may not be translated into any other language. Users may not copy or download more than 500 verses of the ESV Bible or more than one half of any book of the ESV Bible. <a href="https://www.esv.org/" target="_blank" rel="noopener noreferrer">ESV.org</a></p>' +
    '</div></section>';
  };
  function bar() {
    if (!SEL.size) return '';
    var n = 0; SEL.forEach(function (id) { var d = deck(id); if (d) n += d.cards.length; });
    return '<div class="barin"><span>' + plural(SEL.size, 'deck') + ' · ' + plural(n, 'card') + '</span><div class="row"><button class="btn sm" data-act="setup" data-mode="flash" data-id="*">Flashcards</button><button class="btn primary sm" data-act="setup" data-mode="quiz" data-id="*">Quiz</button></div></div>';
  }

  function studyReferences(card, deckId) {
    var references = renderReferenceNote(card, deckId) + bibleNote(card);
    return references ? '<details class="study-references"><summary>Scripture and video references</summary>' + references + '</details>' : '';
  }

  views.flash = function (session) {
    var s = session || V;
    var it = s.cards[s.i], c = it.card, ai = LET.indexOf(c.answer), d = deck(it.deckId);
    var title = s.opts && s.opts.daily ? 'Today’s Study' : (d ? d.title : 'Flashcards');
    var parsed = MobileStudy.parseChapterTitle(title);
    var displayTitle = parsed.topic || title;
    var notes = (c.explanation ? '<p class="card-note"><strong>Explanation:</strong> ' + esc(c.explanation) + '</p>' : '') + studyReferences(c, it.deckId);
    var isLast = s.i === s.cards.length - 1;
    var savedRating = (s.marks || {})[c.id];
    var answerSummaryId = session ? 'video-flash-answer-summary' : 'flash-answer-summary';
    var cardFace = s.flipped
      ? '<div class="flip on flash-card-back" data-flip-surface="true">' +
          '<div class="inner"><div class="face back" aria-hidden="false">' +
            '<span class="card-face-top"><span class="tag">Answer · ' + c.answer + '</span><span class="face-index">' + (s.i + 1) + ' / ' + s.cards.length + '</span></span>' +
            '<span class="a" id="' + answerSummaryId + '">' + esc(c.options[ai]) + '</span>' +
            notes +
            '<details class="study-question-context"><summary>Review question</summary><p class="qs">' + esc(c.question) + '</p></details>' +
            '<button class="flip-cue flip-cue-button" data-act="flip" type="button" aria-label="Show question" aria-describedby="' + answerSummaryId + '"><span class="flip-cue-icon" aria-hidden="true">↻</span>Tap or Space to see question</button>' +
          '</div></div>' +
        '</div>'
      : '<button class="flip" data-act="flip" type="button" aria-pressed="false" aria-label="Reveal answer">' +
          '<span class="inner"><span class="face front" aria-hidden="false">' +
            '<span class="card-face-top"><span class="tag">' + esc(d ? (MobileStudy.parseChapterTitle(d.title).topic || d.title) : '') + '</span><span class="face-index">' + (s.i + 1) + ' / ' + s.cards.length + '</span></span>' +
            '<span class="q">' + esc(c.question) + '</span>' +
            '<span class="flip-cue"><span class="flip-cue-icon" aria-hidden="true">↻</span>Tap or Space to flip</span>' +
          '</span></span>' +
        '</button>';

    return '<section class="study-shell flash-session coaching-study-flow" aria-label="Flashcard study session">' +
      sessionHead(displayTitle, (s.i + 1) + ' / ' + s.cards.length, false, 'Flashcards') +
      progressBar(s.i + 1, s.cards.length) +
      '<div class="coaching-question-container">' + cardFace + '</div>' +
      (s.flipped && savedRating ? '<p class="note" role="status">Rating saved: ' + (savedRating === 'known' ? 'I know it' : 'Still learning') + '. Use Next to continue.</p>' : '') +
      (s.flipped && !savedRating ? '<div class="flash-rating row grow" role="group" aria-label="Mark your confidence">' +
        '<button class="btn btn-confidence" data-act="mark" data-v="unknown">Still learning</button>' +
        '<button class="btn primary btn-confidence" data-act="mark" data-v="known">I know it</button>' +
      '</div>' : '') +
      '<div class="study-bottom-bar"><div class="row grow nav study-navigation">' +
        '<button class="btn ghost btn-prev" data-act="prev"' + (s.i ? '' : ' disabled') + '>Previous</button>' +
        '<button class="btn primary full btn-continue" data-act="next"' + (s.flipped && !isLast ? ' aria-describedby="skip-rating-description"' : '') + '>' + (isLast ? 'Finish session' : (s.flipped ? 'Skip rating' : 'Skip card')) + '</button>' +
        (s.flipped && !isLast ? '<span class="sr-only" id="skip-rating-description">Continue without recording a rating</span>' : '') +
      '</div></div>' +
      '<p class="study-shortcuts">Use ← / → to move between cards</p>' +
    '</section>';
  };

  views.quiz = function (session) {
    var s = session || V;
    var isExam = s.name === 'exam', it = s.cards[s.i], c = it.card, picked = s.picked, done = picked !== null;
    var d = deck(it.deckId);
    var order = it.optionOrder || [0, 1, 2, 3];
    var isLast = s.i === s.cards.length - 1;
    var parsed = d ? MobileStudy.parseChapterTitle(d.title) : { topic: isExam ? 'Timed Exam' : 'Quiz' };
    var sessionTitle = isExam ? 'Timed Exam' : parsed.topic;

    var hasSeenTooltip = false;
    try { hasSeenTooltip = !!window.localStorage.getItem('cci_seen_answer_tooltip'); } catch (e) {}
    var showTooltip = !hasSeenTooltip && !done && s.i === 0;

    var opts = order.map(function (source, k) {
      var cls = 'opt';
      if (done && isExam && k === picked) cls += ' selected';
      else if (done && !isExam) {
        if (LET[source] === c.answer) cls += ' right';
        else if (k === picked) cls += ' wrong';
      }
      return '<button class="' + cls + '" data-act="pick" data-i="' + k + '" aria-label="' + LET[k] + '. ' + esc(c.options[source]) + '" aria-pressed="' + (done && k === picked) + '"' + (done ? ' disabled' : '') + '>' +
        '<span class="opt-badge" aria-hidden="true">' + LET[k] + '</span>' +
        '<span class="opt-text">' + esc(c.options[source]) + '</span>' +
        (done && !isExam && (cls.indexOf(' right') >= 0 || cls.indexOf(' wrong') >= 0) ? '<span class="opt-result-icon" aria-hidden="true">' + (cls.indexOf(' right') >= 0 ? '✓' : '✕') + '</span>' : '') +
      '</button>';
    }).join('');

    var feedback = '';
    if (done) {
      var answerAt = order.indexOf(LET.indexOf(c.answer));
      if (isExam) {
        feedback = '<aside class="quiz-answer-feedback exam-sheet" aria-label="Answer recorded">' +
          '<p class="exam-progress-note">Answer recorded for review after submission.</p>' +
        '</aside>' + '<button class="btn primary btn-continue quiz-next-action" data-act="next">' + (isLast ? 'Submit exam' : 'Next question') + '</button>';
      } else {
        var ok = picked === answerAt;
        feedback = '<aside class="quiz-answer-feedback ' + (ok ? 'sheet-correct' : 'sheet-incorrect') + '" aria-label="Answer feedback">' +
            '<div class="feedback-panel ' + (ok ? 'is-correct' : 'is-incorrect') + '">' +
              '<div class="feedback-header">' +
                '<span class="feedback-mark-icon" aria-hidden="true">' + studyIcon(ok ? 'check-circle' : 'x-circle') + '</span>' +
                '<p class="fb ' + (ok ? 'ok' : 'bad') + '" role="status"><span class="sr-only">' + (ok ? 'Correct. ' : 'Not quite. ') + '</span>Answer feedback</p>' +
              '</div>' +
              (!ok ? '<p class="feedback-answer"><span class="feedback-answer-letter" aria-label="Correct option ' + LET[answerAt] + '">' + LET[answerAt] + '</span><span>' + esc(c.options[order[answerAt]]) + '</span></p>' : '') +
              (c.explanation ? '<p class="card-note"><strong>Explanation:</strong> ' + esc(c.explanation) + '</p>' : '') +
              studyReferences(c, it.deckId) +
            '</div>' +
        '</aside>' + '<button class="btn primary btn-continue quiz-next-action" data-act="next">' + (isLast ? 'See results' : 'Next question') + '</button>';
      }
    }

    var title = isExam ? 'Exam' : 'Quiz';
    var status = isExam
      ? '<span id="exam-clock" role="timer" aria-label="Time remaining ' + formatClock(s.remaining) + '">' + formatClock(s.remaining) + '</span>'
      : '<span class="score-inline" aria-label="Question ' + (s.i + 1) + ' of ' + s.cards.length + '">' + (s.i + 1) + '<span aria-hidden="true"> / </span><span class="sr-only">of</span>' + s.cards.length + '</span>';

    return '<section class="study-shell ' + (isExam ? 'exam-session' : 'quiz-session') + ' coaching-study-flow" aria-label="' + (isExam ? 'Timed exam' : 'Quiz') + '">' +
      sessionHead(sessionTitle, status, isExam, isExam ? 'Timed exam' : 'Quiz') +
      progressBar(s.i + (done ? 1 : 0), s.cards.length) +
      '<div class="quiz-question-layout' + (feedback ? ' has-feedback' : '') + '">' +
        '<article class="question-panel coaching-question-panel">' +
          '<div class="question-meta-row">' +
            '<span class="count">Question ' + (s.i + 1) + ' of ' + s.cards.length + '</span>' +
            (showTooltip ? '<div class="coaching-first-tooltip" role="tooltip"><span class="tooltip-dot" aria-hidden="true"></span>Tap an answer to check it</div>' : '') +
          '</div>' +
          '<h2 class="qtext coaching-question-text" id="question-prompt" tabindex="-1">' + esc(c.question) + '</h2>' +
          '<div class="opts coaching-opts-group" role="group" aria-labelledby="question-prompt">' + opts + '</div>' +
        '</article>' +
        feedback +
      '</div>' +
      '<p class="study-shortcuts">Choose A–D or 1–4' + (done ? '' : ' · Enter a selection to continue') + '</p>' +
    '</section>';
  };

  views.results = function (session) {
    var R = session || V;
    var durationMs = (R.finishedAt || Date.now()) - (R.startedAt || (Date.now() - 60000));
    var minutes = Math.max(1, Math.round(durationMs / 60000));
    var cardsMastered = 0;
    (R.all || R.cards || []).forEach(function (it) {
      if (isMastered(it.deckId, it.card.id)) cardsMastered++;
    });

    var feedback = MobileStudy.formatCompletionFeedback({
      kind: R.kind,
      score: R.score,
      total: R.total,
      minutes: minutes,
      cardsMastered: cardsMastered
    });
    var completionArt = '<div class="completion-landscape" aria-hidden="true">' +
      '<svg viewBox="0 0 1440 400" preserveAspectRatio="none" focusable="false">' +
        '<circle cx="720" cy="148" r="82" fill="#FFE9A7"/>' +
        '<ellipse class="completion-mobile-sun" cx="720" cy="120" rx="236" ry="64" fill="#FFE9A7"/>' +
        '<path d="M0 216c177-66 337-48 510 7s355 65 535-6 278-91 395-41v139H0z" fill="#D83B50"/>' +
        '<path d="M0 302c198-55 374-26 562 26s372 45 548-1 250-66 330-42v115H0z" fill="#3928B9"/>' +
        '</svg>' +
      '</div>';

    if (R.kind === 'exam') {
      var examPct = feedback.pct;
      var examRows = R.review.map(function (entry, index) {
        var card = entry.item.card;
        var selected = entry.selected ? '<p class="answer-review-line selected-answer"><span class="answer-label">Your answer</span><span class="answer-copy"><b>' + entry.selected + '</b> ' + esc(card.options[LET.indexOf(entry.selected)]) + '</span></p>' : '<p class="answer-review-line unanswered"><span class="answer-label">Your answer</span><span class="answer-copy">Unanswered</span></p>';
        var status = entry.ok ? 'Correct' : (entry.selected ? 'Incorrect' : 'Not answered');
        return '<li class="exam-review-item ' + (entry.ok ? 'review-correct' : 'review-missed') + '">' +
          '<div class="review-item-head">' +
            '<h3>Question ' + (index + 1) + ': ' + esc(card.question) + '</h3>' +
            '<span class="review-status ' + (entry.ok ? 'is-correct' : 'is-incorrect') + '">' + status + '</span>' +
          '</div>' +
          selected +
          '<p class="answer-review-line correct-answer"><span class="answer-label">Correct answer</span><span class="answer-copy"><b>' + card.answer + '</b> ' + esc(card.options[LET.indexOf(card.answer)]) + '</span></p>' +
          (card.explanation ? '<p class="card-note"><strong>Explanation:</strong> ' + esc(card.explanation) + '</p>' : '') +
          renderReferenceNote(card, entry.item ? entry.item.deckId : '') +
          bibleNote(card) +
        '</li>';
      }).join('');

      return '<section class="study-shell results-shell exam-results coaching-completion-screen" aria-label="Exam results">' +
        '<header class="top results-header">' +
          '<button class="study-close-btn" data-act="home" aria-label="Return home">' +
            '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
          '</button>' +
          '<h1>' + esc(feedback.title) + '</h1>' +
          '<span class="meta">' + examPct + '%</span>' +
        '</header>' +
        '<div class="exam-summary-return"><h1>Exam results</h1><button type="button" class="btn primary" data-act="home">Back to study</button></div>' +
        '<div class="coaching-completion-hero">' +
          '<div class="completion-hero-card">' +
            completionArt +
            '<div class="completion-score-badge">' + examPct + '%</div>' +
            '<h2 class="completion-hero-title">' + esc(feedback.title) + '</h2>' +
            '<h2 class="completion-desktop-title">Well done!</h2>' +
            '<p class="completion-hero-message"><span class="completion-desktop-copy">Every session counts. See you tomorrow.</span><span class="completion-mobile-copy">' + esc(feedback.message) + '</span>' + (R.expired ? ' <span class="expired-tag">(Time expired)</span>' : '') + '</p>' +
            '<div class="completion-stats-row">' +
              '<div class="stat-pill"><b>' + R.score + ' / ' + R.total + '</b><span>Score</span></div>' +
              '<div class="stat-pill"><b>' + minutes + '</b><span>Minutes</span></div>' +
              '<div class="stat-pill"><b>' + cardsMastered + '</b><span>Mastered</span></div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<section class="exam-review" aria-labelledby="exam-review-title">' +
          '<div class="review-heading">' +
            '<div><p class="eyebrow">Learn from the attempt</p><h2 id="exam-review-title">Answer review</h2></div>' +
            '<span class="meta">' + plural(R.review.length, 'question') + '</span>' +
          '</div>' +
          '<ol>' + examRows + '</ol>' +
        '</section>' +
        '<div class="completion-actions-bar">' +
          (R.returnToVideo ? '<button class="btn ' + (V.videoStudy ? 'primary ' : '') + 'full video-study-return-btn" data-act="results-return-video">Return to video</button>' : '') +
          '<button class="btn primary full btn-continue" data-act="home">Back to study</button>' +
        '</div>' +
      '</section>';
    }

    var miss = R.kind === 'quiz' ? R.missed : R.learning;
    return '<section class="study-shell results-shell coaching-completion-screen" aria-label="' + (R.kind === 'quiz' ? 'Quiz results' : 'Flashcard session results') + '">' +
      '<header class="top results-header">' +
        '<button class="study-close-btn" data-act="results-continue" aria-label="Return home">' +
          '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
        '</button>' +
        '<h1>' + esc(feedback.title) + '</h1>' +
        '<span class="meta">' + (R.kind === 'quiz' ? feedback.pct + '%' : R.known + ' known') + '</span>' +
      '</header>' +
      '<div class="coaching-completion-hero">' +
        '<div class="completion-hero-card">' +
          completionArt +
          '<div class="completion-score-badge">' + (R.kind === 'quiz' ? feedback.pct + '%' : '✓') + '</div>' +
          '<h2 class="completion-hero-title">' + esc(feedback.title) + '</h2>' +
          '<h2 class="completion-desktop-title">Well done!</h2>' +
          '<p class="completion-hero-message"><span class="completion-desktop-copy">Every session counts. See you tomorrow.</span><span class="completion-mobile-copy">' + esc(feedback.message) + '</span></p>' +
          '<div class="completion-stats-row">' +
            (R.kind === 'quiz' ? '<div class="stat-pill"><b>' + R.score + ' / ' + R.total + '</b><span>Score</span></div>' : '<div class="stat-pill"><b>' + R.known + '</b><span>Known</span></div>') +
            '<div class="stat-pill"><b>' + minutes + '</b><span>Minutes</span></div>' +
            '<div class="stat-pill"><b>' + cardsMastered + '</b><span>Mastered</span></div>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="result-actions completion-actions-bar">' +
        (miss.length ? '<button class="btn primary full" data-act="review">Review ' + plural(miss.length, R.kind === 'quiz' ? 'missed question' : 'card') + '</button>' : '<p class="note result-note">' + (R.kind === 'quiz' ? 'No missed questions. Outstanding work!' : 'Nothing left marked as still learning.') + '</p>') +
        (R.returnToVideo ? '<button class="btn ' + (miss.length ? '' : 'primary ') + 'full video-study-return-btn" data-act="results-return-video">Return to video</button>' : '') +
        '<button class="btn full" data-act="again">' + (R.kind === 'quiz' ? 'Retake quiz' : 'Study again') + '</button>' +
        (!V.videoStudy ? '<button class="btn full ghost btn-continue" data-act="results-continue">' + (R.isFirstSessionToday && S.settings.showStreak !== false ? 'Continue' : 'Back to study') + '</button>' : '') +
      '</div>' +
    '</section>';
  };

  views.devotional = function () {
    var dev = DEVOTIONALS.filter(function (d) { return d.id === V.id; })[0];
    if (!dev) return '<div class="empty"><h2>Devotional not found</h2><button class="btn primary sm" data-act="close-devotional">Back to Home</button></div>';
    var isRead = !!(S.devotions && S.devotions.read && S.devotions.read[dev.id]);
    var isSaved = !!(S.devotions && S.devotions.saved && S.devotions.saved[dev.id]);
    var expanded = !!V.expanded;
    var gradClass = dev.gradient || 'deck-grad-1';
    var bodyParagraphs = dev.body || [];
    var visibleParagraphs = expanded ? bodyParagraphs : bodyParagraphs.slice(0, 1);
    var moreDevotionals = MobileStudy.filterDevotionals(DEVOTIONALS, S.settings.showDraftDevotionals)
      .filter(function (item) { return item.id !== dev.id; })
      .slice(0, 3);

    var shareIcon = '<svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>';
    var bookmarkIcon = isSaved
      ? '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>'
      : '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';
    var mobileActionButtons = '<div class="devotional-mobile-actions">' +
      '<button class="devotional-rail-action" data-act="devotion-share" data-id="' + dev.id + '">' + shareIcon + '<span>Share</span></button>' +
      '<button class="devotional-rail-action' + (isSaved ? ' active' : '') + '" data-act="devotion-toggle-save" data-id="' + dev.id + '">' + bookmarkIcon + '<span>' + (isSaved ? 'Saved' : 'Save') + '</span></button>' +
    '</div>';

    return '<article class="devotional-view-shell" aria-labelledby="devotional-title">' +
      '<header class="devotional-header ' + gradClass + '">' +
        '<div class="devotional-nav-row">' +
          '<button class="devotional-back-btn" data-act="close-devotional" aria-label="Go back to Home"><span class="devotional-back-mobile">‹ Home</span><span class="devotional-back-desktop" aria-hidden="true">←</span></button>' +
        '</div>' +
        '<svg class="devotional-banner-art" viewBox="0 0 1200 250" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
          '<circle cx="900" cy="76" r="46" fill="#F5D17B"/>' +
          '<path d="M0 158c160-42 300-36 458 8 166 47 314 51 450-8s206-75 292-42v134H0z" fill="#4A2AB9"/>' +
          '<path d="M0 198c174-48 304-26 463 14 186 47 341 42 493-7 111-36 178-43 244-22v67H0z" fill="#302078"/>' +
        '</svg>' +
      '</header>' +
      mobileActionButtons +
      '<div class="devotional-reader-layout">' +
        '<div class="devotional-content-body">' +
          '<header class="devotional-reader-heading">' +
            '<h1 id="devotional-title" class="devotional-title">' + esc(dev.title) + '</h1>' +
            '<p class="devotional-sub">' + esc(dev.subtitle) + '</p>' +
            '<span class="devotional-reader-meta">' + esc(dev.scripture) + ' · ' + dev.readMinutes + ' min read</span>' +
          '</header>' +
          '<section class="devotional-reading-card" aria-label="Devotional reading">' +
            (dev.scriptureText ? '<blockquote class="devotional-scripture-quote" id="devotional-scripture"><a class="devotional-scripture-link" href="#devotional-scripture-text">' + esc(dev.scripture) + '</a><p id="devotional-scripture-text">' + esc(dev.scriptureText) + '</p></blockquote>' : '') +
            '<div class="devotional-paragraphs">' +
              visibleParagraphs.map(function (p) { return '<p class="devotional-p">' + esc(p) + '</p>'; }).join('') +
            '</div>' +
            (bodyParagraphs.length > 1 ? '<button class="devotional-more-btn" data-act="toggle-devotion-expand" aria-expanded="' + (expanded ? 'true' : 'false') + '">' + (expanded ? 'Less ↑' : 'Read more ↓') + '</button>' : '') +
          '</section>' +
          '<div class="devotional-callout reflection-box">' +
            '<div class="callout-head"><span class="callout-icon" aria-hidden="true">💭</span><h2 class="callout-title">Reflection</h2></div>' +
            '<p class="callout-text">' + esc(dev.reflection) + '</p>' +
          '</div>' +
          '<div class="devotional-callout step-box">' +
            '<div class="callout-head"><span class="callout-icon" aria-hidden="true">👣</span><h2 class="callout-title">Today’s Step</h2></div>' +
            '<p class="callout-text">' + esc(dev.step) + '</p>' +
            (isRead
              ? '<button class="btn primary full btn-continue desktop-step-action" data-act="devotion-study-lesson" data-id="' + dev.lessonId + '">Study this lesson →</button>'
              : '<button class="btn primary full btn-continue desktop-step-action" data-act="devotion-mark-read" data-id="' + dev.id + '">Done! What’s next?</button>') +
          '</div>' +
          '<div class="devotional-footer-bar">' +
            (isRead
              ? '<button class="btn primary full btn-continue" data-act="devotion-study-lesson" data-id="' + dev.lessonId + '">Study this lesson →</button>'
              : '<button class="btn primary full btn-continue" data-act="devotion-mark-read" data-id="' + dev.id + '">Mark as read</button>') +
          '</div>' +
        '</div>' +
        '<aside class="devotional-reader-rail" aria-label="Devotional actions and more">' +
          '<div class="devotional-rail-actions">' +
            '<button class="devotional-rail-action" data-act="devotion-share" data-id="' + dev.id + '">' + shareIcon + '<span>Share</span></button>' +
            '<button class="devotional-rail-action' + (isSaved ? ' active' : '') + '" data-act="devotion-toggle-save" data-id="' + dev.id + '">' + bookmarkIcon + '<span>' + (isSaved ? 'Saved' : 'Save') + '</span></button>' +
          '</div>' +
          (isRead
            ? '<button class="btn primary full devotional-mark-read" data-act="devotion-study-lesson" data-id="' + dev.lessonId + '">Open lesson</button>'
            : '<button class="btn primary full devotional-mark-read" data-act="devotion-mark-read" data-id="' + dev.id + '">Mark as read</button>') +
          '<section class="devotional-more-card" aria-labelledby="more-devotionals-title">' +
            '<h2 id="more-devotionals-title">More devotionals</h2>' +
            (moreDevotionals.length
              ? '<div class="devotional-more-list">' + moreDevotionals.map(function (item) {
                  return '<button class="devotional-more-item ' + esc(item.gradient || 'deck-grad-1') + '" data-act="open-devotional" data-id="' + esc(item.id) + '">' +
                    '<span>' + esc(item.title) + '</span><span class="devotional-more-readtime">' + esc(item.readMinutes) + ' min</span>' +
                  '</button>';
                }).join('') + '</div>'
              : '<p class="devotional-more-empty">More stories will be available here.</p>') +
            '<button class="devotional-view-all" data-act="nav-tab" data-tab="home">View all devotionals</button>' +
          '</section>' +
      '</aside>' +
      '</div>' +
    '</article>';
  };

  function closeLessonPicker() {
    var destination = V.from || 'home';
    go({ name: destination });
    if (destination === 'home') {
      var opener = Array.from(app.querySelectorAll('[data-act="toggle-rocket"]')).find(function (button) { return button.getClientRects().length; });
      if (opener) opener.focus({ preventScroll: true });
    }
  }

  function pickerSelection() {
    var available = S.decks.filter(function (d) { return d.cards.length > 0; });
    var selected = available.filter(function (d) { return SEL.has(d.id); });
    var all = allCardItems();
    var mixed = V.pickerMixed === true;
    var mixedItems = mixed ? MobileStudy.selectChallengeItems(dueReviewItems(all, Date.now()), StudyLogic.weakSpots(all, 10), all, function (item) { return isMastered(item.deckId, item.card.id); }, 10) : [];
    var count = mixed ? mixedItems.length : selected.reduce(function (sum, d) { return sum + d.cards.length; }, 0);
    var allSelected = available.length > 0 && available.every(function (d) { return SEL.has(d.id); });
    var labels = selected.map(function (d) {
      var parsed = MobileStudy.parseChapterTitle(d.title);
      var topic = parsed.sectionNum === 11 && parsed.topic === "Believers' Authority/Charisma" ? 'Authority & Charisma' : parsed.topic;
      return parsed.sectionNum ? 'Lesson ' + parsed.sectionNum + ' · ' + topic : d.title;
    });
    return { available: available, selected: selected, count: count, allSelected: allSelected, ready: count > 0,
      label: mixed ? 'Mixed review' : allSelected ? 'All lessons' : labels.length ? labels.join(', ') : 'No lessons selected' };
  }

  views.picker = function () {
    var mode = V.mode === 'quiz' ? 'quiz' : 'flash';
    var isQuiz = mode === 'quiz';
    var modeTitle = isQuiz ? 'Quiz' : 'Flashcards';
    var multi = V.pickerMulti === true;
    var mixed = V.pickerMixed === true;
    var formattedDecks = MobileStudy.formatPickerDecks(S.decks, function (deckId, cardId) {
      return isMastered(deckId, cardId);
    });

    var totalCards = formattedDecks.reduce(function (sum, d) { return sum + d.totalCards; }, 0);
    var selection = pickerSelection();
    var unit = isQuiz ? 'questions' : 'cards';

    var tilesHtml = formattedDecks.map(function (d) {
      var selected = SEL.has(d.id);
      var parsed = MobileStudy.parseChapterTitle(d.title);
      var topic = parsed.sectionNum === 11 && d.topic === "Believers' Authority/Charisma" ? 'Authority & Charisma' : parsed.sectionNum ? d.topic : d.title;
      var label = parsed.sectionNum ? 'Lesson ' + d.sectionNum + ', ' + topic : 'Custom deck, ' + topic;
      return '<button type="button" class="picker-tile picker-selectable ' + d.gradientClass + (selected ? ' is-selected' : '') + '" data-act="picker-cover" data-id="' + esc(d.id) + '" aria-pressed="' + selected + '" aria-label="' + esc(label) + ', ' + d.totalCards + ' ' + unit + ', ' + d.pct + '% mastered"' + (d.totalCards ? '' : ' disabled') + '>' +
        '<span class="picker-tile-top"><span class="picker-card-icon">' + studyIcon('file-text') + '</span><span class="picker-lesson-number">' + (parsed.sectionNum ? 'Lesson ' + d.sectionNum : 'Custom deck') + '</span></span>' +
        '<h2 class="picker-tile-title">' + esc(topic) + '</h2>' +
        '<span class="picker-tile-bottom"><span class="picker-tile-count">' + (d.totalCards ? plural(d.totalCards, isQuiz ? 'question' : 'card') : 'No cards yet') + '</span><span class="picker-tile-pct">' + d.pct + '% mastered</span></span>' +
        (selected ? '<span class="picker-selected-mark" aria-hidden="true">' + studyIcon('check-circle') + '</span>' : '') +
      '</button>';
    }).join('');

    var allSelected = selection.allSelected;
    var allTile = '<button type="button" class="picker-tile picker-tile-all picker-selectable' + (allSelected ? ' is-selected' : '') + '" data-act="picker-cover" data-id="__all__" aria-pressed="' + allSelected + '" aria-label="All lessons, ' + totalCards + ' ' + unit + '"' + (totalCards ? '' : ' disabled') + '>' +
      '<span class="picker-tile-top"><span class="picker-card-icon">' + studyIcon('list') + '</span></span><h2 class="picker-tile-title">All lessons</h2><span class="picker-tile-count">' + plural(totalCards, isQuiz ? 'question' : 'card') + '</span>' +
      (allSelected ? '<span class="picker-selected-mark" aria-hidden="true">' + studyIcon('check-circle') + '</span>' : '') + '</button>';
    var summary = mixed ? 'Fixed mixed round · ' + plural(selection.count, isQuiz ? 'question' : 'card') : selection.ready ? plural(selection.selected.length, 'lesson') + ' selected · ' + plural(selection.count, isQuiz ? 'question' : 'card') : 'Choose a lesson to continue';

    return '<div class="picker-view-shell" role="region" aria-label="' + esc(modeTitle) + '">' +
      '<header class="picker-header">' +
        '<button class="picker-close-btn" data-act="close-picker" aria-label="Close lesson picker">' +
          '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
        '</button>' +
        '<div class="picker-title-wrap">' +
          '<h1 id="picker-title" tabindex="-1">' + esc(modeTitle) + '</h1><p class="picker-subtitle">Choose what to cover, then set up your session.</p>' +
        '</div>' +
      '</header>' +
      '<div class="picker-choice-heading"><h2>Choose lessons</h2><button type="button" class="picker-multi-toggle' + (multi ? ' is-on' : '') + '" data-act="picker-multi" aria-label="Select several lessons" aria-pressed="' + multi + '" aria-describedby="picker-selection-help"><span>Select several</span><i aria-hidden="true"></i></button></div>' +
      '<p id="picker-selection-help" class="picker-selection-help">' + (multi ? 'Choose any number of lessons. All lessons and Mixed review are also available.' : 'Choose one lesson, All lessons or Mixed review.') + '</p>' +
      '<div class="picker-body">' +
        '<div class="picker-specials" role="group" aria-label="Whole-library choices">' +
          allTile +
          '<button type="button" class="picker-tile picker-tile-mixed picker-selectable' + (mixed ? ' is-selected' : '') + '" data-act="picker-cover" data-id="__mixed__" aria-pressed="' + mixed + '"' + (totalCards ? '' : ' disabled') + '><span class="picker-tile-top"><span class="picker-card-icon">' + studyIcon('target') + '</span></span><h2 class="picker-tile-title">Mixed review</h2><span class="picker-tile-count">Due, weak and new ' + unit + '</span>' + (mixed ? '<span class="picker-selected-mark" aria-hidden="true">' + studyIcon('check-circle') + '</span>' : '') + '</button>' +
        '</div><div class="picker-grid" role="group" aria-label="Lessons to cover">' + tilesHtml + '</div>' +
        (!formattedDecks.length ? '<div class="picker-empty"><h2>No study cards yet</h2><p>Add or import a deck in Journey to get started.</p><button type="button" class="btn" data-act="nav-tab" data-tab="journey">Open Journey</button></div>' : '') +
      '</div>' +
      '<footer class="picker-selection-footer"><div class="picker-summary" role="status" aria-live="polite" aria-atomic="true"><strong title="' + esc(selection.label) + '">' + esc(selection.label) + '</strong><span>' + esc(summary) + '</span></div>' +
        '<button type="button" class="btn primary picker-start-button" data-act="picker-start" data-mode="' + mode + '"' + (selection.ready ? '' : ' disabled') + '>' + (mixed ? 'Start mixed review' : 'Continue') + '</button>' +
      '</footer>' +
    '</div>';
  };

  function shareDevotional(dev) {
    var text = dev.title + ' — ' + dev.subtitle + '\n\n"' + (dev.scriptureText || dev.scripture) + '"\n\nRead more in the CCI Discipleship App.';
    if (window.CciNative && window.CciNative.isNative) {
      window.CciNative.shareFile(slug(dev.title) + '.txt', text).catch(function () { toast('Could not share.'); });
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.share) {
      navigator.share({ title: dev.title, text: text }).catch(function () {});
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('Copied article summary to clipboard.'); }).catch(function () { toast('Sharing not available.'); });
      return;
    }
    toast('Sharing not available on this device.');
  }

  views.streak = function () {
    var now = Date.now();
    var streak = MobileStudy.calculateStreak(getStudyTimestamps(), now);
    if (streak < 1) streak = 1;

    var title = streak === 1 ? "You're showing up!" : (streak + ' Days in a Row!');
    var subtitle = streak === 1
      ? "Day 1 of your study habit. Small, faithful steps build enduring spiritual depth."
      : (streak + ' consecutive days of study. Steady growth in faith and understanding.');

    var dayNames = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
    var todayDay = 0;
    if (typeof Date === 'function') {
      try {
        var today = new Date(now);
        todayDay = (today.getDay() + 6) % 7;
      } catch (e) {}
    } else {
      var daysSinceEpoch = Math.floor(now / 86400000);
      todayDay = (daysSinceEpoch + 3) % 7;
    }
    var weekDots = dayNames.map(function (dName, idx) {
      var isCurrent = idx === todayDay;
      var isPast = idx < todayDay;
      var isStudied = isCurrent || (isPast && (todayDay - idx < streak));
      var cls = 'streak-day-dot';
      if (isCurrent) cls += ' current';
      if (isStudied) cls += ' done';
      return '<div class="' + cls + '"><span class="streak-day-name">' + dName + '</span><span class="streak-day-mark">' + (isStudied ? '✓' : '·') + '</span></div>';
    }).join('');

    return '<div class="streak-screen-container" aria-labelledby="streak-title">' +
      '<div class="streak-hero-card">' +
        '<div class="streak-flame-hero" aria-hidden="true">' +
          '<div class="streak-flame-circle"><span class="flame-emoji">🔥</span></div>' +
        '</div>' +
        '<div class="streak-number">' + streak + '</div>' +
        '<h1 id="streak-title" class="streak-title">' + esc(title) + '</h1>' +
        '<p class="streak-subtitle">' + esc(subtitle) + '</p>' +
        '<div class="streak-week-row" aria-label="Study days this week">' + weekDots + '</div>' +
      '</div>' +
      '<div class="streak-gentle-card">' +
        '<div class="streak-gentle-title">Daily Grace</div>' +
        '<p class="streak-gentle-text">No guilt, no pressure. If life gets busy, your progress and learning will be right here waiting for you.</p>' +
      '</div>' +
      '<div class="streak-bottom-bar">' +
        '<button class="btn primary full btn-continue" data-act="close-streak">Continue</button>' +
        '<div class="streak-opt-out-hint">Streaks are optional · Toggle in Settings anytime</div>' +
      '</div>' +
    '</div>';
  };

  // Quick start uses the same public practice cards and protected-video catalogue.
  // Drafts live in the current profile's study state, never a shared browser key.
  function quickStartSelection(answers) {
    answers = answers || {};
    var lessons = S.decks || [];
    var chosen = lessons.find(function (d) { return d.id === answers.startingLessonId; });
    if (!chosen && !answers.startingLessonId) {
      var legacyTopic = (S.onboarding || {}).startingTopic || 'soteriology';
      var keyword = { christology: 'christology', conduct: 'conduct', bible: 'bible' }[legacyTopic] || 'soteriology';
      chosen = lessons.find(function (d) { return d.title.toLowerCase().indexOf(keyword) >= 0 && d.cards.length; });
    }
    if (!chosen) chosen = lessons.find(function (d) { return d.cards.length; }) || lessons[0] || null;
    var video = chosen ? lessonVideosForDeck(chosen.id)[0] : null;
    var scoped = video ? cardsForVideo(chosen, video) : [];
    // If a recording has no mapped practice, explicitly offer whole-lesson cards.
    if (!scoped.length) { video = null; scoped = chosen ? chosen.cards : []; }
    var wanted = Number.isInteger(answers.sessionSize) && answers.sessionSize > 0 ? Math.min(answers.sessionSize, 50) : 5;
    var count = Math.min(wanted, scoped.length);
    var sizes = [5, 10, 20].filter(function (n) { return n <= scoped.length; });
    if (count && sizes.indexOf(count) < 0) sizes.push(count);
    sizes.sort(function (a, b) { return a - b; });
    return { deck: chosen, video: video, cards: scoped.slice(0, count).map(function (c) { return { deckId: chosen.id, card: c }; }),
      count: count, sizes: sizes, available: scoped.length,
      topic: chosen ? MobileStudy.parseChapterTitle(chosen.title).topic : 'Study materials unavailable' };
  }
  function onboardingView(editing) {
    var draft = S.onboardingDraft;
    var useDraft = draft && draft.editing === !!editing;
    var prefs = S.onboarding || MobileStudy.defaultOnboarding(false);
    return { name: 'onboarding', editing: !!editing, step: editing ? 1 : (useDraft ? draft.step : 0),
      answers: { startingLessonId: useDraft ? draft.startingLessonId : prefs.startingLessonId,
        sessionSize: useDraft ? draft.sessionSize : (prefs.sessionSize || prefs.dailyMinutes || 5) } };
  }
  function saveOnboardingDraft(accountReturn) {
    if (V.name !== 'onboarding' || requestedStorageOwnerId !== activeStorageOwnerId) return;
    var selection = quickStartSelection(V.answers);
    S.onboardingDraft = { step: V.step === 1 ? 1 : 0, editing: !!V.editing, accountReturn: !!accountReturn,
      startingLessonId: selection.deck ? selection.deck.id : null, sessionSize: (V.answers || {}).sessionSize || 5 };
    save(true);
  }
  function studyPreferenceLabel() {
    var prefs = S.onboarding || MobileStudy.defaultOnboarding(false);
    var selection = quickStartSelection(prefs);
    return (prefs.sessionSize || prefs.dailyMinutes || 5) + ' cards per session · ' + selection.topic;
  }
  views.onboarding = function () {
    var editing = !!V.editing, optional = editing || V.step > 0;
    var answers = V.answers || onboardingView(editing).answers;
    var selected = quickStartSelection(answers);
    var topic = selected.topic;
    var title = selected.video ? recordingTitle(selected.video.title) : topic;
    var primary = editing ? 'Save changes' : 'Start ' + plural(selected.count, 'card');
    var unavailable = !selected.count;
    var header = '<header class="quick-start-header">' +
      (optional ? '<button type="button" class="quick-start-back" data-act="' + (editing ? 'onboarding-cancel' : 'onboarding-back') + '">' + studyIcon('chevron-left') + 'Back</button>' : '') +
      '<strong>' + studyBrand + '</strong>' +
      (!standaloneEdition && !optional && !accountStatus.user ? '<button type="button" class="quick-start-link" data-act="onboarding-signin">Sign in</button>' : '') + '</header>';
    var empty = unavailable ? '<div class="quick-start-empty" role="status"><p>Study materials are not available yet. Connect to the internet and try loading them again.</p><button type="button" class="btn" data-act="onboarding-retry">Retry loading</button></div>' : '';
    var action = '<button type="button" class="btn primary quick-start-primary" data-act="' + (editing ? 'onboarding-save' : 'onboarding-start') + '"' + (unavailable ? ' disabled' : '') + '>' + primary + '</button>';
    if (!optional) {
      return '<section class="onboarding-screen quick-start restored-onboarding" aria-labelledby="onboarding-title">' + header +
        '<div class="quick-start-intro welcome-intro"><span class="splash-icon-wrapper onboarding-welcome-art-wrap"><img class="onboarding-welcome-art" src="icons/onboarding-welcome.svg" width="90" height="90" alt="" aria-hidden="true"></span><h1 id="onboarding-title" tabindex="-1">Welcome to Your Journey</h1><p>A little study. A deeper foundation.<br>Begin with flashcards and quizzes.</p></div>' +
        '<div class="quick-start-context"><span class="onboarding-feature-symbol" aria-hidden="true">' + studyIcon('copy') + '</span><div><p class="quick-start-eyebrow">Your first study</p><h2>' + esc(title) + '</h2><p>' + esc(topic) + ' · ' + plural(selected.count, 'card') + '</p></div></div>' +
        empty + '<div class="quick-start-actions">' + action +
        '<button type="button" class="quick-start-link quick-start-customize" data-act="onboarding-customize">' + studyIcon('target') + '<span>Choose lesson and session size</span></button>' +
        '<button type="button" class="quick-start-link" data-act="onboarding-browse">Browse lessons</button></div>' +
        (podcast ? '<p class="meta">Study Apostle Stephanie Ike Okafor’s 12 Plug Podcast episodes. Your progress is saved on this device.</p>' :
          nationals ? '<p class="meta">Study the Discipleship Nationals quiz rounds. Your progress is saved separately on this device.</p>' :
          triumph30 ? '<p class="meta">Study the Triumph30 Morning Devotion Bible Study and Prophetic Teaching series (Hebrews 1–13, 1 Samuel, Genesis, and Psalms). Your progress is saved separately on this device.</p>' :
          '<aside class="quick-start-account"><div class="quick-start-account-heading">' + studyIcon('file-text') + '<strong>No account needed to practise.</strong></div><p>Sign in to sync progress and watch lessons.</p><p class="meta">Offline study is available after the app and study materials finish loading. Private videos and transcripts need sign-in and internet.</p></aside>') +
        renderStudySwitch() + '</section>';
    }
    var lessons = (S.decks || []).map(function (d) {
      var parsed = MobileStudy.parseChapterTitle(d.title);
      var label = (parsed.sectionNum ? 'Lesson ' + parsed.sectionNum + ' · ' : '') + parsed.topic;
      return '<option value="' + esc(d.id) + '"' + (selected.deck && selected.deck.id === d.id ? ' selected' : '') + (!d.cards.length ? ' disabled' : '') + '>' + esc(label) + (!d.cards.length ? ' (no cards available)' : '') + '</option>';
    }).join('');
    var sizes = selected.sizes.map(function (n) {
      var caption = n <= 5 ? 'A little study' : n <= 10 ? 'A focused session' : 'More practice';
      return '<label class="quick-start-size"><input type="radio" name="onboarding-size" id="onboarding-size-' + n + '" data-onboarding-size value="' + n + '" aria-label="' + plural(n, 'card') + '"' + (n === selected.count ? ' checked' : '') + '><span><strong>' + plural(n, 'card') + '</strong><small>' + caption + '</small></span></label>';
    }).join('');
    return '<section class="onboarding-screen quick-start restored-onboarding" aria-labelledby="onboarding-title">' + header +
      '<div class="quick-start-intro setup-intro"><span class="onboarding-setup-symbol" aria-hidden="true">' + studyIcon('target') + '</span><h1 id="onboarding-title" tabindex="-1">' + (editing ? 'Your study preferences' : 'Make it your study') + '</h1><p>' + (editing ? 'Change your starting lesson and session size. Your progress stays saved.' : 'These choices are optional. You can change them later.') + '</p></div>' +
      '<div class="quick-start-form"><div class="quick-start-lesson-card"><label class="quick-start-field" for="onboarding-lesson">Starting lesson</label><select id="onboarding-lesson" aria-describedby="onboarding-recording">' + lessons + '</select>' +
      '<p id="onboarding-recording" class="meta">' + (selected.video ? 'First recording: ' + esc(title) : 'Whole-lesson flashcards') + '</p></div>' +
      '<fieldset class="quick-start-sizes" aria-describedby="onboarding-size-help"><legend>Cards in this session</legend><div class="quick-start-size-options">' + sizes + '</div><p id="onboarding-size-help" class="meta">Choose a card count, not a timed commitment.</p></fieldset>' +
      '<p class="quick-start-selection-status sr-only" role="status" aria-live="polite" aria-atomic="true">' + esc(topic) + ' · ' + plural(selected.count, 'card') + '</p>' + empty +
      '<div class="quick-start-actions">' + action + (editing ? '<button type="button" class="quick-start-link" data-act="onboarding-cancel">Cancel</button>' : '') + '</div></div></section>';
  };

  views.edit = function () {
    var d = deck(V.id); if (!d) return '';
    var f = V.filter.toLowerCase();
    var rows = d.cards.map(function (c, i) {
      if (V.editing === i) return '<li class="erow">' + form(c, i) + '</li>';
      return '<li class="crow" data-text="' + esc((c.question + ' ' + c.options.join(' ')).toLowerCase()) + '"' + (f && (c.question + ' ' + c.options.join(' ')).toLowerCase().indexOf(f) < 0 ? ' hidden' : '') + '><span class="n">' + (i + 1) + '</span><span class="qt">' + esc(c.question) + '<small>Answer ' + c.answer + '</small></span><span class="row"><button class="btn sm" data-act="cedit" data-i="' + i + '">Edit</button><button class="btn sm ghost" data-act="cdel" data-i="' + i + '" aria-label="Delete card ' + (i + 1) + '">Delete</button></span></li>';
    }).join('');
    return '<header class="top"><button class="btn sm ghost" data-act="home">‹ Decks</button><div class="row"><button class="btn sm" data-act="export">Export .txt</button><button class="btn sm danger" data-act="ddel">Delete deck</button></div></header>' +
      '<label class="field"><span>Deck name</span><input id="dname" value="' + esc(d.title) + '" data-rename></label>' +
      '<div class="row spread"><input class="search" id="filter" placeholder="Search ' + plural(d.cards.length, 'card') + '" value="' + esc(V.filter) + '"><button class="btn primary sm" data-act="cnew">Add card</button></div>' +
      '<ul class="clist">' + (V.editing === 'new' ? '<li class="erow">' + form({ question: '', options: ['', '', '', ''], answer: '' }, 'new') + '</li>' : '') + rows + '</ul>';
  };
  function form(c, i) {
    return '<form data-form="' + i + '"><label class="field"><span>Question</span><textarea name="q" rows="3">' + esc(c.question) + '</textarea></label>' +
      c.options.map(function (o, k) { return '<div class="orow"><label class="radio"><input type="radio" name="ans" value="' + LET[k] + '"' + (c.answer === LET[k] ? ' checked' : '') + '><b>' + LET[k] + '</b></label><input name="o' + k + '" value="' + esc(o) + '" aria-label="Option ' + LET[k] + '"></div>'; }).join('') +
      '<label class="field"><span>Explanation (optional)</span><textarea name="explanation" rows="3">' + esc(c.explanation || '') + '</textarea></label>' +
      '<label class="field"><span>Reference (optional)</span><input name="ref" value="' + esc(c.ref || '') + '" placeholder="Lesson, slide, or Scripture"></label>' +
      '<label class="field"><span>Bible references (optional)</span><input name="bible" value="' + esc(c.bible || '') + '" placeholder="e.g. John 3:16; Romans 5:12"></label>' +
      '<p class="hintline">Select the radio button next to the correct answer.</p><p class="err" id="ferr"></p><div class="row end"><button class="btn" data-act="ccancel">Cancel</button><button class="btn primary" data-act="csave">Save card</button></div></form>';
  }

  views.import = function () {
    var out = '';
    if (IMP.backup) {
      var backupCards = IMP.backup.decks.reduce(function (n, d) { return n + d.cards.length; }, 0);
      out = '<section class="preview"><h2>Backup ready to restore</h2><p class="note">' + plural(IMP.backup.decks.length, 'deck') + ' · ' + plural(backupCards, 'card') + ' · Study progress and preferences included.</p><div class="note warn">Restoring replaces the decks, progress, and preferences currently saved in this browser.</div><button class="btn primary full" data-act="restore">Review and restore backup</button></section>';
    } else if (IMP.parsed) {
      var ok = IMP.decks.filter(function (d) { return d.questions.length; }), total = ok.reduce(function (n, d) { return n + d.questions.length; }, 0);
      out = '<section class="preview"><h2>' + (ok.length ? plural(ok.length, 'deck') + ', ' + plural(total, 'question') + ' found' : 'No readable questions found') + '</h2>' +
        ok.map(function (d) { return '<p class="prow"><span>' + esc(MobileStudy.parseChapterTitle(d.title).topic || d.title) + '</span><b>' + d.questions.length + '</b></p>'; }).join('') +
        (IMP.errors.length ? '<div class="note warn"><b>' + plural(IMP.errors.length, 'problem') + ' (those questions are skipped)</b><ul>' + IMP.errors.map(function (e) { return '<li>' + esc(e.message) + '</li>'; }).join('') + '</ul></div>' : '') +
        (IMP.warnings.length ? '<div class="note"><ul>' + IMP.warnings.map(function (e) { return '<li>' + esc(e.message) + '</li>'; }).join('') + '</ul></div>' : '') +
        (ok.length ? '<button class="btn primary full" data-act="isave">Save ' + plural(ok.length, 'deck') + (IMP.errors.length ? ' without the skipped questions' : '') + '</button>' : '') + '</section>';
    }
    return '<header class="top"><button class="btn sm ghost" data-act="home">‹ Decks</button><h1>Add deck</h1></header>' +
      '<label class="drop"><input type="file" id="files" accept=".txt,.json,text/plain,application/json" multiple><span>Choose .txt deck files or one .json backup file</span></label>' +
      '<label class="field"><span>Or paste deck text</span><textarea id="paste" rows="8" placeholder="DECK: My deck&#10;&#10;Q1. Question text&#10;A. First option&#10;B. Second option&#10;C. Third option&#10;D. Fourth option&#10;ANSWER: C">' + esc(IMP.text) + '</textarea></label>' +
      '<button class="btn full" data-act="iparse">Preview pasted text</button>' + out;
  };

  function head(t, right) { return '<header class="top"><button class="btn sm ghost" data-act="home">‹ Exit</button><h1>' + t + '</h1><span class="meta">' + right + '</span></header>'; }
  
  function triggerHaptic(type) {
    try {
      if (window.navigator && typeof window.navigator.vibrate === 'function') {
        if (type === 'correct') window.navigator.vibrate([30]);
        else if (type === 'wrong') window.navigator.vibrate([40, 60, 40]);
        else window.navigator.vibrate(20);
      }
    } catch (e) {}
  }

  function sessionHead(t, right, isExam, mode) {
    return '<header class="top study-header coaching-study-header">' +
      '<button class="study-close-btn" data-act="' + (V.returnToVideo ? 'study-return-video' : 'pause-session') + '" aria-label="' + (V.returnToVideo ? 'Return to video' : 'Close and save session') + '" title="' + (V.returnToVideo ? 'Return to video' : 'Close and save session') + '">' +
        (V.returnToVideo
          ? '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>'
          : '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>') +
      (!V.returnToVideo ? '<span class="study-pause-label">Close</span>' : '') +
      '</button>' +
      '<div class="study-heading">' +
        '<span class="eyebrow">CCI · DISCIPLESHIP</span>' +
        '<h1>' + esc(t) + (mode ? '<span class="study-mode-label"> · ' + esc(mode) + '</span>' : '') + '</h1>' +
      '</div>' +
      '<div class="session-status' + (isExam ? ' is-timer' : '') + '">' + right + '</div>' +
    '</header>';
  }
  function progressBar(n, t) { var pct = t ? Math.max(0, Math.min(100, Math.round(100 * n / t))) : 0; return '<div class="pbar study-progress" role="progressbar" aria-label="Study session progress" aria-valuemin="0" aria-valuemax="' + t + '" aria-valuenow="' + n + '" aria-valuetext="' + n + ' of ' + t + '"><i style="width:' + pct + '%"></i></div>'; }
  function formatClock(milliseconds) { var seconds = Math.max(0, Math.ceil(milliseconds / 1000)); return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'); }

  function syncRocketScrollLock(locked) {
    var root = document.documentElement, body = document.body;
    if (!root || !body || !root.style || !body.style) return;
    function remember(style, properties) {
      return properties.map(function (property) { return [property, style.getPropertyValue(property), style.getPropertyPriority(property)]; });
    }
    function restore(style, properties) {
      properties.forEach(function (property) {
        if (property[1]) style.setProperty(property[0], property[1], property[2]);
        else style.removeProperty(property[0]);
      });
    }
    if (locked && !rocketScrollLock) {
      var padding = parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      var previousWidth = root.clientWidth;
      rocketScrollLock = {
        x: window.scrollX || 0, y: window.scrollY || 0,
        root: remember(root.style, ['overflow', 'scroll-behavior']),
        body: remember(body.style, ['position', 'top', 'left', 'width', 'overflow', 'padding-right'])
      };
      root.style.setProperty('overflow', 'hidden');
      root.style.setProperty('scroll-behavior', 'auto', 'important');
      // A fixed body also stops background touch scrolling on mobile Safari.
      // Preserve its viewport position and compensate only for a removed gutter.
      var gutter = Math.max(0, root.clientWidth - previousWidth);
      body.style.setProperty('position', 'fixed');
      body.style.setProperty('top', -rocketScrollLock.y + 'px');
      body.style.setProperty('left', -rocketScrollLock.x + 'px');
      body.style.setProperty('width', '100%');
      body.style.setProperty('overflow', 'hidden');
      body.style.setProperty('padding-right', padding + gutter + 'px');
    } else if (!locked && rocketScrollLock) {
      var saved = rocketScrollLock;
      rocketScrollLock = null;
      restore(body.style, saved.body);
      var savedOverflow = saved.root.filter(function (property) { return property[0] === 'overflow'; });
      restore(root.style, savedOverflow);
      // Restore immediately even when the page normally uses smooth scrolling.
      window.scrollTo(saved.x, saved.y);
      restore(root.style, saved.root);
    }
  }

  function rocketFocusableControls() {
    return Array.from(app.querySelectorAll('.rocket-pills button, #rocket-fab-btn')).filter(function (button) { return button.getClientRects().length; });
  }

  function openRocketMenu(trigger) {
    if (rocketMenuOpen) return;
    trigger = trigger || document.activeElement;
    rocketTriggerSelector = trigger && trigger.id === 'rocket-fab-btn' ? '#rocket-fab-btn' : '.start-practising-btn';
    rocketMenuOpen = true;
    render(true);
    var firstPill = app.querySelector('.rocket-pills button');
    if (firstPill) firstPill.focus({ preventScroll: true });
  }

  function closeRocketMenu() {
    if (!rocketMenuOpen) return;
    rocketMenuOpen = false;
    render(true);
    var trigger = app.querySelector(rocketTriggerSelector);
    if (!trigger || !trigger.getClientRects().length) {
      trigger = Array.from(app.querySelectorAll('[data-act="toggle-rocket"]')).find(function (button) { return button.getClientRects().length; });
    }
    if (trigger) trigger.focus({ preventScroll: true });
  }

  function toggleRocketMenu(trigger) {
    if (rocketMenuOpen) closeRocketMenu();
    else openRocketMenu(trigger);
  }

  function renderRocketFab() {
    var pillsHtml = '';
    var backdropHtml = '';
    if (rocketMenuOpen) {
      backdropHtml = '<div class="rocket-backdrop" data-act="close-rocket" aria-hidden="true"></div>';
      pillsHtml = '<div class="rocket-pills" role="menu" aria-label="Study menu">' +
        '<button class="rocket-pill-btn" role="menuitem" data-act="rocket-challenge">' +
          '<span class="pill-icon" aria-hidden="true">' +
            '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>' +
          '</span>' +
          '<span class="rocket-pill-text"><strong>Start a Challenge</strong><small>About 5 minutes</small></span>' +
        '</button>' +
        '<button class="rocket-pill-btn" role="menuitem" data-act="rocket-exam">' +
          '<span class="pill-icon" aria-hidden="true">' +
            '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="10" y1="2" x2="14" y2="2"/></svg>' +
          '</span>' +
          '<span class="rocket-pill-text"><strong>Start Exam</strong></span>' +
        '</button>' +
        '<button class="rocket-pill-btn" role="menuitem" data-act="rocket-quiz">' +
          '<span class="pill-icon" aria-hidden="true">' +
            '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>' +
          '</span>' +
          '<span class="rocket-pill-text"><strong>Quiz</strong></span>' +
        '</button>' +
        '<button class="rocket-pill-btn" role="menuitem" data-act="rocket-flash">' +
          '<span class="pill-icon" aria-hidden="true">' +
            '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="16" height="14" rx="2"/><path d="M6 3h12a2 2 0 0 1 2 2v12"/></svg>' +
          '</span>' +
          '<span class="rocket-pill-text"><strong>Flashcards</strong></span>' +
        '</button>' +
      '</div>';
    }

    var iconSvg = rocketMenuOpen
      ? '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>'
      : '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4.5c1.45-1.47 4.5-2 4.5-2"/><path d="M15 15v5s3.03-.55 4.5-2c1.47-1.45 2-4.5 2-4.5"/></svg>';

    return backdropHtml +
      '<div class="rocket-container' + (rocketMenuOpen ? ' is-open' : '') + '">' +
        pillsHtml +
        '<button id="rocket-fab-btn" class="rocket-fab-btn' + (rocketMenuOpen ? ' is-open' : '') + '" ' +
          'data-act="toggle-rocket" ' +
          'aria-label="' + (rocketMenuOpen ? 'Close study menu' : 'Study menu') + '" ' +
          'aria-expanded="' + (rocketMenuOpen ? 'true' : 'false') + '" ' +
          'aria-haspopup="menu">' +
          iconSvg +
        '</button>' +
      '</div>';
  }

  // A plan shortcut remains useful after the primary daily action scrolls away.
  var homePlanObserver = null;
  function syncHomePlanActions() {
    if (homePlanObserver) { homePlanObserver.disconnect(); homePlanObserver = null; }
    if (V.name !== 'home' || !window.IntersectionObserver) return;
    var hero = app.querySelector('.desktop-home-content .desktop-today-action');
    var shortcut = app.querySelector('[data-home-daily-shortcut]');
    var summary = app.querySelector('[data-home-daily-summary]');
    if (!hero || !shortcut || !summary) return;
    var heroVisible = false;
    var update = function () {
      // Never remove a learner's focused control from the keyboard sequence.
      var showSummary = heroVisible && document.activeElement !== shortcut;
      shortcut.hidden = showSummary;
      summary.hidden = !showSummary;
    };
    shortcut.addEventListener('blur', update);
    homePlanObserver = new window.IntersectionObserver(function (entries) {
      heroVisible = entries[0].isIntersecting && entries[0].intersectionRatio >= 1;
      update();
    }, { threshold: [0, 1] });
    homePlanObserver.observe(hero);
  }

  /* ---------- render ---------- */
  function render(keep) {
    var builderFocusId = keep && V.name === 'practice' && document.activeElement ? document.activeElement.id : '';
    var pickerTrigger = keep && V.name === 'picker' && document.activeElement;
    var pickerFocus = pickerTrigger && pickerTrigger.getAttribute && /^picker-(multi|cover)$/.test(pickerTrigger.getAttribute('data-act'))
      ? { action: pickerTrigger.getAttribute('data-act'), id: pickerTrigger.getAttribute('data-id') } : null;
    var seriesFocus = keep && V.name === 'journey' && document.activeElement && document.activeElement.getAttribute &&
      document.activeElement.getAttribute('data-act') === 'series-filter'
      ? document.activeElement.getAttribute('data-series') : '';
    var videoNavigationFocus = keep && V.name === 'lesson-video' && document.activeElement && document.activeElement.getAttribute
      ? document.activeElement.getAttribute('data-video-nav') : '';
    closeBiblePreview(false);
    if (!views[V.name] && V.name !== 'exam') V = { name: 'home' };
    var isMainTab = MAIN_TABS.indexOf(V.name) >= 0;
    var hasDesktopSidebar = isMainTab || V.name === 'devotional' || V.name === 'lesson-video';
    var view = (V.name === 'exam' ? views.quiz : views[V.name]);
    if (typeof view !== 'function') view = views.home;
    var tabBarHtml = isMainTab ? renderTabBar(V.name) : '';
    var showRocket = (V.name === 'home');
    if (!showRocket) rocketMenuOpen = false;
    var rocketHtml = showRocket ? renderRocketFab() : '';
    app.innerHTML = banner() +
      '<div class="desktop-shell' + (hasDesktopSidebar ? '' : ' desktop-shell-full') + (V.name === 'home' ? ' desktop-shell-home' : '') + (V.name === 'lesson-video' ? ' desktop-shell-watching' : '') + (animateRouteChange ? ' app-screen-enter' : '') + '">' +
        (hasDesktopSidebar ? renderDesktopSidebar(V.name === 'devotional' ? 'home' : V.name === 'lesson-video' ? 'journey' : V.name) : '') +
        '<div class="desktop-main">' + view() + tabBarHtml + rocketHtml + '</div>' +
      '</div>';
    animateRouteChange = false;
    syncRocketScrollLock(rocketMenuOpen);
    syncLessonVideoLayout();
    syncHomePlanActions();
    var renderedVideo = document.getElementById('lesson-video-player');
    if (renderedVideo) {
      var playbackOwner = activeStorageOwnerId, playbackDeckId = V.id;
      var playbackVideo = lessonVideosForDeck(V.id)[Number.isInteger(V.videoIndex) ? V.videoIndex : 0];
      var lastPlaybackWrite = 0;
      activePlaybackCheckpoint = function (force) {
        if (V && V.referenceTab) return;
        if (document.getElementById('lesson-video-player') !== renderedVideo || V.name !== 'lesson-video' || V.id !== playbackDeckId) return;
        if (savePlaybackPosition(playbackDeckId, playbackVideo, renderedVideo, playbackOwner) && (force || Date.now() - lastPlaybackWrite >= 15000)) {
          lastPlaybackWrite = Date.now();
          save(true);
        }
      };
      ['pause', 'ended'].forEach(function (name) { renderedVideo.addEventListener(name, function () { checkpointPlayback(true); }); });
      bindLessonVideoFeedback(renderedVideo, app.querySelector('.lesson-video-feedback'));
      renderedVideo.addEventListener('timeupdate', function () {
        if (V.name !== 'lesson-video' || document.getElementById('lesson-video-player') !== renderedVideo) return;
        var selected = lessonVideosForDeck(V.id)[Number.isInteger(V.videoIndex) ? V.videoIndex : 0];
        rememberLessonVideoVisit(V.id, selected, renderedVideo.currentTime);
        checkpointPlayback(false);
      });
      var seekTime = Number(V.videoTime);
      if (Number.isFinite(seekTime) && seekTime >= 0 && (seekTime > 0 || V.autoPlayVideo)) {
        var seekVideo = function () {
          try {
            if (seekTime > 0) {
              renderedVideo.currentTime = Math.min(seekTime, Number.isFinite(renderedVideo.duration) ? renderedVideo.duration : seekTime);
            }
            if (V.autoPlayVideo) {
              delete V.autoPlayVideo;
              renderedVideo.play().catch(function () {});
            }
          } catch (e) {}
        };
        if (renderedVideo.readyState >= 1) seekVideo();
        else renderedVideo.addEventListener('loadedmetadata', seekVideo, { once: true });
      }
    }
    if (!keep) window.scrollTo(0, 0);
    if (V.name === 'practice') focusPracticeControl(keep ? builderFocusId : 'practice-title');
    if (V.name === 'flash') {
      var f = app.querySelector('.flip-cue-button, button.flip[data-act="flip"]');
      if (f) f.focus();
    } else if (V.name === 'quiz' || V.name === 'exam') {
      var q = app.querySelector('.qtext');
      if (q) q.focus({ preventScroll: true });
    }
    if (V.name === 'onboarding' && !keep) {
      var onboardingTitle = document.getElementById('onboarding-title');
      if (onboardingTitle && onboardingTitle.focus) onboardingTitle.focus({ preventScroll: true });
    }
    if (V.name === 'journey' && !keep) {
      var journeyBookTarget = journeyReturnBookKey && Array.from(app.querySelectorAll('.journey-book-card [data-act="open-book"]')).find(function (button) { return button.dataset.id === journeyReturnBookKey; });
      journeyReturnBookKey = null;
      var journeyTarget = journeyReturnDeckId && Array.from(app.querySelectorAll('.journey-card [data-act="open-chapter"]')).find(function (button) { return button.dataset.id === journeyReturnDeckId; });
      journeyReturnDeckId = null;
      if (journeyBookTarget) journeyBookTarget.focus();
      else if (journeyTarget) journeyTarget.focus();
      else {
        var journeyTitle = document.getElementById('journey-title');
        if (journeyTitle) journeyTitle.focus({ preventScroll: true });
      }
    }
    if (V.name === 'book' && !keep) {
      var bookChapterTarget = bookReturnDeckId && Array.from(app.querySelectorAll('.book-recording-item [data-act="open-chapter"]')).find(function (button) { return button.dataset.id === bookReturnDeckId; });
      bookReturnDeckId = null;
      if (bookChapterTarget) bookChapterTarget.focus();
      else {
        var bookTitle = document.getElementById('book-title');
        if (bookTitle) bookTitle.focus({ preventScroll: true });
      }
    }
    if (videoNavigationFocus) restoreLessonVideoSelectionFocus(videoNavigationFocus);
    if (seriesFocus) {
      var seriesBtn = Array.from(app.querySelectorAll('.series-filter-btn')).find(function (btn) {
        return btn.getAttribute('data-series') === seriesFocus;
      });
      if (seriesBtn) seriesBtn.focus({ preventScroll: true });
    }
    if (V.name === 'picker' && !keep) {
      var pickerTitle = document.getElementById('picker-title');
      if (pickerTitle) pickerTitle.focus({ preventScroll: true });
    }
    if (pickerFocus) {
      var pickerReplacement = Array.from(app.querySelectorAll('.picker-view-shell button[data-act]')).find(function (button) {
        return button.getAttribute('data-act') === pickerFocus.action && button.getAttribute('data-id') === pickerFocus.id;
      });
      if (pickerReplacement && !pickerReplacement.disabled) pickerReplacement.focus({ preventScroll: true });
    }

  }

  function viewToHash(v) {
    if (!v || !v.name || v.name === 'home') return '#/';
    switch (v.name) {
      case 'practice':
        return '#/practice' + (/^(flash|exam|challenge)$/.test(v.practiceMode || '') ? '?mode=' + v.practiceMode : '');
      case 'journey':
      case 'progress':
      case 'settings':
      case 'import':
        return '#/' + v.name;
      case 'book':
        return '#/book/' + encodeURIComponent(v.id || '');
      case 'chapter':
        return '#/chapter/' + encodeURIComponent(v.id || '');
      case 'lesson-video': {
        var base = '#/video/' + encodeURIComponent(v.id || '');
        var vIndex = Number.isInteger(v.videoIndex) ? Math.max(0, v.videoIndex) : 0;
        base += '/' + vIndex;
        if (Number.isFinite(v.videoTime) && v.videoTime > 0) {
          base += '?t=' + Math.floor(v.videoTime);
        }
        return base;
      }
      case 'devotional':
        return '#/devotional/' + encodeURIComponent(v.id || '');
      case 'streak':
        return '#/streak';
      case 'picker':
        return '#/picker/' + encodeURIComponent(v.mode || 'flash');
      case 'edit':
        return '#/edit/' + encodeURIComponent(v.id || '');
      case 'onboarding':
        return '#/onboarding';
      case 'flash':
      case 'quiz': {
        var targetId = v.id || (Array.isArray(v.ids) && v.ids.length === 1 ? v.ids[0] : '');
        return '#/study/' + v.name + (targetId ? '/' + encodeURIComponent(targetId) : '');
      }
      case 'exam':
        return '#/study/exam';
      case 'results':
        return '#/results';
      default:
        return '#/';
    }
  }

  function hashToView(hash) {
    if (typeof hash !== 'string') return { name: 'home' };
    var cleaned = hash.trim().replace(/^#\/?/, '');
    if (!cleaned) return { name: 'home' };

    var query = {};
    var qIdx = cleaned.indexOf('?');
    if (qIdx >= 0) {
      var qs = cleaned.slice(qIdx + 1);
      cleaned = cleaned.slice(0, qIdx);
      qs.split('&').forEach(function (param) {
        var parts = param.split('=');
        if (parts[0]) {
          query[decodeURIComponent(parts[0])] = parts[1] ? decodeURIComponent(parts[1]) : '';
        }
      });
    }

    var segments = cleaned.split('/').filter(Boolean).map(function (seg) {
      try { return decodeURIComponent(seg); } catch (e) { return seg; }
    });
    var root = segments[0] ? segments[0].toLowerCase() : '';

    switch (root) {
      case '':
      case 'home':
        return { name: 'home' };
      case 'journey':
        return { name: 'journey' };
      case 'practice':
        return /^(flash|exam|challenge)$/.test(query.mode || '') ? { name: 'practice', practiceMode: query.mode } : { name: 'practice' };
      case 'progress':
      case 'stats':
        return { name: 'progress' };
      case 'settings':
      case 'account':
        return { name: 'settings' };
      case 'book':
        return segments[1] ? { name: 'book', id: segments[1] } : { name: 'journey' };
      case 'chapter':
      case 'deck':
        return segments[1] ? { name: 'chapter', id: segments[1] } : { name: 'journey' };
      case 'video':
      case 'lesson-video': {
        var deckId = segments[1] || '';
        if (!deckId) return { name: 'journey' };
        var vIdx = segments[2] ? parseInt(segments[2], 10) : 0;
        if (isNaN(vIdx) || vIdx < 0) vIdx = 0;
        var vTime = query.t ? parseFloat(query.t) : 0;
        if (isNaN(vTime) || vTime < 0) vTime = 0;
        return { name: 'lesson-video', id: deckId, videoIndex: vIdx, videoTime: vTime };
      }
      case 'devotional':
        return segments[1] ? { name: 'devotional', id: segments[1] } : { name: 'home' };
      case 'streak':
        return { name: 'streak', returnTo: 'home' };
      case 'picker': {
        var mode = segments[1] === 'quiz' ? 'quiz' : 'flash';
        return { name: 'picker', mode: mode, from: 'home', pickerMulti: false, pickerMixed: false };
      }
      case 'edit':
        return segments[1] ? { name: 'edit', id: segments[1], editing: null, filter: '' } : { name: 'home' };
      case 'import':
        return { name: 'import' };
      case 'onboarding':
        return S.onboarding.completed && !(S.onboardingDraft && S.onboardingDraft.editing) ? { name: 'home' } : onboardingView(!!(S.onboardingDraft && S.onboardingDraft.editing));
      case 'study': {
        var studyMode = segments[1] || 'flash';
        if (studyMode === 'quiz' || studyMode === 'flash') {
          return segments[2] ? { name: 'study', mode: studyMode, id: segments[2] } : { name: 'study', mode: studyMode };
        }
        if (studyMode === 'exam') {
          return { name: 'study', mode: 'exam' };
        }
        return { name: 'home' };
      }
      case 'quiz':
      case 'flash':
        return segments[1] ? { name: 'study', mode: root, id: segments[1] } : { name: 'study', mode: root };
      case 'exam':
        return { name: 'study', mode: 'exam' };
      case 'results':
        return { name: 'results' };
      default:
        return { name: 'home' };
    }
  }

  function normalizeHash(h) {
    if (!h) return '#/';
    var str = String(h).trim();
    if (str === '#' || str === '#/' || str === '') return '#/';
    return str.charAt(0) === '#' ? str : '#' + str;
  }

  function syncHashWithView(v, replace) {
    if (typeof window === 'undefined' || !window.location) return;
    var targetHash = viewToHash(v);
    try {
      if (window.history && (replace ? window.history.replaceState : window.history.pushState)) {
        var stateObj = { name: v.name, id: v.id || null, hash: targetHash };
        if (v.returnToVideoId) stateObj.returnToVideoId = v.returnToVideoId;
        if (Number.isInteger(v.returnVideoIndex)) stateObj.returnVideoIndex = v.returnVideoIndex;
        if (typeof v.returnVideoAssetId === 'string' && v.returnVideoAssetId) stateObj.returnVideoAssetId = v.returnVideoAssetId;
        stateObj.videoIndex = Number.isInteger(v.videoIndex) ? v.videoIndex : 0;
        if (Number.isFinite(v.videoTime) && v.videoTime >= 0) stateObj.videoTime = v.videoTime;
        var targetUrl = (window.location.pathname || '') + (window.location.search || '') + targetHash;
        if (replace) {
          window.history.replaceState(stateObj, '', targetUrl);
        } else {
          window.history.pushState(stateObj, '', targetUrl);
        }
      } else if (typeof window.location.hash === 'string' && normalizeHash(window.location.hash) !== normalizeHash(targetHash)) {
        window.location.hash = targetHash;
      }
    } catch (e) {
      try {
        if (typeof window.location.hash === 'string' && normalizeHash(window.location.hash) !== normalizeHash(targetHash)) {
          window.location.hash = targetHash;
        }
      } catch (err) {}
    }
  }

  function go(v, replace) {
    if (V.name === 'practice' && modal.querySelector('.practice-builder-sheet')) closeModal();
    checkpointPlayback(true);
    if (V.name === 'exam' && v.name !== 'exam') stopExamTimer();
    rocketMenuOpen = false;
    var prev = V;
    animateRouteChange = !!prev && (prev.name !== v.name || prev.id !== v.id);
    if (prev && (prev.name === 'quiz' || prev.name === 'flash' || prev.name === 'exam') && v.name !== prev.name) scheduleCloudProgressSync(true);
    V = v;
    var shouldReplace = !!replace;
    var prevHash = prev ? viewToHash(prev) : '';
    var newHash = viewToHash(V);
    if (!replace && prev && prev.name === V.name && prev.id === V.id && prevHash === newHash) {
      shouldReplace = true;
    }
    syncHashWithView(V, shouldReplace);
    render();
  }

  function handleLocationChange(e) {
    var currentHash = (typeof window !== 'undefined' && window.location && typeof window.location.hash === 'string') ? window.location.hash : '';
    var currentViewHash = viewToHash(V);
    if (normalizeHash(currentHash) === normalizeHash(currentViewHash) && !(e && e.state && Number.isFinite(e.state.videoTime) && e.state.videoTime !== V.videoTime)) {
      return;
    }
    if (V.name === 'practice' && modal.querySelector('.practice-builder-sheet')) closeModal();
    if (isStudySession(V.name)) {
      if (V.name === 'exam') stopExamTimer();
      saveActiveSession();
    }
    rocketMenuOpen = false;
    var targetView = hashToView(currentHash);
    if (e && e.state) {
      if (e.state.returnToVideoId) targetView.returnToVideoId = e.state.returnToVideoId;
      if (Number.isInteger(e.state.returnVideoIndex)) targetView.returnVideoIndex = e.state.returnVideoIndex;
      if (e.state.returnVideoAssetId) targetView.returnVideoAssetId = e.state.returnVideoAssetId;
      if (Number.isFinite(e.state.videoTime) && e.state.videoTime >= 0 && !targetView.videoTime) {
        targetView.videoTime = e.state.videoTime;
      }
    }
    if (targetView.name === 'study' || isStudySession(targetView.name)) {
      var restored = S.pausedSession ? MobileStudy.restore(S.pausedSession, S.decks) : null;
      if (restored) {
        V = restored;
        if (V.name === 'exam') startExamTimer();
        saveActiveSession();
      } else {
        var targetDeck = targetView.id && deck(targetView.id);
        V = targetDeck ? { name: 'chapter', id: targetDeck.id } : { name: 'home' };
        syncHashWithView(V, true);
      }
    } else if (targetView.name === 'results') {
      V = { name: 'home' };
      syncHashWithView(V, true);
    } else {
      V = targetView;
    }
    render();
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('popstate', handleLocationChange);
    window.addEventListener('hashchange', handleLocationChange);
  }

  var Routing = {
    viewToHash: viewToHash,
    hashToView: hashToView,
    syncHashWithView: syncHashWithView
  };

  if (typeof window !== 'undefined') {
    window.Routing = Routing;
  }

  /* ---------- sessions ---------- */
  function setup(mode, id, videoId, scopeTitle) {
    var ids = Array.isArray(id) ? id.slice() : id === '*' ? (SEL.size ? Array.from(SEL) : S.decks.map(function (d) { return d.id; })) : [id];
    if (!ids.length) ids = S.decks.map(function (d) { return d.id; });
    var returnToVideo = null;
    if (V.name === 'lesson-video') {
      var currentVideo = document.getElementById('lesson-video-player');
      var videoTime = currentVideo && Number.isFinite(currentVideo.currentTime) ? Math.max(0, currentVideo.currentTime) : 0;
      returnToVideo = {
        deckId: V.id,
        videoIndex: Number.isInteger(V.videoIndex) ? V.videoIndex : 0,
        currentTime: videoTime
      };
      if (currentVideo && !currentVideo.paused) currentVideo.pause();
    }
    var targetVideo = null, videoCards = [];
    if (videoId && returnToVideo && returnToVideo.deckId === id) {
      var matchedVideos = lessonVideosForDeck(id);
      targetVideo = matchedVideos.filter(function (v) { return v.id === videoId; })[0] || null;
      if (targetVideo) {
        var d = deck(id);
        videoCards = d ? cardsForVideo(d, targetVideo) : [];
      }
    }
    V.setup = {
      mode: mode,
      ids: ids,
      videoId: targetVideo ? targetVideo.id : null,
      cards: videoCards.length ? videoCards.map(function (c) { return { deckId: id, card: c }; }) : null,
      returnToVideo: returnToVideo
    };
    var q = mode === 'quiz';
    var totalCards = videoCards.length || (function () {
      var count = 0;
      ids.forEach(function (deckId) {
        var d = deck(deckId);
        if (d && d.cards) count += d.cards.length;
      });
      return count;
    })();
    var scopeNote = '';
    if (returnToVideo && ids.length === 1) {
      var targetDeck = deck(ids[0]);
      if (targetDeck) {
        var targetParsed = MobileStudy.parseChapterTitle(targetDeck.title);
        var targetVideos = lessonVideosForDeck(targetDeck.id);
        if (targetVideo && videoCards.length) {
          var targetIndex = targetVideos.findIndex(function (v) { return v.id === targetVideo.id; });
          scopeNote = '<p class="note" style="margin-top:4px;margin-bottom:var(--space-md);">' +
            'Video ' + (targetIndex >= 0 ? targetIndex + 1 : 1) + ': ' + esc(targetVideo.title) +
            ' · ' + videoCards.length + ' ' + (videoCards.length === 1 ? 'question' : 'questions') +
            ' · Lesson ' + (targetParsed.sectionNum || 1) + '</p>';
        } else {
          scopeNote = '<p class="note" style="margin-top:4px;margin-bottom:var(--space-md);">' +
            'Lesson ' + (targetParsed.sectionNum || 1) + ': ' + esc(targetParsed.topic) +
            ' · ' + targetVideos.length + ' ' + (targetVideos.length === 1 ? 'video' : 'videos') +
            ' · ' + targetDeck.cards.length + ' ' + (targetDeck.cards.length === 1 ? 'question' : 'questions') + '</p>';
        }
      }
    } else if (scopeTitle) {
      scopeNote = '<p class="note" style="margin-top:4px;margin-bottom:var(--space-md);">' +
        esc(scopeTitle) + ' · ' + plural(ids.length, 'session') + ' · ' + plural(totalCards, q ? 'question' : 'card') + '</p>';
    }
    var questionCountOptions = (function () {
      var opts = ['<option value="0">All ' + (totalCards ? totalCards + ' ' : '') + (q ? 'questions' : 'cards') + '</option>'];
      var counts = totalCards <= 10
        ? (totalCards >= 6 ? [5] : [])
        : [10, 20, 30, 50].filter(function (n) { return n < totalCards; });
      counts.forEach(function (n) {
        opts.push('<option value="' + n + '">' + n + '</option>');
      });
      return opts.join('');
    })();
    if (V.name === 'picker') {
      var pickerScope = pickerSelection();
      openModal('<div class="scrim" data-act="close"></div><section class="sheet picker-setup" role="dialog" aria-modal="true" aria-labelledby="setup-title" aria-describedby="picker-setup-scope">' +
        '<header class="picker-setup-header"><span class="picker-setup-icon" aria-hidden="true">' + studyIcon(q ? 'check-square' : 'copy') + '</span><div><p>Session setup</p><h2 id="setup-title" tabindex="-1">Set up ' + (q ? 'quiz' : 'flashcards') + '</h2></div></header>' +
        '<div class="picker-setup-scope" id="picker-setup-scope"><strong>' + esc(pickerScope.label) + '</strong><span>' + plural(totalCards, q ? 'question' : 'card') + ' in this selection</span></div>' +
        '<div class="picker-setup-options">' +
          (q ? '<label class="field"><span>Questions</span><select id="s-len">' + questionCountOptions + '</select></label>' : '<label class="check"><input type="checkbox" id="s-shuf"' + (S.settings.shuffle ? ' checked' : '') + '> Shuffle cards</label>') +
          '<details class="picker-more-options"><summary>More options</summary><label class="check"><input type="checkbox" id="s-unk"> Skip mastered ' + (q ? 'questions' : 'cards') + '</label><p>Skipping mastered ' + (q ? 'questions' : 'cards') + ' can shorten this session.</p></details></div>' +
        '<footer class="picker-setup-actions"><button type="button" class="btn" data-act="close">Back to lessons</button><button type="button" class="btn primary" data-act="start">Start ' + (q ? 'quiz' : 'flashcards') + '</button></footer></section>', { focusSelector: q ? '#s-len' : '#s-shuf' });
      return;
    }
    openModal('<div class="scrim" data-act="close"></div><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="setup-title"><h2 id="setup-title">' + (targetVideo && videoCards.length ? (q ? 'Start video quiz' : 'Start video flashcards') : (q ? 'Start quiz' : 'Start flashcards')) + '</h2>' +
      scopeNote +
      (q ? '<label class="field"><span>Questions</span><select id="s-len">' + questionCountOptions + '</select></label>'
         : '<label class="check"><input type="checkbox" id="s-shuf"' + (S.settings.shuffle ? ' checked' : '') + '> Shuffle cards</label>') +
      '<label class="check"><input type="checkbox" id="s-unk"> Skip mastered ' + (q ? 'questions' : 'cards') + '</label><div class="row end"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="start">' + (q ? 'Start quiz' : 'Start flashcards') + '</button></div></div>');
  }
  function setupExam(ids, mixed, defaultCount, defaultMinutes) {
    var selectedIds = ids && ids.length ? ids.slice() : S.decks.map(function (d) { return d.id; });
    var cards = [];
    selectedIds.forEach(function (id) {
      var d = deck(id);
      if (d) d.cards.forEach(function (c) { cards.push({ deckId: id, card: c }); });
    });
    if (mixed) {
      var available = allCardItems();
      var eligible = StudyLogic.dueItems(available, Date.now()).concat(StudyLogic.weakSpots(available, 10));
      var eligibleKeys = Object.create(null);
      eligible.forEach(function (item) { eligibleKeys[JSON.stringify([item.deckId, item.card.id])] = true; });
      cards = cards.filter(function (item) { return eligibleKeys[JSON.stringify([item.deckId, item.card.id])]; });
    }
    var total = cards.length;
    if (!total) { toast('No questions are available for this exam.'); return; }
    var countChoices = [10, 20, 30, 60].filter(function (count) { return count <= total; });
    var selectedCount = countChoices.indexOf(defaultCount) >= 0
      ? defaultCount
      : (countChoices.indexOf(20) >= 0 ? 20 : (countChoices[0] || 0));
    var countOptions = countChoices.map(function (count) {
      return '<option value="' + count + '"' + (selectedCount === count ? ' selected' : '') + '>' + count + '</option>';
    }).join('');
    if (countChoices.indexOf(total) < 0) {
      countOptions += '<option value="0"' + (!selectedCount ? ' selected' : '') + '>All ' + total + '</option>';
    }
    var baseMinutes = Number.isFinite(defaultMinutes) && defaultMinutes > 0 ? defaultMinutes : 30;
    var baseCount = selectedCount || total;
    var examBook = triumph30BookForIds(selectedIds);
    var scopeText;
    if (mixed) {
      scopeText = 'Questions will come from due and weak cards.';
    } else if (examBook) {
      scopeText = 'Questions will come from ' + examBook.title + ' (' + plural(selectedIds.length, 'session') + ').';
    } else if (selectedIds.length === 1) {
      var selectedDeck = deck(selectedIds[0]);
      scopeText = 'Questions will come from ' + (selectedDeck ? MobileStudy.parseChapterTitle(selectedDeck.title).topic : 'the selected lesson') + '.';
    } else if (selectedIds.length === S.decks.length) {
      scopeText = 'Questions are mixed across all lessons.';
    } else {
      scopeText = 'Questions are mixed across the selected lessons.';
    }
    V.setup = { mode: 'exam', ids: selectedIds, mixed: !!mixed, cards: cards };
    openModal('<div class="scrim" data-act="close"></div><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="exam-setup-title"><h2 id="exam-setup-title">Start exam</h2>' +
      '<label class="field"><span>Question count</span><select id="exam-count">' + countOptions + '</select></label>' +
      '<label class="field"><span>Time limit (minutes)</span><input id="exam-minutes" type="number" min="1" max="180" value="' + baseMinutes + '"></label>' +
      '<p class="note">' + esc(scopeText) + ' ' + total + ' questions available. Answers and explanations appear after submission.</p>' +
      '<div class="row end"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="start">Start exam</button></div></div>');
    var countSelect = document.getElementById('exam-count');
    var minutesInput = document.getElementById('exam-minutes');
    var autoTime = true;
    if (minutesInput) minutesInput.addEventListener('input', function () { autoTime = false; });
    if (countSelect && minutesInput) countSelect.addEventListener('change', function () {
      if (!autoTime) return;
      var questionCount = +countSelect.value || total;
      minutesInput.value = Math.max(1, Math.min(180, Math.ceil(baseMinutes * questionCount / baseCount)));
    });
  }
  function start() {
    var s = V.setup, cards = s.cards ? s.cards.slice() : [];
    if (!s.cards) s.ids.forEach(function (id) { var d = deck(id); if (d) d.cards.forEach(function (c) { cards.push({ deckId: id, card: c }); }); });
    var exam = s.mode === 'exam';
    var o = exam
      ? { unk: false, limit: +document.getElementById('exam-count').value, shuf: true, duration: Math.max(1, Math.min(180, +document.getElementById('exam-minutes').value || 30)) * 60 * 1000, saveBest: false }
      : { unk: document.getElementById('s-unk').checked, limit: s.mode === 'quiz' ? +document.getElementById('s-len').value : 0, shuf: s.mode === 'quiz' ? true : document.getElementById('s-shuf').checked };
    o.videoId = s.videoId || null;
    o.studySource = s.videoId ? 'video' : 'chapter';
    var selectedCount = cards.length;
    if (o.unk) cards = cards.filter(function (x) { return !isMastered(x.deckId, x.card.id); });
    if (!cards.length) { toast(selectedCount ? 'All selected cards are already marked known.' : 'There are no cards in this selection yet.'); return; }
    if (s.returnToVideo) {
      var studyVideo = document.getElementById('lesson-video-player');
      s.returnToVideo.currentTime = studyVideo && Number.isFinite(studyVideo.currentTime) ? Math.max(0, studyVideo.currentTime) : 0;
      if (studyVideo && !studyVideo.paused) studyVideo.pause();
      startVideoStudyModal(s.mode, exam ? cards : (o.shuf ? shuffle(cards) : cards), o, s.ids, s.returnToVideo);
      return;
    }
    closeModal(); begin(s.mode, exam ? cards : (o.shuf ? shuffle(cards) : cards), o, s.ids, s.returnToVideo);
  }
  function startDue() {
    var cards = dueReviewItems(allCardItems(), Date.now());
    if (!cards.length) { toast('No cards are scheduled for review today.'); return; }
    begin('flash', shuffle(cards), { unk: false, limit: 0, shuf: true, studySource: 'due' }, deckIdsFor(cards));
  }
  function startDailyStudy() {
    var all = allCardItems(), due = dueReviewItems(all, Date.now());
    var dailyLimit = (S.onboarding && S.onboarding.dailyMinutes) ? S.onboarding.dailyMinutes : 10;
    var cards = MobileStudy.selectDailyItems(due, all, function (item) { return isMastered(item.deckId, item.card.id); }, dailyLimit);
    if (!cards.length) { toast('All cards are mastered. Try a quiz or exam to review them.'); return; }
    begin('flash', shuffle(cards), { unk: false, limit: cards.length, shuf: true, daily: true, studySource: 'daily' }, deckIdsFor(cards));
  }
  function startWeakSpots() {
    var cards = StudyLogic.weakSpots(allCardItems(), 10);
    if (!cards.length) { toast('Answer some questions first to build weak-spot stats.'); return; }
    begin('quiz', shuffle(cards), { unk: false, limit: 0, shuf: true, studySource: 'weak', saveBest: false }, deckIdsFor(cards));
  }
  function startChallenge(ids, requestedMode, entryPoint) {
    var all = allCardItems();
    if (ids && ids.length) all = all.filter(function (item) { return ids.indexOf(item.deckId) >= 0; });
    var due = dueReviewItems(all, Date.now());
    var weak = StudyLogic.weakSpots(all, 10);
    var cards = MobileStudy.selectChallengeItems(
      due,
      weak,
      all,
      function (item) { return isMastered(item.deckId, item.card.id); },
      10
    );
    if (!cards.length) { toast('No challenge questions available.'); return; }
    var mode = requestedMode === 'flash' ? 'flash' : 'quiz';
    begin(mode, shuffle(cards), { unk: false, limit: mode === 'quiz' ? 10 : 0, shuf: true, challenge: true, studySource: 'challenge', entryPoint: entryPoint || 'challenge', saveBest: false }, deckIdsFor(cards));
  }

  function startVideoStudyModal(mode, cards, o, ids, returnToVideo, restoredState, approved) {
    o = Object.assign({}, o || {});
    if (!restoredState && !approved) {
      o.sessionScopeKey = MobileStudy.sessionScopeKey(mode, cards, o, ids);
      confirmSessionStart({ name: mode, cards: cards, opts: o, ids: ids }, function () { startVideoStudyModal(mode, cards, o, ids, returnToVideo, null, true); });
      return;
    }
    if (!restoredState && mode === 'flash' && /^(chapter|video)$/.test(o.studySource || '')) S.settings.shuffle = o.shuf;
    if (!restoredState && mode === 'exam') cards = StudyLogic.examQuestions(cards, o.limit);
    if (!restoredState && (mode === 'quiz' || mode === 'exam')) {
      cards = cards.map(function (it) { return { deckId: it.deckId, card: it.card, optionOrder: shuffle([0, 1, 2, 3]) }; });
      if (mode === 'quiz' && o && o.limit && o.limit < cards.length) cards = cards.slice(0, o.limit);
    } else if (!restoredState && o && o.shuf) {
      cards = shuffle(cards);
    }
    V.videoStudy = restoredState ? restoredState : {
      name: mode,
      cards: cards,
      i: 0,
      flipped: false,
      picked: null,
      score: 0,
      answers: [],
      marks: {},
      opts: o || {},
      ids: ids,
      startedAt: Date.now(),
      returnToVideo: returnToVideo || null,
      results: null
    };
    S.pausedSession = MobileStudy.snapshot(V.videoStudy);
    save();
    renderVideoStudyModal();
  }

  function renderVideoStudyModal() {
    if (!V.videoStudy) return;
    var s = V.videoStudy;
    var d = deck(s.returnToVideo ? s.returnToVideo.deckId : (s.ids && s.ids[0]));
    var parsed = d ? MobileStudy.parseChapterTitle(d.title) : { sectionNum: 1, topic: 'Lesson Study' };
    var section = parsed.sectionNum || 1;
    var studyHeading = lessonVideoStudyHeading(s, section, d ? lessonVideosForDeck(d.id) : []);
    var headerTitle = studyHeading.title;
    var counter = s.results ? 'Complete' : ((s.i + 1) + ' / ' + s.cards.length);

    var bodyHtml = '';
    if (s.results) {
      bodyHtml = views.results(s.results);
    } else if (s.name === 'flash') {
      bodyHtml = views.flash(s);
    } else {
      bodyHtml = views.quiz(s);
    }

    var modalHtml = '<div class="scrim video-study-scrim" data-act="close-video-study"></div>' +
      '<section class="sheet video-study-modal" role="dialog" aria-modal="true" aria-labelledby="video-study-modal-title">' +
        '<header class="video-study-header">' +
          '<button type="button" class="btn sm ghost video-study-close-btn" data-act="close-video-study" aria-label="Close and return to video">' +
            '<span aria-hidden="true">✕</span> <span>Close & Return</span>' +
          '</button>' +
          '<div class="video-study-header-title">' +
            '<h2 id="video-study-modal-title">' + esc(headerTitle) + '</h2><p class="video-study-context">' + esc(studyHeading.subtitle) + '</p>' +
          '</div>' +
          '<span class="video-study-header-counter" aria-live="polite">' + esc(counter) + '</span>' +
        '</header>' +
        '<div class="video-study-body">' + bodyHtml + '</div>' +
      '</section>';

    openModal(modalHtml, { preserveReturnFocus: true });

    if (!s.results) {
      if (s.name === 'flash') {
        var f = modal.querySelector('.flip-cue-button, button.flip[data-act="flip"]');
        if (f) f.focus();
      } else if (s.name === 'quiz') {
        var q = modal.querySelector('.qtext');
        if (q) q.focus({ preventScroll: true });
      }
    } else {
      var retBtn = modal.querySelector('.completion-actions-bar .btn.primary, .video-study-return-btn');
      if (retBtn) retBtn.focus();
    }
  }

  function stepVideoStudy(dir) {
    if (!V.videoStudy) return;
    var s = V.videoStudy;
    var n = s.i + dir;
    if (n >= s.cards.length) {
      finishVideoStudy();
      return;
    }
    if (n < 0) return;
    s.i = n;
    s.flipped = false;
    s.picked = MobileStudy.answeredOptionIndex(s);
    S.pausedSession = MobileStudy.snapshot(s);
    save();
    renderVideoStudyModal();
  }

  function pickVideoStudy(k) {
    if (!V.videoStudy || V.videoStudy.picked !== null || MobileStudy.answeredOptionIndex(V.videoStudy) !== null) return;
    var s = V.videoStudy;
    try { window.localStorage.setItem('cci_seen_answer_tooltip', 'true'); } catch (e) {}
    var it = s.cards[s.i], selected = LET[(it.optionOrder || [0, 1, 2, 3])[k]], ok = selected === it.card.answer;
    triggerHaptic(ok ? 'correct' : 'wrong');
    s.picked = k;
    s.answers.push({ item: it, ok: ok, selected: selected });
    if (ok) s.score++;
    var p = prog(it.deckId);
    p.cards[it.card.id] = StudyLogic.review(p.cards[it.card.id], ok, Date.now());
    trackStudied(1);
    S.pausedSession = MobileStudy.snapshot(s);
    save();
    renderVideoStudyModal();
  }

  function finishVideoStudy() {
    if (!V.videoStudy) return;
    var s = V.videoStudy;
    var isFirst = checkAndRecordFirstSessionToday();
    S.pausedSession = null;
    save();

    if (s.name === 'flash') {
      var learn = s.cards.filter(function (x) { return s.marks[x.card.id] === 'unknown'; });
      var known = s.cards.filter(function (x) { return s.marks[x.card.id] === 'known'; }).length;
      s.results = {
        name: 'results',
        kind: 'flash',
        known: known,
        learning: learn,
        skipped: s.cards.length - known - learn.length,
        all: s.cards,
        opts: s.opts,
        ids: s.ids,
        isFirstSessionToday: isFirst,
        returnToVideo: s.returnToVideo || null
      };
    } else {
      var per = {}, missed = [];
      s.answers.forEach(function (a) {
        var p = per[a.item.deckId] || (per[a.item.deckId] = { s: 0, t: 0 });
        p.t++;
        if (a.ok) p.s++;
        else missed.push(a.item);
      });
      var newBest = false;
      Object.keys(per).forEach(function (id) {
        var d = deck(id), p = per[id];
        if (!d || s.opts.saveBest === false || p.t < Math.min(10, d.cards.length)) return;
        var pct = Math.round(100 * p.s / p.t), pr = prog(id);
        if (!pr.best || pct > pr.best.pct) {
          pr.best = { pct: pct, score: p.s, total: p.t, date: Date.now() };
          newBest = true;
        }
      });
      s.results = {
        name: 'results',
        kind: 'quiz',
        score: s.score,
        total: s.answers.length,
        missed: missed,
        newBest: newBest,
        all: s.cards,
        opts: s.opts,
        ids: s.ids,
        isFirstSessionToday: isFirst,
        returnToVideo: s.returnToVideo || null
      };
    }
    renderVideoStudyModal();
  }

  function closeVideoStudyModal() {
    if (!V.videoStudy) {
      closeModal();
      return;
    }
    if (!V.videoStudy.results) {
      S.pausedSession = MobileStudy.snapshot(V.videoStudy);
      save();
      scheduleCloudProgressSync(true);
      toast('Study paused. Your progress is saved.');
    }
    V.videoStudy = null;
    closeModal();
    syncVideoStudyResume();
    returnToLessonVideo(true);
  }

  function begin(mode, cards, o, ids, returnToVideo, approved) {
    o = Object.assign({}, o || {});
    if (!approved) {
      o.sessionScopeKey = MobileStudy.sessionScopeKey(mode, cards, o, ids);
      confirmSessionStart({ name: mode, cards: cards, opts: o, ids: ids }, function () { begin(mode, cards, o, ids, returnToVideo, true); });
      return;
    }
    if (mode === 'flash' && /^(chapter|video)$/.test(o.studySource || '')) S.settings.shuffle = o.shuf;
    if (mode === 'exam') cards = StudyLogic.examQuestions(cards, o.limit);
    if (mode === 'quiz' || mode === 'exam') {
      cards = cards.map(function (it) { return { deckId: it.deckId, card: it.card, optionOrder: shuffle([0, 1, 2, 3]) }; });
      if (mode === 'quiz' && o.limit && o.limit < cards.length) cards = cards.slice(0, o.limit);
    }
    var session = { name: mode, cards: cards, i: 0, flipped: false, picked: null, score: 0, answers: [], marks: {}, opts: o, ids: ids, startedAt: Date.now(), returnToVideo: returnToVideo || null };
    if (mode === 'exam') session.remaining = o.duration;
    go(session);
    saveActiveSession();
    if (mode === 'exam') startExamTimer();
  }
  function stopExamTimer() { if (examTimer !== null) { clearInterval(examTimer); examTimer = null; } }
  function startExamTimer() {
    stopExamTimer();
    V.remaining = Number.isFinite(V.remaining) ? V.remaining : V.opts.duration;
    V.deadline = Date.now() + V.remaining;
    examTimer = setInterval(function () {
      if (V.name !== 'exam') return stopExamTimer();
      V.remaining = Math.max(0, V.deadline - Date.now());
      var clock = document.getElementById('exam-clock');
      if (clock) { clock.textContent = formatClock(V.remaining); clock.setAttribute('aria-label', 'Time remaining ' + formatClock(V.remaining)); }
      if (!V.remaining) finishExam(true);
    }, 1000);
  }
  function mark(it, value) {
    var p = prog(it.deckId);
    p.cards[it.card.id] = StudyLogic.review(p.cards[it.card.id], value === 'known', Date.now());
    trackStudied(1);
    save();
  }

  function todayString(ts) {
    var ms = Number.isFinite(ts) ? ts : (typeof Date !== 'undefined' && Date.now ? Date.now() : 0);
    if (typeof Date === 'function') {
      try {
        var d = new Date(ms);
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      } catch (e) {}
    }
    var days = Math.floor(ms / 86400000);
    var z = days + 719468;
    var era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
    var doe = z - era * 146097;
    var yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    var y = yoe + era * 400;
    var doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    var mp = Math.floor((5 * doy + 2) / 153);
    var dNum = doy - Math.floor((153 * mp + 2) / 5) + 1;
    var mNum = mp < 10 ? mp + 3 : mp - 9;
    if (mNum <= 2) y++;
    return y + '-' + String(mNum).padStart(2, '0') + '-' + String(dNum).padStart(2, '0');
  }

  function checkAndRecordFirstSessionToday() {
    var todayStr = todayString();
    if (!S.streak) S.streak = { lastStreakDate: null };
    if (S.streak.lastStreakDate === todayStr) {
      return false;
    }
    S.streak.lastStreakDate = todayStr;
    save();
    return true;
  }

  function finishFlash() {
    var learn = V.cards.filter(function (x) { return V.marks[x.card.id] === 'unknown'; }), known = V.cards.filter(function (x) { return V.marks[x.card.id] === 'known'; }).length;
    var isFirst = checkAndRecordFirstSessionToday();
    S.pausedSession = null; save();
    go({ name: 'results', kind: 'flash', known: known, learning: learn, skipped: V.cards.length - known - learn.length, all: V.cards, opts: V.opts, ids: V.ids, isFirstSessionToday: isFirst, returnToVideo: V.returnToVideo || null });
  }
  function finishQuiz() {
    var per = {}, missed = [];
    V.answers.forEach(function (a) { var p = per[a.item.deckId] || (per[a.item.deckId] = { s: 0, t: 0 }); p.t++; if (a.ok) p.s++; else missed.push(a.item); });
    var newBest = false;
    Object.keys(per).forEach(function (id) {
      var d = deck(id), p = per[id]; if (!d || V.opts.saveBest === false || p.t < Math.min(10, d.cards.length)) return;
      var pct = Math.round(100 * p.s / p.t), pr = prog(id);
      if (!pr.best || pct > pr.best.pct) { pr.best = { pct: pct, score: p.s, total: p.t, date: Date.now() }; newBest = true; }
    });
    var isFirst = checkAndRecordFirstSessionToday();
    S.pausedSession = null; save();
    go({ name: 'results', kind: 'quiz', score: V.score, total: V.answers.length, missed: missed, newBest: newBest, all: V.cards, opts: V.opts, ids: V.ids, isFirstSessionToday: isFirst, returnToVideo: V.returnToVideo || null });
  }
  function finishExam(expired) {
    if (V.name !== 'exam') return;
    stopExamTimer();
    var answers = {};
    V.answers.forEach(function (answer) { answers[answer.item.deckId + '|' + answer.item.card.id] = answer; });
    var review = V.cards.map(function (item) {
      var answer = answers[item.deckId + '|' + item.card.id];
      if (!answer) {
        var p = prog(item.deckId);
        p.cards[item.card.id] = StudyLogic.review(p.cards[item.card.id], false, Date.now());
        trackStudied(1);
      }
      return { item: item, selected: answer ? answer.selected : null, ok: !!(answer && answer.ok) };
    });
    var isFirst = checkAndRecordFirstSessionToday();
    S.pausedSession = null; save();
    go({ name: 'results', kind: 'exam', score: V.score, total: V.cards.length, answered: V.answers.length, expired: !!expired, review: review, isFirstSessionToday: isFirst });
  }

  /* ---------- import ---------- */
  function readFiles(files) {
    var list = Array.from(files); IMP = { decks: [], errors: [], warnings: [], text: IMP.text, parsed: true, backup: null };
    if (list.some(function (f) { return /\.json$/i.test(f.name); })) {
      if (list.length !== 1) { IMP.errors.push({ message: 'Restore one JSON backup at a time.' }); render(true); return; }
      list[0].text().then(function (text) { try { IMP.backup = validateBackup(text); } catch (e) { IMP.errors.push({ message: e.message || 'Could not read this backup.' }); } render(true); }, function () { IMP.errors.push({ message: 'Could not read that backup file.' }); render(true); });
      return;
    }
    Promise.all(list.map(function (f) { return f.text().then(function (t) { return { name: f.name, text: t }; }); })).then(function (rs) {
      rs.forEach(function (r) { merge(P.parseDecks(r.text, { fallbackTitle: r.name.replace(/\.[^.]+$/, '') }), rs.length > 1 ? r.name + ': ' : ''); });
      render(true);
    }, function () { toast('Could not read that file.'); });
  }
  function merge(res, pre) {
    IMP.decks = IMP.decks.concat(res.decks);
    res.errors.forEach(function (e) { IMP.errors.push({ message: pre + e.message }); });
    res.warnings.forEach(function (e) { IMP.warnings.push({ message: pre + e.message }); });
  }

  /* ---------- events ---------- */
  document.addEventListener('pointerover', function (e) {
    if (e.pointerType === 'touch') return;
    var target = e.target && e.target.closest ? e.target : null;
    if (!target) return;
    var wrapper = target.closest('.bible-reference-wrap');
    if (activeBiblePreview && (wrapper === activeBiblePreview.wrapper || activeBiblePreview.preview.contains(target)) && biblePreviewCloseTimer) {
      window.clearTimeout(biblePreviewCloseTimer); biblePreviewCloseTimer = null;
    }
    var link = target.closest('.bible-reference-link');
    if (link && link !== suppressBiblePreviewHover) openBiblePreview(link, false);
  });
  document.addEventListener('pointerout', function (e) {
    var target = e.target && e.target.closest ? e.target : null;
    if (suppressBiblePreviewHover && target && target.closest('.bible-reference-link') === suppressBiblePreviewHover && !suppressBiblePreviewHover.contains(e.relatedTarget)) suppressBiblePreviewHover = null;
    if (!target || !activeBiblePreview) return;
    var wrapper = target.closest('.bible-reference-wrap');
    if ((wrapper !== activeBiblePreview.wrapper && !activeBiblePreview.preview.contains(target)) || isWithinActiveBiblePreview(e.relatedTarget)) return;
    scheduleBiblePreviewClose();
  });
  document.addEventListener('pointermove', function (e) {
    if (suppressBiblePreviewHover && !suppressBiblePreviewHover.contains(e.target)) suppressBiblePreviewHover = null;
  });
  document.addEventListener('focusin', function (e) {
    var target = e.target && e.target.closest ? e.target : null;
    if (!target) return;
    if (target === suppressBiblePreviewFocus) { suppressBiblePreviewFocus = null; return; }
    var wrapper = target.closest('.bible-reference-wrap');
    if (activeBiblePreview && (wrapper === activeBiblePreview.wrapper || activeBiblePreview.preview.contains(target)) && biblePreviewCloseTimer) {
      window.clearTimeout(biblePreviewCloseTimer); biblePreviewCloseTimer = null;
    }
    var link = target.closest('.bible-reference-link');
    if (link) { suppressBiblePreviewHover = null; openBiblePreview(link, false); }
  });
  document.addEventListener('focusout', function (e) {
    var target = e.target && e.target.closest ? e.target : null;
    if (!target || !activeBiblePreview) return;
    var wrapper = target.closest('.bible-reference-wrap');
    if ((wrapper !== activeBiblePreview.wrapper && !activeBiblePreview.preview.contains(target)) || isWithinActiveBiblePreview(e.relatedTarget)) return;
    scheduleBiblePreviewClose();
  });
  document.addEventListener('pointerdown', function (e) {
    if (activeBiblePreview && !isWithinActiveBiblePreview(e.target)) closeBiblePreview(false, true);
  });

  document.addEventListener('click', function (e) {
    var target = e.target && e.target.closest ? e.target : null;
    if (!target) return;
    if (target.closest('[data-bible-preview-close]')) {
      e.preventDefault(); closeBiblePreview(true, true); return;
    }
    var link = target.closest('.bible-reference-link');
    if (!link) return;
    e.preventDefault();
    if (activeBiblePreview && activeBiblePreview.link === link && activeBiblePreview.pinned) closeBiblePreview(false, true);
    else openBiblePreview(link, true);
  });
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('resize', repositionActiveBiblePreview);
    window.addEventListener('scroll', repositionActiveBiblePreview, true);
    if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
      window.visualViewport.addEventListener('resize', repositionActiveBiblePreview);
      window.visualViewport.addEventListener('scroll', repositionActiveBiblePreview);
    }
  }

  document.addEventListener('click', function (e) {
    if (e.target.closest('.bible-reference-wrap')) return;
    var flipSurface = e.target.closest('[data-flip-surface]');
    if (flipSurface && !e.target.closest('a, button, input, select, textarea, details, [contenteditable="true"]')) {
      if (V.videoStudy) {
        V.videoStudy.flipped = false;
        S.pausedSession = MobileStudy.snapshot(V.videoStudy);
        save();
        renderVideoStudyModal();
      } else {
        V.flipped = false;
        saveActiveSession();
        render(true);
      }
      return;
    }
    var t = e.target.closest('[data-act]'); if (!t) return;
    var a = t.dataset.act, d;
    if ((a.indexOf('onboarding-') === 0 || a === 'retake-onboarding') && requestedStorageOwnerId !== activeStorageOwnerId) {
      toast('Your profile is loading. Try again shortly.'); return;
    }
    switch (a) {
      case 'home': closeModal(); go({ name: 'home' }); break;
      case 'open-book':
        if (V.name === 'journey') journeyReturnBookKey = t.dataset.id;
        go({ name: 'book', id: t.dataset.id }); break;
      case 'open-chapter':
        if (V.name === 'journey') journeyReturnDeckId = t.dataset.id;
        else if (V.name === 'book') bookReturnDeckId = t.dataset.id;
        go({ name: 'chapter', id: t.dataset.id }); break;
      case 'setup-book':
        var targetSetupBook = triumph30BookByKey(t.dataset.id);
        if (targetSetupBook && targetSetupBook.deckIds.length) setup(t.dataset.mode, targetSetupBook.deckIds, null, targetSetupBook.title);
        break;
      case 'book-weak':
        var targetWeakBook = triumph30BookByKey(t.dataset.id);
        if (targetWeakBook) {
          var bookWeaks = bookWeakCards(targetWeakBook);
          if (!bookWeaks.length) { toast('No weak spots in this book yet. Practice questions first!'); return; }
          begin('quiz', shuffle(bookWeaks), { unk: false, limit: 0, shuf: true, saveBest: false }, targetWeakBook.deckIds);
        }
        break;
      case 'book-exam':
        var targetExamBook = triumph30BookByKey(t.dataset.id);
        if (targetExamBook && targetExamBook.deckIds.length) setupExam(targetExamBook.deckIds, false, 20, 30);
        break;
      case 'series-filter':
        seriesFilter = t.dataset.series || 'all';
        render(true);
        break;
      case 'lesson-detail-open': openLessonDetailSheet(t.dataset.id); break;
      case 'lesson-detail-prev':
      case 'lesson-detail-next': openLessonDetailSheet(t.dataset.id, a); break;
      case 'lesson-detail-study':
        closeModal();
        go({ name: 'chapter', id: t.dataset.id });
        break;
      case 'continue-watching':
        var continueVideos = lessonVideosForDeck(t.dataset.id), continueIndex = Number(t.dataset.index);
        if (Number.isInteger(continueIndex) && continueVideos[continueIndex]) go({ name: 'lesson-video', id: t.dataset.id, videoIndex: continueIndex, videoTime: Math.max(0, Number(t.dataset.time) || 0) });
        break;
      case 'open-lesson-video':
        var chapterVideos = lessonVideosForDeck(t.dataset.id), chapterVideoIndex = Number(t.dataset.index);
        go(t.dataset.index !== undefined && Number.isInteger(chapterVideoIndex) && chapterVideos[chapterVideoIndex]
          ? { name: 'lesson-video', id: t.dataset.id, videoIndex: chapterVideoIndex, videoTime: resumeTime(recordingPosition(chapterVideos[chapterVideoIndex])) }
          : lessonVideoVisitRoute(t.dataset.id, chapterVideos));
        break;
      case 'lesson-video-back':
        var leavingVideo = document.getElementById('lesson-video-player');
        rememberLessonVideoVisit(V.id, lessonVideosForDeck(V.id)[Number.isInteger(V.videoIndex) ? V.videoIndex : 0], leavingVideo ? leavingVideo.currentTime : undefined);
        if (leavingVideo) leavingVideo.pause();
        go({ name: 'chapter', id: t.dataset.id || V.id });
        break;
      case 'lesson-video-select':
        if (lessonVideosForDeck(V.id)[+t.dataset.index] && +t.dataset.index !== V.videoIndex) {
          var videoNavigationDirection = t.dataset.videoNav || '';
          var currentLessonPlayer = document.getElementById('lesson-video-player');
          if (currentLessonPlayer) currentLessonPlayer.pause();
          V.videoIndex = +t.dataset.index;
          V.videoTime = resumeTime(recordingPosition(lessonVideosForDeck(V.id)[V.videoIndex]));
          syncHashWithView(V, false);
          render(true);
          restoreLessonVideoSelectionFocus(videoNavigationDirection);
        }
        break;
      case 'lesson-video-previous-lesson':
        openPreviousLesson();
        break;
      case 'lesson-video-next-lesson':
        openNextLesson();
        break;
      case 'watch-tool':
        selectWatchTool(t.dataset.tool, false);
        break;
      case 'video-ticket-retry':
        if (account && typeof account.preparePlaybackTicket === 'function' && V.name === 'lesson-video' && lessonVideosForDeck(V.id)[V.videoIndex] && lessonVideosForDeck(V.id)[V.videoIndex].id === t.dataset.videoId) {
          t.disabled = true;
          account.preparePlaybackTicket(t.dataset.videoId, true).then(function () {
            accountStatus = account.status();
            if (V.name === 'lesson-video' && lessonVideosForDeck(V.id)[V.videoIndex] && lessonVideosForDeck(V.id)[V.videoIndex].id === t.dataset.videoId) render(true);
          });
        }
        break;
      case 'study-return-video':
        if (isStudySession(V.name) && V.returnToVideo) {
          var returnContext = V.returnToVideo;
          if (V.name === 'exam') stopExamTimer();
          S.pausedSession = MobileStudy.snapshot(V);
          save();
          go({ name: 'lesson-video', id: returnContext.deckId, videoIndex: returnContext.videoIndex, videoTime: returnContext.currentTime });
        }
        break;
      case 'lesson-video-return':
        returnToLessonVideo(true);
        break;
      case 'lesson-transcript-seek':
        var transcriptVideo = document.getElementById('lesson-video-player'), seekTime = Number(t.dataset.time);
        seekLessonTranscript(transcriptVideo, t.closest('.lesson-transcript'), seekTime);
        break;
      case 'seek-video-reference':
        var refDeckId = t.dataset.deckId;
        var refVideoId = t.dataset.videoId;
        var targetTime = Number(t.dataset.time);
        if (!Number.isFinite(targetTime) || targetTime < 0) targetTime = 0;

        if (V.videoStudy) {
          var vPlayer = document.getElementById('lesson-video-player');
          var activeVideos = lessonVideosForDeck(V.id);
          var currentVideoObj = activeVideos[Number.isInteger(V.videoIndex) ? V.videoIndex : 0];

          if (vPlayer && currentVideoObj && currentVideoObj.id === refVideoId) {
            closeVideoStudyModal();
            try {
              vPlayer.currentTime = targetTime;
              vPlayer.play().catch(function () {});
              vPlayer.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } catch (e) {}
            break;
          }

          closeVideoStudyModal();
          var newIdx = 0;
          activeVideos.forEach(function (v, idx) {
            if (v.id === refVideoId) newIdx = idx;
          });
          go({ name: 'lesson-video', id: refDeckId || V.id, videoIndex: newIdx, videoTime: targetTime, autoPlayVideo: true });
          break;
        }
        if (isStudySession(V.name)) {
          if (V.name === 'exam') stopExamTimer();
          S.pausedSession = MobileStudy.snapshot(V);
          save();
        }

        var targetDeckVideos = lessonVideosForDeck(refDeckId);
        var targetVideoIdx = 0;
        targetDeckVideos.forEach(function (v, idx) {
          if (v.id === refVideoId) targetVideoIdx = idx;
        });

        go({
          name: 'lesson-video',
          id: refDeckId,
          videoIndex: targetVideoIdx,
          videoTime: targetTime,
          autoPlayVideo: true
        });
        break;
      case 'resume-paused-study':
        resumeStudySession();
        break;
      case 'chapter-info':
        openLessonDetailSheet(t.dataset.id);
        break;
      case 'chapter-menu':
        var menuDeck = deck(t.dataset.id);
        if (menuDeck) {
          openModal('<div class="scrim" data-act="close"></div><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="chapter-menu-title">' +
            '<h2 id="chapter-menu-title">' + esc(MobileStudy.parseChapterTitle(menuDeck.title).topic) + '</h2>' +
            '<div class="chapter-menu-list">' +
              '<button class="btn full" data-act="edit" data-id="' + menuDeck.id + '">Edit Deck Questions</button>' +
              '<button class="btn full" data-act="export" data-id="' + menuDeck.id + '">Export Deck as .txt</button>' +
              '<button class="btn full danger" data-act="ddel" data-id="' + menuDeck.id + '">Delete Deck</button>' +
            '</div>' +
            '<div class="row end" style="margin-top:14px"><button class="btn ghost" data-act="close">Cancel</button></div>' +
          '</div>');
        }
        break;
      case 'chapter-weak':
        var cwDeck = deck(t.dataset.id);
        if (cwDeck) {
          var cwCards = StudyLogic.weakSpots(cwDeck.cards.map(function (c) { return { deckId: cwDeck.id, card: c, record: prog(cwDeck.id).cards[c.id] }; }), 10);
          if (!cwCards.length) {
            toast('No weak spots for this chapter yet. Practice questions first!');
            return;
          }
          begin('quiz', shuffle(cwCards), { unk: false, limit: 0, shuf: true, saveBest: false }, [cwDeck.id]);
        }
        break;
      case 'chapter-exam':
        var ceDeck = deck(t.dataset.id);
        if (ceDeck) setupExam([ceDeck.id], false, 20, 15);
        break;

      case 'nav-tab':
        closeModal();
        if (t.dataset.tab) {
          var nextRoute = { name: t.dataset.tab };
          if (nextRoute.name === 'settings' && t.dataset.returnVideo) {
            nextRoute.returnToVideoId = t.dataset.returnVideo;
            nextRoute.returnVideoIndex = Number(t.dataset.returnVideoIndex) || 0;
            nextRoute.returnVideoAssetId = t.dataset.returnVideoAssetId || '';
            savePendingVideoReturn(nextRoute.returnToVideoId, nextRoute.returnVideoIndex, nextRoute.returnVideoAssetId);
          } else if (nextRoute.name !== 'settings' || V.name !== 'settings') {
            savePendingVideoReturn(null);
          }
          go(nextRoute);
        }
        break;
      case 'account-signout':
      case 'account-retry':
      case 'account-sync':
      case 'account-import':
      case 'account-video-session': accountAction(a); break;
      case 'set-theme':
        if (['auto', 'light', 'dark'].indexOf(t.dataset.theme) >= 0) {
          S.settings.theme = t.dataset.theme; applyTheme(); save(); render(true);
          var themeButton = app.querySelector('[data-act="set-theme"][data-theme="' + S.settings.theme + '"]');
          if (themeButton) themeButton.focus({ preventScroll: true });
        }
        break;
      case 'toggle-streak': S.settings.showStreak = S.settings.showStreak === false; save(); render(true); break;
      case 'toggle-shuffle': S.settings.shuffle = !S.settings.shuffle; save(); render(true); break;
      case 'toggle-draft-devotionals':
        S.settings.showDraftDevotionals = !S.settings.showDraftDevotionals;
        save(); render(true);
        toast(S.settings.showDraftDevotionals ? 'Draft devotionals enabled' : 'Draft devotionals hidden');
        break;
      case 'dismiss-devotions':
        if (!S.devotions) S.devotions = { read: {}, saved: {}, carouselHiddenOn: null };
        S.devotions.carouselHiddenOn = todayString();
        save(); render(true);
        toast('Devotionals hidden until tomorrow.');
        break;
      case 'open-devotional':
        if (t.dataset.id) go({ name: 'devotional', id: t.dataset.id, expanded: false });
        break;
      case 'close-devotional':
        go({ name: 'home' });
        break;
      case 'toggle-devotion-expand':
        V.expanded = !V.expanded;
        render(true);
        break;
      case 'devotion-toggle-save':
        var saveId = t.dataset.id;
        if (!S.devotions) S.devotions = { read: {}, saved: {}, carouselHiddenOn: null };
        if (!S.devotions.saved) S.devotions.saved = {};
        S.devotions.saved[saveId] = !S.devotions.saved[saveId];
        save(); render(true);
        toast(S.devotions.saved[saveId] ? 'Saved to bookmarks' : 'Removed from bookmarks');
        break;
      case 'devotion-share':
        var shareId = t.dataset.id;
        var toShare = DEVOTIONALS.filter(function (x) { return x.id === shareId; })[0];
        if (toShare) shareDevotional(toShare);
        break;
      case 'devotion-mark-read':
        var readId = t.dataset.id;
        if (!S.devotions) S.devotions = { read: {}, saved: {}, carouselHiddenOn: null };
        if (!S.devotions.read) S.devotions.read = {};
        S.devotions.read[readId] = Date.now();
        if (!S.completedToday) S.completedToday = {};
        S.completedToday.devotion = true;
        triggerHaptic('correct');
        save(); render(true);
        toast('Marked as read! Great step in your spiritual rhythm.');
        break;
      case 'devotion-study-lesson':
        var lessonDeckId = t.dataset.id;
        if (lessonDeckId) go({ name: 'chapter', id: lessonDeckId });
        break;
      case 'streak-info':
        go({ name: 'streak', returnTo: 'home' });
        break;
      case 'results-continue':
        if (V.videoStudy) {
          closeVideoStudyModal();
          break;
        }
        if (V.isFirstSessionToday && S.settings.showStreak !== false) {
          go({ name: 'streak', returnTo: 'home' });
        } else {
          go({ name: 'home' });
        }
        break;
      case 'close-video-study':
        closeVideoStudyModal();
        break;
      case 'resume-video-study':
        resumeStudySession();
        break;
      case 'resume-unfinished-session':
        var resumeUnfinished = pendingSessionResume;
        pendingSessionStart = null; pendingSessionResume = null;
        closeModal();
        if (resumeUnfinished) resumeUnfinished();
        break;
      case 'replace-unfinished-session':
        var replaceUnfinished = pendingSessionStart;
        pendingSessionStart = null; pendingSessionResume = null;
        closeModal();
        if (replaceUnfinished) replaceUnfinished();
        break;
      case 'results-return-video':
        if (V.videoStudy) {
          closeVideoStudyModal();
        } else if (V.returnToVideo) {
          go({ name: 'lesson-video', id: V.returnToVideo.deckId, videoIndex: V.returnToVideo.videoIndex, videoTime: V.returnToVideo.currentTime });
        }
        break;
      case 'close-streak':
        go({ name: V.returnTo || 'home' });
        break;
      case 'onboarding-customize':
        V.step = 1; saveOnboardingDraft(); render();
        break;
      case 'onboarding-back':
        V.step = 0; saveOnboardingDraft(); render();
        break;
      case 'onboarding-start':
        startOnboardingStudy();
        break;
      case 'onboarding-browse':
        finishOnboarding('journey');
        break;
      case 'onboarding-save':
        finishOnboarding('settings');
        break;
      case 'onboarding-cancel':
        S.onboardingDraft = null; save(true); go({ name: 'settings' });
        focusStudyPreferences();
        break;
      case 'onboarding-signin':
        saveOnboardingDraft(true); go({ name: 'settings', returnToOnboarding: true });
        break;
      case 'onboarding-return':
        go(S.onboarding.completed ? { name: 'home' } : onboardingView(false));
        break;
      case 'onboarding-retry':
        window.location.reload();
        break;
      case 'retake-onboarding':
        go(onboardingView(true)); saveOnboardingDraft();
        break;


      case 'close': closeModal(); break;
      case 'askok': var fn = pendingAsk; closeModal(); if (fn) fn(); break;
      case 'theme': S.settings.theme = { auto: 'light', light: 'dark', dark: 'auto' }[S.settings.theme]; applyTheme(); save(); render(true); break;
      case 'toggle-rocket': toggleRocketMenu(t); break;
      case 'close-rocket': closeRocketMenu(); break;
      case 'rocket-flash': openRocketPractice('flash'); break;
      case 'rocket-quiz': openRocketPractice('quiz'); break;
      case 'rocket-challenge': closeRocketMenu(); startChallenge(); break;
      case 'rocket-exam': openRocketPractice('exam'); break;
      case 'close-picker': closeLessonPicker(); break;
      case 'setup': setup(t.dataset.mode, t.dataset.id, t.dataset.videoId); break;
      case 'picker-multi':
        V.pickerMulti = !V.pickerMulti;
        if (!V.pickerMulti && SEL.size > 1) SEL = new Set([Array.from(SEL).pop()]);
        render(true);
        break;
      case 'picker-cover':
        var pickerId = t.dataset.id;
        if (pickerId === '__mixed__') {
          V.pickerMixed = !V.pickerMixed;
          if (V.pickerMixed) SEL.clear();
        } else if (pickerId === '__all__') {
          V.pickerMixed = false;
          var pickerAllSelected = pickerSelection().allSelected;
          SEL = pickerAllSelected ? new Set() : new Set(S.decks.filter(function (item) { return item.cards.length; }).map(function (item) { return item.id; }));
        } else {
          var pickerDeck = deck(pickerId);
          if (!pickerDeck || !pickerDeck.cards.length) break;
          V.pickerMixed = false;
          if (!V.pickerMulti) {
            var wasOnlySelection = SEL.size === 1 && SEL.has(pickerId);
            SEL.clear();
            if (!wasOnlySelection) SEL.add(pickerId);
          } else if (SEL.has(pickerId)) SEL.delete(pickerId); else SEL.add(pickerId);
        }
        render(true);
        break;
      case 'picker-start':
        if (!pickerSelection().ready) toast('Choose a lesson with available cards before continuing.');
        else if (V.pickerMixed) startChallenge(null, V.mode === 'quiz' ? 'quiz' : 'flash');
        else setup(V.mode === 'quiz' ? 'quiz' : 'flash', '*');
        break;
      case 'practice-mode':
        V.practiceMode = t.dataset.mode;
        if (V.practiceMode === 'challenge' && !SEL.size && !V.practiceMixed) S.decks.forEach(function (d) { if (d.cards.length) SEL.add(d.id); });
        closeModal();
        syncHashWithView(V, true);
        render(true);
        focusPracticeControl('practice-change-mode');
        break;
      case 'practice-choose-mode': openPracticeModeChooser(); break;
      case 'practice-choose-lessons': V.practiceCoverage = null; openPracticeCoverage(); break;
      case 'practice-draft-scope':
        if (!V.practiceCoverage) break;
        V.practiceCoverage.mixed = t.dataset.id === 'mixed';
        V.practiceCoverage.ids = t.dataset.id === 'all' ? S.decks.filter(function (d) { return d.cards.length; }).map(function (d) { return d.id; }) : [];
        openPracticeCoverage('[data-act="practice-draft-scope"][data-id="' + t.dataset.id + '"]', true);
        break;
      case 'practice-draft-book':
        if (!V.practiceCoverage) break;
        var draftBook = triumph30BookByKey(t.dataset.id);
        if (!draftBook) break;
        var availBookIds = draftBook.decks.filter(function (d) { return d.cards.length; }).map(function (d) { return d.id; });
        var allInDraft = availBookIds.length > 0 && availBookIds.every(function (id) { return V.practiceCoverage.ids.indexOf(id) >= 0; });
        V.practiceCoverage.mixed = false;
        V.practiceCoverage.openBooks = V.practiceCoverage.openBooks || Object.create(null);
        V.practiceCoverage.openBooks[draftBook.key] = true;
        if (allInDraft) {
          V.practiceCoverage.ids = V.practiceCoverage.ids.filter(function (id) { return availBookIds.indexOf(id) < 0; });
        } else {
          availBookIds.forEach(function (id) {
            if (V.practiceCoverage.ids.indexOf(id) < 0) V.practiceCoverage.ids.push(id);
          });
        }
        openPracticeCoverage('[data-act="practice-draft-book"][data-id="' + draftBook.key + '"]', true);
        break;
      case 'practice-use-lessons':
        if (!V.practiceCoverage) break;
        SEL = new Set(V.practiceCoverage.ids);
        V.practiceMixed = V.practiceCoverage.mixed;
        V.practiceMulti = V.practiceCoverage.multi;
        V.practiceCoverage = null;
        closeModal(); render(true); focusPracticeControl('practice-change-lessons');
        break;
      case 'practice-start': startPracticeSession(); break;
      case 'due': startDue(); break;
      case 'daily-study': startDailyStudy(); break;
      case 'resume-study': resumeStudySession(); break;
      case 'pause-session': pauseStudySession(); break;
      case 'discard-study': ask('End this saved study session? Your completed card progress will remain saved.', 'End session', discardPausedSession); break;
      case 'weak': startWeakSpots(); break;
      case 'exam': setupExam(); break;
      case 'start': start(); break;
      case 'import': IMP = { decks: [], errors: [], warnings: [], text: '', parsed: false, backup: null }; go({ name: 'import' }); break;
      case 'backup': resetBackupReminder(); exportBackup(); render(true); break;
      case 'backup-dismiss': resetBackupReminder(); render(true); break;
      case 'update-app':
        if (waitingWorker && !updateApplying) {
          var updateTarget = waitingWorker;
          updateDeferred = false;
          updateApplying = true;
          render(true);
          save().then(function (result) {
            if (!result || !result.ok) {
              updateApplying = false;
              reloadForUpdate = false;
              render(true);
              toast('The update is paused because your study data could not be saved. Export a backup before trying again.');
              return;
            }
            try {
              reloadForUpdate = true;
              updateTarget.postMessage({ type: 'SKIP_WAITING' });
            } catch (error) {
              updateApplying = false;
              reloadForUpdate = false;
              render(true);
              toast('The update could not start. Your saved study data is safe.');
            }
          });
        }
        break;
      case 'defer-update': updateDeferred = true; render(true); break;
      case 'iparse': var txt = document.getElementById('paste').value; IMP = { decks: [], errors: [], warnings: [], text: txt, parsed: true, backup: null }; merge(P.parseDecks(txt, { fallbackTitle: 'Pasted deck' }), ''); render(true); break;
      case 'isave':
        var n = 0; IMP.decks.forEach(function (x) { if (x.questions.length) { addParsed(x, false); n++; } }); save(); toast('Saved ' + plural(n, 'deck')); go({ name: 'home' }); break;
      case 'restore': if (IMP.backup) ask('Replace all current decks, progress, and preferences with the selected backup?', 'Restore backup', function () { S = IMP.backup; S.pausedSession = null; SEL.clear(); homeFilter = ''; preserveStorage = false; applyDataMigrations(); save(); applyTheme(); IMP = { decks: [], errors: [], warnings: [], text: '', parsed: false, backup: null }; toast('Backup restored.'); go({ name: 'home' }); }); break;
      case 'exportall': download('all-decks.txt', P.serializeDecks(S.decks)); break;
      case 'edit': go({ name: 'edit', id: t.dataset.id, editing: null, filter: '' }); break;
      case 'export': exportDeck(deck(V.id)); break;
      case 'ddel': d = deck(V.id); ask('Delete "' + (MobileStudy.parseChapterTitle(d.title).topic || d.title) + '" and its progress? Export it first if you want to keep a copy.', 'Delete deck', function () { S.decks = S.decks.filter(function (x) { return x.id !== d.id; }); delete S.progress[d.id]; SEL.delete(d.id); save(); go({ name: 'home' }); }); break;
      case 'cnew': V.editing = 'new'; render(true); break;
      case 'cedit': V.editing = +t.dataset.i; render(true); break;
      case 'ccancel': V.editing = null; render(true); break;
      case 'csave': saveCard(); break;
      case 'cdel': d = deck(V.id); var ci = +t.dataset.i; ask('Delete question ' + (ci + 1) + '?', 'Delete card', function () { var c = d.cards.splice(ci, 1)[0], p = prog(d.id); delete p.cards[c.id]; p.best = null; V.editing = null; save(); render(true); }); break;
      case 'flip':
        if (V.videoStudy) {
          V.videoStudy.flipped = !V.videoStudy.flipped;
          S.pausedSession = MobileStudy.snapshot(V.videoStudy);
          save();
          renderVideoStudyModal();
        } else {
          V.flipped = !V.flipped;
          saveActiveSession();
          render(true);
        }
        break;
      case 'mark':
        if (V.videoStudy) {
          if (!V.videoStudy.marks[V.videoStudy.cards[V.videoStudy.i].card.id]) {
            mark(V.videoStudy.cards[V.videoStudy.i], t.dataset.v);
            V.videoStudy.marks[V.videoStudy.cards[V.videoStudy.i].card.id] = t.dataset.v;
          }
          stepVideoStudy(1);
        } else {
          if (!V.marks[V.cards[V.i].card.id]) {
            mark(V.cards[V.i], t.dataset.v);
            V.marks[V.cards[V.i].card.id] = t.dataset.v;
          }
          step(1);
        }
        break;
      case 'next':
        if (V.videoStudy) stepVideoStudy(1);
        else step(1);
        break;
      case 'prev':
        if (V.videoStudy) stepVideoStudy(-1);
        else step(-1);
        break;
      case 'pick':
        if (V.videoStudy) pickVideoStudy(+t.dataset.i);
        else pick(+t.dataset.i);
        break;
      case 'review':
        if (V.videoStudy && V.videoStudy.results) {
          var missed = V.videoStudy.results.kind === 'quiz' ? V.videoStudy.results.missed : V.videoStudy.results.learning;
          startVideoStudyModal('flash', shuffle(missed), {}, V.videoStudy.results.ids, V.videoStudy.results.returnToVideo);
        } else {
          begin('flash', shuffle(V.kind === 'quiz' ? V.missed : V.learning), {}, V.ids, V.returnToVideo);
        }
        break;
      case 'again':
        if (V.videoStudy && V.videoStudy.results) {
          var allCards = V.videoStudy.results.all;
          var nextMode = V.videoStudy.results.kind === 'quiz' ? 'quiz' : 'flash';
          startVideoStudyModal(nextMode, nextMode === 'quiz' ? shuffle(allCards) : allCards, V.videoStudy.results.opts, V.videoStudy.results.ids, V.videoStudy.results.returnToVideo);
        } else {
          var all = V.all;
          begin(V.kind === 'quiz' ? 'quiz' : 'flash', V.kind === 'quiz' ? shuffle(all) : all, V.opts, V.ids, V.returnToVideo);
        }
        break;
    }
  });
  function step(dir) {
    var n = V.i + dir;
    if (n >= V.cards.length) return V.name === 'flash' ? finishFlash() : (V.name === 'exam' ? finishExam(false) : finishQuiz());
    if (n < 0) return;
    V.i = n; V.flipped = false; V.picked = MobileStudy.answeredOptionIndex(V); saveActiveSession(); render();
  }
  function pick(k) {
    if (V.picked !== null || MobileStudy.answeredOptionIndex(V) !== null) return;
    try { window.localStorage.setItem('cci_seen_answer_tooltip', 'true'); } catch (e) {}
    var it = V.cards[V.i], selected = LET[(it.optionOrder || [0, 1, 2, 3])[k]], ok = selected === it.card.answer;
    triggerHaptic(ok ? 'correct' : 'wrong');
    V.picked = k; V.answers.push({ item: it, ok: ok, selected: selected }); if (ok) V.score++;
    var p = prog(it.deckId);
    p.cards[it.card.id] = StudyLogic.review(p.cards[it.card.id], ok, Date.now());
    trackStudied(1);
    S.pausedSession = MobileStudy.snapshot(V);
    save(); render(true);
  }
  function saveCard() {
    var f = app.querySelector('form'), q = f.q.value.trim(), o = [0, 1, 2, 3].map(function (k) { return f['o' + k].value.trim(); }), a = (f.querySelector('input[name=ans]:checked') || {}).value, explanation = f.explanation.value.trim(), ref = f.ref.value.trim(), bible = f.bible.value.trim();
    var err = !q ? 'Enter the question.' : o.some(function (x) { return !x; }) ? 'Fill in all four options.' : !a ? 'Select the correct answer.' : '';
    if (err) { document.getElementById('ferr').textContent = err; return; }
    var d = deck(V.id);
    if (V.editing === 'new') { d.cards.push({ id: d.id + '.n' + uid(), question: q, options: o, answer: a, explanation: explanation, ref: ref, bible: bible }); prog(d.id).best = null; }
    else {
      var c = d.cards[V.editing], changed = c.question !== q || c.answer !== a || c.options.some(function (x, k) { return x !== o[k]; });
      if (changed) { delete prog(d.id).cards[c.id]; prog(d.id).best = null; }
      c.question = q; c.options = o; c.answer = a; c.explanation = explanation; c.ref = ref; c.bible = bible;
    }
    V.editing = null; save(); render(true); toast('Card saved');
  }
  function focusStudyPreferences() {
    var edit = app.querySelector('[data-act="retake-onboarding"]');
    if (edit && edit.focus) edit.focus({ preventScroll: true });
  }
  function commitOnboardingChoices(answers) {
    var selection = quickStartSelection(answers);
    S.onboarding = Object.assign({}, S.onboarding || MobileStudy.defaultOnboarding(false), {
      completed: true, startingLessonId: selection.deck ? selection.deck.id : null,
      sessionSize: selection.count || answers.sessionSize || 5,
      // Older app versions and plan calculations read this as a card count.
      dailyMinutes: selection.count || answers.sessionSize || 5
    });
    S.onboardingDraft = null;
    save(true);
  }
  function finishOnboarding(destination) {
    if (V.name !== 'onboarding' || requestedStorageOwnerId !== activeStorageOwnerId) return;
    commitOnboardingChoices(V.answers || onboardingView(!!V.editing).answers);
    go({ name: destination });
    if (destination === 'settings') { focusStudyPreferences(); toast('Study preferences saved'); }
  }
  function startOnboardingStudy() {
    if (V.name !== 'onboarding' || requestedStorageOwnerId !== activeStorageOwnerId) return;
    var answers = Object.assign({}, V.answers || onboardingView(false).answers);
    var selected = quickStartSelection(answers);
    if (!selected.count) { toast('Load study materials before starting.'); return; }
    var options = { unk: false, shuf: false, limit: selected.count,
      videoId: selected.video ? selected.video.id : null, studySource: selected.video ? 'video' : 'chapter' };
    var ids = [selected.deck.id];
    options.sessionScopeKey = MobileStudy.sessionScopeKey('flash', selected.cards, options, ids);
    // Complete setup only after any saved-session replacement has been approved.
    confirmSessionStart({ name: 'flash', cards: selected.cards, opts: options, ids: ids }, function () {
      commitOnboardingChoices(answers);
      begin('flash', selected.cards, options, ids, null, true);
    });
  }
  function updateOnboardingChoice(target) {
    if (V.name !== 'onboarding' || requestedStorageOwnerId !== activeStorageOwnerId) return;
    if (!V.answers) V.answers = onboardingView(!!V.editing).answers;
    if (target.id === 'onboarding-lesson') V.answers.startingLessonId = target.value;
    else V.answers.sessionSize = parseInt(target.value, 10);
    var selected = quickStartSelection(V.answers);
    V.answers.startingLessonId = selected.deck ? selected.deck.id : null;
    V.answers.sessionSize = selected.count || 5;
    saveOnboardingDraft();
    render(true);
    var focusId = target.id === 'onboarding-lesson' ? target.id : 'onboarding-size-' + selected.count;
    var replacement = document.getElementById(focusId);
    if (replacement && replacement.focus) replacement.focus({ preventScroll: true });
  }

  document.addEventListener('change', function (e) {
    var t = e.target;
    if ((t.id === 'practice-count' || t.id === 'practice-shuffle' || t.id === 'practice-skip') && V.name === 'practice') {
      var builderOptions = practiceSelection().options;
      if (t.id === 'practice-count') builderOptions.limit = Number(t.value);
      if (t.id === 'practice-shuffle') builderOptions.shuffle = t.checked;
      if (t.id === 'practice-skip') builderOptions.skip = t.checked;
      render(true);
    }
    else if (t.id === 'practice-coverage-multi' && V.name === 'practice' && V.practiceCoverage) {
      V.practiceCoverage.multi = t.checked;
      if (!t.checked && V.practiceCoverage.ids.length > 1) V.practiceCoverage.ids = [V.practiceCoverage.ids[V.practiceCoverage.ids.length - 1]];
      openPracticeCoverage('#practice-coverage-multi', true);
    }
    else if (t.dataset && t.dataset.practiceLesson && V.name === 'practice' && V.practiceCoverage) {
      var coverageDraft = V.practiceCoverage, selectedId = t.dataset.practiceLesson;
      var selectedLesson = deck(selectedId);
      if (!selectedLesson || !selectedLesson.cards.length) return;
      coverageDraft.mixed = false;
      coverageDraft.ids = coverageDraft.multi ? coverageDraft.ids.filter(function (id) { return id !== selectedId; }) : [];
      if (t.checked) coverageDraft.ids.push(selectedId);
      openPracticeCoverage(null, true);
      var changedLesson = Array.from(modal.querySelectorAll('[data-practice-lesson]')).find(function (input) { return input.dataset.practiceLesson === selectedId; });
      if (changedLesson) changedLesson.focus({ preventScroll: true });
    }
    else if (t.id === 'onboarding-lesson' || (t.dataset && 'onboardingSize' in t.dataset)) { updateOnboardingChoice(t); }
    else if (t.dataset && t.dataset.bibleVersion === 'default') {
      t.dataset.currentVersion = t.value;
      S.settings.bibleVersion = validBibleVersion(t.value);
      save();
      document.querySelectorAll('.bible-version-picker').forEach(updateBiblePickerNotice);
      toast('Default Bible translation saved');
    }
    else if (t.dataset && t.dataset.bibleVersion === 'preview' && activeBiblePreview) {
      t.dataset.currentVersion = t.value;
      t.dataset.userSelected = 'true';
      if (t.closest) updateBiblePickerNotice(t.closest('.bible-version-picker'));
      loadBiblePreviewText(activeBiblePreview.link, activeBiblePreview.preview, t.value);
    }
    else if (t.dataset && t.dataset.sel) { t.checked ? SEL.add(t.dataset.sel) : SEL.delete(t.dataset.sel); document.getElementById('bar').innerHTML = bar(); render(true); }
    else if (t.dataset && 'selall' in t.dataset) { SEL = t.checked ? new Set(S.decks.map(function (d) { return d.id; })) : new Set(); render(true); }
    else if (t.dataset && 'rename' in t.dataset) { var d = deck(V.id), v = t.value.trim(); if (v) { d.title = v; save(); toast('Renamed'); } else t.value = d.title; }
    else if (t.id === 'files' && t.files.length) { IMP.text = ''; readFiles(t.files); }
  });
  document.addEventListener('submit', function (e) {
    e.preventDefault();
    var form = e.target && e.target.matches && e.target.matches('[data-account-form]') ? e.target : null;
    if (!form) return;
    var submitter = e.submitter, action = submitter && submitter.value;
    if (action !== 'account-signin' && action !== 'account-signup') return;
    accountAction(action, form);
  });
  document.addEventListener('focusin', function (e) {
    if (e.target.matches && e.target.matches('[data-bible-version]')) loadBibleVersions();
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'practice-minutes' && V.name === 'practice') {
      practiceSelection().options.minutes = e.target.value;
      var builderState = practiceSelection();
      e.target.setAttribute('aria-invalid', String(!builderState.validTime));
      document.getElementById('practice-time-error').hidden = builderState.validTime;
      document.getElementById('practice-session-summary').textContent = builderState.summary;
      var builderStart = app.querySelector('[data-act="practice-start"]');
      if (builderStart) builderStart.disabled = !builderState.ready;
    } else if (e.target.id === 'account-password') {
      e.target.removeAttribute('aria-invalid');
    } else if (e.target.id === 'lesson-transcript-search') {
      var transcriptDetails = e.target.closest('.lesson-transcript');
      var transcriptCues = transcriptDetails && lessonTranscriptCache[transcriptDetails.dataset.transcriptUrl];
      if (transcriptDetails && transcriptCues) updateLessonTranscript(transcriptDetails, transcriptCues, e.target.value);
    } else if (e.target.id === 'filter') {
      V.filter = e.target.value; var f = V.filter.toLowerCase();
      app.querySelectorAll('.crow').forEach(function (r) { r.hidden = !!f && r.dataset.text.indexOf(f) < 0; });
    } else if (e.target.id === 'deck-search') {
      homeFilter = e.target.value.trim(); var q = homeFilter.toLowerCase(), visible = 0;
      if (hasTriumph30Books()) {
        var bookState = triumph30BookEntries();
        app.querySelectorAll('.journey-book-card[data-book-key]').forEach(function (r) {
          var book = bookState.books.find(function (b) { return b.key === r.dataset.bookKey; });
          if (!book) return;
          var directMatch = !q || book.title.toLowerCase().indexOf(q) >= 0 ||
            ('lesson ' + book.lessonNum).indexOf(q) >= 0 ||
            book.speakers.some(function (s) { return s.toLowerCase().indexOf(q) >= 0; });
          var chapterMatch = book.entries.some(function (entry) { return deckMatchesQuery(entry.deck, q); });
          r.hidden = !!q && !directMatch && !chapterMatch;
          if (!r.hidden) visible++;
        });
        app.querySelectorAll('.chapter-card[data-deck-name]').forEach(function (r) {
          var d = deck(r.dataset.id);
          r.hidden = !!(q && (!d || !deckMatchesQuery(d, q)));
          if (!r.hidden) visible++;
        });
        var searchMatches = renderTriumph30SearchMatches(bookState, q);
        var matchesEl = document.getElementById('journey-search-matches');
        if (matchesEl) {
          matchesEl.innerHTML = searchMatches.html;
          matchesEl.hidden = !searchMatches.count;
        }
        var bCount = document.getElementById('deck-result-count'), bNone = document.getElementById('search-empty');
        if (bCount) {
          bCount.textContent = q && searchMatches.count
            ? visible + ' ' + (visible === 1 ? 'lesson' : 'lessons') + ' · ' + searchMatches.count + ' ' + (searchMatches.count === 1 ? 'session' : 'sessions')
            : visible + ' ' + (visible === 1 ? 'lesson' : 'lessons');
        }
        if (bNone) bNone.classList.toggle('on', visible === 0);
        return;
      }
      app.querySelectorAll('.chapter-card[data-deck-name], .deck[data-deck-name]').forEach(function (r) {
        var matchTopic = r.dataset.deckName && r.dataset.deckName.indexOf(q) >= 0;
        var d = deck(r.dataset.id);
        var matchTitle = d && d.title.toLowerCase().indexOf(q) >= 0;
        var sectionNum = d && MobileStudy.parseChapterTitle(d.title).sectionNum;
        var matchNum = d && (('section ' + (sectionNum || '')).indexOf(q) >= 0 || ('lesson ' + (sectionNum || '')).indexOf(q) >= 0);
        var matchSeries = seriesFilter === 'all' || !r.dataset.series || r.dataset.series === seriesFilter;
        r.hidden = !matchSeries || (!!q && !matchTopic && !matchTitle && !matchNum);
        if (!r.hidden) visible++;
      });
      var count = document.getElementById('deck-result-count'), none = document.getElementById('search-empty');
      if (count) count.textContent = visible + ' ' + (visible === 1 ? 'lesson' : 'lessons');
      if (none) none.classList.toggle('on', visible === 0);
    }
  });
  document.addEventListener('toggle', function (e) {
    if (e.target.id === 'practice-more' && V.name === 'practice') { V.practiceMore = e.target.open; return; }
    if (e.target.classList && e.target.classList.contains('builder-book-group') && V.name === 'practice' && V.practiceCoverage) {
      V.practiceCoverage.openBooks = V.practiceCoverage.openBooks || Object.create(null);
      if (e.target.dataset && e.target.dataset.book) V.practiceCoverage.openBooks[e.target.dataset.book] = e.target.open;
      return;
    }
    var details = e.target && e.target.matches && e.target.matches('.lesson-transcript') ? e.target : null;
    if (!details || !details.open || details.dataset.loading === 'true' || details.dataset.loaded === 'true') return;
    details.dataset.loading = 'true';
    var status = details.querySelector('.lesson-transcript-status');
    if (status) status.textContent = 'Loading searchable transcript…';
    loadLessonTranscript(details.dataset.transcriptUrl).then(function (cues) {
      details.dataset.loading = 'false';
      details.dataset.loaded = 'true';
      // The learner may have typed while the transcript request was pending.
      var searchInput = details.querySelector('.lesson-transcript-body input');
      updateLessonTranscript(details, cues, searchInput ? searchInput.value : '');
    }).catch(function () {
      details.dataset.loading = 'false';
      if (status) status.textContent = 'The transcript could not be loaded. Close and reopen this section to try again.';
    });
  }, true);
  document.addEventListener('keydown', function (e) {
    var watchTab = e.target && e.target.closest ? e.target.closest('[role="tab"][data-act="watch-tool"]') : null;
    if (watchTab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) >= 0) {
      e.preventDefault();
      selectWatchTool(e.key === 'Home' ? 'transcript' : e.key === 'End' ? 'recordings' : (watchTab.dataset.tool === 'transcript' ? 'recordings' : 'transcript'), true);
      return;
    }
    if (e.key === 'Escape') {
      var navigationMenu = app.querySelector('.study-page-navigation[open]');
      if (navigationMenu && navigationMenu.open) {
        e.preventDefault(); navigationMenu.open = false;
        navigationMenu.querySelector('summary').focus(); return;
      }
    }
    if (e.key === 'Escape' && activeBiblePreview) {
      e.preventDefault(); closeBiblePreview(isWithinActiveBiblePreview(document.activeElement), true); return;
    }
    if (rocketMenuOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRocketMenu();
        return;
      }
      if (e.key === 'Tab') {
        var focusables = rocketFocusableControls();
        if (focusables.length) {
          var firstEl = focusables[0], lastEl = focusables[focusables.length - 1];
          if (focusables.indexOf(document.activeElement) < 0) {
            e.preventDefault();
            (e.shiftKey ? lastEl : firstEl).focus();
          } else if (e.shiftKey && document.activeElement === firstEl) {
            e.preventDefault();
            lastEl.focus();
          } else if (!e.shiftKey && document.activeElement === lastEl) {
            e.preventDefault();
            firstEl.focus();
          }
        }
        return;
      }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].indexOf(e.key) >= 0) {
        var menuItems = rocketFocusableControls().filter(function (button) { return button.id !== 'rocket-fab-btn'; });
        if (menuItems.length) {
          e.preventDefault();
          var currentItem = menuItems.indexOf(document.activeElement);
          var nextItem = e.key === 'Home' ? 0 : e.key === 'End' ? menuItems.length - 1
            : currentItem < 0 ? (e.key === 'ArrowUp' ? menuItems.length - 1 : 0)
            : (currentItem + (e.key === 'ArrowUp' ? -1 : 1) + menuItems.length) % menuItems.length;
          menuItems[nextItem].focus();
        }
        return;
      }
    }
    if (V.name === 'picker' && !modal.innerHTML && e.key === 'Escape') {
      e.preventDefault();
      closeLessonPicker();
      return;
    }
    if (modal.innerHTML && e.key === 'Escape') {
      e.preventDefault();
      if (pendingSessionStart || pendingSessionResume) return closeModal();
      if (V.videoStudy) return closeVideoStudyModal();
      return closeModal();
    }
    if (modal.innerHTML && e.key === 'Tab') {
      var focusable = Array.from(modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'));
      if (focusable.length) {
        var first = focusable[0], last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
      return;
    }
    if (pendingSessionStart || pendingSessionResume) return;
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable) return;
    if (activeBiblePreview && isWithinActiveBiblePreview(e.target)) return;
    // Native controls own their activation keys; quiz shortcuts must not replace
    // Enter on Close, a reference link, or the feedback-panel controls.
    var shortcutControl = e.target.closest('button, a, summary, [role="button"], [role="link"], [role="textbox"], [contenteditable]');
    if (V.videoStudy && !V.videoStudy.results) {
      if (V.videoStudy.name === 'flash') {
        if (e.key === 'ArrowRight') stepVideoStudy(1);
        else if (e.key === 'ArrowLeft') stepVideoStudy(-1);
        else if ((e.key === ' ' || e.key === 'Enter') && e.target.closest('button.flip[data-act="flip"], button.flip-cue-button')) {
          e.preventDefault();
          V.videoStudy.flipped = !V.videoStudy.flipped;
          S.pausedSession = MobileStudy.snapshot(V.videoStudy);
          save();
          renderVideoStudyModal();
        }
      } else if (V.videoStudy.name === 'quiz') {
        if (shortcutControl) return;
        var k = 'abcd'.indexOf(e.key.toLowerCase());
        if (k < 0) k = '1234'.indexOf(e.key);
        if (k >= 0 && V.videoStudy.picked === null) pickVideoStudy(k);
        else if ((e.key === 'Enter' || e.key === 'ArrowRight') && V.videoStudy.picked !== null) stepVideoStudy(1);
      }
      return;
    }
    if (modal.innerHTML) return;
    if (V.name === 'flash') {
      if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1);
      else if ((e.key === ' ' || e.key === 'Enter') && e.target.closest('button.flip[data-act="flip"], button.flip-cue-button')) { e.preventDefault(); V.flipped = !V.flipped; render(true); }
    } else if (V.name === 'quiz' || V.name === 'exam') {
      if (shortcutControl) return;
      var k = 'abcd'.indexOf(e.key.toLowerCase()); if (k < 0) k = '1234'.indexOf(e.key);
      if (k >= 0 && V.picked === null) pick(k); else if ((e.key === 'Enter' || e.key === 'ArrowRight') && V.picked !== null) step(1);
    }
  });
  var tx = 0, ty = 0;
  document.addEventListener('touchstart', function (e) { if (e.target.closest('.flip') && !e.target.closest('a, button')) { tx = e.touches[0].clientX; ty = e.touches[0].clientY; } else tx = 0; }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (!tx || (V.name !== 'flash' && (!V.videoStudy || V.videoStudy.name !== 'flash'))) return;
    var dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; tx = 0;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      e.preventDefault();
      if (V.videoStudy) stepVideoStudy(dx < 0 ? 1 : -1);
      else step(dx < 0 ? 1 : -1);
    }
  });

  function registerNativeNavigation() {
    if (!window.CciNative || !window.CciNative.isNative) return;
    window.CciNative.onBackButton(function () {
      if (modal.innerHTML) { closeModal(); return; }
      if (rocketMenuOpen) { closeRocketMenu(); return; }
      if (V.name === 'picker') { go({ name: V.from || 'home' }); return; }
      if (isStudySession(V.name)) { pauseStudySession(); return; }
      if (V.name === 'devotional') { go({ name: 'home' }); return; }
      if (V.name !== 'home') { go({ name: 'home' }); return; }
      window.CciNative.exitApp().catch(function () {});
    }).catch(function () {});
    window.CciNative.onAppStateChange(function (state) {
      if (!state.isActive && isStudySession(V.name)) pauseStudySession();
    }).catch(function () {});
  }

  async function removeRetiredLocalData() {
    function warn(message) {
      if (window.console && typeof window.console.warn === 'function') window.console.warn(message);
    }
    try {
      var result = await storageAdapter.removeRetiredSermonData();
      if (!result.ok) warn('Some retired local data could not be cleaned; cleanup will retry next launch.');
    } catch (error) {
      warn('Some retired local data could not be cleaned; cleanup will retry next launch.');
    }
    try {
      if (window.caches) await Promise.all(['cci-sermon-downloads-v1', 'cci-sermon-audio-v1'].map(function (name) { return window.caches.delete(name); }));
    } catch (error) {
      warn('Retired browser downloads could not be cleaned; cleanup will retry next launch.');
    }
    try {
      if (window.CciNative && window.CciNative.removeRetiredDownloads) await window.CciNative.removeRetiredDownloads();
    } catch (error) {
      warn('Retired native downloads could not be cleaned; cleanup will retry next launch.');
    }
  }

  function boot() {
    return Promise.all([
      standaloneEdition ? load() : removeRetiredLocalData().then(load),
      loadStarterText(),
      standaloneEdition ? [] : loadDevotionals(),
      (podcast || triumph30) ? [] : loadLessonVideos(),
      initializeAccount()
    ]).then(function (results) {
      var text = results[1];
      DEVOTIONALS = results[2] || [];
      LESSON_VIDEOS = results[3] || [];
      STARTER_DECKS = P.parseDecks(text).decks;
      var owner = accountStatus.user && accountStatus.user.id || null;
      function prepareLoadedState() {
        var wasFirstRun = !S.onboarding || !S.onboarding.completed;
        var reconcileStarters = S.seeded && S.dataVersion >= DATA_VERSION - 3;
        seed();
        if (reconcileStarters && syncStarterDecks()) save();
        return applyDataMigrations().then(function () {
          if (S.pausedSession) {
            var restoredSession = MobileStudy.restore(S.pausedSession, S.decks);
            S.pausedSession = restoredSession ? MobileStudy.snapshot(restoredSession) : null;
          }
          applyTheme();
          return wasFirstRun;
        });
      }
      var isFirstRun = false;
      return prepareLoadedState().then(function (firstRun) {
        isFirstRun = firstRun;
        if (!owner) return;
        guestProgressForImport = progressSnapshot();
        if (!ProgressSync.hasProgress(guestProgressForImport)) guestProgressForImport = null;
        return saveQueue.catch(function () {}).then(function () { return storageAdapter.load(owner); }).then(function (result) {
          preserveStorage = false;
          activeStorageOwnerId = owner;
          requestedStorageOwnerId = owner;
          storageOk = result.ok; storageBackend = result.backend; storageMessage = result.notice || '';
          loadSavedState(result.raw);
          return prepareLoadedState().then(function (accountFirstRun) { isFirstRun = accountFirstRun; });
        });
      }).then(function () {
        accountBootReady = true;
        if (!activeStorageOwnerId) { requestedStorageOwnerId = null; }
        var lessonVideoRoute = lessonVideoRouteFromSearch(window.location.search || '');
        if (lessonVideoRoute) {
          clearLessonVideoSearch(window.location.search || '');
          V = lessonVideoRoute;
          syncHashWithView(V, true);
        } else if (isFirstRun) {
          var setupReturn = S.onboardingDraft && S.onboardingDraft.accountReturn && /#\/settings$/.test(window.location.hash || '');
          V = setupReturn ? { name: 'settings', returnToOnboarding: true } : onboardingView(false);
          syncHashWithView(V, true);
        } else {
          var initialHash = (typeof window !== 'undefined' && window.location && typeof window.location.hash === 'string') ? window.location.hash : '';
          var route = hashToView(initialHash);
          if (route.name === 'study' || isStudySession(route.name)) {
            var restored = S.pausedSession ? MobileStudy.restore(S.pausedSession, S.decks) : null;
            if (restored) {
              V = restored;
              if (V.name === 'exam') startExamTimer();
              saveActiveSession();
              syncHashWithView(V, true);
            } else {
              var targetDeck = route.id && deck(route.id);
              V = targetDeck ? { name: 'chapter', id: targetDeck.id } : { name: 'home' };
              syncHashWithView(V, true);
            }
          } else if (route.name === 'results') {
            V = { name: 'home' };
            syncHashWithView(V, true);
          } else {
            V = route;
            syncHashWithView(V, true);
          }
        }
        render();
        registerServiceWorker();
        registerNativeNavigation();
      });
    });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', function () {
      if (accountStatus.user) syncCloudProgress();
    });
    window.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') checkpointPlayback(true);
      if (document.visibilityState === 'hidden' && cloudSyncTimer) syncCloudProgress();
    });
    window.addEventListener('pagehide', function () {
      checkpointPlayback(true);
      if (cloudSyncTimer) syncCloudProgress();
    });
  }
  boot();
})();
