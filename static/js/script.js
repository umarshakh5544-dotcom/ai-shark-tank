let currentPitchId = null;
let scoreChart = null;
let recognition = null;
let introTimer = null;
let latestComparison = null;
let recSeconds = 0;

const chatThreads = { finance: [], marketing: [], technology: [] };
const SHARK_NAMES = {
  finance: "Finance Shark",
  marketing: "Marketing Shark",
  technology: "Technology Shark",
};

setInterval(() => {
  recSeconds += 1;
  const mm = String(Math.floor(recSeconds / 60)).padStart(2, "0");
  const ss = String(recSeconds % 60).padStart(2, "0");
  const el = document.getElementById("timerPill");
  if (el) el.textContent = `Recording ${mm}:${ss}`;
}, 1000);

function escapeHtml(text) {
  const d = document.createElement("div");
  d.textContent = text ?? "";
  return d.innerHTML;
}

function nowTime() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function enterPitchPage() {
  if (introTimer) clearTimeout(introTimer);
  document.getElementById("introScreen")?.classList.add("hidden-intro");
  document.getElementById("appShell")?.classList.add("ready");
}
function fillSampleIdea(sampleText) {
  const area = document.getElementById("idea");
  if (!area) return;
  area.value = sampleText;
  area.focus();
}

function goToPage(pageNum) {
  [1, 2, 3].forEach((n) => {
    document.getElementById(`page-${n}`)?.classList.toggle("hidden", n !== pageNum);
    document.querySelector(`.tab-btn[data-page="${n}"]`)?.classList.toggle("active", n === pageNum);
  });
}

function setRoutingState(key, stateText, cls) {
  const card = document.getElementById(`route-${key}`);
  if (!card) return;
  card.classList.remove("active", "done");
  if (cls) card.classList.add(cls);
  const el = card.querySelector(".route-state");
  if (el) el.textContent = stateText;
}

function setBubble(key, text, thinking = false) {
  const el = document.getElementById(`bubble-${key}`);
  if (!el) return;
  el.classList.remove("hidden");
  el.innerHTML = thinking ? "<em>Soch raha hai...</em>" : escapeHtml(text);
}

function renderChart(sharks) {
  const canvas = document.getElementById("scoreChart");
  if (!canvas) return;
  if (scoreChart) scoreChart.destroy();
  scoreChart = new Chart(canvas.getContext("2d"), {
    type: "bar",
    data: {
      labels: sharks.map((s) => s.name),
      datasets: [{
        label: "Score out of 100",
        data: sharks.map((s) => s.score),
        backgroundColor: ["#10b981", "#f59e0b", "#3b82f6"],
        borderRadius: 8,
      }],
    },
    options: {
      scales: {
        y: { min: 0, max: 100, ticks: { color: "#e6eefc" } },
        x: { ticks: { color: "#e6eefc" } },
      },
      plugins: { legend: { labels: { color: "#e6eefc" } } },
    },
  });
}

function renderAllChats() {
  ["finance", "marketing", "technology"].forEach((key) => {
    const box = document.getElementById(`chat-${key}`);
    if (!box) return;
    const thread = chatThreads[key] || [];
    const pairs = [];
    for (let i = 0; i < thread.length; i += 2) {
      const q = thread[i];
      const a = thread[i + 1];
      if (q && q.role === "user") {
        pairs.push({
          q: q.text,
          a: a ? a.text : "Thinking...",
          time: q.time || nowTime(),
          tag: key === "finance" ? "Risk Check" : key === "marketing" ? "GTM" : "Feasible",
        });
      }
    }
    if (!pairs.length) {
      box.innerHTML = `<div class="qa-card"><div class="qa-a">Abhi koi Q&amp;A nahi hua. Upar se sawaal bhejein.</div></div>`;
      return;
    }
    box.innerHTML = pairs
      .map((p) => `
        <div class="qa-card">
          <div class="qa-q">Q: ${escapeHtml(p.q)}</div>
          <div class="qa-a">A: ${escapeHtml(p.a)}</div>
          <div class="qa-meta"><span>at ${escapeHtml(p.time)}</span><span class="tag-chip">${escapeHtml(p.tag)}</span></div>
        </div>
      `)
      .join("");
    box.scrollTop = box.scrollHeight;
  });
}

