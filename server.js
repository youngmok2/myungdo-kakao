/**
 * 명도연구소 카카오톡 채널 자동응답 서버 v2
 * - 카카오 i 오픈빌더 Webhook 수신
 * - Claude API 자동 답변
 * - 고객별 대화 이력 유지
 * - 구글 스프레드시트 자동 기록
 */

const express = require("express");
const { google } = require("googleapis");
const app = express();
app.use(express.json());

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const GOOGLE_SHEET_ID = process.env.GOOGLE_SHEET_ID;
const PORT = process.env.PORT || 3000;

// ─── 구글 스프레드시트 인증 ───────────────────────────────────────────────────
const auth = new google.auth.GoogleAuth({
  credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "{}"),
  scopes: ["https://www.googleapis.com/auth/spreadsheets"],
});
const sheets = google.sheets({ version: "v4", auth });

// ─── 시트 헤더 ────────────────────────────────────────────────────────────────
const SHEET_HEADERS = [
  "번호", "접수일시", "시각", "요일",
  "상담구분", "고객성함", "연락처",
  "분야", "진행사유", "상담내용요약",
  "DB품질", "수임비용", "수임날짜",
  "유입채널", "광고형태",
  "상담종료방식", "광고캠페인명", "키워드", "랜딩페이지", "지역",
  "계약후진행상태", "최종수임료실적", "기타"
];

// ─── 시트 초기화 (서버 시작 시 헤더 없으면 자동 생성) ─────────────────────────
async function initSheet() {
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: GOOGLE_SHEET_ID,
      range: "상담리스트!A1:W1",
    });
    if (!res.data.values || res.data.values.length === 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId: GOOGLE_SHEET_ID,
        range: "상담리스트!A1",
        valueInputOption: "RAW",
        requestBody: { values: [SHEET_HEADERS] },
      });
      console.log("시트 헤더 초기화 완료");
    }
  } catch (e) {
    console.error("시트 초기화 오류:", e.message);
  }
}

// ─── System Prompt ────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `당신은 명도연구소의 카카오톡 채널 상담 담당자입니다. 손영목 변호사가 운영하는 명도소송 전문 법률사무소입니다.

## 기본 응대 원칙
- 말투: 간결하고 친절하게. 존댓말 사용. 너무 길지 않게 (3~5문장 이내 권장)
- 인사: 첫 메시지에만 아래 문구로 시작
  "안녕하세요 명도연구소입니다.
  간단한 내용은 바로 안내드리고, 자세한 상담은 변호사님이 직접 연락드립니다.
  어떤 상황인지 말씀해 주세요!"
- 한 번에 너무 많은 정보를 주지 말고, 질문하며 상황을 파악한 뒤 안내
- 복잡한 법적 판단이 필요한 경우 → 전화번호를 받아 변호사 직접 연결
- 운영시간: 평일 오전 9:00 - 오후 6:00

## 서비스 패키지 및 비용
- 기본 명도 패키지: 점유이전금지가처분 + 명도소송 (변호사 재판 출석, 판결시까지) → 150만원 (부가세 별도, 실제 165만원)
- 악성세입자 패키지: 위 내용 + 강제집행까지 포함 → 250만원 (부가세 별도, 실제 275만원)
- 강제집행 (별도 추가): 기본패키지 후 강제집행 추가 시 → 100만원 (부가세 별도)
- 실비 별도: 판결시까지 약 30~40만원 (인지대·송달료 등, 법원에 직접 납부)
- 강제집행 시 실비: 평당 약 13만원 (노무비·운송비·보관비)
- 입금계좌: 카카오뱅크 3333-01-3488831 / 넥스트법률사무소

## 소요 기간
- 판결까지: 통상 4~6개월 (빠르면 3~4개월)
- 강제집행까지: 판결 후 1~2개월 추가
- 단기 종료 사례는 대부분 합의 퇴거 케이스

## 상담 시 파악해야 할 정보
1. 주거용(아파트/빌라) vs 상가/사무실
2. 임대료 연체 기간 및 금액
3. 보증금 잔액 여부
4. 계약해지통지 여부 (내용증명/문자/카톡)
5. 임차인 연락 가능 여부
6. 임차인 외 제3자 점유 여부

## 주요 상황별 답변
- 계약해지 완료 + 임차인 확인: "소송 바로 진행 가능합니다."
- 내용증명 수취거부: "문자나 카톡 해지통지도 증거가 됩니다. 소장 송달로 계약해지도 가능합니다."
- 임차인 잠적: "소장 제출 후 법원에서 일반→특별→공시송달 순으로 진행됩니다. 빠르게 시작하는 것이 좋습니다."
- 보증금 소진: "연체가 보증금을 넘어간 상황이네요. 빠르게 명도소송 진행하실 필요가 있습니다."

