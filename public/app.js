const state = {
  me: null,
  csrfToken: "",
  companies: [],
  criteria: [],
  dashboard: null,
  assessment: null,
  remediations: [],
  standards: [],
  users: [],
  activeView: "dashboard",
  selectedAssessmentCompanyId: null,
  pendingUploadRemediationId: null,
  pendingResetUserId: null,
  toastTimer: null,
};

const roleLabels = {
  admin: "集团管理员",
  inspector: "安全检查员",
  company_admin: "企业管理员",
  company_user: "企业填报人员",
};

const statusLabels = {
  pending_company: "待企业填报",
  submitted: "待审核",
  approved: "已通过",
  returned: "已退回",
};

const statusClasses = {
  pending_company: "status-pill--pending",
  submitted: "status-pill--submitted",
  approved: "status-pill--approved",
  returned: "status-pill--returned",
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatNumber(value, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "—";
  }
  return Number(value).toFixed(digits);
}

function formatPercent(value) {
  return `${Math.round((Number(value) || 0) * 100)}%`;
}

function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isManager() {
  return state.me?.role === "admin" || state.me?.role === "inspector";
}

function canEnterAssessment() {
  return isManager();
}

function canReview() {
  return isManager();
}

function showToast(message, type = "") {
  const toast = $("#toast");
  window.clearTimeout(state.toastTimer);
  toast.textContent = message;
  toast.className = `toast is-visible${type === "error" ? " is-error" : ""}`;
  state.toastTimer = window.setTimeout(() => {
    toast.classList.remove("is-visible");
  }, 4200);
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const method = (options.method || "GET").toUpperCase();
  if (method !== "GET" && state.csrfToken) {
    headers["X-CSRF-Token"] = state.csrfToken;
  }
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    method,
    headers,
  });
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();
  if (!response.ok) {
    const error = new Error(
      typeof payload === "string" ? payload : payload.error || "请求失败。",
    );
    error.status = response.status;
    error.code = payload?.code;
    throw error;
  }
  return payload;
}

async function initialize() {
  bindGlobalEvents();
  try {
    const session = await api("/api/me");
    if (!session.authenticated) {
      showLogin();
      return;
    }
    await enterApplication(session);
  } catch (error) {
    if (error.status !== 401) {
      showToast(error.message, "error");
    }
    showLogin();
  }
}

function showLogin() {
  state.me = null;
  $(".skip-link").href = "#login-view";
  $("#login-view").hidden = false;
  $("#app-view").hidden = true;
  document.body.classList.remove("is-locked");
  $("#login-username").focus();
}

async function enterApplication(session) {
  state.me = session.user;
  state.csrfToken = session.csrfToken;
  $("#login-view").hidden = true;
  $("#app-view").hidden = false;
  $("#header-user-name").textContent = session.user.displayName;
  $("#header-user-role").textContent = roleLabels[session.user.role] || session.user.role;
  $(".skip-link").href = "#app-main";
  $("#scope-label").textContent = isManager()
    ? "全部公司"
    : session.user.companyName || "本公司";
  $$(".nav-item[data-view-link='users']").forEach((item) => {
    item.hidden = session.user.role !== "admin";
  });
  const assessmentNav = $(".nav-item[data-view-link='assessment']");
  if (assessmentNav) assessmentNav.hidden = !canEnterAssessment();
  if (session.user.mustChangePassword) {
    setPasswordMode(true);
    await showView("password", true);
  } else {
    setPasswordMode(false);
    await showView("dashboard", true);
  }
}

function setPasswordMode(required) {
  if (state.me) state.me.mustChangePassword = required;
  $("#password-title").textContent = required ? "请修改初始密码" : "修改密码";
  $("#password-intro").textContent = required
    ? "首次登录需要设置新密码，完成后才能使用其他功能。"
    : "新密码至少8位，且不能与当前密码相同。";
  $("#leave-password").hidden = required;
  $$(".nav-item").forEach((item) => {
    if (item.dataset.viewLink !== "password") {
      item.disabled = required;
      item.setAttribute("aria-disabled", String(required));
    } else {
      item.disabled = false;
      item.removeAttribute("aria-disabled");
    }
  });
}

async function showView(name, force = false) {
  if (state.me?.mustChangePassword && name !== "password" && !force) {
    showToast("请先修改初始密码。", "error");
    name = "password";
  }
  const validViews = $$(".view").map((view) => view.dataset.view);
  if (!validViews.includes(name)) name = "dashboard";
  state.activeView = name;
  $$(".view").forEach((view) => {
    view.hidden = view.dataset.view !== name;
  });
  $$(".nav-item").forEach((item) => {
    item.classList.toggle("is-active", item.dataset.viewLink === name);
  });
  closeSidebar();
  if (name === "dashboard") await loadDashboard();
  if (name === "standards") await loadStandards();
  if (name === "assessment") await loadAssessmentView();
  if (name === "remediation") await loadRemediations();
  if (name === "analysis") await loadAnalysis();
  if (name === "issues") await loadIssues();
  if (name === "users") await loadUsers();
  $("#app-main").focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "auto" });
}

async function loadStandards() {
  const list = $("#standards-list");
  if (state.standards.length) {
    renderStandards(state.standards);
    return;
  }
  list.innerHTML = '<div class="loading-block">正在读取考核标准。</div>';
  try {
    const data = await api("/api/standards");
    state.standards = data.standards;
    renderStandards(state.standards);
  } catch (error) {
    list.innerHTML = `<div class="standards-empty">${escapeHtml(error.message)}</div>`;
  }
}

function renderStandards(standards) {
  const toc = $("#standards-toc");
  toc.innerHTML = standards
    .map(
      (standard) => `
        <button type="button" data-standard-jump="${standard.id}">
          <span>${String(standard.order).padStart(2, "0")}</span>
          <strong>${escapeHtml(standard.name)}</strong>
        </button>
      `,
    )
    .join("");
  renderStandardsList(standards);
  $("#standards-search-status").textContent =
    `显示全部${standards.length}项标准`;
}

