# 🚗 한영 입트임 (KO·EN Speak) — 한국어·영어 말하기 훈련 PWA

운전·산책하며 **화면을 보지 않고** 말로 훈련하는 무료 한국어·영어 AI 앱입니다. (이전 이름: 운전 티키타카 · DB 키 `drive_tikitaka`와 `?from=drive_tikitaka` 꼬리표는 호환을 위해 유지)
로그인·게임·메뉴·광고 없이 **언어 전환 3개(한국어 · English · 한+영) + 초대형 버튼 1개 + 큰 자막**이 전부입니다. 외부 비용 ₩0.

- **라이브**: https://henry88587113-tech.github.io/drive-tikitaka/
- **앱 설치**: 화면 오른쪽 위 **`📲 앱 설치`** 버튼 1탭 → Android Chrome이면 바로 설치 팝업, 그 밖의 브라우저에서는 2줄 안내 + `주소 복사` 버튼 (이미 앱으로 실행 중이면 버튼 자동 숨김)
- **공유**: 화면 오른쪽 위 **`📤 공유`** 1탭 → 휴대폰이면 공유 시트, PC면 링크(`?from=share`) 복사 + `링크 복사했어요! ✓` 2초 피드백
- **하단 브랜드**: `말문클릭 한국어교육 · 영고 영어교육` — 탭하면 각 사이트가 **새 창**으로 열림 (`?from=drive_tikitaka`) · EN: `MalmoonClick Korean · YoungGo English`
- **공유 문구**: `한영 입트임 (KO·EN Speak) — 운전·산책하며 말로 훈련하는 무료 한국어·영어 AI`

## 사용법
1. **`🇰🇷 한국어` · `🇺🇸 English` · `🇰🇷🇺🇸 한+영`** (EN UI에서는 `KO+EN`) 중 하나를 고릅니다.
   - `한국어` / `English`: 대화 언어 = AI 대화 + 성우 목소리 + 자막 언어 (순수 모드)
   - **`한+영 같이`**: 한국어와 영어를 섞어서 대화. AI는 매번 **짧은 한국어 1문장 + 같은 뜻의 영어 1문장**으로 대답하고, 자막에도 둘 다 크게 나오며, 성우 음성은 **한국어 문장은 `ko-KR-SunHiNeural`, 영어 문장은 `en-US-JennyNeural`**로 문장마다 자동으로 바뀝니다.
     - **마이크 버튼 2개** (시작하면 큰 버튼 아래에 나타남): `🇰🇷 한국어로 말하기`(ko-KR) / `🇺🇸 영어로 말하기`(en-US). 웹 음성 인식(Web Speech API)은 한 번에 한 언어만 들을 수 있어서, 지금 듣는 언어를 1탭으로 바꾸면 마이크가 바로 그 언어로 다시 듣습니다(듣는 중인 버튼에 `✓`와 `한국어로 듣는 중`/`영어로 듣는 중` 표시).
     - 한국어로 물어도 영어로 물어도(“이거 영어로 어떻게 말해? How do I say...?”) 알아듣고, 마지막으로 고른 마이크 언어는 기기에 기억됩니다.
2. **`🎙️ 시작`** 한 번만 누르면 끝!
   - AI 짧은 첫 인사 → 자동으로 마이크 ON (`👂 듣는 중…`)
   - 말이 멈추고 **2.5초** 지나면 자동 전송 (`💭 …`)
   - 무료 AI가 짧은 구어체 대답(1~2문장) → 성우 음성 재생 (`🗣️ 말하는 중`)
   - **말로 바로 교정**: 문법·조사·어순·단어를 틀리게 말하면 `자연스럽게는 '어제 갔어요'라고 해요! 거기서 뭐 했어요?`처럼 한 번만 짧게 고쳐 주고 이어서 대화 (EN: `Better way: 'I went yesterday.' Nice! What did you eat?`)
   - 끝나면 자동으로 다시 마이크 ON → **무한 티키타카 루프**
3. **끼어들기**: `🗣️ 말하는 중`일 때 큰 버튼을 탭하면 즉시 멈추고 바로 듣습니다.
4. **`⏹ 정지`**: 세션 종료. **`0.8x / 1.0x / 0.75x`**: 말하기 속도 순환(기본 **0.8x**, 선택은 기기에 기억).
5. 실행 중에는 **Screen Wake Lock**으로 화면이 꺼지지 않습니다(거치대에 올려 두고 사용).

