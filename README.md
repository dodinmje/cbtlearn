# 공부용 자격증 CBT 모의시험 웹 프로그램

별도 백엔드 없이 **GitHub Pages**에 올려 바로 사용하고, JSON 파일만 수정·추가해 문항과 자격증을 확장할 수 있는 정적 CBT 모의시험 프로그램입니다.

- **현재 지원**: 요양보호사 자격시험 CBT (2026년 개정 표준교재 · 2027년 국시원 CBT 기준, 총 160문항: 1회차 80문항 + 2회차 80문항)
- **확장 구조 준비**: 전기기사 필기 등 타 자격증 과목 (`data/exams/electric/`)

---

## 주요 기능

1. **초기 화면**: `연습모드`와 `시험모드` 두 가지 진입 선택지만 깔끔하게 구성
2. **시험모드 (실제 국시원 CBT 동일 환경)**:
   - 1교시 통합 110분 실시간 카운트다운 타이머 (10분 이하 경고, 종료 시 자동 제출)
   - 1단 보기 / 2단 보기 화면 배치 전환, 글자 크기 100% / 125% / 150% 확대
   - 우측 OMR 답안 표기란 (1~80번 마킹 연동, 전체/미응답/체크 필터)
   - 미응답 문항 바로가기 확인 후 최종 제출, 국시원 합격 판정 (필기 21/35 이상 AND 실기 27/45 이상)
3. **연습모드 (학습용 CBT)**:
   - 시험모드와 동일한 익숙한 레이아웃 유지
   - 필요할 때 바로 펼치는 **풀이/해설 보기 토글** (단축키 `H`), **정답만 확인**, **선택 즉시 해설 ON/OFF**
   - 과목·단원·미풀이·체크 필터, **보기 순서 섞기**(정답 번호 암기 방지), 누적 오답노트 복습, JSON 문제집 가져오기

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

## GitHub Pages 배포 방법

1. GitHub에 새 저장소를 생성하고 이 폴더의 파일들을 푸시합니다.
2. 저장소 **Settings → Pages → Build and deployment**에서 Source를 **Deploy from a branch**, Branch를 `main` / `/ (root)`로 선택합니다.
3. 배포된 주소(`https://<아이디>.github.io/<저장소명>/`)로 접속해 사용하며, 문항 수정은 GitHub 웹에서 `data/exams/yoyang/set-01.json` 등을 직접 편집하면 바로 반영됩니다.