function renderStandardsList(standards) {
  const list = $("#standards-list");
  if (!standards.length) {
    list.innerHTML =
      '<div class="standards-empty">没有找到匹配的考核标准，请尝试其他关键词。</div>';
    $("#standards-search-status").textContent = "未找到匹配标准";
    return;
  }
  list.innerHTML = standards
    .map(
      (standard) => `
        <article class="standard-card" id="standard-${standard.id}" data-standard-id="${standard.id}">
          <header class="standard-card__head">
            <span class="standard-card__number">${String(standard.order).padStart(2, "0")}</span>
            <div class="standard-card__title">
              <h2>${escapeHtml(standard.name)}</h2>
              <span>基础分 ${formatNumber(standard.baseScore, 0)} 分</span>
            </div>
            <div class="standard-card__score">
              <strong>${formatNumber(standard.baseScore, 0)} 分</strong>
              ${
                canEnterAssessment()
                  ? `<button class="btn btn--secondary btn--small" type="button" data-score-standard="${standard.id}">按此标准评分</button>`
                  : ""
              }
            </div>
          </header>
          <div class="standard-card__body">
            <section class="standard-section">
              <h3>检查要求</h3>
              <p>${escapeHtml(standard.standard)}</p>
            </section>
            <section class="standard-section">
              <h3>扣分口径</h3>
              <p>${escapeHtml(standard.deductionStandard)}</p>
            </section>
            <section class="standard-section standard-section--wide">
              <h3>细分扣分标准</h3>
              <p>${escapeHtml(standard.detailStandard)}</p>
            </section>
            <section class="standard-section standard-section--wide">
              <h3>建议验收材料</h3>
              <p class="evidence-text">${escapeHtml(standard.evidenceTemplate)}</p>
            </section>
          </div>
        </article>
      `,
    )
    .join("");
  if (state.standards.length && standards.length !== state.standards.length) {
    $("#standards-search-status").textContent =
      `找到${standards.length}项匹配标准`;
  }
}

function filterStandards(query) {
  const keyword = query.trim().toLowerCase();
  if (!keyword) {
    renderStandardsList(state.standards);
    $("#standards-search-status").textContent =
      `显示全部${state.standards.length}项标准`;
    return;
  }
  const filtered = state.standards.filter((standard) =>
    [
      standard.name,
      String(standard.order),
      standard.standard,
      standard.deductionStandard,
      standard.detailStandard,
      standard.evidenceTemplate,
    ]
      .join(" ")
      .toLowerCase()
      .includes(keyword),
  );
  renderStandardsList(filtered);
}

function closeSidebar() {
  $("#app-sidebar").classList.remove("is-open");
  $("#menu-button").setAttribute("aria-expanded", "false");
}

