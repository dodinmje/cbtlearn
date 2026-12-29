/**
 * app.js
 * 공부용 CBT 모의시험 플랫폼 메인 컨트롤러
 * - 초기 화면: 연습모드 / 시험모드 2개 진입 선택지
 * - 시험모드: 국시원 CBT 체험 프로그램 기준 (안내→교시 시작→풀이→답안 확인→종료 대기, 1단/2단, 80/100/125%)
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
    zoom: '100',           // '80' | '100' | '125'
    omrTab: 'all',         // 'all' | 'unanswered' | 'bookmarked'

    // Practice-only state
    explainOpen: {},       // { [origIdx]: true }
    answerRevealed: {},    // { [origIdx]: true }
    autoExplain: false,
    shuffleChoices: false,
    practiceFilter: 'all', // 'all' | 과목 id(meta.sections) | 'unanswered' | 'bookmarked'
    practiceCategory: 'all',

    // Timer
    remainingSec: 0,       // exam mode countdown
    elapsedSec: 0,         // practice mode stopwatch
    timerHandle: null,
    deadline: 0,           // 시험 종료 시각(ms) — 탭이 백그라운드여도 시간이 밀리지 않게 함
    stage: null,           // null | 'guide' | 'confirm' | 'wait'
    autoSubmitted: false,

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
      const params = new URLSearchParams(global.location.search);
      const reqCert = params.get('cert');
      if (reqCert && state.catalog.certifications.some(c => c.id === reqCert && c.status === 'active')) {
        state.certId = reqCert;
      }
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
      document.title = `${state.meta.shortName || state.meta.name} 모의시험`;
      $('entry-pill').textContent = state.meta.standard;
      $('entry-title').textContent = `${state.meta.name} CBT`;
      document.querySelectorAll('[data-time-limit]').forEach(el => { el.textContent = state.meta.timeLimitMinutes; });
      $('entry-subtitle').textContent = `${state.meta.authority} · 총 ${state.meta.totalQuestions}문항 · 시험시간 ${state.meta.timeLimitMinutes}분`;
      const choiceCount = state.meta.choiceCount || 5;
      if ($('entry-choice-keys')) $('entry-choice-keys').textContent = `1~${choiceCount}`;
      if ($('exam-card-tag')) {
        $('exam-card-tag').textContent = state.meta.examCardTag || `${state.meta.authority} CBT 기준`;
      }
      if ($('exam-card-desc')) {
        $('exam-card-desc').innerHTML = `${escapeHtml(state.meta.authority)} 공식 CBT 화면 구성·진행 순서로 <span data-time-limit>${state.meta.timeLimitMinutes}</span>분 동안 응시합니다.`;
      }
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
      : '시험모드 응시자 확인';

    const confirmBtn = $('start-modal-confirm');
    confirmBtn.className = 'btn ' + (isPractice ? 'btn-teal' : 'btn-primary');
    confirmBtn.textContent = isPractice ? '연습 시작하기' : '확인 (시험안내로 이동)';

    // 회차 목록 렌더
    renderModalSetList(isPractice);

    // 모드별 전용 옵션 표시
    $('modal-exam-notice').classList.toggle('hidden', isPractice);
    $('modal-practice-options').classList.toggle('hidden', !isPractice);
    $('modal-json-btn').classList.toggle('hidden', !isPractice);

    $('modal-exam-rule-text').textContent = state.meta.passingRule.description;
    if (isPractice) {
      $('modal-practice-scope').innerHTML = '<option value="all">전체 문항</option>' + state.meta.sections.map(s =>
        `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}만</option>`).join('');
    } else {
      $('modal-examinee-no').value = Engine.generateExamineeNo();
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
      questions = Object.values(bank).map((item, i) => ({ ...item.question, id: i + 1, srcKey: item.key }));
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

    const saved = Engine.loadProgress();
    if (saved && Object.keys(saved.answers || {}).length > 0 &&
        !confirm(`진행 중이던 "${saved.setTitle}" 기록이 지워집니다. 새로 시작할까요?`)) return;

    closeStartModal();
    startSession({
      guide: !isPractice,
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
    state.zoom = ['80', '100', '125'].includes(opts.zoom) ? opts.zoom : '100';
    state.autoSubmitted = false;
    state.omrTab = 'all';
    state.practiceFilter = 'all';
    state.practiceCategory = 'all';

    // Choice orders
    if (opts.choiceOrders) {
      state.choiceOrders = opts.choiceOrders;
    } else {
      state.choiceOrders = {};
      const choiceCount = (state.meta && state.meta.choiceCount) || 5;
      // 시험모드는 정답 번호 편중(특정 번호로 찍기)이 점수가 되지 않도록 항상 섞는다.
      // 등급·단계처럼 순서가 의미 있는 문항은 데이터의 fixedOrder로 제외한다.
      const shuffle = state.mode === 'exam' || state.shuffleChoices;
      state.allQuestions.forEach((q, idx) => {
        state.choiceOrders[idx] = Engine.createChoiceOrder(q.choices.length || choiceCount, shuffle && !q.fixedOrder);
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
    closeStage();
    if (opts.guide) {
      renderTimerDisplay();
      showGuide(0);
    } else {
      startTimer();
      persistProgress();
    }
  }

  function resumeSavedSession() {
    const saved = Engine.loadProgress();
    if (!saved) return;
    startSession(saved);
  }

  function persistProgress() {
    if (state.view !== 'cbt' || state.stage === 'guide') return;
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
      explainOpen: state.explainOpen,
      answerRevealed: state.answerRevealed,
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
      : `${state.meta.name} CBT 1교시`;

    $('cbt-candidate-meta').innerHTML = isPractice
      ? `<span>${escapeHtml(state.setTitle)}</span>`
      : `<span>응시번호: ${escapeHtml(state.examineeNo)}</span><span>성명: ${escapeHtml(state.candidateName)}</span>`;

    $('cbt-submit-btn').textContent = isPractice ? '채점·종료' : '답안 제출';
    $('practice-toolbar').classList.toggle('hidden', !isPractice);

    // Populate category dropdown in practice mode
    if (isPractice) {
      const cats = [...new Set(state.allQuestions.map(q => q.category || '일반'))];
      $('practice-category-select').innerHTML =
        `<option value="all">전체 단원 (${state.allQuestions.length})</option>` +
        cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
      $('practice-category-select').value = state.practiceCategory;
      $('practice-section-chips').innerHTML = state.meta.sections.map(s =>
        `<button type="button" class="filter-chip" data-pfilter="${escapeHtml(s.id)}">${escapeHtml(s.shortName || s.name)}</button>`).join('');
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
    const sectionIds = new Set((state.meta.sections || []).map(s => s.id));
    state.visibleIndices = state.allQuestions
      .map((q, i) => ({ q, i }))
      .filter(({ q, i }) => {
        if (sectionIds.has(state.practiceFilter) && q.subject !== state.practiceFilter) return false;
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
    ['80', '100', '125'].forEach(z => {
      $(`zoom-${z}-btn`).classList.toggle('active', state.zoom === z);
    });
    const scroll = $('cbt-question-scroll');
    scroll.classList.remove('zoom-80', 'zoom-100', 'zoom-125');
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
    const startedAt = Date.now();
    const baseElapsed = state.elapsedSec;
    state.deadline = startedAt + state.remainingSec * 1000;
    renderTimerDisplay();
    state.timerHandle = setInterval(() => {
      if (state.mode === 'exam') {
        const before = state.remainingSec;
        state.remainingSec = Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000));
        renderTimerDisplay();
        if (Math.floor(before / 15) !== Math.floor(state.remainingSec / 15)) persistProgress();
        if (state.remainingSec === 0) {
          state.autoSubmitted = true;
          submitExamNow();
          return;
        }
        [5, 10].some(min => {
          if (before > min * 60 && state.remainingSec <= min * 60) {
            showNotice({ body: `시험 종료 ${min}분 전입니다.` });
            return true;
          }
          return false;
        });
      } else {
        const before = state.elapsedSec;
        state.elapsedSec = baseElapsed + Math.floor((Date.now() - startedAt) / 1000);
        renderTimerDisplay();
        if (Math.floor(before / 20) !== Math.floor(state.elapsedSec / 20)) persistProgress();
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
      $('cbt-timer-label').textContent = '남은시간';
      $('cbt-time-limit').textContent = `제한시간 : ${state.meta.timeLimitMinutes}분`;
      display.textContent = Engine.formatMinSec(state.remainingSec);
      timerBox.classList.toggle('danger', state.remainingSec <= 600);
      timerBox.title = '남은 시험 시간';
    } else {
      $('cbt-timer-label').textContent = '경과시간';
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
    const counts = { all: total, bookmarked: Object.keys(state.bookmarks).length, unanswered };
    document.querySelectorAll('[data-count]').forEach(el => { el.textContent = counts[el.dataset.count]; });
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
    container.innerHTML = positions.map(pos => state.mode === 'exam' ? buildExamQuestionHtml(pos) : buildQuestionCardHtml(pos)).join('');

    // Wire events inside cards
    container.querySelectorAll('.question-card, .exam-q').forEach(card => {
      const pos = Number(card.dataset.pos);
      const origIdx = Number(card.dataset.origIdx);

      card.addEventListener('click', () => {
        if (state.currentPos !== pos) {
          state.currentPos = pos;
          container.querySelectorAll('.question-card, .exam-q').forEach(c => c.classList.toggle('active-focus', Number(c.dataset.pos) === pos));
          renderOmrPanel();
          renderFooterNav();
        }
      });

      const bmBtn = card.querySelector('.q-bookmark-btn, .exam-check-btn');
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
        if (state.mode === 'practice') row.addEventListener('contextmenu', (e) => {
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
          state.answerRevealed[origIdx] = state.explainOpen[origIdx]; // 접으면 정답도 함께 숨긴다
          renderQuestionsArea();
          renderOmrPanel();
        });
      }

      const ansToggleBtn = card.querySelector('.btn-toggle-answer');
      if (ansToggleBtn) {
        ansToggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          // 해설이 열려 있으면 해설만 접고 정답은 남긴다
          state.answerRevealed[origIdx] = state.explainOpen[origIdx] ? true : !state.answerRevealed[origIdx];
          state.explainOpen[origIdx] = false;
          renderQuestionsArea();
          renderOmrPanel();
        });
      }
    });
  }

  function getSectionName(subjectId) {
    const sec = (state.meta.sections || []).find(s => s.id === subjectId);
    return sec ? sec.name : subjectId;
  }

  // 시험모드에서는 단원명·출처 표시처럼 실제 시험에 없는 단서를 보여주지 않는다
  function examStem(q) {
    return String(q.stem).replace(/^\[[^\]]*예시문항\]\s*/, '');
  }

  function buildExamQuestionHtml(pos) {
    const origIdx = state.visibleIndices[pos];
    const q = state.allQuestions[origIdx];
    const marked = Boolean(state.bookmarks[origIdx]);
    const choices = state.choiceOrders[origIdx].map((c, i) => `
      <div class="choice-row ${state.answers[origIdx] === c ? 'selected' : ''}" data-orig-choice="${c}">
        <span class="choice-circle">${i + 1}</span><span class="choice-text">${escapeHtml(q.choices[c])}</span>
      </div>`).join('');
    return `
      <article class="exam-q ${marked ? 'is-checked' : ''}" data-pos="${pos}" data-orig-idx="${origIdx}">
        <div class="exam-q-top">
          <div class="exam-q-section">${escapeHtml(getSectionName(q.subject))}</div>
          <button type="button" class="exam-check-btn ${marked ? 'marked' : ''}"><span>✔</span>${marked ? '체크됨' : '체크문제'}</button>
        </div>
        <p class="exam-q-guide">가장 적합한 답을 하나만 고르시오.</p>
        <div class="q-stem"><span class="num">${q.id}.</span>${escapeHtml(examStem(q))}</div>
        ${q.box ? `<div class="q-box">${escapeHtml(q.box)}</div>` : ''}
        <div class="choices-list">${choices}</div>
      </article>`;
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
    renderHeaderCounts();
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
    if (Math.abs(step) === 2) next -= next % 2;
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
    $('btn-prev-q').disabled = totalVis === 0 || state.currentPos <= (isTwoCol ? 1 : 0);
    $('btn-next-q').disabled = totalVis === 0 || (isTwoCol ? state.currentPos - state.currentPos % 2 + 2 >= totalVis : state.currentPos >= totalVis - 1);

    const page = isTwoCol ? Math.floor(state.currentPos / 2) + 1 : state.currentPos + 1;
    const pages = isTwoCol ? Math.ceil(totalVis / 2) : totalVis;
    $('footer-progress-text').textContent = totalVis > 0 ? `${page}/${pages}` : '0/0';
  }

  /* ========================================================================
     7. 우측 OMR 답안 표기란 (국시원 CBT 스타일)
  ======================================================================== */
  function renderOmrPanel() {
    const listEl = $('omr-list');
    const choiceCount = (state.meta && state.meta.choiceCount) || 5;
    const displayedSet = new Set(getDisplayedPositions().map(p => state.visibleIndices[p]));

    if (state.mode === 'exam') {
      renderExamOmr(listEl);
      return;
    }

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

  function pad2(n) { return String(n).padStart(2, '0'); }

  function bubblesHtml(origIdx, clickable) {
    return state.choiceOrders[origIdx].map((c, i) => {
      const cls = `exam-bubble ${state.answers[origIdx] === c ? 'marked' : ''}`;
      return clickable
        ? `<button type="button" class="${cls}" data-omr-q="${origIdx}" data-omr-c="${c}" aria-label="${state.allQuestions[origIdx].id}번 문항 ${i + 1}번 답">${i + 1}</button>`
        : `<span class="${cls}">${i + 1}</span>`;
    }).join('');
  }

  function renderExamOmr(listEl) {
    listEl.innerHTML = state.allQuestions.map((q, i) => `
      <div class="exam-omr-row" data-omr-jump="${i}">
        <span class="flag">${state.bookmarks[i] ? '✔' : ''}</span>
        <span class="no">${pad2(q.id)}</span>
        <div class="bubbles">${bubblesHtml(i, true)}</div>
      </div>`).join('');
    listEl.querySelectorAll('[data-omr-jump]').forEach(row => row.addEventListener('click', (e) => {
      const b = e.target.closest('.exam-bubble');
      if (b) selectChoice(Number(b.dataset.omrQ), Number(b.dataset.omrC));
      else jumpToOrigIndex(Number(row.dataset.omrJump));
    }));
  }

  /* ========================================================================
     7-1. 알림 / 문제 보기 / 시험 단계 화면
  ======================================================================== */
  let noticeOnOk = null;
  let noticeOnExtra = null;

  function showNotice({ title = '알림', body = '', html = '', onOk = null, extra = '', onExtra = null }) {
    $('notice-title').textContent = title;
    if (html) $('notice-body').innerHTML = html;
    else $('notice-body').textContent = body;
    noticeOnOk = onOk;
    noticeOnExtra = onExtra;
    $('notice-extra').textContent = extra;
    $('notice-extra').classList.toggle('hidden', !extra);
    $('notice-modal').classList.remove('hidden');
    $('notice-ok').focus();
  }

  function closeNotice(callback) {
    $('notice-modal').classList.add('hidden');
    noticeOnOk = noticeOnExtra = null;
    if (callback) callback();
  }

  let viewerTab = 'all';

  function openViewer(tab) {
    viewerTab = tab;
    document.querySelectorAll('[data-viewer-tab]').forEach(b => b.classList.toggle('active', b.dataset.viewerTab === tab));
    const items = state.allQuestions.map((q, i) => ({ q, i })).filter(({ i }) =>
      tab === 'all' || (tab === 'bookmarked' ? state.bookmarks[i] : state.answers[i] === undefined));
    $('viewer-list').innerHTML = items.map(({ q, i }) => `
      <button type="button" class="viewer-item" data-viewer-jump="${i}">
        <span class="no">${q.id}</span>
        <div>${escapeHtml(state.mode === 'exam' ? examStem(q) : q.stem)}</div>
        ${q.box ? `<div class="box">${escapeHtml(q.box)}</div>` : ''}
        ${state.choiceOrders[i].map((c, n) => `<div class="${state.answers[i] === c ? 'chosen' : ''}">${CIRCLE_NUMS[n]} ${escapeHtml(q.choices[c])}</div>`).join('')}
      </button>`).join('') || '<div>해당하는 문제가 없습니다.</div>';
    $('viewer-list').scrollTop = 0;
    $('viewer-modal').classList.remove('hidden');
  }

  function closeViewer() { $('viewer-modal').classList.add('hidden'); }

  function showCandidateInfo() {
    if (state.mode !== 'exam') return;
    showNotice({
      title: '응시자 정보',
      html: `<table class="info-table">
        <tr><th>시험명</th><td>${escapeHtml(state.meta.name)} CBT</td></tr>
        <tr><th>응시번호</th><td>${escapeHtml(state.examineeNo)}</td></tr>
        <tr><th>성명</th><td>${escapeHtml(state.candidateName)}</td></tr></table>`,
      extra: '모의시험 중단 (초기 화면)',
      onExtra: () => { persistProgress(); renderEntryScreen(); }
    });
  }

  function openStage(name, html) {
    state.stage = name;
    $('exam-stage').innerHTML = html;
    $('exam-stage').classList.remove('hidden');
    $('exam-stage').scrollTop = 0;
    $('cbt-screen').classList.add('cbt-screen--stage');
    renderClock();
  }

  function closeStage() {
    state.stage = null;
    $('exam-stage').classList.add('hidden');
    $('cbt-screen').classList.remove('cbt-screen--stage');
  }

  function renderClock() {
    const d = new Date();
    $('cbt-clock').innerHTML = `현재 날짜 : ${pad2(d.getFullYear() % 100)}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}<br />현재 시간 : ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function guidePages() {
    const m = state.meta;
    const secs = m.sections.map((s, i) => `${i + 1}. ${escapeHtml(s.name)}`).join('<br />');
    return [
      ['유의사항', `<ul><li>시작·종료 안내방송이 없습니다. 화면의 남은시간을 확인하며 시간 안에 풀어 주세요.</li><li>종료 10분 전과 5분 전에 알림창이 뜨고, 시간이 끝나면 답안이 자동으로 제출됩니다.</li><li>실제 시험에서는 응시표와 신분증을 지참하고 정해진 시간까지 입실해야 합니다.</li><li>휴대전화 등 통신·전자기기는 소지만 해도 부정행위로 처리될 수 있습니다.</li>${(m.examNotes || []).map(n => `<li>${escapeHtml(n)}</li>`).join('')}</ul>`],
      ['부정행위', `<ul><li>대리시험, 다른 응시자와 대화하거나 신호를 주고받는 행위</li><li>다른 응시자의 모니터를 보거나 답안을 알려주는 행위</li><li>시험문제나 답안을 기록·촬영하거나 다른 사람에게 알리는 행위</li></ul>`],
      ['비밀유지', `<p>시험문제는 어떤 형태로도 외부에 알리거나 인터넷에 올리거나 출판물로 만들 수 없습니다. 위반하면 부정행위로 처리되며 민·형사상 책임을 질 수 있습니다.</p>`],
      ['사용법', `<ul><li><b>상단</b>: 글자크기(80/100/125%), 화면배치(1단/2단 보기), 제한시간·남은시간</li><li><b>문제풀이</b>: 보기 또는 오른쪽 답안 표기란을 눌러 답을 표시하고, 다시 볼 문제는 [체크문제]를 누릅니다.</li><li><b>하단</b>: 이전/다음, 전체·체크·안푼 문제 보기, 답안 제출</li><li>답안을 제출해도 시간이 남아 있으면 [다시 풀기]로 돌아올 수 있습니다.</li><li>왼쪽 위 응시자 정보를 누르면 모의시험을 중단할 수 있습니다.</li></ul>`],
      ['시간표', `<table class="info-table"><tr><th>교시</th><th>시험과목</th><th>시험형식</th><th>시험시간</th></tr><tr><td>1교시</td><td>${secs}</td><td>객관식 (${m.choiceCount}지선다)</td><td>${m.timeLimitMinutes}분</td></tr></table>`]
    ];
  }

  function showGuide(step) {
    const pages = guidePages();
    const steps = `<div class="stage-steps">${[...pages.map(p => p[0]), '교시대기'].map((t, i) => `<span class="${i === step ? 'on' : ''}">${t}</span>`).join('')}</div>`;
    const last = step === pages.length;
    openStage('guide', `<div class="stage-card"><h2>${last ? '교시 시작 대기' : `시험안내 - ${pages[step][0]}`}</h2>${steps}
      ${last
        ? `<div class="stage-wait"><div class="seat">좌석번호<b>01</b></div>교시 시작 버튼을 누르면 시험이 시작됩니다.<br /><button type="button" class="stage-big-btn" data-act="start">교시 시작</button></div>`
        : `<div class="stage-body">${pages[step][1]}</div>`}
      <div class="stage-nav">
        <button type="button" class="btn btn-foot" data-act="${step === 0 ? 'cancel' : 'prev'}">${step === 0 ? '나가기' : '이전'}</button>
        <strong>${step + 1}/${pages.length + 1}</strong>
        ${last ? '' : '<button type="button" class="btn btn-foot-submit" data-act="next">다음</button><button type="button" class="btn btn-foot" data-act="skip">안내 건너뛰기</button>'}
      </div></div>`);
    const acts = {
      cancel: () => { closeStage(); renderEntryScreen(); },
      prev: () => showGuide(step - 1),
      next: () => showGuide(step + 1),
      skip: () => showGuide(pages.length),
      start: () => { closeStage(); startTimer(); persistProgress(); }
    };
    $('exam-stage').querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', acts[b.dataset.act]));
  }

  // 답안 제출 → (알림) → 답안 확인 → 교시 종료 대기 → 다시 풀기 / 채점
  function requestExamSubmit() {
    const left = state.allQuestions.filter((_, i) => state.answers[i] === undefined).length;
    showNotice({
      body: left > 0 ? `안 푼 문제(${left}개)가 있습니다. 그래도 답안을 제출하시겠습니까?` : '답안을 제출하시겠습니까?',
      onOk: showConfirmStage
    });
  }

  function showConfirmStage() {
    let last = null;
    const rows = state.allQuestions.map((q, i) => {
      const head = q.subject !== last ? `<h3>${escapeHtml(getSectionName(q.subject))}</h3>` : '';
      last = q.subject;
      return `${head}<div class="confirm-row ${state.answers[i] === undefined ? 'empty' : ''}"><span class="no">${pad2(q.id)}</span><div class="bubbles">${bubblesHtml(i, false)}</div></div>`;
    }).join('');
    openStage('confirm', `<div class="confirm-wrap">
      <div class="confirm-side"><table class="info-table">
        <tr><th>시험명</th><td>${escapeHtml(state.meta.name)} CBT</td></tr>
        <tr><th>교시</th><td>1교시</td></tr>
        <tr><th>응시번호</th><td>${escapeHtml(state.examineeNo)}</td></tr>
        <tr><th>성명</th><td>${escapeHtml(state.candidateName)}</td></tr>
        <tr><th>푼 문제<br />/전체문제</th><td>${Object.keys(state.answers).length} / ${state.allQuestions.length}</td></tr></table></div>
      <div class="confirm-main"><h2>답안 표기란<small>(* 현재 상태에서는 답안 수정이 불가합니다. 수정하려면 확인 후 문제풀이 화면으로 되돌아가세요.)</small></h2>${rows}</div>
      </div><div class="stage-nav" style="padding-top:20px;"><button type="button" class="btn btn-foot-submit" id="stage-confirm-ok">확인</button></div>`);
    $('stage-confirm-ok').addEventListener('click', showWaitStage);
  }

  function showWaitStage() {
    openStage('wait', `<div class="stage-card"><h2>교시 종료 대기</h2>
      <div class="stage-wait"><div class="seat">좌석번호<b>01</b></div>
        <b>"수고하셨습니다.<br />작성하신 답안이 정상적으로 제출되었습니다."</b><br />"교시 종료 시까지 자리에서 대기해 주세요."<br />
        <span class="blue">시험시간 내에는 언제든지 문제풀이 화면으로 되돌아가실 수 있습니다.</span><br />
        <button type="button" class="stage-big-btn" id="stage-resume">다시 풀기</button>
        <button type="button" class="stage-big-btn" id="stage-grade" style="background:#15803d;">시험 종료 · 채점 결과 보기</button>
        <div class="stage-practice-note">채점 결과 보기는 모의시험용 기능입니다. 실제 시험은 시험 다음 날 합격자를 발표합니다.</div>
      </div><div class="stage-red">PC 임의조작 시 부정 행위 등으로 처리될 수 있습니다.</div></div>`);
    $('stage-resume').addEventListener('click', closeStage);
    $('stage-grade').addEventListener('click', submitExamNow);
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
    if (state.mode === 'exam') { requestExamSubmit(); return; }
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
    closeNotice();
    closeViewer();
    closeStage();
    closeMobileOmr();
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
    if (state.autoSubmitted) $('result-meta-line').textContent += ' · 시험시간 종료로 자동 제출됨';
    $('result-verdict').textContent = state.mode === 'practice'
      ? '연습 결과'
      : (result.passed ? '합격을 축하합니다 (합격)' : '불합격 (기준 미달)');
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
      // 응시할 때 화면에 보였던 번호로 표시 (보기 섞기 반영)
      const order = state.choiceOrders[d.index];
      const chosenText = d.chosen !== null ? `${CIRCLE_NUMS[order.indexOf(d.chosen)]} ${q.choices[d.chosen]}` : '미응답';
      const ansText = `${CIRCLE_NUMS[order.indexOf(q.answer)]} ${q.choices[q.answer]}`;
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
    ['80', '100', '125'].forEach(z => {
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
    $('cbt-candidate-meta').addEventListener('click', showCandidateInfo);
    $('cbt-seat-btn').addEventListener('click', showCandidateInfo);
    document.querySelectorAll('[data-open-viewer]').forEach(b => b.addEventListener('click', () => openViewer(b.dataset.openViewer)));
    document.querySelectorAll('[data-viewer-tab]').forEach(b => b.addEventListener('click', () => openViewer(b.dataset.viewerTab)));
    $('viewer-close').addEventListener('click', closeViewer);
    $('viewer-list').addEventListener('click', (e) => {
      const item = e.target.closest('[data-viewer-jump]');
      if (!item) return;
      closeViewer();
      jumpToOrigIndex(Number(item.dataset.viewerJump));
    });
    $('notice-close').addEventListener('click', () => closeNotice());
    $('notice-ok').addEventListener('click', () => closeNotice(noticeOnOk));
    $('notice-extra').addEventListener('click', () => closeNotice(noticeOnExtra));
    setInterval(() => { if (state.stage) renderClock(); }, 1000);
    window.addEventListener('pagehide', persistProgress);

    // Practice toolbar
    // 과목 버튼은 자격증마다 다시 그려지므로 툴바에서 한 번에 받는다
    $('practice-toolbar').addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-chip');
      if (!btn) return;
      state.practiceFilter = btn.dataset.pfilter;
      updatePracticeFilterChips();
      rebuildVisibleIndices();
      state.currentPos = 0;
      renderAllCbt();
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
        state.choiceOrders[idx] = Engine.createChoiceOrder(q.choices.length, state.shuffleChoices && !q.fixedOrder);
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
      const wrongQs = state.lastResult.details.filter(d => !d.isCorrect).map((d, i) => ({ ...d.question, id: i + 1, srcKey: d.question.srcKey || `${state.setId}::${d.question.id}` }));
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
      if (state.stage || ['submit-modal', 'json-modal', 'viewer-modal', 'notice-modal'].some(id => !$(id).classList.contains('hidden'))) return;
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
        state.answerRevealed[origIdx] = state.explainOpen[origIdx]; // 접으면 정답도 함께 숨긴다
        renderQuestionsArea();
        renderOmrPanel();
      }
    });

    window.addEventListener('resize', () => {
      if (state.view === 'cbt') renderAllCbt();
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
