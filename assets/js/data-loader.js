/**
 * data-loader.js
 * - GitHub Pages(HTTP/HTTPS)에서는 분리된 JSON 파일(./data/...)을 동적으로 fetch 로드
 * - 로컬 file:// 직접 실행 시 CORS로 fetch가 막히면 window.__CBT_BUNDLE__로 자동 폴백
 * - 브라우저 내 커스텀 JSON 회차 추가/삭제(localStorage) 및 스키마 검증 지원
 */
(function (global) {
  const CBT = (global.CBT = global.CBT || {});
  const CUSTOM_SETS_KEY = 'cbt_platform_custom_sets_v1';

  const cache = {
    catalog: null,
    metas: {},
    sets: {}
  };

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
    return await res.json();
  }

  async function loadCatalog() {
    if (cache.catalog) return cache.catalog;
    try {
      cache.catalog = await fetchJson('./data/catalog.json');
      return cache.catalog;
    } catch (err) {
      if (global.__CBT_BUNDLE__ && global.__CBT_BUNDLE__.catalog) {
        cache.catalog = global.__CBT_BUNDLE__.catalog;
        return cache.catalog;
      }
      throw err;
    }
  }

  async function loadCertMeta(certId) {
    if (cache.metas[certId]) return cache.metas[certId];
    const catalog = await loadCatalog();
    const cert = catalog.certifications.find(c => c.id === certId);
    if (!cert) throw new Error(`알 수 없는 자격증 ID: ${certId}`);

    let meta;
    try {
      meta = await fetchJson(cert.metaPath);
    } catch (err) {
      if (global.__CBT_BUNDLE__ && global.__CBT_BUNDLE__.metas && global.__CBT_BUNDLE__.metas[certId]) {
        meta = global.__CBT_BUNDLE__.metas[certId];
      } else {
        throw err;
      }
    }
    cache.metas[certId] = meta;
    return meta;
  }

  function getCustomSets(certId) {
    try {
      const raw = localStorage.getItem(CUSTOM_SETS_KEY);
      const all = raw ? JSON.parse(raw) : [];
      return certId ? all.filter(s => s.certificationId === certId) : all;
    } catch {
      return [];
    }
  }

  function saveCustomSet(setObj) {
    const all = getCustomSets();
    const idx = all.findIndex(s => s.id === setObj.id);
    if (idx >= 0) all[idx] = setObj;
    else all.push(setObj);
    localStorage.setItem(CUSTOM_SETS_KEY, JSON.stringify(all));
    cache.sets[setObj.id] = setObj;
  }

  function deleteCustomSet(setId) {
    const all = getCustomSets().filter(s => s.id !== setId);
    localStorage.setItem(CUSTOM_SETS_KEY, JSON.stringify(all));
    delete cache.sets[setId];
  }

  async function getAvailableSets(certId) {
    const meta = await loadCertMeta(certId);
    const builtIn = (meta.sets || []).map(s => ({ ...s, isCustom: false }));
    const custom = getCustomSets(certId).map(s => ({
      id: s.id,
      title: s.title,
      description: s.description || '사용자 추가 문제집 (JSON)',
      questionCount: (s.questions || []).length,
      isCustom: true
    }));
    return [...builtIn, ...custom];
  }

  async function loadExamSet(certId, setId) {
    if (cache.sets[setId]) return cache.sets[setId];

    // Check custom sets first
    const custom = getCustomSets(certId).find(s => s.id === setId);
    if (custom) {
      cache.sets[setId] = custom;
      return custom;
    }

    const meta = await loadCertMeta(certId);
    const ref = (meta.sets || []).find(s => s.id === setId);
    if (!ref) throw new Error(`회차를 찾을 수 없습니다: ${setId}`);

    let setData;
    try {
      setData = await fetchJson(ref.path);
    } catch (err) {
      if (global.__CBT_BUNDLE__ && global.__CBT_BUNDLE__.sets && global.__CBT_BUNDLE__.sets[setId]) {
        setData = global.__CBT_BUNDLE__.sets[setId];
      } else {
        throw err;
      }
    }
    cache.sets[setId] = setData;
    return setData;
  }

  /**
   * 외부(제미나이 등) JSON 문항 데이터 유효성 검증 및 정규화
   */
  function validateAndNormalizeSet(rawJson, meta) {
    const errors = [];
    const warnings = [];
    const choiceCount = (meta && meta.choiceCount) || 5;
    const validSections = new Set((meta && meta.sections ? meta.sections : []).map(s => s.id));
    const defaultSection = (meta && meta.sections && meta.sections[0]) ? meta.sections[0].id : 'written';

    let data = rawJson;
    if (Array.isArray(rawJson)) {
      data = {
        id: 'custom-' + Date.now(),
        title: '사용자 추가 모의고사',
        description: 'JSON 가져오기로 추가된 회차',
        questions: rawJson
      };
    }

    if (!data || typeof data !== 'object' || !Array.isArray(data.questions)) {
      return { ok: false, errors: ['최상위 구조에 questions 배열이 필요합니다.'], warnings: [], normalized: null };
    }

    if (data.questions.length === 0) {
      return { ok: false, errors: ['문항이 1개 이상 포함되어야 합니다.'], warnings: [], normalized: null };
    }

    const seenStems = new Set();
    const normalizedQuestions = data.questions.map((q, idx) => {
      const num = idx + 1;
      const stem = String(q.stem || q.question || '').trim();
      if (!stem) errors.push(`${num}번: 문제 지문(stem)이 비어 있습니다.`);
      if (stem && seenStems.has(stem)) warnings.push(`${num}번: 동일 지문 중복 발견`);
      seenStems.add(stem);

      const choices = Array.isArray(q.choices) ? q.choices.map(c => String(c).trim()) : [];
      if (choices.length !== choiceCount) {
        errors.push(`${num}번: 보기가 ${choiceCount}개가 아닙니다 (현재 ${choices.length}개).`);
      }

      // 0-indexed (0..4) 기본, 만약 1..5로만 들어왔고 0이 없으면 자동 경고
      let answer = Number(q.answer);
      if (!Number.isInteger(answer) || answer < 0 || answer >= choiceCount) {
        errors.push(`${num}번: 정답(answer)은 0~${choiceCount - 1} 정수여야 합니다 (현재 ${q.answer}).`);
        answer = 0;
      }

      let subject = q.subject || defaultSection;
      if (validSections.size > 0 && !validSections.has(subject)) {
        // 과목을 한글 이름(예: 필기, 전력공학)으로 적은 자료 보정
        const named = meta.sections.find(s => s.name === subject || s.shortName === subject);
        if (named) subject = named.id;
        else {
          warnings.push(`${num}번: 알 수 없는 과목("${subject}")을 "${defaultSection}"으로 보정했습니다.`);
          subject = defaultSection;
        }
      }

      const explanation = String(q.explanation || '').trim();
      if (!explanation) warnings.push(`${num}번: 해설이 비어 있습니다.`);
      else if (!q.fixedOrder && /[1-5]번\s*(?:보기|선지|[은는이가]\s)|정답[은는:]?\s*(?:[1-5]번|[①-⑤])/.test(explanation)) {
        warnings.push(`${num}번: 해설이 보기 번호를 가리킵니다. 보기를 섞으면 번호가 어긋나므로 내용으로 풀어 써 주세요.`);
      }

      return {
        id: Number(q.id) || num,
        ...(q.fixedOrder ? { fixedOrder: true } : {}),
        subject,
        category: String(q.category || '일반').trim(),
        stem,
        box: q.box ? String(q.box).trim() : '',
        choices,
        answer,
        explanation
      };
    });

    // 외부 자료는 정답을 1~5로 적는 경우가 많다. 그대로 받으면 모든 정답이 한 칸씩 밀린다.
    if (normalizedQuestions.length >= 10 && !data.questions.some(q => Number(q.answer) === 0)) {
      errors.push('정답에 0이 하나도 없습니다. 정답이 1부터 시작하는 번호로 적힌 자료로 보입니다. answer 값을 0부터 시작하도록(1번 → 0) 바꿔 주세요.');
    }

    const builtInIds = new Set(((meta && meta.sets) || []).map(s => s.id));
    if (data.id && builtInIds.has(data.id)) data = { ...data, id: `custom-${data.id}` };

    const normalized = {
      id: data.id || ('custom-' + Date.now()),
      certificationId: meta ? meta.id : 'yoyang',
      title: String(data.title || '사용자 추가 모의고사').trim(),
      description: String(data.description || `JSON 가져오기 (${normalizedQuestions.length}문항)`).trim(),
      updatedAt: new Date().toISOString().slice(0, 10),
      questions: normalizedQuestions
    };

    return {
      ok: errors.length === 0,
      errors,
      warnings,
      normalized
    };
  }

  CBT.DataLoader = {
    loadCatalog,
    loadCertMeta,
    getAvailableSets,
    loadExamSet,
    getCustomSets,
    saveCustomSet,
    deleteCustomSet,
    validateAndNormalizeSet
  };
})(window);