async function loadDashboard() {
  const target = $("#dashboard-kpis");
  target.innerHTML =
    '<div class="loading-block" style="grid-column:1/-1">正在读取考核数据。</div>';
  try {
    const data = await api("/api/dashboard");
    state.dashboard = data;
    state.companies = data.companies;
    state.criteria = data.criteria;
    renderDashboard();
    populateCompanySelects();
  } catch (error) {
    target.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div><strong>数据读取失败</strong><p>${escapeHtml(error.message)}</p></div></div>`;
  }
}

function renderDashboard() {
  const data = state.dashboard;
  if (!data) return;
  const completion = data.summary.totalItems
    ? data.summary.assessedItems / data.summary.totalItems
    : 0;
  $("#dashboard-kpis").innerHTML = `
    <article class="kpi-card kpi-card--accent">
      <span>评分完成率</span>
      <strong>${formatPercent(completion)}</strong>
      <small>${data.summary.assessedItems} / ${data.summary.totalItems} 个评分项</small>
    </article>
    <article class="kpi-card">
      <span>已记录问题</span>
      <strong>${data.summary.issues}</strong>
      <small>按检查项统计</small>
    </article>
    <article class="kpi-card">
      <span>待企业填报</span>
      <strong>${data.summary.pending}</strong>
      <small>整改任务</small>
    </article>
    <article class="kpi-card">
      <span>待审核整改</span>
      <strong>${data.summary.submitted}</strong>
      <small>需检查人员处理</small>
    </article>
    <article class="kpi-card">
      <span>审核通过</span>
      <strong>${data.summary.approved}</strong>
      <small>已闭环事项</small>
    </article>
  `;

  if (!data.ranked.length) {
    $("#ranking-list").innerHTML = `
      <div class="empty-state">
        <div>
          <strong>暂无最终得分</strong>
          <p>完成某家公司全部6项评分后，最终得分和排名会自动出现在这里。</p>
        </div>
      </div>
    `;
  } else {
    const maxScore = Math.max(...data.ranked.map((item) => item.finalScore), 10);
    $("#ranking-list").innerHTML = data.ranked
      .map(
        (item, index) => `
          <div class="ranking-row">
            <span class="ranking-row__number">${String(index + 1).padStart(2, "0")}</span>
            <span class="ranking-row__company">${escapeHtml(item.name)}</span>
            <span class="ranking-row__bar" aria-hidden="true"><span style="width:${Math.max(2, (item.finalScore / maxScore) * 100)}%"></span></span>
            <span class="ranking-row__score">${formatNumber(item.finalScore)}</span>
          </div>
        `,
      )
      .join("");
  }

  $("#company-progress").innerHTML = data.companies
    .map(
      (company) => `
        <div class="progress-item">
          <div class="progress-item__head">
            <strong>${escapeHtml(company.name)}</strong>
            <span>${company.assessedCount} / ${company.totalCount}</span>
          </div>
          <div class="progress-track" aria-label="${escapeHtml(company.name)}评分完成率${formatPercent(company.completion)}">
            <span style="width:${Math.round(company.completion * 100)}%"></span>
          </div>
          <div class="progress-meta">
            <span>问题 ${company.issues ?? "—"}</span>
            <span>待审核 ${company.remediation.submitted}</span>
            <span>已闭环 ${company.remediation.approved}</span>
          </div>
        </div>
      `,
    )
    .join("");
}

function populateCompanySelects() {
  const companies = state.companies || [];
  const allowed = isManager()
    ? companies
    : companies.filter((item) => item.id === Number(state.me.companyId));
  const optionMarkup = allowed
    .map(
      (company) =>
        `<option value="${company.id}">${escapeHtml(company.name)}</option>`,
    )
    .join("");
  $("#assessment-company").innerHTML = optionMarkup;
  $("#remediation-company").innerHTML = isManager()
    ? `<option value="">全部公司</option>${optionMarkup}`
    : optionMarkup;
  $("#new-user-company").innerHTML = companies
    .map(
      (company) =>
        `<option value="${company.id}">${escapeHtml(company.name)}</option>`,
    )
    .join("");
  if (!isManager()) {
    $("#remediation-company-field").hidden = true;
  }
  if (!state.selectedAssessmentCompanyId && allowed[0]) {
    state.selectedAssessmentCompanyId = allowed[0].id;
  }
  $("#assessment-company").value = String(state.selectedAssessmentCompanyId);
}

async function loadAssessmentView() {
  if (!canEnterAssessment()) {
    showView("dashboard");
    return;
  }
  if (!state.companies.length) await loadDashboard();
  const select = $("#assessment-company");
  const companyId = Number(select.value || state.selectedAssessmentCompanyId);
  if (!companyId) {
    $("#assessment-list").innerHTML =
      '<div class="empty-state"><div><strong>请选择公司</strong></div></div>';
    return;
  }
  state.selectedAssessmentCompanyId = companyId;
  $("#assessment-list").innerHTML = '<div class="loading-block">正在读取评分项。</div>';
  try {
    state.assessment = await api(`/api/assessments?companyId=${companyId}`);
    renderAssessment();
  } catch (error) {
    $("#assessment-list").innerHTML = `<div class="empty-state"><div><strong>评分读取失败</strong><p>${escapeHtml(error.message)}</p></div></div>`;
  }
}

function renderAssessment() {
  const data = state.assessment;
  if (!data) return;
  $("#assessment-list").innerHTML = data.rows
    .map(
      (row, index) => `
        <article class="assessment-card" data-assessment-row data-criterion-id="${row.criterionId}" data-base-score="${row.baseScore}">
          <div class="assessment-card__standard">
            <h2>
              <span class="criterion-number">${String(index + 1).padStart(2, "0")}</span>
              <span>${escapeHtml(row.criterionName)}</span>
            </h2>
            <p>${escapeHtml(row.standard)}</p>
            <div class="evidence-hint">
              <strong>验收材料：</strong>${escapeHtml(row.evidenceTemplate)}
            </div>
          </div>
          <div class="assessment-card__entry">
            <div class="assessment-entry-head">
              <label class="check-control">
                <input type="checkbox" data-assessed ${row.assessed ? "checked" : ""} />
                确认已评分
              </label>
              <span class="status-pill ${row.assessed ? "status-pill--complete" : "status-pill--neutral"}">
                ${row.assessed ? "已评分" : "待录入"}
              </span>
            </div>
            <div class="field">
              <label for="issue-${row.criterionId}">问题描述</label>
              <textarea id="issue-${row.criterionId}" data-issue placeholder="没有问题可填写“符合要求”">${escapeHtml(row.issue)}</textarea>
            </div>
            <div class="field">
              <label for="deduction-${row.criterionId}">扣分（0—${row.baseScore}分，可填0.5）</label>
              <input
                id="deduction-${row.criterionId}"
                data-deduction
                type="number"
                min="0"
                max="20"
                step="0.5"
                value="${Number(row.deduction || 0)}"
              />
            </div>
            <div class="score-calc">
              <div>
                <span>扣分</span>
                <strong data-score-deduction>${formatNumber(row.deduction, 1)}</strong>
              </div>
              <div>
                <span>条目得分</span>
                <strong data-score-value>${row.assessed ? formatNumber(row.score, 1) : "待评"}</strong>
              </div>
            </div>
            ${
              row.remediationId
                ? `<button class="btn btn--secondary btn--small" type="button" data-open-remediation="${row.remediationId}">查看整改任务</button>`
                : ""
            }
          </div>
        </article>
      `,
    )
    .join("");
  updateAssessmentSummary();
}

function updateAssessmentSummary() {
  const cards = $$("[data-assessment-row]", $("#assessment-list"));
  let assessed = 0;
  let raw = 0;
  cards.forEach((card) => {
    const base = Number(card.dataset.baseScore);
    const checked = $("[data-assessed]", card).checked;
    const deduction = Math.max(0, Number($("[data-deduction]", card).value) || 0);
    const score = Math.max(0, base - deduction);
    if (checked) {
      assessed += 1;
      raw += score;
    }
    $("[data-score-deduction]", card).textContent = deduction.toFixed(1);
    $("[data-score-value]", card).textContent = checked ? score.toFixed(1) : "待评";
  });
  const finalScore = assessed === 6 ? (raw / 12) * 10 : null;
  const summary = $("#assessment-summary");
  summary.innerHTML = `
    <div><span>完成进度</span><strong>${assessed} / 6</strong></div>
    <div><span>原始得分</span><strong>${raw.toFixed(2)} / 12</strong></div>
    <div><span>最终得分</span><strong>${finalScore === null ? "待完成" : finalScore.toFixed(2)}</strong></div>
  `;
}

async function saveAssessment() {
  const cards = $$("[data-assessment-row]", $("#assessment-list"));
  if (!cards.length) return;
  const items = cards.map((card) => ({
    criterionId: Number(card.dataset.criterionId),
    issue: $("[data-issue]", card).value.trim(),
    deduction: Number($("[data-deduction]", card).value) || 0,
    assessed: $("[data-assessed]", card).checked,
  }));
  const button = $("#save-assessment");
  button.disabled = true;
  button.textContent = "正在保存";
  try {
    await api(`/api/assessments/${state.selectedAssessmentCompanyId}`, {
      method: "PUT",
      body: JSON.stringify({ items }),
    });
    showToast("评分已保存，整改任务已同步。");
    await loadAssessmentView();
    await loadDashboard();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "保存评分";
  }
}

async function loadRemediations() {
  const list = $("#remediation-list");
  list.innerHTML = '<div class="loading-block">正在读取整改任务。</div>';
  const companyId =
    $("#remediation-company").value ||
    (isManager() ? "" : String(state.me.companyId));
  const status = $("#remediation-status").value;
  const params = new URLSearchParams();
  if (companyId) params.set("companyId", companyId);
  if (status) params.set("status", status);
  try {
    const data = await api(`/api/remediations?${params.toString()}`);
    state.remediations = data.items;
    renderRemediations();
  } catch (error) {
    list.innerHTML = `<div class="empty-state"><div><strong>整改任务读取失败</strong><p>${escapeHtml(error.message)}</p></div></div>`;
  }
}

function renderRemediations() {
  const list = $("#remediation-list");
  if (!state.remediations.length) {
    list.innerHTML = `
      <div class="empty-state">
        <div>
          <strong>当前筛选下没有整改任务</strong>
          <p>检查人员录入有扣分或问题描述的项目后，系统会自动生成整改单。</p>
        </div>
      </div>
    `;
    return;
  }
  list.innerHTML = state.remediations
    .map((item) => {
      const editable = item.status !== "approved" && item.status !== "submitted";
      const canUpload = editable;
      return `
        <article class="remediation-card ${item.status === "approved" ? "is-approved" : item.status === "returned" ? "is-returned" : ""}" data-remediation-card="${item.id}">
          <header class="remediation-head">
            <div>
              <div class="remediation-company">
                <strong>${escapeHtml(item.companyName)}</strong>
                <span>${escapeHtml(item.criterionName)}</span>
                <span class="status-pill ${statusClasses[item.status] || "status-pill--neutral"}">${statusLabels[item.status] || item.status}</span>
              </div>
              <h2>整改任务 #${item.id}</h2>
            </div>
            <div class="remediation-company">
              <span>扣分 ${formatNumber(item.deduction, 1)}</span>
              <span>期限 ${escapeHtml(item.dueDate)}</span>
            </div>
          </header>
          <div class="remediation-body">
            <section class="remediation-issue">
              <h3>检查问题</h3>
              <div class="issue-quote">${escapeHtml(item.issue || "检查发现不符合项。")}</div>
              <div class="issue-meta">
                <span>应准备材料：${escapeHtml(item.evidenceTemplate)}</span>
              </div>
              ${
                item.reviewNote
                  ? `<div class="review-note" style="margin-top:18px"><strong>审核意见：</strong>${escapeHtml(item.reviewNote)}</div>`
                  : ""
              }
            </section>
            <form class="remediation-form" data-remediation-form="${item.id}">
              <div class="field">
                <label for="measure-${item.id}">整改措施</label>
                <textarea id="measure-${item.id}" data-measure ${editable ? "" : "disabled"}>${escapeHtml(item.measure)}</textarea>
              </div>
              <div class="form-row">
                <div class="field">
                  <label for="owner-${item.id}">责任人</label>
                  <input id="owner-${item.id}" data-owner value="${escapeHtml(item.owner)}" ${editable ? "" : "disabled"} />
                </div>
                <div class="field">
                  <label for="due-${item.id}">完成期限</label>
                  <input id="due-${item.id}" data-due type="date" value="${escapeHtml(item.dueDate)}" ${editable ? "" : "disabled"} />
                </div>
              </div>
              <div class="evidence-block">
                <div class="evidence-heading">
                  <strong>整改照片与证据</strong>
                  <span>${item.evidence.length} 张</span>
                </div>
                <div class="evidence-grid">
                  ${
                    item.evidence.length
                      ? item.evidence
                          .map(
                            (photo) => `
                              <a class="evidence-item" href="${photo.url}" target="_blank" rel="noopener" aria-label="查看${escapeHtml(photo.originalName)}">
                                <img src="${photo.url}" alt="${escapeHtml(photo.originalName)}" loading="lazy" />
                              </a>
                            `,
                          )
                          .join("")
                      : '<div class="evidence-empty">尚未上传整改照片</div>'
                  }
                </div>
                ${
                  canUpload
                    ? `<button class="btn btn--secondary btn--small" type="button" data-upload-evidence="${item.id}">上传整改照片</button>`
                    : ""
                }
              </div>
              ${
                editable
                  ? `
                    <div class="form-actions">
                      <button class="btn btn--secondary" type="button" data-save-remediation="${item.id}">保存整改措施</button>
                      <button class="btn btn--primary" type="button" data-submit-remediation="${item.id}">提交审核</button>
                    </div>
                  `
                  : ""
              }
              ${
                canReview() && item.status === "submitted"
                  ? `
                    <div class="review-box">
                      <div class="field">
                        <label for="review-note-${item.id}">审核意见</label>
                        <textarea id="review-note-${item.id}" data-review-note placeholder="通过时可不填；退回时请说明补充要求"></textarea>
                      </div>
                      <div class="form-actions">
                        <button class="btn btn--primary" type="button" data-review-decision="approved" data-remediation-id="${item.id}">审核通过</button>
                        <button class="btn btn--danger" type="button" data-review-decision="returned" data-remediation-id="${item.id}">退回补充</button>
                      </div>
                    </div>
                  `
                  : ""
              }
              ${
                item.status === "submitted"
                  ? '<p class="form-status">材料已提交，等待检查人员审核。</p>'
                  : item.status === "approved"
                    ? `<p class="form-status is-success">已于 ${escapeHtml(item.reviewedAt?.slice(0, 10) || "")} 审核通过。</p>`
                    : ""
              }
            </form>
          </div>
        </article>
      `;
    })
    .join("");
}

function remediationFormData(remediationId) {
  const form = $(`[data-remediation-form="${remediationId}"]`);
  return {
    measure: $("[data-measure]", form)?.value.trim() || "",
    owner: $("[data-owner]", form)?.value.trim() || "",
    dueDate: $("[data-due]", form)?.value || "",
  };
}

async function saveRemediation(remediationId, submit = false) {
  const data = remediationFormData(remediationId);
  try {
    await api(`/api/remediations/${remediationId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
    if (submit) {
      await api(`/api/remediations/${remediationId}/submit`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showToast("整改材料已提交审核。");
    } else {
      showToast("整改措施已保存。");
    }
    await loadRemediations();
    await loadDashboard();
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function reviewRemediation(remediationId, decision) {
  const form = $(`[data-remediation-form="${remediationId}"]`);
  const note = $("[data-review-note]", form)?.value.trim() || "";
  try {
    await api(`/api/remediations/${remediationId}/review`, {
      method: "POST",
      body: JSON.stringify({ decision, note }),
    });
    showToast(decision === "approved" ? "整改任务已审核通过。" : "整改任务已退回。");
    await loadRemediations();
    await loadDashboard();
  } catch (error) {
    showToast(error.message, "error");
  }
}

function chooseEvidenceFile(remediationId) {
  state.pendingUploadRemediationId = remediationId;
  $("#evidence-file-input").value = "";
  $("#evidence-file-input").click();
}

async function compressImage(file) {
  if (file.size > 15 * 1024 * 1024) {
    throw new Error("原始照片不能超过15MB。");
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("无法读取照片。"));
    reader.readAsDataURL(file);
  });
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("照片格式无法识别。"));
    img.src = dataUrl;
  });
  const maxSide = 1600;
  const ratio = Math.min(1, maxSide / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * ratio));
  const height = Math.max(1, Math.round(image.height * ratio));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const outputType = file.type === "image/png" ? "image/png" : "image/jpeg";
  const output = canvas.toDataURL(outputType, 0.82);
  return {
    fileName: file.name,
    mimeType: outputType,
    dataBase64: output.split(",")[1],
  };
}

