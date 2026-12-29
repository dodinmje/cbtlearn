# 공부용 자격증 CBT 모의시험 웹 프로그램

별도 백엔드 없이 **GitHub Pages**에 올려 바로 사용하고, JSON 파일만 수정·추가해 문항과 자격증을 확장할 수 있는 정적 CBT 모의시험 프로그램입니다.

- **현재 지원**: 요양보호사 자격시험 CBT (2026년 개정 표준교재 · 2027년 국시원 CBT 기준, 총 160문항: 1회차 80문항 + 2회차 80문항)
- **확장 구조 준비**: 전기기사 필기 등 타 자격증 과목 (`data/exams/electric/`)

---

## 주요 기능

1. **초기 화면**: `연습모드`와 `시험모드` 두 가지 진입 선택지만 깔끔하게 구성
2. **시험모드 (국시원 공식 CBT 체험 프로그램 화면 기준, 2026-12-30 대조)**:
   - 진행 순서: 시험안내 → 교시 시작 → 문제풀이 → 답안 제출 알림 → 답안 확인 → 교시 종료 대기(다시 풀기 가능)
   - 110분 제한시간, 종료 10분 전·5분 전 알림, 종료 시 자동 제출
   - 글자 크기 80 / 100 / 125%, 1단 / 2단 보기, 답안 표기란, 전체·체크·안푼 문제 보기
   - 합격 판정 (필기 21/35 이상 AND 실기 27/45 이상). 실제 시험은 다음 날 발표하며, 즉시 채점은 모의시험용 기능
   - 원본 문항의 정답 번호가 한쪽에 몰려 있어 보기 순서를 매번 섞습니다. 순서가 의미 있는 문항은 JSON에 `"fixedOrder": true`를 넣으면 섞지 않습니다.
3. **연습모드 (학습용 CBT)**:
   - 시험모드와 동일한 익숙한 레이아웃 유지
   - 필요할 때 바로 펼치는 **풀이/해설 보기 토글** (단축키 `H`), **정답만 확인**, **선택 즉시 해설 ON/OFF**
   - 과목·단원·미풀이·체크 필터, **보기 순서 섞기**(정답 번호 암기 방지), 누적 오답노트 복습(다시 맞히면 자동 제외), JSON 문제집 가져오기

---

## 폴더 구조

```text
C:\Learn\
├─ index.html                         # GitHub Pages 진입점
├─ assets/
│  ├─ css/styles.css                  # CBT 시험모드·연습모드·반응형 스타일
│  └─ js/
│     ├─ data-loader.js               # JSON 로더 + 로컬 폴백 + 커스텀 JSON 검증
│     ├─ exam-engine.js               # 채점/합격 판정(과락 규칙 포함)·오답노트·자동저장
│     └─ app.js                       # UI 컨트롤러
├─ data/
│  ├─ catalog.json                    # 자격증 목록 (요양보호사, 전기기사 확장)
│  ├─ bundle-fallback.js              # file:// 로컬 실행용 자동 생성 폴백 번들
│  └─ exams/
│     ├─ yoyang/
│     │  ├─ meta.json                 # 요양보호사 시험 규칙 (80문항, 110분, 60% 과락)
│     │  ├─ set-01.json               # 제1회 실전 모의고사 (80문항)
│     │  ├─ set-02.json               # 제2회 실전 모의고사 (80문항)
│     │  └─ gemini-incoming/          # 추후 제미나이 자료 2건 투입·검토용
│     └─ electric/
│        ├─ meta.json                 # 전기기사 필기 규칙 (5과목 100문항, 150분)
│        └─ set-sample.json           # 전기기사 문항 템플릿
└─ tools/
   └─ validate-data.mjs               # JSON 데이터 무결성 검수 & 폴백 번들 생성기
```

---

## 제미나이 자료 2건 추가 및 검수 방법

1. 제미나이 자료를 `data/exams/yoyang/gemini-incoming/` 폴더에 넣거나, 정규화된 JSON(`set-03.json`, `set-04.json`)으로 저장합니다.
2. `data/exams/yoyang/meta.json`의 `sets` 배열에 새 회차를 등록합니다.
3. 아래 명령어로 문항 번호·정답 범위·중복 지문·해설 누락을 자동 검수하고 폴백 번들을 갱신합니다:
   ```powershell
   node tools/validate-data.mjs
   ```
4. 브라우저의 **연습모드 → `+ JSON 문제집 추가`** 버튼으로도 즉시 검증 및 추가가 가능합니다.

---

## 전기기사 등 다른 자격증 추가 방법

1. `C:\mhub\02_Knowledge\전기기사\`의 학습 자료(전기자기학 요약·기출빈출정리 등)를 바탕으로 `data/exams/electric/set-sample.json` 형식의 `set-01.json`을 만듭니다. `answer`는 0부터 셉니다(1번 → 0).
2. `data/exams/electric/meta.json`의 `sets`에 회차를 등록하고, `data/catalog.json`에서 `status`를 `active`로 바꿉니다.
3. `node tools/validate-data.mjs`로 검수합니다. 과목 필터·보기 수(4지/5지)·시험시간·합격 판정(과목별 60% / 과목당 40%+평균 60%)·단축키 안내가 `meta.json`을 따라 자동 전환되며, `?cert=electric` URL 파라미터로 바로 진입할 수도 있습니다.

---

## GitHub Pages 배포 방법

1. GitHub에 새 저장소를 생성하고 이 폴더의 파일들을 푸시합니다.
2. 저장소 **Settings → Pages → Build and deployment**에서 Source를 **Deploy from a branch**, Branch를 `main` / `/ (root)`로 선택합니다.
3. 배포된 주소(`https://<아이디>.github.io/<저장소명>/`)로 접속해 사용하며, 문항 수정은 GitHub 웹에서 `data/exams/yoyang/set-01.json` 등을 직접 편집하면 바로 반영됩니다.
