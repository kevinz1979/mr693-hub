/* MR693 戰略儀控中樞 - 核心前端引擎 */
const STORAGE_KEYS = {
  OWNER: "mr693_hub_owner",
  REPO: "mr693_hub_repo",
  TOKEN: "mr693_hub_token",
  THEME: "mr693_hub_theme",
};

const state = {
  owner: localStorage.getItem(STORAGE_KEYS.OWNER) || "kevinz1979",
  repo: localStorage.getItem(STORAGE_KEYS.REPO) || "mr693-hub",
  token: localStorage.getItem(STORAGE_KEYS.TOKEN) || "",
  dashboards: { meta: {}, projects: [], quickCommands: [] },
  dashboardsSha: null,
  issues: [],
  activeTab: "overview",
  activeProjectId: null,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showToast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove("show"), 2600);
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToUtf8(b64) {
  const clean = b64.replace(/\n/g, "");
  const bin = atob(clean);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

async function ghRequest(path, options = {}) {
  const headers = {
    Accept: "application/vnd.github+json",
    ...(options.headers || {}),
  };
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  const resp = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers,
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`GitHub API ${resp.status}: ${errText}`);
  }
  return resp.status === 204 ? null : resp.json();
}

function requireToken() {
  if (!state.token) {
    showToast("請先點選右上角「連線設定」輸入 GitHub Token");
    $("#authDialog").showModal();
    return false;
  }
  return true;
}

/* 資料載入與儲存 */
async function loadAllData() {
  $("#syncStatusText").textContent = "同步中...";
  try {
    await Promise.all([loadDashboards(), loadIssues()]);
    const modeLabel = state.token ? "可寫入互動模式" : "唯讀瀏覽模式";
    const timeStr = new Date().toLocaleTimeString("zh-TW", { hour12: false });
    $("#syncStatusText").textContent = `${modeLabel} ・ 已同步 (${timeStr})`;
  } catch (err) {
    console.error(err);
    $("#syncStatusText").textContent = "載入部分失敗（離線或倉庫尚未推送）";
  }
  renderAll();
}

async function loadDashboards() {
  if (state.token) {
    try {
      const file = await ghRequest(
        `/repos/${state.owner}/${state.repo}/contents/data/dashboards.json?ref=main&_=${Date.now()}`
      );
      state.dashboardsSha = file.sha;
      state.dashboards = JSON.parse(base64ToUtf8(file.content));
      if (!state.activeProjectId && state.dashboards.projects.length > 0) {
        state.activeProjectId = state.dashboards.projects[0].id;
      }
      return;
    } catch (e) {
      console.warn("GitHub Contents API fallback to local fetch:", e.message);
    }
  }
  const resp = await fetch(`./data/dashboards.json?_=${Date.now()}`);
  if (resp.ok) {
    state.dashboards = await resp.json();
    if (!state.activeProjectId && state.dashboards.projects.length > 0) {
      state.activeProjectId = state.dashboards.projects[0].id;
    }
  }
}

async function saveDashboards(commitMsg = "chore(hub): update dashboards from web") {
  if (!requireToken()) return false;
  try {
    state.dashboards.meta.lastUpdated = new Date().toISOString();
    // 確保拿到最新 sha 避免衝突
    try {
      const latest = await ghRequest(
        `/repos/${state.owner}/${state.repo}/contents/data/dashboards.json?ref=main&_=${Date.now()}`
      );
      state.dashboardsSha = latest.sha;
    } catch (_) {}

    const content = utf8ToBase64(JSON.stringify(state.dashboards, null, 2) + "\n");
    const body = {
      message: commitMsg,
      content,
      branch: "main",
      ...(state.dashboardsSha ? { sha: state.dashboardsSha } : {}),
    };
    const res = await ghRequest(
      `/repos/${state.owner}/${state.repo}/contents/data/dashboards.json`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    );
    state.dashboardsSha = res.content.sha;
    showToast("✅ 已即時儲存並同步至 GitHub");
    renderAll();
    return true;
  } catch (err) {
    console.error(err);
    showToast("❌ 儲存失敗：" + err.message);
    return false;
  }
}