async function uploadEvidence(file) {
  const remediationId = state.pendingUploadRemediationId;
  if (!remediationId || !file) return;
  showToast("正在压缩并上传照片。");
  try {
    const payload = await compressImage(file);
    await api(`/api/remediations/${remediationId}/upload`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    showToast("整改照片已上传。");
    await loadRemediations();
    await loadDashboard();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    state.pendingUploadRemediationId = null;
    $("#evidence-file-input").value = "";
  }
}

async function loadIssues() {
  const list = $("#issue-list");
  list.innerHTML = '<div class="loading-block">正在生成问题记录。</div>';
  try {
    const data = await api("/api/remediations");
    state.remediations = data.items;
    if (!data.items.length) {
      list.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1">
          <div>
            <strong>暂无可展示的问题记录</strong>
            <p>评分录入后，有扣分或问题描述的项目会自动出现在这里。</p>
          </div>
        </div>
      `;
      return;
    }
    list.innerHTML = data.items
      .map(
        (item) => `
          <article class="issue-card">
            <div class="issue-card__top">
              <div>
                <div class="remediation-company">
                  <strong>${escapeHtml(item.companyName)}</strong>
                  <span class="status-pill ${statusClasses[item.status] || "status-pill--neutral"}">${statusLabels[item.status] || item.status}</span>
                </div>
                <h2>${escapeHtml(item.criterionName)}</h2>
              </div>
              <span class="status-pill status-pill--missing">扣${formatNumber(item.deduction, 1)}分</span>
            </div>
            <div class="issue-card__body">
              <p><strong>问题：</strong>${escapeHtml(item.issue || "检查发现不符合项。")}</p>
              <p class="issue-card__measure"><strong>整改建议：</strong>${escapeHtml(item.measure)}</p>
              <div>
                <button class="btn btn--secondary btn--small" type="button" data-download-issue="${item.id}">
                  下载问题图片
                </button>
              </div>
            </div>
          </article>
        `,
      )
      .join("");
  } catch (error) {
    list.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div><strong>问题记录读取失败</strong><p>${escapeHtml(error.message)}</p></div></div>`;
  }
}

async function loadAnalysis() {
  try {
    if (!state.dashboard) await loadDashboard();
    const companies = state.dashboard.companies;
    const detailed = await Promise.all(
      companies.map(async (company) => {
        const data = await api(`/api/assessments?companyId=${company.id}`);
        return { company, ...data };
      }),
    );
    await document.fonts.ready;
    drawRankingChart($("#ranking-chart"), state.dashboard.ranked);
    drawHeatmapChart($("#heatmap-chart"), detailed, state.dashboard.criteria);
    drawDeductionChart($("#deduction-chart"), detailed, state.dashboard.criteria);
  } catch (error) {
    showToast(error.message, "error");
  }
}

function setupCanvas(canvas) {
  const ctx = canvas.getContext("2d");
  const ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  const cssWidth = canvas.clientWidth || canvas.width;
  const logicalWidth = Number(canvas.getAttribute("width")) || 1120;
  const logicalHeight = Number(canvas.getAttribute("height")) || 560;
  canvas.width = Math.round(logicalWidth * ratio);
  canvas.height = Math.round(logicalHeight * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, logicalWidth, logicalHeight);
  return { ctx, width: logicalWidth, height: logicalHeight, ratio };
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, r);
}

function chartEmpty(ctx, width, height, text) {
  ctx.fillStyle = "#5d6470";
  ctx.font = '500 24px "Noto Sans SC", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText(text, width / 2, height / 2);
}

function drawRankingChart(canvas, ranked) {
  const { ctx, width, height } = setupCanvas(canvas);
  ctx.fillStyle = "#fafbfc";
  ctx.fillRect(0, 0, width, height);
  if (!ranked.length) {
    chartEmpty(ctx, width, height, "完成评分后将显示公司排名");
    return;
  }
  const margin = { top: 54, right: 80, bottom: 40, left: 185 };
  const chartWidth = width - margin.left - margin.right;
  const rowHeight = Math.min(74, (height - margin.top - margin.bottom) / ranked.length);
  const barHeight = 26;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ranked.forEach((item, index) => {
    const y = margin.top + index * rowHeight + rowHeight / 2;
    ctx.fillStyle = "#0b0c0e";
    ctx.font = '500 18px "Noto Sans SC", sans-serif';
    ctx.textAlign = "right";
    ctx.fillText(item.name, margin.left - 24, y, 150);
    ctx.fillStyle = "#e8eaef";
    roundedRect(ctx, margin.left, y - barHeight / 2, chartWidth, barHeight, 10);
    ctx.fill();
    const barWidth = Math.max(4, (item.finalScore / 10) * chartWidth);
    ctx.fillStyle = index === 0 ? "#1f2de6" : "#7d88e9";
    roundedRect(ctx, margin.left, y - barHeight / 2, barWidth, barHeight, 10);
    ctx.fill();
    ctx.fillStyle = "#0b0c0e";
    ctx.font = '500 18px "JetBrains Mono", monospace';
    ctx.textAlign = "left";
    ctx.fillText(item.finalScore.toFixed(2), margin.left + chartWidth + 18, y);
  });
}

function scoreFill(score) {
  if (score === null || score === undefined) return "#f2f3f6";
  const value = Number(score);
  if (value >= 1.75) return "#dcefe4";
  if (value >= 1.25) return "#eef1cf";
  if (value >= 0.75) return "#f7e8cf";
  return "#f6dfdc";
}

function scoreInk(score) {
  if (score === null || score === undefined) return "#8a909b";
  const value = Number(score);
  if (value >= 1.75) return "#176844";
  if (value >= 1.25) return "#56600e";
  if (value >= 0.75) return "#8a4e00";
  return "#a1231e";
}

function drawHeatmapChart(canvas, detailed, criteria) {
  const { ctx, width, height } = setupCanvas(canvas);
  ctx.fillStyle = "#fafbfc";
  ctx.fillRect(0, 0, width, height);
  if (!detailed.length || !criteria.length) {
    chartEmpty(ctx, width, height, "评分后显示检查项热力图");
    return;
  }
  const left = 245;
  const top = 105;
  const right = 30;
  const bottom = 36;
  const colWidth = (width - left - right) / detailed.length;
  const rowHeight = (height - top - bottom) / criteria.length;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = '500 15px "Noto Sans SC", sans-serif';
  detailed.forEach((item, index) => {
    ctx.fillStyle = "#3b414c";
    const label = item.company.name.replace("广安", "");
    ctx.fillText(label, left + index * colWidth + colWidth / 2, 62, colWidth - 18);
  });
  criteria.forEach((criterion, rowIndex) => {
    const y = top + rowIndex * rowHeight;
    ctx.textAlign = "left";
    ctx.fillStyle = "#0b0c0e";
    ctx.font = '500 15px "Noto Sans SC", sans-serif';
    ctx.fillText(criterion.name, 24, y + rowHeight / 2, 205);
    detailed.forEach((companyData, colIndex) => {
      const row = companyData.rows.find(
        (item) => item.criterionId === criterion.id,
      );
      const x = left + colIndex * colWidth;
      const score = row?.assessed ? row.score : null;
      ctx.fillStyle = scoreFill(score);
      roundedRect(ctx, x + 4, y + 5, colWidth - 8, rowHeight - 10, 9);
      ctx.fill();
      ctx.textAlign = "center";
      ctx.fillStyle = scoreInk(score);
      ctx.font = '500 14px "JetBrains Mono", monospace';
      ctx.fillText(
        score === null ? "—" : Number(score).toFixed(1),
        x + colWidth / 2,
        y + rowHeight / 2,
      );
    });
  });
}

function drawDeductionChart(canvas, detailed, criteria) {
  const { ctx, width, height } = setupCanvas(canvas);
  ctx.fillStyle = "#fafbfc";
  ctx.fillRect(0, 0, width, height);
  const values = criteria.map((criterion) => {
    let total = 0;
    for (const companyData of detailed) {
      const row = companyData.rows.find(
        (item) => item.criterionId === criterion.id && item.assessed,
      );
      total += Number(row?.deduction || 0);
    }
    return { name: criterion.name, total };
  });
  if (!values.some((item) => item.total > 0)) {
    chartEmpty(ctx, width, height, "录入扣分后显示问题分布");
    return;
  }
  const margin = { top: 45, right: 64, bottom: 34, left: 255 };
  const chartWidth = width - margin.left - margin.right;
  const rowHeight = (height - margin.top - margin.bottom) / values.length;
  const max = Math.max(...values.map((item) => item.total), 1);
  values.forEach((item, index) => {
    const y = margin.top + index * rowHeight + rowHeight / 2;
    ctx.fillStyle = "#0b0c0e";
    ctx.font = '500 16px "Noto Sans SC", sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(item.name, 24, y, 210);
    ctx.fillStyle = "#e8eaef";
    roundedRect(ctx, margin.left, y - 12, chartWidth, 24, 9);
    ctx.fill();
    ctx.fillStyle = index < 2 ? "#1f2de6" : "#8d96ea";
    roundedRect(
      ctx,
      margin.left,
      y - 12,
      Math.max(4, (item.total / max) * chartWidth),
      24,
      9,
    );
    ctx.fill();
    ctx.fillStyle = "#0b0c0e";
    ctx.font = '500 16px "JetBrains Mono", monospace';
    ctx.fillText(item.total.toFixed(1), width - margin.right + 10, y);
  });
}

function downloadCanvas(canvas, fileName) {
  canvas.toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, "image/png");
}