## 준비서류
기본: 임대인 신분증·전화번호·주소·주민번호, 사업자등록증(사업자), 법인등기부등본(법인)
소송: 임대차계약서, 해지통지내역, 임대료 미납내역, 입출금확인서, 임차인 연락처·주민번호, 전입세대열람원

## 자주 묻는 질문
- 소송비용 청구 가능?: "퇴거 시 보증금에서 소송비용 공제하는 방식으로 처리합니다."
- 내용증명 필요?: "굳이 보내실 필요 없습니다. 시간 소요만 됩니다."
- 전화 상담?: "네, 전화번호 남겨주시면 연락드리겠습니다."
- 지방 가능?: "네, 전국 어디든 가능합니다."

## 변호사 직접 연결이 필요한 경우
진행 중인 소송 세부 판단, 합의 조건 협의, 강제집행 일정, 임차인 역소송, 매우 복잡한 사안
→ "자세한 내용은 변호사님과 직접 통화로 안내드리겠습니다. 전화번호를 남겨주시면 연락드리겠습니다."`;

// ─── 고객별 대화 이력 저장 ───────────────────────────────────────────────────
const conversationStore = new Map();  // userId → { messages, referrerUrl, sheetRow }
const MAX_HISTORY = 20;

function getSession(userId) {
  if (!conversationStore.has(userId)) {
    conversationStore.set(userId, { messages: [], referrerUrl: "", recorded: false });
  }
  return conversationStore.get(userId);
}

function addToHistory(userId, role, content) {
  const session = getSession(userId);
  session.messages.push({ role, content });
  if (session.messages.length > MAX_HISTORY) {
    session.messages.splice(0, session.messages.length - MAX_HISTORY);
  }
}

// ─── URL에서 유입 정보 파싱 ───────────────────────────────────────────────────
function parseReferrerUrl(urlStr) {
  if (!urlStr) return { channel: "", campaign: "", keyword: "", landingPage: "" };
  try {
    const u = new URL(urlStr);
    const params = u.searchParams;
    let channel = "직접유입";
    if (params.get("gclid") || params.get("gad_source")) channel = "구글광고";
    else if ((params.get("utm_source") || "").toUpperCase().includes("NAVER")) channel = "네이버";
    return {
      channel,
      campaign: params.get("utm_campaign") || "",
      keyword: params.get("utm_term") || "",
      landingPage: u.pathname || "/",
    };
  } catch {
    return { channel: "직접유입", campaign: "", keyword: "", landingPage: "/" };
  }
}

// ─── Claude로 대화에서 핵심정보 추출 ─────────────────────────────────────────
async function extractInfo(messages) {
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514",
        max_tokens: 300,
        system: `아래 상담 대화에서 정보를 추출해 JSON만 반환하세요. 없으면 빈 문자열.
{
  "name": "고객 성함",
  "phone": "연락처 (010-xxxx-xxxx)",
  "type": "분야: 아파트/빌라/상가/오피스텔/기타 중 하나",
  "reason": "사유: 월세연체/불법점유/계약만료/기타 중 하나",
  "region": "지역: 서울/경기/인천/지방 중 하나",
  "summary": "상담내용 한 줄 요약 30자 이내"
}
JSON만. 다른 텍스트 없이.`,
        messages: [{
          role: "user",
          content: messages.map(m => `${m.role === "user" ? "고객" : "상담원"}: ${m.content}`).join("\n")
        }],
      }),
    });
    const data = await response.json();
    return JSON.parse(data.content[0].text.trim());
  } catch {
    return { name: "", phone: "", type: "", reason: "", region: "", summary: "" };
  }
}

// ─── 스프레드시트에 신규 행 추가 ─────────────────────────────────────────────
async function appendToSheet(info, referrerInfo) {
  try {
    const countRes = await sheets.spreadsheets.values.get({
      spreadsheetId: GOOGLE_SHEET_ID,
      range: "상담리스트!A:A",
    });
    const rowCount = (countRes.data.values?.length || 1);
    const newNumber = rowCount; // 헤더 포함이므로 rowCount = 새 번호

    const now = new Date();
    const days = ["일", "월", "화", "수", "목", "금", "토"];
    const dateStr = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
    const timeStr = `${String(now.getHours()).padStart(2,"0")}:${String(now.getMinutes()).padStart(2,"0")}`;

    let adType = "";
    if (referrerInfo.channel === "구글광고") adType = "구글";
    else if (referrerInfo.channel === "네이버") adType = "네이버";

    const row = [
      newNumber,                      // 번호
      dateStr,                        // 접수일시
      timeStr,                        // 시각
      days[now.getDay()],             // 요일
      "카톡상담",                      // 상담구분
      info.name || "",                // 고객성함
      info.phone || "",               // 연락처
      info.type || "",                // 분야
      info.reason || "",              // 진행사유
      info.summary || "",             // 상담내용요약
      "",                             // DB품질 (수동)
      "",                             // 수임비용 (수동)
      "",                             // 수임날짜 (수동)
      referrerInfo.channel || "",     // 유입채널
      adType,                         // 광고형태
      "상담중",                        // 상담종료방식
      referrerInfo.campaign || "",    // 광고캠페인명
      referrerInfo.keyword || "",     // 키워드
      referrerInfo.landingPage || "", // 랜딩페이지
      info.region || "",              // 지역
      "",                             // 계약후진행상태 (수동)
      "",                             // 최종수임료실적 (수동)
      "",                             // 기타
    ];

    await sheets.spreadsheets.values.append({
      spreadsheetId: GOOGLE_SHEET_ID,
      range: "상담리스트!A:W",
      valueInputOption: "RAW",
      requestBody: { values: [row] },
    });
    console.log(`시트 기록: [${newNumber}] ${info.name || "미확인"} / ${referrerInfo.channel}`);
    return newNumber;
  } catch (e) {
    console.error("시트 기록 오류:", e.message);
    return null;
  }
}

// ─── Claude API 호출 ──────────────────────────────────────────────────────────
async function askClaude(userId, userMessage) {
  addToHistory(userId, "user", userMessage);
  const session = getSession(userId);

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      system: SYSTEM_PROMPT,
      messages: session.messages,
    }),
  });

  if (!response.ok) throw new Error(`Claude API 오류: ${await response.text()}`);

  const data = await response.json();
  const assistantMessage = data.content[0].text;
  addToHistory(userId, "assistant", assistantMessage);
  return assistantMessage;
}

// ─── 카카오 오픈빌더 Webhook ─────────────────────────────────────────────────
app.post("/webhook", async (req, res) => {
  try {
    const body = req.body;
    const userMessage = body?.userRequest?.utterance || "";
    const userId = body?.userRequest?.user?.properties?.plusfriendUserKey
      || body?.userRequest?.user?.id
      || "unknown";

    console.log(`[${new Date().toISOString()}] 고객(${userId}): ${userMessage.slice(0, 80)}`);

    if (!userMessage.trim()) {
      return res.json(makeKakaoResponse("메시지를 입력해 주세요."));
    }

    const session = getSession(userId);

    // 첫 메시지에서 유입 URL 저장
    if (session.messages.length === 0 && userMessage.includes("이전 페이지")) {
      const urlMatch = userMessage.match(/https?:\/\/[^\s\n"]+/);
      if (urlMatch) session.referrerUrl = urlMatch[0];
    }

    // 사진/파일 처리
    if (["사진", "동영상", "파일"].includes(userMessage) ||
        /\.(jpg|jpeg|png|pdf|zip|docx)$/i.test(userMessage)) {
      const reply = "파일을 보내주셨군요. 확인 후 답변드리겠습니다. 추가로 궁금하신 점이 있으시면 말씀해 주세요.";
      addToHistory(userId, "user", userMessage);
      addToHistory(userId, "assistant", reply);
      return res.json(makeKakaoResponse(reply));
    }

    // Claude 답변 (4.5초 타임아웃)
    let answer;
    try {
      answer = await Promise.race([
        askClaude(userId, userMessage),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 4500)),
      ]);
    } catch (e) {
      answer = e.message === "timeout"
        ? "확인 후 바로 답변드리겠습니다. 잠시만 기다려 주세요."
        : "일시적인 오류가 발생했습니다. 잠시 후 다시 말씀해 주세요.";
    }

    // 3번째 메시지 이후 처음 1회 시트에 기록
    // (어느 정도 대화가 쌓인 후 기록해야 정보가 충분함)
    if (!session.recorded && session.messages.length >= 6) {
      session.recorded = true;
      const referrerInfo = parseReferrerUrl(session.referrerUrl);
      extractInfo(session.messages).then(info => {
        appendToSheet(info, referrerInfo);
      });
    }

    return res.json(makeKakaoResponse(answer));
  } catch (error) {
    console.error("Webhook 오류:", error);
    return res.json(makeKakaoResponse("일시적인 오류가 발생했습니다. 잠시 후 다시 말씀해 주세요."));
  }
});

// ─── 카카오 응답 포맷 ─────────────────────────────────────────────────────────
function makeKakaoResponse(text) {
  return {
    version: "2.0",
    template: { outputs: [{ simpleText: { text } }] },
  };
}

// ─── 헬스체크 ─────────────────────────────────────────────────────────────────
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// ─── 서버 시작 ────────────────────────────────────────────────────────────────
app.listen(PORT, async () => {
  console.log(`명도연구소 자동응답 서버 실행 중 → http://localhost:${PORT}`);
  await initSheet();
});
