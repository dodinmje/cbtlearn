/**
 * app.js
 * 공부용 CBT 모의시험 플랫폼 메인 컨트롤러
 * - 초기 화면: 연습모드 / 시험모드 2개 진입 선택지
 * - 시험모드: 국시원 요양보호사 CBT 100% 동일 환경 (1단/2단, 100/125/150%, OMR, 110분 타이머, 합격판정)
 * - 연습모드: 시험모드 유사 UI + 풀이/해설 토글, 정답 확인, 즉시 해설 스위치, 보기 섞기, 단원 필터, JSON 가져오기
 */
(function (global) {
  const CBT = global.CBT;
  const DataLoader = CBT.DataLoader;
  const Engine = CBT.Engine;
  const CIRCLE_NUMS = ['①', '②', '③', '④', '⑤'];

  const state = {
    catalog: null,
    certId: 'yoyang',
    meta: null,
    availableSets: [],

    // Active session
    view: 'entry', // 'entry' | 'cbt' | 'result'
    mode: 'exam',  // 'exam' | 'practice'
    setId: null,
    setTitle: '',
    candidateName: '응시자',
    examineeNo: '',

    allQuestions: [],      // 원본 문항 목록
    visibleIndices: [],    // 필터 적용된 문항 인덱스 목록 (exam 모드는 전체)
    currentPos: 0,         // visibleIndices 내 현재 위치
    answers: {},           // { [origIdx]: originalChoiceIdx }
    bookmarks: {},         // { [origIdx]: true }
    eliminated: {},        // { [origIdx]: { [originalChoiceIdx]: true } }
    choiceOrders: {},      // { [origIdx]: [origChoiceIdx, ...] } (보기 섞기)

    // UI settings
    layout: '1col',        // '1col' | '2col'
    zoom: '100',           // '100' | '125' | '150'
    omrTab: 'all',         // 'all' | 'unanswered' | 'bookmarked'

    // Practice-only state
    explainOpen: {},       // { [origIdx]: true }
    answerRevealed: {},    // { [origIdx]: true }
    autoExplain: false,
    shuffleChoices: false,
    practiceFilter: 'all', // 'all' | 'written' | 'practical' | 'unanswered' | 'bookmarked'
    practiceCategory: 'all',

    // Timer
    remainingSec: 0,       // exam mode countdown
    elapsedSec: 0,         // practice mode stopwatch
    timerHandle: null,

    // Result
    lastResult: null,
    reviewFilter: 'all'    // 'all' | 'wrong'
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ========================================================================
     초기화 & 자격증 로딩
  ======================================================================== */
  async function init() {
    try {
      state.catalog = await DataLoader.loadCatalog();
      renderCertSelector();
      await selectCertification(state.certId);
      bindGlobalEvents();
      renderEntryScreen();
    } catch (err) {
      console.error(err);
      document.body.innerHTML = `<div style="padding:32px;font-family:sans-serif;">
        <h2>데이터를 불러오지 못했습니다</h2>
        <p>${escapeHtml(err.message)}</p>
        <p>GitHub Pages 또는 로컬 웹서버(예: Live Server)로 열거나 <code>node tools/validate-data.mjs</code>를 실행해 주세요.</p>
      </div>`;
    }
  }

  function renderCertSelector() {
    const sel = $('cert-selector');
    if (!sel || !state.catalog) return;
    sel.innerHTML = state.catalog.certifications.map(c => {
      const suffix = c.status === 'coming_soon' ? ' (준비중)' : '';
      return `<option value="${escapeHtml(c.id)}" ${c.id === state.certId ? 'selected' : ''}>${escapeHtml(c.name)}${suffix}</option>`;
    }).join('');
  }

  async function selectCertification(certId) {
    const cert = state.catalog.certifications.find(c => c.id === certId);
    if (!cert) return;
    if (cert.status === 'coming_soon') {
      alert(`[${cert.name}] 과목은 추후 문항 추가를 위한 확장 구조(data/exams/${cert.id}/)가 준비되어 있습니다.\n현재는 요양보호사 CBT 모의시험을 이용하실 수 있습니다.`);
      $('cert-selector').value = state.certId;
      return;
    }
    state.certId = certId;
    state.meta = await DataLoader.loadCertMeta(certId);
    state.availableSets = await DataLoader.getAvailableSets(certId);
    renderEntryScreen();
  }

  /* ========================================================================
     1. 초기 화면 (연습모드 / 시험모드 2개 선택지만 깔끔하게)
  ======================================================================== */
  function renderEntryScreen() {
    stopTimer();
    state.view = 'entry';
    $('entry-screen').classList.remove('hidden');
    $('cbt-screen').classList.add('hidden');
    $('result-screen').classList.add('hidden');

    if (state.meta) {
      $('entry-pill').textContent = state.meta.standard;
      $('entry-title').textContent = `${state.meta.name} CBT`;
      $('entry-subtitle').textContent = `${state.meta.authority} · 총 ${state.meta.totalQuestions}문항 · 시험시간 ${state.meta.timeLimitMinutes}분`;
    }

    // 이어풀기 배너 확인
    const saved = Engine.loadProgress();
    const banner = $('resume-banner');
    if (saved && saved.certId === state.certId && Array.isArray(saved.allQuestions) && saved.allQuestions.length > 0) {
      const answered = Object.keys(saved.answers || {}).length;
      const modeLabel = saved.mode === 'exam' ? '시험모드' : '연습모드';
      const timeInfo = saved.mode === 'exam'
        ? `남은 시간 ${Engine.formatTime(saved.remainingSec)}`
        : `경과 시간 ${Engine.formatTime(saved.elapsedSec)}`;
      $('resume-info').textContent = `[${modeLabel}] ${saved.setTitle} · ${answered}/${saved.allQuestions.length}문항 응답 · ${timeInfo}`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  /* ========================================================================
     2. 시작 설정 모달 (모드 카드 클릭 시)
  ======================================================================== */
  let modalSelectedMode = 'exam';
  let modalSelectedSetId = null;

  async function openStartModal(mode) {
    modalSelectedMode = mode;
    state.availableSets = await DataLoader.getAvailableSets(state.certId);
    modalSelectedSetId = state.availableSets[0] ? state.availableSets[0].id : null;

    const isPractice = mode === 'practice';
    const header = $('start-modal-header');
    header.className = 'modal-header' + (isPractice ? ' modal-header--practice' : '');
    $('start-modal-title').textContent = isPractice
      ? '연습모드 설정'
      : '시험모드 입실 확인 (실제 국시원 CBT)';

    const confirmBtn = $('start-modal-confirm');
    confirmBtn.className = 'btn ' + (isPractice ? 'btn-teal' : 'btn-primary');
    confirmBtn.textContent = isPractice ? '연습 시작하기' : '시험 시작 (타이머 작동)';

    // 회차 목록 렌더
    renderModalSetList(isPractice);

    // 모드별 전용 옵션 표시
    $('modal-exam-notice').classList.toggle('hidden', isPractice);
    $('modal-practice-options').classList.toggle('hidden', !isPractice);
    $('modal-json-btn').classList.toggle('hidden', !isPractice);

    if (!isPractice) {
      const no = Engine.generateExamineeNo();
      $('modal-examinee-no').value = no;
      $('modal-exam-rule-text').textContent = state.meta.passingRule.description;
    }

    $('start-modal').classList.remove('hidden');
  }

  function renderModalSetList(isPractice) {
    const container = $('modal-set-list');
    const wrongBank = Engine.getWrongBank(state.certId);
    const wrongCount = Object.keys(wrongBank).length;

    let html = state.availableSets.map(s => {
      const selected = s.id === modalSelectedSetId;
      const customBadge = s.isCustom ? ' <span style="color:#0f766e;font-size:0.75rem;">[추가됨]</span>' : '';
      return `
        <div class="set-option ${isPractice ? 'set-option--practice' : ''} ${selected ? 'selected' : ''}" data-set-id="${escapeHtml(s.id)}">
          <input type="radio" name="modal-set" ${selected ? 'checked' : ''} style="margin-top:3px;" />
          <div style="flex:1;">
            <div class="set-option-title">${escapeHtml(s.title)}${customBadge} <span style="font-weight:500;color:#64748b;font-size:0.8rem;">(${s.questionCount}문항)</span></div>
            <div class="set-option-desc">${escapeHtml(s.description || '')}</div>
          </div>
          ${s.isCustom ? `<button type="button" class="btn btn-sm btn-secondary" data-del-set="${escapeHtml(s.id)}">삭제</button>` : ''}
        </div>
      `;
    }).join('');

    if (isPractice && wrongCount > 0) {
      const selected = modalSelectedSetId === '__wrong_bank__';
      html += `
        <div class="set-option set-option--practice ${selected ? 'selected' : ''}" data-set-id="__wrong_bank__">
          <input type="radio" name="modal-set" ${selected ? 'checked' : ''} style="margin-top:3px;" />
          <div style="flex:1;">
            <div class="set-option-title">누적 오답노트 집중 복습 <span style="color:#b91c1c;font-size:0.8rem;">(${wrongCount}문항)</span></div>
            <div class="set-option-desc">그동안 틀렸던 문항만 모아서 다시 풀어봅니다.</div>
          </div>
        </div>
      `;
    }

    container.innerHTML = html;

    container.querySelectorAll('.set-option').forEach(el => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-del-set]')) return;
        modalSelectedSetId = el.dataset.setId;
        renderModalSetList(isPractice);
      });
    });

    container.querySelectorAll('[data-del-set]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.delSet;
        if (!confirm('추가한 사용자 JSON 문제집을 삭제할까요?')) return;
        DataLoader.deleteCustomSet(id);
        state.availableSets = await DataLoader.getAvailableSets(state.certId);
        if (modalSelectedSetId === id) {
          modalSelectedSetId = state.availableSets[0] ? state.availableSets[0].id : null;
        }
        renderModalSetList(isPractice);
      });
    });
  }

  function closeStartModal() {
    $('start-modal').classList.add('hidden');
  }

  async function confirmStartSession() {
    if (!modalSelectedSetId) {
      alert('응시할 회차를 선택해 주세요.');
      return;
    }

    let questions = [];
    let setTitle = '';

    if (modalSelectedSetId === '__wrong_bank__') {
      const bank = Engine.getWrongBank(state.certId);
      questions = Object.values(bank).map((item, i) => ({ ...item.question, id: i + 1 }));
      setTitle = '누적 오답노트 집중 복습';
    } else {
      const setObj = await DataLoader.loadExamSet(state.certId, modalSelectedSetId);
      questions = setObj.questions || [];
      setTitle = setObj.title;
    }

    if (questions.length === 0) {
      alert('문항이 없습니다.');
      return;
    }

    const isPractice = modalSelectedMode === 'practice';
    const scope = isPractice ? $('modal-practice-scope').value : 'all';
    if (isPractice && scope !== 'all') {
      questions = questions.filter(q => q.subject === scope);
      if (questions.length === 0) {
        alert('선택한 과목에 해당하는 문항이 없습니다.');
        return;
      }
    }

    const candidateName = ($('modal-candidate-name').value || '').trim() || '응시자';
    const examineeNo = isPractice ? '' : ($('modal-examinee-no').value || Engine.generateExamineeNo());
    const shuffle = isPractice ? $('modal-shuffle-choices').checked : false;
    const autoExplain = isPractice ? $('modal-auto-explain').checked : false;

    closeStartModal();
    startSession({
      mode: modalSelectedMode,
      setId: modalSelectedSetId,
      setTitle,
      candidateName,
      examineeNo,
      allQuestions: questions,
      shuffleChoices: shuffle,
      autoExplain
    });
  }

  function startSession(opts) {
    stopTimer();
    state.view = 'cbt';
    state.mode = opts.mode;
    state.setId = opts.setId;
    state.setTitle = opts.setTitle;
    state.candidateName = opts.candidateName || '응시자';
    state.examineeNo = opts.examineeNo || Engine.generateExamineeNo();
    state.allQuestions = opts.allQuestions;
    state.answers = opts.answers || {};
    state.bookmarks = opts.bookmarks || {};
    state.eliminated = opts.eliminated || {};
    state.explainOpen = opts.explainOpen || {};
    state.answerRevealed = opts.answerRevealed || {};
    state.autoExplain = Boolean(opts.autoExplain);
    state.shuffleChoices = Boolean(opts.shuffleChoices);
    state.layout = opts.layout || '1col';
    state.zoom = opts.zoom || '100';
    state.omrTab = 'all';
    state.practiceFilter = 'all';
    state.practiceCategory = 'all';

    // Choice orders
    if (opts.choiceOrders) {
      state.choiceOrders = opts.choiceOrders;
    } else {
      state.choiceOrders = {};
      const choiceCount = (state.meta && state.meta.choiceCount) || 5;
      state.allQuestions.forEach((q, idx) => {
        state.choiceOrders[idx] = Engine.createChoiceOrder(q.choices.length || choiceCount, state.shuffleChoices);
      });
    }

    state.remainingSec = opts.remainingSec != null
      ? opts.remainingSec
      : (state.meta ? state.meta.timeLimitMinutes * 60 : 110 * 60);
    state.elapsedSec = opts.elapsedSec || 0;

    rebuildVisibleIndices();
    state.currentPos = Math.min(opts.currentPos || 0, Math.max(0, state.visibleIndices.length - 1));

    // Switch screen
    $('entry-screen').classList.add('hidden');
    $('result-screen').classList.add('hidden');
    const cbtEl = $('cbt-screen');
    cbtEl.classList.remove('hidden');
    cbtEl.classList.toggle('cbt-screen--practice', state.mode === 'practice');

    setupCbtChrome();
    renderAllCbt();
    startTimer();
    persistProgress();
  }

  function resumeSavedSession() {
    const saved = Engine.loadProgress();
    if (!saved) return;
    startSession(saved);
  }

  function persistProgress() {
    if (state.view !== 'cbt') return;
    Engine.saveProgress({
      certId: state.certId,
      mode: state.mode,
      setId: state.setId,
      setTitle: state.setTitle,
      candidateName: state.candidateName,
      examineeNo: state.examineeNo,
      allQuestions: state.allQuestions,
      answers: state.answers,
      bookmarks: state.bookmarks,
      eliminated: state.eliminated,
      choiceOrders: state.choiceOrders,
      autoExplain: state.autoExplain,
      shuffleChoices: state.shuffleChoices,
      layout: state.layout,
      zoom: state.zoom,
      currentPos: state.currentPos,
      remainingSec: state.remainingSec,
      elapsedSec: state.elapsedSec
    });
  }

  /* ========================================================================
     3. CBT 화면 크롬 & 연습모드 툴바 설정
  ======================================================================== */
  function setupCbtChrome() {
    const isPractice = state.mode === 'practice';
    $('cbt-exam-title').textContent = isPractice
      ? `${state.meta.shortName} 연습모드`
      : `${state.meta.name}(CBT)`;

    $('cbt-candidate-meta').innerHTML = isPractice
      ? `<span>${escapeHtml(state.setTitle)}</span>`
      : `<span>응시번호: <strong>${escapeHtml(state.examineeNo)}</strong></span><span>|</span><span>성명: <strong>${escapeHtml(state.candidateName)}</strong></span>`;

    $('cbt-submit-btn').textContent = isPractice ? '채점·종료' : '답안 제출';
    $('practice-toolbar').classList.toggle('hidden', !isPractice);

    // Populate category dropdown in practice mode
    if (isPractice) {
      const cats = [...new Set(state.allQuestions.map(q => q.category || '일반'))];
      $('practice-category-select').innerHTML =
        `<option value="all">전체 단원 (${state.allQuestions.length})</option>` +
        cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
      $('practice-category-select').value = state.practiceCategory;
      $('toggle-auto-explain').checked = state.autoExplain;
      $('toggle-shuffle-choices').checked = state.shuffleChoices;
      updatePracticeFilterChips();
    }

    updateLayoutButtons();
    updateZoomButtons();
    updateOmrTabButtons();
  }

  function rebuildVisibleIndices() {
    if (state.mode === 'exam') {
      state.visibleIndices = state.allQuestions.map((_, i) => i);
      return;
    }
    state.visibleIndices = state.allQuestions
      .map((q, i) => ({ q, i }))
      .filter(({ q, i }) => {
        if (state.practiceFilter === 'written' && q.subject !== 'written') return false;
        if (state.practiceFilter === 'practical' && q.subject !== 'practical') return false;
        if (state.practiceFilter === 'unanswered' && state.answers[i] !== undefined) return false;
        if (state.practiceFilter === 'bookmarked' && !state.bookmarks[i]) return false;
        if (state.practiceCategory !== 'all' && (q.category || '일반') !== state.practiceCategory) return false;
        return true;
      })
      .map(x => x.i);
  }

  function updatePracticeFilterChips() {
    document.querySelectorAll('#practice-toolbar .filter-chip').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.pfilter === state.practiceFilter);
    });
  }

  function updateLayoutButtons() {
    $('layout-1col-btn').classList.toggle('active', state.layout === '1col');
    $('layout-2col-btn').classList.toggle('active', state.layout === '2col');
  }

  function updateZoomButtons() {
    ['100', '125', '150'].forEach(z => {
      $(`zoom-${z}-btn`).classList.toggle('active', state.zoom === z);
    });
    const scroll = $('cbt-question-scroll');
    scroll.classList.remove('zoom-100', 'zoom-125', 'zoom-150');
    scroll.classList.add(`zoom-${state.zoom}`);
  }

  function updateOmrTabButtons() {
    document.querySelectorAll('.omr-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.omrtab === state.omrTab);
    });
  }

  /* ========================================================================
     4. 타이머
  ======================================================================== */
  function startTimer() {
    stopTimer();
    renderTimerDisplay();
    state.timerHandle = setInterval(() => {
      if (state.mode === 'exam') {
        state.remainingSec = Math.max(0, state.remainingSec - 1);
        renderTimerDisplay();
        if (state.remainingSec % 15 === 0) persistProgress();
        if (state.remainingSec === 0) {
          stopTimer();
          alert('시험 시간이 종료되어 답안이 자동 제출됩니다.');
          submitExamNow();
        }
      } else {
        state.elapsedSec += 1;
        renderTimerDisplay();
        if (state.elapsedSec % 20 === 0) persistProgress();
      }
    }, 1000);
  }

  function stopTimer() {
    if (state.timerHandle) {
      clearInterval(state.timerHandle);
      state.timerHandle = null;
    }
  }

  function renderTimerDisplay() {
    const timerBox = $('cbt-timer-box');
    const display = $('cbt-timer-display');
    if (state.mode === 'exam') {
      display.textContent = Engine.formatTime(state.remainingSec);
      timerBox.classList.toggle('danger', state.remainingSec <= 600);
      timerBox.title = '남은 시험 시간';
    } else {
      display.textContent = Engine.formatTime(state.elapsedSec);
      timerBox.classList.remove('danger');
      timerBox.title = '연습 경과 시간 (제한 없음)';
    }
  }

  /* ========================================================================
     5. 문제지 렌더링 (1단 / 2단 모두 지원) + 연습모드 풀이/해설 토글
  ======================================================================== */
  function renderAllCbt() {
    renderHeaderCounts();
    renderQuestionsArea();
    renderOmrPanel();
    renderFooterNav();
  }

  function renderHeaderCounts() {
    const total = state.allQuestions.length;
    const answered = Object.keys(state.answers).length;
    const unanswered = total - answered;
    $('cbt-unanswered-count').textContent = String(unanswered);
    $('omr-stats-text').textContent = `응답 ${answered}/${total} · 미응답 ${unanswered}`;
  }

  function getDisplayedPositions() {
    if (state.visibleIndices.length === 0) return [];
    if (state.layout === '2col' && window.innerWidth > 960) {
      const startPos = state.currentPos % 2 === 0 ? state.currentPos : state.currentPos - 1;
      const list = [startPos];
      if (startPos + 1 < state.visibleIndices.length) list.push(startPos + 1);
      return list;
    }
    return [state.currentPos];
  }

  function renderQuestionsArea() {
    const container = $('question-columns');
    const isTwoCol = state.layout === '2col' && window.innerWidth > 960;
    container.classList.toggle('two-col', isTwoCol);

    if (state.visibleIndices.length === 0) {
      container.innerHTML = `
        <div class="question-card" style="text-align:center;padding:48px 24px;">
          <div style="font-size:1.05rem;font-weight:700;color:#334155;">선택한 필터 조건에 맞는 문항이 없습니다.</div>
          <p style="font-size:0.86rem;color:#64748b;margin:8px 0 18px;">필터를 '전체'로 변경하면 모든 문항을 볼 수 있습니다.</p>
          <button type="button" class="btn btn-teal btn-sm" id="reset-pfilter-btn">전체 문항 보기</button>
        </div>
      `;
      const resetBtn = $('reset-pfilter-btn');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          state.practiceFilter = 'all';
          state.practiceCategory = 'all';
          $('practice-category-select').value = 'all';
          updatePracticeFilterChips();
          rebuildVisibleIndices();
          state.currentPos = 0;
          renderAllCbt();
        });
      }
      return;
    }

    const positions = getDisplayedPositions();
    container.innerHTML = positions.map(pos => buildQuestionCardHtml(pos)).join('');

    // Wire events inside cards
    container.querySelectorAll('.question-card').forEach(card => {
      const pos = Number(card.dataset.pos);
      const origIdx = Number(card.dataset.origIdx);

      card.addEventListener('click', () => {
        if (state.currentPos !== pos) {
          state.currentPos = pos;
          container.querySelectorAll('.question-card').forEach(c => c.classList.toggle('active-focus', Number(c.dataset.pos) === pos));
          renderOmrPanel();
          renderFooterNav();
        }
      });

      const bmBtn = card.querySelector('.q-bookmark-btn');
      if (bmBtn) {
        bmBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleBookmark(origIdx);
        });
      }

      card.querySelectorAll('.choice-row').forEach(row => {
        const origChoice = Number(row.dataset.origChoice);
        row.addEventListener('click', (e) => {
          if (e.target.closest('.choice-elim-btn')) return;
          selectChoice(origIdx, origChoice);
        });
        row.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          toggleEliminate(origIdx, origChoice);
        });
      });

      card.querySelectorAll('.choice-elim-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleEliminate(origIdx, Number(btn.dataset.origChoice));
        });
      });

      // Practice-only buttons
      const expToggleBtn = card.querySelector('.btn-toggle-explain');
      if (expToggleBtn) {
        expToggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          state.explainOpen[origIdx] = !state.explainOpen[origIdx];
          if (state.explainOpen[origIdx]) state.answerRevealed[origIdx] = true;
          renderQuestionsArea();
          renderOmrPanel();
        });
      }

      const ansToggleBtn = card.querySelector('.btn-toggle-answer');
      if (ansToggleBtn) {
        ansToggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          state.answerRevealed[origIdx] = !state.answerRevealed[origIdx];
          renderQuestionsArea();
          renderOmrPanel();
        });
      }
    });
  }

  function getSectionLabel(subjectId) {
    const sec = (state.meta.sections || []).find(s => s.id === subjectId);
    return sec ? sec.shortName : subjectId;
  }

  function buildQuestionCardHtml(pos) {
    const origIdx = state.visibleIndices[pos];
    const q = state.allQuestions[origIdx];
    const isPractice = state.mode === 'practice';
    const isFocused = pos === state.currentPos;
    const chosen = state.answers[origIdx];
    const isMarked = Boolean(state.bookmarks[origIdx]);
    const order = state.choiceOrders[origIdx] || q.choices.map((_, i) => i);
    const elimMap = state.eliminated[origIdx] || {};

    const showAnswer = isPractice && (Boolean(state.answerRevealed[origIdx]) || Boolean(state.explainOpen[origIdx]));
    const showExplain = isPractice && Boolean(state.explainOpen[origIdx]);

    const choicesHtml = order.map((origChoiceIdx, displayIdx) => {
      const isSelected = chosen === origChoiceIdx;
      const isElim = Boolean(elimMap[origChoiceIdx]);
      const isCorrectChoice = origChoiceIdx === q.answer;

      let extraClass = '';
      if (showAnswer) {
        if (isCorrectChoice) extraClass = 'correct-reveal';
        else if (isSelected && !isCorrectChoice) extraClass = 'wrong-reveal';
      }

      return `
        <div class="choice-row ${isSelected ? 'selected' : ''} ${isElim ? 'eliminated' : ''} ${extraClass}"
             data-orig-choice="${origChoiceIdx}">
          <span class="choice-circle">${displayIdx + 1}</span>
          <span class="choice-text">${escapeHtml(q.choices[origChoiceIdx])}</span>
          <button type="button" class="choice-elim-btn" data-orig-choice="${origChoiceIdx}" title="오답 소거(취소선)">${isElim ? '복원' : '소거'}</button>
        </div>
      `;
    }).join('');

    // Display answer number based on current display order
    const displayAnswerNum = order.indexOf(q.answer) + 1;
    let judgeBadgeHtml = '';
    if (chosen === undefined) {
      judgeBadgeHtml = `<span class="judge-pill neutral">미선택</span>`;
    } else if (chosen === q.answer) {
      judgeBadgeHtml = `<span class="judge-pill ok">정답입니다</span>`;
    } else {
      judgeBadgeHtml = `<span class="judge-pill err">오답입니다</span>`;
    }

    const practiceAssistHtml = isPractice ? `
      <div class="practice-assist">
        <div class="practice-assist-actions">
          <button type="button" class="btn btn-sm ${showExplain ? 'btn-teal' : 'btn-secondary'} btn-toggle-explain">
            ${showExplain ? '해설 접기 (H)' : '풀이/해설 보기 (H)'}
          </button>
          <button type="button" class="btn btn-sm btn-secondary btn-toggle-answer">
            ${showAnswer && !showExplain ? '정답 숨기기' : '정답만 확인'}
          </button>
          ${showAnswer && !showExplain ? `<span style="font-size:0.84rem;font-weight:800;color:#0e4a47;">정답: ${CIRCLE_NUMS[displayAnswerNum - 1] || displayAnswerNum}</span>` : ''}
        </div>
        ${showExplain ? `
          <div class="practice-explain-panel">
            <div class="practice-explain-head">
              <span>정답: ${CIRCLE_NUMS[displayAnswerNum - 1] || displayAnswerNum} ${escapeHtml(q.choices[q.answer])}</span>
              ${judgeBadgeHtml}
            </div>
            <div>${escapeHtml(q.explanation || '등록된 해설이 없습니다.')}</div>
          </div>
        ` : ''}
      </div>
    ` : '';

    return `
      <article class="question-card ${isFocused ? 'active-focus' : ''}" data-pos="${pos}" data-orig-idx="${origIdx}">
        <div class="q-meta-bar">
          <div class="q-meta-left">
            <span class="q-num-badge">문제 ${q.id}</span>
            <span class="q-subject-tag">${escapeHtml(getSectionLabel(q.subject))} · ${escapeHtml(q.category || '일반')}</span>
          </div>
          <button type="button" class="q-bookmark-btn ${isMarked ? 'marked' : ''}">
            ${isMarked ? '★ 체크됨' : '☆ 체크'}
          </button>
        </div>

        <div class="q-stem">${escapeHtml(q.stem)}</div>

        ${q.box ? `<div class="q-box"><span class="q-box-label">&lt;보기&gt;</span>${escapeHtml(q.box)}</div>` : ''}

        <div class="choices-list">${choicesHtml}</div>

        ${practiceAssistHtml}
      </article>
    `;
  }

  /* ========================================================================
     6. 답안 선택 / 체크 / 소거 / 이동
  ======================================================================== */
  function selectChoice(origIdx, origChoiceIdx) {
    state.answers[origIdx] = origChoiceIdx;
    if (state.mode === 'practice' && state.autoExplain) {
      state.answerRevealed[origIdx] = true;
      state.explainOpen[origIdx] = true;
    }
    renderHeaderCounts();
    renderQuestionsArea();
    renderOmrPanel();
    persistProgress();
  }

  function toggleBookmark(origIdx) {
    if (state.bookmarks[origIdx]) delete state.bookmarks[origIdx];
    else state.bookmarks[origIdx] = true;
    renderQuestionsArea();
    renderOmrPanel();
    renderFooterNav();
    persistProgress();
  }

  function toggleEliminate(origIdx, origChoiceIdx) {
    if (!state.eliminated[origIdx]) state.eliminated[origIdx] = {};
    if (state.eliminated[origIdx][origChoiceIdx]) delete state.eliminated[origIdx][origChoiceIdx];
    else state.eliminated[origIdx][origChoiceIdx] = true;
    renderQuestionsArea();
  }

  function moveQuestion(delta) {
    if (state.visibleIndices.length === 0) return;
    const step = (state.layout === '2col' && window.innerWidth > 960) ? delta * 2 : delta;
    let next = state.currentPos + step;
    if (next < 0) next = 0;
    if (next >= state.visibleIndices.length) next = state.visibleIndices.length - 1;
    state.currentPos = next;
    renderQuestionsArea();
    renderOmrPanel();
    renderFooterNav();
    $('cbt-question-scroll').scrollTop = 0;
    persistProgress();
  }

  function jumpToOrigIndex(origIdx) {
    let pos = state.visibleIndices.indexOf(origIdx);
    if (pos === -1) {
      // 연습모드 필터 때문에 숨겨져 있으면 전체로 자동 전환
      state.practiceFilter = 'all';
      state.practiceCategory = 'all';
      $('practice-category-select').value = 'all';
      updatePracticeFilterChips();
      rebuildVisibleIndices();
      pos = state.visibleIndices.indexOf(origIdx);
    }
    if (pos >= 0) {
      state.currentPos = pos;
      renderQuestionsArea();
      renderOmrPanel();
      renderFooterNav();
      $('cbt-question-scroll').scrollTop = 0;
      closeMobileOmr();
      persistProgress();
    }
  }

  function renderFooterNav() {
    const totalVis = state.visibleIndices.length;
    const isTwoCol = state.layout === '2col' && window.innerWidth > 960;
    $('btn-prev-q').disabled = totalVis === 0 || state.currentPos <= 0;
    $('btn-next-q').disabled = totalVis === 0 || (isTwoCol ? state.currentPos + 2 >= totalVis : state.currentPos >= totalVis - 1);

    const origIdx = state.visibleIndices[state.currentPos];
    const isMarked = origIdx !== undefined && Boolean(state.bookmarks[origIdx]);
    $('btn-footer-bookmark').textContent = isMarked ? '★ 체크 해제' : '☆ 나중에 볼 문제 체크';
    $('footer-progress-text').textContent = totalVis > 0
      ? `${state.currentPos + 1} / ${totalVis} 문항`
      : '0 / 0 문항';
  }

  /* ========================================================================
     7. 우측 OMR 답안 표기란 (국시원 CBT 스타일)
  ======================================================================== */
  function renderOmrPanel() {
    const listEl = $('omr-list');
    const choiceCount = (state.meta && state.meta.choiceCount) || 5;
    const displayedSet = new Set(getDisplayedPositions().map(p => state.visibleIndices[p]));

    let lastSubject = null;
    const rows = [];

    state.allQuestions.forEach((q, origIdx) => {
      const chosen = state.answers[origIdx];
      const isAnswered = chosen !== undefined;
      const isMarked = Boolean(state.bookmarks[origIdx]);

      if (state.omrTab === 'unanswered' && isAnswered) return;
      if (state.omrTab === 'bookmarked' && !isMarked) return;

      if (q.subject !== lastSubject) {
        lastSubject = q.subject;
        const sec = (state.meta.sections || []).find(s => s.id === q.subject);
        rows.push(`<div class="omr-section-divider">${escapeHtml(sec ? sec.name : q.subject)}</div>`);
      }

      const order = state.choiceOrders[origIdx] || Array.from({ length: choiceCount }, (_, i) => i);
      const showPracticeJudge = state.mode === 'practice' && (state.answerRevealed[origIdx] || state.explainOpen[origIdx]);

      const bubbles = order.map((origChoiceIdx, displayIdx) => {
        let cls = 'omr-bubble';
        if (chosen === origChoiceIdx) {
          cls += ' marked';
          if (showPracticeJudge) {
            cls += (origChoiceIdx === q.answer ? ' marked-ok' : ' marked-err');
          }
        }
        return `<button type="button" class="${cls}" data-omr-q="${origIdx}" data-omr-c="${origChoiceIdx}">${displayIdx + 1}</button>`;
      }).join('');

      rows.push(`
        <div class="omr-row ${displayedSet.has(origIdx) ? 'current' : ''} ${!isAnswered ? 'unanswered' : ''}" data-omr-jump="${origIdx}">
          <span class="omr-qnum">${q.id}</span>
          <div class="omr-bubbles">${bubbles}</div>
          <span class="omr-flag">${isMarked ? '★' : ''}</span>
        </div>
      `);
    });

    if (rows.length === 0) {
      listEl.innerHTML = `<div style="padding:24px 12px;text-align:center;font-size:0.82rem;color:#64748b;">표시할 문항이 없습니다.</div>`;
      return;
    }

    listEl.innerHTML = rows.join('');

    listEl.querySelectorAll('[data-omr-jump]').forEach(row => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.omr-bubble')) return;
        jumpToOrigIndex(Number(row.dataset.omrJump));
      });
    });

    listEl.querySelectorAll('.omr-bubble').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const origIdx = Number(btn.dataset.omrQ);
        const origChoice = Number(btn.dataset.omrC);
        selectChoice(origIdx, origChoice);
      });
    });
  }

  function openMobileOmr() {
    $('omr-panel').classList.add('open');
    $('omr-backdrop').classList.add('open');
  }

  function closeMobileOmr() {
    $('omr-panel').classList.remove('open');
    $('omr-backdrop').classList.remove('open');
  }

  /* ========================================================================
     8. 최종 제출 확인 모달 & 채점/성적표 화면
  ======================================================================== */
  function openSubmitModal() {
    const total = state.allQuestions.length;
    const answered = Object.keys(state.answers).length;
    const unansweredList = state.allQuestions
      .map((q, i) => ({ q, i }))
      .filter(({ i }) => state.answers[i] === undefined);

    $('submit-summary-text').innerHTML = `
      총 <strong>${total}문항</strong> 중 <strong>${answered}문항</strong> 응답,
      <strong style="color:${unansweredList.length > 0 ? '#b91c1c' : '#15803d'}">미응답 ${unansweredList.length}문항</strong>입니다.
    `;

    const unWrap = $('submit-unanswered-wrap');
    if (unansweredList.length > 0) {
      unWrap.classList.remove('hidden');
      $('submit-unanswered-list').innerHTML = unansweredList.map(({ q, i }) =>
        `<button type="button" class="unanswered-chip" data-jump-un="${i}">${q.id}번</button>`
      ).join('');
      unWrap.querySelectorAll('[data-jump-un]').forEach(btn => {
        btn.addEventListener('click', () => {
          closeSubmitModal();
          jumpToOrigIndex(Number(btn.dataset.jumpUn));
        });
      });
    } else {
      unWrap.classList.add('hidden');
    }

    $('submit-modal').classList.remove('hidden');
  }

  function closeSubmitModal() {
    $('submit-modal').classList.add('hidden');
  }

  function submitExamNow() {
    closeSubmitModal();
    stopTimer();
    Engine.clearProgress();

    const result = Engine.gradeExam(state.meta, state.allQuestions, state.answers);
    state.lastResult = result;
    state.reviewFilter = 'all';

    // 오답노트 및 이력 저장
    Engine.recordWrongAnswers(state.certId, state.setId, state.allQuestions, state.answers);
    Engine.saveHistory({
      certId: state.certId,
      mode: state.mode,
      setId: state.setId,
      setTitle: state.setTitle,
      candidateName: state.candidateName,
      total: result.total,
      totalCorrect: result.totalCorrect,
      totalPercent: result.totalPercent,
      passed: result.passed,
      date: new Date().toLocaleString('ko-KR')
    });

    renderResultScreen(result);
  }

  function renderResultScreen(result) {
    state.view = 'result';
    $('entry-screen').classList.add('hidden');
    $('cbt-screen').classList.add('hidden');
    $('result-screen').classList.remove('hidden');

    const topEl = $('result-banner-top');
    topEl.className = 'result-banner-top ' + (result.passed ? 'pass' : 'fail');

    const modeBadge = state.mode === 'exam' ? '실전 CBT 시험모드' : '연습모드 채점';
    $('result-meta-line').textContent = `${modeBadge} · ${state.setTitle} · 수험자: ${state.candidateName}`;
    $('result-verdict').textContent = result.passed ? '합격을 축하합니다 (합격)' : '불합격 (기준 미달)';
    $('result-sub-verdict').textContent = result.passed
      ? `총 ${result.totalCorrect}/${result.total}문항 정답 (${result.totalPercent}%) — 모든 과목 합격 기준 충족`
      : `${result.failReason} · 총 ${result.totalCorrect}/${result.total}문항 정답 (${result.totalPercent}%)`;

    // 과목별 성적 카드
    const cardsHtml = [
      `<div class="score-card">
        <div class="score-card-label">총점</div>
        <div class="score-card-val">${result.totalCorrect} / ${result.total}점</div>
        <div class="score-card-sub ${result.passed ? 'ok' : 'err'}">정답률 ${result.totalPercent}% (미응답 ${result.unansweredCount}문항)</div>
      </div>`,
      ...result.sections.map(s => `
        <div class="score-card">
          <div class="score-card-label">${escapeHtml(s.name)}</div>
          <div class="score-card-val">${s.correct} / ${s.total}점</div>
          <div class="score-card-sub ${s.passed ? 'ok' : 'err'}">
            ${s.percent}% · 기준 ${s.requiredCorrect}점 이상 (${s.passed ? '통과' : '과락'})
          </div>
        </div>
      `)
    ].join('');
    $('result-score-cards').innerHTML = cardsHtml;

    // 오답 복습 버튼
    const wrongCount = result.details.filter(d => !d.isCorrect).length;
    const retryWrongBtn = $('btn-retry-wrong');
    retryWrongBtn.classList.toggle('hidden', wrongCount === 0);
    retryWrongBtn.textContent = `틀린 ${wrongCount}문항 연습모드로 바로 복습`;

    // 단원별 정답률 바
    $('result-category-bars').innerHTML = result.categories.map(c => {
      const fillClass = c.percent < 60 ? 'low' : (c.percent >= 80 ? 'high' : '');
      return `
        <div class="cat-bar-row">
          <span style="font-weight:600;color:#334155;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(c.category)}">${escapeHtml(c.category)}</span>
          <div class="cat-bar-track"><div class="cat-bar-fill ${fillClass}" style="width:${c.percent}%"></div></div>
          <span style="text-align:right;font-weight:700;color:#475569;">${c.correct}/${c.total} (${c.percent}%)</span>
        </div>
      `;
    }).join('');

    renderReviewList();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderReviewList() {
    if (!state.lastResult) return;
    const list = state.lastResult.details.filter(d => state.reviewFilter === 'all' || !d.isCorrect);
    $('review-filter-all').classList.toggle('active', state.reviewFilter === 'all');
    $('review-filter-wrong').classList.toggle('active', state.reviewFilter === 'wrong');

    if (list.length === 0) {
      $('result-review-list').innerHTML = `<div style="padding:24px;text-align:center;color:#64748b;">표시할 문항이 없습니다.</div>`;
      return;
    }

    $('result-review-list').innerHTML = list.map(d => {
      const q = d.question;
      const chosenText = d.chosen !== null ? `${CIRCLE_NUMS[d.chosen]} ${q.choices[d.chosen]}` : '미응답';
      const ansText = `${CIRCLE_NUMS[q.answer]} ${q.choices[q.answer]}`;
      return `
        <div class="review-item ${d.isCorrect ? 'right' : 'wrong'}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
            <span style="font-weight:800;font-size:0.9rem;color:#0f172a;">문제 ${q.id} <span style="font-weight:600;color:#64748b;font-size:0.78rem;">(${escapeHtml(getSectionLabel(q.subject))} · ${escapeHtml(q.category)})</span></span>
            <span class="judge-pill ${d.isCorrect ? 'ok' : 'err'}">${d.isCorrect ? '정답' : '오답'}</span>
          </div>
          <div style="font-weight:700;font-size:0.95rem;color:#1e293b;margin-bottom:8px;white-space:pre-line;">${escapeHtml(q.stem)}</div>
          ${q.box ? `<div class="q-box" style="margin-bottom:8px;font-size:0.86rem;">${escapeHtml(q.box)}</div>` : ''}
          <div style="font-size:0.85rem;color:#334155;margin-bottom:4px;">내 답안: <strong style="color:${d.isCorrect ? '#15803d' : '#b91c1c'}">${escapeHtml(chosenText)}</strong></div>
          <div style="font-size:0.85rem;color:#15803d;margin-bottom:8px;">정답: <strong>${escapeHtml(ansText)}</strong></div>
          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:10px 12px;font-size:0.84rem;color:#334155;line-height:1.6;">
            <strong>해설:</strong> ${escapeHtml(q.explanation || '해설 없음')}
          </div>
        </div>
      `;
    }).join('');
  }

  /* ========================================================================
     9. JSON 문제집 가져오기/검증 모달 (제미나이 자료 등 즉시 병합용)
  ======================================================================== */
  function openJsonModal() {
    $('json-input-area').value = '';
    $('json-validate-msg').textContent = '';
    $('json-modal').classList.remove('hidden');
  }

  function closeJsonModal() {
    $('json-modal').classList.add('hidden');
  }

  async function importCustomJson() {
    const raw = $('json-input-area').value.trim();
    const msgEl = $('json-validate-msg');
    if (!raw) {
      msgEl.style.color = '#b91c1c';
      msgEl.textContent = 'JSON 데이터를 붙여넣거나 파일을 선택해 주세요.';
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      msgEl.style.color = '#b91c1c';
      msgEl.textContent = `JSON 문법 오류: ${e.message}`;
      return;
    }

    const res = DataLoader.validateAndNormalizeSet(parsed, state.meta);
    if (!res.ok) {
      msgEl.style.color = '#b91c1c';
      msgEl.textContent = '검증 실패:\n' + res.errors.slice(0, 6).join('\n');
      return;
    }

    DataLoader.saveCustomSet(res.normalized);
    state.availableSets = await DataLoader.getAvailableSets(state.certId);
    modalSelectedSetId = res.normalized.id;
    renderModalSetList(true);
    closeJsonModal();

    const warnNote = res.warnings.length > 0 ? `\n(경고 ${res.warnings.length}건 자동 보정됨)` : '';
    alert(`"${res.normalized.title}" (${res.normalized.questions.length}문항)이 추가되었습니다!${warnNote}`);
  }

  /* ========================================================================
     10. 이벤트 바인딩 & 단축키
  ======================================================================== */
  function bindGlobalEvents() {
    $('cert-selector').addEventListener('change', (e) => selectCertification(e.target.value));

    // Entry 2 cards
    $('card-practice-mode').addEventListener('click', () => openStartModal('practice'));
    $('card-exam-mode').addEventListener('click', () => openStartModal('exam'));

    // Resume banner
    $('btn-resume-exam').addEventListener('click', resumeSavedSession);
    $('btn-clear-resume').addEventListener('click', () => {
      Engine.clearProgress();
      renderEntryScreen();
    });

    // Start modal
    $('start-modal-close').addEventListener('click', closeStartModal);
    $('start-modal-cancel').addEventListener('click', closeStartModal);
    $('start-modal-confirm').addEventListener('click', confirmStartSession);
    $('modal-json-btn').addEventListener('click', openJsonModal);

    // JSON modal
    $('json-modal-close').addEventListener('click', closeJsonModal);
    $('json-modal-cancel').addEventListener('click', closeJsonModal);
    $('json-modal-import').addEventListener('click', importCustomJson);
    $('json-file-input').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => { $('json-input-area').value = String(reader.result || ''); };
      reader.readAsText(file, 'utf-8');
    });

    // CBT header controls
    $('layout-1col-btn').addEventListener('click', () => { state.layout = '1col'; updateLayoutButtons(); renderQuestionsArea(); renderOmrPanel(); renderFooterNav(); });
    $('layout-2col-btn').addEventListener('click', () => { state.layout = '2col'; updateLayoutButtons(); renderQuestionsArea(); renderOmrPanel(); renderFooterNav(); });
    ['100', '125', '150'].forEach(z => {
      $(`zoom-${z}-btn`).addEventListener('click', () => { state.zoom = z; updateZoomButtons(); });
    });

    $('cbt-home-btn').addEventListener('click', () => {
      if (confirm('초기 화면으로 돌아가시겠습니까? (현재 진행 상태는 자동 저장됩니다.)')) {
        persistProgress();
        renderEntryScreen();
      }
    });
    $('cbt-submit-btn').addEventListener('click', openSubmitModal);
    $('mobile-omr-btn').addEventListener('click', openMobileOmr);
    $('omr-backdrop').addEventListener('click', closeMobileOmr);
    $('omr-close-btn').addEventListener('click', closeMobileOmr);

    // OMR tabs
    document.querySelectorAll('.omr-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        state.omrTab = btn.dataset.omrtab;
        updateOmrTabButtons();
        renderOmrPanel();
      });
    });

    // Footer nav
    $('btn-prev-q').addEventListener('click', () => moveQuestion(-1));
    $('btn-next-q').addEventListener('click', () => moveQuestion(1));
    $('btn-footer-bookmark').addEventListener('click', () => {
      const origIdx = state.visibleIndices[state.currentPos];
      if (origIdx !== undefined) toggleBookmark(origIdx);
    });

    // Practice toolbar
    document.querySelectorAll('#practice-toolbar .filter-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.practiceFilter = btn.dataset.pfilter;
        updatePracticeFilterChips();
        rebuildVisibleIndices();
        state.currentPos = 0;
        renderAllCbt();
      });
    });
    $('practice-category-select').addEventListener('change', (e) => {
      state.practiceCategory = e.target.value;
      rebuildVisibleIndices();
      state.currentPos = 0;
      renderAllCbt();
    });
    $('toggle-auto-explain').addEventListener('change', (e) => {
      state.autoExplain = e.target.checked;
      persistProgress();
    });
    $('toggle-shuffle-choices').addEventListener('change', (e) => {
      state.shuffleChoices = e.target.checked;
      state.allQuestions.forEach((q, idx) => {
        state.choiceOrders[idx] = Engine.createChoiceOrder(q.choices.length, state.shuffleChoices);
      });
      renderAllCbt();
      persistProgress();
    });

    // Submit modal
    $('submit-modal-close').addEventListener('click', closeSubmitModal);
    $('submit-modal-cancel').addEventListener('click', closeSubmitModal);
    $('submit-modal-confirm').addEventListener('click', submitExamNow);

    // Result screen
    $('btn-result-home').addEventListener('click', renderEntryScreen);
    $('btn-retry-wrong').addEventListener('click', () => {
      if (!state.lastResult) return;
      const wrongQs = state.lastResult.details.filter(d => !d.isCorrect).map((d, i) => ({ ...d.question, id: i + 1 }));
      if (wrongQs.length === 0) return;
      startSession({
        mode: 'practice',
        setId: state.setId + '-wrong',
        setTitle: `${state.setTitle} 오답 복습`,
        candidateName: state.candidateName,
        allQuestions: wrongQs,
        autoExplain: true,
        shuffleChoices: false
      });
    });
    $('review-filter-all').addEventListener('click', () => { state.reviewFilter = 'all'; renderReviewList(); });
    $('review-filter-wrong').addEventListener('click', () => { state.reviewFilter = 'wrong'; renderReviewList(); });

    // Keyboard shortcuts (only in CBT view when no modal/input focused)
    document.addEventListener('keydown', (e) => {
      if (state.view !== 'cbt') return;
      if (!$('submit-modal').classList.contains('hidden') || !$('json-modal').classList.contains('hidden')) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

      const origIdx = state.visibleIndices[state.currentPos];
      if (origIdx === undefined) return;

      if (e.key === 'ArrowLeft') { e.preventDefault(); moveQuestion(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); moveQuestion(1); }
      else if (/^[1-5]$/.test(e.key)) {
        const displayIdx = Number(e.key) - 1;
        const order = state.choiceOrders[origIdx];
        if (order && displayIdx < order.length) {
          selectChoice(origIdx, order[displayIdx]);
        }
      } else if ((e.key === 'h' || e.key === 'H') && state.mode === 'practice') {
        state.explainOpen[origIdx] = !state.explainOpen[origIdx];
        if (state.explainOpen[origIdx]) state.answerRevealed[origIdx] = true;
        renderQuestionsArea();
        renderOmrPanel();
      }
    });

    window.addEventListener('resize', () => {
      if (state.view === 'cbt') renderQuestionsArea();
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
