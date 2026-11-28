import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(rootDir, "public");
const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(rootDir, "data");
const uploadsDir = path.join(dataDir, "uploads");
const dbPath = path.join(dataDir, "safety-assessment.db");
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "0.0.0.0";

await fsp.mkdir(uploadsDir, { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    short_name TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS criteria (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sort_order INTEGER NOT NULL UNIQUE,
    name TEXT NOT NULL,
    base_score REAL NOT NULL DEFAULT 2,
    standard TEXT NOT NULL,
    deduction_standard TEXT NOT NULL DEFAULT '',
    detail_standard TEXT NOT NULL DEFAULT '',
    measure_template TEXT NOT NULL,
    evidence_template TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin','inspector','company_admin','company_user')),
    company_id INTEGER REFERENCES companies(id),
    must_change_password INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS assessments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    criterion_id INTEGER NOT NULL REFERENCES criteria(id) ON DELETE CASCADE,
    issue TEXT NOT NULL DEFAULT '',
    deduction REAL NOT NULL DEFAULT 0,
    assessed INTEGER NOT NULL DEFAULT 0,
    updated_by INTEGER REFERENCES users(id),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(company_id, criterion_id)
  );

  CREATE TABLE IF NOT EXISTS remediations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    assessment_id INTEGER NOT NULL UNIQUE REFERENCES assessments(id) ON DELETE CASCADE,
    measure TEXT NOT NULL DEFAULT '',
    owner TEXT NOT NULL DEFAULT '',
    due_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending_company'
      CHECK(status IN ('pending_company','submitted','approved','returned')),
    review_note TEXT NOT NULL DEFAULT '',
    company_edited INTEGER NOT NULL DEFAULT 0,
    submitted_at TEXT,
    reviewed_at TEXT,
    reviewed_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS evidence (
    id TEXT PRIMARY KEY,
    remediation_id INTEGER NOT NULL REFERENCES remediations(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    uploaded_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

const criterionColumns = db
  .prepare("PRAGMA table_info(criteria)")
  .all()
  .map((column) => column.name);
if (!criterionColumns.includes("deduction_standard")) {
  db.exec(
    "ALTER TABLE criteria ADD COLUMN deduction_standard TEXT NOT NULL DEFAULT ''",
  );
}
if (!criterionColumns.includes("detail_standard")) {
  db.exec(
    "ALTER TABLE criteria ADD COLUMN detail_standard TEXT NOT NULL DEFAULT ''",
  );
}

const criteriaSeed = [
  {
    name: "安全生产责任落实",
    standard:
      "建立安全生产责任体系，制定安全生产目标并层层签订安全生产和消防安全责任书；明确主要负责人为第一责任人，每季度听取、研究安全生产工作不少于1次。",
    deductionStandard:
      "未明确安全生产目标和全员安全生产责任制扣1分；未签订安全生产和消防安全责任书不得分；未明确主要负责人为第一责任人扣1分；每季度听取、研究安全生产工作不少于1次，缺失季度扣2分。其他不符合项酌情扣分。",
    detailStandard:
      "1. 未签发年度安全生产目标、方针扣1分。\n2. 未制定全员安全生产责任制扣2分；责任制未覆盖全部部门、岗位扣1分。\n3. 未签订责任书扣2分；未层层签订责任书扣1分。\n4. 全员安全生产责任制或其他文件未明确主要负责人为第一责任人扣1分。\n5. 安全生产工作会议或领导班子会议缺少一次安全生产工作内容扣2分。",
    measure:
      "修订并签发年度安全生产目标和全员安全生产责任制，明确主要负责人为第一责任人；补齐各部门、各岗位责任书；形成季度安全生产专题会议记录并跟踪议定事项。",
    evidence:
      "年度安全生产目标、全员安全生产责任制、各部门及岗位责任书、季度专题会议纪要。",
  },
  {
    name: "安全生产机构建设",
    standard:
      "成立安全生产管理机构，明确主管领导、责任部门和专兼职安全生产管理人员；管理架构以纸质文件明确并签章备案。",
    deductionStandard:
      "未明确主管领导、责任科室或专兼职安全管理人员，每缺少1项扣1分；管理机构图未以纸质文件签章或签字后备案扣2分。其他不符合项酌情扣分。",
    detailStandard:
      "1. 未明确主管领导、安全管理部门或专兼职安全管理人员，每缺少一项扣1分。\n2. 未保存纸质版加盖公章或主要负责人签字的安全生产管理机构图，扣2分。",
    measure:
      "完善安全生产管理机构任命文件，明确主管领导、责任部门和专兼职安全管理人员；更新签章后的管理架构图并完成备案，建立人员职责清单。",
    evidence:
      "机构设置或任命文件、签章管理架构图、专兼职人员名单、备案记录。",
  },
  {
    name: "安全生产制度建设",
    standard:
      "依据安全生产法律法规和公司实际，完善安全管理制度和生产安全事故应急预案；制度和预案应覆盖生产经营活动及较大风险。",
    deductionStandard:
      "管理制度每缺少1项扣1分；未按相关要求编制应急预案扣1分；每缺少1项相关应急预案扣1分；完全未制定应急预案扣2分。其他不符合项酌情扣分。",
    detailStandard:
      "制度至少覆盖：安全教育培训、安全检查、隐患排查治理、较大危险因素场所设备设施、安全投入与费用、危险作业、特种作业人员、劳动防护用品、安全奖惩、事故报告调查、消防安全、风险分级管控及本单位其他安全生产制度。\n1. 每缺少一项相关管理制度扣1分。\n2. 未按GB29639相关要求编制应急预案扣1分。\n3. 每缺少一项相关应急预案扣1分。\n4. 未制定应急预案扣2分。",
    measure:
      "对照法规和公司业务开展制度适用性评审，补齐缺失制度；按应急预案编制要求完善综合预案、专项预案和现场处置方案，完成审核发布和培训。",
    evidence:
      "制度清单、制度发布文件、适用性评审记录、应急预案及评审备案材料。",
  },
  {
    name: "安全生产宣传培训、演练",
    standard:
      "每半年至少组织1次安全生产教育培训和1次应急演练；新员工完成岗前培训；培训及演练档案齐全。",
    deductionStandard:
      "上下半年各至少组织1次培训和1次应急演练，每缺1次扣1分；新员工岗前培训每缺1人次扣1分；培训档案每缺1项扣0.5分；演练档案每缺1项扣0.5分。其他不符合项酌情扣分。",
    detailStandard:
      "1. 上半年、下半年各至少组织一次培训，缺少一次扣1分。\n2. 新员工岗前教育培训少一人扣1分。\n3. 年度教育培训档案应有培训计划、培训记录表、培训签到表、考核记录，每少一项扣0.5分。\n4. 上半年、下半年各至少组织一次应急演练，缺少一次扣1分。\n5. 演练档案应有演练方案、演练过程描述、演练评估总结、签到表，每缺少一项扣0.5分。",
    measure:
      "制定年度培训和演练计划，补齐上下半年培训、新员工岗前培训和应急演练；完善培训计划、记录、签到、考核及演练方案、过程、评估和总结。",
    evidence:
      "年度培训计划、培训签到和考核记录、新员工培训记录、演练方案、过程照片、评估总结。",
  },
  {
    name: "安全生产管理体系与专项整治",
    standard:
      "开展安全生产标准化和年度重点工作，建立隐患、培训、演练、投入、有限空间等台账；规范相关方安全协议；按月使用企安安开展隐患自查。",
    deductionStandard:
      "未开展安全生产标准化工作扣1分；未开展年度重点工作扣1分；核心安全台账每缺少1项扣1分；每缺少1份安全管理协议或合同缺少安全要求扣1分；未每月至少使用一次企安安自查，缺少一次扣1分。其他不符合项酌情扣分。",
    detailStandard:
      "1. 未开展安全生产标准化工作，如培训、工作计划等，扣1分。\n2. 未开展年度重点工作，如主要负责人带队检查、每年至少一次疏散演练、至少一次综合演练、重大隐患判定标准学习、教育培训等，扣1分。\n3. 隐患排查治理台账、教育培训台账、应急演练台账、安全投入台账、有限空间台账等，每缺少一项扣1分。\n4. 结合相关方台账，每缺少一份安全管理协议或在合同中缺少相关要求，扣1分。\n5. 未每月至少使用一次企安安开展隐患自查，缺少一次扣1分。",
    measure:
      "制定安全生产标准化和年度重点工作计划，补齐五类核心台账；逐份核对相关方合同和安全协议；建立企安安月度自查清单并留存截图和隐患闭环记录。",
    evidence:
      "标准化工作计划、年度重点工作记录、各类台账、相关方安全协议、企安安月度自查截图和整改闭环。",
  },
  {
    name: "年度计划总结与应急值班值守",
    standard:
      "制定年度安全生产工作计划及半年、年度总结并由主管领导签字；春节、两会、端午、劳动节、国庆节等重要时段按要求安排应急值班。",
    deductionStandard:
      "未制定年度安全生产工作计划扣1分；缺少半年或年度总结扣1分；总结未经主管领导签字审核扣1分；节假日应急值班表不全扣1分，缺少一份即扣1分。其他不符合项酌情扣分。",
    detailStandard:
      "1. 未制定年度安全生产工作计划扣1分。\n2. 缺少半年或年度安全生产工作总结扣1分。\n3. 安全生产工作总结未由主管领导签字审核扣1分。\n4. 节假日应急值班表不全扣1分，缺少一份即扣1分。",
    measure:
      "补齐年度安全生产工作计划、半年总结和年度总结，完善主管领导签批；按重要节假日建立值班表、交接记录和突发事件处置记录。",
    evidence:
      "年度工作计划、半年和年度总结、领导签批页、节假日值班表、交接班和处置记录。",
  },
];

const companySeed = [
  ["广安融盛", "融盛"],
  ["广安融信", "融信"],
  ["广安置地", "置地"],
  ["广安融丰", "融丰"],
  ["广安融通", "融通"],
  ["广安融达", "融达"],
];

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { hash, salt };
}

function temporaryPassword() {
  return `Aa1!${crypto.randomBytes(9).toString("base64url")}`;
}

function verifyPassword(password, salt, expectedHash) {
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function nowIso() {
  return new Date().toISOString();
}

function localDatePlusDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function seedDatabase() {
  const companyCount = db.prepare("SELECT COUNT(*) AS n FROM companies").get().n;
  if (!companyCount) {
    const insert = db.prepare(
      "INSERT INTO companies (name, short_name) VALUES (?, ?)",
    );
    for (const company of companySeed) insert.run(...company);
  }

  const upsertCriterion = db.prepare(`
    INSERT INTO criteria
      (sort_order, name, base_score, standard, deduction_standard,
       detail_standard, measure_template, evidence_template)
    VALUES (?, ?, 2, ?, ?, ?, ?, ?)
    ON CONFLICT(sort_order) DO UPDATE SET
      name = excluded.name,
      base_score = excluded.base_score,
      standard = excluded.standard,
      deduction_standard = excluded.deduction_standard,
      detail_standard = excluded.detail_standard,
      measure_template = excluded.measure_template,
      evidence_template = excluded.evidence_template
  `);
  criteriaSeed.forEach((item, index) => {
    upsertCriterion.run(
      index + 1,
      item.name,
      item.standard,
      item.deductionStandard,
      item.detailStandard,
      item.measure,
      item.evidence,
    );
  });

  const companyRows = db.prepare("SELECT * FROM companies ORDER BY id").all();
  const criterionRows = db.prepare("SELECT * FROM criteria ORDER BY sort_order").all();
  const assessmentInsert = db.prepare(`
    INSERT OR IGNORE INTO assessments (company_id, criterion_id)
    VALUES (?, ?)
  `);
  for (const company of companyRows) {
    for (const criterion of criterionRows) {
      assessmentInsert.run(company.id, criterion.id);
    }
  }

  const userCount = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  if (!userCount) {
    const userInsert = db.prepare(`
      INSERT INTO users
        (username, display_name, password_hash, password_salt, role, company_id, must_change_password)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);
    const defaults = [
      [
        "admin",
        "集团管理员",
        process.env.ADMIN_PASSWORD || temporaryPassword(),
        "admin",
        null,
      ],
      [
        "inspector",
        "安全检查员",
        process.env.INSPECTOR_PASSWORD || temporaryPassword(),
        "inspector",
        null,
      ],
    ];
    const companyAccounts = {
      广安融盛: "rongsheng",
      广安融信: "rongxin",
      广安置地: "zhidi",
      广安融丰: "rongfeng",
      广安融通: "rongtong",
      广安融达: "rongda",
    };
    const credentialLines = [
      "安全生产检查考核平台",
      "",
      "本文件由系统首次启动时生成。所有账户首次登录后必须修改密码。",
      "",
    ];
    for (const [username, displayName, password, role, companyId] of defaults) {
      const { hash, salt } = hashPassword(password);
      userInsert.run(username, displayName, hash, salt, role, companyId);
      credentialLines.push(displayName, `账号：${username}`, `初始密码：${password}`, "");
    }
    for (const company of companyRows) {
      const username = companyAccounts[company.name];
      const password = process.env.COMPANY_PASSWORD || temporaryPassword();
      const { hash, salt } = hashPassword(password);
      userInsert.run(
        username,
        `${company.short_name}安全管理员`,
        hash,
        salt,
        "company_admin",
        company.id,
      );
      credentialLines.push(
        company.name,
        `账号：${username}`,
        `初始密码：${password}`,
        "",
      );
    }
    fs.writeFileSync(
      path.join(dataDir, "initial-accounts.txt"),
      credentialLines.join("\r\n"),
      { encoding: "utf8", mode: 0o600 },
    );
    console.log(
      `首次启动账号已生成：${path.join(dataDir, "initial-accounts.txt")}`,
    );
  }
}

seedDatabase();

function audit(userId, action, entityType, entityId, details = "") {
  db.prepare(`
    INSERT INTO audit_log (user_id, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?)
  `).run(userId, action, entityType, String(entityId ?? ""), details);
}

function json(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    ...securityHeaders,
    ...extraHeaders,
  });
  res.end(body);
}

function fail(res, status, message, code = "REQUEST_ERROR") {
  json(res, status, { ok: false, error: message, code });
}

const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function parseCookies(req) {
  const result = {};
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      result[key] = decodeURIComponent(value);
    }
  }
  return result;
}

function tokenHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function getSession(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const hash = tokenHash(token);
  const row = db
    .prepare(`
      SELECT s.*, u.username, u.display_name, u.role, u.company_id, u.must_change_password,
             c.name AS company_name, c.short_name AS company_short_name
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN companies c ON c.id = u.company_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
    `)
    .get(hash, nowIso());
  if (!row) return null;
  return {
    tokenHash: hash,
    csrfToken: row.csrf_token,
    user: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      companyId: row.company_id,
      companyName: row.company_name,
      companyShortName: row.company_short_name,
      mustChangePassword: Boolean(row.must_change_password),
    },
  };
}

function requireAuth(req, res) {
  const session = getSession(req);
  if (!session) {
    fail(res, 401, "登录已失效，请重新登录。", "AUTH_REQUIRED");
    return null;
  }
  return session;
}

function requireWriteCsrf(req, res, session) {
  if (req.headers["x-csrf-token"] !== session.csrfToken) {
    fail(res, 403, "页面校验信息已失效，请刷新后重试。", "CSRF_INVALID");
    return false;
  }
  return true;
}

function canManageAll(user) {
  return user.role === "admin" || user.role === "inspector";
}

function canEnterAssessment(user) {
  return user.role === "admin" || user.role === "inspector";
}

function canReview(user) {
  return user.role === "admin" || user.role === "inspector";
}

function visibleCompanyId(session, requestedId) {
  if (canManageAll(session.user)) return Number(requestedId);
  return Number(session.user.companyId);
}

function assertCompanyAccess(session, companyId) {
  return canManageAll(session.user) || Number(session.user.companyId) === Number(companyId);
}

async function readJson(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const error = new Error("提交的数据超过允许大小。");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("提交的数据格式不正确。");
    error.statusCode = 400;
    throw error;
  }
}

function safeText(value, max = 1000) {
  return String(value ?? "").trim().slice(0, max);
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
}

function companyExists(companyId) {
  return Boolean(db.prepare("SELECT 1 FROM companies WHERE id = ?").get(Number(companyId)));
}

function getAssessmentRows(companyId) {
  return db
    .prepare(`
      SELECT a.*, c.name AS criterion_name, c.sort_order, c.base_score,
             c.standard, c.evidence_template,
             r.id AS remediation_id, r.status AS remediation_status
      FROM assessments a
      JOIN criteria c ON c.id = a.criterion_id
      LEFT JOIN remediations r ON r.assessment_id = a.id
      WHERE a.company_id = ?
      ORDER BY c.sort_order
    `)
    .all(Number(companyId))
    .map((row) => ({
      id: row.id,
      criterionId: row.criterion_id,
      criterionName: row.criterion_name,
      baseScore: row.base_score,
      standard: row.standard,
      evidenceTemplate: row.evidence_template,
      issue: row.issue,
      deduction: row.deduction,
      assessed: Boolean(row.assessed),
      score: row.assessed
        ? Math.max(0, Math.round((row.base_score - row.deduction) * 100) / 100)
        : null,
      remediationId: row.remediation_id,
      remediationStatus: row.remediation_status,
      updatedAt: row.updated_at,
    }));
}

function scoreCompany(companyId) {
  const rows = getAssessmentRows(companyId);
  const assessedCount = rows.filter((row) => row.assessed).length;
  const rawScore = rows.reduce((sum, row) => sum + (row.score ?? 0), 0);
  const deductions = rows.reduce(
    (sum, row) => sum + (row.assessed ? row.deduction : 0),
    0,
  );
  const complete = assessedCount === rows.length && rows.length > 0;
  return {
    rows,
    assessedCount,
    totalCount: rows.length,
    completion: rows.length ? assessedCount / rows.length : 0,
    rawScore: Math.round(rawScore * 100) / 100,
    finalScore: complete ? Math.round((rawScore / 12) * 1000) / 100 : null,
    deductions: Math.round(deductions * 100) / 100,
    complete,
  };
}

function remediationSummary(companyId) {
  return db
    .prepare(`
      SELECT
        SUM(CASE WHEN status = 'pending_company' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'submitted' THEN 1 ELSE 0 END) AS submitted,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
        SUM(CASE WHEN status = 'returned' THEN 1 ELSE 0 END) AS returned
      FROM remediations r
      JOIN assessments a ON a.id = r.assessment_id
      WHERE a.company_id = ?
    `)
    .get(Number(companyId));
}

function dashboardData(session) {
  const companies = db.prepare("SELECT * FROM companies ORDER BY id").all();
  const filtered = canManageAll(session.user)
    ? companies
    : companies.filter((c) => c.id === Number(session.user.companyId));
  const companyRows = filtered.map((company) => {
    const score = scoreCompany(company.id);
    const rem = remediationSummary(company.id);
    return {
      id: company.id,
      name: company.name,
      shortName: company.short_name,
      assessedCount: score.assessedCount,
      totalCount: score.totalCount,
      completion: score.completion,
      rawScore: score.rawScore,
      finalScore: score.finalScore,
      deductions: score.deductions,
      issues: countIssues(company.id),
      complete: score.complete,
      remediation: {
        pending: Number(rem.pending || 0),
        submitted: Number(rem.submitted || 0),
        approved: Number(rem.approved || 0),
        returned: Number(rem.returned || 0),
        total:
          Number(rem.pending || 0) +
          Number(rem.submitted || 0) +
          Number(rem.approved || 0) +
          Number(rem.returned || 0),
      },
    };
  });
  const ranked = companyRows
    .filter((row) => row.finalScore !== null)
    .sort((a, b) => b.finalScore - a.finalScore);
  return {
    companies: companyRows,
    ranked,
    criteria: db
      .prepare("SELECT id, sort_order, name, base_score FROM criteria ORDER BY sort_order")
      .all(),
    summary: {
      companies: companyRows.length,
      assessedItems: companyRows.reduce((n, c) => n + c.assessedCount, 0),
      totalItems: companyRows.reduce((n, c) => n + c.totalCount, 0),
      issues: companyRows.reduce((n, c) => n + countIssues(c.id), 0),
      pending: companyRows.reduce((n, c) => n + c.remediation.pending, 0),
      submitted: companyRows.reduce((n, c) => n + c.remediation.submitted, 0),
      approved: companyRows.reduce((n, c) => n + c.remediation.approved, 0),
      returned: companyRows.reduce((n, c) => n + c.remediation.returned, 0),
    },
  };
}

function countIssues(companyId) {
  return Number(
    db
      .prepare(`
        SELECT COUNT(*) AS n FROM assessments
        WHERE company_id = ? AND assessed = 1 AND deduction > 0
      `)
      .get(Number(companyId)).n,
  );
}

function remediationRows(session, companyId, status) {
  const conditions = [];
  const params = [];
  if (!canManageAll(session.user)) {
    conditions.push("a.company_id = ?");
    params.push(Number(session.user.companyId));
  } else if (companyId) {
    conditions.push("a.company_id = ?");
    params.push(Number(companyId));
  }
  if (status) {
    conditions.push("r.status = ?");
    params.push(status);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const rows = db
    .prepare(`
      SELECT r.*, a.issue, a.deduction, a.updated_at AS assessment_updated_at,
             c.id AS criterion_id, c.name AS criterion_name, c.evidence_template,
             co.id AS company_id, co.name AS company_name, co.short_name AS company_short_name
      FROM remediations r
      JOIN assessments a ON a.id = r.assessment_id
      JOIN criteria c ON c.id = a.criterion_id
      JOIN companies co ON co.id = a.company_id
      ${where}
      ORDER BY
        CASE r.status
          WHEN 'returned' THEN 1
          WHEN 'submitted' THEN 2
          WHEN 'pending_company' THEN 3
          ELSE 4
        END,
        r.due_date, r.updated_at DESC
    `)
    .all(...params);
  const evidenceStmt = db.prepare(
    "SELECT id, original_name, mime_type, size, note, created_at FROM evidence WHERE remediation_id = ? ORDER BY created_at DESC",
  );
  return rows.map((row) => ({
    id: row.id,
    assessmentId: row.assessment_id,
    companyId: row.company_id,
    companyName: row.company_name,
    companyShortName: row.company_short_name,
    criterionId: row.criterion_id,
    criterionName: row.criterion_name,
    issue: row.issue,
    deduction: row.deduction,
    measure: row.measure,
    owner: row.owner,
    dueDate: row.due_date,
    status: row.status,
    reviewNote: row.review_note,
    evidenceTemplate: row.evidence_template,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    updatedAt: row.updated_at,
    evidence: evidenceStmt.all(row.id).map((item) => ({
      id: item.id,
      originalName: item.original_name,
      mimeType: item.mime_type,
      size: item.size,
      note: item.note,
      createdAt: item.created_at,
      url: `/api/evidence/${item.id}`,
    })),
  }));
}

function makeMeasure(criterionName, issue) {
  const criterion = db
    .prepare("SELECT * FROM criteria WHERE name = ?")
    .get(criterionName);
  const base =
    criterion?.measure_template ||
    "对照检查标准补齐相关资料，明确责任人和完成期限，并上传整改前后证据。";
  const issueText = safeText(issue, 300);
  return issueText ? `${base}\n\n本次重点：${issueText}` : base;
}

function syncRemediation(assessmentId, userId) {
  const row = db
    .prepare(`
      SELECT a.*, c.name AS criterion_name, r.id AS remediation_id, r.status, r.company_edited
      FROM assessments a
      JOIN criteria c ON c.id = a.criterion_id
      LEFT JOIN remediations r ON r.assessment_id = a.id
      WHERE a.id = ?
    `)
    .get(Number(assessmentId));
  if (!row) return;
  const hasIssue = row.assessed && Number(row.deduction) > 0;
  if (!hasIssue) {
    if (row.remediation_id && row.status === "pending_company" && !row.company_edited) {
      const evidenceCount = db
        .prepare("SELECT COUNT(*) AS n FROM evidence WHERE remediation_id = ?")
        .get(row.remediation_id).n;
      if (!evidenceCount) {
        db.prepare("DELETE FROM remediations WHERE id = ?").run(row.remediation_id);
      }
    }
    return;
  }
  const deduction = Number(row.deduction || 0);
  const days = deduction >= 1.5 ? 7 : deduction >= 1 ? 15 : 30;
  const measure = makeMeasure(row.criterion_name, row.issue);
  if (!row.remediation_id) {
    db.prepare(`
      INSERT INTO remediations
        (assessment_id, measure, due_date, status, updated_at)
      VALUES (?, ?, ?, 'pending_company', ?)
    `).run(row.id, measure, localDatePlusDays(days), nowIso());
  } else if (!row.company_edited && row.status !== "approved") {
    db.prepare(`
      UPDATE remediations
      SET measure = ?, due_date = CASE
        WHEN status IN ('submitted','returned') THEN due_date
        ELSE ?
      END,
      updated_at = ?
      WHERE id = ?
    `).run(measure, localDatePlusDays(days), nowIso(), row.remediation_id);
  }
  audit(userId, "sync_remediation", "assessment", row.id);
}

function csvEscape(value) {
  let text = String(value ?? "");
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function buildAssessmentCsv(session) {
  const companies = canManageAll(session.user)
    ? db.prepare("SELECT * FROM companies ORDER BY id").all()
    : db
        .prepare("SELECT * FROM companies WHERE id = ?")
        .all(Number(session.user.companyId));
  const lines = [
    [
      "公司",
      "检查内容",
      "基础分",
      "问题描述",
      "扣分",
      "条目得分",
      "是否已评分",
      "整改状态",
    ].map(csvEscape).join(","),
  ];
  for (const company of companies) {
    const score = scoreCompany(company.id);
    for (const row of score.rows) {
      lines.push(
        [
          company.name,
          row.criterionName,
          row.baseScore,
          row.issue,
          row.assessed ? row.deduction : "",
          row.score ?? "",
          row.assessed ? "是" : "否",
          row.remediationStatus || "",
        ].map(csvEscape).join(","),
      );
    }
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

function buildRemediationCsv(session) {
  const rows = remediationRows(session);
  const lines = [
    [
      "公司",
      "检查内容",
      "问题描述",
      "扣分",
      "整改措施",
      "责任人",
      "完成期限",
      "状态",
      "审核意见",
      "证据数量",
    ].map(csvEscape).join(","),
  ];
  for (const row of rows) {
    lines.push(
      [
        row.companyName,
        row.criterionName,
        row.issue,
        row.deduction,
        row.measure,
        row.owner,
        row.dueDate,
        row.status,
        row.reviewNote,
        row.evidence.length,
      ].map(csvEscape).join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

function serveDownload(res, fileName, content, contentType) {
  const body = Buffer.from(content);
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    ...securityHeaders,
  });
  res.end(body);
}

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

async function serveStatic(req, res, pathname) {
  let requestPath = pathname === "/" ? "/index.html" : pathname;
  requestPath = decodeURIComponent(requestPath);
  const target = path.resolve(publicDir, `.${requestPath}`);
  if (!target.startsWith(publicDir)) {
    fail(res, 403, "禁止访问该路径。");
    return;
  }
  let stat;
  try {
    stat = await fsp.stat(target);
  } catch {
    fail(res, 404, "页面不存在。");
    return;
  }
  if (!stat.isFile()) {
    fail(res, 404, "页面不存在。");
    return;
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "Content-Type": mimeTypes[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": [".html", ".js", ".css"].includes(ext)
      ? "no-cache, no-store, must-revalidate"
      : "public, max-age=3600",
    ...securityHeaders,
  });
  fs.createReadStream(target).pipe(res);
}

const loginAttempts = new Map();

function loginLimited(key) {
  const item = loginAttempts.get(key);
  if (!item) return false;
  if (Date.now() - item.first > 15 * 60 * 1000) {
    loginAttempts.delete(key);
    return false;
  }
  return item.count >= 8;
}

function recordLoginFailure(key) {
  const current = loginAttempts.get(key);
  if (!current) {
    loginAttempts.set(key, { count: 1, first: Date.now() });
  } else {
    current.count += 1;
  }
}

async function handleLogin(req, res) {
  const body = await readJson(req, 64 * 1024);
  const username = safeText(body.username, 80);
  const password = String(body.password || "");
  if (!username || !password) {
    fail(res, 400, "请输入账号和密码。");
    return;
  }
  const remote = req.socket.remoteAddress || "";
  const key = `${remote}:${username.toLowerCase()}`;
  if (loginLimited(key)) {
    fail(res, 429, "密码错误次数过多，请15分钟后再试。");
    return;
  }
  const user = db
    .prepare("SELECT * FROM users WHERE username = ? AND active = 1")
    .get(username);
  if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
    recordLoginFailure(key);
    fail(res, 401, "账号或密码错误。", "INVALID_CREDENTIALS");
    return;
  }
  loginAttempts.delete(key);
  const token = crypto.randomBytes(32).toString("base64url");
  const csrfToken = crypto.randomBytes(24).toString("base64url");
  const expires = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(nowIso());
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash(token), user.id, csrfToken, expires);
  audit(user.id, "login", "user", user.id);
  json(
    res,
    200,
    {
      ok: true,
      csrfToken,
      mustChangePassword: Boolean(user.must_change_password),
    },
    {
      "Set-Cookie": `sid=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`,
    },
  );
}

async function handleLogout(req, res, session) {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(session.tokenHash);
  audit(session.user.id, "logout", "user", session.user.id);
  json(
    res,
    200,
    { ok: true },
    { "Set-Cookie": "sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" },
  );
}

async function changePassword(req, res, session) {
  if (!requireWriteCsrf(req, res, session)) return;
  const body = await readJson(req, 64 * 1024);
  const currentPassword = String(body.currentPassword || "");
  const newPassword = String(body.newPassword || "");
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(session.user.id);
  if (!verifyPassword(currentPassword, user.password_salt, user.password_hash)) {
    fail(res, 400, "当前密码不正确。", "CURRENT_PASSWORD_INVALID");
    return;
  }
  if (newPassword.length < 8) {
    fail(res, 400, "新密码至少需要8位。", "WEAK_PASSWORD");
    return;
  }
  if (newPassword === currentPassword) {
    fail(res, 400, "新密码不能与当前密码相同。");
    return;
  }
  const { hash, salt } = hashPassword(newPassword);
  db.prepare(`
    UPDATE users
    SET password_hash = ?, password_salt = ?, must_change_password = 0
    WHERE id = ?
  `).run(hash, salt, session.user.id);
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").run(
    session.user.id,
    session.tokenHash,
  );
  audit(session.user.id, "change_password", "user", session.user.id);
  json(res, 200, { ok: true });
}

function handleAssessmentGet(session, companyId, res) {
  if (
    !canManageAll(session.user) &&
    Number(companyId) &&
    Number(companyId) !== Number(session.user.companyId)
  ) {
    fail(res, 403, "不能访问该公司的数据。");
    return;
  }
  const id = visibleCompanyId(session, companyId || session.user.companyId);
  if (!id || !assertCompanyAccess(session, id)) {
    fail(res, 403, "不能访问该公司的数据。");
    return;
  }
  const company = db.prepare("SELECT * FROM companies WHERE id = ?").get(id);
  if (!company) {
    fail(res, 404, "公司不存在。");
    return;
  }
  const score = scoreCompany(id);
  json(res, 200, {
    ok: true,
    company: { id: company.id, name: company.name, shortName: company.short_name },
    ...score,
  });
}

async function handleAssessmentPut(req, res, session, companyId) {
  if (!requireWriteCsrf(req, res, session)) return;
  if (!canEnterAssessment(session.user)) {
    fail(res, 403, "当前账户没有评分录入权限。", "FORBIDDEN");
    return;
  }
  if (!companyExists(companyId)) {
    fail(res, 404, "公司不存在。");
    return;
  }
  const body = await readJson(req, 1024 * 1024);
  if (!Array.isArray(body.items)) {
    fail(res, 400, "评分数据不完整。");
    return;
  }
  const criterionIds = new Set(
    db.prepare("SELECT id FROM criteria").all().map((row) => row.id),
  );
  const update = db.prepare(`
    UPDATE assessments
    SET issue = ?, deduction = ?, assessed = ?, updated_by = ?, updated_at = ?
    WHERE company_id = ? AND criterion_id = ?
  `);
  db.exec("BEGIN");
  try {
    for (const item of body.items) {
      const criterionId = Number(item.criterionId);
      if (!criterionIds.has(criterionId)) continue;
      const issue = safeText(item.issue, 3000);
      const assessed = Boolean(item.assessed);
      let deduction = Number(item.deduction);
      if (!Number.isFinite(deduction) || deduction < 0) {
        deduction = 0;
      }
      deduction = Math.min(20, Math.round(deduction * 2) / 2);
      update.run(
        issue,
        deduction,
        assessed ? 1 : 0,
        session.user.id,
        nowIso(),
        Number(companyId),
        criterionId,
      );
      const row = db
        .prepare(
          "SELECT id FROM assessments WHERE company_id = ? AND criterion_id = ?",
        )
        .get(Number(companyId), criterionId);
      syncRemediation(row.id, session.user.id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  audit(session.user.id, "save_assessment", "company", companyId);
  handleAssessmentGet(session, companyId, res);
}

async function handleRemediationPut(req, res, session, remediationId) {
  if (!requireWriteCsrf(req, res, session)) return;
  const row = db
    .prepare(`
      SELECT r.*, a.company_id
      FROM remediations r
      JOIN assessments a ON a.id = r.assessment_id
      WHERE r.id = ?
    `)
    .get(remediationId);
  if (!row) {
    fail(res, 404, "整改任务不存在。");
    return;
  }
  if (!assertCompanyAccess(session, row.company_id)) {
    fail(res, 403, "不能修改其他公司的整改任务。");
    return;
  }
  if (row.status === "approved") {
    fail(res, 409, "该项已审核通过，不能继续修改。");
    return;
  }
  const body = await readJson(req, 256 * 1024);
  const measure = safeText(body.measure, 6000);
  const owner = safeText(body.owner, 80);
  const dueDate = String(body.dueDate || "");
  if (!measure) {
    fail(res, 400, "请填写整改措施。");
    return;
  }
  if (!validDate(dueDate)) {
    fail(res, 400, "请选择有效的整改期限。");
    return;
  }
  const status = row.status === "submitted" ? "returned" : row.status;
  db.prepare(`
    UPDATE remediations
    SET measure = ?, owner = ?, due_date = ?, status = ?,
        company_edited = 1, updated_at = ?
    WHERE id = ?
  `).run(measure, owner, dueDate, status, nowIso(), remediationId);
  audit(session.user.id, "save_remediation", "remediation", remediationId);
  json(res, 200, { ok: true });
}

function validateImage(buffer, mimeType) {
  if (mimeType === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (mimeType === "image/webp") {
    return (
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

async function handleEvidenceUpload(req, res, session, remediationId) {
  if (!requireWriteCsrf(req, res, session)) return;
  const row = db
    .prepare(`
      SELECT r.*, a.company_id
      FROM remediations r
      JOIN assessments a ON a.id = r.assessment_id
      WHERE r.id = ?
    `)
    .get(remediationId);
  if (!row) {
    fail(res, 404, "整改任务不存在。");
    return;
  }
  if (!assertCompanyAccess(session, row.company_id)) {
    fail(res, 403, "不能为其他公司上传材料。");
    return;
  }
  if (row.status === "approved") {
    fail(res, 409, "该项已审核通过，不能继续上传。");
    return;
  }
  const body = await readJson(req, 9 * 1024 * 1024);
  const mimeType = String(body.mimeType || "");
  const fileName =
    safeText(body.fileName, 200).replace(/[\r\n"]/g, "_") || "整改照片";
  const note = safeText(body.note, 300);
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) {
    fail(res, 400, "仅支持 JPG、PNG 或 WebP 图片。");
    return;
  }
  let buffer;
  try {
    buffer = Buffer.from(String(body.dataBase64 || ""), "base64");
  } catch {
    fail(res, 400, "图片数据不正确。");
    return;
  }
  if (!buffer.length || !validateImage(buffer, mimeType)) {
    fail(res, 400, "图片文件内容不正确。");
    return;
  }
  if (buffer.length > 6 * 1024 * 1024) {
    fail(res, 413, "单张照片不能超过6MB。");
    return;
  }
  const id = crypto.randomUUID();
  const ext = mimeType === "image/png" ? ".png" : mimeType === "image/webp" ? ".webp" : ".jpg";
  const folder = path.join(uploadsDir, String(remediationId));
  await fsp.mkdir(folder, { recursive: true });
  const storedName = `${id}${ext}`;
  await fsp.writeFile(path.join(folder, storedName), buffer, { flag: "wx" });
  db.prepare(`
    INSERT INTO evidence
      (id, remediation_id, original_name, stored_name, mime_type, size, note, uploaded_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    remediationId,
    fileName,
    storedName,
    mimeType,
    buffer.length,
    note,
    session.user.id,
  );
  db.prepare(`
    UPDATE remediations
    SET status = CASE WHEN status = 'submitted' THEN 'returned' ELSE status END,
        company_edited = 1, updated_at = ?
    WHERE id = ?
  `).run(nowIso(), remediationId);
  audit(session.user.id, "upload_evidence", "remediation", remediationId, fileName);
  json(res, 200, { ok: true, id });
}

async function handleEvidenceDelete(req, res, session, evidenceId) {
  if (!requireWriteCsrf(req, res, session)) return;
  const row = db
    .prepare(`
      SELECT e.*, r.status, r.id AS remediation_id, a.company_id
      FROM evidence e
      JOIN remediations r ON r.id = e.remediation_id
      JOIN assessments a ON a.id = r.assessment_id
      WHERE e.id = ?
    `)
    .get(evidenceId);
  if (!row) {
    fail(res, 404, "照片不存在。");
    return;
  }
  if (!assertCompanyAccess(session, row.company_id)) {
    fail(res, 403, "不能删除其他公司的照片。");
    return;
  }
  if (row.status === "approved") {
    fail(res, 409, "已审核通过的材料不能删除。");
    return;
  }
  const filePath = path.join(
    uploadsDir,
    String(row.remediation_id),
    row.stored_name,
  );
  await fsp.unlink(filePath).catch(() => {});
  db.prepare("DELETE FROM evidence WHERE id = ?").run(evidenceId);
  audit(session.user.id, "delete_evidence", "remediation", row.remediation_id, evidenceId);
  json(res, 200, { ok: true });
}

function serveEvidence(req, res, session, evidenceId) {
  const row = db
    .prepare(`
      SELECT e.*, r.id AS remediation_id, a.company_id
      FROM evidence e
      JOIN remediations r ON r.id = e.remediation_id
      JOIN assessments a ON a.id = r.assessment_id
      WHERE e.id = ?
    `)
    .get(evidenceId);
  if (!row || !assertCompanyAccess(session, row.company_id)) {
    fail(res, 404, "照片不存在。");
    return;
  }
  const filePath = path.join(
    uploadsDir,
    String(row.remediation_id),
    row.stored_name,
  );
  if (!fs.existsSync(filePath)) {
    fail(res, 404, "照片文件不存在。");
    return;
  }
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    "Content-Type": row.mime_type,
    "Content-Length": stat.size,
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(row.original_name)}`,
    "Cache-Control": "private, max-age=300",
    ...securityHeaders,
  });
  fs.createReadStream(filePath).pipe(res);
}

async function submitRemediation(req, res, session, remediationId) {
  if (!requireWriteCsrf(req, res, session)) return;
  const row = db
    .prepare(`
      SELECT r.*, a.company_id
      FROM remediations r
      JOIN assessments a ON a.id = r.assessment_id
      WHERE r.id = ?
    `)
    .get(remediationId);
  if (!row || !assertCompanyAccess(session, row.company_id)) {
    fail(res, 404, "整改任务不存在。");
    return;
  }
  if (row.status === "approved") {
    fail(res, 409, "该项已审核通过。");
    return;
  }
  if (!safeText(row.measure) || !safeText(row.owner) || !validDate(row.due_date)) {
    fail(res, 400, "请先填写整改措施、责任人和完成期限。");
    return;
  }
  const evidenceCount = db
    .prepare("SELECT COUNT(*) AS n FROM evidence WHERE remediation_id = ?")
    .get(remediationId).n;
  if (!evidenceCount) {
    fail(res, 400, "请至少上传一张整改照片。");
    return;
  }
  db.prepare(`
    UPDATE remediations
    SET status = 'submitted', submitted_at = ?, updated_at = ?
    WHERE id = ?
  `).run(nowIso(), nowIso(), remediationId);
  audit(session.user.id, "submit_remediation", "remediation", remediationId);
  json(res, 200, { ok: true });
}

async function reviewRemediation(req, res, session, remediationId) {
  if (!requireWriteCsrf(req, res, session)) return;
  if (!canReview(session.user)) {
    fail(res, 403, "当前账户没有审核权限。");
    return;
  }
  const row = db.prepare("SELECT * FROM remediations WHERE id = ?").get(remediationId);
  if (!row) {
    fail(res, 404, "整改任务不存在。");
    return;
  }
  if (row.status !== "submitted") {
    fail(res, 409, "只有已提交的整改任务可以审核。");
    return;
  }
  const body = await readJson(req, 128 * 1024);
  const decision = body.decision === "approved" ? "approved" : "returned";
  const note = safeText(body.note, 1000);
  if (decision === "returned" && !note) {
    fail(res, 400, "退回时必须填写审核意见。");
    return;
  }
  db.prepare(`
    UPDATE remediations
    SET status = ?, review_note = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ?
    WHERE id = ?
  `).run(decision, note, nowIso(), session.user.id, nowIso(), remediationId);
  audit(session.user.id, decision === "approved" ? "approve_remediation" : "return_remediation", "remediation", remediationId, note);
  json(res, 200, { ok: true });
}

function handleUsersGet(res, session) {
  if (session.user.role !== "admin") {
    fail(res, 403, "只有集团管理员可以管理账户。");
    return;
  }
  const rows = db
    .prepare(`
      SELECT u.id, u.username, u.display_name, u.role, u.company_id, u.active,
             u.must_change_password, u.created_at, c.name AS company_name
      FROM users u
      LEFT JOIN companies c ON c.id = u.company_id
      ORDER BY
        CASE u.role
          WHEN 'admin' THEN 1
          WHEN 'inspector' THEN 2
          WHEN 'company_admin' THEN 3
          ELSE 4
        END,
        c.id, u.id
    `)
    .all();
  json(res, 200, {
    ok: true,
    users: rows.map((row) => ({
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      companyId: row.company_id,
      companyName: row.company_name,
      active: Boolean(row.active),
      mustChangePassword: Boolean(row.must_change_password),
      createdAt: row.created_at,
    })),
  });
}

async function handleUserCreate(req, res, session) {
  if (!requireWriteCsrf(req, res, session)) return;
  if (session.user.role !== "admin") {
    fail(res, 403, "只有集团管理员可以创建账户。");
    return;
  }
  const body = await readJson(req, 64 * 1024);
  const username = safeText(body.username, 40).toLowerCase();
  const displayName = safeText(body.displayName, 60);
  const password = String(body.password || "");
  const role = ["inspector", "company_admin", "company_user"].includes(body.role)
    ? body.role
    : "company_user";
  const companyId = body.companyId ? Number(body.companyId) : null;
  if (!/^[a-z0-9_.-]{3,40}$/.test(username)) {
    fail(res, 400, "账号需使用3至40位英文小写字母、数字、点、下划线或短横线。");
    return;
  }
  if (!displayName) {
    fail(res, 400, "请填写显示名称。");
    return;
  }
  if (password.length < 8) {
    fail(res, 400, "初始密码至少需要8位。");
    return;
  }
  if (role !== "inspector" && (!companyId || !companyExists(companyId))) {
    fail(res, 400, "企业账户必须选择所属公司。");
    return;
  }
  if (db.prepare("SELECT 1 FROM users WHERE username = ?").get(username)) {
    fail(res, 409, "该账号已存在。");
    return;
  }
  const { hash, salt } = hashPassword(password);
  const result = db.prepare(`
    INSERT INTO users
      (username, display_name, password_hash, password_salt, role, company_id, must_change_password)
    VALUES (?, ?, ?, ?, ?, ?, 1)
  `).run(username, displayName, hash, salt, role, role === "inspector" ? null : companyId);
  audit(session.user.id, "create_user", "user", result.lastInsertRowid, username);
  json(res, 200, { ok: true, id: Number(result.lastInsertRowid) });
}

async function handleUserReset(req, res, session, userId) {
  if (!requireWriteCsrf(req, res, session)) return;
  if (session.user.role !== "admin") {
    fail(res, 403, "只有集团管理员可以重置密码。");
    return;
  }
  const target = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  if (!target) {
    fail(res, 404, "账户不存在。");
    return;
  }
  if (target.role === "admin" && target.id !== session.user.id) {
    fail(res, 403, "不能重置其他管理员账户。");
    return;
  }
  const body = await readJson(req, 64 * 1024);
  const password = String(body.password || "");
  if (password.length < 8) {
    fail(res, 400, "临时密码至少需要8位。");
    return;
  }
  const { hash, salt } = hashPassword(password);
  db.prepare(`
    UPDATE users
    SET password_hash = ?, password_salt = ?, must_change_password = 1
    WHERE id = ?
  `).run(hash, salt, userId);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
  audit(session.user.id, "reset_password", "user", userId);
  json(res, 200, { ok: true });
}

async function routeApi(req, res, url) {
  const pathname = url.pathname;
  if (pathname === "/api/login" && req.method === "POST") {
    await handleLogin(req, res);
    return;
  }
  if (pathname === "/api/me" && req.method === "GET") {
    const session = getSession(req);
    if (!session) {
      json(res, 200, { ok: false, authenticated: false });
      return;
    }
    json(res, 200, {
      ok: true,
      authenticated: true,
      user: session.user,
      csrfToken: session.csrfToken,
    });
    return;
  }
  const session = requireAuth(req, res);
  if (!session) return;
  const { user } = session;

  if (pathname === "/api/logout" && req.method === "POST") {
    if (!requireWriteCsrf(req, res, session)) return;
    await handleLogout(req, res, session);
    return;
  }
  if (pathname === "/api/password" && req.method === "POST") {
    await changePassword(req, res, session);
    return;
  }
  if (user.mustChangePassword) {
    fail(
      res,
      428,
      "首次登录需要先修改初始密码。",
      "PASSWORD_CHANGE_REQUIRED",
    );
    return;
  }
  if (pathname === "/api/standards" && req.method === "GET") {
    json(res, 200, {
      ok: true,
      standards: db
        .prepare(`
          SELECT id, sort_order, name, base_score, standard,
                 deduction_standard, detail_standard, evidence_template
          FROM criteria
          ORDER BY sort_order
        `)
        .all()
        .map((row) => ({
          id: row.id,
          order: row.sort_order,
          name: row.name,
          baseScore: row.base_score,
          standard: row.standard,
          deductionStandard: row.deduction_standard,
          detailStandard: row.detail_standard,
          evidenceTemplate: row.evidence_template,
        })),
    });
    return;
  }
  if (pathname === "/api/dashboard" && req.method === "GET") {
    json(res, 200, { ok: true, ...dashboardData(session) });
    return;
  }
  if (pathname === "/api/assessments" && req.method === "GET") {
    handleAssessmentGet(
      session,
      url.searchParams.get("companyId") || user.companyId,
      res,
    );
    return;
  }
  const assessmentMatch = pathname.match(/^\/api\/assessments\/(\d+)$/);
  if (assessmentMatch && req.method === "PUT") {
    await handleAssessmentPut(req, res, session, Number(assessmentMatch[1]));
    return;
  }
  if (pathname === "/api/remediations" && req.method === "GET") {
    const companyId = url.searchParams.get("companyId") || "";
    const status = url.searchParams.get("status") || "";
    json(res, 200, {
      ok: true,
      items: remediationRows(session, companyId, status),
    });
    return;
  }
  const remediationMatch = pathname.match(/^\/api\/remediations\/(\d+)$/);
  if (remediationMatch && req.method === "PUT") {
    await handleRemediationPut(req, res, session, Number(remediationMatch[1]));
    return;
  }
  const uploadMatch = pathname.match(/^\/api\/remediations\/(\d+)\/upload$/);
  if (uploadMatch && req.method === "POST") {
    await handleEvidenceUpload(req, res, session, Number(uploadMatch[1]));
    return;
  }
  const submitMatch = pathname.match(/^\/api\/remediations\/(\d+)\/submit$/);
  if (submitMatch && req.method === "POST") {
    await submitRemediation(req, res, session, Number(submitMatch[1]));
    return;
  }
  const reviewMatch = pathname.match(/^\/api\/remediations\/(\d+)\/review$/);
  if (reviewMatch && req.method === "POST") {
    await reviewRemediation(req, res, session, Number(reviewMatch[1]));
    return;
  }
  const evidenceMatch = pathname.match(/^\/api\/evidence\/([a-f0-9-]+)$/);
  if (evidenceMatch && req.method === "GET") {
    serveEvidence(req, res, session, evidenceMatch[1]);
    return;
  }
  if (evidenceMatch && req.method === "DELETE") {
    await handleEvidenceDelete(req, res, session, evidenceMatch[1]);
    return;
  }
  if (pathname === "/api/users" && req.method === "GET") {
    handleUsersGet(res, session);
    return;
  }
  if (pathname === "/api/users" && req.method === "POST") {
    await handleUserCreate(req, res, session);
    return;
  }
  const resetMatch = pathname.match(/^\/api\/users\/(\d+)\/reset$/);
  if (resetMatch && req.method === "POST") {
    await handleUserReset(req, res, session, Number(resetMatch[1]));
    return;
  }
  if (pathname === "/api/export/assessment.csv" && req.method === "GET") {
    serveDownload(
      res,
      "安全生产检查评分表.csv",
      buildAssessmentCsv(session),
      "text/csv; charset=utf-8",
    );
    return;
  }
  if (pathname === "/api/export/remediation.csv" && req.method === "GET") {
    serveDownload(
      res,
      "安全生产整改台账.csv",
      buildRemediationCsv(session),
      "text/csv; charset=utf-8",
    );
    return;
  }
  fail(res, 404, "接口不存在。");
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      await routeApi(req, res, url);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      fail(res, 405, "请求方式不支持。");
      return;
    }
    await serveStatic(req, res, url.pathname);
  } catch (error) {
    console.error(error);
    const status = Number(error.statusCode) || 500;
    fail(
      res,
      status,
      status === 500 ? "服务器处理请求时发生错误。" : error.message,
    );
  }
});

server.listen(port, host, () => {
  console.log(`安全生产检查考核平台已启动`);
  console.log(`本机访问: http://localhost:${port}`);
  console.log(`数据目录: ${dataDir}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