function renderEvaluation(data) {
  currentPitchId = data.id;
  document.getElementById("pdfBtn").disabled = !currentPitchId;
  const badge = document.getElementById("sessionBadge");
  if (badge) badge.textContent = `Session #${data.id} · ${data.overall_score}/100`;

  document.getElementById("verdictPanel")?.classList.remove("hidden");
  document.getElementById("overallScore").textContent = `${data.overall_score}/100`;
  document.getElementById("verdictLabel").textContent = data.verdict_label;
  document.getElementById("recommendation").textContent = data.recommendation;

  const sharks = data.sharks || [];
  renderChart(sharks);

  document.getElementById("reviewSummaryGrid").innerHTML = sharks
    .map((s) => `
      <article class="shark-card">
        <h3>${escapeHtml(s.name)} — ${s.score}/100</h3>
        <div class="status">Risk: ${escapeHtml(s.risk_level)} · ${escapeHtml(s.verdict)}</div>
        <p>${escapeHtml(s.summary)}</p>
      </article>
    `)
    .join("");

  document.getElementById("sharksGrid").innerHTML = sharks
    .map((s) => `
      <article class="shark-card">
        <h3>${escapeHtml(s.name)} (${s.score}/100)</h3>
        <p>${escapeHtml(s.summary)}</p>
        <strong>Strengths</strong><ul>${(s.strengths || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
        <strong>Top 3 Failure Risks</strong><ul>${(s.top_3_failure_reasons || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
        <strong>Real-World Steps</strong><ul>${(s.implementation_steps || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
      </article>
    `)
    .join("");

  const kit = data.launch_kit;
  if (kit) {
    document.getElementById("launchKitPanel")?.classList.remove("hidden");
    document.getElementById("launchKitBox").innerHTML = `
      <p><strong>Headline:</strong> ${escapeHtml(kit.landing_page_headline)}</p>
      <p><strong>CTA:</strong> ${escapeHtml(kit.landing_page_cta)}</p>
      <ul>${(kit.checklist_30_day || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
    `;
  }

  chatThreads.finance = data.chat_threads?.finance || [];
  chatThreads.marketing = data.chat_threads?.marketing || [];
  chatThreads.technology = data.chat_threads?.technology || [];
  renderAllChats();
}
function formatReply(text) {
  const cleaned = String(text ?? "")
    .replace(/\*\*/g, "")
    .replace(/#{1,6}\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return escapeHtml(cleaned);
}

function setBubble(key, text, thinking = false) {
  const el = document.getElementById(`bubble-${key}`);
  if (!el) return;
  el.classList.remove("hidden");
  el.innerHTML = thinking
    ? `<span class="typing-dot">Analyzing...</span>`
    : formatReply(text);
}

async function submitIdea() {
  const idea = (document.getElementById("idea")?.value || "").trim();
  const status = document.getElementById("status");
  const btn = document.getElementById("analyzeBtn");
  if (!idea) {
    if (status) status.textContent = "Pehle apna business idea likhein.";
    return;
  }
  btn.disabled = true;
  document.getElementById("routingPanel")?.classList.remove("hidden");
  ["finance", "marketing", "technology"].forEach((k) => setRoutingState(k, "Routing...", "active"));
  if (status) status.textContent = "Teeno Sharks ko idea bheja ja raha hai...";

  try {
    const res = await fetch("/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idea }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Analysis failed.");
    ["finance", "marketing", "technology"].forEach((k) => setRoutingState(k, "Reviewed", "done"));
    renderEvaluation(data);
    await loadHistory();
    if (status) status.textContent = "Ready! Page 2 ya Page 3 par ja sakte hain.";
  } catch (err) {
    if (status) status.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

async function askSingleShark(sharkKey, question) {
  const t = nowTime();
  chatThreads[sharkKey].push({ role: "user", sender: "You", text: question, time: t });
  setBubble(sharkKey, "", true);
  renderAllChats();

  try {
    const res = await fetch("/followup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pitch_id: currentPitchId, shark_key: sharkKey, question }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed");
    const reply = data.reply || "";
    chatThreads[sharkKey].push({ role: "shark", sender: data.shark_name || SHARK_NAMES[sharkKey], text: reply, time: t });
    setBubble(sharkKey, reply, false);
  } catch (err) {
    chatThreads[sharkKey].push({ role: "shark", sender: "System", text: err.message, time: t });
    setBubble(sharkKey, err.message, false);
  }
  renderAllChats();
}

async function sendPanelQuestion() {
  const input = document.getElementById("allSharksQuestion");
  const select = document.getElementById("targetSharkSelect");
  const roomStatus = document.getElementById("roomStatus");
  const question = (input?.value || "").trim();
  if (!currentPitchId) {
    if (roomStatus) roomStatus.textContent = "Pehle Page 1 par idea analyze karein.";
    return;
  }
  if (!question) return;

  const bubble = document.getElementById("bubble-founder");
  if (bubble) bubble.textContent = `Question: ${question}`;
  input.value = "";

  const target = select?.value || "all";
  if (target === "all") {
    if (roomStatus) roomStatus.textContent = "Teeno Sharks sar ke upar jawab de rahe hain...";
    await Promise.all([
      askSingleShark("finance", question),
      askSingleShark("marketing", question),
      askSingleShark("technology", question),
    ]);
  } else {
    if (roomStatus) roomStatus.textContent = `${SHARK_NAMES[target]} jawab de raha hai...`;
    await askSingleShark(target, question);
  }
  if (roomStatus) roomStatus.textContent = "Jawab ready hai — sab data Export Merged PDF mein save hai.";
}

async function compareTwoIdeas() {
  const idea_a = (document.getElementById("ideaA")?.value || "").trim();
  const idea_b = (document.getElementById("ideaB")?.value || "").trim();
  const out = document.getElementById("compareResult");
  if (!idea_a || !idea_b || !out) return;

  out.textContent = "Comparing...";
  const res = await fetch("/compare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idea_a, idea_b }),
  });
  const data = await res.json();
  if (!res.ok) { out.textContent = data.error || "Failed"; return; }
  latestComparison = data;
  out.innerHTML = `<strong>Winner:</strong> ${escapeHtml(data.winner)} (${data.idea_a_score} vs ${data.idea_b_score})<p>${escapeHtml(data.why_launch_first)}</p>`;
}

async function downloadMergedPdf() {
  if (!currentPitchId) return;
  const res = await fetch(`/report/${currentPitchId}/pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_threads: chatThreads, comparison: latestComparison }),
  });
  if (!res.ok) return;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ai_shark_tank_full_report_${currentPitchId}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}

async function loadHistory() {
  const q = encodeURIComponent((document.getElementById("searchHistory")?.value || "").trim());
  const res = await fetch(`/history?q=${q}`);
  if (!res.ok) return;
  const data = await res.json();
  const list = document.getElementById("historyList");
  list.innerHTML = "";
  (data.history || []).forEach((item) => {
    const li = document.createElement("li");
    li.className = "history-item";
    li.innerHTML = `
      <div class="history-body"><strong>${item.overall_score}/100</strong> · ${escapeHtml(item.verdict_label)}<div>${escapeHtml((item.idea || "").slice(0, 52))}</div></div>
      <button type="button" class="history-delete">✕</button>
    `;
    li.querySelector(".history-body").onclick = () => loadPitch(item.id);
    li.querySelector(".history-delete").onclick = (e) => { e.stopPropagation(); deletePitch(item.id); };
    list.appendChild(li);
  });
}

async function loadPitch(pitchId) {
  const res = await fetch(`/history/${pitchId}`);
  if (!res.ok) return;
  const data = await res.json();
  document.getElementById("idea").value = data.idea || "";
  renderEvaluation(data);
}

async function deletePitch(pitchId) {
  const res = await fetch(`/history/${pitchId}`, { method: "DELETE" });
  if (!res.ok) return;
  if (currentPitchId === pitchId) {
    currentPitchId = null;
    document.getElementById("pdfBtn").disabled = true;
  }
  await loadHistory();
}

function toggleVoicePitch() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  if (recognition) { recognition.stop(); recognition = null; return; }
  recognition = new SR();
  recognition.lang = "en-IN";
  recognition.onresult = (e) => {
    const t = e.results[0][0].transcript;
    const target = document.getElementById("page-3")?.classList.contains("hidden")
      ? document.getElementById("idea")
      : document.getElementById("allSharksQuestion");
    if (target) target.value = target.value ? `${target.value} ${t}` : t;
  };
  recognition.start();
}

window.addEventListener("DOMContentLoaded", () => {
  loadHistory();
  renderAllChats();
  introTimer = setTimeout(enterPitchPage, 1600);
});
