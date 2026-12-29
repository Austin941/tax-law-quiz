(() => {
  "use strict";

  const STORAGE_KEY = "tax_law_quiz_state_v2";
  const CUSTOM_BANK_KEY = "tax_law_quiz_custom_bank_v1";
  const DISPLAY_KEYS = ["A", "B", "C", "D"];

  const ICON_CHECK =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  const ICON_X =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  const ICON_DOT =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="7"/></svg>';

  // =========================================================================
  // 1. State Initialization & Persistence
  // =========================================================================
  const defaultBank = window.TAX_QUIZ_DATA || {
    title: "所得稅法課後評量（1-109 題）",
    sourceFile: "1_109.md",
    totalCount: 0,
    questions: [],
  };

  function shuffleArray(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function loadCustomBank() {
    try {
      const raw = localStorage.getItem(CUSTOM_BANK_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
        return parsed;
      }
    } catch (_) {}
    return null;
  }

  function loadPersistedState() {
    const fallback = {
      theme: "light",
      records: {}, // { [id]: { selected: 'A', isCorrect: bool } }
      wrongCounts: {}, // { [id]: number }
      wrongIds: [],
      flaggedIds: [],
      notes: {}, // { [id]: string }
      randomOrder: [], // Persisted shuffled ID sequence so reloads keep place
      prefs: {
        randomOrder: true, // Default: randomized question order
        shuffleOptions: false,
        autoAdvance: false,
      },
    };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const data = JSON.parse(raw);
      return {
        theme: data.theme === "dark" ? "dark" : "light",
        records: data.records && typeof data.records === "object" ? data.records : {},
        wrongCounts: data.wrongCounts && typeof data.wrongCounts === "object" ? data.wrongCounts : {},
        wrongIds: Array.isArray(data.wrongIds) ? data.wrongIds : [],
        flaggedIds: Array.isArray(data.flaggedIds) ? data.flaggedIds : [],
        notes: data.notes && typeof data.notes === "object" ? data.notes : {},
        randomOrder: Array.isArray(data.randomOrder) ? data.randomOrder : [],
        prefs: {
          randomOrder: data.prefs && typeof data.prefs.randomOrder === "boolean" ? data.prefs.randomOrder : true,
          shuffleOptions: Boolean(data.prefs && data.prefs.shuffleOptions),
          autoAdvance: Boolean(data.prefs && data.prefs.autoAdvance),
        },
      };
    } catch (_) {
      return fallback;
    }
  }

  let activeBank = loadCustomBank() || defaultBank;
  let persisted = loadPersistedState();

  const wrongSet = new Set(persisted.wrongIds);
  const flaggedSet = new Set(persisted.flaggedIds);

  const state = {
    mode: "random", // 'random' (default) | 'wrong' | 'starred' | 'exam'
    filters: {
      search: "",
      year: "all",
      exam: "all",
      status: "all",
    },
    queue: [],
    currentIndex: 0,
    peekedIds: new Set(),
    optionOrderMap: new Map(),
    // Independent fresh attempt maps for Wrong Review & Starred Review so users can re-practice without spoilers
    wrongSessionAnswers: {}, // { [id]: origKey }
    starredSessionAnswers: {}, // { [id]: origKey }
    exam: {
      phase: "setup", // 'setup' | 'running' | 'result' | 'reviewing'
      count: 25,
      scope: "all",
      shuffleQuestions: true,
      shuffleOptions: false,
      questionIds: [],
      answers: {},
      startedAt: 0,
      elapsedSec: 0,
      reviewFilter: "all",
      summary: null,
    },
  };

  let questionById = new Map();
  let gridCellMap = new Map();
  let activeCellId = null;

  let examTimerId = null;
  let autoAdvanceTimerId = null;
  let toastTimerId = null;
  let noteSaveTimerId = null;

  function rebuildBankIndex() {
    questionById = new Map();
    const allIds = [];
    for (const q of activeBank.questions) {
      questionById.set(q.id, q);
      allIds.push(q.id);
    }

    // Ensure persisted.randomOrder is a valid complete permutation of activeBank IDs
    const validSet = new Set(allIds);
    const cleaned = persisted.randomOrder.filter((id) => validSet.has(id));
    if (cleaned.length !== allIds.length || new Set(cleaned).size !== allIds.length) {
      persisted.randomOrder = shuffleArray(allIds);
      saveState();
    } else {
      persisted.randomOrder = cleaned;
    }
  }

  function saveState() {
    persisted.wrongIds = Array.from(wrongSet);
    persisted.flaggedIds = Array.from(flaggedSet);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    } catch (_) {}
  }

  // =========================================================================
  // 2. DOM References
  // =========================================================================
  const $ = (id) => document.getElementById(id);

  const dom = {
    appTitle: $("appTitle"),
    appSubtitle: $("appSubtitle"),
    modeTabs: Array.from(document.querySelectorAll(".mode-tab")),
    modeIndicator: $("modeIndicator"),
    wrongBadge: $("wrongBadge"),
    starBadge: $("starBadge"),
    btnDataModal: $("btnDataModal"),
    btnThemeToggle: $("btnThemeToggle"),
    btnOpenDrawer: $("btnOpenDrawer"),
    btnCloseDrawer: $("btnCloseDrawer"),
    mobileCounter: $("mobileCounter"),

    filterStrip: $("filterStrip"),
    searchInput: $("searchInput"),
    btnClearSearch: $("btnClearSearch"),
    yearFilter: $("yearFilter"),
    examFilter: $("examFilter"),
    statusFilter: $("statusFilter"),
    filterSummary: $("filterSummary"),
    reviewModeHint: $("reviewModeHint"),
    toggleRandomOrder: $("toggleRandomOrder"),
    toggleShuffleOptions: $("toggleShuffleOptions"),
    toggleAutoAdvance: $("toggleAutoAdvance"),
    btnReshuffle: $("btnReshuffle"),

    examBar: $("examBar"),
    examTimer: $("examTimer"),
    examAnsweredText: $("examAnsweredText"),
    btnCancelExam: $("btnCancelExam"),
    btnSubmitExam: $("btnSubmitExam"),

    examSetupView: $("examSetupView"),
    examCountChoices: $("examCountChoices"),
    examScopeChoices: $("examScopeChoices"),
    examShuffleQuestions: $("examShuffleQuestions"),
    examShuffleOptions: $("examShuffleOptions"),
    examPoolHint: $("examPoolHint"),
    btnStartExam: $("btnStartExam"),

    examResultView: $("examResultView"),
    scoreRingFill: $("scoreRingFill"),
    resultScore: $("resultScore"),
    resultHeadline: $("resultHeadline"),
    resultCorrectRatio: $("resultCorrectRatio"),
    resultWrongCount: $("resultWrongCount"),
    resultDuration: $("resultDuration"),
    resultBreakdownList: $("resultBreakdownList"),
    btnReviewExamWrong: $("btnReviewExamWrong"),
    btnReviewExamAll: $("btnReviewExamAll"),
    btnNewExam: $("btnNewExam"),

    emptyStateView: $("emptyStateView"),
    emptyStateTitle: $("emptyStateTitle"),
    emptyStateDesc: $("emptyStateDesc"),
    btnResetFilters: $("btnResetFilters"),

    questionCard: $("questionCard"),
    qNumberBadge: $("qNumberBadge"),
    qSourceBadge: $("qSourceBadge"),
    qWrongCountBadge: $("qWrongCountBadge"),
    qStatusBadge: $("qStatusBadge"),
    btnFlagQuestion: $("btnFlagQuestion"),
    btnRetryQuestion: $("btnRetryQuestion"),
    qStem: $("qStem"),
    optionsList: $("optionsList"),

    feedbackPanel: $("feedbackPanel"),
    feedbackVerdict: $("feedbackVerdict"),
    btnRemoveWrong: $("btnRemoveWrong"),
    feedbackOfficialNote: $("feedbackOfficialNote"),
    feedbackExplanation: $("feedbackExplanation"),

    noteSection: $("noteSection"),
    btnToggleNote: $("btnToggleNote"),
    noteIndicatorDot: $("noteIndicatorDot"),
    noteBody: $("noteBody"),
    noteTextarea: $("noteTextarea"),
    noteSaveState: $("noteSaveState"),

    btnPrev: $("btnPrev"),
    btnNext: $("btnNext"),
    positionReadout: $("positionReadout"),
    btnPeekAnswer: $("btnPeekAnswer"),

    drawerScrim: $("drawerScrim"),
    navigatorAside: $("navigatorAside"),
    drawerHandleBar: $("drawerHandleBar"),
    statAnswered: $("statAnswered"),
    statTotal: $("statTotal"),
    statAccuracy: $("statAccuracy"),
    progressBarTrack: $("progressBarTrack"),
    progressFill: $("progressFill"),
    statCorrect: $("statCorrect"),
    statWrong: $("statWrong"),
    statFlagged: $("statFlagged"),
    statTiles: Array.from(document.querySelectorAll(".stat-tile")),
    gridTitle: $("gridTitle"),
    gridCountLabel: $("gridCountLabel"),
    questionGrid: $("questionGrid"),

    dataModal: $("dataModal"),
    btnCloseDataModal: $("btnCloseDataModal"),
    mdFileInput: $("mdFileInput"),
    btnRestoreDefaultBank: $("btnRestoreDefaultBank"),
    mdImportStatus: $("mdImportStatus"),
    btnExportProgress: $("btnExportProgress"),
    jsonImportInput: $("jsonImportInput"),
    btnResetAnswers: $("btnResetAnswers"),
    btnResetAll: $("btnResetAll"),

    toast: $("toast"),
  };

  // =========================================================================
  // 3. Utility Helpers
  // =========================================================================
  function showToast(message) {
    clearTimeout(toastTimerId);
    dom.toast.textContent = message;
    dom.toast.hidden = false;
    toastTimerId = setTimeout(() => {
      dom.toast.hidden = true;
    }, 2400);
  }

  function formatTime(totalSeconds) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function padQuestionNum(id) {
    return String(id).padStart(3, "0");
  }

  function shouldShuffleOptionsNow() {
    if (state.mode === "exam") {
      return state.exam.shuffleOptions;
    }
    return persisted.prefs.shuffleOptions;
  }

  function getOptionOrder(qId) {
    if (!shouldShuffleOptionsNow()) {
      return DISPLAY_KEYS;
    }
    if (!state.optionOrderMap.has(qId)) {
      state.optionOrderMap.set(qId, shuffleArray(DISPLAY_KEYS));
    }
    return state.optionOrderMap.get(qId);
  }

  function isAnswerCorrect(q, origKey) {
    return q.answers.includes(origKey);
  }

  function formatAnswerLabel(q, order) {
    const shuffled = shouldShuffleOptionsNow();
    return q.answers
      .map((origKey) => {
        if (!shuffled) return origKey;
        const dispIdx = order.indexOf(origKey);
        const dispKey = DISPLAY_KEYS[dispIdx] || origKey;
        return `${dispKey}（原 ${origKey}）`;
      })
      .join(" 或 ");
  }

  function getActiveAttemptSelected(qId) {
    if (state.mode === "exam") {
      return state.exam.answers[qId] || null;
    }
    if (state.mode === "wrong") {
      return state.wrongSessionAnswers[qId] || null;
    }
    if (state.mode === "starred") {
      return state.starredSessionAnswers[qId] || null;
    }
    return persisted.records[qId] ? persisted.records[qId].selected : null;
  }

  // =========================================================================
  // 4. Apple-Grade Spring Physics Mobile Sheet Controller (Velocity Preserving)
  // =========================================================================
  const drawerSpring = (() => {
    const STIFFNESS = 360;
    const DAMPING = 34;
    const MASS = 1;

    let isOpen = false;
    let currentY = 600;
    let targetY = 600;
    let velocity = 0;
    let rafId = null;
    let lastTs = 0;
    let isDragging = false;
    let dragStartY = 0;
    let dragBaseY = 0;
    let lastPointerY = 0;
    let lastPointerTs = 0;

    const isMobileViewport = () => window.matchMedia("(max-width: 980px)").matches;

    function getClosedOffset() {
      const h = dom.navigatorAside.getBoundingClientRect().height;
      return Math.max(h + 24, 480);
    }

    function applyTransform(y) {
      if (!isMobileViewport()) {
        dom.navigatorAside.style.transform = "";
        return;
      }
      dom.navigatorAside.style.transform = `translate3d(0, ${Math.max(0, y).toFixed(2)}px, 0)`;
    }

    function step(ts) {
      if (!lastTs) lastTs = ts;
      const dt = Math.min((ts - lastTs) / 1000, 0.032);
      lastTs = ts;

      const displacement = currentY - targetY;
      const force = -STIFFNESS * displacement - DAMPING * velocity;
      const accel = force / MASS;
      velocity += accel * dt;
      currentY += velocity * dt;

      if (Math.abs(displacement) < 0.45 && Math.abs(velocity) < 2) {
        currentY = targetY;
        velocity = 0;
        applyTransform(currentY);
        rafId = null;
        lastTs = 0;
        if (!isOpen) {
          dom.drawerScrim.hidden = true;
        }
        return;
      }

      applyTransform(currentY);
      rafId = requestAnimationFrame(step);
    }

    function startSpring(nextTarget, initialVel = velocity) {
      targetY = nextTarget;
      velocity = initialVel;
      lastTs = 0;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(step);
    }

    function open() {
      if (!isMobileViewport()) return;
      if (!isOpen && !rafId) {
        currentY = getClosedOffset();
        applyTransform(currentY);
      }
      isOpen = true;
      dom.drawerScrim.hidden = false;
      requestAnimationFrame(() => dom.drawerScrim.classList.add("is-open"));
      startSpring(0);
    }

    function close(initialVel = velocity) {
      if (!isMobileViewport()) return;
      isOpen = false;
      dom.drawerScrim.classList.remove("is-open");
      startSpring(getClosedOffset(), initialVel);
    }

    function onPointerDown(e) {
      if (!isMobileViewport() || !isOpen) return;
      isDragging = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      dragStartY = e.clientY;
      dragBaseY = currentY;
      lastPointerY = e.clientY;
      lastPointerTs = performance.now();
      velocity = 0;
      dom.drawerHandleBar.setPointerCapture(e.pointerId);
    }

    function onPointerMove(e) {
      if (!isDragging) return;
      const now = performance.now();
      const dt = Math.max((now - lastPointerTs) / 1000, 0.004);
      velocity = (e.clientY - lastPointerY) / dt;
      lastPointerY = e.clientY;
      lastPointerTs = now;

      const delta = e.clientY - dragStartY;
      currentY = delta < 0 ? delta * 0.18 : dragBaseY + delta;
      applyTransform(Math.max(0, currentY));
    }

    function onPointerUp() {
      if (!isDragging) return;
      isDragging = false;
      const closedOffset = getClosedOffset();
      if (currentY > closedOffset * 0.28 || velocity > 520) {
        close(Math.max(velocity, 220));
      } else {
        isOpen = true;
        startSpring(0, velocity);
      }
    }

    dom.drawerHandleBar.addEventListener("pointerdown", onPointerDown);
    dom.drawerHandleBar.addEventListener("pointermove", onPointerMove);
    dom.drawerHandleBar.addEventListener("pointerup", onPointerUp);
    dom.drawerHandleBar.addEventListener("pointercancel", onPointerUp);

    window.addEventListener("resize", () => {
      if (!isMobileViewport()) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        isOpen = false;
        dom.drawerScrim.hidden = true;
        dom.drawerScrim.classList.remove("is-open");
        dom.navigatorAside.style.transform = "";
      } else if (!isOpen) {
        currentY = getClosedOffset();
        applyTransform(currentY);
      }
    });

    return { open, close, isOpen: () => isOpen };
  })();

  // =========================================================================
  // 5. Segmented Control Sliding Indicator (Batched Read -> Write in rAF)
  // =========================================================================
  let indicatorRaf = null;
  function updateModeIndicator() {
    if (indicatorRaf) cancelAnimationFrame(indicatorRaf);
    indicatorRaf = requestAnimationFrame(() => {
      const activeTab = dom.modeTabs.find((btn) => btn.dataset.mode === state.mode);
      if (!activeTab) return;
      const left = activeTab.offsetLeft - 4;
      const width = activeTab.offsetWidth;
      dom.modeIndicator.style.width = `${width}px`;
      dom.modeIndicator.style.transform = `translate3d(${left}px, 0, 0)`;
    });
  }

  const modeTabObserver = new ResizeObserver(() => updateModeIndicator());
  const modeTabsEl = document.querySelector(".mode-tabs");
  if (modeTabsEl) modeTabObserver.observe(modeTabsEl);

  // =========================================================================
  // 6. Bank Filters Population & Queue Computation
  // =========================================================================
  function populateFilterOptions() {
    const years = Array.from(
      new Set(activeBank.questions.map((q) => q.year).filter(Boolean))
    ).sort((a, b) => Number(b) - Number(a));

    const exams = Array.from(
      new Set(activeBank.questions.map((q) => q.examGroup || q.exam).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "zh-Hant"));

    dom.yearFilter.innerHTML =
      '<option value="all">全部年度</option>' +
      years.map((y) => `<option value="${y}">${y} 年</option>`).join("");

    dom.examFilter.innerHTML =
      '<option value="all">全部考試</option>' +
      exams.map((ex) => `<option value="${ex}">${ex}</option>`).join("");

    dom.appSubtitle.textContent = `${activeBank.questions.length} 題・亂數刷題與錯題本`;
    dom.statTotal.textContent = String(activeBank.questions.length);

    const allCountBtn = dom.examCountChoices.querySelector('[data-count="109"]');
    if (allCountBtn) {
      allCountBtn.dataset.count = String(activeBank.questions.length);
      allCountBtn.textContent = `全部 ${activeBank.questions.length} 題`;
    }
  }

  function matchesFilters(q) {
    const f = state.filters;

    if (state.mode === "wrong") {
      if (!wrongSet.has(q.id)) return false;
    } else if (state.mode === "starred") {
      if (!flaggedSet.has(q.id)) return false;
    } else {
      const rec = persisted.records[q.id];
      if (f.status === "unanswered" && rec) return false;
      if (f.status === "wrong" && !wrongSet.has(q.id)) return false;
      if (f.status === "correct" && !(rec && rec.isCorrect)) return false;
      if (f.status === "flagged" && !flaggedSet.has(q.id)) return false;
      if (f.status === "noted" && !(persisted.notes[q.id] && persisted.notes[q.id].trim())) {
        return false;
      }
    }

    if (f.year !== "all" && q.year !== f.year) return false;
    if (f.exam !== "all" && (q.examGroup || q.exam) !== f.exam) return false;

    if (f.search) {
      const needle = f.search.toLowerCase();
      const haystack = [
        String(q.id),
        q.source,
        q.stem,
        q.options.A,
        q.options.B,
        q.options.C,
        q.options.D,
        q.answerNote,
        q.explanation,
        persisted.notes[q.id] || "",
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(needle)) return false;
    }

    return true;
  }

  function getOrderedBaseIds() {
    if (persisted.prefs.randomOrder) {
      return persisted.randomOrder;
    }
    return activeBank.questions.map((q) => q.id);
  }

  function rebuildQueue({ preserveCurrentId = true, forceReshuffle = false } = {}) {
    const prevId = state.queue[state.currentIndex];

    if (forceReshuffle) {
      persisted.randomOrder = shuffleArray(activeBank.questions.map((q) => q.id));
      saveState();
    }

    if (state.mode === "exam") {
      if (state.exam.phase === "running") {
        state.queue = state.exam.questionIds.slice();
      } else if (state.exam.phase === "reviewing") {
        if (state.exam.reviewFilter === "wrong") {
          state.queue = state.exam.questionIds.filter((id) => {
            const q = questionById.get(id);
            const chosen = state.exam.answers[id];
            return !chosen || !isAnswerCorrect(q, chosen);
          });
        } else {
          state.queue = state.exam.questionIds.slice();
        }
      } else {
        state.queue = [];
      }
    } else {
      const orderedIds = getOrderedBaseIds();
      state.queue = orderedIds.filter((id) => {
        const q = questionById.get(id);
        return q && matchesFilters(q);
      });
    }

    if (preserveCurrentId && prevId && state.queue.includes(prevId)) {
      state.currentIndex = state.queue.indexOf(prevId);
    } else {
      state.currentIndex = Math.min(state.currentIndex, Math.max(0, state.queue.length - 1));
      if (!preserveCurrentId) state.currentIndex = 0;
    }

    buildQuestionGrid();
    renderWorkspace();
  }

  // =========================================================================
  // 7. Fine-Grained Grid & Stats Rendering
  // =========================================================================
  function getCellStateClasses(qId) {
    const classes = ["q-cell"];
    const currentId = state.queue[state.currentIndex];
    if (qId === currentId) classes.push("is-current");

    if (state.mode === "exam" && state.exam.phase === "running") {
      if (state.exam.answers[qId]) classes.push("is-exam-answered");
    } else if (state.mode === "exam" && state.exam.phase === "reviewing") {
      const q = questionById.get(qId);
      const chosen = state.exam.answers[qId];
      if (chosen && isAnswerCorrect(q, chosen)) {
        classes.push("is-correct");
      } else {
        classes.push("is-wrong");
      }
    } else if (state.mode === "wrong") {
      const chosen = state.wrongSessionAnswers[qId];
      if (chosen) {
        const q = questionById.get(qId);
        classes.push(isAnswerCorrect(q, chosen) ? "is-correct" : "is-wrong");
      } else {
        classes.push("is-wrong");
      }
    } else if (state.mode === "starred") {
      const chosen = state.starredSessionAnswers[qId];
      if (chosen) {
        const q = questionById.get(qId);
        classes.push(isAnswerCorrect(q, chosen) ? "is-correct" : "is-wrong");
      } else if (persisted.records[qId]) {
        classes.push(persisted.records[qId].isCorrect ? "is-correct" : "is-wrong");
      }
    } else {
      const rec = persisted.records[qId];
      if (rec) {
        classes.push(rec.isCorrect ? "is-correct" : "is-wrong");
      }
    }

    if (flaggedSet.has(qId)) classes.push("is-flagged");
    if (persisted.notes[qId] && persisted.notes[qId].trim()) classes.push("has-note");
    return classes.join(" ");
  }

  function buildQuestionGrid() {
    const frag = document.createDocumentFragment();
    gridCellMap = new Map();

    const list =
      state.mode === "exam" && (state.exam.phase === "setup" || state.exam.phase === "result")
        ? getOrderedBaseIds()
        : state.queue;

    for (let i = 0; i < list.length; i++) {
      const qId = list[i];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = getCellStateClasses(qId);
      btn.textContent = String(qId);
      btn.dataset.qid = String(qId);
      btn.dataset.idx = String(i);
      btn.setAttribute("aria-label", `跳至原題第 ${qId} 題`);
      gridCellMap.set(qId, btn);
      frag.appendChild(btn);
    }

    dom.questionGrid.textContent = "";
    dom.questionGrid.appendChild(frag);
    dom.gridCountLabel.textContent = `${list.length} 題`;

    if (state.mode === "wrong") {
      dom.gridTitle.textContent = "錯題本（原題號）";
    } else if (state.mode === "starred") {
      dom.gridTitle.textContent = "星號收藏（原題號）";
    } else if (state.mode === "exam" && state.exam.phase === "running") {
      dom.gridTitle.textContent = "本次測驗題號";
    } else {
      dom.gridTitle.textContent = persisted.prefs.randomOrder
        ? "亂數題序（原題號）"
        : "依序題號（1–109）";
    }

    activeCellId = state.queue[state.currentIndex] || null;
  }

  function updateSingleCell(qId) {
    const cell = gridCellMap.get(qId);
    if (cell) {
      cell.className = getCellStateClasses(qId);
    }
  }

  function syncActiveCellHighlight() {
    const nextId = state.queue[state.currentIndex] || null;
    if (activeCellId && activeCellId !== nextId) {
      updateSingleCell(activeCellId);
    }
    if (nextId) {
      updateSingleCell(nextId);
      const cell = gridCellMap.get(nextId);
      if (cell) {
        cell.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }
    activeCellId = nextId;
  }

  function updateStatsPanel() {
    const total = activeBank.questions.length;
    let answered = 0;
    let correct = 0;

    for (const q of activeBank.questions) {
      const rec = persisted.records[q.id];
      if (rec) {
        answered++;
        if (rec.isCorrect) correct++;
      }
    }

    const wrongCount = wrongSet.size;
    const flaggedCount = flaggedSet.size;
    const ratio = total > 0 ? answered / total : 0;

    dom.statAnswered.textContent = String(answered);
    dom.statTotal.textContent = String(total);
    dom.statCorrect.textContent = String(correct);
    dom.statWrong.textContent = String(wrongCount);
    dom.statFlagged.textContent = String(flaggedCount);
    dom.statAccuracy.textContent =
      answered > 0 ? `${Math.round((correct / answered) * 100)}%` : "—";

    dom.progressFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
    dom.progressBarTrack.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));

    if (wrongCount > 0) {
      dom.wrongBadge.textContent = String(wrongCount);
      dom.wrongBadge.hidden = false;
    } else {
      dom.wrongBadge.hidden = true;
    }

    if (flaggedCount > 0) {
      dom.starBadge.textContent = String(flaggedCount);
      dom.starBadge.hidden = false;
    } else {
      dom.starBadge.hidden = true;
    }

    updateExamPoolHint();
  }

  // =========================================================================
  // 8. Main Workspace & Question Card Rendering
  // =========================================================================
  function renderWorkspace() {
    const isExamMode = state.mode === "exam";
    const examPhase = state.exam.phase;

    dom.filterStrip.hidden = isExamMode;
    dom.statusFilter.hidden = state.mode === "wrong" || state.mode === "starred";
    dom.btnReshuffle.hidden = !persisted.prefs.randomOrder;
    dom.reviewModeHint.hidden = !(state.mode === "wrong" || state.mode === "starred");
    if (state.mode === "wrong") {
      dom.reviewModeHint.textContent = "錯題不暴雷重刷・答對可移出";
    } else if (state.mode === "starred") {
      dom.reviewModeHint.textContent = "星號重點重刷模式";
    }

    dom.examBar.hidden = !(isExamMode && (examPhase === "running" || examPhase === "reviewing"));
    dom.examSetupView.hidden = !(isExamMode && examPhase === "setup");
    dom.examResultView.hidden = !(isExamMode && examPhase === "result");

    if (isExamMode && examPhase === "setup") {
      dom.questionCard.hidden = true;
      dom.emptyStateView.hidden = true;
      dom.mobileCounter.textContent = `題庫 ${activeBank.questions.length}`;
      updateExamPoolHint();
      return;
    }

    if (isExamMode && examPhase === "result") {
      dom.questionCard.hidden = true;
      dom.emptyStateView.hidden = true;
      dom.mobileCounter.textContent = "成績報告";
      return;
    }

    if (isExamMode && examPhase === "reviewing") {
      dom.btnSubmitExam.textContent = "返回成績報告";
      dom.btnCancelExam.textContent = "重新開考";
      const label = state.exam.reviewFilter === "wrong" ? "檢討本次錯題" : "檢討全部試卷";
      dom.examBar.querySelector(".exam-pill").textContent = label;
    } else if (isExamMode && examPhase === "running") {
      dom.btnSubmitExam.textContent = "立即交卷";
      dom.btnCancelExam.textContent = "結束";
      dom.examBar.querySelector(".exam-pill").textContent = "模擬測驗進行中";
      updateExamBarProgress();
    }

    if (!isExamMode) {
      const total = activeBank.questions.length;
      const shown = state.queue.length;
      const orderTag = persisted.prefs.randomOrder ? "亂數排序" : "原題順序";
      if (state.mode === "wrong") {
        dom.filterSummary.textContent = `${orderTag}・錯題本共 ${shown} 題`;
      } else if (state.mode === "starred") {
        dom.filterSummary.textContent = `${orderTag}・星號收藏共 ${shown} 題`;
      } else if (shown === total) {
        dom.filterSummary.textContent = `${orderTag}・顯示全部 ${total} 題`;
      } else {
        dom.filterSummary.textContent = `${orderTag}・已篩選 ${shown} / ${total} 題`;
      }
    }

    if (state.queue.length === 0) {
      dom.questionCard.hidden = true;
      dom.emptyStateView.hidden = false;
      dom.mobileCounter.textContent = "0 / 0";
      if (state.mode === "wrong") {
        dom.emptyStateTitle.textContent = "錯題本目前是空的";
        dom.emptyStateDesc.textContent = "在「隨機刷題」或「模擬測驗」中答錯的題目會自動收錄到這裡，方便專心複習弱點。";
        dom.btnResetFilters.textContent = "前往隨機刷題";
      } else if (state.mode === "starred") {
        dom.emptyStateTitle.textContent = "尚未標記任何星星題目";
        dom.emptyStateDesc.textContent = "刷題時點擊右上角「標記星星」（或按鍵盤 S 鍵），即可將重要考點收錄到星號收藏。";
        dom.btnResetFilters.textContent = "前往隨機刷題";
      } else {
        dom.emptyStateTitle.textContent = "目前篩選條件下沒有符合的題目";
        dom.emptyStateDesc.textContent = "可嘗試清除搜尋關鍵字，或放寬年度、考試別與作答狀態條件。";
        dom.btnResetFilters.textContent = "重設篩選條件";
      }
      return;
    }

    dom.emptyStateView.hidden = true;
    dom.questionCard.hidden = false;
    renderCurrentQuestion({ animate: false });
  }

  function renderCurrentQuestion({ animate = true } = {}) {
    clearTimeout(autoAdvanceTimerId);
    const qId = state.queue[state.currentIndex];
    const q = questionById.get(qId);
    if (!q) return;

    if (animate) {
      dom.questionCard.classList.remove("is-entering");
      void dom.questionCard.offsetWidth;
      dom.questionCard.classList.add("is-entering");
    }

    const isExamRunning = state.mode === "exam" && state.exam.phase === "running";
    const isExamReviewing = state.mode === "exam" && state.exam.phase === "reviewing";

    const selectedOrig = getActiveAttemptSelected(q.id);
    const isPeeked = !isExamRunning && state.peekedIds.has(q.id);
    const showResult = isExamReviewing || (!isExamRunning && (Boolean(selectedOrig) || isPeeked));

    // Header badges
    dom.qNumberBadge.textContent = `原題 #${padQuestionNum(q.id)}`;
    dom.qSourceBadge.textContent = q.source || "所得稅法";

    const wrongTimes = persisted.wrongCounts[q.id] || 0;
    if (!isExamRunning && wrongTimes > 0 && wrongSet.has(q.id)) {
      dom.qWrongCountBadge.hidden = false;
      dom.qWrongCountBadge.textContent = `曾錯 ${wrongTimes} 次`;
    } else {
      dom.qWrongCountBadge.hidden = true;
    }

    if (showResult && selectedOrig) {
      const ok = isAnswerCorrect(q, selectedOrig);
      dom.qStatusBadge.hidden = false;
      dom.qStatusBadge.className = `q-status-badge ${ok ? "is-correct" : "is-wrong"}`;
      dom.qStatusBadge.textContent = ok ? "答對" : "答錯";
    } else if (isExamReviewing && !selectedOrig) {
      dom.qStatusBadge.hidden = false;
      dom.qStatusBadge.className = "q-status-badge is-wrong";
      dom.qStatusBadge.textContent = "未作答";
    } else {
      dom.qStatusBadge.hidden = true;
    }

    // Star button
    const flagged = flaggedSet.has(q.id);
    dom.btnFlagQuestion.classList.toggle("is-flagged", flagged);
    dom.btnFlagQuestion.setAttribute("aria-pressed", String(flagged));
    dom.btnFlagQuestion.querySelector("span").textContent = flagged ? "已標記星星" : "標記星星";

    dom.btnRetryQuestion.hidden = isExamRunning || isExamReviewing || !selectedOrig;

    // Stem
    dom.qStem.textContent = q.stem;

    // Options
    const order = getOptionOrder(q.id);
    const optFrag = document.createDocumentFragment();

    order.forEach((origKey, idx) => {
      const dispKey = DISPLAY_KEYS[idx];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-btn";
      btn.dataset.origKey = origKey;
      btn.dataset.dispKey = dispKey;
      btn.setAttribute("role", "radio");

      const isThisSelected = selectedOrig === origKey;
      const isThisCorrect = isAnswerCorrect(q, origKey);
      btn.setAttribute("aria-checked", String(isThisSelected));

      let markHtml = "";

      if (isExamRunning) {
        if (isThisSelected) {
          btn.classList.add("is-selected");
          markHtml = ICON_DOT;
        }
      } else if (showResult) {
        if (isThisCorrect) {
          btn.classList.add("is-correct");
          markHtml = ICON_CHECK;
        } else if (isThisSelected) {
          btn.classList.add("is-wrong");
          markHtml = ICON_X;
        } else {
          btn.classList.add("is-dimmed");
        }
        if (!isExamRunning && selectedOrig) {
          btn.disabled = true;
        }
      }

      btn.innerHTML =
        `<span class="option-key">${dispKey}</span>` +
        `<span class="option-text"></span>` +
        `<span class="option-mark" aria-hidden="true">${markHtml}</span>`;
      btn.querySelector(".option-text").textContent = q.options[origKey];

      optFrag.appendChild(btn);
    });

    dom.optionsList.textContent = "";
    dom.optionsList.appendChild(optFrag);

    // Feedback Panel
    if (showResult) {
      dom.feedbackPanel.hidden = false;
      const answerLabel = formatAnswerLabel(q, order);

      if (selectedOrig) {
        const ok = isAnswerCorrect(q, selectedOrig);
        dom.feedbackPanel.className = `feedback-panel ${ok ? "is-correct" : "is-wrong"}`;
        if (state.mode === "wrong" && ok) {
          dom.feedbackVerdict.innerHTML = `${ICON_CHECK} <span>複習答對了！正確答案為 ${answerLabel}</span>`;
        } else {
          dom.feedbackVerdict.innerHTML = ok
            ? `${ICON_CHECK} <span>答對了！正確答案為 ${answerLabel}</span>`
            : `${ICON_X} <span>答錯了，已收錄至錯題本・正確答案為 ${answerLabel}</span>`;
        }
      } else if (isExamReviewing) {
        dom.feedbackPanel.className = "feedback-panel is-wrong";
        dom.feedbackVerdict.innerHTML = `${ICON_X} <span>本題未作答，正確答案為 ${answerLabel}</span>`;
      } else {
        dom.feedbackPanel.className = "feedback-panel is-peek";
        dom.feedbackVerdict.innerHTML = `${ICON_CHECK} <span>標準答案為 ${answerLabel}</span>`;
      }

      dom.btnRemoveWrong.hidden = !(wrongSet.has(q.id) && !isExamRunning);

      if (q.answerNote) {
        dom.feedbackOfficialNote.hidden = false;
        dom.feedbackOfficialNote.textContent = `官方備註：${q.answerNote}`;
      } else {
        dom.feedbackOfficialNote.hidden = true;
      }

      if (q.explanation) {
        dom.feedbackExplanation.hidden = false;
        dom.feedbackExplanation.textContent = q.explanation;
      } else {
        dom.feedbackExplanation.hidden = true;
      }
    } else {
      dom.feedbackPanel.hidden = true;
    }

    // Personal Note Section
    const noteText = persisted.notes[q.id] || "";
    const hasNote = noteText.trim().length > 0;
    dom.noteSection.hidden = isExamRunning;
    dom.noteTextarea.value = noteText;
    dom.noteIndicatorDot.hidden = !hasNote;
    dom.noteSaveState.textContent = hasNote ? "已儲存於本機" : "輸入後自動儲存";
    if (hasNote && showResult) {
      setNoteOpen(true);
    } else if (!hasNote) {
      setNoteOpen(false);
    }

    // Footer & Counters
    const posText = `${state.currentIndex + 1} / ${state.queue.length}`;
    dom.positionReadout.textContent = `進度 ${posText}`;
    dom.mobileCounter.textContent = posText;
    dom.btnPrev.disabled = state.currentIndex <= 0;
    dom.btnNext.disabled = state.currentIndex >= state.queue.length - 1;

    dom.btnPeekAnswer.hidden = isExamRunning || isExamReviewing || Boolean(selectedOrig);
    dom.btnPeekAnswer.textContent = isPeeked ? "隱藏答案" : "看答案";

    syncActiveCellHighlight();
  }

  function setNoteOpen(open) {
    dom.btnToggleNote.setAttribute("aria-expanded", String(open));
    dom.noteBody.hidden = !open;
  }

  // =========================================================================
  // 9. Answering, Navigation & Exam Engine
  // =========================================================================
  function handleOptionSelect(origKey) {
    const qId = state.queue[state.currentIndex];
    const q = questionById.get(qId);
    if (!q) return;

    if (state.mode === "exam") {
      if (state.exam.phase !== "running") return;
      state.exam.answers[q.id] = origKey;
      renderCurrentQuestion({ animate: false });
      updateSingleCell(q.id);
      updateExamBarProgress();
      return;
    }

    if (getActiveAttemptSelected(q.id)) return;

    const ok = isAnswerCorrect(q, origKey);

    if (state.mode === "wrong") {
      state.wrongSessionAnswers[q.id] = origKey;
    } else if (state.mode === "starred") {
      state.starredSessionAnswers[q.id] = origKey;
    }

    persisted.records[q.id] = {
      selected: origKey,
      isCorrect: ok,
    };

    if (!ok) {
      wrongSet.add(q.id);
      persisted.wrongCounts[q.id] = (persisted.wrongCounts[q.id] || 0) + 1;
    }

    state.peekedIds.delete(q.id);
    saveState();

    renderCurrentQuestion({ animate: false });
    updateSingleCell(q.id);
    updateStatsPanel();

    if (ok && persisted.prefs.autoAdvance && state.currentIndex < state.queue.length - 1) {
      autoAdvanceTimerId = setTimeout(() => {
        goToIndex(state.currentIndex + 1);
      }, 720);
    }
  }

  function goToIndex(nextIdx) {
    if (nextIdx < 0 || nextIdx >= state.queue.length) return;
    if (nextIdx === state.currentIndex) return;
    state.currentIndex = nextIdx;
    renderCurrentQuestion({ animate: true });
  }

  function toggleFlagCurrent() {
    const qId = state.queue[state.currentIndex];
    if (!qId) return;
    const willRemove = flaggedSet.has(qId);
    if (willRemove) {
      flaggedSet.delete(qId);
      showToast(`已取消原題 #${qId} 的星星標記`);
    } else {
      flaggedSet.add(qId);
      showToast(`已為原題 #${qId} 標記星星`);
    }
    saveState();
    updateStatsPanel();

    if (state.mode === "starred" && willRemove) {
      delete state.starredSessionAnswers[qId];
      rebuildQueue({ preserveCurrentId: false });
    } else {
      updateSingleCell(qId);
      renderCurrentQuestion({ animate: false });
    }
  }

  function retryCurrentQuestion() {
    const qId = state.queue[state.currentIndex];
    if (!qId) return;

    if (state.mode === "wrong") {
      delete state.wrongSessionAnswers[qId];
    } else if (state.mode === "starred") {
      delete state.starredSessionAnswers[qId];
    } else {
      delete persisted.records[qId];
    }

    state.peekedIds.delete(qId);
    saveState();
    updateSingleCell(qId);
    updateStatsPanel();
    renderCurrentQuestion({ animate: false });
  }

  // --- Exam Engine ---
  function getExamCandidatePool(scope) {
    const allIds = activeBank.questions.map((q) => q.id);
    if (scope === "unanswered") {
      const unanswered = allIds.filter((id) => !persisted.records[id]);
      const answered = allIds.filter((id) => Boolean(persisted.records[id]));
      return unanswered.concat(answered);
    }
    if (scope === "wrong") {
      return allIds.filter((id) => wrongSet.has(id));
    }
    if (scope === "starred") {
      return allIds.filter((id) => flaggedSet.has(id));
    }
    return allIds;
  }

  function updateExamPoolHint() {
    const pool = getExamCandidatePool(state.exam.scope);
    const actualCount = Math.min(state.exam.count, pool.length);
    if (pool.length === 0) {
      const msg =
        state.exam.scope === "starred"
          ? "目前星號收藏沒有題目，請先標記星星或改選「全部題庫」"
          : "目前錯題本沒有題目，請改選「全部題庫」";
      dom.examPoolHint.textContent = msg;
      dom.btnStartExam.disabled = true;
    } else {
      dom.btnStartExam.disabled = false;
      dom.examPoolHint.textContent = `本次將出題 ${actualCount} 題（可用題庫 ${pool.length} 題）`;
    }
  }

  function updateExamBarProgress() {
    const total = state.exam.questionIds.length;
    const answered = Object.keys(state.exam.answers).length;
    dom.examAnsweredText.textContent = `已作答 ${answered} / ${total} 題`;
  }

  function startExam() {
    let pool = getExamCandidatePool(state.exam.scope);
    if (pool.length === 0) {
      showToast("所選範圍沒有可用題目");
      return;
    }

    if (state.exam.scope === "unanswered") {
      const unanswered = pool.filter((id) => !persisted.records[id]);
      const answered = pool.filter((id) => Boolean(persisted.records[id]));
      pool = state.exam.shuffleQuestions
        ? shuffleArray(unanswered).concat(shuffleArray(answered))
        : unanswered.concat(answered);
    } else if (state.exam.shuffleQuestions) {
      pool = shuffleArray(pool);
    }

    const picked = pool.slice(0, Math.min(state.exam.count, pool.length));
    state.exam.questionIds = picked;
    state.exam.answers = {};
    state.exam.startedAt = Date.now();
    state.exam.elapsedSec = 0;
    state.exam.phase = "running";
    state.exam.summary = null;
    state.optionOrderMap.clear();

    clearInterval(examTimerId);
    dom.examTimer.textContent = "00:00";
    examTimerId = setInterval(() => {
      state.exam.elapsedSec = Math.floor((Date.now() - state.exam.startedAt) / 1000);
      dom.examTimer.textContent = formatTime(state.exam.elapsedSec);
    }, 1000);

    rebuildQueue({ preserveCurrentId: false });
  }

  function submitExam() {
    const total = state.exam.questionIds.length;
    const answeredCount = Object.keys(state.exam.answers).length;
    if (answeredCount < total) {
      const unanswered = total - answeredCount;
      const ok = window.confirm(`尚有 ${unanswered} 題未作答，確定要現在交卷嗎？`);
      if (!ok) return;
    }

    clearInterval(examTimerId);
    examTimerId = null;
    state.exam.elapsedSec = Math.max(1, Math.floor((Date.now() - state.exam.startedAt) / 1000));

    let correctCount = 0;
    const byExam = new Map();

    for (const qId of state.exam.questionIds) {
      const q = questionById.get(qId);
      const chosen = state.exam.answers[qId];
      const ok = Boolean(chosen && isAnswerCorrect(q, chosen));
      if (ok) {
        correctCount++;
      } else {
        wrongSet.add(qId);
        persisted.wrongCounts[qId] = (persisted.wrongCounts[qId] || 0) + 1;
      }
      if (chosen) {
        persisted.records[qId] = { selected: chosen, isCorrect: ok };
      }

      const group = q.examGroup || q.exam || "其他";
      if (!byExam.has(group)) {
        byExam.set(group, { total: 0, correct: 0 });
      }
      const bucket = byExam.get(group);
      bucket.total++;
      if (ok) bucket.correct++;
    }

    saveState();
    updateStatsPanel();

    const score = total > 0 ? Math.round((correctCount / total) * 100) : 0;
    state.exam.summary = {
      total,
      correctCount,
      wrongCount: total - correctCount,
      score,
      elapsedSec: state.exam.elapsedSec,
      breakdown: Array.from(byExam.entries()).sort((a, b) => b[1].total - a[1].total),
    };
    state.exam.phase = "result";

    renderExamResult();
    rebuildQueue({ preserveCurrentId: false });
  }

  function renderExamResult() {
    const s = state.exam.summary;
    if (!s) return;

    dom.resultScore.textContent = String(s.score);
    dom.resultCorrectRatio.textContent = `${s.correctCount} / ${s.total}`;
    dom.resultWrongCount.textContent = `${s.wrongCount} 題`;
    dom.resultDuration.textContent = formatTime(s.elapsedSec);

    if (s.score >= 90) {
      dom.resultHeadline.textContent = "表現非常穩健，觀念清晰";
    } else if (s.score >= 75) {
      dom.resultHeadline.textContent = "已有良好基礎，再補強少數易錯點";
    } else if (s.score >= 60) {
      dom.resultHeadline.textContent = "已達及格門檻，建議集中檢討錯題";
    } else {
      dom.resultHeadline.textContent = "已將錯題自動收入錯題本，逐題檢討進步最快";
    }

    const circumference = 2 * Math.PI * 50;
    const offset = circumference * (1 - s.score / 100);
    dom.scoreRingFill.style.strokeDashoffset = String(circumference);
    requestAnimationFrame(() => {
      dom.scoreRingFill.style.strokeDashoffset = String(offset.toFixed(2));
    });

    const frag = document.createDocumentFragment();
    for (const [name, stat] of s.breakdown) {
      const pct = Math.round((stat.correct / stat.total) * 100);
      const row = document.createElement("div");
      row.className = "breakdown-row";
      row.innerHTML =
        `<span class="breakdown-name"></span>` +
        `<div class="breakdown-track"><div class="breakdown-bar" style="width:${pct}%"></div></div>` +
        `<span class="breakdown-val tabular">${stat.correct}/${stat.total} (${pct}%)</span>`;
      row.querySelector(".breakdown-name").textContent = name;
      frag.appendChild(row);
    }
    dom.resultBreakdownList.textContent = "";
    dom.resultBreakdownList.appendChild(frag);

    dom.btnReviewExamWrong.disabled = s.wrongCount === 0;
  }

  function cancelOrResetExam() {
    clearInterval(examTimerId);
    examTimerId = null;
    state.exam.phase = "setup";
    state.exam.answers = {};
    rebuildQueue({ preserveCurrentId: false });
  }

  // =========================================================================
  // 10. Client-Side Markdown Question Bank Parser
  // =========================================================================
  function parseMarkdownBank(text, filename) {
    const lines = text.split(/\r?\n/);
    let title = "所得稅法課後評量";
    const questions = [];
    let current = null;

    const headerRe = /^#\s+(.+)$/;
    const qRe = /^(\d+)\.\s+(.+)$/;
    const optRe = /^\(([A-D])\)\s*(.+)$/;
    const ansRe = /^\(R\)\s*(.+)$/;
    const exRe = /^\(EX\)\s*(.*)$/;
    const sourceRe = /（(\d{2,3})\s*([^）]+)）\s*$/;

    const finalize = (item) => {
      if (!item) return;
      let stem = item.stem.trim();
      let year = "";
      let exam = "";
      let source = "";
      const sm = stem.match(sourceRe);
      if (sm) {
        year = sm[1].trim();
        exam = sm[2].trim();
        source = `${year} ${exam}`;
        stem = stem.slice(0, sm.index).trim();
      }

      const rawAns = item.rawAnswer.trim();
      let answerNote = "";
      let baseAns = rawAns;
      const nm = rawAns.match(/（註：(.+?)）/);
      if (nm) {
        answerNote = nm[1].trim();
        baseAns = rawAns.slice(0, nm.index).trim();
      }

      let accepted = [];
      const multi = answerNote.match(/答\s*([A-D](?:\s*[或、,]\s*[A-D])+)/);
      if (multi) {
        accepted = multi[1].match(/[A-D]/g) || [];
      } else {
        accepted = baseAns.match(/[A-D]/g) || [];
      }
      accepted = Array.from(new Set(accepted));

      let examGroup = exam;
      if (exam.startsWith("地特")) examGroup = "地方特考";
      else if (exam.startsWith("身特")) examGroup = "身心障礙特考";
      else if (exam.startsWith("原特")) examGroup = "原住民族特考";
      else if (exam.startsWith("高考")) examGroup = "高考三級";

      if (Object.keys(item.options).length === 4 && accepted.length > 0) {
        questions.push({
          id: item.id,
          stem,
          options: item.options,
          answers: accepted,
          answerNote,
          explanation: item.explanation.trim(),
          year,
          exam,
          examGroup,
          source,
        });
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      const hm = line.match(headerRe);
      if (hm && !current) {
        title = hm[1].trim();
        continue;
      }

      const qm = line.match(qRe);
      if (qm) {
        finalize(current);
        current = {
          id: Number(qm[1]),
          stem: qm[2].trim(),
          options: {},
          rawAnswer: "",
          explanation: "",
        };
        continue;
      }

      if (!current) continue;

      const om = line.match(optRe);
      if (om) {
        current.options[om[1]] = om[2].trim();
        continue;
      }

      const am = line.match(ansRe);
      if (am) {
        current.rawAnswer = am[1].trim();
        continue;
      }

      const em = line.match(exRe);
      if (em) {
        current.explanation = em[1].trim();
        continue;
      }

      if (current.rawAnswer) {
        current.explanation = `${current.explanation}\n${line}`.trim();
      } else if (Object.keys(current.options).length === 0) {
        current.stem += `\n${line}`;
      }
    }

    finalize(current);

    return {
      title,
      sourceFile: filename || "custom.md",
      totalCount: questions.length,
      questions,
    };
  }

  // =========================================================================
  // 11. Theme Management
  // =========================================================================
  function applyTheme(theme) {
    persisted.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", persisted.theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", persisted.theme === "dark" ? "#18111c" : "#f3f0f8");
    }
    saveState();
  }

  // =========================================================================
  // 12. Mode Switching & Event Wiring
  // =========================================================================
  function switchMode(nextMode) {
    if (state.mode === "exam" && state.exam.phase === "running" && nextMode !== "exam") {
      const ok = window.confirm("模擬測驗仍在進行中，切換模式將會結束本次測驗，確定切換嗎？");
      if (!ok) return;
      clearInterval(examTimerId);
      examTimerId = null;
      state.exam.phase = "setup";
    }

    state.mode = nextMode;
    dom.modeTabs.forEach((btn) => {
      const active = btn.dataset.mode === nextMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    updateModeIndicator();

    // Fresh non-spoiler practice session each time user enters Wrong Review or Starred mode
    if (nextMode === "wrong") {
      state.wrongSessionAnswers = {};
      state.peekedIds.clear();
    } else if (nextMode === "starred") {
      state.starredSessionAnswers = {};
      state.peekedIds.clear();
    } else if (nextMode === "exam" && state.exam.phase !== "running") {
      state.exam.phase = "setup";
    }

    rebuildQueue({
      preserveCurrentId: nextMode === "random",
      forceReshuffle: false,
    });
  }

  function bindEvents() {
    dom.modeTabs.forEach((btn) => {
      btn.addEventListener("click", () => switchMode(btn.dataset.mode));
    });

    dom.btnThemeToggle.addEventListener("click", () => {
      applyTheme(persisted.theme === "dark" ? "light" : "dark");
    });

    dom.btnOpenDrawer.addEventListener("click", () => drawerSpring.open());
    dom.btnCloseDrawer.addEventListener("click", () => drawerSpring.close());
    dom.drawerScrim.addEventListener("click", () => drawerSpring.close());

    dom.searchInput.addEventListener("input", () => {
      state.filters.search = dom.searchInput.value.trim();
      dom.btnClearSearch.hidden = !state.filters.search;
      rebuildQueue({ preserveCurrentId: true });
    });

    dom.btnClearSearch.addEventListener("click", () => {
      dom.searchInput.value = "";
      state.filters.search = "";
      dom.btnClearSearch.hidden = true;
      dom.searchInput.focus();
      rebuildQueue({ preserveCurrentId: true });
    });

    dom.yearFilter.addEventListener("change", () => {
      state.filters.year = dom.yearFilter.value;
      rebuildQueue({ preserveCurrentId: true });
    });

    dom.examFilter.addEventListener("change", () => {
      state.filters.exam = dom.examFilter.value;
      rebuildQueue({ preserveCurrentId: true });
    });

    dom.statusFilter.addEventListener("change", () => {
      state.filters.status = dom.statusFilter.value;
      rebuildQueue({ preserveCurrentId: true });
    });

    dom.toggleRandomOrder.addEventListener("change", () => {
      persisted.prefs.randomOrder = dom.toggleRandomOrder.checked;
      saveState();
      rebuildQueue({ preserveCurrentId: true });
      showToast(persisted.prefs.randomOrder ? "已切換為亂數題序" : "已切換為原題號 1–109 順序");
    });

    dom.toggleShuffleOptions.addEventListener("change", () => {
      persisted.prefs.shuffleOptions = dom.toggleShuffleOptions.checked;
      state.optionOrderMap.clear();
      saveState();
      renderCurrentQuestion({ animate: false });
    });

    dom.toggleAutoAdvance.addEventListener("change", () => {
      persisted.prefs.autoAdvance = dom.toggleAutoAdvance.checked;
      saveState();
    });

    dom.btnReshuffle.addEventListener("click", () => {
      state.optionOrderMap.clear();
      if (state.mode === "wrong") state.wrongSessionAnswers = {};
      if (state.mode === "starred") state.starredSessionAnswers = {};
      rebuildQueue({ preserveCurrentId: false, forceReshuffle: true });
      showToast("已重新隨機洗牌題目順序");
    });

    dom.btnResetFilters.addEventListener("click", () => {
      if (state.mode === "wrong" || state.mode === "starred") {
        switchMode("random");
        return;
      }
      state.filters = { search: "", year: "all", exam: "all", status: "all" };
      dom.searchInput.value = "";
      dom.btnClearSearch.hidden = true;
      dom.yearFilter.value = "all";
      dom.examFilter.value = "all";
      dom.statusFilter.value = "all";
      rebuildQueue({ preserveCurrentId: true });
    });

    dom.optionsList.addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn || btn.disabled) return;
      handleOptionSelect(btn.dataset.origKey);
    });

    dom.btnFlagQuestion.addEventListener("click", toggleFlagCurrent);
    dom.btnRetryQuestion.addEventListener("click", retryCurrentQuestion);
    dom.btnPrev.addEventListener("click", () => goToIndex(state.currentIndex - 1));
    dom.btnNext.addEventListener("click", () => goToIndex(state.currentIndex + 1));

    dom.btnPeekAnswer.addEventListener("click", () => {
      const qId = state.queue[state.currentIndex];
      if (!qId) return;
      if (state.peekedIds.has(qId)) {
        state.peekedIds.delete(qId);
      } else {
        state.peekedIds.add(qId);
      }
      renderCurrentQuestion({ animate: false });
    });

    dom.btnRemoveWrong.addEventListener("click", () => {
      const qId = state.queue[state.currentIndex];
      if (!qId) return;
      wrongSet.delete(qId);
      delete state.wrongSessionAnswers[qId];
      saveState();
      updateStatsPanel();
      showToast(`已將原題 #${qId} 移出錯題本`);
      if (state.mode === "wrong") {
        rebuildQueue({ preserveCurrentId: false });
      } else {
        renderCurrentQuestion({ animate: false });
      }
    });

    dom.btnToggleNote.addEventListener("click", () => {
      const open = dom.btnToggleNote.getAttribute("aria-expanded") !== "true";
      setNoteOpen(open);
      if (open) dom.noteTextarea.focus();
    });

    dom.noteTextarea.addEventListener("input", () => {
      const qId = state.queue[state.currentIndex];
      if (!qId) return;
      dom.noteSaveState.textContent = "儲存中…";
      clearTimeout(noteSaveTimerId);
      noteSaveTimerId = setTimeout(() => {
        const val = dom.noteTextarea.value;
        if (val.trim()) {
          persisted.notes[qId] = val;
        } else {
          delete persisted.notes[qId];
        }
        saveState();
        dom.noteIndicatorDot.hidden = !val.trim();
        dom.noteSaveState.textContent = val.trim() ? "已自動儲存" : "已清除筆記";
        updateSingleCell(qId);
      }, 280);
    });

    dom.questionGrid.addEventListener("click", (e) => {
      const cell = e.target.closest(".q-cell");
      if (!cell) return;
      const qId = Number(cell.dataset.qid);
      if (state.mode === "exam" && (state.exam.phase === "setup" || state.exam.phase === "result")) {
        switchMode("random");
        const idx = state.queue.indexOf(qId);
        if (idx >= 0) {
          state.currentIndex = idx;
          renderCurrentQuestion({ animate: true });
        }
      } else {
        const idx = Number(cell.dataset.idx);
        goToIndex(idx);
      }
      if (drawerSpring.isOpen()) drawerSpring.close();
    });

    // Sidebar stat quick-action tiles: directly enter Wrong Review / Starred / Correct Filter
    dom.statTiles.forEach((tile) => {
      tile.addEventListener("click", () => {
        const action = tile.dataset.quickAction;
        if (action === "wrong") {
          switchMode("wrong");
        } else if (action === "starred") {
          switchMode("starred");
        } else {
          if (state.mode !== "random") switchMode("random");
          state.filters.status = state.filters.status === "correct" ? "all" : "correct";
          dom.statusFilter.value = state.filters.status;
          rebuildQueue({ preserveCurrentId: false });
        }
        if (drawerSpring.isOpen()) drawerSpring.close();
      });
    });

    dom.examCountChoices.addEventListener("click", (e) => {
      const btn = e.target.closest(".choice-pill");
      if (!btn) return;
      state.exam.count = Number(btn.dataset.count);
      dom.examCountChoices.querySelectorAll(".choice-pill").forEach((el) => {
        el.classList.toggle("is-selected", el === btn);
      });
      updateExamPoolHint();
    });

    dom.examScopeChoices.addEventListener("click", (e) => {
      const btn = e.target.closest(".choice-pill");
      if (!btn) return;
      state.exam.scope = btn.dataset.scope;
      dom.examScopeChoices.querySelectorAll(".choice-pill").forEach((el) => {
        el.classList.toggle("is-selected", el === btn);
      });
      updateExamPoolHint();
    });

    dom.examShuffleQuestions.addEventListener("change", () => {
      state.exam.shuffleQuestions = dom.examShuffleQuestions.checked;
    });

    dom.examShuffleOptions.addEventListener("change", () => {
      state.exam.shuffleOptions = dom.examShuffleOptions.checked;
    });

    dom.btnStartExam.addEventListener("click", startExam);

    dom.btnSubmitExam.addEventListener("click", () => {
      if (state.exam.phase === "reviewing") {
        state.exam.phase = "result";
        renderExamResult();
        rebuildQueue({ preserveCurrentId: false });
      } else {
        submitExam();
      }
    });

    dom.btnCancelExam.addEventListener("click", () => {
      if (state.exam.phase === "running") {
        if (!window.confirm("確定要結束本次模擬測驗嗎？")) return;
      }
      cancelOrResetExam();
    });

    dom.btnReviewExamWrong.addEventListener("click", () => {
      state.exam.reviewFilter = "wrong";
      state.exam.phase = "reviewing";
      rebuildQueue({ preserveCurrentId: false });
    });

    dom.btnReviewExamAll.addEventListener("click", () => {
      state.exam.reviewFilter = "all";
      state.exam.phase = "reviewing";
      rebuildQueue({ preserveCurrentId: false });
    });

    dom.btnNewExam.addEventListener("click", cancelOrResetExam);

    dom.btnDataModal.addEventListener("click", () => {
      dom.btnRestoreDefaultBank.hidden = !localStorage.getItem(CUSTOM_BANK_KEY);
      dom.mdImportStatus.textContent = "";
      dom.dataModal.hidden = false;
    });

    dom.btnCloseDataModal.addEventListener("click", () => {
      dom.dataModal.hidden = true;
    });

    dom.dataModal.addEventListener("click", (e) => {
      if (e.target === dom.dataModal) dom.dataModal.hidden = true;
    });

    dom.mdFileInput.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = parseMarkdownBank(text, file.name);
        if (parsed.questions.length === 0) {
          dom.mdImportStatus.textContent = "解析失敗：未偵測到符合格式的選擇題。";
          return;
        }
        activeBank = parsed;
        localStorage.setItem(CUSTOM_BANK_KEY, JSON.stringify(parsed));
        persisted.randomOrder = shuffleArray(parsed.questions.map((q) => q.id));
        saveState();
        rebuildBankIndex();
        populateFilterOptions();
        state.optionOrderMap.clear();
        rebuildQueue({ preserveCurrentId: false });
        updateStatsPanel();
        dom.btnRestoreDefaultBank.hidden = false;
        dom.mdImportStatus.textContent = `已成功匯入 ${parsed.questions.length} 題（${file.name}）`;
        showToast(`已更新題庫：共 ${parsed.questions.length} 題`);
      } catch (_) {
        dom.mdImportStatus.textContent = "讀取檔案時發生錯誤，請確認檔案為 UTF-8 編碼。";
      } finally {
        dom.mdFileInput.value = "";
      }
    });

    dom.btnRestoreDefaultBank.addEventListener("click", () => {
      localStorage.removeItem(CUSTOM_BANK_KEY);
      activeBank = defaultBank;
      persisted.randomOrder = shuffleArray(defaultBank.questions.map((q) => q.id));
      saveState();
      rebuildBankIndex();
      populateFilterOptions();
      state.optionOrderMap.clear();
      rebuildQueue({ preserveCurrentId: false });
      updateStatsPanel();
      dom.btnRestoreDefaultBank.hidden = true;
      dom.mdImportStatus.textContent = `已還原預設題庫（${defaultBank.questions.length} 題）`;
      showToast("已還原預設 109 題題庫");
    });

    dom.btnExportProgress.addEventListener("click", () => {
      saveState();
      const blob = new Blob([JSON.stringify(persisted, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `所得稅法刷題紀錄_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("已下載學習紀錄備份檔");
    });

    dom.jsonImportInput.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        if (!data || typeof data !== "object") throw new Error("invalid");
        persisted.records = data.records || {};
        persisted.wrongCounts = data.wrongCounts || {};
        persisted.notes = data.notes || {};
        wrongSet.clear();
        (data.wrongIds || []).forEach((id) => wrongSet.add(Number(id)));
        flaggedSet.clear();
        (data.flaggedIds || []).forEach((id) => flaggedSet.add(Number(id)));
        saveState();
        updateStatsPanel();
        rebuildQueue({ preserveCurrentId: true });
        dom.dataModal.hidden = true;
        showToast("已匯入刷題紀錄");
      } catch (_) {
        showToast("JSON 檔案格式不正確");
      } finally {
        dom.jsonImportInput.value = "";
      }
    });

    dom.btnResetAnswers.addEventListener("click", () => {
      if (!window.confirm("確定要清除所有作答與錯題紀錄嗎？（個人筆記與星星標記將會保留）")) return;
      persisted.records = {};
      persisted.wrongCounts = {};
      wrongSet.clear();
      state.wrongSessionAnswers = {};
      state.starredSessionAnswers = {};
      state.peekedIds.clear();
      saveState();
      updateStatsPanel();
      rebuildQueue({ preserveCurrentId: true });
      dom.dataModal.hidden = true;
      showToast("已清除作答紀錄（保留筆記與星星）");
    });

    dom.btnResetAll.addEventListener("click", () => {
      if (!window.confirm("確定要全部清空重置（包含作答、錯題、星星標記與所有個人筆記）嗎？")) return;
      persisted.records = {};
      persisted.wrongCounts = {};
      persisted.notes = {};
      wrongSet.clear();
      flaggedSet.clear();
      state.wrongSessionAnswers = {};
      state.starredSessionAnswers = {};
      state.peekedIds.clear();
      saveState();
      updateStatsPanel();
      rebuildQueue({ preserveCurrentId: false });
      dom.dataModal.hidden = true;
      showToast("已全部清空重置");
    });

    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.key === "Escape") {
        if (!dom.dataModal.hidden) {
          dom.dataModal.hidden = true;
          return;
        }
        if (drawerSpring.isOpen()) {
          drawerSpring.close();
          return;
        }
        if (isTyping) {
          document.activeElement.blur();
        }
        return;
      }

      if (isTyping || !dom.dataModal.hidden) return;
      if (dom.questionCard.hidden) return;

      const key = e.key.toUpperCase();

      const mapKey = { "1": "A", "2": "B", "3": "C", "4": "D", A: "A", B: "B", C: "C", D: "D" };
      if (mapKey[key]) {
        const disp = mapKey[key];
        const btn = dom.optionsList.querySelector(`.option-btn[data-disp-key="${disp}"]`);
        if (btn && !btn.disabled) {
          e.preventDefault();
          handleOptionSelect(btn.dataset.origKey);
        }
        return;
      }

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goToIndex(state.currentIndex - 1);
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        e.preventDefault();
        goToIndex(state.currentIndex + 1);
      } else if (key === "S" || key === "F") {
        e.preventDefault();
        toggleFlagCurrent();
      } else if (key === "N") {
        e.preventDefault();
        if (!dom.noteSection.hidden) {
          const open = dom.btnToggleNote.getAttribute("aria-expanded") !== "true";
          setNoteOpen(open);
          if (open) dom.noteTextarea.focus();
        }
      }
    });
  }

  // =========================================================================
  // 13. Boot
  // =========================================================================
  function init() {
    rebuildBankIndex();
    applyTheme(persisted.theme);
    dom.toggleRandomOrder.checked = persisted.prefs.randomOrder;
    dom.toggleShuffleOptions.checked = persisted.prefs.shuffleOptions;
    dom.toggleAutoAdvance.checked = persisted.prefs.autoAdvance;

    populateFilterOptions();
    bindEvents();
    updateStatsPanel();
    rebuildQueue({ preserveCurrentId: false });
    updateModeIndicator();
  }

  init();
})();