async function loadIssues() {
  try {
    const data = await ghRequest(
      `/repos/${state.owner}/${state.repo}/issues?state=all&per_page=100&_=${Date.now()}`
    );
    state.issues = Array.isArray(data) ? data.filter((i) => !i.pull_request) : [];
  } catch (err) {
    console.warn("Issues load skipped:", err.message);
    state.issues = [];
  }
}

/* 畫面渲染 */
function renderAll() {
  updateAuthButton();
  renderOverview();
  renderProjectSubtabs();
  renderProjectDetail();
  renderKanban();
  renderCommands();
}

function updateAuthButton() {
  $("#authBtnLabel").textContent = state.token ? "已連線" : "連線設定";
}

function renderOverview() {
  const projects = state.dashboards.projects || [];
  const openIssues = state.issues.filter((i) => i.state === "open");
  const closedIssues = state.issues.filter((i) => i.state === "closed");
  const avgProgress = projects.length
    ? Math.round(projects.reduce((s, p) => s + (Number(p.progress) || 0), 0) / projects.length)
    : 0;

  $("#overviewKpis").innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">活躍專案儀控表</div>
      <div class="kpi-value">${projects.length}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">進行中任務 (Issues)</div>
      <div class="kpi-value">${openIssues.length}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">已結案任務</div>
      <div class="kpi-value">${closedIssues.length}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">專案平均完成度</div>
      <div class="kpi-value">${avgProgress}%</div>
    </div>
  `;

  $("#overviewProjects").innerHTML = projects
    .map(
      (p) => `
      <article class="panel-card project-card" data-jump-project="${escapeHtml(p.id)}">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${escapeHtml(p.icon)} ${escapeHtml(p.name)}</strong>
          <span class="badge">${escapeHtml(p.status)}</span>
        </div>
        <p class="muted" style="margin:8px 0;">${escapeHtml(p.summary)}</p>
        <div class="progress-track"><div class="progress-fill" style="width:${Number(p.progress) || 0}%"></div></div>
        <div style="display:flex;justify-content:space-between;font-size:0.8rem;" class="muted">
          <span>${escapeHtml(p.category)}</span>
          <span>${Number(p.progress) || 0}%</span>
        </div>
      </article>
    `
    )
    .join("");

  $$("[data-jump-project]").forEach((card) => {
    card.addEventListener("click", () => {
      state.activeProjectId = card.dataset.jumpProject;
      switchTab("projects");
      renderProjectSubtabs();
      renderProjectDetail();
    });
  });

  const topIssues = openIssues.slice(0, 5);
  $("#overviewPriorityTasks").innerHTML = topIssues.length
    ? topIssues.map((i) => renderIssueCardHtml(i)).join("")
    : `<div class="panel-card muted">目前沒有進行中的 GitHub Issues，可點選右上方「➕ 新增任務」建立。</div>`;
  bindIssueActions($("#overviewPriorityTasks"));
}

function renderProjectSubtabs() {
  const projects = state.dashboards.projects || [];
  $("#projectSubtabs").innerHTML = projects
    .map(
      (p) => `
      <button type="button" class="subtab-btn ${p.id === state.activeProjectId ? "active" : ""}" data-proj="${escapeHtml(p.id)}">
        ${escapeHtml(p.icon)} ${escapeHtml(p.name)}
      </button>
    `
    )
    .join("");

  $$("[data-proj]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeProjectId = btn.dataset.proj;
      renderProjectSubtabs();
      renderProjectDetail();
    });
  });
}

function renderProjectDetail() {
  const container = $("#projectDetailContainer");
  const proj = (state.dashboards.projects || []).find((p) => p.id === state.activeProjectId);
  if (!proj) {
    container.innerHTML = `<div class="panel-card muted">尚無專案資料。</div>`;
    return;
  }

  const metricsHtml = (proj.metrics || [])
    .map(
      (m) => `
      <div class="metric-box">
        <div class="label">${escapeHtml(m.label)}</div>
        <div class="val">${escapeHtml(m.value)}</div>
      </div>
    `
    )
    .join("");

  const checklistHtml = (proj.checklist || [])
    .map(
      (item) => `
      <li class="checklist-item ${item.done ? "done" : ""}">
        <label>
          <input type="checkbox" data-toggle-check="${escapeHtml(item.id)}" ${item.done ? "checked" : ""} />
          <span>${escapeHtml(item.text)}</span>
        </label>
        <button type="button" class="btn btn-sm btn-ghost" data-del-check="${escapeHtml(item.id)}" title="刪除">🗑️</button>
      </li>
    `
    )
    .join("");

  container.innerHTML = `
    <div class="panel-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
        <div>
          <span class="badge">${escapeHtml(proj.category)} ・ ${escapeHtml(proj.status)}</span>
          <h2 style="margin:6px 0;">${escapeHtml(proj.icon)} ${escapeHtml(proj.name)}</h2>
          <p class="muted" style="margin:0;">${escapeHtml(proj.summary)}</p>
        </div>
        <div style="min-width:180px;">
          <label class="field">
            <span>整體進度：<strong id="projProgressVal">${Number(proj.progress) || 0}%</strong></span>
            <input type="range" min="0" max="100" step="5" value="${Number(proj.progress) || 0}" id="projProgressSlider" />
          </label>
        </div>
      </div>

      <div class="metrics-row">${metricsHtml}</div>

      <h3>✅ 專案推進檢核清單</h3>
      <form id="addCheckForm" class="inline-form">
        <input type="text" id="newCheckInput" class="input" placeholder="新增一項專案檢核待辦..." required />
        <button type="submit" class="btn btn-primary">新增</button>
      </form>
      <ul class="checklist">${checklistHtml || '<li class="muted">尚無檢核項目</li>'}</ul>

      <h3>📝 隨身戰略備忘</h3>
      <textarea id="projNotesInput" class="input textarea">${escapeHtml(proj.notes || "")}</textarea>
      <div style="margin-top:10px;display:flex;justify-content:flex-end;">
        <button type="button" class="btn btn-primary" id="btnSaveProjNotes">儲存備忘與進度</button>
      </div>
    </div>
  `;

  const slider = $("#projProgressSlider");
  slider.addEventListener("input", () => {
    $("#projProgressVal").textContent = `${slider.value}%`;
  });
  slider.addEventListener("change", async () => {
    proj.progress = Number(slider.value);
    await saveDashboards(`chore(${proj.id}): update progress to ${proj.progress}%`);
  });

  $("#btnSaveProjNotes").addEventListener("click", async () => {
    proj.notes = $("#projNotesInput").value;
    proj.progress = Number(slider.value);
    await saveDashboards(`docs(${proj.id}): update notes and progress`);
  });

  $("#addCheckForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("#newCheckInput").value.trim();
    if (!text) return;
    proj.checklist = proj.checklist || [];
    proj.checklist.push({ id: `chk-${Date.now()}`, text, done: false });
    await saveDashboards(`feat(${proj.id}): add checklist item`);
  });

  $$("[data-toggle-check]").forEach((chk) => {
    chk.addEventListener("change", async () => {
      const target = proj.checklist.find((c) => c.id === chk.dataset.toggleCheck);
      if (target) {
        target.done = chk.checked;
        const doneCnt = proj.checklist.filter((c) => c.done).length;
        if (proj.checklist.length > 0) {
          proj.progress = Math.round((doneCnt / proj.checklist.length) * 100);
        }
        await saveDashboards(`chore(${proj.id}): toggle checklist item`);
      }
    });
  });

  $$("[data-del-check]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      proj.checklist = proj.checklist.filter((c) => c.id !== btn.dataset.delCheck);
      await saveDashboards(`chore(${proj.id}): remove checklist item`);
    });
  });
}

/* 看板 (GitHub Issues) */
function renderKanban() {
  const q = ($("#kanbanSearch").value || "").trim().toLowerCase();
  const tagFilter = $("#kanbanTagFilter").value;

  const filtered = state.issues.filter((i) => {
    const text = `${i.title} ${i.body || ""}`.toLowerCase();
    const labels = (i.labels || []).map((l) => l.name);
    const matchQ = !q || text.includes(q);
    const matchTag = !tagFilter || labels.some((l) => l.includes(tagFilter)) || i.title.includes(tagFilter);
    return matchQ && matchTag;
  });

  const p1 = filtered.filter((i) => i.state === "open" && hasLabel(i, "P1"));
  const active = filtered.filter((i) => i.state === "open" && !hasLabel(i, "P1"));
  const done = filtered.filter((i) => i.state === "closed");

  $("#kanbanBoard").innerHTML = `
    <div class="kanban-col">
      <div class="kanban-col-head"><span>🔥 緊急優先 (P1)</span><span class="badge">${p1.length}</span></div>
      ${p1.map(renderIssueCardHtml).join("") || '<p class="muted">無 P1 任務</p>'}
    </div>
    <div class="kanban-col">
      <div class="kanban-col-head"><span>🔵 進行與待辦</span><span class="badge">${active.length}</span></div>
      ${active.map(renderIssueCardHtml).join("") || '<p class="muted">無進行中任務</p>'}
    </div>
    <div class="kanban-col">
      <div class="kanban-col-head"><span>🟢 已結案</span><span class="badge">${done.length}</span></div>
      ${done.map(renderIssueCardHtml).join("") || '<p class="muted">尚無已結案任務</p>'}
    </div>
  `;
  bindIssueActions($("#kanbanBoard"));
}

function hasLabel(issue, name) {
  return (issue.labels || []).some((l) => l.name.toUpperCase() === name.toUpperCase());
}

function renderIssueCardHtml(issue) {
  const labels = (issue.labels || [])
    .map((l) => {
      const cls = l.name === "P1" ? "badge-p1" : l.name === "P2" ? "badge-p2" : "";
      return `<span class="badge ${cls}">${escapeHtml(l.name)}</span>`;
    })
    .join(" ");
  const isClosed = issue.state === "closed";
  return `
    <article class="issue-card">
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
        <span class="muted">#${issue.number}</span> ${labels}
      </div>
      <h4>${escapeHtml(issue.title)}</h4>
      ${issue.body ? `<p class="muted" style="margin:4px 0;white-space:pre-line;">${escapeHtml(issue.body.slice(0, 140))}${issue.body.length > 140 ? "..." : ""}</p>` : ""}
      <div class="issue-actions">
        <button type="button" class="btn btn-sm btn-secondary" data-toggle-issue="${issue.number}" data-next-state="${isClosed ? "open" : "closed"}">
          ${isClosed ? "↩️ 重開" : "✅ 結案"}
        </button>
        <a class="btn btn-sm btn-ghost" href="${escapeHtml(issue.html_url)}" target="_blank" rel="noopener noreferrer">開啟 GitHub</a>
      </div>
    </article>
  `;
}

function bindIssueActions(rootEl) {
  rootEl.querySelectorAll("[data-toggle-issue]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!requireToken()) return;
      const num = btn.dataset.toggleIssue;
      const nextState = btn.dataset.nextState;
      try {
        await ghRequest(`/repos/${state.owner}/${state.repo}/issues/${num}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state: nextState }),
        });
        showToast(nextState === "closed" ? `✅ 任務 #${num} 已結案` : `↩️ 任務 #${num} 已重開`);
        await loadIssues();
        renderAll();
      } catch (err) {
        showToast("❌ 更新失敗：" + err.message);
      }
    });
  });
}