## 동작 구조 (₩0)
- **AI 대화**: `POST https://younggo-voice-api.vercel.app/api/tutor` (무료 트랙: Groq `gpt-oss-120b` → `gpt-oss-20b` → Gemini 무료). `한+영` 모드는 전용 한+영 지시문 + `outputMode: "raw"`(지시문 끝에 `{"reply": ...}` JSON 출력을 직접 지시)로 보냅니다.
- **성우 음성**: `GET https://younggo-voice-api.vercel.app/api/tts` (Edge-TTS, ko=`ko-KR-SunHiNeural` / en=`en-US-JennyNeural`, 속도 `-20%`(0.8x) / `+0%`(1.0x) / `-25%`(0.75x)). `한+영` 모드는 대답을 한글/영문 조각으로 나누어 조각마다 맞는 목소리로 재생(병렬 요청).
- **음성 인식**: 브라우저 `SpeechRecognition`(`ko-KR` / `en-US`, continuous + interim). `한+영` 모드는 선택한 마이크 버튼의 언어 하나로 듣습니다(웹 API 한계 — 한 번에 한 로케일).
- **오늘 날짜·요일 (2026-12-26 · sw v11)**: AI 지시문 끝에 현재 한국 시각(`Asia/Seoul`, UTC+9) `[CURRENT TIME]` 블록을 매 요청마다 붙이고, `오늘 무슨 요일이야?`·`오늘 며칠이야?`·`What day is today?` 같은 짧은 날짜·요일·시각 질문(내일/어제 포함)은 로컬 규칙(`isDateQuestion`·`buildDateReply`, ko/en/mixed)으로 LLM 없이 바로 답합니다 — 예: `오늘은 2026년 12월 26일 토요일이에요.` / `Today is Saturday, December 26, 2026 (Korea time).`
- **폴백**: 성우 서버가 실패하면 브라우저 내장 `speechSynthesis`로 자동 전환 — 절대 침묵 멈춤 없음
- **PWA**: `manifest.json`(`한영 입트임 · 한국어·영어 말하기 훈련` / short_name `한영 입트임`) · `sw.js`(앱 셸 캐시 v11) · `icon-192/512.png` · `icon-maskable-512.png` · 1탭 `📲 앱 설치`(`beforeinstallprompt`)
- **방문·설치 카운터** (`beacon.js`, playon-academy Firestore REST · Firebase SDK 없음): `site_visits/drive_tikitaka` · `live_activity`(visit · start_click · install_click · share_click · leave) · `app_installs` + `app_stats/drive_tikitaka`(appinstalled · standalone) · `?from=` 유입 꼬리표. QA 봇·자동화·`?me=1` 제외.

## 한계
- 웹앱(PWA)이라 화면이 꺼지면 마이크가 멈출 수 있습니다 → 거치대 + 화면 켜짐 상태(Wake Lock)로 사용하세요. 차량 내비(Android Auto) 직접 연동은 네이티브 앱이 필요합니다.
- 음성 인식과 AI 대화에 인터넷이 필요합니다. 마이크 권한은 HTTPS(Chrome 권장)에서 허용해야 합니다.
- 대화 내용은 서버에 저장하지 않습니다(브라우저 메모리에만 유지, 새로고침 시 초기화).
  단, **v12부터 `오답노트`·`연습 기록`(말한 문장·교정문·팁 — 텍스트만)** 은 이 기기 `localStorage`에 남고, 구글 로그인(이름·소속) 후에는 무료 Firestore(`ko_en_speak_logs`, 음성 파일 없음)에 저장됩니다.

## v12 (2026-12-26) — 실시간 빨간색 교정 · 오답노트 · 내 향상 추이 · 로그인(이름·소속) · 오늘 연습 공유 · 말문클릭 관리자 연동 (₩0)

- **상단 도구줄 3버튼**: `👤 로그인·기록` · `📕 오답 (개수 배지)` · `📋 오늘 공유`
- **실시간 빨간색 교정 (파란 마이크 바로 아래)**: 말이 끝나면 무료 `/api/tutor`(tier free · JSON `{hasError, corrected, diffParts, tip}`)로 가볍게 검사 → 원문의 **틀린 낱말만 빨간색 + 밑줄**, **자연스러운 표현은 초록색**, 1줄 팁, `🔊 듣기` 버튼. LLM 오류·429·오프라인에서는 규칙 기반 폴백(영어 과거형·3인칭·a/an, 한국어 받침 를/을·장소 에·과거형·이예요 등)으로 안전 처리. ko/en/한+영 모두 동작.
- **오답노트**: 상단 `오답` 버튼 → 모달. 상단에 **📈 내 향상 추이**(총 연습 · 오늘 연습 · 오답률 · 이전 절반 vs 최근 절반 `↓ 개선`/`→ 유지`/`↑ 주의`), 틀린 문장 목록(빨간 → 초록, 날짜, 언어 모드, `복습 완료` 체크, 🗑 삭제).
- **오늘 연습 공유(복사)**: 이름·소속·날짜(Asia/Seoul)·오늘 연습 횟수·오답 수·오늘의 교정(최대 10개) 문구를 클립보드에 복사(휴대폰이면 공유 시트도 열림) → 왓츠앱·카톡 제출.
- **구글 로그인 + 이름·소속 2칸**: `ko_en_speak_users` / `ko_en_speak_logs` (korean-click-flow Firebase 프로젝트 재사용 — 말문클릭 관리자 `#/admin?section=koen-speak` 가 같은 DB를 읽음). 소속 빠른 칩 `코리언클릭` / `개인` / `직접 입력`. 로그인 없이도 체험·오답노트는 그대로 동작하고, 로그인하면 기기 기록이 자동 동기화됩니다.
- **Firestore 보안 규칙 변경 없음** — 기존 규칙(읽기 공개 · 로그인 사용자 본인 쓰기 · `owner_user_id == uid` 수정) 그대로 사용.
- **비용 ₩0** — 유료 API 키 미사용(`ALLOW_PAID_TIER` 잠금 유지), 음성·영상 업로드 없음(텍스트만), 관리자 화면은 새로고침할 때만 REST 2회 GET.
- 버전: `sw.js` 캐시 `drive-tikitaka-v12-2026-12-26` · `app.js?v=12` · `styles.css?v=12` · `fb.js?v=1` (Firebase SDK 로컬 번들 391KB, `tools/koen-fb-entry.js`에서 esbuild로 빌드).
