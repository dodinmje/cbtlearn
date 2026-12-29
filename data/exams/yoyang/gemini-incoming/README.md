# 제미나이(Gemini) 추가 자료 투입 폴더

이 폴더는 추후 제미나이에서 얻은 요양보호사 자료 2건을 검토·병합하기 위한 공간입니다.

## 추가 및 병합 절차
1. 제미나이 자료 파일(HTML, JSON, TXT, MD 등)을 이 폴더(`data/exams/yoyang/gemini-incoming/`)에 넣어주세요.
2. 정규화 후 `data/exams/yoyang/set-03.json`, `set-04.json` 형태로 저장하고, `data/exams/yoyang/meta.json`의 `sets` 배열에 항목을 추가합니다.
3. 아래 검증 스크립트를 실행하면 문항 번호·정답 범위·중복 지문·해설 누락·정답 편중 여부를 자동 검수하고 로컬 폴백 번들도 함께 갱신합니다:
   ```powershell
   node tools/validate-data.mjs
   ```
4. 또는 웹 화면의 **연습모드 → 문제집 관리(JSON 가져오기)**에서 브라우저로 바로 불러와 즉시 풀어볼 수도 있습니다.