/* 隨身指令台 */
function renderCommands() {
  const cmds = state.dashboards.quickCommands || [];
  $("#commandList").innerHTML = cmds.length
    ? cmds
        .map(
          (c) => `
      <li class="checklist-item ${c.done ? "done" : ""}">
        <label>
          <input type="checkbox" data-toggle-cmd="${escapeHtml(c.id)}" ${c.done ? "checked" : ""} />
          <span>${escapeHtml(c.text)} <small class="muted">(${escapeHtml(c.createdAt || "")})</small></span>
        </label>
        <button type="button" class="btn btn-sm btn-ghost" data-del-cmd="${escapeHtml(c.id)}">🗑️</button>
      </li>
    `
        )
        .join("")
    : `<li class="muted">目前沒有待處理指令。</li>`;

  $$("[data-toggle-cmd]").forEach((chk) => {
    chk.addEventListener("change", async () => {
      const target = state.dashboards.quickCommands.find((c) => c.id === chk.dataset.toggleCmd);
      if (target) {
        target.done = chk.checked;
        await saveDashboards("chore(commands): toggle command status");
      }
    });
  });

  $$("[data-del-cmd]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.dashboards.quickCommands = state.dashboards.quickCommands.filter(
        (c) => c.id !== btn.dataset.delCmd
      );
      await saveDashboards("chore(commands): remove command");
    });
  });
}

