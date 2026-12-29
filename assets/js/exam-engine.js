/**
 * exam-engine.js
 * - 자격증별 합격 판정 엔진 (요양보호사 과목별 60% 이상 / 전기기사 과목당 40% + 평균 60% 모두 지원)
 * - 진행 상태 자동 저장 / 이어풀기
 * - 누적 오답노트 & 응시 이력 관리
 * - 보기 순서 섞기(연습모드 번호 편중 방지)
 */
(function (global) {
  const CBT = (global.CBT = global.CBT || {});

  const KEYS = {
    PROGRESS: 'cbt_platform_progress_v1',
    WRONG_BANK: 'cbt_platform_wrong_bank_v1',
    HISTORY: 'cbt_platform_history_v1'
  };

  function safeRead(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function safeWrite(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota errors
    }
  }

  function saveProgress(progressObj) {
    safeWrite(KEYS.PROGRESS, { ...progressObj, savedAt: Date.now() });
  }

  function loadProgress() {
    return safeRead(KEYS.PROGRESS, null);
  }

  function clearProgress() {
    localStorage.removeItem(KEYS.PROGRESS);
  }

  function getWrongBank(certId) {
    const all = safeRead(KEYS.WRONG_BANK, {});
    return certId ? (all[certId] || {}) : all;
  }

  function recordWrongAnswers(certId, setId, questions, answers) {
    const all = safeRead(KEYS.WRONG_BANK, {});
    const certBank = all[certId] || {};

    questions.forEach((q, idx) => {
      // 오답노트/오답복습에서 다시 푼 문항은 원래 키(srcKey)를 유지해 중복 누적을 막는다
      const key = q.srcKey || `${setId}::${q.id}`;
      const chosen = answers[idx];
      if (chosen === undefined || chosen === null) return;
      if (chosen !== q.answer) {
        certBank[key] = {
          key,
          certId,
          setId,
          question: q,
          wrongCount: ((certBank[key] && certBank[key].wrongCount) || 0) + 1,
          lastWrongAt: Date.now()
        };
      } else if (certBank[key]) {
        delete certBank[key]; // 다시 맞히면 오답노트에서 제외
      }
    });

    all[certId] = certBank;
    safeWrite(KEYS.WRONG_BANK, all);
  }

  function removeWrongItem(certId, key) {
    const all = safeRead(KEYS.WRONG_BANK, {});
    if (all[certId] && all[certId][key]) {
      delete all[certId][key];
      safeWrite(KEYS.WRONG_BANK, all);
    }
  }

  function saveHistory(record) {
    const list = safeRead(KEYS.HISTORY, []);
    list.unshift(record);
    safeWrite(KEYS.HISTORY, list.slice(0, 30));
  }

  function getHistory(certId) {
    const list = safeRead(KEYS.HISTORY, []);
    return certId ? list.filter(r => r.certId === certId) : list;
  }

  function clearHistory() {
    localStorage.removeItem(KEYS.HISTORY);
  }

  /**
   * 채점 및 합격 판정 (meta.passingRule 기반 — 요양보호사/전기기사 공통 지원)
   */
  function gradeExam(meta, questions, answers) {
    const total = questions.length;
    let totalCorrect = 0;
    let answeredCount = 0;

    const sectionStats = {};
    (meta.sections || []).forEach(sec => {
      sectionStats[sec.id] = {
        id: sec.id,
        name: sec.name,
        shortName: sec.shortName || sec.name,
        total: 0,
        correct: 0,
        passRatio: sec.passRatio ?? 0.6,
        passScore: sec.passScore ?? Math.ceil((sec.questionCount || 0) * (sec.passRatio ?? 0.6)),
        passed: true
      };
    });

    const categoryStats = {};
    const details = questions.map((q, idx) => {
      const chosen = answers[idx];
      const isAnswered = chosen !== undefined && chosen !== null;
      if (isAnswered) answeredCount++;
      const isCorrect = isAnswered && chosen === q.answer;
      if (isCorrect) totalCorrect++;

      if (!sectionStats[q.subject]) {
        sectionStats[q.subject] = {
          id: q.subject,
          name: q.subject,
          shortName: q.subject,
          total: 0,
          correct: 0,
          passRatio: 0.6,
          passScore: 0,
          passed: true
        };
      }
      sectionStats[q.subject].total++;
      if (isCorrect) sectionStats[q.subject].correct++;

      const catKey = q.category || '기타';
      if (!categoryStats[catKey]) {
        categoryStats[catKey] = { category: catKey, total: 0, correct: 0 };
      }
      categoryStats[catKey].total++;
      if (isCorrect) categoryStats[catKey].correct++;

      return {
        index: idx,
        question: q,
        chosen: isAnswered ? chosen : null,
        isAnswered,
        isCorrect
      };
    });

    const activeSections = Object.values(sectionStats).filter(s => s.total > 0);
    activeSections.forEach(s => {
      s.requiredCorrect = Math.ceil(s.total * s.passRatio);
      s.percent = s.total > 0 ? Math.round((s.correct / s.total) * 100) : 0;
      s.passed = s.correct >= s.requiredCorrect;
    });

    const totalPercent = total > 0 ? Math.round((totalCorrect / total) * 100) : 0;
    const rule = meta.passingRule || { type: 'per_section_minimum' };

    let passed = false;
    let failReason = '';

    if (rule.type === 'per_section_and_average') {
      const minAvg = rule.minAverageRatio ?? 0.6;
      const failedSecs = activeSections.filter(s => !s.passed);
      const avgPassed = total > 0 && (totalCorrect / total) >= minAvg;
      passed = failedSecs.length === 0 && avgPassed;
      if (!passed) {
        if (failedSecs.length > 0) {
          failReason = `과락 발생: ${failedSecs.map(s => s.shortName).join(', ')}`;
        } else {
          failReason = `전체 평균 ${Math.round(minAvg * 100)}% 미만 (${totalPercent}%)`;
        }
      }
    } else {
      // 요양보호사: 필기 60% 이상 AND 실기 60% 이상
      const failedSecs = activeSections.filter(s => !s.passed);
      passed = failedSecs.length === 0 && total > 0;
      if (!passed && failedSecs.length > 0) {
        failReason = `합격 기준 미달(과락): ${failedSecs.map(s => `${s.shortName} ${s.correct}/${s.total}`).join(', ')}`;
      }
    }

    const categoryList = Object.values(categoryStats)
      .map(c => ({ ...c, percent: Math.round((c.correct / c.total) * 100) }))
      .sort((a, b) => a.percent - b.percent);

    return {
      total,
      answeredCount,
      unansweredCount: total - answeredCount,
      totalCorrect,
      totalPercent,
      passed,
      failReason,
      sections: activeSections,
      categories: categoryList,
      details
    };
  }

  /**
   * 연습모드 보기 순서 섞기 (각 문항별 원본 인덱스 매핑 반환)
   */
  function createChoiceOrder(choiceCount, shouldShuffle) {
    const arr = Array.from({ length: choiceCount }, (_, i) => i);
    if (!shouldShuffle) return arr;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function formatTime(totalSeconds) {
    const sec = Math.max(0, Math.floor(totalSeconds));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function formatMinSec(totalSeconds) {
    const sec = Math.max(0, Math.floor(totalSeconds));
    return `${Math.floor(sec / 60)}분 ${sec % 60}초`;
  }

  function generateExamineeNo() {
    return `35${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
  }

  CBT.Engine = {
    saveProgress,
    loadProgress,
    clearProgress,
    getWrongBank,
    recordWrongAnswers,
    removeWrongItem,
    saveHistory,
    getHistory,
    clearHistory,
    gradeExam,
    createChoiceOrder,
    formatTime,
    formatMinSec,
    generateExamineeNo
  };
})(window);