function wrapText(ctx, text, maxWidth) {
  const paragraphs = String(text || "").split(/\n+/);
  const lines = [];
  for (const paragraph of paragraphs) {
    let line = "";
    for (const character of paragraph) {
      const test = line + character;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = character;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    lines.push("");
  }
  return lines.slice(0, 13);
}

function drawIssueCard(item) {
  const canvas = document.createElement("canvas");
  const width = 1080;
  const height = 760;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#eef0f3";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  roundedRect(ctx, 48, 42, width - 96, height - 84, 26);
  ctx.fill();
  ctx.fillStyle = "#1f2de6";
  ctx.fillRect(48, 42, 12, height - 84);
  ctx.textAlign = "left";
  ctx.fillStyle = "#5d6470";
  ctx.font = '500 20px "JetBrains Mono", monospace';
  ctx.fillText("2026 / 安全生产检查问题记录", 96, 102);
  ctx.fillStyle = "#0b0c0e";
  ctx.font = '600 44px "Noto Sans SC", sans-serif';
  ctx.fillText(item.companyName, 96, 174, 740);
  ctx.textAlign = "right";
  ctx.fillStyle = "#a1231e";
  ctx.font = '500 24px "JetBrains Mono", monospace';
  ctx.fillText(`扣 ${Number(item.deduction).toFixed(1)} 分`, 980, 168);
  ctx.textAlign = "left";
  ctx.fillStyle = "#1f2de6";
  ctx.font = '600 28px "Noto Sans SC", sans-serif';
  ctx.fillText(item.criterionName, 96, 238, 880);
  ctx.fillStyle = "#5d6470";
  ctx.font = '500 18px "Noto Sans SC", sans-serif';
  ctx.fillText("问题描述", 96, 294);
  ctx.fillStyle = "#0b0c0e";
  ctx.font = '400 24px "Noto Sans SC", sans-serif';
  const issueLines = wrapText(ctx, item.issue || "检查发现不符合项。", 850);
  issueLines.forEach((line, index) => {
    ctx.fillText(line, 96, 340 + index * 36);
  });
  const issueHeight = Math.min(250, issueLines.length * 36 + 40);
  const nextY = 340 + issueHeight;
  ctx.fillStyle = "#5d6470";
  ctx.font = '500 18px "Noto Sans SC", sans-serif';
  ctx.fillText("整改建议", 96, nextY);
  ctx.fillStyle = "#242a35";
  ctx.font = '400 21px "Noto Sans SC", sans-serif';
  const measureLines = wrapText(ctx, item.measure, 860);
  measureLines.forEach((line, index) => {
    if (nextY + 42 + index * 31 < height - 90) {
      ctx.fillText(line, 96, nextY + 42 + index * 31);
    }
  });
  ctx.fillStyle = "#f3f4f7";
  roundedRect(ctx, 96, height - 118, width - 192, 46, 10);
  ctx.fill();
  ctx.fillStyle = "#5d6470";
  ctx.font = '500 16px "Noto Sans SC", sans-serif';
  ctx.fillText(
    `整改状态：${statusLabels[item.status] || item.status}    |    生成日期：${new Intl.DateTimeFormat("zh-CN").format(new Date())}`,
    116,
    height - 89,
  );
  return canvas;
}

async function downloadAnalysisImage() {
  await document.fonts.ready;
  const canvases = [
    $("#ranking-chart"),
    $("#heatmap-chart"),
    $("#deduction-chart"),
  ];
  const composite = document.createElement("canvas");
  composite.width = 1200;
  composite.height = 1540;
  const ctx = composite.getContext("2d");
  ctx.fillStyle = "#eef0f3";
  ctx.fillRect(0, 0, composite.width, composite.height);
  ctx.fillStyle = "#0b0c0e";
  ctx.font = '600 42px "Noto Sans SC", sans-serif';
  ctx.fillText("2026年安全生产检查考核问题分析", 54, 76);
  ctx.fillStyle = "#5d6470";
  ctx.font = '400 18px "Noto Sans SC", sans-serif';
  ctx.fillText(
    `生成日期：${new Intl.DateTimeFormat("zh-CN").format(new Date())}`,
    56,
    110,
  );
  let y = 140;
  for (const [index, canvas] of canvases.entries()) {
    ctx.fillStyle = "#ffffff";
    roundedRect(ctx, 36, y, 1128, 440, 18);
    ctx.fill();
    const sourceHeight = canvas.height;
    const sourceWidth = canvas.width;
    const ratio = Math.min(1088 / sourceWidth, 400 / sourceHeight);
    const drawWidth = sourceWidth * ratio;
    const drawHeight = sourceHeight * ratio;
    ctx.drawImage(
      canvas,
      56 + (1088 - drawWidth) / 2,
      y + 20 + (400 - drawHeight) / 2,
      drawWidth,
      drawHeight,
    );
    y += 460;
  }
  downloadCanvas(composite, "安全生产检查考核问题分析.png");
}

async function loadUsers() {
  if (state.me.role !== "admin") return;
  const tbody = $("#users-table-body");
  tbody.innerHTML =
    '<tr><td colspan="5">正在读取账户数据。</td></tr>';
  try {
    const data = await api("/api/users");
    state.users = data.users;
    tbody.innerHTML = data.users
      .map(
        (user) => `
          <tr>
            <td>${escapeHtml(user.displayName)}</td>
            <td><code>${escapeHtml(user.username)}</code></td>
            <td>${escapeHtml(roleLabels[user.role] || user.role)}</td>
            <td>${escapeHtml(user.companyName || "集团")}</td>
            <td><button class="btn btn--secondary btn--small" type="button" data-reset-user="${user.id}" data-reset-label="${escapeHtml(user.displayName)}">重置密码</button></td>
          </tr>
        `,
      )
      .join("");
  } catch (error) {
    tbody.innerHTML = `<tr><td colspan="5">${escapeHtml(error.message)}</td></tr>`;
  }
}

async function createUser(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const status = $("#create-user-status");
  status.textContent = "正在创建账户。";
  status.className = "form-status";
  const formData = new FormData(form);
  try {
    await api("/api/users", {
      method: "POST",
      body: JSON.stringify({
        displayName: formData.get("displayName"),
        username: formData.get("username"),
        password: formData.get("password"),
        role: formData.get("role"),
        companyId: Number(formData.get("companyId")) || null,
      }),
    });
    status.textContent = "账户已创建，首次登录时会要求修改密码。";
    status.className = "form-status is-success";
    form.reset();
    await loadUsers();
  } catch (error) {
    status.textContent = error.message;
    status.className = "form-status is-error";
  }
}

async function resetUserPassword(event) {
  event.preventDefault();
  if (!state.pendingResetUserId) return;
  const password = $("#reset-password-input").value;
  try {
    await api(`/api/users/${state.pendingResetUserId}/reset`, {
      method: "POST",
      body: JSON.stringify({ password }),
    });
    showToast("临时密码已重置，用户下次登录时必须修改。");
    $("#reset-password-form").hidden = true;
    $("#reset-password-input").value = "";
    state.pendingResetUserId = null;
    await loadUsers();
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function submitPassword(event) {
  event.preventDefault();
  const currentPassword = $("#current-password").value;
  const newPassword = $("#new-password").value;
  const confirmPassword = $("#confirm-password").value;
  const status = $("#password-status");
  status.textContent = "";
  status.className = "form-status";
  if (newPassword !== confirmPassword) {
    status.textContent = "两次输入的新密码不一致。";
    status.className = "form-status is-error";
    return;
  }
  try {
    await api("/api/password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    status.textContent = "密码已修改。";
    status.className = "form-status is-success";
    $("#password-form").reset();
    const required = Boolean(state.me.mustChangePassword);
    setPasswordMode(false);
    showToast("密码修改成功。");
    if (required) {
      await showView("dashboard", true);
    }
  } catch (error) {
    status.textContent = error.message;
    status.className = "form-status is-error";
  }
}

function bindGlobalEvents() {
  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const usernameInput = $("#login-username");
    const passwordInput = $("#login-password");
    const usernameError = $("#login-username-error");
    const passwordError = $("#login-password-error");
    const status = $("#login-status");
    usernameError.textContent = "";
    passwordError.textContent = "";
    usernameInput.removeAttribute("aria-invalid");
    passwordInput.removeAttribute("aria-invalid");
    status.textContent = "";
    status.className = "form-status";
    if (!usernameInput.value.trim()) {
      usernameError.textContent = "请输入账号。";
      usernameInput.setAttribute("aria-invalid", "true");
      usernameInput.focus();
      return;
    }
    if (!passwordInput.value) {
      passwordError.textContent = "请输入密码。";
      passwordInput.setAttribute("aria-invalid", "true");
      passwordInput.focus();
      return;
    }
    const button = $("button[type='submit']", event.currentTarget);
    button.disabled = true;
    button.textContent = "正在登录";
    status.textContent = "正在验证账号。";
    try {
      const login = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({
          username: usernameInput.value.trim(),
          password: passwordInput.value,
        }),
      });
      state.csrfToken = login.csrfToken;
      const session = await api("/api/me");
      session.csrfToken = login.csrfToken;
      await enterApplication(session);
      event.currentTarget.reset();
    } catch (error) {
      status.textContent = error.message;
      status.className = "form-status is-error";
      if (
        error.code === "INVALID_CREDENTIALS" ||
        error.status === 401 ||
        error.status === 429
      ) {
        passwordError.textContent = error.message;
        passwordInput.setAttribute("aria-invalid", "true");
        passwordInput.focus();
      }
    } finally {
      button.disabled = false;
      button.textContent = "登录工作台";
    }
  });

  $("#logout-button").addEventListener("click", async () => {
    try {
      await api("/api/logout", { method: "POST", body: JSON.stringify({}) });
    } catch {
      // The local session is cleared even if the server session already expired.
    }
    state.csrfToken = "";
    state.me = null;
    showLogin();
  });

  $$(".nav-item[data-view-link]").forEach((item) => {
    item.addEventListener("click", () => showView(item.dataset.viewLink));
  });
  $$("[data-view-link='dashboard'].app-brand").forEach((item) => {
    item.addEventListener("click", (event) => {
      event.preventDefault();
      showView("dashboard");
    });
  });

  $("#standards-search").addEventListener("input", (event) => {
    filterStandards(event.target.value);
  });
  $("#standards-search").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      filterStandards(event.currentTarget.value);
    }
  });
  $("#standards-search-button").addEventListener("click", () => {
    filterStandards($("#standards-search").value);
  });
  $("#standards-clear-search").addEventListener("click", () => {
    $("#standards-search").value = "";
    filterStandards("");
    $("#standards-search-status").textContent =
      `显示全部${state.standards.length}项标准`;
    $("#standards-search").focus();
  });
  $("#standards-toc").addEventListener("click", (event) => {
    const button = event.target.closest("[data-standard-jump]");
    if (!button) return;
    const target = document.getElementById(
      `standard-${button.dataset.standardJump}`,
    );
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
    target?.classList.add("is-highlighted");
    window.setTimeout(() => target?.classList.remove("is-highlighted"), 1400);
  });
  $("#standards-list").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-score-standard]");
    if (!button) return;
    const criterionId = Number(button.dataset.scoreStandard);
    await showView("assessment");
    const target = $(
      `[data-assessment-row][data-criterion-id="${criterionId}"]`,
    );
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.classList.add("is-highlighted");
    window.setTimeout(() => target?.classList.remove("is-highlighted"), 1800);
  });
  $("#print-standards").addEventListener("click", () => window.print());

  $("#menu-button").addEventListener("click", () => {
    const open = $("#app-sidebar").classList.toggle("is-open");
    $("#menu-button").setAttribute("aria-expanded", String(open));
    $("#menu-button").setAttribute(
      "aria-label",
      open ? "关闭功能菜单" : "打开功能菜单",
    );
  });

  $("#refresh-dashboard").addEventListener("click", () => loadDashboard());
  $("#assessment-company").addEventListener("change", async (event) => {
    state.selectedAssessmentCompanyId = Number(event.target.value);
    await loadAssessmentView();
  });
  $("#assessment-list").addEventListener("input", (event) => {
    const card = event.target.closest("[data-assessment-row]");
    if (!card) return;
    if (
      (event.target.matches("[data-issue]") ||
        event.target.matches("[data-deduction]")) &&
      !$("[data-assessed]", card).checked
    ) {
      $("[data-assessed]", card).checked = true;
    }
    updateAssessmentSummary();
  });
  $("#assessment-list").addEventListener("change", (event) => {
    if (event.target.matches("[data-assessed]")) updateAssessmentSummary();
  });
  $("#save-assessment").addEventListener("click", saveAssessment);
  $("#assessment-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-open-remediation]");
    if (!button) return;
    showView("remediation");
  });

  $("#refresh-remediations").addEventListener("click", () => loadRemediations());
  $("#remediation-company").addEventListener("change", loadRemediations);
  $("#remediation-status").addEventListener("change", loadRemediations);
  $("#remediation-list").addEventListener("click", async (event) => {
    const upload = event.target.closest("[data-upload-evidence]");
    if (upload) {
      chooseEvidenceFile(Number(upload.dataset.uploadEvidence));
      return;
    }
    const save = event.target.closest("[data-save-remediation]");
    if (save) {
      await saveRemediation(Number(save.dataset.saveRemediation));
      return;
    }
    const submit = event.target.closest("[data-submit-remediation]");
    if (submit) {
      await saveRemediation(Number(submit.dataset.submitRemediation), true);
      return;
    }
    const review = event.target.closest("[data-review-decision]");
    if (review) {
      await reviewRemediation(
        Number(review.dataset.remediationId),
        review.dataset.reviewDecision,
      );
    }
  });
  $("#evidence-file-input").addEventListener("change", (event) => {
    const [file] = event.target.files;
    if (file) uploadEvidence(file);
  });

  $("#refresh-issues").addEventListener("click", loadIssues);
  $("#issue-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-download-issue]");
    if (!button) return;
    const item = state.remediations.find(
      (row) => row.id === Number(button.dataset.downloadIssue),
    );
    if (!item) return;
    if (document.fonts?.ready) {
      document.fonts.ready.then(() => {
        downloadCanvas(
          drawIssueCard(item),
          `${item.companyName}-${item.criterionName}-问题记录.png`,
        );
      });
    }
  });
  $("#download-analysis").addEventListener("click", downloadAnalysisImage);

  $$("[data-export]").forEach((button) => {
    button.addEventListener("click", () => {
      const target =
        button.dataset.export === "assessment"
          ? "/api/export/assessment.csv"
          : "/api/export/remediation.csv";
      window.location.href = target;
    });
  });

  $("#create-user-form").addEventListener("submit", createUser);
  $("#new-user-role").addEventListener("change", (event) => {
    const noCompany = event.target.value === "inspector";
    $("#new-user-company").closest(".field").hidden = noCompany;
  });
  $("#users-table-body").addEventListener("click", (event) => {
    const button = event.target.closest("[data-reset-user]");
    if (!button) return;
    state.pendingResetUserId = Number(button.dataset.resetUser);
    $("#reset-password-form").hidden = false;
    $("#reset-user-label").textContent = `正在为 ${button.dataset.resetLabel} 设置临时密码。`;
    $("#reset-password-input").value = "";
    $("#reset-password-input").focus();
  });
  $("#reset-password-form").addEventListener("submit", resetUserPassword);
  $("#cancel-reset").addEventListener("click", () => {
    state.pendingResetUserId = null;
    $("#reset-password-form").hidden = true;
  });
  $("#password-form").addEventListener("submit", submitPassword);
  $("#leave-password").addEventListener("click", () => showView("dashboard"));
}

initialize();
