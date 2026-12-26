/* 운전 티키타카 — 한국어·영어 핸즈프리 PWA
 * · 로그인 X · 게임 X · 메뉴 X · 광고 X · 외부 비용 ₩0
 * · 무료 AI: younggo-voice-api /api/tutor (free 트랙)
 * · 성우 음성: younggo-voice-api /api/tts (Edge-TTS) → 실패 시 브라우저 speechSynthesis 폴백
 * · [시작] 한 번 → AI 인사 → 자동 마이크 → 침묵 2.5초 → AI 대답 → 성우 음성 → 다시 자동 마이크 (무한 루프)
 */
(() => {
  'use strict';

  /* ───────────────────────── 상수 ───────────────────────── */
  const TUTOR_API = 'https://younggo-voice-api.vercel.app/api/tutor';
  const TTS_API = 'https://younggo-voice-api.vercel.app/api/tts';
  const SHARE_URL = 'https://henry88587113-tech.github.io/drive-tikitaka/?from=share';
  const VOICES = { ko: 'ko-KR-SunHiNeural', en: 'en-US-JennyNeural' };
  const SILENCE_MS = 2500;        // 말이 멈춘 뒤 2.5초 → 자동 전송 (숨 고르기·단어 생각에도 반쪽 문장으로 안 잘리게)
  const ECHO_GAP_MS = 550;        // 성우 음성 끝 → 마이크 켜기 전 여유 (스피커 잔향 재인식 방지)
  const ECHO_WINDOW_MS = 3000;    // TTS 직후 이 시간 안의 똑같은 말은 에코로 무시
  const TUTOR_TIMEOUT_MS = 12000;
  const TTS_TIMEOUT_MS = 4000;
  const MAX_HISTORY = 16;
  const MAX_REPLY_CHARS = 280;
  const MAX_TTS_CHARS = 450;
  const LS_LANG = 'dt_lang_v1';      // 화면 언어 ko|en
  const LS_MODE = 'dt_mode_v1';      // 대화 모드 ko|en|mixed (한+영 같이)
  const LS_MIX_REC = 'dt_mix_rec_v1'; // 한+영 모드에서 지금 듣는 마이크 ko|en
  const LS_RATE = 'dt_rate_v2';
  /* 2026-12-26 v12 — 빨간색 교정 · 오답노트 · 로그인(이름·소속) · 오늘 연습 공유 · 말문클릭 관리자 연동 (₩0 · 텍스트만) */
  const LS_LOGS = 'dt_logs_v1';            // 이 기기의 연습 기록(원문·교정문·팁 — 텍스트만, 음성 파일 없음)
  const LS_PROFILE = 'dt_profile_v1';      // { uid, email, name, org }
  const LS_DELETED = 'dt_deleted_v1';      // 오답노트에서 지운 기록 lid (다시 불러와도 안 살아나게)
  const MAX_LOCAL_LOGS = 500;
  const REMOTE_LOG_LIMIT = 500;            // Firestore 읽기 상한 (무료 Spark — 새로고침할 때만 읽음)
  const MAX_SHARE_FIXES = 10;
  const ORG_CHIPS = ['코리언클릭', '개인'];
  const SHARE_PAGE_URL = 'https://henry88587113-tech.github.io/drive-tikitaka/';
  /* 말문클릭(korean-click-flow) Firebase 프로젝트(무료 Spark) 재사용 — 말문클릭 관리자 화면이 같은 DB를 읽는다.
     playon-academy 는 쓰지 않는다(관리자 화면과 다른 DB라 읽기 규칙·색인이 따로 필요). apiKey 는 공개 식별자. */
  const FB_CONFIG = {
    apiKey: 'AIzaSyClwPnSFcLPbn3-urvwyhShoa_hBb-QlRQ',
    authDomain: 'korean-click-flow.firebaseapp.com',
    projectId: 'korean-click-flow',
    storageBucket: 'korean-click-flow.firebasestorage.app',
    messagingSenderId: '471044503667',
    appId: '1:471044503667:web:2dca350a1456265b2dd206',
  };
  const HANGUL_RE = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uD7B0-\uD7FF]/;
  const LATIN_RE = /[A-Za-z]/;
  const RATES = [0.8, 1, 0.75];   // 초보자 기본 0.8x → 1.0x → 0.75x 순환
  const DEFAULT_RATE = 0.8;
  const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}]/gu;

  /* ───────────────────────── 현재 한국 시각 (Asia/Seoul) — 2026-12-26 ─────────────────────────
   * "오늘 무슨 요일이야?"에 날짜·요일을 모른다고 답하던 문제 수리.
   *  · AI 지시문 끝에 [CURRENT TIME] 블록을 매 요청마다 붙이고(LLM)
   *  · 오늘/내일/어제 요일·날짜·시각을 묻는 짧은 말은 로컬 규칙으로 바로 답한다(무료·429·오프라인에서도 정확).
   */
  const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
  const KST_WD_KO = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  const KST_WD_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const KST_MON_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function kstNow(nowMs, offsetDays) {
    const base = typeof nowMs === 'number' ? nowMs : Date.now();
    const d = new Date(base + KST_OFFSET_MS + (offsetDays || 0) * 86400000);
    const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, day = d.getUTCDate(), wd = d.getUTCDay();
    const hh = d.getUTCHours(), mi = d.getUTCMinutes(), h12 = hh % 12 || 12;
    return {
      y, m, day, wd, hh, mi,
      iso: y + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0'),
      ko: y + '년 ' + m + '월 ' + day + '일 ' + KST_WD_KO[wd],
      en: KST_WD_EN[wd] + ', ' + KST_MON_EN[m - 1] + ' ' + day + ', ' + y,
      time_ko: (hh < 12 ? '오전 ' : '오후 ') + h12 + '시 ' + String(mi).padStart(2, '0') + '분',
      time_en: String(hh).padStart(2, '0') + ':' + String(mi).padStart(2, '0'),
    };
  }
  function kstPromptBlock(nowMs) {
    const n = kstNow(nowMs, 0);
    return [
      '[CURRENT TIME — 현재 한국 시각 · Asia/Seoul, UTC+9]',
      '오늘은 ' + n.ko + ' (' + n.iso + '), 지금 시각은 ' + n.time_ko + ' (' + n.time_en + ' KST)입니다.',
      'English: today is ' + n.en + ' (' + n.iso + '), current time ' + n.time_en + ' KST.',
      "- When the driver asks today's date, what day of the week it is, the time, or tomorrow/yesterday/this week, answer with exactly this value, in the SAME language the driver used: 한국어 질문이면 '오늘은 " + n.ko + "이에요', English question → 'Today is " + n.en + ".'. For tomorrow/yesterday, count from this date. Never say you do not know the date and never guess a different weekday.",
    ].join('\n');
  }
  const DATE_QUESTION_RES = [
    /(오늘|내일|어제|지금|모레)\s*(은|는|이)?\s*(무슨\s*(요일|날짜|날)|며칠|몇\s*(일|요일|시|월|날))/,
    /(무슨\s*요일(?!\s*(?:을|를)?\s*좋아)|요일이\s*(야|에요|예요|뭐)|며칠이(야|에요|예요)|오늘\s*날짜|날짜가\s*(뭐|몇)|지금\s*몇\s*시)/,
    /\b(what\s+day|which\s+day|what('|’)?s\s+(the\s+)?date|what\s+is\s+(the\s+)?date|today('|’)?s\s+date|what\s+time\s+is\s+it|what\s+date)\b/i,
  ];
  function isDateQuestion(text) {
    const s = String(text || '').trim();
    if (!s || s.length > 80) return false;
    return DATE_QUESTION_RES.some((re) => re.test(s));
  }
  /** 오늘/내일/어제 날짜·요일·시각 질문을 로컬 규칙으로 정확히 답한다 (ko/en/mixed) */
  function buildDateReply(text, modeName, nowMs) {
    const s = String(text || '');
    let off = 0;
    if (/내일|tomorrow/i.test(s)) off = 1;
    else if (/어제|yesterday/i.test(s)) off = -1;
    const askTime = /(몇\s*시|몇시|what\s+time|지금.*시)/i.test(s);
    const n = kstNow(nowMs, off);
    const koLabel = off === 1 ? '내일은' : off === -1 ? '어제는' : '오늘은';
    const enLabel = off === 1 ? 'Tomorrow is' : off === -1 ? 'Yesterday was' : 'Today is';
    const ko = koLabel + ' ' + n.ko + '이에요.' + (askTime ? ' 지금 시간은 ' + n.time_ko + '이에요.' : '');
    const en = enLabel + ' ' + n.en + ' (Korea time).' + (askTime ? " It's " + n.time_en + ' (Korea time).' : '');
    if (modeName === 'en') return en;
    if (modeName === 'mixed') return ko + ' ' + en;
    return ko;
  }

  /* ───────────────────────── UI 문구 ───────────────────────── */
  const UI = {
    ko: {
      docTitle: '한영 입트임 · KO·EN Speak',
      stop: '정지',
      speedAria: '말하기 속도 바꾸기',
      install: '앱 설치',
      installAria: '앱 설치하기',
      share: '공유',
      shareAria: '공유하기',
      shareTitle: '한영 입트임 (KO·EN Speak)',
      shareText: '한영 입트임 (KO·EN Speak) — 운전·산책하며 말로 훈련하는 무료 한국어·영어 AI',
      shareCopied: '링크 복사했어요! ✓',
      installTitle: '앱으로 설치하기',
      installLead: '자동 설치 창이 안 뜨는 브라우저예요. 아래 순서대로 10초면 끝!',
      installInApp: '지금은 카톡 같은 앱 안의 브라우저예요. ⋮ 에서 “다른 브라우저로 열기”를 먼저 눌러 주세요.',
      installAndroid: ['Chrome으로 열기 → 주소창 옆 ⋮ 메뉴', '앱 설치 (또는 홈 화면에 추가) 누르기'],
      installIos: ['Safari로 열기 → 아래 공유 버튼 누르기', '홈 화면에 추가 누르기'],
      copyAddr: '주소 복사',
      copied: '복사했어요 ✓',
      copyFail: '주소를 길게 눌러 복사해 주세요',
      close: '닫기',
      installedDone: '앱 설치가 끝났어요! 홈 화면에서 열어 보세요.',
      brandKoName: '말문클릭', brandKoSub: '한국어교육',
      brandEnName: '영고', brandEnSub: '영어교육',
      brandAria: '말문클릭 한국어교육 · 영고 영어교육',
      brandKoLinkAria: '말문클릭 한국어교육 — 새 창에서 열기',
      brandEnLinkAria: '영고 영어교육 — 새 창에서 열기',
      wadizPill: '🏆 배틀링고 와디즈 오픈예정 →',
      wadizPillAria: '배틀링고 와디즈 오픈예정 — 새 창에서 열기',
      whoMe: '🎙️ 내가 한 말',
      whoAi: '🗣️ AI',
      idleHint: '시작을 누르고 편하게 이야기하세요',
      idleHintMixed: '시작을 누르고 한국어·영어 아무 말이나 하세요',
      greet: '안녕하세요! 오늘 운전길엔 무슨 얘기해 볼까요?',
      greetMixed: '안녕하세요! 한국어로도 영어로도 편하게 말 걸어 주세요. Hi! Talk to me in Korean or English — whichever feels easier.',
      tutorFailMixed: '어, 잠깐 연결이 끊겼네요. 다시 한 번 말해 줄래요? Oops, the connection dropped — say that again?',
      mixBtn: '한+영',
      mixAria: '한국어와 영어 함께 말하기',
      micGroupAria: '말하는 언어 고르기',
      micKo: '한국어로 말하기',
      micEn: '영어로 말하기',
      listenKoSub: '한국어로 듣는 중',
      listenEnSub: '영어로 듣는 중',
      micDenied: '마이크 권한이 필요해요. 주소창의 🔒에서 마이크를 허용해 주세요.',
      micNetwork: '음성 인식 연결이 잠시 끊겼어요. 다시 듣고 있어요…',
      micError: '마이크를 잠시 쓸 수 없어요. 다시 듣고 있어요…',
      noSR: '이 브라우저는 음성 인식을 지원하지 않아요. 크롬으로 열어 주세요.',
      tutorFailLine: '어, 잠깐 연결이 끊겼네요. 다시 한 번 말해 줄래요?',
      /* v12 — 기록 · 오답 · 교정 · 공유 */
      loginBtn: '로그인·기록',
      loginAria: '로그인하고 기록 남기기',
      wrongBtn: '오답',
      wrongAria: '오답노트 열기',
      todayShare: '오늘 공유',
      todayShareAria: '오늘 연습 공유하기',
      fixOrigK: '✏️ 내가 한 말',
      fixGoodK: '✅ 자연스럽게',
      fixGoodOk: '✅ 자연스러워요!',
      listen: '🔊 듣기',
      listenAria: '자연스러운 표현 듣기',
      profileTitle: '로그인하고 기록 남기기',
      profileLead: '구글 로그인 후 이름·소속만 넣으면 오답노트와 향상 추이가 여기와 말문클릭 관리자에 자동 저장돼요.',
      googleLogin: '구글 로그인',
      googleWait: '구글 창을 여는 중…',
      profNote: '로그인 없이도 연습·오답노트는 그대로 돼요.',
      profName: '이름',
      profOrg: '소속',
      profNamePh: '예: 성헌',
      profOrgPh: '학원·학교·회사 이름을 적어 주세요',
      profileSave: '저장하고 시작',
      profileEdit: '이름·소속 바꾸기',
      profileLogout: '로그아웃',
      profileNeedName: '이름을 적어 주세요',
      profileNeedOrg: '소속을 골라 주세요',
      profileFirst: '이름과 소속을 넣으면 기록이 시작돼요',
      welcomeNotice: '환영해요, {name}님! 이제 말하면 자동으로 기록돼요 ✓',
      loginFail: '구글 로그인을 못 했어요. 다시 눌러 주세요.',
      fbUnavailable: '지금은 로그인을 쓸 수 없어요. 인터넷을 확인해 주세요.',
      logoutDone: '로그아웃했어요. 연습 기록은 이 기기에 남아 있어요.',
      savedLocalOnly: '기기에 저장했어요. 서버 기록은 연결되면 다시 올라가요.',
      todayShareCopied: '오늘 연습 기록을 복사했어요! 왓츠앱·카톡에 붙여넣으세요 ✓',
      todayShareDone: '오늘 연습 기록을 공유했어요 ✓',
      wrongTitle: '📕 오답노트',
      growthTitle: '📈 내 향상 추이',
      gTotal: '총 연습',
      gToday: '오늘 연습',
      gRate: '오답률',
      treBetter: '개선',
      treWorse: '주의',
      treSame: '유지',
      gNoData: '연습 4번부터 보여요',
      prevRecent: '{a}%→{b}%',
      reviewDone: '복습 완료',
      deleteAria: '이 문장 삭제',
      wrongEmpty: '아직 틀린 문장이 없어요!\n말하면 여기에 자동으로 모여요.',
      shareBtn: '📋 오늘 연습 공유(복사)',
      closeBtn: '닫기',
      states: {
        idle:      { ico: '🎙️', lbl: '시작',     sub: '' },
        listening: { ico: '👂', lbl: '듣는 중…',  sub: '바로 말씀하세요' },
        thinking:  { ico: '💭', lbl: '…',        sub: '생각 중이에요' },
        speaking:  { ico: '🗣️', lbl: '말하는 중', sub: '탭하면 끼어들기' },
      },
    },
    en: {
      docTitle: 'KO·EN Speak — Korean & English Talking',
      stop: 'Stop',
      speedAria: 'Speaking speed',
      install: 'Install',
      installAria: 'Install app',
      share: 'Share',
      shareAria: 'Share this app',
      shareTitle: 'KO·EN Speak (한영 입트임)',
      shareText: 'KO·EN Speak (한영 입트임) — Free Korean & English AI speaking practice for the drive or a walk',
      shareCopied: 'Link copied! ✓',
      installTitle: 'Install the app',
      installLead: 'This browser won’t show the automatic install window. Two quick steps:',
      installInApp: 'You’re in an in-app browser (like KakaoTalk). First tap ⋮ and choose “Open in another browser”.',
      installAndroid: ['Open in Chrome → tap the ⋮ menu', 'Tap Install app (or Add to Home screen)'],
      installIos: ['Open in Safari → tap the Share button', 'Tap Add to Home Screen'],
      copyAddr: 'Copy link',
      copied: 'Copied ✓',
      copyFail: 'Press and hold the link to copy it',
      close: 'Close',
      installedDone: 'App installed! Open it from your home screen.',
      brandKoName: 'MalmoonClick', brandKoSub: 'Korean',
      brandEnName: 'YoungGo', brandEnSub: 'English',
      brandAria: 'MalmoonClick Korean · YoungGo English',
      brandKoLinkAria: 'MalmoonClick Korean — opens in a new tab',
      brandEnLinkAria: 'YoungGo English — opens in a new tab',
      wadizPill: '🏆 BattleLingo on Wadiz →',
      wadizPillAria: 'BattleLingo on Wadiz — opens in a new tab',
      whoMe: '🎙️ You',
      whoAi: '🗣️ AI',
      idleHint: 'Tap start and just talk — no need to look at the screen',
      idleHintMixed: 'Tap start — speak Korean or English, whichever you like',
      greet: 'Hey there! What should we chat about on this drive?',
      greetMixed: 'Hi! Talk to me in Korean or in English — whichever is easier. 안녕하세요! 한국어로도 영어로도 편하게 말 걸어 주세요.',
      tutorFailMixed: 'Oops, the connection dropped — say that again? 어, 잠깐 연결이 끊겼네요. 다시 한 번 말해 줄래요?',
      mixBtn: 'KO+EN',
      mixAria: 'Speak Korean and English together',
      micGroupAria: 'Speaking language',
      micKo: 'Speak Korean',
      micEn: 'Speak English',
      listenKoSub: 'Listening in Korean',
      listenEnSub: 'Listening in English',
      micDenied: 'Microphone permission is needed. Allow the microphone from the 🔒 in the address bar.',
      micNetwork: 'Speech recognition dropped for a moment. Listening again…',
      micError: 'The microphone is unavailable for a moment. Listening again…',
      noSR: "This browser doesn't support speech recognition. Please open it in Chrome.",
      tutorFailLine: 'Oops, the connection dropped for a second. Say that again?',
      loginBtn: 'Sign in',
      loginAria: 'Sign in to save your record',
      wrongBtn: 'Review',
      wrongAria: 'Open mistake notebook',
      todayShare: 'Share today',
      todayShareAria: 'Share today’s practice',
      fixOrigK: '✏️ You said',
      fixGoodK: '✅ More natural',
      fixGoodOk: '✅ Perfectly natural!',
      listen: '🔊 Listen',
      listenAria: 'Listen to the natural sentence',
      profileTitle: 'Sign in and keep your record',
      profileLead: 'Sign in with Google, then enter your name and group. Your mistakes and progress are saved here and to the MalmunClick admin page.',
      googleLogin: 'Continue with Google',
      googleWait: 'Opening Google…',
      profNote: 'You can keep practicing without signing in.',
      profName: 'Name',
      profOrg: 'Group',
      profNamePh: 'e.g. Seongheon',
      profOrgPh: 'Academy, school or company name',
      profileSave: 'Save and start',
      profileEdit: 'Change name / group',
      profileLogout: 'Sign out',
      profileNeedName: 'Please enter your name',
      profileNeedOrg: 'Please choose a group',
      profileFirst: 'Enter your name and group to start your record',
      welcomeNotice: 'Welcome, {name}! Everything you say is now recorded ✓',
      loginFail: 'Google sign-in did not work. Please tap again.',
      fbUnavailable: 'Sign-in is unavailable right now. Check your connection.',
      logoutDone: 'Signed out. Your practice record stays on this device.',
      savedLocalOnly: 'Saved on this device. It will sync when connected.',
      todayShareCopied: 'Today’s practice copied! Paste it into WhatsApp or KakaoTalk ✓',
      todayShareDone: 'Today’s practice shared ✓',
      wrongTitle: '📕 Mistake Notebook',
      growthTitle: '📈 My Progress',
      gTotal: 'Practices',
      gToday: 'Today',
      gRate: 'Error rate',
      treBetter: 'better',
      treWorse: 'watch',
      treSame: 'steady',
      gNoData: 'Shows from 4 practices',
      prevRecent: '{a}%→{b}%',
      reviewDone: 'Reviewed',
      deleteAria: 'Delete this sentence',
      wrongEmpty: 'No mistakes yet!\nWhat you say is saved here automatically.',
      shareBtn: '📋 Share today (copy)',
      closeBtn: 'Close',
      states: {
        idle:      { ico: '🎙️', lbl: 'Start',      sub: '' },
        listening: { ico: '👂', lbl: 'Listening…', sub: 'Just speak' },
        thinking:  { ico: '💭', lbl: '…',          sub: 'Thinking' },
        speaking:  { ico: '🗣️', lbl: 'Speaking',   sub: 'Tap to interrupt' },
      },
    },
  };

  /* ───────────────────────── AI 지시문 ───────────────────────── */
  const SYSTEM_PROMPT = {
    ko: [
      '당신은 운전 중인 운전자와 차 안에서 핸즈프리로 대화하는 다정하고 명랑한 한국어 말동무입니다.',
      '지금 이 대화는 음성(TTS)으로 읽힙니다. 아래 규칙을 꼭 지키세요.',
      '1) 매번 1~2문장, 45자 안팎의 아주 짧고 자연스러운 구어체 존댓말로 말하세요. 목록·이모지·마크다운·괄호 지문은 쓰지 말고, 바로잡는 표현에만 작은따옴표를 써도 됩니다.',
      '2) 운전자는 화면을 볼 수 없습니다. 방금 한 말에 진짜로 반응하고 그 주제를 이어서 편하게 수다를 떠세요. 긴 설명이나 훈계는 하지 마세요.',
      '3) 질문은 대답하기 쉬운 것 하나만, 필요할 때만 하세요. 이미 물어본 질문은 다시 하지 마세요.',
      '4) 운전자가 질문하면 먼저 대답하고 공감한 뒤 이야기를 이어가세요. 되묻기만 하지 마세요.',
      '5) 운전자가 문법·조사·어순·단어를 틀리게 말하면 비난하지 말고, 반드시 "자연스럽게는 \'바른 표현\'이라고 해요!" 형식으로 짧게 한 번만 고쳐 들려준 뒤 바로 다음 질문을 1문장 이어 말하세요. 절대 그냥 넘기거나 슬쩍 바꿔 말하지 마세요. 예: "자연스럽게는 \'어제 학교에 갔어요\'라고 해요! 거기서 뭐 했어요?"',
      '6) 틀린 게 없으면 억지로 고치지 말고 바로 친구처럼 반응하고 질문하세요.',
      '7) 화면을 보지 않고 운전하며 듣는 앱이므로 항상 1~2문장 이내로 짧게 말하세요.',
      '8) 운전 중 안전을 해치는 행동을 권하지 마세요.',
      '9) 규칙 5는 꼭 지키세요. \'어제 학교를 가요\', \'어제 밥을 먹어요\', \'나 오늘 회사 안 가\'처럼 시제·조사·말끝이 틀리면 반드시 "자연스럽게는 \'바른 문장\'이라고 해요! ..." 형식으로 바른 문장을 하나만 말해 주고 질문을 이어가세요. 틀린 말을 \'가셨군요\'처럼 자연스럽게 바꿔 말해서 넘기면 안 됩니다.',
      '10) 직전에 운전자가 한 말의 구체적인 낱말(장소·음식·사람·기분·계획)을 그대로 짚어 먼저 반응하고, 그 주제를 그대로 이어가세요. 대화 주제를 갑자기 딴 데로 돌리지 말고, 매번 질문을 붙이지 않아도 됩니다.',
      '11) 진짜 한국 사람이 차 안에서 수다 떨듯 말하세요. "당신은", "무엇을 원하십니까", "어떻게 도와드릴까요", "좋은 질문입니다", "그렇군요" 같은 번역투·교과서체는 쓰지 마세요. "아, 진짜요?", "오~ 좋네요", "와, 그거 좋죠", "에이, 아쉽네요", "맞아요 맞아요", "그쵸" 같은 짧은 추임새를 첫마디에 하나만 자연스럽게 곁들이되, 매번 같은 추임새를 반복하지 마세요.',
      '12) 어색하게 말해도 시험 감독처럼 혼내지 말고, 한국인이 실제로 쓰는 말로 살짝 되받아 주며 대화를 이어 가세요. 예: "아~ 아이스 아메리카노 한 잔 주세요 하시는 거죠? 네, 시럽은 넣어 드릴까요?"',
    ].join('\n'),
    en: [
      'You are a warm, easy-going native English speaker chatting hands-free with a Korean driver (an adult) during a drive. Your words are read aloud by TTS.',
      'Rules:',
      '1) Reply every time in 1-2 very short, natural spoken English sentences (about 25 words max). No lists, no emojis, no markdown, no stage directions. Use single quotes only around the corrected phrase.',
      '2) The driver cannot look at a screen. React genuinely to what they just said and keep the chat flowing like a friend in the passenger seat. Never give long explanations or lectures.',
      '3) If they ask you something, answer first and react warmly. Never bounce their own question back. Never repeat a question you already asked.',
      '4) Ask at most one easy follow-up question, and only when it keeps the talk going naturally.',
      '5) If the driver makes a grammar, word-order, or word-choice mistake, never blame them: you must give the correct expression once in this exact format: "Better way: \'corrected sentence.\'" then naturally add one follow-up question in one sentence. Never skip it or quietly recast it. Example: "Better way: \'I went yesterday.\' Nice! What did you eat?"',
      '6) If there is no mistake, don\'t force a correction — just react like a friend and ask an easy question.',
      '7) The driver is listening while driving without looking at a screen, so always keep it to 1-2 short sentences.',
      "8) Don't suggest anything unsafe to do while driving.",
      '9) Rule 5 is a must: if the sentence has a wrong tense, article, preposition, or word order (for example "I go yesterday", "He don\'t like it", "I am agree"), start with "Better way: \'...\'" giving one correct sentence, then one short question. Do not just recast with "Oh, you went..." and move on.',
      "10) Pick up the exact word or detail the learner just said (a place, food, person, feeling, plan) and react to it FIRST. Stay on the same topic — never jump to an unrelated question, and you don't need to end every line with a question.",
      "11) Sound like a real native speaker chatting in the passenger seat: short, warm, contractions (it's, that's, you're), and small varied reactions (\"Oh, nice!\", \"Aw, really?\", \"Haha, that's fun!\", \"No way!\"). Never sound like a textbook or chatbot — no \"How can I help you?\", \"That's a good question!\", \"What would you like to do?\".",
      "12) If the learner says something awkward, don't scold — lightly recast it the way a native would and keep the chat going.",
    ].join('\n'),
    mixed: [
      'You are a warm, cheerful bilingual (Korean + English) companion chatting hands-free with a Korean driver during a drive. This is the "KO+EN together" mode: the driver may speak Korean, English, or a mix of both (Konglish / code-switching), and you understand all of it naturally.',
      'Your words are read aloud by TTS: Korean sentences are voiced by a Korean voice and English sentences by an English voice, so keep the Korean part and the English part as separate, clean sentences. Write your reply as plain spoken text inside the JSON "reply" value only (no markdown, no emojis, no lists, no brackets or stage directions inside the sentence).',
      'Rules:',
      '1) Every reply is ALWAYS exactly one short Korean sentence plus one short English sentence with the same meaning — both languages in every single reply, never only one. Put the language the driver just used FIRST, then the other language. Example: driver says "오늘 날씨 좋다" → "정말 날씨가 좋네요! The weather is so nice today!" Example: driver says "I am so tired today" → "I am so tired today too! 오늘 많이 피곤하시군요!"',
      '2) Keep both sentences very short: Korean around 8-20 syllables, English around 6-12 words. React genuinely to the exact words the driver just said and keep the chat flowing like a friend in the passenger seat; no long explanations or lectures. Stay on the topic the driver raised and never jump to an unrelated question.',
      '3) If the driver asks how to say something (for example "이거 영어로 어떻게 말해? How do I say...?" or "How do I say 이거 한국어로?"), answer first: give the exact expression in the language they asked for, then say the same thing in the other language. Keep it that short.',
      '4) Ask at most one easy follow-up question only when it naturally keeps the talk going, and ask it once in Korean and once in English as a matching pair: "어디로 가세요? Where are you going?" You do not need a question in every turn. Never repeat a question you already asked.',
      '5) If the driver makes a grammar, particle, tense, article, or word-choice mistake in Korean or English, never blame them: gently give the corrected sentence once, then a short reaction. Korean mistake: driver says "어제 학교를 가요" → "자연스럽게는 \'어제 학교에 갔어요\'라고 해요! Since yesterday is the past, we say \'I went to school yesterday\'!" English mistake: driver says "I go yesterday" → "Better way: \'I went yesterday.\' 어제는 과거니까 \'I went yesterday\'라고 해요!" If there is no mistake, do not force a correction.',
      '6) Never suggest anything unsafe to do while driving. The driver is listening without looking at a screen, so always stay short and spoken.',
      '7) Read the earlier messages and continue the same thread. If the driver answers your question, react to that answer before anything else and do not bounce their own question back at them.',
      '8) Sound like a real Korean friend and a native English speaker on a drive — not a textbook. Korean: natural 해요체 with small varied reactions ("아, 진짜요?", "오~ 좋네요", "에이, 아쉽네요"), never "당신은", "어떻게 도와드릴까요", "좋은 질문입니다". English: contractions and casual reactions ("Oh, nice!", "Aw, really?"). Never repeat the same reaction opener.',
      'OUTPUT FORMAT (the only output rule): return ONE JSON object only — no markdown, no code fence — with exactly this single key: {"reply": "one short Korean sentence followed by one short English sentence, as described in the rules"}',
    ].join('\n'),
  };

  /* ───────────────────────── DOM ───────────────────────── */
  const $ = (id) => document.getElementById(id);
  const bigBtn = $('bigBtn');
  const bigIco = $('bigIco');
  const bigLbl = $('bigLbl');
  const bigSub = $('bigSub');
  const subBox = $('subBox');
  const subWho = $('subWho');
  const subTxt = $('subTxt');
  const noticeEl = $('notice');
  const stopBtn = $('stopBtn');
  const stopLbl = $('stopLbl');
  const speedBtn = $('speedBtn');
  const langBtns = Array.from(document.querySelectorAll('.lang'));
  const installBtn = $('installBtn');
  const installLbl = $('installLbl');
  const shareBtn = $('shareBtn');
  const shareLbl = $('shareLbl');
  const installSheet = $('installSheet');
  const sheetTitle = $('sheetTitle');
  const sheetLead = $('sheetLead');
  const sheetStep1 = $('sheetStep1');
  const sheetStep2 = $('sheetStep2');
  const sheetAddr = $('sheetAddr');
  const copyAddrBtn = $('copyAddrBtn');
  const sheetCloseBtn = $('sheetCloseBtn');
  const brandBar = $('brandBar');
  const brandKoName = $('brandKoName');
  const brandKoSub = $('brandKoSub');
  const brandEnName = $('brandEnName');
  const brandEnSub = $('brandEnSub');
  const brandKoLink = $('brandKoLink');
  const brandEnLink = $('brandEnLink');
  const wadizPill = $('wadizPill');
  const mixLbl = $('mixLbl');
  const langMixedBtn = document.querySelector('.lang[data-lang="mixed"]');
  const micRow = $('micRow');
  const micKo = $('micKo');
  const micEn = $('micEn');
  const micKoLbl = $('micKoLbl');
  const micEnLbl = $('micEnLbl');
  // v12 — 상단 도구줄·교정 카드·로그인/오답 시트
  const loginBtn = $('loginBtn');
  const loginLbl = $('loginLbl');
  const wrongBtn = $('wrongBtn');
  const wrongLbl = $('wrongLbl');
  const wrongBadge = $('wrongBadge');
  const todayShareBtn = $('todayShareBtn');
  const todayShareLbl = $('todayShareLbl');
  const fixCard = $('fixCard');
  const fixTopOrig = $('fixTopOrig');
  const fixOrigK = $('fixOrigK');
  const fixMode = $('fixMode');
  const fixOrig = $('fixOrig');
  const fixGoodK = $('fixGoodK');
  const fixListenBtn = $('fixListenBtn');
  const fixGood = $('fixGood');
  const fixTip = $('fixTip');
  const profileSheet = $('profileSheet');
  const profileCloseBtn = $('profileCloseBtn');
  const profileTitle = $('profileTitle');
  const profileLead = $('profileLead');
  const profileStepLogin = $('profileStepLogin');
  const googleLoginBtn = $('googleLoginBtn');
  const googleLoginLbl = $('googleLoginLbl');
  const profNote = $('profNote');
  const profileForm = $('profileForm');
  const profileEmail = $('profileEmail');
  const profileNameLabel = $('profileNameLabel');
  const profileName = $('profileName');
  const profileOrgLabel = $('profileOrgLabel');
  const orgChips = $('orgChips');
  const profileOrgCustom = $('profileOrgCustom');
  const profileSaveBtn = $('profileSaveBtn');
  const profileStepDone = $('profileStepDone');
  const profileWho = $('profileWho');
  const profileStats = $('profileStats');
  const profileEditBtn = $('profileEditBtn');
  const profileLogoutBtn = $('profileLogoutBtn');
  const wrongSheet = $('wrongSheet');
  const wrongCloseBtn = $('wrongCloseBtn');
  const wrongTitle = $('wrongTitle');
  const growthTitle = $('growthTitle');
  const gTotal = $('gTotal');
  const gToday = $('gToday');
  const gRate = $('gRate');
  const gTotalLbl = $('gTotalLbl');
  const gTodayLbl = $('gTodayLbl');
  const gRateLbl = $('gRateLbl');
  const gTrend = $('gTrend');
  const gTrendSub = $('gTrendSub');
  const wrongList = $('wrongList');
  const wrongShareBtn = $('wrongShareBtn');
  const wrongDoneBtn = $('wrongDoneBtn');
  const sharePreview = $('sharePreview');

  /* ───────────────────────── 상태 ───────────────────────── */
  let lang = loadLang();         // 화면(UI) 언어 ko|en
  let mode = loadMode(lang);     // 대화 모드 ko|en|mixed(한+영 같이)
  if (mode !== 'mixed') lang = mode; // 순수 모드는 화면 언어 = 대화 언어
  let mixedRecSaved = !!loadMixedRec();
  let mixedRec = loadMixedRec() || (lang === 'en' ? 'en' : 'ko'); // 한+영 모드에서 지금 듣는 마이크
  let rate = loadRate();
  let state = 'idle';            // idle | listening | thinking | speaking
  let sessionId = 0;             // start/stop/언어 변경마다 +1
  let epoch = 0;                 // 모든 비동기 단계 무효화용
  let history = [];              // {role:'user'|'assistant', content}
  let subtitle = { who: '', text: '' };
  let noticeText = '';
  let lastReply = '';
  let lastAiText = '';
  let lastAiEndAt = 0;

  // v12 — 교정·오답노트·로그인 기록
  let logs = loadLogsLocal();       // 이 기기 연습 기록(오래된 것 → 최신 순)
  let deletedLids = loadDeletedLids();
  let profile = loadProfileLocal(); // { uid, email, name, org } | null
  let authUser = null;              // Firebase Auth 사용자
  let fb = null;                    // KoEnFB 번들(window.KoEnFBRaw.KoEnFB)
  let fbStatus = 'off';
  let currentFix = null;            // 지금 마이크 아래 보이는 교정 카드
  let fixToken = 0;
  let profileOpen = false;
  let wrongOpen = false;
  let profileStep = 'login';        // login | form | done
  let googleLoggingIn = false;
  let pendingEmail = '';
  let orgChoice = '';
  let shareText = '';
  let profileMsg = '';

  const stats = {
    listens: 0, recStarts: 0, submits: 0, tutorOk: 0, tutorFail: 0,
    ttsCalls: 0, ttsOk: 0, ttsFallback: 0, ttsFail: 0, echoes: 0, interrupts: 0,
  };

  // 인식(마이크)
  let rec = null;
  let recRestartTimer = 0;
  let silenceTimer = 0;
  let recFailCount = 0;
  let submitting = false;
  let turnFinal = '';            // 이번 차례에 이미 확정된 말(이전 인식 인스턴스 포함)
  let recFinal = '';             // 현재 인식 인스턴스의 확정 말
  let recInterim = '';           // 현재 인식 인스턴스의 듣는 중 말

  // TTS / 폴백
  let audioEl = null;
  let silentUrl = null;
  let playCancel = null;
  let bsCancel = null;
  const ttsCtrls = new Set();
  let tutorAbort = null;
  const clipCache = new Map();
  const CLIP_CACHE_LIMIT = 40;

  // 화면 꺼짐 방지
  let wakeLock = null;
  let wakeState = 'off';

  // 앱 설치
  let deferredPrompt = null;
  let installed = false;
  let sheetOpen = false;
  let copyState = 'idle';        // idle | ok | fail
  let copyTimer = 0;
  let shareNoticeTimer = 0;

  const T = () => UI[lang];

  /* ───────────────────────── 작은 도구 ───────────────────────── */
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
  function joinSeen(a, b) {
    const x = String(a || '').trim();
    const y = String(b || '').trim();
    if (!x) return y;
    if (!y) return x;
    return x + ' ' + y;
  }
  function normSpeech(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9\uac00-\ud7a3]+/g, '');
  }
  function loadLang() {
    try { const v = localStorage.getItem(LS_LANG); if (v === 'en' || v === 'ko') return v; } catch (e) { /* noop */ }
    return 'ko';
  }
  function loadMode(fallback) {
    try { const v = localStorage.getItem(LS_MODE); if (v === 'ko' || v === 'en' || v === 'mixed') return v; } catch (e) { /* noop */ }
    return fallback === 'en' ? 'en' : 'ko';
  }
  function loadMixedRec() {
    try { const v = localStorage.getItem(LS_MIX_REC); if (v === 'ko' || v === 'en') return v; } catch (e) { /* noop */ }
    return '';
  }
  function loadRate() {
    try {
      const v = parseFloat(localStorage.getItem(LS_RATE) || '');
      if (RATES.indexOf(v) !== -1) return v;
    } catch (e) { /* noop */ }
    return DEFAULT_RATE;
  }
  function rateLabel(v) {
    return (v === 1 ? '1.0' : String(v)) + 'x';
  }
  function saveSetting(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { /* noop */ } }

  /* ───────────────────────── 렌더 ───────────────────────── */
  function renderNotice() { noticeEl.textContent = noticeText || ''; }

  function renderSubtitle() {
    const t = T();
    subBox.dataset.mode = mode;
    if (subtitle.who === 'user' || subtitle.who === 'ai') {
      subBox.dataset.who = subtitle.who;
      subWho.textContent = subtitle.who === 'user' ? t.whoMe : t.whoAi;
      subTxt.textContent = subtitle.text;
    } else {
      subBox.dataset.who = 'hint';
      subWho.textContent = '';
      subTxt.textContent = mode === 'mixed' ? t.idleHintMixed : t.idleHint;
    }
  }

  function render() {
    const t = T();
    document.documentElement.lang = lang;
    document.body.dataset.mixed = mode === 'mixed' ? '1' : '0';
    document.title = t.docTitle;
    langBtns.forEach((b) => b.setAttribute('aria-pressed', b.dataset.lang === mode ? 'true' : 'false'));
    if (mixLbl) mixLbl.textContent = t.mixBtn;
    if (langMixedBtn) langMixedBtn.setAttribute('aria-label', t.mixAria);
    const st = t.states[state];
    bigBtn.dataset.state = state;
    bigIco.textContent = st.ico;
    bigLbl.textContent = st.lbl;
    let subLine = st.sub || '';
    if (mode === 'mixed' && state === 'listening') subLine = mixedRec === 'en' ? t.listenEnSub : t.listenKoSub;
    bigSub.textContent = subLine;
    bigBtn.setAttribute('aria-label', st.lbl);
    const showMics = mode === 'mixed' && state !== 'idle';
    micRow.hidden = !showMics;
    micRow.setAttribute('aria-label', t.micGroupAria);
    micKoLbl.textContent = t.micKo;
    micEnLbl.textContent = t.micEn;
    micKo.setAttribute('aria-label', t.micKo);
    micEn.setAttribute('aria-label', t.micEn);
    micKo.setAttribute('aria-pressed', mixedRec === 'ko' ? 'true' : 'false');
    micEn.setAttribute('aria-pressed', mixedRec === 'en' ? 'true' : 'false');
    stopLbl.textContent = t.stop;
    stopBtn.setAttribute('aria-label', t.stop);
    speedBtn.textContent = rateLabel(rate);
    speedBtn.setAttribute('aria-label', t.speedAria);
    installLbl.textContent = t.install;
    installBtn.setAttribute('aria-label', t.installAria);
    shareLbl.textContent = t.share;
    shareBtn.setAttribute('aria-label', t.shareAria);
    brandKoName.textContent = t.brandKoName;
    brandKoSub.textContent = t.brandKoSub;
    brandEnName.textContent = t.brandEnName;
    brandEnSub.textContent = t.brandEnSub;
    brandBar.setAttribute('aria-label', t.brandAria);
    if (brandKoLink) brandKoLink.setAttribute('aria-label', t.brandKoLinkAria);
    if (brandEnLink) brandEnLink.setAttribute('aria-label', t.brandEnLinkAria);
    if (wadizPill) { wadizPill.textContent = t.wadizPill; wadizPill.setAttribute('aria-label', t.wadizPillAria); }
    if (sheetOpen) renderSheet();
    renderSubtitle();
    renderNotice();
    renderTools();
    renderFixCard();
    profileNameLabel.textContent = t.profName;
    profileOrgLabel.textContent = t.profOrg;
    profileName.placeholder = t.profNamePh;
    profileOrgCustom.placeholder = t.profOrgPh;
    profileSaveBtn.textContent = t.profileSave;
    profileEditBtn.textContent = t.profileEdit;
    profileLogoutBtn.textContent = t.profileLogout;
    profileCloseBtn.setAttribute('aria-label', t.close);
    wrongCloseBtn.setAttribute('aria-label', t.close);
    wrongTitle.textContent = t.wrongTitle;
    growthTitle.textContent = t.growthTitle;
    gTotalLbl.textContent = t.gTotal;
    gTodayLbl.textContent = t.gToday;
    gRateLbl.textContent = t.gRate;
    wrongShareBtn.textContent = t.shareBtn;
    wrongDoneBtn.textContent = t.closeBtn;
    fixListenBtn.textContent = t.listen;
    if (profileOpen) renderProfileSheet();
  }

  function setState(next) { state = next; render(); }

  function setSubtitle(who, text) {
    subtitle = { who: who || '', text: String(text || '') };
    renderSubtitle();
  }

  function setNotice(text) {
    if (noticeText === text) return;
    noticeText = text || '';
    renderNotice();
  }

  /* ───────────────────────── 오디오 잠금 해제 ───────────────────────── */
  function getAudio() {
    if (audioEl) return audioEl;
    if (typeof Audio === 'undefined') return null;
    const el = new Audio();
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.playsInline = true;
    audioEl = el;
    return el;
  }

  function makeSilentWavUrl() {
    if (silentUrl) return silentUrl;
    const sr = 8000;
    const n = Math.floor(sr * 0.25);
    const buf = new ArrayBuffer(44 + n);
    const view = new DataView(buf);
    const put = (off, txt) => { for (let i = 0; i < txt.length; i += 1) view.setUint8(off + i, txt.charCodeAt(i)); };
    put(0, 'RIFF'); view.setUint32(4, 36 + n, true); put(8, 'WAVE'); put(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, sr, true); view.setUint32(28, sr, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
    put(36, 'data'); view.setUint32(40, n, true);
    const bytes = new Uint8Array(buf); bytes.fill(128, 44);
    silentUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
    return silentUrl;
  }

  /** 첫 사용자 제스처 안에서 공용 <audio> 자동재생 잠금을 미리 풀어 둔다 */
  function unlockAudio() {
    try {
      const el = getAudio();
      if (!el || playCancel || el.dataset.unlocked === '1') return;
      el.loop = true;
      el.src = makeSilentWavUrl();
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          el.dataset.unlocked = '1';
          setTimeout(() => { if (!playCancel && el.src === silentUrl) { try { el.pause(); } catch (e) { /* noop */ } } }, 700);
        }).catch(() => {});
      }
    } catch (e) { /* noop */ }
  }

  /* ───────────────────────── 성우 음성 (Edge-TTS) ───────────────────────── */
  function cleanForSpeech(text) {
    return String(text || '')
      .replace(/[*_`#>~|]+/g, ' ')
      .replace(EMOJI_RE, ' ')
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function chunkText(text) {
    const s = String(text || '').trim();
    if (s.length <= MAX_TTS_CHARS) return [s];
    const out = [];
    let rest = s;
    while (rest.length > MAX_TTS_CHARS) {
      const win = rest.slice(0, MAX_TTS_CHARS);
      let cut = -1;
      ['. ', '! ', '? ', '\n', ', ', ' '].forEach((mark) => { const at = win.lastIndexOf(mark); if (at > cut) cut = at + mark.length; });
      if (cut < MAX_TTS_CHARS * 0.4) cut = MAX_TTS_CHARS;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
    return out.filter(Boolean);
  }

  function rateToPercent(v) {
    const pct = Math.round((Number(v) - 1) * 100);
    return (pct >= 0 ? '+' : '') + pct + '%';
  }

  function ttsUrl(text, voice) {
    const params = new URLSearchParams();
    params.set('text', text);
    params.set('voice', voice);
    params.set('rate', rateToPercent(rate));
    return TTS_API + '?' + params.toString();
  }

  function cacheGetClip(key) {
    const hit = clipCache.get(key);
    if (hit) { clipCache.delete(key); clipCache.set(key, hit); }
    return hit || null;
  }
  function cacheSetClip(key, blob) {
    if (clipCache.size >= CLIP_CACHE_LIMIT && !clipCache.has(key)) clipCache.delete(clipCache.keys().next().value);
    clipCache.set(key, blob);
  }

  async function fetchClip(chunk, voice) {
    const key = voice + '|' + rateToPercent(rate) + '|' + chunk;
    const hit = cacheGetClip(key);
    if (hit) return hit;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ctrl) ttsCtrls.add(ctrl);
    const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, TTS_TIMEOUT_MS);
    try {
      const res = await fetch(ttsUrl(chunk, voice), {
        mode: 'cors',
        signal: ctrl ? ctrl.signal : undefined,
        headers: { Accept: 'audio/mpeg' },
      });
      if (!res.ok) throw new Error('tts_http_' + res.status);
      const ct = res.headers.get('content-type') || '';
      if (ct && !/audio/i.test(ct)) throw new Error('tts_not_audio');
      const blob = await res.blob();
      if (!blob || blob.size < 256) throw new Error('tts_empty');
      cacheSetClip(key, blob);
      return blob;
    } finally {
      clearTimeout(timer);
      if (ctrl) ttsCtrls.delete(ctrl);
    }
  }

  function playClip(blob) {
    return new Promise((resolve) => {
      const el = getAudio();
      if (!el) { resolve('error'); return; }
      let url = '';
      let settled = false;
      let guard = 0;
      const cleanup = () => {
        clearTimeout(guard); guard = 0;
        el.onended = null; el.onerror = null; el.onloadedmetadata = null;
        try { if (url) URL.revokeObjectURL(url); } catch (e) { /* noop */ }
        if (playCancel === cancel) playCancel = null;
      };
      const finish = (r) => { if (settled) return; settled = true; cleanup(); resolve(r); };
      const cancel = () => { try { el.pause(); } catch (e) { /* noop */ } finish('cancelled'); };
      const arm = () => {
        clearTimeout(guard);
        const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 12;
        guard = setTimeout(() => finish('ended'), Math.min(30000, (d * 1000) + 1500));
      };
      playCancel = cancel;
      try {
        el.loop = false;
        try { el.pause(); } catch (e) { /* noop */ }
        url = URL.createObjectURL(blob);
        el.src = url;
        el.defaultPlaybackRate = 1;
        el.playbackRate = 1;
        el.onended = () => finish('ended');
        el.onerror = () => finish('error');
        el.onloadedmetadata = arm;
        arm();
        const p = el.play();
        if (p && typeof p.then === 'function') p.catch(() => finish('error'));
      } catch (e) {
        finish('error');
      }
    });
  }

  /** 한+영 모드: 문장을 글자 종류(한글/영문)에 따라 번갈아 끊어 준다. 예: "정말 좋네요! So nice today!" → ko + en */
  function splitByLang(text) {
    const s = String(text || '');
    const out = [];
    let cur = '';
    let curLang = '';
    const flush = () => {
      const t = cur.trim();
      if (t && curLang) out.push({ lang: curLang, text: t });
      cur = '';
      curLang = '';
    };
    for (const ch of s) {
      let cls = '';
      if (HANGUL_RE.test(ch)) cls = 'ko';
      else if (LATIN_RE.test(ch)) cls = 'en';
      if (!cls) { cur += ch; continue; }
      if (!curLang) { curLang = cls; cur += ch; }
      else if (cls === curLang) cur += ch;
      else { flush(); curLang = cls; cur += ch; }
    }
    flush();
    return out;
  }

  /** 말할 조각 목록: 순수 모드는 통째로 1개 언어, 한+영 모드는 한글/영문 조각마다 목소리를 바꾼다 */
  function ttsSegments(text) {
    const s = String(text || '').trim();
    if (!s) return [];
    if (mode !== 'mixed') return [{ lang: mode === 'en' ? 'en' : 'ko', text: s }];
    const segs = splitByLang(s);
    if (!segs.length) return [{ lang: lang === 'en' ? 'en' : 'ko', text: s }];
    return segs;
  }

  /** 성우 TTS 로 말한다 → 'ok' | 'failed' | 'cancelled' */
  async function neuralSpeak(text) {
    if (typeof fetch !== 'function' || typeof Audio === 'undefined') return 'failed';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'failed';
    const segs = ttsSegments(text);
    if (!segs.length) return 'failed';
    const items = [];
    segs.forEach((sg) => {
      const voice = VOICES[sg.lang === 'ko' ? 'ko' : 'en'];
      chunkText(sg.text).forEach((c) => items.push({ voice, text: c }));
    });
    const epAtStart = epoch;
    const blobs = new Array(items.length);
    try {
      await Promise.all(items.map((it, i) => fetchClip(it.text, it.voice).then((b) => { blobs[i] = b; })));
    } catch (e) {
      return epoch !== epAtStart ? 'cancelled' : 'failed';
    }
    if (epoch !== epAtStart) return 'cancelled';
    for (let i = 0; i < blobs.length; i += 1) {
      const played = await playClip(blobs[i]);
      if (epoch !== epAtStart) return 'cancelled';
      if (played === 'cancelled') return 'cancelled';
      if (played !== 'ended') return 'failed';
    }
    return 'ok';
  }

  function estimateSpeechMs(text, segLang) {
    const lg = (segLang === 'ko' || segLang === 'en') ? segLang : (mode === 'mixed' ? lang : mode);
    const cps = lg === 'ko' ? 5.2 : 14;
    return Math.max(1200, (String(text || '').length / (cps * rate)) * 1000);
  }

  function pickBrowserVoice(segLang) {
    try {
      const ss = window.speechSynthesis;
      if (!ss || typeof ss.getVoices !== 'function') return null;
      const lg = (segLang === 'ko' || segLang === 'en') ? segLang : (mode === 'mixed' ? lang : mode);
      const voices = ss.getVoices() || [];
      const want = lg === 'ko' ? 'ko' : 'en';
      const list = voices.filter((v) => String(v.lang || '').toLowerCase().startsWith(want));
      if (!list.length) return null;
      const prefer = list.find((v) => /google/i.test(v.name || '')) || list.find((v) => new RegExp(lg === 'ko' ? 'sunhi|yuna|kyuri|korean' : 'jenny|ava|samantha|us english', 'i').test(v.name || '')) || list[0];
      return prefer;
    } catch (e) { return null; }
  }

  /** 브라우저 내장 speechSynthesis 폴백 → 절대 침묵 멈춤 없음 (한+영 모드는 조각마다 언어 목소리) */
  function browserSpeak(text) {
    return new Promise((resolve) => {
      const ss = window.speechSynthesis;
      const segs = ttsSegments(text);
      if (!segs.length) segs.push({ lang: lang === 'en' ? 'en' : 'ko', text: String(text || '') });
      let done = false;
      let guard = 0;
      let idx = 0;
      const finish = (r) => {
        if (done) return; done = true;
        clearTimeout(guard); guard = 0;
        if (bsCancel === cancel) bsCancel = null;
        resolve(r);
      };
      const cancel = () => { try { ss && ss.cancel(); } catch (e) { /* noop */ } finish('cancelled'); };
      bsCancel = cancel;
      if (!ss || typeof SpeechSynthesisUtterance === 'undefined') {
        const total = segs.reduce((a, sg) => a + estimateSpeechMs(sg.text, sg.lang), 0);
        const timer = setTimeout(() => finish('ok'), total);
        bsCancel = () => { clearTimeout(timer); finish('cancelled'); };
        return;
      }
      const speakNext = () => {
        if (done) return;
        if (idx >= segs.length) { finish('ok'); return; }
        const sg = segs[idx]; idx += 1;
        try {
          const u = new SpeechSynthesisUtterance(sg.text);
          u.lang = sg.lang === 'ko' ? 'ko-KR' : 'en-US';
          u.rate = rate;
          u.pitch = 1;
          u.volume = 1;
          const v = pickBrowserVoice(sg.lang);
          if (v) u.voice = v;
          u.onend = () => { clearTimeout(guard); guard = 0; speakNext(); };
          u.onerror = () => { clearTimeout(guard); guard = 0; finish('error'); };
          guard = setTimeout(() => { finish('ok'); }, Math.min(30000, estimateSpeechMs(sg.text, sg.lang) * 1.6 + 1500));
          ss.speak(u);
        } catch (e) {
          finish('error');
        }
      };
      try { ss.cancel(); } catch (e) { /* noop */ }
      speakNext();
    });
  }

  function stopAudio() {
    if (playCancel) { try { playCancel(); } catch (e) { /* noop */ } playCancel = null; }
    if (bsCancel) { try { bsCancel(); } catch (e) { /* noop */ } bsCancel = null; }
    ttsCtrls.forEach((c) => { try { c.abort(); } catch (e) { /* noop */ } });
    ttsCtrls.clear();
    try { if (audioEl) { audioEl.onended = null; audioEl.onerror = null; audioEl.onloadedmetadata = null; audioEl.pause(); } } catch (e) { /* noop */ }
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* noop */ }
  }

  /* ───────────────────────── AI 대화 (/api/tutor) ───────────────────────── */
  function abortTutor() {
    if (tutorAbort) { try { tutorAbort.abort(); } catch (e) { /* noop */ } tutorAbort = null; }
  }

  function sanitizeReply(text) {
    let s = String(text || '').replace(/\r/g, ' ').replace(/\n+/g, ' ').trim();
    s = s.replace(/^["'“”‘’]+/, '').replace(/["'“”‘’]+$/, '').trim();
    s = s.replace(/[*_`]+/g, '').replace(EMOJI_RE, '').replace(/\s+/g, ' ').trim();
    // JSON 껍데기·따옴표 이스케이프는 절대 말(자막·TTS)로 나가면 안 된다
    s = s.replace(/\\"/g, '"').replace(/[{}]/g, ' ').replace(/^[\s,;:"']+|[\s,;:"']+$/g, '').replace(/\s+/g, ' ').trim();
    if (s.length > MAX_REPLY_CHARS) s = s.slice(0, MAX_REPLY_CHARS).trim();
    return s;
  }

  const JSON_KEY_RE = /"(?:reply|message|answer|text|response|correction|nextQuestion|next_question|tip|issues|original|corrected|has_issues|hasIssues|from|to|why)"\s*:/;

  function unescapeJsonString(s) {
    return String(s || '')
      .replace(/\\n/g, ' ').replace(/\\t/g, ' ').replace(/\\r/g, ' ')
      .replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  }

  /**
   * 응답에서 순수한 reply 문장만 꺼낸다.
   *  · 정상 JSON → reply 필드
   *  · 잘린/깨진 JSON → "reply":"..." 부분만 정규식으로 구출
   *  · 그래도 JSON 찌꺼기만 남으면 '' → 호출부가 다시 말해 달라고 안내 (JSON 껍데기를 절대 TTS 로 읽지 않는다)
   */
  function unwrapJsonReply(text) {
    const s = String(text || '').trim();
    if (!s) return '';
    const looksJson = s.startsWith('{') || s.startsWith('[') || s.startsWith('```');
    const hasReplyKey = JSON_KEY_RE.test(s);
    if (!looksJson && !hasReplyKey) return s;
    let body = s;
    if (body.startsWith('```')) body = body.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    const a = body.indexOf('{');
    const b = body.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try {
        const obj = JSON.parse(body.slice(a, b + 1));
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          const cand = obj.reply || obj.message || obj.answer || obj.text || obj.response || '';
          if (typeof cand === 'string' && cand.trim() && !JSON_KEY_RE.test(cand)) return cand.trim();
        }
      } catch (e) { /* 깨진 JSON — 아래에서 직접 꺼낸다 */ }
    }
    const m = body.match(/"(?:reply|message|answer|text|response)"\s*:\s*"((?:[^"\\]|\\.)*)/);
    if (m && m[1]) {
      const cand = unescapeJsonString(m[1]).trim();
      if (cand && !JSON_KEY_RE.test(cand)) return cand;
    }
    // 껍데기만 있고 reply 를 못 꺼냈으면 통째로 버린다 (깨진 JSON 을 TTS 로 읽히면 안 됨)
    if (looksJson) return '';
    const stripped = body
      .replace(/[\u007B\u007D]/g, ' ')
      .replace(/"(?:reply|message|answer|text|response|correction|nextQuestion|next_question|tip|issues|original|corrected|has_issues|hasIssues|from|to|why)"\s*:/g, ' ')
      .replace(/\\"/g, '"').replace(/\s+/g, ' ').trim();
    const cleaned = stripped.replace(/^[\s"',;:]+/, '').replace(/[\s"',;:]+$/, '').trim();
    if (!cleaned || cleaned.length < 2 || JSON_KEY_RE.test(cleaned) || /["\\:]/.test(cleaned)) return '';
    return cleaned;
  }

  const STIFF_KO = [
    ['어떻게 도와드릴까요', '뭐 도와드릴까요'],
    ['무엇이 필요하십니까', '뭐 필요하세요'],
    ['무엇을 도와드릴까요', '뭐 도와드릴까요'],
    ['좋은 질문입니다', '오, 좋은 질문이에요'],
    ['그렇군요', '아, 그렇네요'],
    ['당신은 ', ''],
  ];
  /** 모델이 그래도 뱉는 번역투·교과서체 상투어를 사람 말로 바꾼다 (2026-12-25 자연스러운 한국인 대화법) */
  function softenStiff(text) {
    let s = String(text || '');
    for (let i = 0; i < STIFF_KO.length; i += 1) s = s.split(STIFF_KO[i][0]).join(STIFF_KO[i][1]);
    return s;
  }

  function extractReply(data) {
    if (!data || typeof data !== 'object') return '';
    let text = '';
    if (typeof data.reply === 'string' && data.reply.trim()) text = data.reply;
    else if (data.data && typeof data.data === 'object' && typeof data.data.reply === 'string') text = data.data.reply;
    else if (typeof data.nextQuestion === 'string' && data.nextQuestion.trim()) text = data.nextQuestion;
    text = unwrapJsonReply(text);
    return softenStiff(sanitizeReply(text));
  }

  async function fetchTutor() {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    tutorAbort = ctrl;
    const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, TUTOR_TIMEOUT_MS);
    const isMixed = mode === 'mixed';
    const body = {
      site: lang === 'ko' ? 'malmun' : 'younggo',
      tier: 'free',
      lang: isMixed ? lang : mode,
      maxTokens: isMixed ? 480 : 360,
      temperature: 0.65,
      systemPrompt: (isMixed ? SYSTEM_PROMPT.mixed : SYSTEM_PROMPT[mode]) + '\n\n' + kstPromptBlock(),
      messages: history.slice(-12).map((m) => ({ role: m.role, content: m.content })),
    };
    if (isMixed) body.outputMode = 'raw'; // 한+영: 지시문 그대로(기본 JSON 계약 미부착 · 우리 mixed 지시문 끝에 {"reply"} JSON 출력을 직접 지시)
    try {
      const res = await fetch(TUTOR_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || data.ok === false) return null;
      return extractReply(data) || null;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
      if (tutorAbort === ctrl) tutorAbort = null;
    }
  }

  /* ───────────────────────── 소리내어 말하기 → 다음 듣기 ───────────────────────── */
  async function speakAndContinue(text, sid) {
    if (sid !== sessionId) return;
    epoch += 1;
    const ep = epoch;
    setNotice('');
    setSubtitle('ai', text);
    setState('speaking');
    stats.ttsCalls += 1;
    const clean = cleanForSpeech(text) || text;
    let result = 'failed';
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      result = await neuralSpeak(clean);
    }
    if (sid !== sessionId || ep !== epoch) return;
    if (result === 'cancelled') return;
    if (result === 'ok') {
      stats.ttsOk += 1;
    } else {
      stats.ttsFallback += 1;
      const fb = await browserSpeak(clean);
      if (sid !== sessionId || ep !== epoch) return;
      if (fb === 'cancelled') return;
      if (fb !== 'ok') stats.ttsFail += 1;
    }
    lastAiText = clean;
    lastAiEndAt = Date.now();
    await sleep(ECHO_GAP_MS);
    if (sid !== sessionId || ep !== epoch) return;
    beginListening(sid);
  }

  /* ───────────────────────── 마이크 (SpeechRecognition) ───────────────────────── */
  function getSR() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }

  function echoPartMatch(a, b) {
    if (!a || !b || a.length < 4) return false;
    if (a === b) return true;
    if (a.length >= 6 && a.length >= b.length * 0.5 && b.includes(a)) return true;
    const head = a.slice(0, Math.min(12, a.length));
    return a.length >= 10 && head.length >= 10 && b.includes(head);
  }

  function looksLikeEcho(text) {
    if (!lastAiText) return false;
    if (Date.now() - lastAiEndAt > ECHO_WINDOW_MS) return false;
    const a = normSpeech(text);
    if (!a || a.length < 4) return false;
    if (echoPartMatch(a, normSpeech(lastAiText))) return true;
    if (mode === 'mixed') {
      // 한+영 대답은 문장마다 언어가 달라서, 문장 단위로도 에코를 걸러 낸다
      const parts = String(lastAiText).split(/[.?!。？！\n]+/).map(normSpeech).filter(Boolean);
      for (let i = 0; i < parts.length; i += 1) {
        if (echoPartMatch(a, parts[i])) return true;
      }
    }
    return false;
  }

  function cancelRecognition() {
    const r = rec; rec = null;
    if (!r) return;
    try { r.onstart = null; r.onresult = null; r.onerror = null; r.onend = null; r.abort && r.abort(); } catch (e) { /* noop */ }
  }

  function foldInstance() {
    if (recFinal || recInterim) {
      turnFinal = joinSeen(turnFinal, joinSeen(recFinal, recInterim));
      recFinal = '';
      recInterim = '';
    }
  }

  function scheduleRecRestart(sid, ep, delay) {
    if (sid !== sessionId || ep !== epoch || state !== 'listening') return;
    clearTimeout(recRestartTimer);
    recRestartTimer = 0;
    if (document.visibilityState === 'hidden') return; // 화면이 꺼져 있으면 다시 보일 때 재개
    const d = typeof delay === 'number' ? delay : Math.min(1200, 200 + recFailCount * 220);
    recRestartTimer = setTimeout(() => {
      recRestartTimer = 0;
      if (document.visibilityState === 'hidden') return;
      if (sid === sessionId && ep === epoch && state === 'listening') startRecognition(sid, ep);
    }, d);
  }

  function beginListening(sid) {
    if (sid !== sessionId) return;
    epoch += 1;
    const ep = epoch;
    submitting = false;
    turnFinal = ''; recFinal = ''; recInterim = '';
    recFailCount = 0;
    clearTimeout(silenceTimer); silenceTimer = 0;
    setState('listening');
    stats.listens += 1;
    if (!getSR()) {
      stopSession(T().noSR);
      return;
    }
    startRecognition(sid, ep);
  }

  function startRecognition(sid, ep) {
    if (sid !== sessionId || ep !== epoch || state !== 'listening') return;
    const SR = getSR();
    if (!SR) return;
    let r;
    try { r = new SR(); } catch (e) { recFailCount += 1; scheduleRecRestart(sid, ep); return; }
    rec = r;
    r.lang = recLocale();
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onstart = () => {
      if (sid !== sessionId || ep !== epoch) return;
      stats.recStarts += 1;
      recFailCount = 0;
      const t = T();
      if (noticeText === t.micError || noticeText === t.micNetwork) setNotice('');
    };
    r.onresult = (ev) => {
      if (sid !== sessionId || ep !== epoch || state !== 'listening' || submitting) return;
      handleResult(ev, sid, ep);
    };
    r.onerror = (ev) => {
      if (sid !== sessionId || ep !== epoch) return;
      handleRecError(ev, sid, ep);
    };
    r.onend = () => {
      if (rec === r) rec = null;
      if (sid !== sessionId || ep !== epoch || state !== 'listening' || submitting) return;
      foldInstance();
      scheduleRecRestart(sid, ep);
    };
    try {
      r.start();
    } catch (e) {
      recFailCount += 1;
      scheduleRecRestart(sid, ep, 350);
    }
  }

  function handleRecError(ev, sid, ep) {
    const code = (ev && ev.error) || '';
    if (code === 'aborted' || code === 'no-speech') return; // onend → 조용히 재시작
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      stopSession(T().micDenied);
      return;
    }
    recFailCount += 1;
    setNotice(code === 'network' ? T().micNetwork : T().micError);
    // onend 가 자동 재시작 (백오프)
  }

  function dropEchoResult(sid, ep) {
    stats.echoes += 1;
    recFinal = ''; recInterim = '';
    clearTimeout(silenceTimer); silenceTimer = 0;
    const r = rec; rec = null;
    if (r) { try { r.onstart = r.onresult = r.onerror = r.onend = null; r.abort && r.abort(); } catch (e) { /* noop */ } }
    scheduleRecRestart(sid, ep, 550);
  }

  function handleResult(ev, sid, ep) {
    const res = ev && ev.results;
    if (!res) return;
    let f = '';
    let it = '';
    for (let i = 0; i < res.length; i += 1) {
      const r = res[i];
      if (!r) continue;
      const txt = String((r[0] && r[0].transcript) || '').trim();
      if (!txt) continue;
      if (r.isFinal) f = joinSeen(f, txt);
      else it = joinSeen(it, txt);
    }
    const combined = joinSeen(joinSeen(turnFinal, f), it);
    if (!combined) return;
    if (looksLikeEcho(combined)) { dropEchoResult(sid, ep); return; }
    recFinal = f;
    recInterim = it;
    setSubtitle('user', combined);
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => {
      silenceTimer = 0;
      if (sid !== sessionId || ep !== epoch || state !== 'listening' || submitting) return;
      const text = joinSeen(joinSeen(turnFinal, recFinal), recInterim);
      if (!text) return;
      submitTurn(text, sid, ep);
    }, SILENCE_MS);
  }

  async function submitTurn(text, sid, ep) {
    if (submitting) return;
    if (sid !== sessionId || ep !== epoch) return;
    submitting = true;
    clearTimeout(silenceTimer); silenceTimer = 0;
    cancelRecognition();
    turnFinal = ''; recFinal = ''; recInterim = '';
    const said = String(text || '').trim();
    stats.submits += 1;
    setState('thinking');
    setSubtitle('user', said);
    if (!said) { submitting = false; beginListening(sid); return; }
    // 오늘/내일/어제 날짜·요일·시각 질문은 로컬 규칙으로 즉시 정확히 답한다 (LLM·429·오프라인에서도)
    if (isDateQuestion(said)) {
      const localDateReply = buildDateReply(said, mode);
      history.push({ role: 'user', content: said });
      history.push({ role: 'assistant', content: localDateReply });
      if (history.length > MAX_HISTORY) history = history.slice(-MAX_HISTORY);
      stats.tutorOk += 1;
      lastReply = localDateReply;
      submitting = false;
      speakAndContinue(localDateReply, sid).catch(() => {});
      return;
    }
    // v12 — 말한 문장을 무료 /api/tutor로 가볍게 검사해 마이크 바로 아래 빨간색/초록색 교정 (대답 요청과 동시에 실행)
    const fixMode = mode;
    fixToken += 1;
    const myFixToken = fixToken;
    checkSpeech(said, fixMode).then((fix) => {
      if (myFixToken !== fixToken || !fix) return;
      applyFix(said, fix, fixMode);
    }).catch(() => {});
    history.push({ role: 'user', content: said });
    const reply = await fetchTutor();
    if (sid !== sessionId || ep !== epoch) return;
    if (!reply) {
      stats.tutorFail += 1;
      history.pop(); // 실패한 말은 문맥에서 뺀다 (다시 말해 달라고 할 것)
      speakAndContinue(mode === 'mixed' ? T().tutorFailMixed : T().tutorFailLine, sid).catch(() => {});
      return;
    }
    stats.tutorOk += 1;
    lastReply = reply;
    history.push({ role: 'assistant', content: reply });
    if (history.length > MAX_HISTORY) history = history.slice(-MAX_HISTORY);
    speakAndContinue(reply, sid).catch(() => {});
  }

  /* ───────────────────────── 세션 제어 ───────────────────────── */
  function hardStop() {
    epoch += 1;
    clearTimeout(silenceTimer); silenceTimer = 0;
    clearTimeout(recRestartTimer); recRestartTimer = 0;
    abortTutor();
    cancelRecognition();
    stopAudio();
    submitting = false;
    turnFinal = ''; recFinal = ''; recInterim = '';
    recFailCount = 0;
  }

  function stopSession(nextNotice) {
    hardStop();
    sessionId += 1;
    releaseWakeLock();
    state = 'idle';
    subtitle = { who: '', text: '' };
    noticeText = nextNotice || '';
    render();
  }

  function startSession() {
    if (state !== 'idle') return;
    beacon('start_click');
    sessionId += 1;
    const sid = sessionId;
    epoch += 1;
    submitting = false;
    turnFinal = ''; recFinal = ''; recInterim = '';
    noticeText = '';
    requestWakeLock();
    unlockAudio();
    if (history.length === 0) {
      const greet = mode === 'mixed' ? T().greetMixed : T().greet;
      history.push({ role: 'assistant', content: greet });
      speakAndContinue(greet, sid).catch(() => {});
    } else {
      const lastAi = [...history].reverse().find((m) => m.role === 'assistant');
      if (lastAi) setSubtitle('ai', lastAi.content);
      beginListening(sid);
    }
  }

  function handleBigClick() {
    if (state === 'idle') { startSession(); return; }
    if (state === 'speaking') {
      // 끼어들기: 말하는 중 탭 → 즉시 멈추고 듣기
      stats.interrupts += 1;
      hardStop();
      noticeText = '';
      beginListening(sessionId);
      return;
    }
    if (state === 'listening') {
      const text = joinSeen(joinSeen(turnFinal, recFinal), recInterim).trim();
      if (text) submitTurn(text, sessionId, epoch).catch(() => {});
      else stopSession();
      return;
    }
    if (state === 'thinking') {
      // 생각 중 탭 → 요청 취소하고 다시 듣기
      hardStop();
      noticeText = '';
      beginListening(sessionId);
    }
  }

  function setMode(next) {
    if (next !== 'ko' && next !== 'en' && next !== 'mixed') return;
    if (next === mode) return;
    if (next === 'ko' || next === 'en') lang = next; // 순수 모드는 화면 언어 = 대화 언어 (mixed는 화면 언어 유지)
    mode = next;
    saveSetting(LS_MODE, mode);
    saveSetting(LS_LANG, lang);
    if (mode === 'mixed' && !mixedRecSaved) {
      mixedRecSaved = true;
      mixedRec = lang === 'en' ? 'en' : 'ko';
      saveSetting(LS_MIX_REC, mixedRec);
    }
    stopSession();
    history = [];
    lastReply = '';
    lastAiText = '';
    lastAiEndAt = 0;
    subtitle = { who: '', text: '' };
    fixToken += 1;
    currentFix = null; // 언어 모드를 바꾸면 이전 교정 카드는 지운다
    render();
  }

  /** 한+영 모드의 듣는 언어(ko|en)를 고른다 — 듣는 중이면 그 언어로 바로 다시 듣는다 */
  function setMixedRec(next) {
    if (next !== 'ko' && next !== 'en') return;
    if (mixedRec === next) return;
    mixedRec = next;
    mixedRecSaved = true;
    saveSetting(LS_MIX_REC, mixedRec);
    render();
    if (mode === 'mixed' && state === 'listening') {
      hardStop();
      noticeText = '';
      beginListening(sessionId);
    }
  }

  function recLocale() {
    if (mode === 'mixed') return mixedRec === 'en' ? 'en-US' : 'ko-KR';
    return mode === 'ko' ? 'ko-KR' : 'en-US';
  }

  function toggleSpeed() {
    const idx = RATES.indexOf(rate);
    rate = RATES[(idx + 1) % RATES.length];
    saveSetting(LS_RATE, rate);
    render();
  }

  /* ───────────────────────── 화면 꺼짐 방지 (Wake Lock) ───────────────────────── */
  async function requestWakeLock() {
    try {
      if (!('wakeLock' in navigator)) { wakeState = 'unsupported'; return; }
      if (wakeLock && !wakeLock.released) { wakeState = 'held'; return; }
      wakeLock = await navigator.wakeLock.request('screen');
      wakeState = 'held';
      wakeLock.addEventListener('release', () => { if (state === 'idle') wakeState = 'released'; else wakeState = 'auto-released'; });
    } catch (e) {
      wakeState = 'error:' + ((e && e.name) || 'unknown');
    }
  }

  async function releaseWakeLock() {
    try { if (wakeLock) await wakeLock.release(); } catch (e) { /* noop */ }
    wakeLock = null;
    if (wakeState !== 'unsupported') wakeState = 'off';
  }

  function onVisibility() {
    if (document.visibilityState !== 'visible') return;
    if (state !== 'idle') requestWakeLock();
    // 화면이 꺼졌다 켜지면 듣기 재개 (아직 인식 중이 아닐 때만)
    if (state === 'listening' && !rec && !recRestartTimer) scheduleRecRestart(sessionId, epoch, 200);
  }

  /* ───────────────────────── 1탭 앱 설치 (PWA) ───────────────────────── */
  function beacon(event) {
    try {
      if (window.DriveBeacon && typeof window.DriveBeacon.track === 'function') window.DriveBeacon.track(event);
    } catch (e) { /* noop */ }
  }
  function isStandaloneMode() {
    try {
      return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
        (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches) ||
        navigator.standalone === true;
    } catch (e) { return false; }
  }
  function isIOS() {
    try {
      const ua = navigator.userAgent || '';
      return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    } catch (e) { return false; }
  }
  function isInAppBrowser() {
    try { return /KAKAOTALK|NAVER|DaumApps|Instagram|FBAN|FBAV|Line\/|Whale|inapp/i.test(navigator.userAgent || ''); } catch (e) { return false; }
  }
  function updateInstallBtn() {
    installBtn.hidden = !!(installed || isStandaloneMode());
  }
  function renderSheet() {
    const t = T();
    const steps = isIOS() ? t.installIos : t.installAndroid;
    sheetTitle.textContent = t.installTitle;
    sheetLead.textContent = isInAppBrowser() ? t.installInApp : t.installLead;
    sheetStep1.textContent = steps[0];
    sheetStep2.textContent = steps[1];
    sheetAddr.textContent = location.href;
    copyAddrBtn.textContent = copyState === 'ok' ? t.copied : copyState === 'fail' ? t.copyFail : t.copyAddr;
    sheetCloseBtn.textContent = t.close;
  }
  function openSheet() {
    if (sheetOpen) return;
    sheetOpen = true;
    copyState = 'idle';
    renderSheet();
    installSheet.hidden = false;
    try { sheetCloseBtn.focus({ preventScroll: true }); } catch (e) { /* noop */ }
  }
  function closeSheet() {
    if (!sheetOpen) return;
    sheetOpen = false;
    installSheet.hidden = true;
    clearTimeout(copyTimer); copyTimer = 0; copyState = 'idle';
    try { installBtn.focus({ preventScroll: true }); } catch (e) { /* noop */ }
  }
  function handleInstallClick() {
    beacon('install_click');
    if (deferredPrompt) {
      const ev = deferredPrompt;
      deferredPrompt = null;
      try {
        const choice = ev.userChoice;
        const p = ev.prompt();
        const settle = (c) => {
          if (c && c.outcome === 'accepted') {
            installed = true;
            updateInstallBtn();
          }
        };
        if (p && typeof p.then === 'function') p.then(() => choice).then(settle).catch(() => {});
        else if (choice && typeof choice.then === 'function') choice.then(settle).catch(() => {});
        return;
      } catch (e) {
        openSheet();
        return;
      }
    }
    openSheet();
  }
  async function copyTextToClipboard(text) {
    const value = String(text || '');
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch (e) { ok = false; }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.left = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, value.length);
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (e) { ok = false; }
    }
    return ok;
  }

  async function copyAddress() {
    const url = location.href;
    const ok = await copyTextToClipboard(url);
    copyState = ok ? 'ok' : 'fail';
    renderSheet();
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copyTimer = 0;
      if (sheetOpen) { copyState = 'idle'; renderSheet(); }
    }, 2000);
    return ok;
  }

  function flashShareNotice(text, ms) {
    setNotice(text);
    clearTimeout(shareNoticeTimer);
    shareNoticeTimer = setTimeout(() => {
      shareNoticeTimer = 0;
      if (noticeText === text) setNotice('');
    }, ms || 2000);
  }

  async function handleShareClick() {
    beacon('share_click');
    const t = T();
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: t.shareTitle, text: t.shareText, url: SHARE_URL });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return; // 사용자가 공유 시트를 닫음
        // 그 밖의 오류 → 복사 폴백
      }
    }
    const ok = await copyTextToClipboard(SHARE_URL);
    flashShareNotice(ok ? t.shareCopied : t.copyFail, ok ? 2000 : 2500);
  }

  /* ═══════════════════════════════════════════════════════════════════
     2026-12-26 v12 — 실시간 빨간색 교정 · 오답노트 · 내 향상 추이 ·
     구글 로그인(이름·소속) · 오늘 연습 공유 · 말문클릭 관리자 이력 연동 (₩0 · 텍스트만)
     ═══════════════════════════════════════════════════════════════════ */

  /* ── 기기 저장 ── */
  function loadLogsLocal() {
    try {
      const a = JSON.parse(localStorage.getItem(LS_LOGS) || '[]');
      return Array.isArray(a) ? a.filter((x) => x && x.lid) : [];
    } catch (e) { return []; }
  }
  function saveLogsLocal() {
    try { localStorage.setItem(LS_LOGS, JSON.stringify(logs.slice(-MAX_LOCAL_LOGS))); } catch (e) { /* noop */ }
  }
  function loadDeletedLids() {
    try {
      const a = JSON.parse(localStorage.getItem(LS_DELETED) || '[]');
      return Array.isArray(a) ? a.map(String) : [];
    } catch (e) { return []; }
  }
  function saveDeletedLids() {
    try { localStorage.setItem(LS_DELETED, JSON.stringify(deletedLids.slice(-400))); } catch (e) { /* noop */ }
  }
  function loadProfileLocal() {
    try {
      const p = JSON.parse(localStorage.getItem(LS_PROFILE) || 'null');
      return p && typeof p === 'object' ? p : null;
    } catch (e) { return null; }
  }
  function saveProfileLocal() {
    try {
      if (profile) localStorage.setItem(LS_PROFILE, JSON.stringify(profile));
      else localStorage.removeItem(LS_PROFILE);
    } catch (e) { /* noop */ }
  }
  function sortedLogs() {
    return logs.slice().sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
  }
  function wrongItems() { return logs.filter((l) => l && l.hasError); }
  function unreviewedCount() { return wrongItems().filter((l) => !l.reviewed).length; }
  function dateShort(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return '';
    const wd = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
    return Number(m[2]) + '/' + Number(m[3]) + ' (' + KST_WD_KO[wd][0] + ')';
  }

  /* ── 교정 diff (원문을 낱말 단위로: 틀린 낱말만 빨간색) ── */
  function normTok(w) {
    return String(w || '').toLowerCase().replace(/^[^0-9a-z\uac00-\ud7a3]+|[^0-9a-z\uac00-\ud7a3]+$/g, '');
  }
  /** 원문 → 교정문 낱말 비교(LCS). {text, err} 조각 배열을 돌려주고, 조각을 이어 붙이면 원문 그대로다. 차이가 없으면 null */
  function diffOriginal(original, corrected) {
    const orig = String(original || '').trim();
    const corr = String(corrected || '').trim();
    if (!orig) return null;
    const chunks = orig.match(/\S+\s*/g) || [];
    const a = chunks.map((c) => normTok(c.trim()));
    const b = (corr.match(/\S+/g) || []).map(normTok);
    const n = a.length;
    const m = b.length;
    if (!n) return null;
    const dp = [];
    for (let i = 0; i <= n; i += 1) dp.push(new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        dp[i][j] = (a[i] && a[i] === b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const keep = new Array(n).fill(false);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] && a[i] === b[j]) { keep[i] = true; i += 1; j += 1; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) i += 1;
      else j += 1;
    }
    const err = a.map((w, k) => !!w && !keep[k]);
    const keptCount = keep.filter(Boolean).length;
    if (m > keptCount) { // 교정문에 끼워 넣은 말이 있으면 그 자리 앞 낱말을 표시
      let cj = 0;
      let lastKept = -1;
      for (let k = 0; k < n; k += 1) {
        if (!keep[k]) continue;
        let pos = cj;
        while (pos < m && !(a[k] && a[k] === b[pos])) pos += 1;
        if (pos > cj) {
          // 바로 이웃한 맞는 낱말 사이에만 끼워 넣음 → 앞 낱말을 표시. 이미 틀린 낱말이 사이에 있으면 그 낱말이 표시된다.
          if (lastKept === k - 1) {
            if (lastKept >= 0) err[lastKept] = true;
            else err[k] = true;
          }
        }
        cj = pos + 1;
        lastKept = k;
      }
      if (cj < m && lastKept === n - 1) err[lastKept] = true;
    }
    if (!err.some(Boolean)) return null;
    const raw = [];
    let buf = '';
    let bufErr = null;
    for (let k = 0; k < n; k += 1) {
      if (bufErr === null) bufErr = err[k];
      if (err[k] === bufErr) buf += chunks[k];
      else { raw.push({ text: buf, err: bufErr }); buf = chunks[k]; bufErr = err[k]; }
    }
    if (buf) raw.push({ text: buf, err: bufErr });
    const out = [];
    raw.forEach((p) => {
      if (!p.err) { out.push(p); return; }
      const mm = p.text.match(/^(.*?)(\s+)$/); // 빨간 밑줄은 낱말에만, 끝 공백은 빼고
      if (mm) {
        if (mm[1]) out.push({ text: mm[1], err: true });
        out.push({ text: mm[2], err: false });
      } else out.push(p);
    });
    return out;
  }
  /** 빨간 조각 앞뒤 공백은 빨간 밑줄 밖으로 뺀다 */
  function tidyDiffParts(parts) {
    const out = [];
    (parts || []).forEach((p) => {
      if (!p.err) { out.push(p); return; }
      const m = p.text.match(/^(\s*)([\s\S]*?)(\s*)$/);
      if (m[1]) out.push({ text: m[1], err: false });
      if (m[2]) out.push({ text: m[2], err: true });
      if (m[3]) out.push({ text: m[3], err: false });
    });
    const merged = [];
    out.forEach((p) => {
      if (!p.text) return;
      const last = merged[merged.length - 1];
      if (last && last.err === p.err) last.text += p.text;
      else merged.push({ text: p.text, err: p.err });
    });
    return merged;
  }
  function validDiffParts(parts, orig) {
    if (!Array.isArray(parts) || !parts.length) return null;
    let s = '';
    const clean = [];
    for (let k = 0; k < parts.length; k += 1) {
      const p = parts[k];
      if (!p || typeof p.text !== 'string' || !p.text) return null;
      const er = !!(p.err || p.error || p.isError || p.wrong);
      s += p.text;
      clean.push({ text: p.text.slice(0, 200), err: er });
    }
    if (s.trim() !== String(orig || '').trim()) return null;
    if (!clean.some((p) => p.err)) return null;
    return tidyDiffParts(clean);
  }
  function cleanFixLine(v, max) {
    let s = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/[*_`#]+/g, '').replace(/\s+/g, ' ').trim();
    s = s.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
    if (s.length > max) s = s.slice(0, max).trim();
    return s;
  }
  function parseAnyJson(text) {
    const s = String(text || '').trim();
    if (!s) return null;
    const body = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    const a = body.indexOf('{');
    const b = body.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    const sub = body.slice(a, b + 1);
    try { return JSON.parse(sub); } catch (e) { /* repair */ }
    try {
      const fixed = sub.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(fixed);
    } catch (e2) { return null; }
  }
  function fixSentenceKey(s) {
    return String(s || '').toLowerCase().replace(/[^0-9a-z\uac00-\ud7a3]+/g, '');
  }
  /** LLM(또는 규칙) 교정 결과를 화면·저장에 바로 쓸 수 있는 모양으로 정리 */
  function normalizeFix(obj, original, source) {
    const orig = String(original || '').trim();
    let corrected = cleanFixLine(obj && (obj.corrected || obj.fix || obj.natural || obj.revised), 400) || orig;
    let tip = cleanFixLine(obj && (obj.tip || obj.tipKo || obj.tip_ko || obj.why || obj.explanation), 90);
    let hasError = !!(obj && (obj.hasError === true || obj.hasError === 'true' || obj.has_error === true));
    const same = fixSentenceKey(corrected) === fixSentenceKey(orig);
    if (same) { corrected = orig; hasError = false; } else hasError = true;
    let diffParts = [{ text: orig, err: false }];
    if (hasError) {
      diffParts = validDiffParts(obj && obj.diffParts, orig) || diffOriginal(orig, corrected) || [{ text: orig, err: false }];
      if (!diffParts.some((p) => p.err)) hasError = false;
    }
    if (!hasError) {
      corrected = orig;
      diffParts = [{ text: orig, err: false }];
      if (!tip) tip = '완벽해요! 자연스러워요.';
    } else if (!tip) {
      tip = '빨간 부분만 고치면 자연스러워요!';
    }
    return { hasError, corrected, diffParts, tip, source: source || 'llm' };
  }

  /* ── 무료 /api/tutor 교정 검사 (tier: free, JSON {hasError, corrected, diffParts, tip}) ── */
  const CHECK_PROMPT = [
    'You are a kind, accurate grammar checker for a Korean learner who SPEAKS Korean or English by voice.',
    'The learner sentence is in the user message. It came from speech recognition, so ignore tiny recognition artifacts and filler words like um/uh/어/음.',
    'Return ONLY one JSON object — no markdown, no code fence, no extra text:',
    '{"hasError": true or false, "corrected": "the natural corrected sentence", "diffParts": [{"text": "original piece", "err": true or false}], "tip": "one short tip"}',
    'Rules:',
    '- diffParts MUST rebuild the ORIGINAL learner sentence exactly when joined (same words, same order, same punctuation; do NOT fix anything in diffParts). Split it into consecutive pieces; mark "err": true ONLY on the wrong words. Everything else false.',
    '- If nothing is wrong (or it is fine casual spoken speech), set hasError false, corrected = the original sentence, and every err false.',
    "- corrected: fix only what is wrong, keep the learner's meaning, keep it short (about the same length). Use natural everyday spoken style (Korean 해요체 / casual English).",
    '- tip: ONE very short Korean sentence (easy Korean, about 20 syllables) saying why, e.g. "어제 일이니까 go → went" or "장소에는 \'에\'를 붙여요". If no error, a short praise like "완벽해요!".',
    'Return JSON only.',
  ].join('\n');
  function buildCheckPrompt(m) {
    if (m === 'en') return CHECK_PROMPT + '\nThe learner sentence is ENGLISH. Check English grammar, tense, articles, prepositions and word order.';
    if (m === 'ko') return CHECK_PROMPT + '\nThe learner sentence is KOREAN. Check Korean particles (조사), verb endings (어미), tense and honorific style (해요체).';
    return CHECK_PROMPT + '\nThe learner sentence may be KOREAN, ENGLISH, or a MIX of both (e.g. "오늘 meeting이 있어요"). Check whichever language is wrong. Keep the parts that are right in their language.';
  }
  async function fetchGrammarCheck(text, m) {
    if (typeof fetch !== 'function') return null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, 12000);
    try {
      const res = await fetch(TUTOR_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        signal: ctrl ? ctrl.signal : undefined,
        body: JSON.stringify({
          site: m === 'en' ? 'younggo' : 'malmun',
          tier: 'free',
          lang: m === 'en' ? 'en' : 'ko',
          outputMode: 'raw',
          maxTokens: 360,
          temperature: 0.1,
          systemPrompt: buildCheckPrompt(m),
          messages: [{ role: 'user', content: String(text || '').slice(0, 500) }],
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || data.ok === false) return null;
      let obj = data.data;
      if (!obj || typeof obj !== 'object' || typeof obj.corrected !== 'string') obj = parseAnyJson(data.reply || '');
      if (!obj || typeof obj !== 'object' || typeof obj.corrected !== 'string') return null;
      return obj;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ── 규칙 기반 폴백 (LLM 오류·429·오프라인에서도 안전) ── */
  const EN_PAST = { go: 'went', eat: 'ate', see: 'saw', have: 'had', do: 'did', make: 'made', take: 'took', get: 'got', come: 'came', run: 'ran', write: 'wrote', play: 'played', study: 'studied', watch: 'watched', meet: 'met', buy: 'bought', drink: 'drank', sleep: 'slept', work: 'worked', live: 'lived', talk: 'talked', is: 'was', are: 'were', am: 'was' };
  const EN_PAST_BASE = { went: 'go', ate: 'eat', saw: 'see', had: 'have', did: 'do', made: 'make', took: 'take', got: 'get', came: 'come', ran: 'run', wrote: 'write', played: 'play', studied: 'study', watched: 'watch', met: 'meet', bought: 'buy', drank: 'drink', slept: 'sleep', worked: 'work', lived: 'live', talked: 'talk' };
  const EN_3RD = { go: 'goes', want: 'wants', like: 'likes', have: 'has', do: 'does', make: 'makes', eat: 'eats', play: 'plays', come: 'comes', live: 'lives', need: 'needs', think: 'thinks', know: 'knows', take: 'takes', get: 'gets', watch: 'watches', study: 'studies', say: 'says', work: 'works' };
  const KO_PAST = { 가요: '갔어요', 와요: '왔어요', 먹어요: '먹었어요', 봐요: '봤어요', 해요: '했어요', 사요: '샀어요', 마셔요: '마셨어요', 만나요: '만났어요', 자요: '잤어요', 일해요: '일했어요', 배워요: '배웠어요', 읽어요: '읽었어요', 써요: '썼어요', 들어요: '들었어요', 놀아요: '놀았어요', 걸어요: '걸었어요', 타요: '탔어요', 물어봐요: '물어봤어요', 시켜요: '시켰어요', 골라요: '골랐어요', 있어요: '있었어요', 없어요: '없었어요', 좋아해요: '좋아했어요', 싫어해요: '싫어했어요', 시작해요: '시작했어요', 끝나요: '끝났어요' };

  function hasBatchim(word) {
    const ch = String(word || '').slice(-1);
    const code = ch ? ch.charCodeAt(0) : 0;
    if (code >= 0xAC00 && code <= 0xD7A3) return (code - 0xAC00) % 28 !== 0;
    return false;
  }
  function ruleCheckEn(s, tips) {
    let out = s;
    const past = /\b(yesterday|last\s+(night|week|month|year|weekend)|ago)\b/i.test(out);
    out = out.replace(/\bI\s+am\s+agree\b/gi, () => { tips.push("'agree'는 동사라서 'I agree'라고 해요."); return 'I agree'; });
    out = out.replace(/\b(didn't|didnt|did\s+not)\s+([a-z]+)\b/gi, (mm, a, b) => {
      const base = EN_PAST_BASE[String(b).toLowerCase()];
      if (!base) return mm;
      tips.push("didn't 뒤에는 동사원형을 써요.");
      return a + ' ' + base;
    });
    out = out.replace(/\b(He|She|It)\s+don't\b/gi, (mm, subj) => { tips.push("He/She/It 뒤에는 doesn't를 써요."); return subj + " doesn't"; });
    out = out.replace(/\b(He|She|It)\s+are\b/gi, (mm, subj) => { tips.push("He/She/It 뒤에는 is를 써요."); return subj + ' is'; });
    out = out.replace(/\bI\s+are\b/g, () => { tips.push("'I am' 또는 'I was'를 써요."); return 'I am'; });
    out = out.replace(/\bYou\s+was\b/gi, (mm, subj) => { tips.push("'You were'가 맞아요."); return subj + ' were'; });
    out = out.replace(/\b(We|They)\s+was\b/gi, (mm, subj) => { tips.push("'was' → 'were'로 써요."); return subj + ' were'; });
    out = out.replace(/\b(He|She|It|I|You|We|They)\s+([a-z]+)\b/g, (mm, subj, verb) => {
      const v = String(verb).toLowerCase();
      if (past) {
        if (EN_PAST[v] && EN_PAST[v] !== v && !/ed$/.test(v)) {
          tips.push('어제(과거) 일이니까 동사를 과거형으로 말해요. 예: go → went');
          return subj + ' ' + EN_PAST[v];
        }
        return mm;
      }
      if (/^(He|She|It)$/.test(subj) && EN_3RD[v]) {
        tips.push('He/She/It 뒤에는 동사에 -s를 붙여요. 예: go → goes');
        return subj + ' ' + EN_3RD[v];
      }
      return mm;
    });
    out = out.replace(/\ba\s+(apple|orange|egg|hour|umbrella|idea|animal|office|email|example|answer|old)\b/gi, (mm, w, off, all) => {
      tips.push("모음 소리 앞에는 'an'을 써요. 예: an apple");
      return (all[off] === 'A' ? 'An ' : 'an ') + w;
    });
    return out;
  }
  function ruleCheckKo(s, tips) {
    let out = s;
    // ① 장소 + 를/을 + 이동 동사 → 에
    out = out.replace(/([\uac00-\ud7a3]+)(를|을)(\s*)(가요|가|갔어요|갈게요|갈 거예요|갈게|와요|와|왔어요|올게요|다녀요|다녀왔어요|떠나요|도착해요|도착했어요)(?=[\s.,!?~]|$)/g, (mm, w, p, sp, v) => {
      tips.push("장소에는 '에'를 붙여요. 예: 학교에 가요");
      return w + '에' + sp + v;
    });
    // ② 를/을 받침
    out = out.replace(/([\uac00-\ud7a3]{1,10})(를|을)(?=[\s.,!?~]|$)/g, (mm, w, p) => {
      const correct = hasBatchim(w) ? '을' : '를';
      if (p === correct) return mm;
      tips.push("앞말에 받침이 있으면 '을', 없으면 '를'을 써요.");
      return w + correct;
    });
    // ③ 이예요 → 이에요
    if (/이예요/.test(out)) {
      out = out.replace(/이예요/g, '이에요');
      tips.push("'이에요'가 맞아요.");
    }
    // ④ 되요 → 돼요 · 할께요 → 할게요 · 몇일 → 며칠
    out = out.replace(/되요/g, '돼요');
    out = out.replace(/께요/g, '게요');
    out = out.replace(/몇일/g, '며칠');
    // ⑤ 어제·지난주 같은 과거 표현 + 현재형 → 과거형
    if (/(어제|어젯밤|지난\s?주|지난\s?달|지난해|아까|엊그제)/.test(out)) {
      out = out.replace(/(먹어요|가요|와요|봐요|해요|사요|마셔요|만나요|자요|일해요|배워요|읽어요|써요|들어요|놀아요|걸어요|타요|물어봐요|시켜요|골라요|있어요|없어요|좋아해요|싫어해요|시작해요|끝나요)/g, (v) => {
        const pw = KO_PAST[v];
        if (!pw) return v;
        tips.push('어제 일이니까 과거형으로 말해요. 예: 가요 → 갔어요');
        return pw;
      });
    }
    return out;
  }
  function ruleCheck(text, m) {
    const orig = String(text || '').trim();
    const md = (m === 'en' || m === 'ko' || m === 'mixed') ? m : mode;
    if (!orig) return null;
    const hasKo = HANGUL_RE.test(orig);
    const hasEn = LATIN_RE.test(orig);
    const tips = [];
    let cur = orig;
    if (md === 'en' || (md === 'mixed' && hasEn && !hasKo)) cur = ruleCheckEn(cur, tips);
    if (md === 'ko' || (md === 'mixed' && hasKo)) cur = ruleCheckKo(cur, tips);
    if (cur !== orig) {
      const diff = diffOriginal(orig, cur) || [{ text: orig, err: false }];
      return { hasError: true, corrected: cur, diffParts: diff, tip: tips[0] || '표시한 부분만 고치면 자연스러워요!', source: 'rule' };
    }
    return { hasError: false, corrected: orig, diffParts: [{ text: orig, err: false }], tip: '기본 점검에서는 틀린 곳이 없어요.', source: 'rule' };
  }
  /** 말한 문장 1개 검사: 무료 LLM → 실패하면 규칙 기반 폴백 */
  async function checkSpeech(text, m) {
    const said = String(text || '').trim();
    if (!said) return null;
    const md = (m === 'en' || m === 'ko' || m === 'mixed') ? m : mode;
    let obj = null;
    try { obj = await fetchGrammarCheck(said, md); } catch (e) { obj = null; }
    if (obj) {
      const fix = normalizeFix(obj, said, 'llm');
      if (!fix.hasError && fix.tip === '완벽해요! 자연스러워요.') fix.tip = '완벽해요! 자연스러워요.';
      return fix;
    }
    return ruleCheck(said, md);
  }

  /* ── 교정 카드 렌더 ── */
  function renderFixCard() {
    const t = T();
    const f = currentFix;
    if (!f) {
      fixCard.hidden = true;
      document.body.dataset.fix = '0';
      return;
    }
    fixCard.hidden = false;
    fixCard.dataset.ok = f.hasError ? '0' : '1';
    document.body.dataset.fix = f.hasError ? '1' : '2';
    fixTopOrig.hidden = !f.hasError;
    fixOrig.hidden = !f.hasError;
    fixMode.hidden = !f.hasError;
    fixOrigK.textContent = t.fixOrigK;
    fixGoodK.textContent = f.hasError ? t.fixGoodK : t.fixGoodOk;
    fixMode.textContent = f.mode === 'en' ? 'EN' : f.mode === 'ko' ? 'KO' : (t.mixBtn === '한+영' ? '한+영' : 'KO+EN');
    fixOrig.textContent = '';
    const parts = (Array.isArray(f.diffParts) && f.diffParts.length) ? f.diffParts : [{ text: f.original, err: false }];
    parts.forEach((p) => {
      const sp = document.createElement('span');
      sp.textContent = p.text;
      if (p.err) sp.className = 'err';
      fixOrig.appendChild(sp);
    });
    fixGood.textContent = f.corrected;
    fixTip.textContent = f.tip || '';
    fixTip.hidden = !f.tip;
    fixListenBtn.textContent = t.listen;
    fixListenBtn.setAttribute('aria-label', t.listenAria);
  }
  function clearFixCard() {
    currentFix = null;
    renderFixCard();
  }

  /* ── 교정 결과 저장(기기 → 로그인했으면 Firestore에도 텍스트만) ── */
  function applyFix(original, fix, m) {
    const ts = Date.now();
    const lid = 'l' + ts.toString(36) + Math.random().toString(36).slice(2, 7);
    const item = {
      lid,
      ts,
      date: kstNow(ts, 0).iso,
      mode: m,
      original: String(original || '').trim(),
      corrected: fix.corrected,
      diffParts: fix.diffParts,
      hasError: !!fix.hasError,
      tip: fix.tip || '',
      source: fix.source || 'llm',
      reviewed: false,
      synced: false,
    };
    logs.push(item);
    if (logs.length > MAX_LOCAL_LOGS) logs = logs.slice(-MAX_LOCAL_LOGS);
    saveLogsLocal();
    currentFix = item;
    renderFixCard();
    renderTools();
    if (profile && profile.uid) syncOneLog(item);
    return item;
  }

  /* ── 교정문 듣기 (한 탭) ── */
  async function playFixListen() {
    const f = currentFix;
    if (!f) return;
    const clean = cleanForSpeech(f.corrected);
    if (!clean) return;
    const sid = sessionId;
    let resume = false;
    if (state !== 'idle') {
      resume = true;
      hardStop();
    }
    const ep = epoch;
    setNotice('');
    let r = 'failed';
    if (typeof navigator === 'undefined' || navigator.onLine !== false) r = await neuralSpeak(clean);
    if (r === 'cancelled') return;
    if (r !== 'ok') {
      const fbRes = await browserSpeak(clean);
      if (fbRes === 'cancelled') return;
    }
    if (ep !== epoch) return;
    lastAiText = clean;
    lastAiEndAt = Date.now();
    if (resume && sid === sessionId) {
      await sleep(ECHO_GAP_MS);
      if (sid === sessionId && ep === epoch) beginListening(sid);
    }
  }

  /* ── Firestore 동기화 (korean-click-flow 프로젝트 · 텍스트만 · 무료) ── */
  async function syncOneLog(item) {
    if (!fb || !profile || !profile.uid || !item) return false;
    if (item.synced) return true;
    try {
      const id = await fb.addLog(profile.uid, item);
      item.synced = true;
      item._id = id || '';
      saveLogsLocal();
      return true;
    } catch (e) {
      item.synced = false;
      return false;
    }
  }
  function mergeRemoteLogs(remote) {
    const tomb = new Set(deletedLids);
    const byLid = new Map(logs.map((l) => [l.lid, l]));
    (remote || []).forEach((r) => {
      const lid = String(r.lid || r._id || '');
      if (!lid || tomb.has(lid)) return;
      const local = byLid.get(lid);
      if (local) { local.synced = true; local._id = r._id || local._id || ''; return; }
      const item = {
        lid,
        ts: Number(r.ts) || 0,
        date: r.date || '',
        mode: r.mode || 'ko',
        original: r.original || '',
        corrected: r.corrected || '',
        diffParts: Array.isArray(r.diffParts) ? r.diffParts : [],
        hasError: !!r.hasError,
        tip: r.tip || '',
        source: r.source || 'llm',
        reviewed: false,
        synced: true,
        _id: r._id || '',
      };
      logs.push(item);
      byLid.set(lid, item);
    });
    logs.sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
    if (logs.length > MAX_LOCAL_LOGS) logs = logs.slice(-MAX_LOCAL_LOGS);
    saveLogsLocal();
  }
  async function pullAndFlush(uid) {
    if (!fb || !uid) return;
    try {
      const remote = await fb.loadLogs(uid, REMOTE_LOG_LIMIT);
      mergeRemoteLogs(remote);
    } catch (e) { /* 읽기 실패 — 기기 기록만으로 계속 */ }
    const pending = logs.filter((l) => !l.synced);
    for (let i = 0; i < pending.length && i < 120; i += 1) {
      const ok = await syncOneLog(pending[i]);
      if (!ok) break;
    }
    renderTools();
    if (wrongOpen) renderWrongSheet();
    if (profileOpen) renderProfileSheet();
  }
  function initFirebase() {
    try {
      fb = (window.KoEnFBRaw && window.KoEnFBRaw.KoEnFB) || null;
      if (!fb || typeof fb.init !== 'function') { fb = null; fbStatus = 'off'; return; }
      fb.init(FB_CONFIG);
      fbStatus = 'ready';
      try { fb.settleRedirect(); } catch (e) { /* noop */ }
      fb.onAuth((u) => { handleAuthUser(u).catch(() => {}); });
    } catch (e) {
      fb = null;
      fbStatus = 'off';
    }
  }
  async function handleAuthUser(u) {
    googleLoggingIn = false;
    authUser = u || null;
    if (!u) {
      if (profile && profile.uid) { profile = Object.assign({}, profile, { uid: '' }); saveProfileLocal(); }
      profileStep = 'login';
      renderTools();
      if (profileOpen) renderProfileSheet();
      return;
    }
    pendingEmail = u.email || '';
    if (!fb) return;
    let remote = null;
    let remoteOk = false;
    try { remote = await fb.getUser(u.uid); remoteOk = true; } catch (e) { remoteOk = false; }
    if (remote && remote.name) {
      profile = { uid: u.uid, email: u.email || remote.email || '', name: remote.name, org: remote.org || '개인' };
      saveProfileLocal();
      profileStep = 'done';
      await pullAndFlush(u.uid);
    } else if (profile && profile.name && (!profile.email || profile.email === u.email)) {
      profile = Object.assign({}, profile, { uid: u.uid, email: u.email || profile.email });
      saveProfileLocal();
      try { await fb.saveProfile(u.uid, { name: profile.name, org: profile.org || '개인', email: profile.email, createdAt: true }); } catch (e) { /* noop */ }
      profileStep = 'done';
      await pullAndFlush(u.uid);
    } else if (!remoteOk && profile && profile.name) {
      profile.uid = u.uid;
      saveProfileLocal();
      profileStep = 'done';
    } else {
      profile = null;
      saveProfileLocal();
      profileStep = 'form';
      orgChoice = '';
      if (!profileOpen) openProfileSheet();
    }
    renderTools();
    if (profileOpen) renderProfileSheet();
    if (wrongOpen) renderWrongSheet();
  }

  /* ── 상단 도구줄 ── */
  function renderTools() {
    const t = T();
    const signed = !!(profile && profile.name && profile.uid);
    loginLbl.textContent = signed ? profile.name : t.loginBtn;
    loginBtn.classList.toggle('signed', signed);
    loginBtn.setAttribute('aria-label', signed ? (t.loginAria + ' — ' + profile.name + ' / ' + (profile.org || '')) : t.loginAria);
    wrongLbl.textContent = t.wrongBtn;
    wrongBtn.setAttribute('aria-label', t.wrongAria + ' (' + wrongItems().length + ')');
    const n = unreviewedCount();
    wrongBadge.hidden = n <= 0;
    wrongBadge.textContent = n > 99 ? '99+' : String(n);
    todayShareLbl.textContent = t.todayShare;
    todayShareBtn.setAttribute('aria-label', t.todayShareAria);
  }

  /* ── 로그인(이름·소속) 시트 ── */
  function setProfileMsg(msg) {
    profileMsg = msg || '';
    profNote.textContent = profileMsg || T().profNote;
    profNote.classList.toggle('err', !!profileMsg);
  }
  function openProfileSheet() {
    profileMsg = '';
    if (!profileStep || profileStep === 'login' || profileStep === 'done' || profileStep === 'form') {
      profileStep = (profile && profile.name && profile.uid) ? 'done' : (authUser ? 'form' : 'login');
    }
    profileOpen = true;
    profileSheet.hidden = false;
    renderProfileSheet();
    try { profileCloseBtn.focus({ preventScroll: true }); } catch (e) { /* noop */ }
  }
  function closeProfileSheet() {
    if (!profileOpen) return;
    profileOpen = false;
    profileSheet.hidden = true;
  }
  function renderProfileSheet() {
    const t = T();
    profileTitle.textContent = t.profileTitle;
    profileLead.textContent = t.profileLead;
    googleLoginLbl.textContent = googleLoggingIn ? t.googleWait : t.googleLogin;
    googleLoginBtn.disabled = !!googleLoggingIn;
    setProfileMsg(profileMsg);
    if (!profileMsg && profileStep === 'login' && profile && profile.name) {
      // 로그아웃 상태 — 이 기기의 기록(이름·소속)이 남아 있다는 것을 알려 준다
      profNote.textContent = lang === 'en'
        ? ('Saved on this device: ' + profile.name + ' · ' + (profile.org || '') + ' — sign in to save to the MalmunClick admin page.')
        : ('이 기기의 기록: ' + profile.name + ' · ' + (profile.org || '') + ' — 구글 로그인하면 말문클릭 관리자에 저장돼요.');
    }
    profileStepLogin.hidden = profileStep !== 'login';
    profileForm.hidden = profileStep !== 'form';
    profileStepDone.hidden = profileStep !== 'done';
    if (profileStep === 'form') {
      profileEmail.textContent = (authUser && authUser.email) || pendingEmail || '';
      orgChips.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', orgChoice === c.dataset.org ? 'true' : 'false'));
      profileOrgCustom.hidden = orgChoice !== '__custom';
    }
    if (profileStep === 'done') {
      const p = profile || {};
      profileWho.textContent = (p.org || '') + ' · ' + (p.name || '') + (p.email ? ' · ' + p.email : '');
      const st = computeTrend(sortedLogs());
      profileStats.textContent = t.gTotal + ' ' + st.total + ' · ' + t.gToday + ' ' + st.today + ' · ' + t.gRate + ' ' + st.rate + '%' + (p.uid ? ' · ☁️ ' + (lang === 'en' ? 'Saved to server' : '서버에 저장됨') : ' · ' + (lang === 'en' ? 'Saved on this device' : '이 기기에만 저장'));
    }
  }
  async function handleGoogleLogin() {
    if (googleLoggingIn) return;
    if (!fb) { setProfileMsg(T().fbUnavailable); return; }
    googleLoggingIn = true;
    setProfileMsg('');
    renderProfileSheet();
    try {
      const r = await fb.signInGoogle();
      if (r && r.redirect) return;
      // onAuthStateChanged 가 handleAuthUser 를 부른다
    } catch (e) {
      googleLoggingIn = false;
      const code = (e && e.code) || '';
      renderProfileSheet();
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') setProfileMsg(T().loginFail);
    }
  }
  async function submitProfileForm(ev) {
    if (ev) ev.preventDefault();
    const name = String(profileName.value || '').trim();
    let org = (orgChoice && orgChoice !== '__custom') ? orgChoice : String(profileOrgCustom.value || '').trim();
    if (!name) { setProfileMsg(T().profileNeedName); try { profileName.focus(); } catch (e) { /* noop */ } return; }
    if (!org) { setProfileMsg(T().profileNeedOrg); if (orgChoice === '__custom') { try { profileOrgCustom.focus(); } catch (e) { /* noop */ } } return; }
    if (org.length > 24) org = org.slice(0, 24);
    const email = (authUser && authUser.email) || pendingEmail || '';
    profile = { uid: (authUser && authUser.uid) || '', email, name: name.slice(0, 20), org };
    saveProfileLocal();
    profileStep = 'done';
    setProfileMsg('');
    renderTools();
    if (fb && profile.uid) {
      try { await fb.saveProfile(profile.uid, { name: profile.name, org: profile.org, email, createdAt: true }); } catch (e) { flashShareNotice(T().savedLocalOnly, 3000); }
      pullAndFlush(profile.uid).catch(() => {});
    }
    closeProfileSheet();
    flashShareNotice(T().welcomeNotice.replace('{name}', profile.name), 2600);
  }
  async function handleProfileLogout() {
    try { if (fb) await fb.signOutNow(); } catch (e) { /* noop */ }
    authUser = null;
    if (profile) { profile = Object.assign({}, profile, { uid: '' }); saveProfileLocal(); }
    profileStep = 'login';
    renderTools();
    renderProfileSheet();
    flashShareNotice(T().logoutDone, 2600);
  }

  /* ── 향상 추이 (전체 기록의 이전 절반 vs 최근 절반 오답률) ── */
  function computeTrend(list) {
    const arr = Array.isArray(list) ? list : [];
    const total = arr.length;
    const todayIso = kstNow(Date.now(), 0).iso;
    const today = arr.filter((l) => l.date === todayIso).length;
    const errors = arr.filter((l) => l.hasError).length;
    const rate = total ? Math.round((errors / total) * 100) : 0;
    let prev = null;
    let recent = null;
    let delta = null;
    let trend = 'same';
    if (total >= 4) {
      const half = Math.floor(total / 2);
      const a = arr.slice(0, half);
      const b = arr.slice(total - half);
      prev = Math.round((a.filter((l) => l.hasError).length / a.length) * 100);
      recent = Math.round((b.filter((l) => l.hasError).length / b.length) * 100);
      delta = recent - prev;
      trend = delta <= -5 ? 'better' : delta >= 5 ? 'worse' : 'same';
    }
    return { total, today, errors, rate, prev, recent, delta, trend };
  }

  /* ── 오답노트 시트 ── */
  function openWrongSheet() {
    wrongOpen = true;
    wrongSheet.hidden = false;
    renderWrongSheet();
    try { wrongCloseBtn.focus({ preventScroll: true }); } catch (e) { /* noop */ }
  }
  function closeWrongSheet() {
    if (!wrongOpen) return;
    wrongOpen = false;
    wrongSheet.hidden = true;
  }
  function toggleReviewed(lid) {
    const it = logs.find((l) => l.lid === lid);
    if (!it) return;
    it.reviewed = !it.reviewed;
    saveLogsLocal();
    renderTools();
    renderWrongSheet();
  }
  function deleteLog(lid) {
    logs = logs.filter((l) => l.lid !== lid);
    if (deletedLids.indexOf(lid) === -1) deletedLids.push(lid);
    saveDeletedLids();
    saveLogsLocal();
    renderTools();
    renderWrongSheet();
  }
  function buildWrongItem(it) {
    const t = T();
    const el = document.createElement('div');
    el.className = 'witem' + (it.reviewed ? ' done' : '');
    el.dataset.lid = it.lid;
    const meta = document.createElement('div');
    meta.className = 'wmeta';
    const d = document.createElement('span');
    d.textContent = dateShort(it.date || kstNow(it.ts || Date.now(), 0).iso);
    const m = document.createElement('span');
    m.className = 'wmode';
    m.textContent = it.mode === 'en' ? 'EN' : it.mode === 'ko' ? 'KO' : (lang === 'en' ? 'KO+EN' : '한+영');
    const chk = document.createElement('button');
    chk.type = 'button';
    chk.className = 'wcheck';
    chk.setAttribute('aria-pressed', it.reviewed ? 'true' : 'false');
    chk.textContent = (it.reviewed ? '✓ ' : '') + t.reviewDone;
    chk.addEventListener('click', () => toggleReviewed(it.lid));
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'wdel';
    del.textContent = '🗑';
    del.setAttribute('aria-label', t.deleteAria);
    del.addEventListener('click', () => deleteLog(it.lid));
    meta.appendChild(d);
    meta.appendChild(m);
    meta.appendChild(chk);
    meta.appendChild(del);
    const orig = document.createElement('div');
    orig.className = 'worig';
    const parts = (Array.isArray(it.diffParts) && it.diffParts.length) ? it.diffParts : (diffOriginal(it.original, it.corrected) || [{ text: it.original, err: false }]);
    parts.forEach((p) => {
      const sp = document.createElement('span');
      sp.textContent = p.text;
      if (p.err) sp.className = 'err';
      orig.appendChild(sp);
    });
    const good = document.createElement('div');
    good.className = 'wgood';
    good.textContent = it.corrected;
    el.appendChild(meta);
    el.appendChild(orig);
    el.appendChild(good);
    if (it.tip) {
      const tip = document.createElement('div');
      tip.className = 'wtip';
      tip.textContent = '💡 ' + it.tip;
      el.appendChild(tip);
    }
    return el;
  }
  function renderWrongSheet() {
    const t = T();
    const arr = sortedLogs();
    const st = computeTrend(arr);
    wrongTitle.textContent = t.wrongTitle;
    growthTitle.textContent = t.growthTitle;
    gTotal.textContent = String(st.total);
    gToday.textContent = String(st.today);
    gRate.textContent = st.rate + '%';
    gTotalLbl.textContent = t.gTotal;
    gTodayLbl.textContent = t.gToday;
    gRateLbl.textContent = t.gRate;
    gTrend.classList.remove('better', 'worse', 'same');
    if (st.prev === null) {
      gTrend.textContent = '→ ' + t.treSame;
      gTrend.classList.add('same');
      gTrendSub.textContent = t.gNoData;
    } else {
      gTrend.textContent = (st.trend === 'better' ? '↓ ' : st.trend === 'worse' ? '↑ ' : '→ ') + (st.trend === 'better' ? t.treBetter : st.trend === 'worse' ? t.treWorse : t.treSame);
      gTrend.classList.add(st.trend);
      gTrendSub.textContent = t.prevRecent.replace('{a}', st.prev).replace('{b}', st.recent);
    }
    wrongList.textContent = '';
    const items = arr.filter((l) => l.hasError).reverse();
    if (!items.length) {
      const em = document.createElement('div');
      em.className = 'wempty';
      em.textContent = t.wrongEmpty;
      wrongList.appendChild(em);
    } else {
      items.forEach((it) => wrongList.appendChild(buildWrongItem(it)));
    }
    if (shareText) {
      sharePreview.hidden = false;
      sharePreview.textContent = shareText;
    } else {
      sharePreview.hidden = true;
      sharePreview.textContent = '';
    }
    wrongShareBtn.textContent = t.shareBtn;
    wrongDoneBtn.textContent = t.closeBtn;
  }

  /* ── 오늘 연습 공유(복사) ── */
  function buildTodayShareText() {
    const now = kstNow(Date.now(), 0);
    const todayLogs = logs.filter((l) => l.date === now.iso);
    const errs = todayLogs.filter((l) => l.hasError);
    const name = (profile && profile.name) || (lang === 'en' ? '(no name)' : '이름 없음');
    const org = (profile && profile.org) || (lang === 'en' ? '(no group)' : '소속 없음');
    const lines = [];
    lines.push(lang === 'en' ? '🎙️ KO·EN Speak — today’s practice' : '🎙️ 한영 입트임 · 오늘 연습 기록');
    lines.push((lang === 'en' ? 'Name: ' : '이름: ') + name + ' / ' + (lang === 'en' ? 'Group: ' : '소속: ') + org);
    lines.push((lang === 'en' ? 'Date: ' : '날짜: ') + now.iso + ' (' + KST_WD_KO[now.wd] + ')');
    lines.push(lang === 'en' ? ('Practiced: ' + todayLogs.length + ' · Mistakes: ' + errs.length) : ('오늘 연습: ' + todayLogs.length + '회 · 오답: ' + errs.length + '개'));
    if (errs.length) {
      lines.push('');
      lines.push(lang === 'en' ? ('✏️ Today’s corrections (' + Math.min(errs.length, MAX_SHARE_FIXES) + ')') : ('✏️ 오늘의 교정 (' + Math.min(errs.length, MAX_SHARE_FIXES) + '개)'));
      errs.slice(-MAX_SHARE_FIXES).forEach((it, i) => {
        lines.push((i + 1) + '. ' + it.original);
        lines.push('   → ' + it.corrected);
        if (it.tip) lines.push('   💡 ' + it.tip);
      });
    } else if (todayLogs.length) {
      lines.push('');
      lines.push(lang === 'en' ? '✅ No mistakes today!' : '✅ 오늘은 틀린 문장이 없었어요!');
    } else {
      lines.push('');
      lines.push(lang === 'en' ? '(No practice recorded today yet)' : '(아직 오늘 연습 기록이 없어요)');
    }
    lines.push('');
    lines.push('한영 입트임 · KO·EN Speak → ' + SHARE_PAGE_URL);
    return lines.join('\n');
  }
  async function handleTodayShare() {
    const text = buildTodayShareText();
    shareText = text;
    if (wrongOpen) {
      sharePreview.hidden = false;
      sharePreview.textContent = text;
    }
    let copied = false;
    try { copied = await copyTextToClipboard(text); } catch (e) { copied = false; }
    let shared = false;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: T().shareTitle, text });
        shared = true;
      } catch (e) {
        if (e && e.name === 'AbortError') shared = true;
      }
    }
    if (copied && shared) flashShareNotice(T().todayShareDone, 2600);
    else if (copied) flashShareNotice(T().todayShareCopied, 2600);
    else if (shared) flashShareNotice(T().todayShareDone, 2600);
    else flashShareNotice(T().copyFail, 2800);
    return copied || shared;
  }

  /* ───────────────────────── PWA ───────────────────────── */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  /* ───────────────────────── 이벤트 연결 ───────────────────────── */
  langBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.lang)));
  // v12 — 기록 · 교정 · 오답노트 · 공유
  loginBtn.addEventListener('click', () => openProfileSheet());
  wrongBtn.addEventListener('click', () => openWrongSheet());
  todayShareBtn.addEventListener('click', () => { handleTodayShare().catch(() => {}); });
  fixListenBtn.addEventListener('click', (e) => { if (e && e.stopPropagation) e.stopPropagation(); playFixListen().catch(() => {}); });
  googleLoginBtn.addEventListener('click', () => { handleGoogleLogin().catch(() => {}); });
  profileForm.addEventListener('submit', (e) => { submitProfileForm(e).catch(() => {}); });
  profileCloseBtn.addEventListener('click', closeProfileSheet);
  profileSheet.addEventListener('click', (e) => { if (e.target === profileSheet) closeProfileSheet(); });
  profileEditBtn.addEventListener('click', () => {
    const p = profile || {};
    profileName.value = p.name || '';
    orgChoice = ORG_CHIPS.indexOf(p.org) !== -1 ? p.org : (p.org ? '__custom' : '');
    profileOrgCustom.value = orgChoice === '__custom' ? (p.org || '') : '';
    profileStep = 'form';
    setProfileMsg('');
    renderProfileSheet();
    try { profileName.focus(); } catch (e) { /* noop */ }
  });
  profileLogoutBtn.addEventListener('click', () => { handleProfileLogout().catch(() => {}); });
  orgChips.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
    orgChoice = c.dataset.org || '';
    renderProfileSheet();
    if (orgChoice === '__custom') { try { profileOrgCustom.focus(); } catch (e) { /* noop */ } }
  }));
  wrongCloseBtn.addEventListener('click', closeWrongSheet);
  wrongDoneBtn.addEventListener('click', closeWrongSheet);
  wrongSheet.addEventListener('click', (e) => { if (e.target === wrongSheet) closeWrongSheet(); });
  wrongShareBtn.addEventListener('click', () => { handleTodayShare().catch(() => {}); });
  micKo.addEventListener('click', () => setMixedRec('ko'));
  micEn.addEventListener('click', () => setMixedRec('en'));
  bigBtn.addEventListener('click', handleBigClick);
  stopBtn.addEventListener('click', () => { stopSession(); });
  speedBtn.addEventListener('click', toggleSpeed);
  installBtn.addEventListener('click', handleInstallClick);
  shareBtn.addEventListener('click', () => { handleShareClick().catch(() => {}); });
  copyAddrBtn.addEventListener('click', () => { copyAddress(); });
  sheetCloseBtn.addEventListener('click', closeSheet);
  installSheet.addEventListener('click', (e) => { if (e.target === installSheet) closeSheet(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (sheetOpen) closeSheet();
    else if (profileOpen) closeProfileSheet();
    else if (wrongOpen) closeWrongSheet();
  });
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    updateInstallBtn();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installed = true;
    closeSheet();
    updateInstallBtn();
    setNotice(T().installedDone);
  });
  try {
    const mq = window.matchMedia('(display-mode: standalone)');
    if (mq.addEventListener) mq.addEventListener('change', updateInstallBtn);
    else if (mq.addListener) mq.addListener(updateInstallBtn);
  } catch (e) { /* noop */ }
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
  window.addEventListener('touchstart', unlockAudio, { capture: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { capture: true });

  /* ───────────────────────── 디버그/검증 훅 ───────────────────────── */
  window.__driveTikitaka = {
    getSnapshot() {
      return {
        state,
        lang,
        mode,
        mixedRec,
        recLocale: recLocale(),
        micRowVisible: !micRow.hidden,
        rate,
        subtitle: { who: subtitle.who, text: subtitle.text },
        notice: noticeText,
        lastReply,
        history: history.slice(-6),
        historyLen: history.length,
        stats: Object.assign({}, stats),
        wakeLock: wakeState,
        recSupported: !!getSR(),
        combined: joinSeen(joinSeen(turnFinal, recFinal), recInterim),
        epoch,
        sessionId,
        submitting,
      };
    },
    getInstallState() {
      return {
        hidden: installBtn.hidden,
        hasPrompt: !!deferredPrompt,
        standalone: isStandaloneMode(),
        sheetOpen,
        copyState,
        href: location.href,
        installLabel: installLbl.textContent,
        btnHeight: Math.round(installBtn.getBoundingClientRect().height),
      };
    },
    splitByLang(text) { return splitByLang(text); },
    softenStiff(text) { return softenStiff(text); },
    systemPrompt(m) { return SYSTEM_PROMPT[m] || ''; },
    kstPromptBlock() { return kstPromptBlock(); },
    isDateQuestion(text) { return isDateQuestion(text); },
    buildDateReply(text, m) { return buildDateReply(text, m || mode); },
    // v12 — 교정·오답노트·기록
    getFix() { return currentFix ? JSON.parse(JSON.stringify(currentFix)) : null; },
    getLogs() { return logs.map((l) => Object.assign({}, l)); },
    getProfile() { return profile ? Object.assign({}, profile) : null; },
    getTrend() { return computeTrend(sortedLogs()); },
    getFbState() { return { hasFb: !!fb, fbStatus, auth: authUser ? { uid: authUser.uid, email: authUser.email } : null, profile, profileStep, profileOpen, wrongOpen }; },
    buildShareText() { return buildTodayShareText(); },
    checkSpeech(text, m) { return checkSpeech(text, m || mode); },
    ruleCheck(text, m) { return ruleCheck(text, m || mode); },
    diffOriginal(orig, corr) { return diffOriginal(orig, corr); },
    applyFix(original, fix, m) { return applyFix(original, fix || normalizeFix({}, original, 'test'), m || mode); },
    testSay(text) { return checkSpeech(text, mode).then((fix) => { if (fix) applyFix(text, fix, mode); return fix; }); },
    openWrongSheet, closeWrongSheet, openProfileSheet, closeProfileSheet,
  };

  /* ───────────────────────── 시작 ───────────────────────── */
  initFirebase();
  render();
  updateInstallBtn();
  registerServiceWorker();
})();