/* 頁籤與事件綁定 */
function switchTab(tabName) {
  state.activeTab = tabName;
  $$(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
  $$(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabName}`));
}

function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.THEME);
  const preferDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = saved || (preferDark ? "dark" : "light");
  document.documentElement.setAttribute("data-theme", theme);
}

function initDialogs() {
  $$("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => $(`#${btn.dataset.close}`).close());
  });
  $$("dialog.modal").forEach((dlg) => {
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) dlg.close();
    });
  });
}

function bindEvents() {
  $$(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  $("#btnRefresh").addEventListener("click", loadAllData);

  $("#btnTheme").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(STORAGE_KEYS.THEME, next);
  });

  $("#btnAuth").addEventListener("click", () => {
    $("#cfgOwner").value = state.owner;
    $("#cfgRepo").value = state.repo;
    $("#cfgToken").value = state.token;
    $("#authDialog").showModal();
  });

  $("#authForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    state.owner = $("#cfgOwner").value.trim() || "kevinz1979";
    state.repo = $("#cfgRepo").value.trim() || "mr693-hub";
    state.token = $("#cfgToken").value.trim();
    localStorage.setItem(STORAGE_KEYS.OWNER, state.owner);
    localStorage.setItem(STORAGE_KEYS.REPO, state.repo);
    if (state.token) localStorage.setItem(STORAGE_KEYS.TOKEN, state.token);
    $("#authDialog").close();
    await loadAllData();
    showToast("✅ 連線設定已更新");
  });

  $("#btnClearToken").addEventListener("click", () => {
    state.token = "";
    localStorage.removeItem(STORAGE_KEYS.TOKEN);
    $("#cfgToken").value = "";
    $("#authDialog").close();
    renderAll();
    showToast("已清除本機 Token，切換為唯讀模式");
  });

  const openIssueModal = () => {
    if (!requireToken()) return;
    $("#issueDialog").showModal();
  };
  $("#btnNewIssue").addEventListener("click", openIssueModal);
  $("#btnQuickNewIssue").addEventListener("click", openIssueModal);

  $("#issueForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!requireToken()) return;
    const area = $("#issueArea").value;
    const priority = $("#issuePriority").value;
    const title = `[${area}] ${$("#issueTitle").value.trim()}`;
    const body = $("#issueBody").value.trim();
    try {
      await ghRequest(`/repos/${state.owner}/${state.repo}/issues`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, body, labels: [area, priority] }),
      });
      $("#issueForm").reset();
      $("#issueDialog").close();
      showToast("✅ 新任務已建立");
      await loadIssues();
      renderAll();
    } catch (err) {
      showToast("❌ 建立失敗：" + err.message);
    }
  });

  const openProjModal = () => {
    if (!requireToken()) return;
    $("#projectDialog").showModal();
  };
  $("#btnQuickNewProject").addEventListener("click", openProjModal);
  $("#btnAddProjectTab").addEventListener("click", openProjModal);

  $("#projectForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("#projName").value.trim();
    if (!name) return;
    const newProj = {
      id: `proj-${Date.now()}`,
      icon: $("#projIcon").value.trim() || "📌",
      name,
      category: $("#projCategory").value.trim() || "自訂專案",
      status: "進行中",
      progress: 0,
      summary: $("#projSummary").value.trim(),
      metrics: [{ label: "建立日期", value: new Date().toISOString().slice(0, 10) }],
      checklist: [],
      notes: "",
    };
    state.dashboards.projects.push(newProj);
    state.activeProjectId = newProj.id;
    $("#projectForm").reset();
    $("#projectDialog").close();
    await saveDashboards(`feat(hub): add project dashboard ${name}`);
    switchTab("projects");
  });

  $("#commandForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("#commandInput").value.trim();
    if (!text) return;
    state.dashboards.quickCommands = state.dashboards.quickCommands || [];
    state.dashboards.quickCommands.unshift({
      id: `cmd-${Date.now()}`,
      text,
      createdAt: new Date().toISOString().slice(0, 10),
      done: false,
    });
    $("#commandInput").value = "";
    await saveDashboards("feat(commands): add quick command");
  });

  $("#kanbanSearch").addEventListener("input", renderKanban);
  $("#kanbanTagFilter").addEventListener("change", renderKanban);
}

initTheme();
initDialogs();
bindEvents();
loadAllData();
