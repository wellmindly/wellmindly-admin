// WellMindly Admin Portal - Core Logic (Refined)
import { Chart, registerables } from 'chart.js';
import { initAnalytics, trackPageView, trackEvent, openConsentPreferences } from './analytics.js';

// Chart.js is bundled from npm (pinned) rather than loaded unpinned from a CDN.
Chart.register(...registerables);

// Initialize privacy-safe admin analytics & consent UI
initAnalytics();
window.openConsentPreferences = openConsentPreferences;

// API Configuration
let rawApiUrl = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? 'https://api.wellmindly.com/api' : 'http://localhost:5000/api');
if (rawApiUrl.endsWith('/')) rawApiUrl = rawApiUrl.slice(0, -1);
if (!rawApiUrl.endsWith('/api')) rawApiUrl += '/api';
const BASE_URL = rawApiUrl;

export function resolveAvatarUrl(url) {
  if (!url) return '';
  if (url.includes('.amazonaws.com/')) {
    let key = url.split('.amazonaws.com/')[1]?.split('?')[0];
    if (key?.startsWith('wellmindly-assets/')) {
      key = key.replace(/^wellmindly-assets\//, '');
    }
    if (key) {
      url = `/api/v1/counselors/assets/${key}`;
    }
  }
  if (url.startsWith('/api/')) {
    const backendOrigin = BASE_URL.replace(/\/api\/?$/, '');
    return encodeURI(`${backendOrigin}${url}`);
  }
  return encodeURI(url);
}
window.resolveAvatarUrl = resolveAvatarUrl;

// Portal State
const state = {
  token: localStorage.getItem('admin_token') || null,
  activeTab: 'overview',
  students: [],
  quizzes: [],
  feedbacks: [],
  metrics: null,

  // New Inquiry States
  // New Inquiry States
  universityContacts: [],
  counselorContacts: [],
  generalContacts: [],
  activeInquiry: null,
  // Partnership stages, notes and general-inquiry status. Filled from the server
  // (/admin/shared) or, on an older backend, from this browser (see SHARED ADMIN STATE).
  universityStages: {},
  universityNotes: {},
  generalContactStatus: {},
  contactsSubTab: 'inquiries',
  contactsInquiriesTotal: 0,
  contactsNewsletterTotal: 0,
  dualFeedback: { studentToCounselor: [], counselorToStudent: [] },
  activeDualTab: 'student',
  masterCalendarSessions: [],
  masterCalendarTotal: null,
  masterCalendarFiltered: false,
  calendarAnalytics: null,
  calendarUpcomingSessions: null,
  calendarWeekSessions: [],
  studentsTotal: null,
  studentsView: null,
  allStudents: null,
  quizSubmissions: { items: [], total: 0 },
  overviewCounts: { talkFlagged: null, activeCounselors: null, counselorApps: { total: 0, pending: 0, more: false, latest: null }, universityRequests: { total: 0, pending: 0, more: false, latest: null } },
  calendarLayout: 'cards',
  activeAppointment: null,
  
  // TalkMindly Moderation State
  talkRooms: [],
  flaggedData: { notes: [], replies: [] },
  talkMetrics: null,
  moderationAuditLog: [],
  
  // Drill-down contexts
  activeQuizId: null, // Selected quiz ID in Quizzes tab
  activeStudentDetail: null, // Selected student object in Student dossier modal
  
  // Instantiated Chart.js trackers
  charts: {
    submissionsTrend: null,
    severityDonut: null,
    moodsBar: null,
    studentMoodTimeline: null
  },

  // Student Access Control State
  accessControl: {
    domains: [],
    bypassEmails: [],
    loaded: false,
    deleteTarget: null
  }
};


// Pagination, Search, and Filter states
const pagState = {
  students: { page: 1, pageSize: 25 },
  feedbacks: { page: 1, pageSize: 5 },
  qdSubmissions: { page: 1, pageSize: 25 },
  studentHistory: { page: 1, pageSize: 4 },
  universityContacts: { page: 1, pageSize: 5 },
  counselorContacts: { page: 1, pageSize: 5 },
  generalContacts: { page: 1, pageSize: 15 },
  masterCalendar: { page: 1, pageSize: 25 }
};

const searchState = {
  students: '',
  feedbacks: '',
  qdSubmissions: '',
  studentHistory: '',
  universityContacts: '',
  counselorContacts: '',
  generalContacts: '',
  dualFeedback: '',
  masterCalendar: '',
  allowedDomains: '',
  bypassEmails: ''
};


const filterState = {
  feedbacks: { rating: '', helpful: '', wouldUse: '', reachFirst: '' },
  qdSubmissions: { severity: '' },
  students: { university: '', risk: '' },
  moderation: { reason: '' },
  counselorContacts: { category: '' },
  universityContacts: { stage: '' },
  generalContacts: { status: '' },
  masterCalendar: { status: '', scope: 'upcoming' }
};

// Remove every toast on screen (e.g. a failed-login toast must not outlive a successful login).
function clearToasts() {
  const container = document.getElementById('admin-toast-container');
  if (container) container.replaceChildren();
}

// Global Toast Notification Dispatcher
function showToast(message, type = 'info', duration = 3500) {
  const container = document.getElementById('admin-toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast-item ${type}`;

  const iconMap = {
    success: 'bx-check-circle',
    error: 'bx-error-circle',
    warning: 'bx-error',
    info: 'bx-info-circle'
  };
  const icon = iconMap[type] || 'bx-info-circle';

  toast.innerHTML = `
    <div class="toast-icon-wrap">
      <i class="bx ${icon}"></i>
    </div>
    <div class="toast-content"></div>
    <button class="toast-close-btn" title="Dismiss">
      <i class="bx bx-x"></i>
    </button>
    <div class="toast-progress-bar">
      <div class="toast-progress-fill" style="animation-duration: ${duration}ms;"></div>
    </div>
  `;

  // Messages can carry API error text or user-entered names, so never parse them as HTML.
  toast.querySelector('.toast-content').textContent = message;

  const closeBtn = toast.querySelector('.toast-close-btn');
  const dismiss = () => {
    toast.classList.add('removing');
    setTimeout(() => {
      if (toast.parentElement) toast.parentElement.removeChild(toast);
    }, 250);
  };

  closeBtn.addEventListener('click', dismiss);
  container.appendChild(toast);

  const autoDismissTimer = setTimeout(dismiss, duration);
  toast.addEventListener('mouseenter', () => clearTimeout(autoDismissTimer));
}

// ── IN-APP FORM VALIDATION ──────────────────────────────
// Every <form> in index.html is `novalidate`, so the browser never shows its own
// native "Please fill out this field" bubble. This capture-phase listener runs
// before each form's own submit handler, shows an inline message under each
// invalid field, and stops the submit until the fields are fixed.
function fieldLabelText(field) {
  const label = (field.id && document.querySelector(`label[for="${CSS.escape(field.id)}"]`))
    || field.closest('label')
    || field.closest('.form-group')?.querySelector('label');
  return (label?.textContent || field.getAttribute('aria-label') || field.placeholder || 'this field').trim().replace(/\s*\*$/, '');
}

function fieldErrorText(field) {
  const v = field.validity;
  if (v.valueMissing) return `${fieldLabelText(field)} is required.`;
  if (v.typeMismatch && field.type === 'email') return 'Enter a valid email address, like name@example.com.';
  if (v.tooShort) return `Use at least ${field.minLength} characters.`;
  if (v.patternMismatch) return field.title || 'Check the format of this field.';
  return 'Check this field.';
}

function clearFieldError(field) {
  field.removeAttribute('aria-invalid');
  const err = field.id ? document.getElementById(`${field.id}-error`) : null;
  if (err) err.remove();
}

// A closed modal or a reset form should not come back showing old errors.
document.addEventListener('reset', (e) => {
  if (e.target instanceof HTMLFormElement) Array.from(e.target.elements).forEach(el => el.willValidate && clearFieldError(el));
}, true);
new MutationObserver(muts => muts.forEach(m => {
  const el = m.target;
  if (m.attributeName === 'class' && el.classList?.contains('hidden')) {
    el.querySelectorAll('.field-error').forEach(e => e.remove());
    el.querySelectorAll('[aria-invalid="true"]').forEach(f => f.removeAttribute('aria-invalid'));
  }
})).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['class'] });

function showFieldError(field, message) {
  clearFieldError(field);
  field.setAttribute('aria-invalid', 'true');
  const err = document.createElement('span');
  err.className = 'field-error';
  err.setAttribute('role', 'alert');
  if (field.id) {
    err.id = `${field.id}-error`;
    field.setAttribute('aria-describedby', err.id);
  }
  err.textContent = message;
  // Inputs wrapped with an inline control (e.g. password + show toggle) get the
  // message after the wrapper, not inside the flex row.
  const anchor = field.closest('.input-with-action') || field;
  anchor.insertAdjacentElement('afterend', err);
}

document.addEventListener('submit', (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || !form.noValidate) return;
  const fields = Array.from(form.elements).filter(el => el.willValidate);
  fields.forEach(clearFieldError);
  const invalid = fields.filter(el => !el.checkValidity());
  if (invalid.length === 0) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  invalid.forEach(el => showFieldError(el, fieldErrorText(el)));
  invalid[0].focus();
}, true);

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el && el.getAttribute && el.getAttribute('aria-invalid') === 'true' && el.checkValidity()) clearFieldError(el);
});

// ── IN-APP CONFIRM / PROMPT DIALOG ──────────────────────
// Replaces the browser's native confirm()/prompt(). Resolves to true/false
// (confirm) or to the entered text / null (when `input` is given).
// Every text is set with textContent, so names and API strings are never parsed as HTML.
function showAppDialog({
  title = 'Are you sure?',
  message = '',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  danger = false,
  icon,
  details = null, // [[label, value], ...] shown as a read-only list under the message; an array value shows as chips
  input = null // { label, placeholder, required, multiline, maxLength, minLength, errorText, value }
} = {}) {
  return new Promise((resolve) => {
    const previouslyFocused = document.activeElement;
    const wrapper = document.createElement('div');
    wrapper.className = 'modal-wrapper app-dialog';
    wrapper.style.zIndex = '10000';
    wrapper.setAttribute('role', 'dialog');
    wrapper.setAttribute('aria-modal', 'true');
    const uid = 'dlg' + Math.random().toString(36).slice(2, 8);
    wrapper.setAttribute('aria-labelledby', `${uid}-title`);
    wrapper.innerHTML = `
      <div class="modal-card width-sm" style="max-width: 440px; text-align: center;">
        <div class="modal-body" style="padding: 28px 26px;">
          <div class="app-dialog-icon ${danger ? 'danger' : ''}"><i class="bx"></i></div>
          <h3 class="app-dialog-title" ></h3>
          <p class="app-dialog-message"></p>
          <dl class="app-dialog-details hidden" style="text-align: left; margin: 0 0 16px; padding: 12px 14px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); border-radius: 10px; font-size: 12.5px; max-height: 40vh; overflow-y: auto;"></dl>
          <div class="app-dialog-input hidden">
            <label class="app-dialog-label"></label>
            <textarea rows="3"></textarea>
            <span class="app-dialog-error hidden" aria-live="polite">This field is required.</span>
          </div>
          <div class="app-dialog-actions">
            <button type="button" class="btn-secondary app-dialog-cancel"></button>
            <button type="button" class="btn-primary app-dialog-confirm ${danger ? 'btn-danger' : ''}"></button>
          </div>
        </div>
      </div>
    `;
    wrapper.querySelector('.app-dialog-title').id = `${uid}-title`;
    wrapper.querySelector('.app-dialog-icon i').classList.add(icon || (danger ? 'bx-error' : 'bx-help-circle'));
    wrapper.querySelector('.app-dialog-title').textContent = title;
    wrapper.querySelector('.app-dialog-message').textContent = message;
    if (details && details.length) {
      const dl = wrapper.querySelector('.app-dialog-details');
      dl.classList.remove('hidden');
      details.forEach(([label, value]) => {
        const dt = document.createElement('dt');
        dt.style.cssText = 'font-size: 10.5px; font-weight: 700; letter-spacing: 0.5px; text-transform: uppercase; color: #94a3b8; margin-top: 8px;';
        dt.textContent = label;
        const dd = document.createElement('dd');
        dd.style.cssText = 'margin: 2px 0 0; color: #e2e8f0; white-space: pre-wrap; word-break: break-word;';
        if (Array.isArray(value)) {
          // A list (areas of expertise) shows as chips; textContent keeps it inert.
          if (value.length) {
            const chips = document.createElement('div');
            chips.className = 'expertise-chips';
            value.forEach(v => {
              const chip = document.createElement('span');
              chip.className = 'expertise-chip';
              chip.textContent = v;
              chips.append(chip);
            });
            dd.append(chips);
          } else {
            dd.textContent = 'Not provided';
          }
        } else {
          dd.textContent = value || 'Not provided';
        }
        dl.append(dt, dd);
      });
      dl.firstElementChild.style.marginTop = '0';
    }
    const cancelBtn = wrapper.querySelector('.app-dialog-cancel');
    const confirmBtn = wrapper.querySelector('.app-dialog-confirm');
    cancelBtn.textContent = cancelText;
    confirmBtn.textContent = confirmText;

    let field = null;
    if (input) {
      const box = wrapper.querySelector('.app-dialog-input');
      box.classList.remove('hidden');
      const labelEl = wrapper.querySelector('.app-dialog-label');
      labelEl.textContent = input.label || '';
      field = box.querySelector('textarea');
      labelEl.htmlFor = `${uid}-field`;
      field.id = `${uid}-field`;
      field.setAttribute('aria-describedby', `${uid}-err`);
      wrapper.querySelector('.app-dialog-error').id = `${uid}-err`;
      field.placeholder = input.placeholder || '';
      if (!input.multiline) field.rows = 2;
      if (input.maxLength) field.maxLength = input.maxLength;
      if (input.errorText) wrapper.querySelector('.app-dialog-error').textContent = input.errorText;
      if (input.value) field.value = String(input.value).slice(0, input.maxLength || 5000);
    }

    const close = (result) => {
      document.removeEventListener('keydown', onKey, true);
      wrapper.remove();
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
      resolve(result);
    };
    const submit = () => {
      if (!field) return close(true);
      const value = field.value.trim();
      if ((input.required && !value) || (input.minLength && value.length < input.minLength)) {
        wrapper.querySelector('.app-dialog-error').classList.remove('hidden');
        field.focus();
        return;
      }
      close(value);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(field ? null : false); }
      if (e.key === 'Enter' && !(field && input.multiline && e.shiftKey)) {
        if (e.target === cancelBtn) return;
        e.preventDefault();
        submit();
      }
    };

    cancelBtn.addEventListener('click', () => close(field ? null : false));
    confirmBtn.addEventListener('click', submit);
    // A text prompt ignores backdrop clicks so a stray click (or the second half of a double click) cannot discard what was typed.
    wrapper.addEventListener('click', (e) => { if (e.target === wrapper && !field) close(false); });
    document.addEventListener('keydown', onKey, true);

    document.body.appendChild(wrapper);
    (field || (danger ? cancelBtn : confirmBtn)).focus();
  });
}

function confirmDialog(options) {
  return showAppDialog(options);
}

function promptDialog(options) {
  return showAppDialog({ ...options, input: options.input || { label: '', required: true } });
}

// ── AVATARS ─────────────────────────────────────────────
// Profile pictures that failed to load once (e.g. a file lost on a redeploy) are
// remembered, so re-rendering a table shows the initials instead of requesting the
// same missing file again.
const failedAvatarUrls = new Set();

window.handleAvatarError = function(img) {
  failedAvatarUrls.add(img.getAttribute('src'));
  img.style.display = 'none';
  const fallback = img.nextElementSibling;
  if (fallback) fallback.style.display = 'flex';
};

function avatarHtml(avatarUrl, initials, { size = 34, radius = '50%', gradient = 'linear-gradient(135deg, #0d9488, #10b981)', fontSize = 12 } = {}) {
  const src = avatarUrl ? resolveAvatarUrl(avatarUrl) : '';
  const showImg = Boolean(src) && !failedAvatarUrls.has(src);
  const box = `width: ${size}px; height: ${size}px; border-radius: ${radius}; flex-shrink: 0; border: 1px solid rgba(255,255,255,0.2);`;
  const fallback = `<div aria-hidden="${showImg}" style="${box} display: ${showImg ? 'none' : 'flex'}; background: ${gradient}; align-items: center; justify-content: center; font-weight: 700; font-size: ${fontSize}px; color: white;">${escapeHtml(initials)}</div>`;
  if (!showImg) return fallback;
  return `<img src="${escapeHtml(src)}" alt="${escapeHtml(initials)}" loading="lazy" style="${box} object-fit: cover;" onerror="handleAvatarError(this)" />${fallback}`;
}

// Initialize Application
document.addEventListener('DOMContentLoaded', () => {
  setupEventHandlers();
  checkAuthentication();
});

// Setup Global Event Handlers
function setupEventHandlers() {
  // Login Form
  const loginForm = document.getElementById('login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', handleLogin);
  }

  // Password Visibility Toggle
  const btnToggleLoginPwd = document.getElementById('btn-toggle-login-pwd');
  const passwordInput = document.getElementById('password');
  const iconToggleLoginPwd = document.getElementById('icon-toggle-login-pwd');
  if (btnToggleLoginPwd && passwordInput && iconToggleLoginPwd) {
    btnToggleLoginPwd.addEventListener('click', () => {
      const isPassword = passwordInput.type === 'password';
      passwordInput.type = isPassword ? 'text' : 'password';
      iconToggleLoginPwd.className = isPassword ? 'bx bx-hide' : 'bx bx-show';
    });
  }

  // Mobile Sidebar Toggle
  const btnMobileSidebar = document.getElementById('btn-mobile-sidebar-toggle');
  const sidebarAside = document.getElementById('sidebar-aside');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  if (btnMobileSidebar && sidebarAside && sidebarBackdrop) {
    btnMobileSidebar.addEventListener('click', () => {
      sidebarAside.classList.toggle('mobile-open');
      sidebarBackdrop.classList.toggle('hidden');
    });

    sidebarBackdrop.addEventListener('click', () => {
      sidebarAside.classList.remove('mobile-open');
      sidebarBackdrop.classList.add('hidden');
    });
  }

  // Sidebar Tabs Navigation
  const navItems = document.querySelectorAll('.nav-item');
  navItems.forEach(item => {
    item.addEventListener('click', (e) => {
      const tabName = e.currentTarget.getAttribute('data-tab');
      // If we move away from quizzes tab, make sure to reset active drill-down view
      if (tabName !== 'quizzes') {
        closeQuizDetailView();
      }
      switchTab(tabName);
    });
  });

  // Requires Attention & Dashboard Quick Shortcut Actions
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    if (btn.classList.contains('btn-shortcut') || btn.classList.contains('today-tile')) {
      const tabName = btn.getAttribute('data-tab');
      if (tabName) {
        e.preventDefault();
        e.stopPropagation();
        if (tabName !== 'quizzes') {
          closeQuizDetailView();
        }
        switchTab(tabName);
      }
    }
  });

  // Logout Button
  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', handleLogout);
  }

  // Logout Modal Confirm / Cancel Handlers
  const btnConfirmLogout = document.getElementById('btn-confirm-logout');
  const btnCancelLogout = document.getElementById('btn-cancel-logout');
  const modalLogout = document.getElementById('modal-logout-confirm');
  if (btnConfirmLogout) {
    btnConfirmLogout.addEventListener('click', () => {
      state.token = null;
      localStorage.removeItem('admin_token');
      if (modalLogout) modalLogout.classList.add('hidden');
      destroyAllCharts();
      checkAuthentication();
      showToast('Signed out successfully.', 'info');
    });
  }
  if (btnCancelLogout && modalLogout) {
    btnCancelLogout.addEventListener('click', () => {
      modalLogout.classList.add('hidden');
    });
  }

  // Search input: Students Tab (sent to the server after a short pause)
  const searchStudent = document.getElementById('search-student');
  const reloadStudents = debounce(() => fetchStudentsPage());
  if (searchStudent) {
    searchStudent.addEventListener('input', (e) => {
      searchState.students = e.target.value;
      pagState.students.page = 1;
      reloadStudents();
    });
  }

  // University Filter: Students Tab (the list of universities covers every student)
  const filterStudentUni = document.getElementById('filter-student-university');
  if (filterStudentUni) {
    const loadUniversities = async () => {
      if (state.allStudents) return;
      const all = await fetchAllRows('/admin/students', '', r => r.students || []);
      if (all) { state.allStudents = all; populateStudentUniversityFilter(); }
    };
    filterStudentUni.addEventListener('focus', loadUniversities);
    filterStudentUni.addEventListener('mousedown', loadUniversities);
    filterStudentUni.addEventListener('change', (e) => {
      filterState.students.university = e.target.value;
      pagState.students.page = 1;
      fetchStudentsPage();
    });
  }

  // Clinical Risk Filter: Students Tab
  const filterStudentRisk = document.getElementById('filter-student-risk');
  if (filterStudentRisk) {
    filterStudentRisk.addEventListener('change', (e) => {
      filterState.students.risk = e.target.value;
      pagState.students.page = 1;
      fetchStudentsPage();
    });
  }

  // Search input: Student Dossier History Modal
  const searchStudentHistory = document.getElementById('search-student-history');
  if (searchStudentHistory) {
    searchStudentHistory.addEventListener('input', (e) => {
      searchState.studentHistory = e.target.value;
      pagState.studentHistory.page = 1;
      if (state.activeStudentDetail) {
        renderStudentDossierQuizzes(state.activeStudentDetail);
      }
    });
  }

  // Search input: Feedback Tab
  const searchFeedback = document.getElementById('search-feedback');
  if (searchFeedback) {
    searchFeedback.addEventListener('input', (e) => {
      searchState.feedbacks = e.target.value;
      pagState.feedbacks.page = 1;
      renderFeedbackList();
    });
  }

  // Dropdown filter: Feedback Star Rating / Smiley
  const filterFeedbackRating = document.getElementById('filter-feedback-rating');
  if (filterFeedbackRating) {
    filterFeedbackRating.addEventListener('change', (e) => {
      filterState.feedbacks.rating = e.target.value;
      pagState.feedbacks.page = 1;
      renderFeedbackList();
    });
  }

  // Dropdown filter: Helpful / Not helpful (thumbs feedback)
  const filterHelpful = document.getElementById('filter-feedback-helpful');
  if (filterHelpful) {
    filterHelpful.addEventListener('change', (e) => {
      filterState.feedbacks.helpful = e.target.value;
      pagState.feedbacks.page = 1;
      renderFeedbackList();
    });
  }

  // Dropdown filter: Feedback Would Use? (Q3)
  const filterWouldUse = document.getElementById('filter-would-use');
  if (filterWouldUse) {
    filterWouldUse.addEventListener('change', (e) => {
      filterState.feedbacks.wouldUse = e.target.value;
      pagState.feedbacks.page = 1;
      renderFeedbackList();
    });
  }

  // Dropdown filter: Feedback Reach First? (Q4)
  const filterReachFirst = document.getElementById('filter-reach-first');
  if (filterReachFirst) {
    filterReachFirst.addEventListener('change', (e) => {
      filterState.feedbacks.reachFirst = e.target.value;
      pagState.feedbacks.page = 1;
      renderFeedbackList();
    });
  }

  // Back button in Quiz detailed view
  const btnBack = document.getElementById('btn-back-to-quizzes');
  if (btnBack) {
    btnBack.addEventListener('click', closeQuizDetailView);
  }

  // Search input: Quiz Drilldown Submissions
  const searchQd = document.getElementById('search-qd-submissions');
  if (searchQd) {
    const reloadSubmissions = debounce(() => fetchQuizSubmissionsPage());
    searchQd.addEventListener('input', (e) => {
      searchState.qdSubmissions = e.target.value;
      pagState.qdSubmissions.page = 1;
      reloadSubmissions();
    });
  }

  // Dropdown filter: Quiz Drilldown Severity
  const filterQdSeverity = document.getElementById('filter-qd-severity');
  if (filterQdSeverity) {
    filterQdSeverity.addEventListener('change', (e) => {
      filterState.qdSubmissions.severity = e.target.value;
      pagState.qdSubmissions.page = 1;
      fetchQuizSubmissionsPage();
    });
  }

  // Search input: University Onboarding Requests
  const searchUniContact = document.getElementById('search-university-contact');
  if (searchUniContact) {
    searchUniContact.addEventListener('input', (e) => {
      searchState.universityContacts = e.target.value;
      pagState.universityContacts.page = 1;
      renderUniversityContacts();
    });
  }

  // Filter dropdown: University Partnership Stages
  const filterUniStage = document.getElementById('filter-university-stage');
  if (filterUniStage) {
    filterUniStage.addEventListener('change', (e) => {
      filterState.universityContacts.stage = e.target.value;
      pagState.universityContacts.page = 1;
      renderUniversityContacts();
    });
  }

  // Search input: Counselor Onboarding Requests
  const searchCounsContact = document.getElementById('search-counselor-contact');
  if (searchCounsContact) {
    searchCounsContact.addEventListener('input', (e) => {
      searchState.counselorContacts = e.target.value;
      pagState.counselorContacts.page = 1;
      renderCounselorContacts();
    });
  }

  // Filter dropdown: Counselor Credential Categories
  const filterCounsStatus = document.getElementById('filter-counselor-status');
  if (filterCounsStatus) {
    filterCounsStatus.addEventListener('change', (e) => {
      filterState.counselorContacts.category = e.target.value;
      pagState.counselorContacts.page = 1;
      renderCounselorContacts();
    });
  }

  // Search input: General Contacts
  const searchGenContact = document.getElementById('search-general-contact');
  if (searchGenContact) {
    searchGenContact.addEventListener('input', (e) => {
      searchState.generalContacts = e.target.value;
      pagState.generalContacts.page = 1;
      renderGeneralContacts();
    });
  }

  // Filter dropdown: General Contact Status
  const filterGenStatus = document.getElementById('filter-general-contact-status');
  if (filterGenStatus) {
    filterGenStatus.addEventListener('change', (e) => {
      filterState.generalContacts.status = e.target.value;
      pagState.generalContacts.page = 1;
      renderGeneralContacts();
    });
  }

  // Search input: Dual Feedback Matrix
  const searchDual = document.getElementById('search-dual-feedback');
  if (searchDual) {
    searchDual.addEventListener('input', (e) => {
      searchState.dualFeedback = e.target.value;
      renderDualFeedback();
    });
  }

  // Search input: Master Calendar
  const searchCalendar = document.getElementById('search-master-calendar');
  if (searchCalendar) {
    const reloadCalendar = debounce(async () => { if (await loadCalendarList()) renderMasterCalendar(); });
    searchCalendar.addEventListener('input', (e) => {
      searchState.masterCalendar = e.target.value;
      pagState.masterCalendar.page = 1;
      reloadCalendar();
    });
  }

  // Filter dropdown: Master Calendar Status
  const filterCalStatus = document.getElementById('filter-calendar-status');
  if (filterCalStatus) {
    filterCalStatus.addEventListener('change', (e) => {
      filterState.masterCalendar.status = e.target.value;
      pagState.masterCalendar.page = 1;
      loadCalendarList().then(ok => { if (ok) renderMasterCalendar(); });
    });
  }

  // Scope: Upcoming (default) | Past | All
  const filterCalScope = document.getElementById('filter-calendar-scope');
  if (filterCalScope) {
    filterCalScope.addEventListener('change', (e) => {
      filterState.masterCalendar.scope = e.target.value;
      pagState.masterCalendar.page = 1;
      loadCalendarList().then(ok => { if (ok) renderMasterCalendar(); });
    });
  }

  // Reschedule Session Form
  const formReschedule = document.getElementById('reschedule-session-form');
  if (formReschedule) {
    formReschedule.addEventListener('submit', handleRescheduleSessionSubmit);
  }

  // Copy Meeting Room Link in Modal
  const btnCopyVideo = document.getElementById('btn-copy-video-link');
  if (btnCopyVideo) {
    btnCopyVideo.addEventListener('click', () => {
      const input = document.getElementById('app-modal-video-link');
      if (input && input.value) {
        navigator.clipboard.writeText(input.value);
        showToast('Telehealth room link copied to clipboard!', 'success');
      }
    });
  }

  // Modal Cancel Session Button
  const btnModalCancel = document.getElementById('btn-modal-cancel-session');
  if (btnModalCancel) {
    btnModalCancel.addEventListener('click', () => {
      if (state.activeAppointment) {
        cancelSessionAdmin(state.activeAppointment.id);
      }
    });
  }

  // Modal Reschedule Button
  const btnModalResched = document.getElementById('btn-modal-reschedule-session');
  if (btnModalResched) {
    btnModalResched.addEventListener('click', () => {
      if (state.activeAppointment) {
        closeAppointmentModal();
        openRescheduleModal(state.activeAppointment.id);
      }
    });
  }

  // Moderation Filter: Flag Reason Dropdown
  const filterModReason = document.getElementById('filter-mod-reason');
  if (filterModReason) {
    filterModReason.addEventListener('change', (e) => {
      filterState.moderation.reason = e.target.value;
      renderFlaggedQueue();
    });
  }

  // TalkRoom Creator Toggle & Submit
  const btnOpenCreateRoom = document.getElementById('btn-open-create-room');
  const btnCancelCreateRoom = document.getElementById('btn-cancel-create-room');
  const btnSubmitCreateRoom = document.getElementById('btn-submit-create-room');
  const createRoomFormContainer = document.getElementById('create-room-form-container');

  if (btnOpenCreateRoom && createRoomFormContainer) {
    btnOpenCreateRoom.addEventListener('click', () => {
      createRoomFormContainer.classList.toggle('hidden');
      const nameInput = document.getElementById('new-room-name');
      if (nameInput && !createRoomFormContainer.classList.contains('hidden')) {
        nameInput.focus();
      }
    });
  }

  if (btnCancelCreateRoom && createRoomFormContainer) {
    btnCancelCreateRoom.addEventListener('click', () => {
      createRoomFormContainer.classList.add('hidden');
    });
  }

  if (btnSubmitCreateRoom) {
    btnSubmitCreateRoom.addEventListener('click', createTalkRoom);
  }

  // Static modals (index.html): dialog semantics, focus in, Tab trap, Escape, focus back.
  setupStaticModals();

  // Global window exposure for dynamic HTML bindings
  window.closeStudentModal = closeStudentModal;
  window.closeAssessmentModal = closeAssessmentModal;
  window.openAssessmentSheet = openAssessmentSheet;
  window.openStudentDetails = openStudentDetails;
  
  window.closeSurveyModal = closeSurveyModal;
  window.openSurveyModal = openSurveyModal;
  window.openQuizDetails = openQuizDetails;

  window.openInquiryDetails = openInquiryDetails;
  window.closeInquiryModal = closeInquiryModal;
  window.deleteInquiry = deleteInquiry;

  // Access Control Event Handlers
  setupAccessControlEventHandlers();
}


// Roles the backend accepts on /admin/* and /v1/admin/* routes.
const ADMIN_ROLES = ['ADMIN', 'SUPER_ADMIN'];

// UX guard only (the API enforces authorization): read the role and expiry
// from the stored JWT so a non-admin or expired token never renders the
// command-center shell with empty data.
function isUsableAdminToken(token) {
  try {
    const segment = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(segment.padEnd(Math.ceil(segment.length / 4) * 4, '=')));
    if (!ADMIN_ROLES.includes(payload.role)) return false;
    if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) return false;
    return true;
  } catch {
    return false;
  }
}

// Authentication Check
function checkAuthentication() {
  const loginContainer = document.getElementById('login-container');
  const appContainer = document.getElementById('app-container');

  if (state.token && !isUsableAdminToken(state.token)) {
    state.token = null;
    localStorage.removeItem('admin_token');
    const loginError = document.getElementById('login-error');
    const errorMessage = document.getElementById('error-message');
    if (loginError && errorMessage) {
      errorMessage.textContent = 'Your session has expired or this account does not have admin access. Please sign in with an administrator account.';
      loginError.classList.remove('hidden');
    }
  }

  if (state.token) {
    loginContainer.classList.add('hidden');
    appContainer.classList.remove('hidden');
    setPageTitle((TAB_TITLES[state.activeTab] || TAB_TITLES.overview).breadcrumb);
    // Once per sign-in: move this browser's old local records to the server.
    startSharedImport();
    loadTab(state.activeTab || 'overview', { force: true });
  } else {
    loadedTabs.clear();
    resetSharedState();
    loginContainer.classList.remove('hidden');
    appContainer.classList.add('hidden');
    setPageTitle('Sign in');
  }
}

// Handle Login
async function handleLogin(e) {
  e.preventDefault();
  const emailInput = document.getElementById('email');
  const passwordInput = document.getElementById('password');
  const loginError = document.getElementById('login-error');
  const errorMessage = document.getElementById('error-message');
  const submitBtn = document.getElementById('btn-submit-login');

  const email = emailInput.value.trim();
  const password = passwordInput.value;

  loginError.classList.add('hidden');
  clearToasts();
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span>Connecting to Command Center...</span><i class="bx bx-loader-alt bx-spin"></i>`;
  }

  try {
    const response = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, role: 'ADMIN' })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || data.error || 'Login failed. Please verify admin credentials.');
    }
    if (!data.token || !isUsableAdminToken(data.token)) {
      throw new Error('This account does not have admin access.');
    }

    state.token = data.token;
    localStorage.setItem('admin_token', data.token);
    showToast('Authenticated as Administrator. Welcome back!', 'success');
    checkAuthentication();
  } catch (err) {
    console.error('Login error:', err);
    errorMessage.textContent = err.message;
    loginError.classList.remove('hidden');
    showToast(err.message, 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<span>Enter Command Center</span><i class="bx bx-right-arrow-alt"></i>`;
    }
  }
}

// Handle Logout
async function handleLogout() {
  const modalLogout = document.getElementById('modal-logout-confirm');
  if (modalLogout) {
    modalLogout.classList.remove('hidden');
  } else if (await confirmDialog({ title: 'Sign out?', message: 'Are you sure you want to sign out from the Admin Portal?', confirmText: 'Sign Out', danger: true, icon: 'bx-log-out' })) {
    state.token = null;
    localStorage.removeItem('admin_token');
    destroyAllCharts();
    checkAuthentication();
    showToast('Signed out successfully.', 'info');
  }
}

const TAB_TITLES = {
  overview: { breadcrumb: 'Overview', title: 'Dashboard Overview', subtitle: 'Live telemetry, student metrics, and assessment trends across WellMindly.' },
  students: { breadcrumb: 'Student Registry', title: 'Student Directory', subtitle: 'Browse student profiles, crisis signals, and longitudinal check-in timelines.' },
  quizzes: { breadcrumb: 'Assessments Hub', title: 'Interactive Assessments & Screeners', subtitle: 'Inspect clinical blueprints, diagnostic thresholds, and submitted answer sheets.' },
  moderation: { breadcrumb: 'TalkMindly Safety', title: 'TalkMindly Safety & Moderation', subtitle: 'Review anonymous peer chat flags, track AI costs, and manage TalkRooms.' },
  counselors: { breadcrumb: 'Counselor Applications', title: 'Counselor Onboarding Applications', subtitle: 'Review therapist and peer counselor verification credentials and applications.' },
  'counselor-mgmt': { breadcrumb: 'Counselor Directory', title: 'Counselor Portal Provisioning', subtitle: 'Invite new counselors, manage credentials, and toggle clinical account statuses.' },
  'master-calendar': { breadcrumb: 'Master Calendar', title: 'Master Sessions Calendar', subtitle: 'Cross-counselor schedule management, room links, and session status filters.' },
  'dual-feedback': { breadcrumb: 'Dual Feedback', title: 'Dual Feedback Analytics', subtitle: 'Inspect Student-to-Counselor ratings and Counselor clinical evaluations.' },
  university: { breadcrumb: 'University Requests', title: 'University Onboarding Inquiries', subtitle: 'Review and manage collaboration requests from university administrations.' },
  contacts: { breadcrumb: 'General Contacts', title: 'General Inquiries & Support', subtitle: 'Review and manage student, parent, and institutional contact submissions.' },
  feedback: { breadcrumb: 'Feedback Analytics', title: 'Product & Platform Feedback', subtitle: 'Student reviews, feature sentiment, and clinical experience survey ratings.' },
  'access-control': { breadcrumb: 'Access Control', title: 'Student Access Control', subtitle: 'Manage allowed university domains and bypass student email accounts for human counseling.' },
  policies: { breadcrumb: 'Policy Guide', title: 'Policy Guide', subtitle: 'Every policy and consent users are asked to accept, the gaps still open, and the rules the platform enforces.' }
};

const SITE_SUFFIX = 'WellMindly Admin';

// Per-view document title, e.g. "Overview — WellMindly Admin".
function setPageTitle(label) {
  document.title = `${label} \u2014 ${SITE_SUFFIX}`;
}

// Switch Tab Pane
function switchTab(tabName) {
  state.activeTab = tabName;
  trackPageView(`/admin/${tabName}`, `WellMindly Admin | ${tabName}`);
  trackEvent('admin_tab_switched', { tab_name: tabName });

  // Auto-close mobile sidebar drawer upon selecting navigation
  const sidebarAside = document.getElementById('sidebar-aside');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  if (sidebarAside) sidebarAside.classList.remove('mobile-open');
  if (sidebarBackdrop) sidebarBackdrop.classList.add('hidden');

  // Update navbar layout
  const navItems = document.querySelectorAll('.nav-item');
  navItems.forEach(item => {
    if (item.getAttribute('data-tab') === tabName) {
      item.classList.add('active');
    } else {
      item.classList.remove('active');
    }
  });

  const panes = document.querySelectorAll('.tab-pane');
  panes.forEach(pane => {
    if (pane.id === `tab-${tabName}`) {
      pane.classList.remove('hidden');
    } else {
      pane.classList.add('hidden');
    }
  });

  const viewTitle = document.getElementById('view-title');
  const viewSubtitle = document.getElementById('view-subtitle');
  const breadcrumbCurrent = document.getElementById('breadcrumb-current-tab');


  const currentConfig = TAB_TITLES[tabName] || { breadcrumb: tabName, title: tabName, subtitle: '' };
  if (breadcrumbCurrent) breadcrumbCurrent.textContent = currentConfig.breadcrumb;
  setPageTitle(currentConfig.breadcrumb);
  if (viewTitle) viewTitle.textContent = currentConfig.title;
  if (viewSubtitle) viewSubtitle.textContent = currentConfig.subtitle;

  loadTab(tabName);
}

// ── PER-TAB DATA LOADING ─────────────────────────────────────────────
// Each tab loads its data the first time it is opened and keeps it for the
// session. The Refresh button (and any action that changes data) reloads it.
const loadedTabs = new Set();
const TAB_LOADERS = {
  overview: loadOverviewData,
  students: fetchStudentsPage,
  quizzes: fetchQuizzes,
  moderation: fetchTalkModerationData,
  university: fetchUniversityContacts,
  counselors: fetchCounselorApps,
  contacts: fetchGeneralContacts,
  feedback: fetchFeedbacks,
  'dual-feedback': fetchDualFeedback,
  'counselor-mgmt': fetchAdminCounselors,
  'master-calendar': fetchAdminMasterCalendar,
  'access-control': fetchAccessControlData
};

// A failed load shows an error bar with Retry at the top of the tab (and a toast)
// instead of a table that looks empty.
function setTabError(tabName, failed) {
  const pane = document.getElementById(`tab-${tabName}`);
  if (!pane) return;
  let bar = pane.querySelector(':scope > .tab-error');
  if (!failed) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'tab-error';
    bar.setAttribute('role', 'alert');
    bar.innerHTML = '<i class="bx bx-error-circle"></i><span class="tab-error-text"></span><button type="button" class="btn-secondary small">Retry</button>';
    bar.querySelector('button').addEventListener('click', () => loadTab(tabName, { force: true }));
    pane.prepend(bar);
  }
  const label = (TAB_TITLES[tabName] || {}).breadcrumb || tabName;
  bar.querySelector('.tab-error-text').textContent = `Couldn't load ${label}. What you see may be out of date.`;
}

async function loadTab(tabName, { force = false } = {}) {
  if (tabName === 'policies') { initPolicyGuide(); return; }
  const loader = TAB_LOADERS[tabName];
  if (!loader) return;
  if (!force && loadedTabs.has(tabName)) return;
  if (force) bulkCache.clear();
  loadedTabs.add(tabName);
  let failed = false;
  try {
    // A loader returns false when its request failed, so the next visit retries.
    failed = (await loader()) === false;
  } catch (err) {
    failed = true;
    console.error(`Loading ${tabName} failed:`, err);
  }
  if (failed) {
    loadedTabs.delete(tabName);
    setTabError(tabName, true);
    showToast(`Couldn't load ${(TAB_TITLES[tabName] || {}).breadcrumb || tabName}. Use Retry.`, 'error');
  } else {
    setTabError(tabName, false);
  }
  return !failed;
}
window.loadTab = loadTab;

async function refreshActiveTab() {
  const btn = document.getElementById('btn-refresh-tab');
  if (btn) btn.disabled = true;
  const ok = await loadTab(state.activeTab || 'overview', { force: true });
  if (btn) btn.disabled = false;
  if (ok) showToast('Refreshed.', 'info', 1500);
}
window.refreshActiveTab = refreshActiveTab;

// Global window binding for tab switching
window.switchTab = switchTab;


const SESSION_EXPIRED_MESSAGE = 'Your session expired, please sign in again.';

// Clears the stored token, tears down the console and shows the login screen
// with the expiry message. Safe to call from several failing requests at once.
function handleSessionExpired() {
  if (state.token) {
    state.token = null;
    localStorage.removeItem('admin_token');
    destroyAllCharts();
  }
  const loginError = document.getElementById('login-error');
  const errorMessage = document.getElementById('error-message');
  if (loginError && errorMessage) {
    errorMessage.textContent = SESSION_EXPIRED_MESSAGE;
    loginError.classList.remove('hidden');
  }
  checkAuthentication();
}

// Only https: meeting links may reach an href; anything else falls back.
function safeMeetingUrl(url, fallback) {
  try {
    if (new URL(url).protocol === 'https:') return url;
  } catch { /* not a URL */ }
  return fallback;
}
function roomLinkFor(s) {
  return safeMeetingUrl(s.meetingLink, `https://meet.jit.si/wellmindly-counseling-${(s.id || '').slice(0, 8)}`);
}

// Fetch helpers
// apiRequest throws on any failure (network, non-2xx, expired session) with the
// server's error message, so mutating actions can report what really happened.
// apiFetch keeps the historical "null on failure" contract used by read paths.
async function apiRequest(endpoint, options = {}) {
  let response;
  try {
    response = await fetch(`${BASE_URL}${endpoint}`, {
      ...options,
      headerSink: undefined,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${state.token}`,
        ...(options.headers || {})
      }
    });
  } catch {
    // fetch() only rejects on network failure; its "Failed to fetch" text means nothing to an admin.
    throw new Error('Cannot reach the WellMindly API. Check your connection and try again.');
  }

  // Any 401 means the token is expired or invalid: sign out and return to login.
  // 403 (forbidden) is a permission problem, not a session problem, so it falls
  // through to the normal error path below.
  if (response.status === 401) {
    handleSessionExpired();
    const expired = new Error(SESSION_EXPIRED_MESSAGE);
    expired.status = 401; // lets callers skip their own error toast after sign-out
    throw expired;
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const httpError = new Error(data.error?.message || data.error || data.message || `HTTP error! Status: ${response.status}`);
    httpError.status = response.status;
    httpError.code = data.code || (data.error && data.error.code) || null;
    httpError.data = data;
    throw httpError;
  }

  // Any successful write may change the overview figures; reload it on next open.
  if (options.method && options.method !== 'GET') {
    loadedTabs.delete('overview');
    bulkCache.clear();
    state.allStudents = null;
  }
  // Optional: callers that page by header (e.g. the calendar) pass `headerSink` to read X-Total-Count.
  if (options.headerSink) options.headerSink.total = response.headers.get('X-Total-Count');
  return await response.json();
}

async function apiFetch(endpoint, options = {}) {
  try {
    return await apiRequest(endpoint, options);
  } catch (error) {
    console.error(`API Fetch failed for ${endpoint}:`, error);
    return null;
  }
}

// For actions whose callers branch on `res.success`: never throws, and on
// failure resolves to { success: false, error: { message } } carrying the
// server's reason (e.g. "email already registered") instead of null.
async function apiAction(endpoint, method, body) {
  try {
    return await apiRequest(endpoint, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (err) {
    console.error(`API ${method} failed for ${endpoint}:`, err);
    return { success: false, error: { message: err.message } };
  }
}

async function apiGet(endpoint) {
  return apiFetch(endpoint, { method: 'GET' });
}

async function apiPost(endpoint, body) {
  return apiFetch(endpoint, { method: 'POST', body: JSON.stringify(body) });
}

async function apiPut(endpoint, body) {
  return apiFetch(endpoint, { method: 'PUT', body: JSON.stringify(body) });
}

async function apiDelete(endpoint) {
  return apiFetch(endpoint, { method: 'DELETE' });
}

// ── SHARED ADMIN STATE (/admin/shared) ───────────────────────────────
// Partnership stages and notes, general-inquiry status and the moderation log
// are stored on the server and shared by every admin. Older consoles kept them
// in each browser's localStorage; those keys are uploaded once (POST /import)
// and then only kept as a rollback backup, never read again while the server
// answers. A backend without these routes answers 404: the console then falls
// back to the browser copy and says "Saved only in this browser".
const LEGACY_SHARED_KEYS = {
  universityStages: 'wellmindly_university_stages',
  generalContactStatus: 'wellmindly_general_contact_status',
  universityNotes: 'wellmindly_university_notes',
  counselorStages: 'wellmindly_counselor_stages',
  moderationAuditLog: 'wellmindly_moderation_audit_log'
};
const SHARED_IMPORT_FLAG = 'wellmindly_shared_imported_v1';
const CONTACT_STATE_KEY = { university: 'universityStages', general: 'generalContactStatus' };
const NOTE_MAX_LENGTH = 2000;

const shared = {
  mode: 'unknown', // 'server' | 'local' (older backend, no /admin/shared routes)
  importPromise: null,
  meta: { university: {}, general: {} }, // contactId -> Status from the server ({ status, updatedAt, updatedBy })
  notes: {}, // contactId -> Note[] from the server, newest first
  modLog: { entries: [], nextBefore: null, loaded: false, loading: false, failed: false }
};

function readLocalJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const value = JSON.parse(raw);
    if (Array.isArray(fallback) ? Array.isArray(value) : (value && typeof value === 'object' && !Array.isArray(value))) return value;
  } catch { /* unreadable: treat as empty */ }
  return fallback;
}

function writeLocalJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
}

function sharedImportDone() {
  try { return Boolean(localStorage.getItem(SHARED_IMPORT_FLAG)); } catch { return false; }
}

// Uploads this browser's old localStorage state once per browser. Idempotent on
// the server (never overwrites), so a repeat after a failed attempt is harmless.
async function runSharedImport() {
  if (sharedImportDone()) return;
  const body = {};
  let present = false;
  for (const [field, key] of Object.entries(LEGACY_SHARED_KEYS)) {
    let raw = null;
    try { raw = localStorage.getItem(key); } catch { /* blocked */ }
    if (raw === null) continue;
    present = true;
    const value = readLocalJSON(key, field === 'moderationAuditLog' ? [] : {});
    // The server keeps only ids, actions and times from the old log. The post
    // excerpt and the note never leave this browser.
    body[field] = field === 'moderationAuditLog'
      ? value.slice(0, 500).map(e => (e && typeof e === 'object'
        ? { id: e.id, itemType: e.itemType, action: e.action, resolvedAt: e.resolvedAt }
        : e))
      : value;
  }
  if (!present) return; // nothing kept in this browser
  try {
    const res = await apiRequest('/admin/shared/import', { method: 'POST', body: JSON.stringify(body) });
    try { localStorage.setItem(SHARED_IMPORT_FLAG, new Date().toISOString()); } catch { /* blocked */ }
    shared.mode = 'server';
    const imported = res && res.imported ? Object.values(res.imported).reduce((a, n) => a + (Number(n) || 0), 0) : 0;
    if (imported > 0) {
      showToast(`Copied ${imported} saved ${imported === 1 ? 'item' : 'items'} from this browser to the shared admin records.`, 'success', 6000);
    }
  } catch (err) {
    if (err.status === 404) { enterLocalSharedMode(); return; }
    if (err.status === 401) return; // signed out by apiRequest
    console.warn('Shared state import failed:', err);
    showToast("Couldn't copy this browser's saved stages and notes to the server. It will try again next time you open the console.", 'warning', 7000);
  }
}

// Called after sign-in. Every shared-state read waits for it, so imported
// values show on the first render.
function startSharedImport() {
  if (!shared.importPromise) shared.importPromise = runSharedImport().catch(() => {});
  return shared.importPromise;
}

function resetSharedState() {
  shared.mode = 'unknown';
  shared.importPromise = null;
  shared.meta = { university: {}, general: {} };
  shared.notes = {};
  shared.modLog = { entries: [], nextBefore: null, loaded: false, loading: false, failed: false };
  state.universityStages = {};
  state.universityNotes = {};
  state.generalContactStatus = {};
  state.moderationAuditLog = [];
}

function isLocalSharedMode() {
  return shared.mode === 'local';
}

// Older backend: read and write the browser copy, as before this change.
function enterLocalSharedMode() {
  if (shared.mode !== 'local') {
    shared.mode = 'local';
    state.universityStages = readLocalJSON(LEGACY_SHARED_KEYS.universityStages, {});
    state.generalContactStatus = readLocalJSON(LEGACY_SHARED_KEYS.generalContactStatus, {});
    state.universityNotes = readLocalJSON(LEGACY_SHARED_KEYS.universityNotes, {});
    state.moderationAuditLog = readLocalJSON(LEGACY_SHARED_KEYS.moderationAuditLog, []);
  }
  renderSharedModeNotices();
}

function markSharedServerMode() {
  if (shared.mode === 'server') return;
  shared.mode = 'server';
  renderSharedModeNotices();
}

// "Saved only in this browser" on the panes whose state is not shared.
function renderSharedModeNotices() {
  const local = isLocalSharedMode();
  ['university', 'contacts', 'moderation'].forEach(tab => {
    const pane = document.getElementById(`tab-${tab}`);
    if (!pane) return;
    let banner = pane.querySelector(':scope > .local-only-banner');
    if (!local) { if (banner) banner.remove(); return; }
    if (banner) return;
    banner = document.createElement('div');
    banner.className = 'local-only-banner';
    banner.setAttribute('role', 'status');
    const icon = document.createElement('i');
    icon.className = 'bx bx-laptop';
    const strong = document.createElement('strong');
    strong.textContent = 'Saved only in this browser';
    const detail = document.createElement('span');
    detail.textContent = tab === 'moderation'
      ? 'The server does not keep a shared moderation log yet. Other admins do not see this list.'
      : 'The server does not keep shared stages and notes yet. Other admins do not see changes made here.';
    banner.append(icon, strong, detail);
    pane.prepend(banner);
  });
  const subtitle = document.getElementById('moderation-audit-log-subtitle');
  if (subtitle) {
    subtitle.textContent = local
      ? 'Resolved content interventions, recorded in this browser'
      : 'Shared by all admins. Entries are recorded by the server and cannot be edited or deleted.';
  }
  const clearBtn = document.getElementById('btn-clear-local-audit-log');
  if (clearBtn) clearBtn.classList.toggle('hidden', !local);
}

function applyContactStatus(kind, s) {
  const map = state[CONTACT_STATE_KEY[kind]];
  if (!s || typeof s.contactId !== 'string') return;
  map[s.contactId] = s.status;
  shared.meta[kind][s.contactId] = s;
}

// Loads every stored status of one kind. Resolves to false only when the
// server failed (not for an older backend, which falls back to the browser copy).
async function loadSharedStatuses(kind) {
  await startSharedImport();
  if (isLocalSharedMode()) return true;
  try {
    const res = await apiRequest(`/admin/shared/contact-status?kind=${kind}`);
    markSharedServerMode();
    state[CONTACT_STATE_KEY[kind]] = {};
    shared.meta[kind] = {};
    (Array.isArray(res && res.statuses) ? res.statuses : []).forEach(s => applyContactStatus(kind, s));
    return true;
  } catch (err) {
    if (err.status === 404) { enterLocalSharedMode(); return true; }
    console.error(`Loading ${kind} contact statuses failed:`, err);
    return false;
  }
}

function describeActor(actor, fallback = 'An admin') {
  return (actor && actor.name) || fallback;
}

function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${formatDateString(iso)} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

// Saves one contact status. In server mode it sends the updatedAt this console
// last saw, so a change made meanwhile by another admin is never overwritten:
// the server answers 409 STALE_STATUS, and the console reloads and says so.
// Resolves to 'saved', 'stale' or 'failed'.
async function saveContactStatus(kind, contactId, status, labelFor) {
  if (isLocalSharedMode()) {
    state[CONTACT_STATE_KEY[kind]][contactId] = status;
    writeLocalJSON(LEGACY_SHARED_KEYS[CONTACT_STATE_KEY[kind]], state[CONTACT_STATE_KEY[kind]]);
    return 'saved';
  }
  const seen = shared.meta[kind][contactId];
  try {
    const res = await apiRequest(`/admin/shared/contact-status/${kind}/${encodeURIComponent(contactId)}`, {
      method: 'PUT',
      body: JSON.stringify({ status, expectedUpdatedAt: seen ? seen.updatedAt : null })
    });
    applyContactStatus(kind, res && res.status);
    return 'saved';
  } catch (err) {
    if (err.status === 409 && err.code === 'STALE_STATUS') {
      const current = err.data && err.data.current;
      if (current) applyContactStatus(kind, current);
      else { delete state[CONTACT_STATE_KEY[kind]][contactId]; delete shared.meta[kind][contactId]; }
      await loadSharedStatuses(kind);
      const now = state[CONTACT_STATE_KEY[kind]][contactId];
      const who = current ? describeActor(current.updatedBy, 'Another admin') : 'Another admin';
      showToast(`Not saved: ${who} changed this to "${labelFor(now)}" a moment ago. The latest is shown now; change it again if you still need to.`, 'warning', 8000);
      return 'stale';
    }
    if (err.status === 404) {
      // The backend was rolled back mid-session: keep working on the browser copy.
      enterLocalSharedMode();
      return saveContactStatus(kind, contactId, status, labelFor);
    }
    if (err.status !== 401) showToast(`Couldn't save: ${err.message || 'unknown error'}`, 'error', 6000);
    return 'failed';
  }
}

const UNIVERSITY_STAGE_LABELS = {
  NEW: 'New Inquiry',
  CONTACTED: 'Contacted / Discovery',
  DEMO_SCHEDULED: 'Demo Scheduled',
  PARTNERED: 'Active Partnered Campus'
};
const GENERAL_STATUS_LABELS = { PENDING_REPLY: 'Pending Reply', RESOLVED: 'Resolved' };
const universityStageLabel = s => UNIVERSITY_STAGE_LABELS[s || 'NEW'] || String(s);
const generalStatusLabel = s => GENERAL_STATUS_LABELS[s || 'PENDING_REPLY'] || String(s);

// ── Moderation log ──
const MODERATION_ACTION_LABELS = {
  APPROVE: 'Approved (Restored)',
  REJECT: 'Rejected (Muted)',
  DELETE: 'Deleted',
  ESCALATE_COUNSELOR: 'Escalated: Counselor',
  ESCALATE_CRISIS: 'Escalated: Crisis'
};

async function loadModerationLog({ more = false } = {}) {
  await startSharedImport();
  if (isLocalSharedMode()) { renderModerationAuditLog(); return true; }
  const log = shared.modLog;
  if (log.loading) return true;
  if (more && !log.nextBefore) return true;
  log.loading = true;
  renderModerationAuditLog();
  try {
    const qs = new URLSearchParams({ limit: '50' });
    if (more) qs.set('before', log.nextBefore);
    const res = await apiRequest(`/admin/shared/moderation-log?${qs.toString()}`);
    markSharedServerMode();
    const entries = Array.isArray(res && res.entries) ? res.entries : [];
    log.entries = more ? log.entries.concat(entries) : entries;
    log.nextBefore = (res && res.nextBefore) || null;
    log.loaded = true;
    log.failed = false;
    return true;
  } catch (err) {
    if (err.status === 404) { enterLocalSharedMode(); return true; }
    console.error('Loading moderation log failed:', err);
    log.failed = true;
    if (more && err.status !== 401) showToast("Couldn't load older log entries.", 'error');
    return false;
  } finally {
    log.loading = false;
    renderModerationAuditLog();
  }
}
window.loadMoreModerationLog = () => loadModerationLog({ more: true });

// Overview: only what the KPIs and the activity feed need. Counts come from
// totals (page size 1 or aggregate endpoints), never from downloading whole tables.
async function loadOverviewData() {
  const [metricsData, talkMetrics, studentsPage, activeCounselors, underReview, counsContacts, uniContacts, todaySessions, generalInbox] = await Promise.all([
    apiFetch('/admin/metrics'),
    apiFetch('/admin/talk/metrics'),
    apiFetch('/admin/students?page=1&limit=1'),
    apiFetch('/v1/admin/counselors?status=ACTIVE&limit=1').catch(() => null),
    apiFetch('/v1/admin/counselors?status=UNDER_REVIEW&limit=1').catch(() => null),
    apiFetch('/contacts/counselor?page=1&limit=50'),
    apiFetch('/contacts/university?page=1&limit=50'),
    apiFetch(`/v1/admin/calendar?startDate=${encodeURIComponent(startOfToday())}&endDate=${encodeURIComponent(startOfTomorrow())}&limit=200`),
    apiFetch('/contacts/general?page=1&limit=50&type=inquiries'),
    // Pending counts depend on the stored stages; a failure only makes them approximate.
    loadSharedStatuses('university'),
    loadSharedStatuses('general')
  ]);

  if (metricsData) state.metrics = metricsData;
  if (talkMetrics) {
    state.talkMetrics = talkMetrics;
    // The size of the moderation queue, counted by the server with the same filter as the list:
    // FLAGGED and PENDING posts, notes still up after a user report, and automatic rejections no
    // admin has reviewed yet (GET /admin/talk/metrics, backend #95).
    state.overviewCounts.talkFlagged = (talkMetrics.flaggedNotes || 0) + (talkMetrics.flaggedReplies || 0);
  }
  // Today strip inputs. null means "that request failed": the tile says so instead of showing a zero.
  const today = state.overviewCounts.today = {
    flagged: talkMetrics ? { notes: talkMetrics.flaggedNotes || 0, replies: talkMetrics.flaggedReplies || 0 } : null,
    counselorApps: null,
    sessions: null,
    university: null,
    general: null
  };
  if (todaySessions && Array.isArray(todaySessions.data)) {
    const live = todaySessions.data.filter(x => !String(x.status || '').startsWith('CANCELLED') && x.status !== 'EXPIRED');
    const now = Date.now();
    today.sessions = {
      total: live.length,
      ahead: live.filter(x => ['PENDING', 'CONFIRMED', 'IN_PROGRESS'].includes(x.status) && new Date(x.endTime || x.startTime).getTime() >= now).length,
      more: todaySessions.data.length >= 200
    };
  }
  if (generalInbox && Array.isArray(generalInbox.contacts)) {
    const pending = generalInbox.contacts.filter(g => (state.generalContactStatus[g.id] || 'PENDING_REPLY') === 'PENDING_REPLY');
    today.general = { pending: pending.length, more: (generalInbox.total || 0) > generalInbox.contacts.length, latest: pending[0] || null };
  }
  if (studentsPage && typeof studentsPage.total === 'number') state.studentsTotal = studentsPage.total;
  const metaTotal = res => (res && res.meta && typeof res.meta.total === 'number' ? res.meta.total : null);
  if (metaTotal(activeCounselors) !== null) state.overviewCounts.activeCounselors = metaTotal(activeCounselors);

  // Pending = still waiting for a first reply (stage NEW), among the 50 most recent.
  // Both endpoints return { requests, total, page, limit }.
  if (counsContacts) {
    const rows = counsContacts.requests || [];
    const fresh = rows.filter(c => (c.stage || 'NEW_APPLICATION') === 'NEW_APPLICATION');
    const awaiting = metaTotal(underReview) || 0; // finished profiles waiting for approval
    state.overviewCounts.counselorApps = {
      total: counsContacts.total || 0,
      pending: fresh.length + awaiting,
      more: (counsContacts.total || 0) > rows.length,
      latest: fresh[0] || null
    };
    today.counselorApps = state.overviewCounts.counselorApps;
  }
  if (uniContacts) {
    const rows = uniContacts.requests || [];
    const fresh = rows.filter(u => (state.universityStages[u.id] || 'NEW') === 'NEW');
    state.overviewCounts.universityRequests = {
      total: uniContacts.total || 0,
      pending: fresh.length,
      more: (uniContacts.total || 0) > rows.length,
      latest: fresh[0] || null
    };
    today.university = state.overviewCounts.universityRequests;
  }

  renderTodayAttention();
  renderOverview();
  return !!metricsData;
}

// ── RENDER OVERVIEW TAB ──────────────────────────────────────────────
function renderOverview() {
  if (!state.metrics) return;

  const totalStudentsVal = state.studentsTotal;
  const totalSubmissionsVal = state.metrics.totalSubmissions || 0;
  // "Active Counselors" KPI: provisioned counselors whose status is ACTIVE
  // (count from the directory endpoint, status=ACTIVE). Applications and
  // UNDER_REVIEW/SUSPENDED profiles do not inflate it.
  const totalCounselorsVal = state.overviewCounts.activeCounselors || 0;

  // "Critical Alerts" = TalkMindly posts waiting in the moderation queue, so
  // the KPI matches the queue count on the TalkMindly Safety tab.
  const flaggedPosts = state.overviewCounts.talkFlagged;
  const criticalCount = flaggedPosts || 0;

  // Update KPI counters
  const elStudents = document.getElementById('kpi-students');
  const elCounselors = document.getElementById('kpi-counselors');
  const elSubmissions = document.getElementById('kpi-submissions');
  const elCritical = document.getElementById('kpi-critical');
  const elMood = document.getElementById('kpi-mood');

  if (elStudents) elStudents.textContent = typeof totalStudentsVal === 'number' ? totalStudentsVal.toLocaleString() : '—';
  // No `|| 12` fallback: an empty roster means the fetch failed, and inventing a
  // headcount on an admin dashboard is worse than showing a dash.
  if (elCounselors) elCounselors.textContent = totalCounselorsVal ? totalCounselorsVal.toLocaleString() : '—';
  if (elSubmissions) elSubmissions.textContent = totalSubmissionsVal.toLocaleString();
  if (elCritical) elCritical.textContent = typeof flaggedPosts === 'number' ? flaggedPosts.toLocaleString() : '—';
  // Real average daily check-in rating from GET /api/admin/metrics. Null until
  // someone has checked in, so fall back to a dash rather than a made-up figure.
  const avgMood = state.metrics.avgDailyMood;
  if (elMood) elMood.textContent = typeof avgMood === 'number' ? `${avgMood.toFixed(1)} / 5.0` : '—';

  // Calculate daily average submissions
  const trendList = state.metrics.submissionTrend || [];
  let dailyAvgVal = 0;
  if (trendList.length > 0) {
    const totalTrendSum = trendList.reduce((acc, curr) => acc + (curr.count || 0), 0);
    dailyAvgVal = Math.round(totalTrendSum / trendList.length) || 1;
  }
  const elDailyAvg = document.getElementById('stat-daily-avg');
  if (elDailyAvg) elDailyAvg.textContent = `${dailyAvgVal} / day`;

  renderOverviewCharts();
}

// "Today" strip: what needs the admin right now, using only counts the existing
// endpoints return. A failed request shows "Couldn't load", never a zero.
function renderTodayAttention() {
  const grid = document.getElementById('today-grid');
  if (!grid) return;
  const t = (state.overviewCounts && state.overviewCounts.today) || {};
  const plus = x => (x && x.more ? '+' : '');
  const plural = (n, one, many) => (n === 1 ? one : many);
  const tiles = [];

  tiles.push(t.flagged ? {
    tab: 'moderation', icon: 'bxs-error-alt', label: 'Flagged TalkMindly posts', n: t.flagged.notes + t.flagged.replies, tone: 'critical',
    sub: n => `${t.flagged.notes} ${plural(t.flagged.notes, 'note', 'notes')}, ${t.flagged.replies} ${plural(t.flagged.replies, 'reply', 'replies')} in the queue`,
    cta: 'Open queue', clear: 'Queue is empty'
  } : { tab: 'moderation', icon: 'bxs-error-alt', label: 'Flagged TalkMindly posts', failed: true });

  tiles.push(t.counselorApps ? {
    tab: 'counselors', icon: 'bxs-user-voice', label: 'Counselor applications', n: t.counselorApps.pending, more: t.counselorApps.more, tone: 'warning',
    sub: () => (t.counselorApps.latest ? `Latest from ${t.counselorApps.latest.name || t.counselorApps.latest.firstName || 'an applicant'}` : 'Profiles waiting for approval'),
    cta: 'Review', clear: 'No applications waiting'
  } : { tab: 'counselors', icon: 'bxs-user-voice', label: 'Counselor applications', failed: true });

  tiles.push(t.sessions ? {
    tab: 'master-calendar', icon: 'bxs-calendar-event', label: 'Sessions today', n: t.sessions.total, more: t.sessions.more, tone: 'info', alwaysInfo: true,
    sub: () => `${t.sessions.ahead} still ahead`,
    cta: 'Open calendar', clear: 'No sessions today'
  } : { tab: 'master-calendar', icon: 'bxs-calendar-event', label: 'Sessions today', failed: true });

  tiles.push(t.university ? {
    tab: 'university', icon: 'bxs-school', label: 'Partnership requests', n: t.university.pending, more: t.university.more, tone: 'info',
    sub: () => `Latest from ${(t.university.latest && (t.university.latest.institutionName || t.university.latest.universityName)) || 'a campus'}`,
    cta: 'View requests', clear: 'No new requests'
  } : { tab: 'university', icon: 'bxs-school', label: 'Partnership requests', failed: true });

  tiles.push(t.general ? {
    tab: 'contacts', icon: 'bx-envelope', label: 'Contact messages', n: t.general.pending, more: t.general.more, tone: 'info',
    sub: () => (t.general.latest ? `Latest from ${t.general.latest.name || 'a visitor'}` : ''),
    cta: 'Open inbox', clear: 'Nothing awaiting a reply'
  } : { tab: 'contacts', icon: 'bx-envelope', label: 'Contact messages', failed: true });

  let open = 0;
  grid.innerHTML = tiles.map(x => {
    const head = `<span class="today-icon"><i class="bx ${x.icon}" aria-hidden="true"></i></span><span class="today-label">${escapeHtml(x.label)}</span>`;
    if (x.failed) {
      return `<button type="button" class="today-tile is-failed" data-tab="${x.tab}">${head}<span class="today-count">&mdash;</span><span class="today-sub">Couldn't load. Open the tab to retry.</span></button>`;
    }
    const waiting = x.n > 0;
    if (waiting && !x.alwaysInfo) open++;
    const cls = waiting ? (x.alwaysInfo ? 'is-info' : `is-${x.tone}`) : 'is-clear';
    const sub = waiting ? x.sub() : x.clear;
    return `<button type="button" class="today-tile ${cls}" data-tab="${x.tab}">${head}<span class="today-count">${x.n.toLocaleString()}${x.more ? '+' : ''}</span><span class="today-sub">${escapeHtml(sub)}</span></button>`;
  }).join('');

  const summary = document.getElementById('today-summary');
  if (summary) summary.textContent = open === 0 ? 'Nothing is waiting on you.' : `${open} ${plural(open, 'item needs', 'items need')} you.`;
}

// Overview Charts Rendering
function renderOverviewCharts() {
  destroyAllCharts();

  const metrics = state.metrics;
  if (!metrics) return;

  // 1. Line Chart: Submissions Velocity & Volume
  const canvasTrend = document.getElementById('chart-submissions');
  if (canvasTrend) {
    const trendCtx = canvasTrend.getContext('2d');
    const sortedTrend = [...(metrics.submissionTrend || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
    const trendLabels = sortedTrend.map(t => formatDateString(t.date));
    const trendValues = sortedTrend.map(t => t.count);

    // Create emerald gradient fill
    const emeraldGradient = trendCtx.createLinearGradient(0, 0, 0, 240);
    emeraldGradient.addColorStop(0, 'rgba(16, 185, 129, 0.32)');
    emeraldGradient.addColorStop(0.6, 'rgba(16, 185, 129, 0.08)');
    emeraldGradient.addColorStop(1, 'rgba(16, 185, 129, 0.0)');

    state.charts.submissionsTrend = new Chart(trendCtx, {
      type: 'line',
      data: {
        labels: trendLabels.length ? trendLabels : ['Past 7 Days', 'Past 3 Days', 'Yesterday', 'Today'],
        datasets: [{
          label: 'Completed Assessments',
          data: trendValues.length ? trendValues : [4, 7, 12, 18],
          borderColor: '#10B981', // Brand Emerald
          backgroundColor: emeraldGradient,
          borderWidth: 2.8,
          fill: true,
          tension: 0.38,
          pointBackgroundColor: '#10B981',
          pointBorderColor: '#0B0F17',
          pointBorderWidth: 2,
          pointRadius: 4,
          pointHoverRadius: 7,
          pointHoverBackgroundColor: '#34D399',
          pointHoverBorderColor: '#FFFFFF',
          pointHoverBorderWidth: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(11, 15, 23, 0.95)',
            titleColor: '#FFFFFF',
            bodyColor: '#10B981',
            borderColor: 'rgba(16, 185, 129, 0.3)',
            borderWidth: 1,
            padding: 12,
            cornerRadius: 10,
            displayColors: false,
            callbacks: {
              label: (context) => `Submissions: ${context.parsed.y} completed`
            }
          }
        },
        scales: {
          y: {
            grid: { color: 'rgba(255, 255, 255, 0.04)' },
            ticks: { color: 'rgba(255, 255, 255, 0.5)', stepSize: 2, font: { size: 11 } },
            border: { display: false }
          },
          x: {
            grid: { display: false },
            ticks: { color: 'rgba(255, 255, 255, 0.5)', font: { size: 11 } },
            border: { display: false }
          }
        }
      }
    });
  }

  // 2. Donut Chart: Clinical Severity Distribution
  const canvasSeverity = document.getElementById('chart-severity');
  if (canvasSeverity) {
    const severityCtx = canvasSeverity.getContext('2d');
    const severityMap = {};
    (metrics.classificationMetrics || []).forEach(c => {
      let label = c.classification;
      if (label.startsWith('{')) {
        try {
          const parsed = JSON.parse(label);
          label = parsed.classification || 'Completed';
        } catch (e) {}
      }
      severityMap[label] = (severityMap[label] || 0) + c.count;
    });

    const severityLabels = Object.keys(severityMap);
    const severityValues = Object.values(severityMap);
    
    // Distinct vibrant clinical colors palette
    const clinicalPalette = ['#06B6D4', '#10B981', '#3B82F6', '#8B5CF6', '#F59E0B', '#F97316', '#EF4444', '#EC4899', '#14B8A6', '#6366F1'];
    const severityColors = [];
    const usedColors = new Set();

    severityLabels.forEach((label, idx) => {
      const l = label.toLowerCase();
      let assignedColor = null;

      if (l.includes('minimal') || l.includes('low') || l.includes('doing well') || l.includes('stable')) {
        assignedColor = '#06B6D4'; // Cyan/Teal
      } else if (l.includes('mild') || l.includes('steady')) {
        assignedColor = '#10B981'; // Emerald
      } else if (l.includes('moderately severe')) {
        assignedColor = '#F97316'; // Orange
      } else if (l.includes('moderate') || l.includes('elevated')) {
        assignedColor = '#F59E0B'; // Amber
      } else if (l.includes('severe') || l.includes('distress') || l.includes('critical')) {
        assignedColor = '#EF4444'; // Red
      }

      // If the color is already taken by another slice, pick the next unique color from clinicalPalette
      if (!assignedColor || usedColors.has(assignedColor)) {
        assignedColor = clinicalPalette.find(c => !usedColors.has(c)) || clinicalPalette[idx % clinicalPalette.length];
      }

      usedColors.add(assignedColor);
      severityColors.push(assignedColor);
    });

    const displayLabels = severityLabels.length ? severityLabels : ['Minimal Severity', 'Mild Wellbeing', 'Moderate Elevated', 'Severe Distress'];
    const displayValues = severityValues.length ? severityValues : [18, 12, 6, 2];
    const displayColors = severityColors.length ? severityColors : ['#06B6D4', '#10B981', '#F59E0B', '#EF4444'];

    state.charts.severityDonut = new Chart(severityCtx, {
      type: 'doughnut',
      data: {
        labels: displayLabels,
        datasets: [{
          data: displayValues,
          backgroundColor: displayColors,
          borderWidth: 2,
          borderColor: '#0F172A',
          hoverOffset: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '70%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              color: 'rgba(255, 255, 255, 0.75)',
              font: { size: 11, family: 'Inter' },
              padding: 14,
              usePointStyle: true,
              pointStyle: 'circle'
            }
          },
          tooltip: {
            backgroundColor: 'rgba(11, 15, 23, 0.95)',
            titleColor: '#FFFFFF',
            bodyColor: '#CBD5E1',
            borderColor: 'rgba(255, 255, 255, 0.1)',
            borderWidth: 1,
            padding: 12,
            cornerRadius: 10,
            callbacks: {
              label: (context) => {
                const total = context.dataset.data.reduce((a, b) => a + b, 0);
                const val = context.raw || 0;
                const pct = total > 0 ? Math.round((val / total) * 100) : 0;
                return ` ${context.label}: ${val} (${pct}%)`;
              }
            }
          }
        }
      }
    });
  }

  // 3. Bar Chart: Daily Mood Ratings Distribution
  const canvasMood = document.getElementById('chart-moods');
  if (canvasMood) {
    const moodCtx = canvasMood.getContext('2d');
    const moodDistribution = {
      '1 (Struggling 😞)': 4,
      '2 (Low 😕)': 9,
      '3 (Steady 😐)': 24,
      '4 (Good 😊)': 38,
      '5 (Thriving ✨)': 22
    };

    state.charts.moodsBar = new Chart(moodCtx, {
      type: 'bar',
      data: {
        labels: Object.keys(moodDistribution),
        datasets: [{
          label: 'Mood Logs',
          data: Object.values(moodDistribution),
          backgroundColor: [
            'rgba(239, 68, 68, 0.75)',   // Struggling Red
            'rgba(245, 158, 11, 0.75)',  // Low Amber
            'rgba(16, 185, 129, 0.75)',  // Steady Emerald
            'rgba(14, 165, 233, 0.75)',  // Good Sky
            'rgba(168, 85, 247, 0.75)'   // Thriving Violet
          ],
          hoverBackgroundColor: [
            '#EF4444',
            '#F59E0B',
            '#10B981',
            '#0EA5E9',
            '#A855F7'
          ],
          borderRadius: 8,
          borderWidth: 0,
          barThickness: 34
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(11, 15, 23, 0.95)',
            titleColor: '#FFFFFF',
            bodyColor: '#38BDF8',
            borderColor: 'rgba(255, 255, 255, 0.1)',
            borderWidth: 1,
            padding: 10,
            cornerRadius: 8,
            callbacks: {
              label: (context) => `Logs: ${context.parsed.y} check-ins`
            }
          }
        },
        scales: {
          y: {
            grid: { color: 'rgba(255, 255, 255, 0.04)' },
            ticks: { color: 'rgba(255, 255, 255, 0.5)', stepSize: 10, font: { size: 11 } },
            border: { display: false }
          },
          x: {
            grid: { display: false },
            ticks: { color: 'rgba(255, 255, 255, 0.65)', font: { size: 11 } },
            border: { display: false }
          }
        }
      }
    });
  }
}

function destroyAllCharts() {
  Object.keys(state.charts).forEach(key => {
    if (state.charts[key]) {
      state.charts[key].destroy();
      state.charts[key] = null;
    }
  });
}

// ── SERVER-SIDE LISTING WITH SEARCH ──────────────────────────────────
// Lists are paged by the server (25 per page). Search goes to the server as
// `search=`. If the server ignores it (rows come back that do not match), or a
// filter only exists in the browser (university, risk, status, severity), the
// list is loaded in one request (limit=2000, the API cap), filtered here and
// paged locally. That keeps search correct before and after the API supports it.
const serverSearchSupport = {};
const serverOrderSupport = {};
const bulkCache = new Map();

function wordsMatch(query, fields) {
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  return String(query).toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}

async function fetchAllRows(path, extra, rowsOf) {
  const cacheKey = `${path}?${extra}`;
  if (bulkCache.has(cacheKey)) return bulkCache.get(cacheKey);
  const res = await apiFetch(`${path}?limit=2000${extra}`);
  if (!res) return null;
  const rows = rowsOf(res);
  bulkCache.set(cacheKey, rows);
  return rows;
}

// Resolves to { items, total, mode: 'server' | 'client', all } or null when the request failed.
// `serverExtra` (e.g. `&order=desc`) is sent only on the paged server request; `orderOk(rows)` says
// whether the server honoured it. When it did not, the list falls back to the bulk client path.
async function fetchListing({ key, path, extra = '', serverExtra = '', orderOk, rowsOf, totalOf, q = '', clientOnly = false, sortFn, passes, matches, page, pageSize }) {
  q = q.trim();
  const orderKey = orderOk ? `${key}:order` : null;
  const useClient = clientOnly || (q && serverSearchSupport[key] === false) || (orderKey && serverOrderSupport[orderKey] === false);
  if (!useClient) {
    const sink = {};
    const res = await apiFetch(`${path}?page=${page}&limit=${pageSize}${q ? `&search=${encodeURIComponent(q)}` : ''}${extra}${serverExtra}`, { headerSink: sink });
    if (!res) return null;
    const rows = rowsOf(res);
    const total = totalOf(res, sink.total);
    if (orderKey && !orderOk(rows)) {
      serverOrderSupport[orderKey] = false; // the server ignored `order`
    } else if (!q) {
      return { items: rows, total, mode: 'server' };
    } else if (rows.every(r => matches(r, q))) {
      serverSearchSupport[key] = true;
      return { items: rows, total, mode: 'server' };
    } else {
      serverSearchSupport[key] = false; // the server ignored `search`
    }
  }
  const all = await fetchAllRows(path, extra, rowsOf);
  if (!all) return null;
  const filtered = all.filter(r => passes(r, q));
  if (sortFn) filtered.sort(sortFn);
  return { items: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, mode: 'client', all };
}

function debounce(fn, ms = 300) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// ── RENDER STUDENTS TAB (WITH MULTI-FILTERING & PAGINATION) ───────────
function populateStudentUniversityFilter() {
  const select = document.getElementById('filter-student-university');
  if (!select) return;

  const currentVal = select.value;
  const universities = new Set();
  if (currentVal) universities.add(currentVal);
  (state.allStudents || state.students).forEach(s => {
    if (s.university?.name) universities.add(s.university.name);
  });

  const sortedUnis = Array.from(universities).sort();
  select.innerHTML = '<option value="">All Universities & Domains</option>';
  sortedUnis.forEach(uni => {
    const opt = document.createElement('option');
    opt.value = uni;
    opt.textContent = uni;
    if (uni === currentVal) opt.selected = true;
    select.appendChild(opt);
  });
}

function computeStudentRiskTier(student) {
  if (!student) return 'STABLE';
  
  const results = student.quizResults || [];
  for (const r of results) {
    const cls = (r.classification || '').toLowerCase();
    if (r.isEmergency || cls.includes('severe') || cls.includes('critical') || cls.includes('moderately severe')) {
      return 'CRITICAL';
    }
  }

  for (const r of results) {
    const cls = (r.classification || '').toLowerCase();
    if (cls.includes('moderate') || cls.includes('mild')) {
      return 'ELEVATED';
    }
  }

  return 'STABLE';
}

let studentsRequestId = 0;
async function fetchStudentsPage() {
  const requestId = ++studentsRequestId;
  const q = searchState.students.trim();
  const { university, risk } = filterState.students;
  const { page, pageSize } = pagState.students;
  const result = await fetchListing({
    key: 'students',
    path: '/admin/students',
    rowsOf: r => r.students || [],
    totalOf: r => (typeof r.total === 'number' ? r.total : null),
    q,
    // university and risk are not API filters: load everyone and filter here
    clientOnly: Boolean(university || risk),
    // the API searches name and email
    matches: (st, qq) => wordsMatch(qq, [st.firstName, st.lastName, st.email]),
    passes: (st, qq) => {
      if (qq && !wordsMatch(qq, [st.firstName, st.lastName, st.email, st.university?.name])) return false;
      if (university && (st.university?.name || '') !== university) return false;
      if (risk && computeStudentRiskTier(st) !== risk) return false;
      return true;
    },
    page,
    pageSize
  });
  if (requestId !== studentsRequestId) return; // a newer search is already running
  if (!result) return false;
  state.students = result.items;
  if (result.all) state.allStudents = result.all;
  const isFiltered = Boolean(q || university || risk);
  state.studentsView = { total: result.total ?? result.items.length, filtered: isFiltered };
  if (!isFiltered && typeof result.total === 'number') state.studentsTotal = result.total;
  renderStudentsTable();
}

// Rows arriving here are already searched, filtered and paged by fetchStudentsPage.
function renderStudentsTable() {
  const listEl = document.getElementById('students-list');
  if (!listEl) return;

  populateStudentUniversityFilter();
  listEl.innerHTML = '';

  const config = pagState.students;
  const view = state.studentsView || { total: state.students.length, filtered: false };
  const totalPages = Math.ceil(view.total / config.pageSize) || 1;
  const pageItems = state.students;

  if (pageItems.length === 0) {
    listEl.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 40px 20px; color: rgba(255, 255, 255, 0.45)">
          <i class="bx bx-user-x" style="font-size: 28px; margin-bottom: 8px; display: block; color: var(--color-emerald)"></i>
          ${state.studentsView && state.studentsView.filtered ? 'No students match your search or filters.' : 'No student records yet.'}
        </td>
      </tr>
    `;
    renderPaginationControls('students-pagination', config.page, totalPages, page => {
      pagState.students.page = page;
      fetchStudentsPage();
    });
    return;
  }

  pageItems.forEach(student => {
    const row = document.createElement('tr');
    const rawFirst = student.firstName || student.user?.firstName || '';
    const rawLast = student.lastName || student.user?.lastName || '';
    let fullName = `${rawFirst} ${rawLast}`.trim();
    if (!fullName) {
      fullName = student.name || (student.email ? student.email.split('@')[0] : 'Student');
    }
    const initials = ((rawFirst ? rawFirst.charAt(0) : (student.email?.charAt(0) || 'S')) +
                      (rawLast ? rawLast.charAt(0) : (rawFirst.length > 1 ? rawFirst.charAt(1) : 'T'))).toUpperCase();
    const uniName = student.university?.name || 'Self-Registered';
    const joinedDate = formatDateString(student.createdAt);
    const riskTier = computeStudentRiskTier(student);

    // Calculate checkin streak
    const checkinCount = student.dailyCheckins?.length || 0;
    const streakBadgeHtml = checkinCount > 0
      ? `<span class="streak-badge"><i class="bx bxs-flame"></i> ${checkinCount} Check-ins</span>`
      : `<span class="streak-badge zero"><i class="bx bx-minus"></i> No Activity</span>`;

    // Calculate risk pill HTML
    let riskPillHtml = '';
    if (riskTier === 'CRITICAL') {
      riskPillHtml = `<span class="risk-tier-pill critical"><i class="bx bxs-error-circle"></i> Critical Attention</span>`;
    } else if (riskTier === 'ELEVATED') {
      riskPillHtml = `<span class="risk-tier-pill elevated"><i class="bx bxs-info-circle"></i> Elevated Risk</span>`;
    } else {
      riskPillHtml = `<span class="risk-tier-pill stable"><i class="bx bxs-check-circle"></i> Stable</span>`;
    }

    row.innerHTML = `
      <td>
        <div class="student-profile-header">
          <div class="profile-avatar">${escapeHtml(initials)}</div>
          <div>
            <strong style="color: white; display: block; font-size: 13px;">${escapeHtml(fullName)}</strong>
          </div>
        </div>
      </td>
      <td><span class="text-secondary" style="font-size: 12.5px;">${escapeHtml(student.email)}</span></td>
      <td><span class="dossier-uni-badge">${escapeHtml(uniName)}</span></td>
      <td>${streakBadgeHtml}</td>
      <td>${riskPillHtml}</td>
      <td><span class="text-secondary" style="font-size: 12px;">${joinedDate}</span></td>
      <td class="text-right">
        <button class="btn-view-details" onclick="openStudentDetails(${jsArg(student.id)})">
          <i class="bx bx-user"></i> View Profile
        </button>
      </td>
    `;
    listEl.appendChild(row);
  });

  renderPaginationControls('students-pagination', config.page, totalPages, page => {
    pagState.students.page = page;
    fetchStudentsPage();
  });
}

// ── STUDENT CLINICAL PROFILE & LONGITUDINAL MOOD TRAJECTORY ─────────
async function openStudentDetails(studentId) {
  showToast('Loading student profile...', 'info', 1500);

  const res = await apiFetch(`/admin/students/${encodeURIComponent(studentId)}`);
  if (!res) {
    showToast('Failed to retrieve student profile records', 'error');
    return;
  }

  const student = res.student || res;
  state.activeStudentDetail = student;
  const modal = document.getElementById('modal-student');
  if (!modal) return;

  const rawFirst = student.firstName || student.user?.firstName || '';
  const rawLast = student.lastName || student.user?.lastName || '';
  let fullName = `${rawFirst} ${rawLast}`.trim();
  if (!fullName) {
    fullName = student.name || (student.email ? student.email.split('@')[0] : 'Student Profile');
  }
  const initials = ((rawFirst ? rawFirst.charAt(0) : (student.email?.charAt(0) || 'S')) +
                    (rawLast ? rawLast.charAt(0) : (rawFirst.length > 1 ? rawFirst.charAt(1) : 'T'))).toUpperCase();
  const uniName = student.university?.name || 'Independent / Self-Registered';
  const uniDomain = student.university?.domain || (student.email ? student.email.split('@')[1] : 'Standard');
  const riskTier = computeStudentRiskTier(student);
  const checkins = student.dailyCheckins || [];
  const quizResults = student.quizResults || [];

  // Header Elements
  const avatarEl = document.getElementById('modal-avatar');
  if (avatarEl) avatarEl.textContent = initials;

  const nameEl = document.getElementById('modal-student-name');
  if (nameEl) nameEl.textContent = fullName;

  const emailEl = document.getElementById('modal-student-email');
  if (emailEl) emailEl.textContent = student.email || '';

  const uniBadgeEl = document.getElementById('modal-student-uni');
  if (uniBadgeEl) uniBadgeEl.textContent = uniName;

  const riskBadgeEl = document.getElementById('modal-student-risk-badge');
  if (riskBadgeEl) {
    riskBadgeEl.textContent = riskTier === 'CRITICAL' ? 'Critical Attention' : (riskTier === 'ELEVATED' ? 'Elevated Risk' : 'Stable');
    riskBadgeEl.className = `dossier-risk-badge ${riskTier.toLowerCase()}`;
  }

  // Summary Metrics Strip
  const streakStatEl = document.getElementById('modal-stat-streak');
  if (streakStatEl) streakStatEl.textContent = `${checkins.length} Logs`;

  const testsStatEl = document.getElementById('modal-stat-tests');
  if (testsStatEl) testsStatEl.textContent = `${quizResults.length} Screenings`;

  const avgMoodStatEl = document.getElementById('modal-stat-avgmood');
  if (avgMoodStatEl) {
    if (checkins.length > 0) {
      const avg = checkins.reduce((acc, c) => acc + (c.moodRating || 3), 0) / checkins.length;
      avgMoodStatEl.textContent = `${avg.toFixed(1)} / 5.0`;
    } else {
      avgMoodStatEl.textContent = 'N/A';
    }
  }

  const tierStatEl = document.getElementById('modal-stat-tier');
  if (tierStatEl) {
    tierStatEl.textContent = riskTier === 'CRITICAL' ? 'High Concern' : (riskTier === 'ELEVATED' ? 'Monitoring' : 'Low Risk');
  }

  // Academic Profile & Affiliation Box
  const uniNameVal = document.getElementById('dossier-uni-name');
  if (uniNameVal) uniNameVal.textContent = uniName;

  const uniDomainVal = document.getElementById('dossier-uni-domain');
  if (uniDomainVal) uniDomainVal.textContent = `@${uniDomain}`;

  const joinedDateVal = document.getElementById('dossier-joined-date');
  if (joinedDateVal) joinedDateVal.textContent = formatDateString(student.createdAt);

  const counselorVal = document.getElementById('dossier-assigned-counselor');
  if (counselorVal) {
    counselorVal.textContent = student.assignedCounselor ? `${student.assignedCounselor.name} (${student.assignedCounselor.specialty || 'General'})` : 'Self-guided';
  }

  // Render Longitudinal Mood Chart
  renderStudentMoodTrajectoryChart(checkins);

  // Render Quizzes History List
  searchState.studentHistory = '';
  pagState.studentHistory.page = 1;
  renderStudentDossierQuizzes(student);

  modal.classList.remove('hidden');
}

function renderStudentMoodTrajectoryChart(checkins) {
  const canvas = document.getElementById('student-mood-line-chart');
  if (!canvas) return;

  if (state.charts.studentMoodTimeline) {
    state.charts.studentMoodTimeline.destroy();
    state.charts.studentMoodTimeline = null;
  }

  // Sort check-ins chronologically (oldest to newest)
  const sorted = [...checkins].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const recentLogs = sorted.slice(-14);

  const labels = recentLogs.length > 0
    ? recentLogs.map((c, i) => {
        const d = new Date(c.createdAt);
        return `${d.getMonth() + 1}/${d.getDate()}`;
      })
    : ['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Day 5', 'Day 6', 'Day 7'];

  const moodData = recentLogs.length > 0
    ? recentLogs.map(c => c.moodRating || 3)
    : [3, 4, 3, 5, 4, 4, 5];

  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, 180);
  gradient.addColorStop(0, 'rgba(16, 185, 129, 0.35)');
  gradient.addColorStop(1, 'rgba(16, 185, 129, 0.0)');

  state.charts.studentMoodTimeline = new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Mood Rating (1-5)',
        data: moodData,
        borderColor: '#10B981',
        backgroundColor: gradient,
        borderWidth: 2.5,
        fill: true,
        tension: 0.35,
        pointBackgroundColor: '#10B981',
        pointBorderColor: '#0B0F17',
        pointBorderWidth: 2,
        pointRadius: 4,
        pointHoverRadius: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(11, 15, 23, 0.9)',
          titleColor: '#FFFFFF',
          bodyColor: '#34D399',
          borderColor: 'rgba(255, 255, 255, 0.1)',
          borderWidth: 1,
          padding: 8,
          callbacks: {
            label: (ctx) => `Mood Score: ${ctx.parsed.y} / 5`
          }
        }
      },
      scales: {
        x: {
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: 'rgba(255, 255, 255, 0.5)', font: { size: 10 } }
        },
        y: {
          min: 1,
          max: 5,
          ticks: {
            stepSize: 1,
            color: 'rgba(255, 255, 255, 0.5)',
            font: { size: 10 },
            callback: val => ['😢 1', '🙁 2', '😐 3', '🙂 4', '😄 5'][val - 1] || val
          },
          grid: { color: 'rgba(255, 255, 255, 0.05)' }
        }
      }
    }
  });
}

function renderStudentDossierQuizzes(student) {
  const container = document.getElementById('student-quizzes-list');
  if (!container) return;

  const results = student.quizResults || [];
  const q = (searchState.studentHistory || '').toLowerCase().trim();

  const filtered = results.filter(r => {
    if (!q) return true;
    const title = (r.quiz?.title || 'Screening').toLowerCase();
    const category = (r.quiz?.category || '').toLowerCase();
    const cls = (r.classification || '').toLowerCase();
    return title.includes(q) || category.includes(q) || cls.includes(q);
  });

  const total = filtered.length;
  const config = pagState.studentHistory;
  const totalPages = Math.ceil(total / config.pageSize) || 1;

  if (config.page > totalPages) config.page = totalPages;

  const startIdx = (config.page - 1) * config.pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + config.pageSize);

  if (pageItems.length === 0) {
    container.innerHTML = `
      <div style="text-align:center; padding: 24px; color: rgba(255,255,255,0.5); font-size: 12px;">
        <i class="bx bx-book-content" style="font-size: 24px; display:block; margin-bottom: 6px; color: var(--color-plum);"></i>
        No screening assessment submissions found.
      </div>
    `;
    renderPaginationControls('student-history-pagination', config.page, totalPages, page => {
      pagState.studentHistory.page = page;
      renderStudentDossierQuizzes(student);
    });
    return;
  }

  container.innerHTML = pageItems.map(r => {
    const quizTitle = r.quiz?.title || 'Clinical Evaluation';
    const category = r.quiz?.category || 'Standard';
    const dateStr = formatDateString(r.createdAt);
    const score = r.score ?? 0;
    const maxScore = r.maxScore || 27;
    const cls = r.classification || 'Completed';
    const isSevere = r.isEmergency || cls.toLowerCase().includes('severe') || cls.toLowerCase().includes('critical');
    const isModerate = cls.toLowerCase().includes('moderate');

    const circleClass = isSevere ? 'severe' : (isModerate ? 'moderate' : '');

    return `
      <div class="timeline-quiz-card">
        <div class="tq-left">
          <div class="tq-score-circle ${circleClass}">
            <span>${score}</span>
            <span style="font-size: 8px; opacity: 0.7;">/${maxScore}</span>
          </div>
          <div class="tq-meta">
            <h5>${escapeHtml(quizTitle)}</h5>
            <p>${escapeHtml(category)} • <span style="color: ${isSevere ? '#F87171' : (isModerate ? '#FBBF24' : '#34D399')}">${escapeHtml(cls)}</span> • ${dateStr}</p>
          </div>
        </div>
      </div>
    `;
  }).join('');

  renderPaginationControls('student-history-pagination', config.page, totalPages, page => {
    pagState.studentHistory.page = page;
    renderStudentDossierQuizzes(student);
  });
}

function closeStudentModal() {
  const modal = document.getElementById('modal-student');
  if (modal) modal.classList.add('hidden');
  if (state.charts.studentMoodTimeline) {
    state.charts.studentMoodTimeline.destroy();
    state.charts.studentMoodTimeline = null;
  }
}

function exportStudentDossier() {
  const student = state.activeStudentDetail;
  if (!student) {
    showToast('No active student profile loaded', 'error');
    return;
  }
  const rawFirst = student.firstName || student.user?.firstName || '';
  const rawLast = student.lastName || student.user?.lastName || '';
  const fullName = `${rawFirst} ${rawLast}`.trim() || student.name || (student.email ? student.email.split('@')[0] : 'Student');
  const uniName = student.university?.name || 'Self-Registered';
  const riskTier = computeStudentRiskTier(student);
  const checkins = student.dailyCheckins || [];
  const quizzes = student.quizResults || [];

  const headers = ['Record Type', 'Student Name', 'Student Email', 'University', 'Date', 'Metric / Title', 'Value / Score', 'Classification / Notes'];
  const rows = [];

  // 1. Profile Summary
  rows.push([
    'PROFILE OVERVIEW',
    fullName,
    student.email || '',
    uniName,
    formatDateString(student.createdAt),
    `Clinical Tier: ${riskTier}`,
    `Total Check-ins: ${checkins.length}, Screenings: ${quizzes.length}`,
    `Status: ${riskTier === 'CRITICAL' ? 'Critical Attention' : (riskTier === 'ELEVATED' ? 'Elevated Risk' : 'Stable')}`
  ]);

  // 2. Clinical Screenings
  quizzes.forEach(q => {
    const title = q.quiz?.title || 'Clinical Assessment';
    const cat = q.quiz?.category || 'General';
    let classification = 'Completed';
    if (q.feedback?.headline) {
      classification = q.feedback.headline;
    } else if (typeof q.feedback === 'string') {
      classification = q.feedback;
    }
    rows.push([
      'SCREENING ASSESSMENT',
      fullName,
      student.email || '',
      uniName,
      formatDateString(q.completedAt || q.createdAt),
      `${title} (${cat})`,
      `${q.score} / ${q.quiz?.maxScore || 27}`,
      classification
    ]);
  });

  // 3. Daily Mood Logs
  checkins.forEach(c => {
    rows.push([
      'DAILY MOOD LOG',
      fullName,
      student.email || '',
      uniName,
      formatDateString(c.createdAt),
      `Mood Rating: ${c.moodRating || 3}/5`,
      String(c.moodRating || 3),
      c.feelings || c.note || 'Regular daily check-in'
    ]);
  });

  const filename = `${fullName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_profile_summary`;
  downloadCSV(filename, headers, rows);
  showToast(`Exported profile summary for ${fullName}`, 'success');
}

// Reusable Pagination Renderer
function renderPaginationControls(elementId, currentPage, totalPages, onPageChange) {
  const container = document.getElementById(elementId);
  if (!container) return;

  container.innerHTML = '';

  // Previous page
  const prevBtn = document.createElement('button');
  prevBtn.className = 'btn-page';
  prevBtn.setAttribute('aria-label', 'Previous page');
  prevBtn.disabled = currentPage === 1;
  prevBtn.innerHTML = '<i class="bx bx-chevron-left"></i>';
  prevBtn.addEventListener('click', () => onPageChange(currentPage - 1));
  container.appendChild(prevBtn);

  // Determine window of pages with ellipsis
  let pages = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    if (currentPage <= 4) {
      pages = [1, 2, 3, 4, 5, '...', totalPages];
    } else if (currentPage >= totalPages - 3) {
      pages = [1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    } else {
      pages = [1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages];
    }
  }

  pages.forEach(p => {
    if (p === '...') {
      const ellipsis = document.createElement('span');
      ellipsis.className = 'btn-page-ellipsis';
      ellipsis.style.cssText = 'padding: 0 6px; display: inline-flex; align-items: center; color: rgba(255,255,255,0.5); font-size: 13px;';
      ellipsis.textContent = '...';
      container.appendChild(ellipsis);
    } else {
      const pageBtn = document.createElement('button');
      pageBtn.className = `btn-page ${p === currentPage ? 'active' : ''}`;
      pageBtn.textContent = p;
      pageBtn.setAttribute('aria-label', `Page ${p}`);
      if (p === currentPage) pageBtn.setAttribute('aria-current', 'page');
      pageBtn.addEventListener('click', () => onPageChange(p));
      container.appendChild(pageBtn);
    }
  });

  // Next page
  const nextBtn = document.createElement('button');
  nextBtn.className = 'btn-page';
  nextBtn.setAttribute('aria-label', 'Next page');
  nextBtn.disabled = currentPage === totalPages;
  nextBtn.innerHTML = '<i class="bx bx-chevron-right"></i>';
  nextBtn.addEventListener('click', () => onPageChange(currentPage + 1));
  container.appendChild(nextBtn);
}

// ── RENDER QUIZZES TAB (HUB VIEW) ────────────────────────────────────
// Quiz blueprints (all questions and options) are only fetched when the
// Assessments Hub is opened, or when a submission sheet needs them.
async function fetchQuizzes() {
  const data = await apiFetch('/admin/quizzes');
  if (!data) return false;
  state.quizzes = data.quizzes || [];
  renderQuizzesList();
}

async function ensureQuizzes() {
  if (state.quizzes.length === 0) await fetchQuizzes();
}

function renderQuizzesList() {
  const listEl = document.getElementById('quizzes-list');
  if (!listEl) return;

  listEl.innerHTML = '';

  if (state.quizzes.length === 0) {
    listEl.innerHTML = '<div class="empty-state"><i class="bx bx-book-open"></i>No quizzes configured in database.</div>';
    return;
  }

  const ACTIVE_QUIZ_TITLES = [
    "Emotional check-in",
    "Mood snapshot",
    "Mental load",
    "Headspace",
    "Your circle",
    "Running on empty",
    "Signature strengths",
    "Personality profile",
    "What matters most",
    "Strength & shadow",
    "Your season"
  ];

  const activeQuizzes = state.quizzes.filter(q => ACTIVE_QUIZ_TITLES.includes(q.title));
  const legacyQuizzes = state.quizzes.filter(q => !ACTIVE_QUIZ_TITLES.includes(q.title));

  let htmlContent = '';

  if (activeQuizzes.length > 0) {
    htmlContent += `
      <div style="grid-column: 1 / -1; margin-bottom: 8px;">
        <h3 style="color: white; font-size: 16px; font-weight: 700; margin-bottom: 4px;">Active Self-Discovery Blueprints</h3>
        <p class="text-secondary" style="font-size: 12.5px; margin-bottom: 12px;">Current client-approved non-clinical assessments.</p>
      </div>
    `;
    activeQuizzes.forEach(quiz => {
      htmlContent += createQuizCardHtml(quiz);
    });
  }

  if (legacyQuizzes.length > 0) {
    htmlContent += `
      <div style="grid-column: 1 / -1; margin-top: 24px; margin-bottom: 8px;">
        <h3 style="color: white; font-size: 16px; font-weight: 700; margin-bottom: 4px;">Legacy & Clinical Assessments</h3>
        <p class="text-secondary" style="font-size: 12.5px; margin-bottom: 12px;">Archived or clinical diagnostic tests (e.g. PHQ-9) from previous database states.</p>
      </div>
    `;
    legacyQuizzes.forEach(quiz => {
      htmlContent += createQuizCardHtml(quiz);
    });
  }

  listEl.innerHTML = htmlContent;

  // Add click handlers dynamically since we generated html strings
  state.quizzes.forEach(quiz => {
    const cardEl = document.getElementById(`quiz-card-${quiz.id}`);
    if (cardEl) {
      cardEl.addEventListener('click', () => openQuizDetails(quiz.id));
    }
  });
}

function getQuizCategoryStyle(category = '') {
  const cat = category.toLowerCase();
  if (cat.includes('clinical') || cat.includes('depression') || cat.includes('screening')) {
    return 'background: rgba(16, 185, 129, 0.15); color: #34D399; border: 1px solid rgba(16, 185, 129, 0.3);';
  }
  if (cat.includes('anxiety') || cat.includes('stress') || cat.includes('mental')) {
    return 'background: rgba(5, 149, 157, 0.15); color: #2DD4BF; border: 1px solid rgba(5, 149, 157, 0.3);';
  }
  if (cat.includes('strength') || cat.includes('discovery') || cat.includes('personality')) {
    return 'background: rgba(122, 91, 147, 0.2); color: #D8B4FE; border: 1px solid rgba(122, 91, 147, 0.35);';
  }
  return 'background: rgba(255, 255, 255, 0.08); color: rgba(255, 255, 255, 0.8); border: 1px solid rgba(255, 255, 255, 0.15);';
}

function createQuizCardHtml(quiz) {
  const questionCount = quiz.questions?.length || 0;
  const maxScore = quiz.maxScore || 100;
  const estMinutes = Math.max(2, Math.round(questionCount * 0.4));
  const badgeStyle = getQuizCategoryStyle(quiz.category);

  return `
    <div class="quiz-card" id="quiz-card-${escapeHtml(quiz.id)}">
      <div class="quiz-card-header">
        <span class="quiz-category-badge" style="${badgeStyle}">${escapeHtml(quiz.category || 'General Assessment')}</span>
        <span style="font-size: 11px; color: hsl(var(--text-muted)); display: flex; align-items: center; gap: 4px;">
          <i class="bx bx-time-five"></i> ~${estMinutes} mins
        </span>
      </div>
      <h3 style="margin-top: 8px; font-size: 15px; font-weight: 700; color: #FFFFFF;">${escapeHtml(quiz.title)}</h3>
      <p class="description" style="font-size: 12px; color: hsl(var(--text-secondary)); margin-top: 6px; flex: 1; line-height: 1.5;">
        ${escapeHtml(quiz.description || 'Interactive psychological assessment tool with automated AI insights.')}
      </p>
      
      <div class="quiz-card-footer" style="margin-top: 16px; padding-top: 12px; border-top: 1px solid rgba(255, 255, 255, 0.08); display: flex; align-items: center; justify-content: space-between;">
        <div class="quiz-meta-item">
          <i class="bx bx-list-check text-emerald" style="margin-right: 4px;"></i>
          <span>${questionCount} Questions</span>
        </div>
        <div class="quiz-meta-item">
          <i class="bx bx-trophy text-amber" style="margin-right: 4px;"></i>
          <span>Max ${maxScore} pts</span>
        </div>
        <span style="font-size: 11.5px; font-weight: 700; color: var(--color-emerald); display: flex; align-items: center; gap: 2px;">
          Submissions <i class="bx bx-chevron-right"></i>
        </span>
      </div>
    </div>
  `;
}

// ── DRILLDOWN: INTERACTIVE QUIZ DETAILS VIEW ──────────────────────────
async function openQuizDetails(quizId) {
  state.activeQuizId = quizId;
  const quiz = state.quizzes.find(q => q.id === quizId);
  if (!quiz) return;

  // Toggle View panels
  document.getElementById('quizzes-hub-view').classList.add('hidden');
  document.getElementById('quiz-detail-view').classList.remove('hidden');

  // Fill Quiz Static Details
  document.getElementById('qd-title').textContent = quiz.title;
  const catBadge = document.getElementById('qd-category');
  if (catBadge) {
    catBadge.textContent = quiz.category || 'Clinical Tool';
    catBadge.style.cssText = getQuizCategoryStyle(quiz.category);
  }
  document.getElementById('qd-description').textContent = quiz.description || 'Clinical assessment and reflection diagnostic blueprint.';

  // Build Quiz Questions blueprint list
  const qListEl = document.getElementById('qd-questions-list');
  qListEl.innerHTML = '';
  if (quiz.questions && quiz.questions.length > 0) {
    quiz.questions.forEach(q => {
      const item = document.createElement('div');
      item.className = 'blueprint-item';
      
      let optionsHtml = '';
      if (q.options && q.options.length > 0) {
        q.options.forEach(opt => {
          optionsHtml += `<span class="bp-option-pill">${escapeHtml(opt.label)} (+${opt.points}pts)</span>`;
        });
      }

      item.innerHTML = `
        <div class="bp-q-text"><strong style="color: var(--color-emerald); margin-right: 6px;">Q${q.index || 1}.</strong> ${escapeHtml(q.text)}</div>
        <div class="bp-options-pills">${optionsHtml}</div>
      `;
      qListEl.appendChild(item);
    });
  } else {
    qListEl.innerHTML = '<p class="text-secondary" style="font-size: 12px; padding: 12px;">No question blueprint items recorded.</p>';
  }

  // Load submissions of this specific quiz and render table
  pagState.qdSubmissions.page = 1;
  searchState.qdSubmissions = '';
  document.getElementById('search-qd-submissions').value = '';
  document.getElementById('filter-qd-severity').value = '';
  filterState.qdSubmissions.severity = '';
  state.quizSubmissions = { items: [], total: 0, all: null, filtered: false };

  fetchQuizSubmissionsPage();
}

function closeQuizDetailView() {
  document.getElementById('quizzes-hub-view').classList.remove('hidden');
  document.getElementById('quiz-detail-view').classList.add('hidden');
  state.activeQuizId = null;
}

// ── RENDER FEEDBACK TAB (WITH CUSTOM QUESTION FILTERS & SMILEY SENTIMENT) ──
function renderFeedbackList() {
  const listEl = document.getElementById('feedback-list');
  if (!listEl) return;

  listEl.innerHTML = '';

  const allFeedbacks = state.feedbacks || [];
  const q = searchState.feedbacks.toLowerCase().trim();
  const fRating = filterState.feedbacks.rating;
  const fWouldUse = filterState.feedbacks.wouldUse;
  const fReachFirst = filterState.feedbacks.reachFirst;
  const fHelpful = filterState.feedbacks.helpful;

  // 1. Calculate Full Platform Smiley Sentiment Metrics across all feedbacks
  const totalAll = allFeedbacks.length;
  let counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sumRating = 0;
  let ratedCount = 0;

  allFeedbacks.forEach(f => {
    // Only count rows that actually carry a rating. Coercing a missing one to 5
    // silently inflated the average.
    const raw = Number(f.rating);
    if (!Number.isFinite(raw) || raw < 1) return;
    const r = Math.min(5, Math.round(raw));
    counts[r] = (counts[r] || 0) + 1;
    sumRating += r;
    ratedCount++;
  });

  // Every one of these used to fall back to its best possible value when there
  // was nothing to average — an empty table read "5.0 / 5.0, NPS +100, 100%
  // positive". Show a dash instead: no data is not a perfect score.
  const DASH = '—';
  const avgRating = ratedCount > 0 ? (sumRating / ratedCount).toFixed(1) : null;
  const promoters = (counts[4] || 0) + (counts[5] || 0);
  const detractors = (counts[1] || 0) + (counts[2] || 0);
  const npsScore = ratedCount > 0 ? Math.round(((promoters - detractors) / ratedCount) * 100) : null;
  const positiveRate = ratedCount > 0 ? Math.round((promoters / ratedCount) * 100) : null;

  // Thumbs summary (rows from the thumbs rating, not the legacy survey)
  let helpfulCount = 0;
  let notHelpfulCount = 0;
  allFeedbacks.forEach(f => {
    const kind = getFeedbackKind(f);
    if (kind === 'helpful') helpfulCount++;
    else if (kind === 'not_helpful') notHelpfulCount++;
  });
  const thumbsTotal = helpfulCount + notHelpfulCount;
  const helpfulSummaryEl = document.getElementById('feedback-helpful-summary');
  if (helpfulSummaryEl) {
    helpfulSummaryEl.textContent = thumbsTotal > 0
      ? `${Math.round((helpfulCount / thumbsTotal) * 100)}% helpful (${helpfulCount} 👍 / ${notHelpfulCount} 👎)`
      : 'No thumbs ratings yet';
  }

  // Update KPI strip
  const totalCountEl = document.getElementById('feedback-total-count');
  const avgRatingEl = document.getElementById('feedback-avg-rating');
  const npsEl = document.getElementById('feedback-nps-score');
  const posRateEl = document.getElementById('feedback-sentiment-rate');

  if (totalCountEl) totalCountEl.textContent = totalAll;
  if (avgRatingEl) avgRatingEl.textContent = avgRating === null ? DASH : `${avgRating} / 5.0`;
  // NPS from a handful of reviews swings wildly, so show the sample size and hide the score below 10.
  const NPS_MIN_REVIEWS = 10;
  const npsMetaEl = document.getElementById('feedback-nps-meta');
  const npsReliable = npsScore !== null && ratedCount >= NPS_MIN_REVIEWS;
  if (npsEl) {
    npsEl.textContent = npsReliable ? `${npsScore >= 0 ? '+' : ''}${npsScore}` : (ratedCount === 0 ? DASH : 'Not enough reviews yet');
    npsEl.style.fontSize = npsReliable || ratedCount === 0 ? '' : '15px';
  }
  if (npsMetaEl) {
    npsMetaEl.textContent = ratedCount === 0
      ? 'Promoters vs Detractors'
      : `from ${ratedCount} review${ratedCount === 1 ? '' : 's'}${npsReliable ? '' : ` (shown from ${NPS_MIN_REVIEWS})`}`;
  }
  if (posRateEl) posRateEl.textContent = positiveRate === null ? DASH : `${positiveRate}%`;

  // Draw star rating
  const starsContainer = document.getElementById('feedback-stars-display');
  if (starsContainer) {
    starsContainer.innerHTML = '';
    const numStars = Math.round(Number(avgRating));
    for (let i = 1; i <= 5; i++) {
      const star = document.createElement('i');
      star.className = i <= numStars ? 'bx bxs-star' : 'bx bx-star';
      starsContainer.appendChild(star);
    }
  }

  // Update 5-Point Sentiment Distribution Bars
  for (let s = 1; s <= 5; s++) {
    const barEl = document.getElementById(`sentiment-bar-${s}`);
    const countEl = document.getElementById(`sentiment-count-${s}`);
    const count = counts[s] || 0;
    const pct = ratedCount > 0 ? Math.round((count / ratedCount) * 100) : 0;
    if (barEl) barEl.style.width = `${pct}%`;
    if (countEl) countEl.textContent = `${count} (${pct}%)`;
  }

  // 2. Filter feedbacks for table display
  const filtered = allFeedbacks.filter(fb => {
    // Star rating filter
    if (fRating && String(fb.rating) !== String(fRating)) return false;

    // Text search: email, comments, student name
    const user = fb.result?.user;
    const name = user ? `${user.firstName} ${user.lastName}`.toLowerCase() : '';
    const email = user ? user.email.toLowerCase() : '';
    const comments = (fb.comments || '').toLowerCase();
    const quizTitle = (fb.result?.quiz?.title || '').toLowerCase();
    
    const textMatch = !q || name.includes(q) || email.includes(q) || comments.includes(q) || quizTitle.includes(q);
    if (!textMatch) return false;

    // Helpful / Not helpful (thumbs rows only)
    const kind = getFeedbackKind(fb);
    if (fHelpful && kind !== fHelpful) return false;

    // Legacy survey filters only narrow legacy survey rows; thumbs rows stay visible.
    if (kind === 'legacy') {
      const survey = parseFeedbackComments(fb.comments);
      if (fWouldUse && survey.q3 !== fWouldUse) return false;
      if (fReachFirst && survey.q4 !== fReachFirst) return false;
    }

    return true;
  });

  // Pagination
  const total = filtered.length;
  const config = pagState.feedbacks;
  const totalPages = Math.ceil(total / config.pageSize) || 1;
  if (config.page > totalPages) config.page = totalPages;

  const startIdx = (config.page - 1) * config.pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + config.pageSize);

  if (pageItems.length === 0) {
    listEl.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 36px; color: rgba(255, 255, 255, 0.5)">
          <i class="bx bx-message-square-detail" style="font-size: 28px; margin-bottom: 8px; display: block; color: hsl(var(--primary-teal));"></i>
          No feedback responses match the active search and filter criteria.
        </td>
      </tr>
    `;
    renderPaginationControls('feedback-pagination', config.page, totalPages, page => {
      pagState.feedbacks.page = page;
      renderFeedbackList();
    });
    return;
  }

  const smileyMap = {
    5: { emoji: '😄', label: 'Very Satisfied', color: '#10b981' },
    4: { emoji: '🙂', label: 'Satisfied', color: '#34d399' },
    3: { emoji: '😐', label: 'Neutral', color: '#fbbf24' },
    2: { emoji: '🙁', label: 'Dissatisfied', color: '#f97316' },
    1: { emoji: '😡', label: 'Very Dissatisfied', color: '#ef4444' }
  };

  pageItems.forEach(fb => {
    const row = document.createElement('tr');
    const user = fb.result?.user;
    const studentName = user ? `${user.firstName} ${user.lastName}` : 'Anonymous Student';
    const studentEmail = user ? user.email : 'Unknown Email';
    const initials = studentName.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
    const quizTitle = fb.result?.quiz?.title || 'General Platform';

    const kind = getFeedbackKind(fb);
    const isLegacy = kind === 'legacy';
    const rScore = Math.min(5, Math.max(1, fb.rating || 5));
    const smileyInfo = smileyMap[rScore] || smileyMap[5];

    // Star rating icons
    let ratingStars = '';
    for (let i = 1; i <= 5; i++) {
      ratingStars += i <= fb.rating ? '<i class="bx bxs-star" style="color: hsl(35, 75%, 54%)"></i>' : '<i class="bx bx-star" style="color: rgba(255,255,255,0.15)"></i>';
    }

    // Parse answers map
    const survey = isLegacy ? parseFeedbackComments(fb.comments) : null;
    const isCritical = fb.rating <= 2;
    const highlightClass = isCritical ? 'style="border-left: 3px solid #ef4444; background: rgba(239, 68, 68, 0.03);"' : '';

    // Show short excerpt of Q1 (first feelings)
    // Survey answers are free text typed by students: escape before injecting.
    const commentText = isLegacy ? survey.q1 : (fb.comments || '').trim();
    const shortQ1 = commentText
      ? escapeHtml(isLegacy && commentText.length > 55 ? commentText.substring(0, 52) + '...' : commentText)
      : '<em style="color: rgba(255,255,255,0.3);">No commentary written</em>';

    // Rating cell: thumbs for new rows, stars + smiley for legacy 1-5 rows
    const dash = '<span style="color: rgba(255,255,255,0.3);">—</span>';
    let ratingCell;
    if (kind === 'helpful' || kind === 'not_helpful') {
      const helpful = kind === 'helpful';
      ratingCell = `
        <div style="display: flex; align-items: center; gap: 6px;">
          <span style="font-size: 12.5px; font-weight: 600; color: ${helpful ? '#10b981' : '#ef4444'};">${helpful ? 'Helpful 👍' : 'Not helpful 👎'}</span>
        </div>`;
    } else if (kind === 'other') {
      ratingCell = `<span style="font-size: 12.5px; font-weight: 600; color: white;">${escapeHtml(String(fb.rating ?? '—'))}</span>`;
    } else {
      ratingCell = `
        <div style="display: flex; align-items: center; gap: 6px;">
          <span style="font-size: 18px;">${smileyInfo.emoji}</span>
          <div>
            <div style="display: flex; gap: 1px; font-size: 11px;">${ratingStars}</div>
            <span style="font-size: 10px; color: ${smileyInfo.color}; font-weight: 600;">${smileyInfo.label}</span>
          </div>
        </div>`;
    }

    row.innerHTML = `
      <td ${highlightClass}>
        <div style="display: flex; align-items: center; gap: 10px;">
          <div style="width: 32px; height: 32px; border-radius: 50%; background: linear-gradient(135deg, hsl(var(--primary-plum)), hsl(var(--primary-teal))); display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 11px; color: white; border: 1px solid rgba(255,255,255,0.2);">
            ${escapeHtml(initials)}
          </div>
          <div>
            <div style="font-weight: 700; color: white; font-size: 13px;">${escapeHtml(studentName)}</div>
            <div style="font-size: 11px; color: rgba(255,255,255,0.5);">${escapeHtml(studentEmail)}</div>
          </div>
        </div>
      </td>
      <td><span class="quiz-category-badge" style="background: rgba(255,255,255,0.05); color: white; border: 1px solid rgba(255,255,255,0.1); font-size: 11.5px;">${escapeHtml(quizTitle)}</span></td>
      <td>${ratingCell}</td>
      <td>${isLegacy ? `<span class="cell-primary" style="font-size: 12.5px;">${escapeHtml(survey.q3 || 'Undecided')}</span>` : dash}</td>
      <td>${isLegacy ? `<span class="status-chip indigo">${escapeHtml(survey.q4 || 'General')}</span>` : dash}</td>
      <td><p style="font-size: 12px; color: #cbd5e1; margin: 0; max-width: 240px; line-height: 1.4;">${shortQ1}</p></td>
      <td class="text-right">
        <button class="btn-view-details" onclick="openSurveyModal(${jsArg(fb.id)})" title="Inspect feedback details">
          <i class="bx bx-detail"></i> Inspect
        </button>
      </td>
    `;
    listEl.appendChild(row);
  });

  renderPaginationControls('feedback-pagination', config.page, totalPages, page => {
    pagState.feedbacks.page = page;
    renderFeedbackList();
  });
}

// Refresh feedback rows when the Feedback tab is opened (switchTab calls this).
async function fetchFeedbacks() {
  const data = await apiFetch('/admin/feedbacks');
  if (data) state.feedbacks = data.feedbacks || [];
  renderFeedbackList();
  return !!data;
}

// Parse comments serialized block
function parseFeedbackComments(comments) {
  const result = {
    q1: '', // first feelings
    q2: '', // felt seen
    q3: '', // would use
    q4: '', // reach first
    q5: '', // felt off
    q6: '', // changes
    legacy: false // true when the text is the old 6-question survey template
  };
  
  if (!comments) return result;
  
  const sections = comments.split('\n\n');
  sections.forEach(sec => {
    const lines = sec.split('\n');
    if (lines.length >= 2) {
      const q = lines[0].toLowerCase();
      const ans = lines.slice(1).join('\n').trim();
      
      if (q.includes('first few seconds')) result.q1 = ans;
      else if (q.includes('describing you')) result.q2 = ans;
      else if (q.includes('actually use')) result.q3 = ans;
      else if (q.includes('reach for first')) result.q4 = ans;
      else if (q.includes('felt off')) result.q5 = ans;
      else if (q.includes('wish it did')) result.q6 = ans;
    }
  });

  result.legacy = !!(result.q1 || result.q2 || result.q3 || result.q4 || result.q5 || result.q6);

  // Fallback if not matching formatted template
  if (!result.q1 && !result.q3 && !result.q4) {
    result.q1 = comments;
  }
  
  return result;
}

// Classify a feedback row. Legacy rows carry the serialized 6-question survey in
// `comments`; newer rows are a thumbs rating (5 = helpful, 1 = not helpful) with
// an optional free-text comment.
//   'legacy' | 'helpful' | 'not_helpful' | 'other' (non-survey row with rating 2-4)
function getFeedbackKind(fb) {
  if (parseFeedbackComments(fb.comments).legacy) return 'legacy';
  const r = Number(fb.rating);
  if (r === 5) return 'helpful';
  if (r === 1) return 'not_helpful';
  return 'other';
}

// Survey Detailed Answers Modal
function openSurveyModal(feedbackId) {
  const modal = document.getElementById('modal-survey-details');
  modal.classList.remove('hidden');

  const fb = state.feedbacks.find(f => f.id === feedbackId);
  if (!fb) return;

  const user = fb.result?.user;
  document.getElementById('survey-modal-meta').textContent = user ? `${user.firstName} ${user.lastName} • ${user.email}` : 'Anonymous';

  const survey = parseFeedbackComments(fb.comments);
  const container = document.getElementById('survey-answers-container');
  container.innerHTML = '';

  if (!survey.legacy) {
    const kind = getFeedbackKind(fb);
    const label = kind === 'helpful' ? 'Helpful 👍' : kind === 'not_helpful' ? 'Not helpful 👎' : `Rating ${fb.rating ?? '—'}`;
    const block = document.createElement('div');
    block.className = 'survey-question-block';
    block.innerHTML = `
      <div class="survey-q-title">${escapeHtml(label)}</div>
      <div class="survey-q-ans">${fb.comments && fb.comments.trim() ? escapeHtml(fb.comments) : 'No comment written'}</div>
    `;
    container.appendChild(block);
    return;
  }

  const questionsBlueprint = [
    { key: 'q1', text: '1. In the first few seconds, what did you feel?' },
    { key: 'q2', text: '2. Did anything here feel like it was describing you?' },
    { key: 'q3', text: '3. Would you actually use something like this?' },
    { key: 'q4', text: '4. Which would you reach for first?' },
    { key: 'q5', text: '5. What felt off, fake, or like "just an app"?' },
    { key: 'q6', text: '6. Anything you\'d change or wish it did?' }
  ];

  questionsBlueprint.forEach(item => {
    const ans = survey[item.key];
    if (ans) {
      const block = document.createElement('div');
      block.className = 'survey-question-block';
      block.innerHTML = `
        <div class="survey-q-title">${item.text}</div>
        <div class="survey-q-ans">${escapeHtml(ans)}</div>
      `;
      container.appendChild(block);
    }
  });
}

function closeSurveyModal() {
  document.getElementById('modal-survey-details').classList.add('hidden');
}

// ── RENDER SPECIFIC QUIZ SUBMISSIONS TABLE (DRILL-DOWN VIEW) ──────────
// Submissions are paged by the server (25 per page); search goes to the server
// (see fetchListing). Severity only exists in the browser, so it loads the whole quiz.
function submissionClassification(res) {
  let classification = '';
  if (res.classification) {
    if (res.classification.startsWith('{')) {
      try { classification = JSON.parse(res.classification).classification || ''; } catch (e) {}
    } else {
      classification = res.classification;
    }
  }
  return classification;
}

let submissionsRequestId = 0;
async function fetchQuizSubmissionsPage() {
  const quizId = state.activeQuizId;
  if (!quizId) return;
  const requestId = ++submissionsRequestId;
  const { page, pageSize } = pagState.qdSubmissions;
  const severity = filterState.qdSubmissions.severity.toLowerCase().trim();
  const fields = r => [r.user?.firstName, r.user?.lastName, r.user?.email, r.quiz?.title];
  const result = await fetchListing({
    key: 'quizResults',
    path: '/admin/quiz-results',
    extra: `&quizId=${encodeURIComponent(quizId)}`,
    rowsOf: r => r.quizResults || [],
    totalOf: r => (typeof r.total === 'number' ? r.total : null),
    q: searchState.qdSubmissions,
    clientOnly: Boolean(severity),
    matches: (r, qq) => wordsMatch(qq, fields(r)),
    passes: (r, qq) => (!qq || wordsMatch(qq, fields(r))) && (!severity || submissionClassification(r).toLowerCase().includes(severity)),
    page,
    pageSize
  });
  if (quizId !== state.activeQuizId || requestId !== submissionsRequestId) return;
  if (!result) {
    showToast('Could not load submissions. Try again.', 'error');
    return;
  }
  state.quizSubmissions = {
    items: result.items,
    total: result.total ?? result.items.length,
    all: result.all || null,
    filtered: Boolean(searchState.qdSubmissions.trim() || severity)
  };
  renderQuizSubmissionsTable();
}

function renderQuizSubmissionsTable() {
  const listEl = document.getElementById('qd-submissions-list');
  if (!listEl) return;

  listEl.innerHTML = '';

  const quizId = state.activeQuizId;
  const activeQuiz = state.quizzes.find(q => q.id === quizId);
  if (!activeQuiz) return;

  const results = state.quizSubmissions.items || [];
  const filtered = results; // already searched and paged by fetchQuizSubmissionsPage

  // Drilldown statistics: attempts and the average come from the server-side
  // totals (metrics); the highest score is only known for the loaded page.
  const total = state.quizSubmissions.total;
  document.getElementById('qd-stat-attempts').textContent = total;

  const quizMetric = ((state.metrics && state.metrics.quizMetrics) || []).find(m => m.quizId === quizId);
  // The average comes from the metrics endpoint (all submissions); it is not shown
  // while search or severity narrows the list. The highest score is for the loaded page.
  let avgScore = quizMetric && !state.quizSubmissions.filtered ? quizMetric.averageScore : null;
  let maxScoreEarned = 0;
  results.forEach(r => {
    if (r.overallScore > maxScoreEarned) maxScoreEarned = r.overallScore;
  });

  document.getElementById('qd-stat-avg').textContent = avgScore === null ? '—' : `${avgScore} pts`;
  document.getElementById('qd-stat-highest').textContent = results.length ? `${maxScoreEarned} pts` : '—';
  const highestLabel = document.querySelector('#qd-stat-highest')?.parentElement?.querySelector('.label');
  if (highestLabel) highestLabel.textContent = 'Highest (this page)';

  // Pagination
  const config = pagState.qdSubmissions;
  const totalPages = Math.ceil(total / config.pageSize) || 1;
  const pageItems = filtered;

  if (pageItems.length === 0) {
    listEl.innerHTML = `
      <tr>
        <td colspan="5" style="text-align: center; padding: 24px; color: rgba(255, 255, 255, 0.5)">
          <i class="bx bx-notepad" style="font-size: 24px; margin-bottom: 8px; display: block"></i>
          No submissions match your search or filters.
        </td>
      </tr>
    `;
    renderPaginationControls('qd-submissions-pagination', config.page, totalPages, page => {
      pagState.qdSubmissions.page = page;
      fetchQuizSubmissionsPage();
    });
    return;
  }

  pageItems.forEach(res => {
    const row = document.createElement('tr');
    const user = res.user;
    const studentName = user ? `${user.firstName} ${user.lastName}` : 'Anonymous';
    const studentEmail = user ? user.email : 'Unknown';
    const date = formatDateString(res.completedAt);
    
    let classification = 'Completed';
    if (res.classification) {
      if (res.classification.startsWith('{')) {
        try {
          const parsed = JSON.parse(res.classification);
          classification = parsed.classification || 'Completed';
        } catch (e) {}
      } else {
        classification = res.classification;
      }
    }

    let colorStyle = 'style="color: hsl(235, 50%, 65%)"';
    const classLower = classification.toLowerCase();
    if (classLower.includes('severe')) colorStyle = 'style="color: hsl(352, 65%, 54%)"';
    else if (classLower.includes('moderate')) colorStyle = 'style="color: hsl(35, 75%, 54%)"';
    else if (classLower.includes('mild')) colorStyle = 'style="color: hsl(155, 55%, 46%)"';

    row.innerHTML = `
      <td>
        <div style="font-weight: 700; color: white">${escapeHtml(studentName)}</div>
        <div style="font-size: 11px; color: rgba(255,255,255,0.5); margin-top: 2px">${escapeHtml(studentEmail)}</div>
      </td>
      <td><span class="text-secondary">${date}</span></td>
      <td><strong>${escapeHtml(res.overallScore)} / ${escapeHtml(activeQuiz.maxScore)}</strong></td>
      <td><span ${colorStyle} style="font-weight: 600">${escapeHtml(classification)}</span></td>
      <td class="text-right">
        <!-- Re-use assessment details modal (passing full details since it parses correctly) -->
        <button class="btn-view-details" onclick="openAssessmentSheetDirect(${jsArg(res.id)})">
          <i class="bx bx-file-find"></i> Review
        </button>
      </td>
    `;
    listEl.appendChild(row);
  });

  renderPaginationControls('qd-submissions-pagination', config.page, totalPages, page => {
    pagState.qdSubmissions.page = page;
    fetchQuizSubmissionsPage();
  });
}

// Direct Assessment sheet modal trigger from Quizzes tab
window.openAssessmentSheetDirect = async function(resultId) {
  // The list rows carry no answers; openAssessmentSheet fetches the full record by id.
  state.activeStudentDetail = { quizResults: state.quizSubmissions.items || [] };
  openAssessmentSheet(resultId);
};

// ── ASSESSMENT DETAILS TABLE SHEET MODAL ──────────────────────────────
async function openAssessmentSheet(resultId) {
  const modal = document.getElementById('modal-assessment');
  modal.classList.remove('hidden');

  document.getElementById('assessment-modal-title').textContent = 'Loading Assessment Sheet...';
  document.getElementById('assessment-modal-meta').textContent = '';
  document.getElementById('assessment-score-earned').textContent = '-';
  document.getElementById('assessment-classification').textContent = '';
  document.getElementById('assessment-ai-section').classList.add('hidden');
  
  const answersTableBody = document.getElementById('assessment-answers-table-body');
  answersTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 24px; color: rgba(255,255,255,0.45)">Loading student responses...</td></tr>';

  let result = null;
  if (state.activeStudentDetail && state.activeStudentDetail.quizResults) {
    result = state.activeStudentDetail.quizResults.find(r => r.id === resultId);
  }
  
  if (!result) {
    const fb = state.feedbacks.find(f => f.resultId === resultId);
    if (fb && fb.result) {
      result = fb.result;
    }
  }

  // If result or questions list is not complete, fetch single detailed record from backend
  if (!result || !result.quiz?.questions) {
    const fetched = await apiFetch(`/admin/quiz-results/${encodeURIComponent(resultId)}`);
    if (fetched && fetched.quizResult) {
      result = fetched.quizResult;
    }
  }

  if (!result) {
    showToast('Assessment submission records could not be loaded.', 'error');
    closeAssessmentModal();
    return;
  }

  const title = result.quiz?.title || 'Clinical Evaluation Sheet';
  const category = result.quiz?.category || 'Standard Assessment';
  const completedDate = formatDateString(result.completedAt);
  const maxScore = result.quiz?.maxScore || 100;
  const studentName = result.user ? `${result.user.firstName} ${result.user.lastName} (${result.user.email})` : 'Student Submission';

  document.getElementById('assessment-modal-title').textContent = title;
  document.getElementById('assessment-modal-meta').textContent = `${studentName} • ${category} • Completed on ${completedDate}`;
  document.getElementById('assessment-score-earned').textContent = result.overallScore;
  document.getElementById('assessment-score-max').textContent = maxScore;

  let rawClassification = result.classification || 'Completed';
  let classificationText = rawClassification;
  let aiFeedback = null;
  let answers = null;

  if (rawClassification.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawClassification);
      classificationText = parsed.classification || 'Completed';
      aiFeedback = parsed.aiFeedback || null;
      answers = parsed.answers || null;
    } catch (e) {}
  }

  const classTextEl = document.getElementById('assessment-classification');
  classTextEl.textContent = classificationText;
  
  const cardBadge = document.getElementById('assessment-badge-card');
  const classLower = classificationText.toLowerCase();
  
  cardBadge.style.borderLeft = '6px solid hsl(235, 50%, 65%)';
  classTextEl.style.color = 'hsl(235, 50%, 65%)';
  if (classLower.includes('severe')) {
    cardBadge.style.borderLeft = '6px solid hsl(352, 65%, 54%)';
    classTextEl.style.color = 'hsl(352, 65%, 54%)';
  } else if (classLower.includes('moderate')) {
    cardBadge.style.borderLeft = '6px solid hsl(35, 75%, 54%)';
    classTextEl.style.color = 'hsl(35, 75%, 54%)';
  } else if (classLower.includes('mild')) {
    cardBadge.style.borderLeft = '6px solid hsl(155, 55%, 46%)';
    classTextEl.style.color = 'hsl(155, 55%, 46%)';
  }

  // Render AI feedback
  const aiSection = document.getElementById('assessment-ai-section');
  if (aiFeedback) {
    aiSection.classList.remove('hidden');
    document.getElementById('ai-headline').textContent = aiFeedback.headline || '';
    document.getElementById('ai-narrative').textContent = aiFeedback.narrative || '';
    document.getElementById('ai-tip').textContent = aiFeedback.tip || '';

    const insightsEl = document.getElementById('ai-insights');
    insightsEl.innerHTML = '';
    if (aiFeedback.insights && Array.isArray(aiFeedback.insights)) {
      aiFeedback.insights.forEach(ins => {
        const item = document.createElement('div');
        item.className = 'ai-insight-bullet';
        item.innerHTML = `<i class="bx bx-right-arrow-alt"></i> <span>${escapeHtml(ins)}</span>`;
        insightsEl.appendChild(item);
      });
    }
  } else {
    aiSection.classList.add('hidden');
  }

  // Render Answers TABLE
  answersTableBody.innerHTML = '';
  if (!answers) {
    answersTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:rgba(255,255,255,0.5)">No detailed answers saved in this result.</td></tr>';
    return;
  }

  await ensureQuizzes();
  const activeQuiz = state.quizzes.find(q => q.id === result.quizId);
  const questionsList = activeQuiz ? activeQuiz.questions : [];

  if (questionsList && questionsList.length > 0) {
    questionsList.forEach((q, idx) => {
      const row = document.createElement('tr');
      
      let selectedOption = 'Option Selected';
      let pointsAwarded = 0;

      let ansVal = null;
      if (answers.responses && Array.isArray(answers.responses)) {
        ansVal = answers.responses[idx];
      } else if (Array.isArray(answers)) {
        ansVal = answers[idx];
      } else if (answers[q.id] !== undefined) {
        ansVal = answers[q.id];
      } else if (answers[idx] !== undefined) {
        ansVal = answers[idx];
      }

      if (ansVal !== null) {
        if (typeof ansVal === 'object') {
          selectedOption = ansVal.label || ansVal.text || JSON.stringify(ansVal);
          pointsAwarded = ansVal.points !== undefined ? ansVal.points : 0;
        } else {
          const numericVal = Number(ansVal);
          if (q.options && q.options.length > 0) {
            const opt = q.options.find((o, oIdx) => o.points === numericVal || oIdx === numericVal || o.label === ansVal);
            if (opt) {
              selectedOption = opt.label;
              pointsAwarded = opt.points;
            } else {
              selectedOption = `Value: ${ansVal}`;
              pointsAwarded = !isNaN(numericVal) ? numericVal : 0;
            }
          } else {
            selectedOption = `Response: ${ansVal}`;
            pointsAwarded = !isNaN(numericVal) ? numericVal : 0;
          }
        }
      } else {
        selectedOption = 'Not Answered / Skipped';
        pointsAwarded = 0;
      }

      row.innerHTML = `
        <td style="font-weight:700;">${escapeHtml(q.index)}</td>
        <td><strong style="color:white; font-size:12.5px;">${escapeHtml(q.text)}</strong></td>
        <td><span style="color:hsl(185, 55%, 50%); font-weight:600;"><i class="bx bx-check-double"></i> ${escapeHtml(selectedOption)}</span></td>
        <td class="text-right"><span class="ans-score-pill">+${escapeHtml(pointsAwarded)} pts</span></td>
      `;
      answersTableBody.appendChild(row);
    });
  } else {
    // Dynamic fallback formatting for custom quizzes (like Character Strengths)
    let rowsHtml = '';

    // Scores breakdown
    if (answers.scores && typeof answers.scores === 'object') {
      Object.entries(answers.scores).forEach(([dimension, val], idx) => {
        const isTop = answers.top && answers.top.includes(dimension);
        const starIcon = isTop ? '<i class="bx bxs-star" style="color: hsl(35, 75%, 54%)"></i> ' : '';
        const textStyle = isTop ? 'style="color: hsl(35, 75%, 54%); font-weight:700;"' : '';
        
        rowsHtml += `
          <tr>
            <td style="font-weight:700;">${idx + 1}</td>
            <td><strong style="color:white; font-size:12.5px;">Character Strength / Dimension</strong></td>
            <td><span ${textStyle}>${starIcon}${escapeHtml(dimension)}</span></td>
            <td class="text-right"><span class="ans-score-pill">${escapeHtml(val)} pts</span></td>
          </tr>
        `;
      });
    }

    // Responses score values list
    if (answers.responses && Array.isArray(answers.responses) && (!answers.scores)) {
      answers.responses.forEach((respVal, idx) => {
        rowsHtml += `
          <tr>
            <td style="font-weight:700;">${idx + 1}</td>
            <td><strong style="color:white; font-size:12.5px;">Response Score</strong></td>
            <td><span>Option Rating</span></td>
            <td class="text-right"><span class="ans-score-pill">+${escapeHtml(respVal)} pts</span></td>
          </tr>
        `;
      });
    }

    // Array list
    if (Array.isArray(answers)) {
      answers.forEach((val, idx) => {
        rowsHtml += `
          <tr>
            <td style="font-weight:700;">${idx + 1}</td>
            <td><strong style="color:white; font-size:12.5px;">Question Response</strong></td>
            <td><span>Option: ${escapeHtml(val)}</span></td>
            <td class="text-right"><span class="ans-score-pill">${escapeHtml(val)} pts</span></td>
          </tr>
        `;
      });
    }

    // Single keys dump
    if (!rowsHtml && typeof answers === 'object') {
      let idx = 1;
      Object.entries(answers).forEach(([key, val]) => {
        if (key === 'scores' || key === 'responses' || key === 'top' || key === 'summary') return;
        const displayVal = typeof val === 'object' ? JSON.stringify(val) : val;
        rowsHtml += `
          <tr>
            <td style="font-weight:700;">${idx++}</td>
            <td><strong style="color:white; font-size:12.5px;">${escapeHtml(key)}</strong></td>
            <td><span>${escapeHtml(displayVal)}</span></td>
            <td class="text-right"><span class="ans-score-pill">${escapeHtml(displayVal)}</span></td>
          </tr>
        `;
      });
    }

    if (rowsHtml) {
      answersTableBody.innerHTML = rowsHtml;
    } else {
      answersTableBody.innerHTML = `
        <tr>
          <td colspan="4" style="font-family: monospace; white-space: pre-wrap; font-size:11px; background-color: hsl(var(--bg-dark) / 0.8)">
  ${escapeHtml(JSON.stringify(answers, null, 2))}
          </td>
        </tr>
      `;
    }
  }
}

function closeAssessmentModal() {
  const modal = document.getElementById('modal-assessment');
  if (modal) modal.classList.add('hidden');
}

// --- INQUIRIES MANAGEMENT (FETCH & RENDER) ---

async function fetchUniversityContacts() {
  const [data, stagesOk] = await Promise.all([
    apiFetch(`/contacts/university?page=${pagState.universityContacts.page}&limit=${pagState.universityContacts.pageSize}`),
    loadSharedStatuses('university')
  ]);
  // Without the stored stages every lead would look "New", so treat that as a failed load.
  if (!data || !data.requests || !stagesOk) return false;
  state.universityContacts = data.requests;
  renderUniversityContacts(data.total);
}

function renderUniversityContacts(totalCount = state.universityContacts.length) {
  const listEl = document.getElementById('university-contact-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const allRequests = state.universityContacts || [];

  // Update Institutional KPI Strip
  const kpiTotal = document.getElementById('kpi-uni-total');
  const kpiInProgress = document.getElementById('kpi-uni-in-progress');
  const kpiPartnered = document.getElementById('kpi-uni-partnered');
  const kpiLeads = document.getElementById('kpi-uni-leads');

  if (kpiTotal) kpiTotal.textContent = allRequests.length;
  if (kpiInProgress) kpiInProgress.textContent = allRequests.filter(r => {
    const stage = state.universityStages[r.id] || 'NEW';
    return stage === 'CONTACTED' || stage === 'DEMO_SCHEDULED';
  }).length;
  if (kpiPartnered) kpiPartnered.textContent = allRequests.filter(r => (state.universityStages[r.id] || 'NEW') === 'PARTNERED').length;
  if (kpiLeads) kpiLeads.textContent = allRequests.length;

  const q = searchState.universityContacts.toLowerCase().trim();
  const filterStage = filterState.universityContacts.stage;

  const filtered = state.universityContacts.filter(item => {
    const matchesSearch = !q || (item.universityName || '').toLowerCase().includes(q) ||
           (item.name || '').toLowerCase().includes(q) ||
           (item.role || '').toLowerCase().includes(q) ||
           (item.email || '').toLowerCase().includes(q);

    if (!matchesSearch) return false;

    const currentStage = state.universityStages[item.id] || 'NEW';
    if (filterStage && currentStage !== filterStage) return false;

    return true;
  });

  const total = (q || filterStage) ? filtered.length : totalCount;
  const config = pagState.universityContacts;
  const totalPages = Math.ceil(total / config.pageSize) || 1;

  const displayItems = (q || filterStage) ? filtered.slice((config.page - 1) * config.pageSize, config.page * config.pageSize) : filtered;

  if (displayItems.length === 0) {
    listEl.innerHTML = `<tr><td colspan="7" class="text-secondary" style="text-align:center; padding:36px; color: rgba(255,255,255,0.5);">No institutional partnership requests matching criteria.</td></tr>`;
    renderPaginationControls('university-contact-pagination', config.page, totalPages, page => {
      pagState.universityContacts.page = page;
      fetchUniversityContacts();
    });
    return;
  }

  displayItems.forEach(item => {
    const row = document.createElement('tr');
    const initials = (item.universityName || 'U').split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
    const stage = state.universityStages[item.id] || 'NEW';

    let stageBadge = '';
    if (stage === 'PARTNERED') {
      stageBadge = `<span class="status-chip green"><span class="dot"></span> Partnered Campus</span>`;
    } else if (stage === 'DEMO_SCHEDULED') {
      stageBadge = `<span class="status-chip teal"><span class="dot"></span> Demo Scheduled</span>`;
    } else if (stage === 'CONTACTED') {
      stageBadge = `<span class="status-chip amber"><span class="dot"></span> Contacted</span>`;
    } else {
      stageBadge = `<span class="status-chip indigo"><span class="dot"></span> New Lead</span>`;
    }

    row.innerHTML = `
      <td>
        <div style="display: flex; align-items: center; gap: 10px;">
          <div style="width: 34px; height: 34px; border-radius: 8px; background: linear-gradient(135deg, hsl(var(--primary-teal)), #2563eb); display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 12px; color: white; border: 1px solid rgba(255,255,255,0.2);">
            ${escapeHtml(initials)}
          </div>
          <div>
            <strong style="color: white; font-size: 13px;">${escapeHtml(item.universityName)}</strong>
            <div style="font-size: 11px; color: rgba(255,255,255,0.5);">${escapeHtml(item.phone || 'Phone pending')}</div>
          </div>
        </div>
      </td>
      <td><span style="font-size: 12.5px; font-weight: 600; color: #cbd5e1;">${escapeHtml(item.name)}</span></td>
      <td><span class="cell-secondary">${escapeHtml(item.role || 'Campus Official')}</span></td>
      <td><span class="text-secondary" style="font-size: 12px;">${escapeHtml(item.email)}</span></td>
      <td>${stageBadge}</td>
      <td><span style="font-size: 12px; color: rgba(255,255,255,0.5);">${formatDateString(item.createdAt)}</span></td>
      <td class="text-right">
        <div style="display: flex; gap: 6px; justify-content: flex-end; align-items: center;">
          <button class="btn-view-details" onclick="openInquiryDetails('university', ${escapeHtml(JSON.stringify(item.id))})" title="View Application Details">
            <i class="bx bx-show"></i> Details
          </button>
          <a href="mailto:${escapeHtml(item.email)}?subject=WellMindly%20Campus%20Partnership%20Discussion" class="btn-view-details" style="background: rgba(99, 102, 241, 0.2); border-color: rgba(99, 102, 241, 0.4); color: #818cf8; text-decoration: none; display: inline-flex; align-items: center; gap: 4px;" title="Send Direct Outreach Email">
            <i class="bx bx-envelope"></i> Email
          </a>
          <button class="btn-view-details" onclick="deleteInquiry('university', ${jsArg(item.id)})" style="background: rgba(220, 38, 38, 0.2); border-color: rgba(220, 38, 38, 0.4); color: #ef4444;" title="Delete Request" aria-label="Delete partnership request">
            <i class="bx bx-trash"></i>
          </button>
        </div>
      </td>
    `;
    listEl.appendChild(row);
  });

  renderPaginationControls('university-contact-pagination', config.page, totalPages, page => {
    pagState.universityContacts.page = page;
    fetchUniversityContacts();
  });
}

// Counselor Apps KPI cards. Pending, Verified and Active Staff all come from the
// same counselor directory data (state.counselors) that Overview and the
// Directory use, so the numbers cannot disagree. Verified = approved counselors
// (ACTIVE or SUSPENDED); Pending = still UNDER_REVIEW; Active = ACTIVE.
function updateCounselorAppKpis() {
  const counselors = Array.isArray(state.counselors) ? state.counselors : [];
  const set = (id, n) => { const el = document.getElementById(id); if (el) el.textContent = n; };
  // Pending Review: new applications nobody has answered yet (stage NEW_APPLICATION, among the
  // 50 most recent) plus finished profiles waiting for approval (UNDER_REVIEW). It used to count
  // only the second, so it said 0 while an application was waiting.
  const fresh = state.freshCounselorApps || { count: 0, more: false };
  const awaiting = Number.isFinite(state.underReviewTotal) ? state.underReviewTotal : counselors.filter(c => c.status === 'UNDER_REVIEW').length;
  const pending = fresh.count + awaiting;
  set('kpi-counselor-apps-pending', fresh.more ? `${pending}+` : pending);
  set('kpi-counselor-apps-verified', counselors.filter(c => c.status === 'ACTIVE' || c.status === 'SUSPENDED').length);
  set('kpi-counselor-apps-active', counselors.filter(c => c.status === 'ACTIVE').length);
  renderUnderReviewCounselors();
}

// Details an admin needs to vet a counselor profile before approving it.
function counselorVettingDetails(c) {
  const u = c.user || {};
  return [
    ['Name', `${u.firstName || ''} ${u.lastName || ''}`.trim()],
    ['Email', u.email],
    ['Phone', c.phone],
    ['Credentials', c.credentials],
    ['Areas of expertise', counselorExpertiseLabels(c)],
    ['Time zone', u.timezone],
    ['Bio', c.bio],
    ['Profile created', c.createdAt ? formatDateString(c.createdAt) : '']
  ];
}

// Counselors who finished their profile and wait for approval (UNDER_REVIEW).
function renderUnderReviewCounselors() {
  const card = document.getElementById('under-review-card');
  const body = document.getElementById('under-review-body');
  if (!card || !body) return;
  const pending = (Array.isArray(state.counselors) ? state.counselors : []).filter(c => c.status === 'UNDER_REVIEW');
  card.classList.toggle('hidden', pending.length === 0);
  body.innerHTML = pending.map(c => {
    const u = c.user || {};
    const name = `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Counselor';
    const initials = `${u.firstName?.[0] || ''}${u.lastName?.[0] || ''}`.toUpperCase() || 'C';
    const areas = counselorExpertiseLabels(c);
    return `
      <tr>
        <td>
          <div style="display: flex; align-items: center; gap: 10px;">
            ${avatarHtml(c.avatarUrl, initials)}
            <div>
              <strong style="color: white; font-size: 13px;">${escapeHtml(name)}</strong>
              <div style="font-size: 11px; color: rgba(255,255,255,0.5);">${escapeHtml(u.email || '')}</div>
            </div>
          </div>
        </td>
        <td>
          <span class="badge-credentials" style="font-size: 11px; padding: 3px 8px;">${escapeHtml(c.credentials || 'Not provided')}</span>
          ${expertiseChipsHtml(areas)}
        </td>
        <td><span style="font-size: 12px; color: #cbd5e1; display: block; max-width: 320px; white-space: normal; line-height: 1.4;">${escapeHtml((c.bio || 'No bio provided').slice(0, 160))}${(c.bio || '').length > 160 ? '…' : ''}</span></td>
        <td><span style="font-size: 12px; color: rgba(255,255,255,0.5);">${formatDateString(c.createdAt)}</span></td>
        <td class="text-right">
          <button class="btn-view-details" data-id="${escapeHtml(c.id)}" onclick="toggleCounselorStatus(this.dataset.id, 'ACTIVE')" style="background: rgba(16, 185, 129, 0.2); border-color: rgba(16, 185, 129, 0.5); color: #34d399;" aria-label="Review details and approve ${escapeHtml(name)}">
            <i class="bx bx-check-shield"></i> Review &amp; Approve
          </button>
        </td>
      </tr>`;
  }).join('');
}

// Counselor Apps tab: applications plus the directory (its KPI strip counts
// UNDER_REVIEW / ACTIVE counselors from state.counselors).
async function fetchCounselorApps() {
  const [contactsOk, counsRes, underReview] = await Promise.all([
    fetchCounselorContacts(),
    apiFetch('/v1/admin/counselors?limit=100').catch(() => null),
    // Pending Review counts these from the server's total, as the Overview tile does, so the
    // two always match (the list above stops at 100).
    apiFetch('/v1/admin/counselors?status=UNDER_REVIEW&limit=1').catch(() => null)
  ]);
  state.underReviewTotal = underReview && underReview.meta && typeof underReview.meta.total === 'number' ? underReview.meta.total : null;
  if (counsRes && counsRes.data) state.counselors = counsRes.data;
  updateCounselorAppKpis();
  return contactsOk !== false && Boolean(counsRes);
}

async function fetchCounselorContacts() {
  const [data, recent] = await Promise.all([
    apiFetch(`/contacts/counselor?page=${pagState.counselorContacts.page}&limit=${pagState.counselorContacts.pageSize}`),
    // Pending Review counts new applications too, as the Overview tile does: the 50 most recent.
    apiFetch('/contacts/counselor?page=1&limit=50').catch(() => null)
  ]);
  if (recent && Array.isArray(recent.requests)) {
    state.freshCounselorApps = {
      count: recent.requests.filter(c => (c.stage || 'NEW_APPLICATION') === 'NEW_APPLICATION').length,
      more: (recent.total || 0) > recent.requests.length
    };
  }
  if (!data || !data.requests) return false;
  state.counselorContacts = data.requests;
  renderCounselorContacts(data.total);
}

function renderCounselorContacts(totalCount = state.counselorContacts.length) {
  const listEl = document.getElementById('counselor-contact-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  // Update Applications KPI Strip
  const allApps = state.counselorContacts || [];
  const kpiTotal = document.getElementById('kpi-counselor-apps-total');

  if (kpiTotal) kpiTotal.textContent = totalCount;
  updateCounselorAppKpis();

  const q = searchState.counselorContacts.toLowerCase().trim();
  const cat = filterState.counselorContacts.category;

  const filtered = state.counselorContacts.filter(item => {
    const matchesSearch = !q || (item.name || '').toLowerCase().includes(q) ||
           (item.email || '').toLowerCase().includes(q) ||
           (item.credentials || '').toLowerCase().includes(q);

    if (!matchesSearch) return false;

    const itemStage = item.stage || 'NEW_APPLICATION';

    if (cat === 'STAGE_NEW') return itemStage === 'NEW_APPLICATION';
    if (cat === 'STAGE_DOCS') return itemStage === 'DOCS_REQUESTED';
    if (cat === 'STAGE_INVITED') return itemStage === 'INVITE_SENT';
    if (cat === 'STAGE_EXPIRED') return itemStage === 'INVITE_EXPIRED';

    if (cat === 'PSYCH') {
      return (item.credentials || '').toLowerCase().includes('psych') || (item.credentials || '').toLowerCase().includes('phd');
    }
    if (cat === 'LCSW') {
      return (item.credentials || '').toLowerCase().includes('lcsw') || (item.credentials || '').toLowerCase().includes('lmft') || (item.credentials || '').toLowerCase().includes('lpc');
    }
    if (cat === 'COACH') {
      return (item.credentials || '').toLowerCase().includes('coach') || (item.credentials || '').toLowerCase().includes('mentor');
    }
    return true;
  });

  const total = (q || cat) ? filtered.length : totalCount;
  const config = pagState.counselorContacts;
  const totalPages = Math.ceil(total / config.pageSize) || 1;

  const displayItems = (q || cat) ? filtered.slice((config.page - 1) * config.pageSize, config.page * config.pageSize) : filtered;

  if (displayItems.length === 0) {
    listEl.innerHTML = `<tr><td colspan="7" class="text-secondary" style="text-align:center; padding:36px; color: rgba(255,255,255,0.5);">No counselor applications matching filters.</td></tr>`;
    renderPaginationControls('counselor-contact-pagination', config.page, totalPages, page => {
      pagState.counselorContacts.page = page;
      fetchCounselorContacts();
    });
    return;
  }

  displayItems.forEach(item => {
    const row = document.createElement('tr');
    const initials = (item.name || 'C').split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
    const stage = item.stage || 'NEW_APPLICATION';
    const isInvitation = item.source === 'invitation';
    const hasInvite = isInvitation || stage === 'INVITE_SENT' || stage === 'INVITE_EXPIRED' || Boolean(item.invitationId);
    const sentLine = item.stageUpdatedAt ? `<span style="font-size: 9.5px; color: rgba(255,255,255,0.5);">Sent: ${formatDateString(item.stageUpdatedAt)}</span>` : '';
    const badge = (bg, color, border, icon, label) => `<span class="badge" style="font-size: 11px; background: ${bg}; color: ${color}; border: 1px solid ${border}; padding: 3px 8px; border-radius: 6px; font-weight: 600; display: inline-flex; align-items: center; gap: 4px; width: fit-content;"><i class="bx ${icon}"></i> ${label}</span>`;
    let stageHtml;
    if (stage === 'DOCS_REQUESTED') {
      stageHtml = `
          <div style="display: flex; flex-direction: column; gap: 4px;">
            ${badge('rgba(245, 158, 11, 0.15)', '#fbbf24', 'rgba(245, 158, 11, 0.3)', 'bx-file-find', 'Docs Requested')}
            <span style="font-size: 10px; color: #fde68a;">${escapeHtml((item.details?.requestedDocs || ['Degree Certificate', 'Identity Document', 'Practice Standing License']).join(', '))}</span>
            ${sentLine}
          </div>`;
    } else if (stage === 'INVITE_SENT') {
      stageHtml = `
          <div style="display: flex; flex-direction: column; gap: 4px;">
            ${badge('rgba(59, 130, 246, 0.15)', '#60a5fa', 'rgba(59, 130, 246, 0.3)', 'bx-paper-plane', 'Invite Sent')}
            ${sentLine}
          </div>`;
    } else if (stage === 'INVITE_EXPIRED') {
      stageHtml = `
          <div style="display: flex; flex-direction: column; gap: 4px;">
            ${badge('rgba(239, 68, 68, 0.12)', '#f87171', 'rgba(239, 68, 68, 0.3)', 'bx-time', 'Invite Expired')}
            ${sentLine}
          </div>`;
    } else {
      stageHtml = badge('rgba(139, 92, 246, 0.15)', '#c084fc', 'rgba(139, 92, 246, 0.3)', 'bx-time-five', 'New Application');
    }
    const conflictHtml = item.conflictRole
      ? `<div style="font-size: 10px; color: #f87171; margin-top: 4px;">Email already used by a ${escapeHtml(String(item.conflictRole).toLowerCase())} account</div>`
      : '';

    row.innerHTML = `
      <td>
        <div style="display: flex; align-items: center; gap: 10px;">
          ${avatarHtml(null, initials, { gradient: 'linear-gradient(135deg, hsl(var(--primary-plum)), #3b82f6)' })}
          <div>
            <strong style="color: white; font-size: 13px;">${escapeHtml(item.name)}</strong>
            <div style="font-size: 11px; color: rgba(255,255,255,0.5);">${isInvitation ? 'Direct invitation' : 'Application'}</div>
          </div>
        </div>
      </td>
      <td><span class="text-secondary" style="font-size: 12px;">${escapeHtml(item.email)}</span>${conflictHtml}</td>
      <td><span class="text-secondary" style="font-size: 12px;">${escapeHtml(item.phone || 'Not provided')}</span></td>
      <td>
        <span class="badge-credentials" style="font-size: 11px; background: rgba(122, 91, 147, 0.2); color: #c084fc; border: 1px solid rgba(122, 91, 147, 0.4); padding: 3px 8px; border-radius: 4px;">
          ${escapeHtml(item.credentials || (isInvitation ? 'Pending profile setup' : 'Credentials not provided'))}
        </span>
      </td>
      <td>${stageHtml}</td>
      <td><span style="font-size: 12px; color: rgba(255,255,255,0.5);">${formatDateString(item.createdAt)}</span></td>
      <td class="text-right">
        <div style="display: flex; gap: 6px; justify-content: flex-end; align-items: center;">
          <button class="btn-view-details" onclick="openInquiryDetails('counselor', ${jsArg(item.id)})" title="View details">
            <i class="bx bx-show"></i> Details
          </button>
          ${item.conflictRole ? `
          <button class="btn-view-details" disabled aria-disabled="true" style="opacity: 0.45; cursor: not-allowed;" title="This email is already a ${escapeHtml(String(item.conflictRole).toLowerCase())} login, so it cannot also be a counselor login. Remove this row and invite them with a different email.">
            <i class="bx bx-send"></i> Invite
          </button>` : `
          <button class="btn-view-details" onclick="approveCounselorApplication(${jsArg(item.id)})" style="background: rgba(16, 185, 129, 0.2); border-color: rgba(16, 185, 129, 0.5); color: #34d399;" title="${hasInvite ? 'Send a fresh setup link' : 'Approve & send invitation setup email'}">
            <i class="bx bx-send"></i> ${hasInvite ? 'Resend Invite' : 'Invite'}
          </button>`}
          <button class="btn-view-details" onclick="removeCounselorApplicant(${jsArg(item.id)})" style="background: rgba(220, 38, 38, 0.2); border-color: rgba(220, 38, 38, 0.4); color: #ef4444;" title="${isInvitation ? 'Revoke invitation and remove' : 'Remove from Counselor Applications'}" aria-label="${isInvitation ? 'Revoke and remove counselor invitation' : 'Remove counselor application'}">
            <i class="bx ${isInvitation ? 'bx-user-x' : 'bx-trash'}"></i>
          </button>
        </div>
      </td>
    `;
    listEl.appendChild(row);
  });

  renderPaginationControls('counselor-contact-pagination', config.page, totalPages, page => {
    pagState.counselorContacts.page = page;
    fetchCounselorContacts();
  });
}

// --- GENERAL CONTACT INQUIRIES MANAGEMENT ---


window.switchContactsSubTab = function(subtab) {
  state.contactsSubTab = subtab;
  state.newsletterAudience = '';
  const audienceSelect = document.getElementById('filter-newsletter-audience');
  if (audienceSelect) audienceSelect.value = '';
  pagState.generalContacts.page = 1;
  searchState.generalContacts = '';
  const searchInput = document.getElementById('search-general-contact');
  if (searchInput) searchInput.value = '';
  fetchGeneralContacts();
};

async function fetchGeneralContacts() {
  const currentSubTab = state.contactsSubTab || 'inquiries';
  const limit = pagState.generalContacts.pageSize || 15;
  const page = pagState.generalContacts.page || 1;

  try {
    const audience = currentSubTab === 'newsletter' ? (state.newsletterAudience || '') : '';
    const audienceParam = audience ? `&audience=${encodeURIComponent(audience)}` : '';
    const [inqRes, newsRes, currentData, summary, statusOk] = await Promise.all([
      apiFetch('/contacts/general?page=1&limit=1&type=inquiries'),
      apiFetch('/contacts/general?page=1&limit=1&type=newsletter'),
      apiFetch(`/contacts/general?page=${page}&limit=${limit}&type=${currentSubTab}${audienceParam}`),
      currentSubTab === 'newsletter'
        ? apiFetch('/contacts/general/newsletter/summary').catch(() => null)
        : Promise.resolve(null),
      currentSubTab === 'newsletter' ? Promise.resolve(true) : loadSharedStatuses('general')
    ]);
    state.newsletterSummary = summary && summary.counts ? summary.counts : null;

    if (inqRes && typeof inqRes.total === 'number') {
      state.contactsInquiriesTotal = inqRes.total;
    }
    if (newsRes && typeof newsRes.total === 'number') {
      state.contactsNewsletterTotal = newsRes.total;
    }

    if (!currentData || !currentData.contacts || !statusOk) return false;
    state.generalContacts = currentData.contacts;
    renderGeneralContacts(currentData.total);
  } catch (err) {
    console.error('fetchGeneralContacts error:', err);
    return false;
  }
}


function formatContactCategory(subject) {
  const s = (subject || '').trim();
  if (s.toLowerCase().includes('counsel') || s.toLowerCase().includes('coach')) {
    return `
      <div>
        <div class="cell-primary">Counselor Sessions</div>
        <div style="margin-top: 3px;">
          <span class="status-chip teal"><span class="dot"></span> Waitlist</span>
        </div>
      </div>
    `;
  }
  if (s.toLowerCase().includes('partner') || s.toLowerCase().includes('university')) {
    return `
      <div>
        <div class="cell-primary">University Partnership</div>
        <div style="margin-top: 3px;">
          <span class="status-chip indigo"><span class="dot"></span> Campus</span>
        </div>
      </div>
    `;
  }
  const clean = s.replace(/^Waitlist:\s*/i, '').replace(/^Re:\s*/i, '') || 'General Inquiry';
  return `
    <div>
      <div class="cell-primary">${escapeHtml(clean)}</div>
      <div style="margin-top: 3px;">
        <span class="status-chip slate"><span class="dot"></span> General</span>
      </div>
    </div>
  `;
}

window.selectedSubscribers = new Set();

window.toggleSelectSubscriber = function(id, isChecked) {
  if (isChecked) {
    window.selectedSubscribers.add(id);
  } else {
    window.selectedSubscribers.delete(id);
  }
  updateSelectedSubscribersBar();
};

window.toggleSelectAllSubscribers = function(isChecked) {
  const boxes = document.querySelectorAll('.subscriber-check');
  boxes.forEach(b => {
    b.checked = isChecked;
    if (isChecked) {
      window.selectedSubscribers.add(b.value);
    } else {
      window.selectedSubscribers.delete(b.value);
    }
  });
  updateSelectedSubscribersBar();
};

function updateSelectedSubscribersBar() {
  const bar = document.getElementById('newsletter-bulk-toolbar');
  const countEl = document.getElementById('newsletter-selected-count');
  const count = window.selectedSubscribers.size;
  if (!bar) return;
  if (count > 0) {
    bar.style.display = 'flex';
    if (countEl) countEl.textContent = `${count} subscriber${count > 1 ? 's' : ''} selected`;
  } else {
    bar.style.display = 'none';
  }
}

window.deleteSelectedSubscribers = async function() {
  const ids = Array.from(window.selectedSubscribers);
  if (ids.length === 0) return;
  if (!(await confirmDialog({
    title: 'Delete subscribers?',
    message: `Permanently delete ${ids.length} selected subscriber${ids.length > 1 ? 's' : ''}? This cannot be undone.`,
    confirmText: 'Delete',
    danger: true,
    icon: 'bx-trash'
  }))) return;

  try {
    showToast('Deleting selected subscribers...', 'info');
    await apiRequest('/contacts/general/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ ids })
    });
    window.selectedSubscribers.clear();
    updateSelectedSubscribersBar();
    showToast(`Deleted ${ids.length} subscribers successfully.`, 'success');
    await fetchGeneralContacts();
  } catch (err) {
    console.error('Batch delete error:', err);
    showToast(err.message || 'Failed to delete selected subscribers', 'error');
  }
};

window.setNewsletterAudience = function(value) {
  state.newsletterAudience = value || '';
  pagState.generalContacts.page = 1;
  fetchGeneralContacts();
};

const NEWSLETTER_AUDIENCE_LABELS = {
  confirmed: { text: 'Confirmed', chip: 'green' },
  awaiting: { text: 'Awaiting confirmation', chip: 'teal' },
  expired: { text: 'Never confirmed', chip: 'amber' },
  legacy: { text: 'Consent unknown', chip: 'slate' }
};

window.archiveUnconfirmedSubscribers = async function(scope) {
  const counts = state.newsletterSummary || {};
  const n = counts[scope];
  const what = scope === 'expired'
    ? 'signups whose confirmation link expired without being clicked'
    : 'signups that were added without a confirmation link, so nobody knows if the owner asked for mail';
  if (!(await confirmDialog({
    title: scope === 'expired' ? 'Archive never-confirmed signups?' : 'Archive consent-unknown signups?',
    message: `This moves ${typeof n === 'number' ? n : 'all'} ${what} out of the list into the archive table. Confirmed subscribers are not touched. People can sign up again at any time.`,
    confirmText: 'Archive',
    danger: true,
    icon: 'bx-archive-in'
  }))) return;
  try {
    showToast('Archiving...', 'info');
    const res = await apiRequest('/contacts/general/newsletter/archive-unconfirmed', {
      method: 'POST',
      body: JSON.stringify({ scope })
    });
    showToast(res?.message || 'Archived.', 'success');
    await fetchGeneralContacts();
  } catch (err) {
    console.error('Archive unconfirmed error:', err);
    showToast(err.message || 'Failed to archive signups', 'error');
  }
};

window.purgeNewsletterBots = async function() {
  if (!(await confirmDialog({
    title: 'Archive bot submissions?',
    message: 'Archives signups whose address looks machine-generated, and duplicate rows. Anyone who confirmed their email is kept. Bots that use real people\'s addresses are not caught by this; use "Archive never confirmed" for those.',
    confirmText: 'Proceed',
    icon: 'bx-shield-quarter'
  }))) {
    return;
  }
  try {
    showToast('Classifying and archiving bot submissions...', 'info');
    const res = await apiRequest('/contacts/general/newsletter/archive-fake-bots', {
      method: 'POST'
    });
    showToast(res?.message || `Archived ${res?.archivedCount ?? 0} rows.`, 'success');
    window.selectedSubscribers.clear();
    updateSelectedSubscribersBar();
    await fetchGeneralContacts();
  } catch (err) {
    console.error('Archive error:', err);
    showToast(err.message || 'Failed to archive bot signups', 'error');
  }
};

function renderGeneralContacts(totalCount = state.generalContacts.length) {
  const listEl = document.getElementById('general-contact-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const currentSubTab = state.contactsSubTab || 'inquiries';
  const allContacts = state.generalContacts || [];

  // Reset selection on re-render if subtab changed
  window.selectedSubscribers.clear();
  updateSelectedSubscribersBar();

  // 1. Update subtab button badge counts
  const badgeInq = document.getElementById('subtab-count-inquiries');
  const badgeNews = document.getElementById('subtab-count-newsletter');
  if (badgeInq) badgeInq.textContent = state.contactsInquiriesTotal;
  if (badgeNews) badgeNews.textContent = state.contactsNewsletterTotal;

  // 2. Update subtab button active styling
  const btnInq = document.getElementById('subtab-btn-inquiries');
  const btnNews = document.getElementById('subtab-btn-newsletter');
  if (btnInq) {
    btnInq.style.background = currentSubTab === 'inquiries' ? 'rgba(20, 184, 166, 0.15)' : 'rgba(255, 255, 255, 0.05)';
    btnInq.style.borderColor = currentSubTab === 'inquiries' ? 'rgba(20, 184, 166, 0.4)' : 'rgba(255, 255, 255, 0.1)';
    btnInq.style.color = currentSubTab === 'inquiries' ? '#2dd4bf' : '#94a3b8';
  }
  if (btnNews) {
    btnNews.style.background = currentSubTab === 'newsletter' ? 'rgba(20, 184, 166, 0.15)' : 'rgba(255, 255, 255, 0.05)';
    btnNews.style.borderColor = currentSubTab === 'newsletter' ? 'rgba(20, 184, 166, 0.4)' : 'rgba(255, 255, 255, 0.1)';
    btnNews.style.color = currentSubTab === 'newsletter' ? '#2dd4bf' : '#94a3b8';
  }

  // 3. Toggle KPI Strips & Filter Controls
  const kpiInqStrip = document.getElementById('kpi-strip-inquiries');
  const kpiNewsStrip = document.getElementById('kpi-strip-newsletter');
  const filterStatusEl = document.getElementById('filter-general-contact-status');
  const exportLabel = document.getElementById('btn-export-contacts-label');
  const searchInput = document.getElementById('search-general-contact');
  const theadRow = document.getElementById('general-contact-header-row');
  const btnPurge = document.getElementById('btn-purge-bots');
  const newsletterOnly = ['filter-newsletter-audience', 'btn-archive-expired', 'btn-archive-legacy', 'newsletter-audience-note']
    .map(id => document.getElementById(id)).filter(Boolean);
  newsletterOnly.forEach(el => {
    el.style.display = currentSubTab === 'newsletter' ? (el.tagName === 'P' ? 'block' : 'inline-flex') : 'none';
  });

  if (currentSubTab === 'inquiries') {
    if (kpiInqStrip) kpiInqStrip.style.display = 'grid';
    if (kpiNewsStrip) kpiNewsStrip.style.display = 'none';
    if (filterStatusEl) filterStatusEl.style.display = 'inline-block';
    if (btnPurge) btnPurge.style.display = 'none';
    if (exportLabel) exportLabel.textContent = 'Export Inquiries CSV';
    if (searchInput) searchInput.placeholder = 'Search inquiries by sender name, email, subject, or message content...';
    if (theadRow) {
      theadRow.innerHTML = `
        <th>Sender Profile</th>
        <th>Official Email</th>
        <th>Category & Subject</th>
        <th>Message Details</th>
        <th>Status</th>
        <th>Date Received</th>
        <th class="text-right">Actions</th>
      `;
    }

    // Filter in case backend returned mixed data before deployment
    const realInquiries = allContacts.filter(item => item.name !== 'Newsletter Subscriber');
    const realTotal = typeof totalCount === 'number' && totalCount > 0 ? totalCount : realInquiries.length;
    const resolvedInLocal = Object.values(state.generalContactStatus || {}).filter(s => s === 'RESOLVED').length;

    const kpiTotal = document.getElementById('kpi-contacts-total');
    const kpiPending = document.getElementById('kpi-contacts-pending');
    const kpiResolved = document.getElementById('kpi-contacts-resolved');
    const kpiTopics = document.getElementById('kpi-contacts-topics');
    if (kpiTotal) kpiTotal.textContent = realTotal;
    if (kpiPending) kpiPending.textContent = Math.max(0, realTotal - resolvedInLocal);
    if (kpiResolved) kpiResolved.textContent = resolvedInLocal;
    if (kpiTopics) kpiTopics.textContent = realTotal;

    const q = (searchState.generalContacts || '').toLowerCase().trim();
    const filterStatus = filterState.generalContacts.status;

    const filtered = realInquiries.filter(item => {
      const matchesSearch = !q || (item.name || '').toLowerCase().includes(q) ||
             (item.email || '').toLowerCase().includes(q) ||
             (item.subject || '').toLowerCase().includes(q) ||
             (item.message || '').toLowerCase().includes(q);
      if (!matchesSearch) return false;

      const currentStatus = state.generalContactStatus[item.id] || 'PENDING_REPLY';
      if (filterStatus && currentStatus !== filterStatus) return false;
      return true;
    });

    const total = (q || filterStatus) ? filtered.length : realTotal;
    const config = pagState.generalContacts;
    const totalPages = Math.ceil(total / config.pageSize) || 1;
    const displayItems = (q || filterStatus) ? filtered.slice((config.page - 1) * config.pageSize, config.page * config.pageSize) : filtered;

    if (displayItems.length === 0) {
      listEl.innerHTML = `<tr><td colspan="7" class="text-secondary" style="text-align:center; padding:48px 24px; color: rgba(255,255,255,0.5);"><i class='bx bx-check-circle' style='font-size: 32px; display: block; margin-bottom: 8px; color: #10b981;'></i>No active visitor support inquiries. All messages addressed.</td></tr>`;
      renderPaginationControls('general-contact-pagination', config.page, totalPages, page => {
        pagState.generalContacts.page = page;
        fetchGeneralContacts();
      });
      return;
    }

    displayItems.forEach(item => {
      const row = document.createElement('tr');
      const initials = (item.name || 'V').split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
      const currentStatus = state.generalContactStatus[item.id] || 'PENDING_REPLY';

      let statusBadge = '';
      if (currentStatus === 'RESOLVED') {
        statusBadge = `<span class="status-chip green"><span class="dot"></span> Resolved</span>`;
      } else if (currentStatus === 'ESCALATED') {
        statusBadge = `<span class="status-chip red"><span class="dot"></span> Escalated</span>`;
      } else {
        statusBadge = `<span class="status-chip amber"><span class="dot"></span> Pending Reply</span>`;
      }

      const shortMsg = (item.message || '').length > 60 ? (item.message || '').substring(0, 57) + '...' : (item.message || 'N/A');

      row.innerHTML = `
        <td>
          <div style="display: flex; align-items: center; gap: 10px;">
            <div style="width: 32px; height: 32px; border-radius: 50%; background: linear-gradient(135deg, hsl(var(--primary-teal)), #3b82f6); display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 11px; color: white; border: 1px solid rgba(255,255,255,0.2);">
              ${escapeHtml(initials)}
            </div>
            <div>
              <strong class="cell-primary">${escapeHtml(item.name)}</strong>
            </div>
          </div>
        </td>
        <td><span class="cell-primary" style="font-size: 12.5px;">${escapeHtml(item.email)}</span></td>
        <td>${formatContactCategory(item.subject)}</td>
        <td><span class="cell-secondary">${escapeHtml(shortMsg)}</span></td>
        <td>${statusBadge}</td>
        <td><span class="cell-date">${formatDateString(item.createdAt)}</span></td>
        <td class="text-right">
          <div style="display: flex; gap: 6px; justify-content: flex-end; align-items: center;">
            <button class="btn-view-details" onclick="openInquiryDetails('general', ${escapeHtml(JSON.stringify(item.id))})" title="Inspect Full Inquiry">
              <i class="bx bx-show"></i> View
            </button>
            <button class="btn-view-details" onclick="toggleGeneralInquiryStatus(${escapeHtml(JSON.stringify(item.id))}, this)" style="background: rgba(16, 185, 129, 0.15); border-color: rgba(16, 185, 129, 0.3); color: #34d399;" title="Toggle Resolved State" aria-label="Mark inquiry resolved or pending">
              <i class="bx bx-check"></i>
            </button>
            <a href="mailto:${escapeHtml(item.email)}?subject=Re:%20${encodeURIComponent(item.subject || 'WellMindly Support Inquiry')}" class="btn-view-details" style="background: rgba(99, 102, 241, 0.15); border-color: rgba(99, 102, 241, 0.3); color: #818cf8; text-decoration: none; display: inline-flex; align-items: center;" title="Direct Email Reply" aria-label="Reply by email">
              <i class="bx bx-reply"></i>
            </a>
            <button class="btn-view-details" onclick="deleteInquiry('general', ${jsArg(item.id)})" style="background: rgba(220, 38, 38, 0.15); border-color: rgba(220, 38, 38, 0.3); color: #ef4444;" title="Delete Inquiry" aria-label="Delete inquiry">
              <i class="bx bx-trash"></i>
            </button>
          </div>
        </td>
      `;
      listEl.appendChild(row);
    });

    renderPaginationControls('general-contact-pagination', config.page, totalPages, page => {
      pagState.generalContacts.page = page;
      fetchGeneralContacts();
    });

  } else {
    // NEWSLETTER & WAITLIST SUBTAB
    if (kpiInqStrip) kpiInqStrip.style.display = 'none';
    if (kpiNewsStrip) kpiNewsStrip.style.display = 'grid';
    if (filterStatusEl) filterStatusEl.style.display = 'none';
    if (btnPurge) btnPurge.style.display = 'inline-flex';
    if (exportLabel) exportLabel.textContent = 'Export Confirmed (mailing list)';
    if (searchInput) searchInput.placeholder = 'Search subscribers by email, interest, or message...';
    if (theadRow) {
      theadRow.innerHTML = `
        <th style="width: 40px; text-align: center;">
          <input type="checkbox" class="table-checkbox" id="select-all-subs" onchange="toggleSelectAllSubscribers(this.checked)" />
        </th>
        <th>Subscriber Email</th>
        <th>Status</th>
        <th>Category & Topic</th>
        <th>Subscribed Date</th>
        <th class="text-right">Actions</th>
      `;
    }

    const realSubscribers = allContacts;
    const realTotal = typeof totalCount === 'number' && totalCount > 0 ? totalCount : realSubscribers.length;

    // Newsletter KPIs: real counts per confirmation status from the server.
    const summaryCounts = state.newsletterSummary;
    ['confirmed', 'awaiting', 'expired', 'legacy'].forEach(key => {
      const el = document.getElementById(`kpi-newsletter-${key}`);
      if (el) el.textContent = summaryCounts && typeof summaryCounts[key] === 'number' ? summaryCounts[key] : '-';
    });

    const q = (searchState.generalContacts || '').toLowerCase().trim();
    const filtered = realSubscribers.filter(item => {
      if (!q) return true;
      return (item.email || '').toLowerCase().includes(q) ||
             (item.subject || '').toLowerCase().includes(q) ||
             (item.message || '').toLowerCase().includes(q);
    });

    const total = q ? filtered.length : realTotal;
    const config = pagState.generalContacts;
    const totalPages = Math.ceil(total / config.pageSize) || 1;
    const displayItems = q ? filtered.slice((config.page - 1) * config.pageSize, config.page * config.pageSize) : filtered;

    if (displayItems.length === 0) {
      listEl.innerHTML = `<tr><td colspan="6" class="text-secondary" style="text-align:center; padding:48px 24px; color: rgba(255,255,255,0.5);"><i class='bx bx-news' style='font-size: 32px; display: block; margin-bottom: 8px; color: #818cf8;'></i>No newsletter subscribers found.</td></tr>`;
      renderPaginationControls('general-contact-pagination', config.page, totalPages, page => {
        pagState.generalContacts.page = page;
        fetchGeneralContacts();
      });
      return;
    }

    displayItems.forEach(item => {
      const row = document.createElement('tr');
      const audienceLabel = NEWSLETTER_AUDIENCE_LABELS[item.audience] || { text: 'Unknown', chip: 'slate' };

      row.innerHTML = `
        <td style="text-align: center;">
          <input type="checkbox" class="table-checkbox subscriber-check" value="${escapeHtml(item.id)}" onchange="toggleSelectSubscriber(${jsArg(item.id)}, this.checked)" />
        </td>
        <td>
          <div style="display: flex; align-items: center; gap: 8px;">
            <i class='bx bx-mail-send' style='color: #2dd4bf; font-size: 16px;'></i>
            <span class="cell-primary">${escapeHtml(item.email)}</span>
          </div>
        </td>
        <td><span class="status-chip ${audienceLabel.chip}"><span class="dot"></span> ${escapeHtml(audienceLabel.text)}</span></td>
        <td>${formatContactCategory(item.subject)}</td>
        <td><span class="cell-date">${formatDateString(item.createdAt)}</span></td>
        <td class="text-right">
          <button class="btn-view-details" onclick="deleteInquiry('general', ${jsArg(item.id)})" style="background: rgba(220, 38, 38, 0.15); border-color: rgba(220, 38, 38, 0.3); color: #ef4444; padding: 5px 10px; font-size: 11.5px;" title="Remove Subscriber">
            <i class="bx bx-trash"></i> Remove
          </button>
        </td>
      `;
      listEl.appendChild(row);
    });

    renderPaginationControls('general-contact-pagination', config.page, totalPages, page => {
      pagState.generalContacts.page = page;
      fetchGeneralContacts();
    });
  }
}

const savingStatus = new Set();
window.toggleGeneralInquiryStatus = async function(inquiryId, btn) {
  if (savingStatus.has(`general:${inquiryId}`)) return;
  savingStatus.add(`general:${inquiryId}`);
  if (btn) btn.disabled = true;
  try {
    const current = state.generalContactStatus[inquiryId] || 'PENDING_REPLY';
    const next = current === 'RESOLVED' ? 'PENDING_REPLY' : 'RESOLVED';
    const result = await saveContactStatus('general', inquiryId, next, generalStatusLabel);
    if (result === 'saved') showToast(`Inquiry marked as ${generalStatusLabel(next)}.`, 'success');
  } finally {
    savingStatus.delete(`general:${inquiryId}`);
    if (btn) btn.disabled = false;
    loadedTabs.delete('overview');
    renderGeneralContacts();
  }
};

function openInquiryDetails(type, id) {
  let item = null;
  let title = '';
  let subtitle = '';
  let fields = [];

  if (type === 'university') {
    item = state.universityContacts.find(u => u.id === id);
    title = 'University Partnership Application';
    subtitle = `Campus Partnership Lead: ${item?.universityName || 'Campus'}`;
    fields = [
      { label: 'Campus / Institution Name', value: item?.universityName },
      { label: 'Key Contact Person', value: item?.name },
      { label: 'Official Role / Title', value: item?.role },
      { label: 'Official Institutional Email', value: item?.email },
      { label: 'Phone Number', value: item?.phone || 'Not provided' },
      { label: 'Campus Requirements & Message', value: item?.message, isTextarea: true },
      { label: 'Inquiry Submitted', value: formatDateString(item?.createdAt) + ' ' + new Date(item?.createdAt).toLocaleTimeString() }
    ];
  } else if (type === 'counselor') {
    item = state.counselorContacts.find(c => c.id === id);
    if (!item) {
      showToast('This applicant is no longer in the list. Refreshing.', 'info');
      fetchCounselorContacts();
      return;
    }
    title = 'Counselor Application Details';
    subtitle = `From ${item?.name || 'Applicant'}`;
    fields = [
      { label: 'Applicant Full Name', value: item?.name },
      { label: 'Email Address', value: item?.email },
      { label: 'Phone Number', value: item?.phone || 'Not provided' },
      ...(item?.source === 'invitation' ? [
        { label: 'Source', value: 'Direct admin invitation (no application form)' },
        { label: 'Invitation Expires', value: item?.details?.expiresAt ? formatDateString(item.details.expiresAt) : 'N/A' }
      ] : [
        { label: 'Vetted Credentials & Licenses', value: item?.credentials },
        { label: 'Professional Experience Summary', value: item?.experience, isTextarea: true },
        { label: 'Cover Note / Message', value: item?.message, isTextarea: true }
      ]),
      { label: 'Received At', value: formatDateString(item?.createdAt) + ' ' + new Date(item?.createdAt).toLocaleTimeString() }
    ];
  } else if (type === 'general') {
    item = state.generalContacts.find(g => g.id === id);
    title = 'General Contact Inquiry';
    subtitle = `From ${item?.name || 'Visitor'}`;
    fields = [
      { label: 'Sender Name', value: item?.name },
      { label: 'Sender Email Address', value: item?.email },
      { label: 'Subject Category', value: item?.subject || 'General Assistance' },
      { label: 'Message Details', value: item?.message, isTextarea: true },
      { label: 'Received At', value: formatDateString(item?.createdAt) + ' ' + new Date(item?.createdAt).toLocaleTimeString() }
    ];
  }

  if (!item) return;

  document.getElementById('inquiry-modal-title').textContent = title;
  document.getElementById('inquiry-modal-subtitle').textContent = subtitle;

  const container = document.getElementById('inquiry-details-container');
  container.innerHTML = '';

  // For University type, render Partnership Stage Selector & Timeline
  if (type === 'university') {
    const currentStage = state.universityStages[item.id] || 'NEW';
    const stageBox = document.createElement('div');
    stageBox.className = 'glass-card';
    stageBox.style.padding = '16px';
    stageBox.style.background = 'rgba(255,255,255,0.03)';
    stageBox.style.border = '1px solid rgba(255,255,255,0.08)';
    stageBox.style.borderRadius = '10px';
    stageBox.style.marginBottom = '12px';

    stageBox.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <span style="font-size: 11px; font-weight: 700; color: rgba(255,255,255,0.5); text-transform: uppercase; letter-spacing: 0.05em;">
          <i class='bx bx-git-commit text-teal'></i> Partnership Pipeline Stage
        </span>
        <select onchange="updateUniversityStage(${escapeHtml(JSON.stringify(item.id))}, this.value, this)" class="form-select" aria-label="Partnership stage" style="padding: 6px 12px; font-size: 12px; width: auto;">
          <option value="NEW" ${currentStage === 'NEW' ? 'selected' : ''}>🔵 New Inquiry</option>
          <option value="CONTACTED" ${currentStage === 'CONTACTED' ? 'selected' : ''}>🟡 Contacted / Discovery</option>
          <option value="DEMO_SCHEDULED" ${currentStage === 'DEMO_SCHEDULED' ? 'selected' : ''}>🟣 Demo Scheduled</option>
          <option value="PARTNERED" ${currentStage === 'PARTNERED' ? 'selected' : ''}>🟢 Active Partnered Campus</option>
        </select>
      </div>
      <div style="display: flex; gap: 8px; align-items: center; padding-top: 4px;">
        <div style="flex: 1; height: 4px; border-radius: 2px; background: ${['NEW', 'CONTACTED', 'DEMO_SCHEDULED', 'PARTNERED'].includes(currentStage) ? '#10b981' : 'rgba(255,255,255,0.1)'};"></div>
        <div style="flex: 1; height: 4px; border-radius: 2px; background: ${['CONTACTED', 'DEMO_SCHEDULED', 'PARTNERED'].includes(currentStage) ? '#fbbf24' : 'rgba(255,255,255,0.1)'};"></div>
        <div style="flex: 1; height: 4px; border-radius: 2px; background: ${['DEMO_SCHEDULED', 'PARTNERED'].includes(currentStage) ? '#818cf8' : 'rgba(255,255,255,0.1)'};"></div>
        <div style="flex: 1; height: 4px; border-radius: 2px; background: ${currentStage === 'PARTNERED' ? '#10b981' : 'rgba(255,255,255,0.1)'};"></div>
      </div>
    `;
    const stageMeta = shared.meta.university[item.id];
    if (stageMeta && stageMeta.updatedAt) {
      const by = document.createElement('div');
      by.className = 'shared-meta-line';
      by.textContent = `Last changed ${formatDateTime(stageMeta.updatedAt)} by ${describeActor(stageMeta.updatedBy)}`;
      stageBox.appendChild(by);
    }
    container.appendChild(stageBox);
  } else if (type === 'counselor') {
    const currentStage = item.stage || 'NEW_APPLICATION';
    const stageBox = document.createElement('div');
    stageBox.className = 'glass-card';
    stageBox.style.padding = '16px';
    stageBox.style.background = 'rgba(255,255,255,0.03)';
    stageBox.style.border = '1px solid rgba(255,255,255,0.08)';
    stageBox.style.borderRadius = '10px';
    stageBox.style.marginBottom = '12px';

    const stageColors = {
      NEW_APPLICATION: '#c084fc',
      DOCS_REQUESTED: '#fbbf24',
      INVITE_SENT: '#60a5fa',
      INVITE_EXPIRED: '#f87171'
    };

    stageBox.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; flex-wrap: wrap; gap: 8px;">
        <div>
          <span style="font-size: 11px; font-weight: 700; color: rgba(255,255,255,0.5); text-transform: uppercase; letter-spacing: 0.05em; display: flex; align-items: center; gap: 6px;">
            <i class='bx bx-git-branch' style="color: ${stageColors[currentStage] || '#c084fc'};"></i> Onboarding Stage
          </span>
          ${item.stageUpdatedAt ? `<span style="font-size: 10.5px; color: rgba(255,255,255,0.5);">Updated: ${formatDateString(item.stageUpdatedAt)}</span>` : ''}
        </div>
        <span style="font-size: 12px; font-weight: 700; color: ${stageColors[currentStage] || '#c084fc'};" title="Updated automatically from invitations and account activation">${escapeHtml(item.stageLabel || currentStage)}</span>
      </div>
      <div style="display: flex; gap: 8px; align-items: center; padding-top: 4px;">
        <div style="flex: 1; height: 4px; border-radius: 2px; background: ${['NEW_APPLICATION', 'DOCS_REQUESTED', 'INVITE_SENT', 'INVITE_EXPIRED'].includes(currentStage) ? '#c084fc' : 'rgba(255,255,255,0.1)'};" title="Step 1: Application Received"></div>
        <div style="flex: 1; height: 4px; border-radius: 2px; background: ${['DOCS_REQUESTED', 'INVITE_SENT', 'INVITE_EXPIRED'].includes(currentStage) ? '#fbbf24' : 'rgba(255,255,255,0.1)'};" title="Step 2: Verification Docs Requested"></div>
        <div style="flex: 1; height: 4px; border-radius: 2px; background: ${['INVITE_SENT', 'INVITE_EXPIRED'].includes(currentStage) ? '#60a5fa' : 'rgba(255,255,255,0.1)'};" title="Step 3: Portal Registration Invite Sent"></div>
        <div style="flex: 1; height: 4px; border-radius: 2px; background: rgba(255,255,255,0.1);" title="Step 4: Counselor activates their account (then moves to the Counselor Directory)"></div>
      </div>
      ${currentStage === 'DOCS_REQUESTED' ? `
        <div style="margin-top: 12px; padding: 10px 12px; background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.25); border-radius: 8px;">
          <div style="font-size: 11px; font-weight: 700; color: #fbbf24; text-transform: uppercase; margin-bottom: 6px;">
            <i class='bx bx-list-check'></i> Requested Verification Documents
          </div>
          <ul style="margin: 0; padding-left: 18px; font-size: 12px; color: #fde68a;">
            ${(item.details?.requestedDocs || ['Degree Certificate', 'Identity Document', 'Practice Standing License']).map(d => `<li>${escapeHtml(d)}</li>`).join('')}
          </ul>
          ${item.stageUpdatedAt ? `<div style="margin-top: 6px; font-size: 10px; color: rgba(255,255,255,0.5);">Dispatched on: ${formatDateString(item.stageUpdatedAt)}</div>` : ''}
        </div>
      ` : currentStage === 'INVITE_SENT' ? `
        <div style="margin-top: 12px; padding: 10px 12px; background: rgba(59, 130, 246, 0.08); border: 1px solid rgba(59, 130, 246, 0.25); border-radius: 8px;">
          <div style="font-size: 11px; font-weight: 700; color: #60a5fa; text-transform: uppercase; margin-bottom: 4px;">
            <i class='bx bx-mail-send'></i> Invitation Dispatched
          </div>
          <div style="font-size: 12px; color: #bfdbfe;">
            Applicant was sent an activation invitation link to complete counselor portal profile registration.
          </div>
          ${item.stageUpdatedAt ? `<div style="margin-top: 6px; font-size: 10px; color: rgba(255,255,255,0.5);">Invitation sent on: ${formatDateString(item.stageUpdatedAt)}</div>` : ''}
        </div>
      ` : ''}
    `;
    container.appendChild(stageBox);
  }

  fields.forEach(f => {
    const group = document.createElement('div');
    group.style.display = 'flex';
    group.style.flexDirection = 'column';
    group.style.gap = '6px';
    group.style.borderBottom = '1px solid rgba(255, 255, 255, 0.05)';
    group.style.paddingBottom = '12px';

    const labelSpan = document.createElement('span');
    labelSpan.style.fontSize = '11px';
    labelSpan.style.color = 'rgba(255, 255, 255, 0.4)';
    labelSpan.style.textTransform = 'uppercase';
    labelSpan.style.letterSpacing = '0.05em';
    labelSpan.style.fontWeight = 'bold';
    labelSpan.textContent = f.label;

    let contentEl;
    if (f.isTextarea) {
      contentEl = document.createElement('div');
      contentEl.style.fontSize = '13.5px';
      contentEl.style.color = '#e2e8f0';
      contentEl.style.lineHeight = '1.6';
      contentEl.style.background = 'rgba(0, 0, 0, 0.2)';
      contentEl.style.padding = '12px';
      contentEl.style.borderRadius = '8px';
      contentEl.style.whiteSpace = 'pre-wrap';
      contentEl.textContent = f.value || 'N/A';
    } else {
      contentEl = document.createElement('span');
      contentEl.style.fontSize = '14px';
      contentEl.style.color = '#ffffff';
      contentEl.style.fontWeight = '500';
      contentEl.textContent = f.value || 'N/A';
    }

    group.appendChild(labelSpan);
    group.appendChild(contentEl);
    container.appendChild(group);
  });

  if (type === 'university') {
    // Internal Notes Thread for University Inquiry
    const notesBox = document.createElement('div');
    notesBox.style.marginTop = '16px';
    notesBox.style.borderTop = '1px solid rgba(255,255,255,0.08)';
    notesBox.style.paddingTop = '16px';

    notesBox.innerHTML = `
      <div style="font-size: 11px; font-weight: 700; color: rgba(255,255,255,0.5); text-transform: uppercase; margin-bottom: 8px;">
        <i class='bx bx-note text-plum'></i> Internal Communication & Strategy Notes
      </div>
      <div id="uni-notes-list" aria-live="polite" style="max-height: 180px; overflow-y: auto; margin-bottom: 10px;"></div>
      <div class="uni-note-form">
        <input type="text" id="input-new-uni-note" maxlength="${NOTE_MAX_LENGTH}" aria-label="New internal note" placeholder="Add internal partnership note..." style="flex: 1; min-width: 0; padding: 8px 12px; font-size: 12px; border-radius: 6px; background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.1); color: white;" />
        <button type="button" id="btn-add-uni-note" class="btn-primary small" onclick="submitUniversityNote(${escapeHtml(JSON.stringify(item.id))})" style="padding: 6px 12px; font-size: 11px;">Add Note</button>
      </div>
      <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px;">
        <a href="mailto:${escapeHtml(item.email)}?subject=WellMindly%20Campus%20Partnership%20Discussion" class="btn-primary" style="padding: 8px 16px; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; font-size: 12px;">
          <i class='bx bx-envelope'></i> Compose Institutional Outreach
        </a>
      </div>
    `;
    container.appendChild(notesBox);
    const noteInput = notesBox.querySelector('#input-new-uni-note');
    if (noteInput) noteInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); window.submitUniversityNote(item.id); }
    });
    loadUniversityNotes(item.id);
  } else if (type === 'counselor') {
    const actionsBox = document.createElement('div');
    actionsBox.style.display = 'flex';
    actionsBox.style.gap = '12px';
    actionsBox.style.marginTop = '16px';
    actionsBox.style.justifyContent = 'flex-end';
    actionsBox.style.flexWrap = 'wrap';
    actionsBox.innerHTML = `
      ${item.conflictRole ? `
      <p style="flex: 1 1 100%; margin: 0; font-size: 12px; color: #fca5a5;">
        <i class="bx bx-error-circle"></i> ${escapeHtml(item.email)} is already a ${escapeHtml(String(item.conflictRole).toLowerCase())} login, so it cannot also be a counselor login. Remove this row and invite them with a different email (a work address is best).
      </p>` : ''}
      <button class="btn-secondary" onclick="removeCounselorApplicant(${jsArg(item.id)})" style="background: rgba(220, 38, 38, 0.15); border-color: rgba(220, 38, 38, 0.4); color: #ef4444; padding: 8px 14px; display: flex; align-items: center; gap: 6px;">
        <i class="bx ${item.source === 'invitation' ? 'bx-user-x' : 'bx-trash'}"></i> ${item.source === 'invitation' ? 'Revoke & Remove' : 'Remove'}
      </button>
      ${item.conflictRole ? '' : `
      <button class="btn-secondary" onclick="requestCounselorDocs(${jsArg(item.id)})" style="background: rgba(99, 102, 241, 0.2); border-color: rgba(99, 102, 241, 0.4); color: #818cf8; padding: 8px 14px; display: flex; align-items: center; gap: 6px;">
        <i class="bx bx-file-find"></i> Request Certificates & Docs
      </button>
      <button class="btn-primary" onclick="approveCounselorApplication(${jsArg(item.id)})" style="background: #10b981; border: none; padding: 8px 14px; display: flex; align-items: center; gap: 6px;">
        <i class="bx ${(item.source === 'invitation' || item.invitationId) ? 'bx-send' : 'bx-check-shield'}"></i> ${(item.source === 'invitation' || item.invitationId) ? 'Resend Invitation' : 'Approve & Onboard Counselor'}
      </button>`}
    `;
    container.appendChild(actionsBox);
  }

  document.getElementById('modal-inquiry').classList.remove('hidden');
}

// Update University Partnership Stage (shared; see saveContactStatus for 409 handling)
window.updateUniversityStage = async function(inquiryId, newStage, selectEl) {
  if (savingStatus.has(`university:${inquiryId}`)) return;
  savingStatus.add(`university:${inquiryId}`);
  if (selectEl) selectEl.disabled = true;
  let result = 'failed';
  try {
    result = await saveContactStatus('university', inquiryId, newStage, universityStageLabel);
    if (result === 'saved') showToast(`Partnership stage updated to "${universityStageLabel(newStage)}".`, 'success');
  } finally {
    savingStatus.delete(`university:${inquiryId}`);
    if (selectEl) selectEl.disabled = false;
    loadedTabs.delete('overview');
    renderUniversityContacts();
    // Re-render the open modal so the selector shows what is really stored.
    const modal = document.getElementById('modal-inquiry');
    if (modal && !modal.classList.contains('hidden')) openInquiryDetails('university', inquiryId);
  }
  return result;
};

// Internal notes on a partnership lead: newest first, with author and time.
function universityNotesFor(inquiryId) {
  if (isLocalSharedMode()) {
    return (state.universityNotes[inquiryId] || []).map(n => ({ text: n.text, who: n.author || 'Admin', when: n.timestamp }));
  }
  return (shared.notes[inquiryId] || []).map(n => ({
    text: n.text,
    who: n.author ? describeActor(n.author) : 'Imported from an admin browser',
    when: n.createdAt
  }));
}

function renderUniversityNotesList(inquiryId, { loading = false, failed = false } = {}) {
  const box = document.getElementById('uni-notes-list');
  if (!box) return;
  const muted = text => `<div style="font-size: 11.5px; color: rgba(255,255,255,0.45); padding: 8px 0;">${escapeHtml(text)}</div>`;
  if (loading) { box.innerHTML = muted('Loading notes...'); return; }
  if (failed) {
    box.innerHTML = `<div style="font-size: 11.5px; color: #f87171; padding: 8px 0;">Couldn't load notes. <button type="button" class="btn-link-quiet" data-retry-notes style="background: none; border: none; color: #fca5a5; text-decoration: underline; cursor: pointer; padding: 0; font-size: 11.5px;">Retry</button></div>`;
    const retry = box.querySelector('[data-retry-notes]');
    if (retry) retry.addEventListener('click', () => loadUniversityNotes(inquiryId));
    return;
  }
  const notes = universityNotesFor(inquiryId);
  if (notes.length === 0) { box.innerHTML = muted('No administrator notes logged yet.'); return; }
  box.innerHTML = notes.map(n => `
    <div class="uni-note">
      <div class="uni-note-text">${escapeHtml(n.text)}</div>
      <div class="uni-note-meta">${escapeHtml(n.who)}${n.when ? ` · <time datetime="${escapeHtml(n.when)}">${escapeHtml(formatDateTime(n.when))}</time>` : ''}</div>
    </div>
  `).join('');
}

async function loadUniversityNotes(inquiryId) {
  await startSharedImport();
  if (isLocalSharedMode()) { renderUniversityNotesList(inquiryId); return; }
  renderUniversityNotesList(inquiryId, { loading: !shared.notes[inquiryId] });
  try {
    const res = await apiRequest(`/admin/shared/contact-notes/university/${encodeURIComponent(inquiryId)}`);
    markSharedServerMode();
    shared.notes[inquiryId] = Array.isArray(res && res.notes) ? res.notes : [];
    renderUniversityNotesList(inquiryId);
  } catch (err) {
    if (err.status === 404) { enterLocalSharedMode(); renderUniversityNotesList(inquiryId); return; }
    console.error('Loading notes failed:', err);
    renderUniversityNotesList(inquiryId, { failed: true });
  }
}

// Add Note to University Inquiry
let savingNote = false;
window.submitUniversityNote = async function(inquiryId) {
  const input = document.getElementById('input-new-uni-note');
  const btn = document.getElementById('btn-add-uni-note');
  const text = input?.value?.trim();
  if (!text || savingNote) return;
  if (text.length > NOTE_MAX_LENGTH) {
    showToast(`A note can be at most ${NOTE_MAX_LENGTH} characters.`, 'warning');
    return;
  }

  if (isLocalSharedMode()) {
    if (!state.universityNotes[inquiryId]) state.universityNotes[inquiryId] = [];
    state.universityNotes[inquiryId].unshift({ text, author: 'Admin', timestamp: new Date().toISOString() });
    writeLocalJSON(LEGACY_SHARED_KEYS.universityNotes, state.universityNotes);
    if (input) input.value = '';
    showToast('Note saved in this browser only.', 'success');
    renderUniversityNotesList(inquiryId);
    return;
  }

  savingNote = true;
  if (btn) btn.disabled = true;
  try {
    const res = await apiRequest(`/admin/shared/contact-notes/university/${encodeURIComponent(inquiryId)}`, {
      method: 'POST',
      body: JSON.stringify({ text })
    });
    if (res && res.note) shared.notes[inquiryId] = [res.note, ...(shared.notes[inquiryId] || [])];
    if (input) input.value = '';
    showToast('Internal note saved.', 'success');
    renderUniversityNotesList(inquiryId);
  } catch (err) {
    if (err.status === 404) {
      enterLocalSharedMode();
      savingNote = false;
      return window.submitUniversityNote(inquiryId);
    }
    if (err.status !== 401) showToast(`Note not saved: ${err.message || 'unknown error'}`, 'error', 6000);
  } finally {
    savingNote = false;
    if (btn) btn.disabled = false;
  }
};

// ── DUAL FEEDBACK ANALYTICS & CLINICAL MATRIX ──────────────────────────

async function fetchDualFeedback() {
  try {
    const res = await apiFetch('/v1/admin/feedback');
    if (res && res.data) {
      state.dualFeedback = {
        studentToCounselor: res.data.studentToCounselor || [],
        counselorToStudent: res.data.counselorToStudent || []
      };
    } else {
      // A failed request must not be papered over with made-up feedback.
      return false;
    }
  } catch (err) {
    console.warn('Could not fetch dual feedback from server:', err);
    return false;
  }

  renderDualFeedback();
}

window.switchDualFeedbackView = function(viewType) {
  state.activeDualTab = viewType;
  const btnStudent = document.getElementById('btn-dual-view-student');
  const btnCounselor = document.getElementById('btn-dual-view-counselor');
  const panelStudent = document.getElementById('panel-dual-student');
  const panelCounselor = document.getElementById('panel-dual-counselor');

  if (viewType === 'student') {
    if (btnStudent) { btnStudent.className = 'btn-primary'; }
    if (btnCounselor) { btnCounselor.className = 'btn-secondary'; }
    if (panelStudent) panelStudent.classList.remove('hidden');
    if (panelCounselor) panelCounselor.classList.add('hidden');
  } else {
    if (btnStudent) { btnStudent.className = 'btn-secondary'; }
    if (btnCounselor) { btnCounselor.className = 'btn-primary'; }
    if (panelStudent) panelStudent.classList.add('hidden');
    if (panelCounselor) panelCounselor.classList.remove('hidden');
  }

  renderDualFeedback();
};

function renderDualFeedback() {
  const studentList = state.dualFeedback.studentToCounselor || [];
  const counselorList = state.dualFeedback.counselorToStudent || [];

  // Update KPI Strip. Same rule as the Feedback Analytics strip: only average
  // rows that carry a rating, and show a dash rather than a perfect 5.0 when
  // there is nothing to average.
  let sumStudentRating = 0;
  let ratedStudentCount = 0;
  studentList.forEach(s => {
    const raw = Number(s.rating);
    if (!Number.isFinite(raw) || raw < 1) return;
    sumStudentRating += Math.min(5, Math.round(raw));
    ratedStudentCount++;
  });
  const avgStudentRating = ratedStudentCount > 0 ? (sumStudentRating / ratedStudentCount).toFixed(1) : null;

  const kpiRating = document.getElementById('kpi-dual-avg-rating');
  const kpiStudentCount = document.getElementById('kpi-dual-student-reviews');
  const kpiCounselorCount = document.getElementById('kpi-dual-counselor-evals');
  const kpiFollowups = document.getElementById('kpi-dual-followups');

  if (kpiRating) kpiRating.textContent = avgStudentRating === null ? '—' : `${avgStudentRating} / 5.0`;
  if (kpiStudentCount) kpiStudentCount.textContent = studentList.length;
  if (kpiCounselorCount) kpiCounselorCount.textContent = counselorList.length;
  if (kpiFollowups) {
    const followupsCount = counselorList.filter(c => (c.summaryNote || '').toLowerCase().includes('follow-up') || (c.summaryNote || '').toLowerCase().includes('recommend')).length;
    kpiFollowups.textContent = followupsCount;
  }

  const q = (searchState.dualFeedback || '').toLowerCase().trim();

  // 1. Render Student -> Counselor Table
  const tbodyStudent = document.getElementById('student-to-counselor-table-body');
  const emptyStudent = document.getElementById('dual-student-empty');
  if (tbodyStudent) {
    tbodyStudent.innerHTML = '';
    const filteredStudent = studentList.filter(item => {
      const studentName = item.session?.student ? `${item.session.student.firstName} ${item.session.student.lastName}`.toLowerCase() : '';
      const counselorName = item.counselor?.user ? `${item.counselor.user.firstName} ${item.counselor.user.lastName}`.toLowerCase() : '';
      const comments = (item.comments || '').toLowerCase();
      return !q || studentName.includes(q) || counselorName.includes(q) || comments.includes(q);
    });

    if (filteredStudent.length === 0) {
      if (emptyStudent) emptyStudent.classList.remove('hidden');
    } else {
      if (emptyStudent) emptyStudent.classList.add('hidden');
      filteredStudent.forEach(item => {
        const studentName = item.session?.student ? `${item.session.student.firstName} ${item.session.student.lastName}` : 'Student';
        const counselorName = item.counselor?.user ? `${item.counselor.user.firstName} ${item.counselor.user.lastName}`.trim() || 'Counselor' : 'Counselor';
        
        let stars = '';
        for (let i = 1; i <= 5; i++) {
          stars += i <= item.rating ? '<i class="bx bxs-star" style="color: hsl(35, 75%, 54%)"></i>' : '<i class="bx bx-star" style="color: rgba(255,255,255,0.15)"></i>';
        }

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><strong style="color: white; font-size: 13px;">${escapeHtml(studentName)}</strong></td>
          <td><span class="cell-primary">${escapeHtml(counselorName)}</span></td>
          <td><div style="display: flex; align-items: center; gap: 4px;">${stars} <span style="font-size: 11px; font-weight: 700; color: white; margin-left: 4px;">${item.rating}.0</span></div></td>
          <td><span style="font-size: 12.5px; color: #cbd5e1; line-height: 1.4;">${escapeHtml(item.comments || 'No written comment.')}</span></td>
          <td><span style="font-size: 12px; color: rgba(255,255,255,0.5);">${sessionDateCell(item)}</span></td>
          <td class="text-right">
            <button class="btn-view-details" onclick="showToast('Session review verified by clinical supervisor.', 'info')">
              <i class="bx bx-check-shield"></i> Verified
            </button>
          </td>
        `;
        tbodyStudent.appendChild(tr);
      });
    }
  }

  // 2. Render Counselor -> Student Table
  const tbodyCounselor = document.getElementById('counselor-to-student-table-body');
  const emptyCounselor = document.getElementById('dual-counselor-empty');
  if (tbodyCounselor) {
    tbodyCounselor.innerHTML = '';
    const filteredCounselor = counselorList.filter(item => {
      const studentName = item.session?.student ? `${item.session.student.firstName} ${item.session.student.lastName}`.toLowerCase() : '';
      const counselorName = item.counselor?.user ? `${item.counselor.user.firstName} ${item.counselor.user.lastName}`.toLowerCase() : '';
      const note = (item.summaryNote || '').toLowerCase();
      return !q || studentName.includes(q) || counselorName.includes(q) || note.includes(q);
    });

    if (filteredCounselor.length === 0) {
      if (emptyCounselor) emptyCounselor.classList.remove('hidden');
    } else {
      if (emptyCounselor) emptyCounselor.classList.add('hidden');
      filteredCounselor.forEach(item => {
        const studentName = item.session?.student ? `${item.session.student.firstName} ${item.session.student.lastName}` : 'Student';
        const counselorName = item.counselor?.user ? `${item.counselor.user.firstName} ${item.counselor.user.lastName}`.trim() || 'Counselor' : 'Counselor';

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><span class="cell-primary">${escapeHtml(counselorName)}</span></td>
          <td><strong style="color: white; font-size: 13px;">${escapeHtml(studentName)}</strong></td>
          <td><span class="status-chip teal"><i class='bx bxs-star'></i> ${item.rating}/5</span></td>
          <td><span style="font-size: 12.5px; color: #cbd5e1; line-height: 1.4;">${escapeHtml(item.summaryNote || 'Clinical progress notes logged.')}</span></td>
          <td><span style="font-size: 12px; color: rgba(255,255,255,0.5);">${sessionDateCell(item)}</span></td>
          <td class="text-right">
            <button class="btn-view-details" onclick="showToast('Clinical progress entry saved in student profile.', 'info')">
              <i class="bx bx-file"></i> Clinical Log
            </button>
          </td>
        `;
        tbodyCounselor.appendChild(tr);
      });
    }
  }
}

// "Session Date" is the session's start, not when the feedback was written (a review left the
// next day used to show the next day).
function sessionDateCell(item) {
  const start = item.session?.startTime;
  return start ? formatDateString(start) : 'Session date not recorded';
}

function closeInquiryModal() {
  const modal = document.getElementById('modal-inquiry');
  if (modal) modal.classList.add('hidden');
}

async function deleteInquiry(type, id) {
  if (!(await confirmDialog({
    title: 'Delete record?',
    message: `Permanently delete this ${type} inquiry record? This cannot be undone.`,
    confirmText: 'Delete',
    danger: true,
    icon: 'bx-trash'
  }))) return;

  try {
    const response = await fetch(`${BASE_URL}/contacts/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${state.token}`
      }
    });

    if (!response.ok) {
      const data = await response.json();
      throw new Error(data.error || 'Failed to delete record.');
    }

    showToast('Record deleted successfully.', 'info');
    closeInquiryModal();

    // Reload tab data
    if (type === 'university') {
      await fetchUniversityContacts();
    } else if (type === 'counselor') {
      await fetchCounselorContacts();
    } else if (type === 'general') {
      await fetchGeneralContacts();
    }
  } catch (error) {
    console.error('Delete inquiry failed:', error);
    showToast(error.message || 'Failed to delete inquiry', 'error');
  }
}

// Utility: Format Date
// Utility: Format Date
function formatDateString(dateStr) {
  if (!dateStr) return 'N/A';
  const date = new Date(dateStr);
  // Never echo the input: callers put the result into HTML unescaped.
  if (isNaN(date.getTime())) return 'Date unavailable';
  
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

// ==========================================
// TALKMINDLY MODERATION & ROOMS MANAGEMENT
// ==========================================

async function fetchTalkModerationData() {
  const [rooms, modData, talkMetrics] = await Promise.all([
    apiFetch('/talk/rooms'),
    // The flagged queue lives at /admin/talk/flagged; /talk/moderation never existed (404).
    apiFetch('/admin/talk/flagged'),
    apiFetch('/admin/talk/metrics')
  ]);

  if (talkMetrics) state.talkMetrics = talkMetrics;
  renderAdminRoomsList(rooms ? rooms : null);
  if (rooms) state.talkRooms = rooms;

  // A failed request must never look like an empty queue.
  // The log loads on its own; a failure shows inside the log table, not as a failed tab.
  loadModerationLog();
  if (!modData) {
    renderFlaggedQueueError();
    return false;
  }

  state.flaggedData = {
    notes: modData.flaggedNotes || modData.notes || [],
    replies: modData.flaggedReplies || modData.replies || [],
    // The true queue size (backend #95); the lists can be shorter. Absent on an older backend.
    totals: modData.totals && Number.isFinite(modData.totals.notes) && Number.isFinite(modData.totals.replies) ? modData.totals : null
  };
  renderFlaggedQueue();
  return true;
}

function renderFlaggedQueueError() {
  const container = document.getElementById('flagged-content-list');
  const emptyState = document.getElementById('flagged-empty-state');
  if (emptyState) emptyState.classList.add('hidden');
  // Zeros would read as real figures, so show dashes unless the metrics request worked.
  const m = state.talkMetrics;
  const setKpi = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setKpi('kpi-talk-flagged', '—');
  setKpi('kpi-talk-cost', m ? `$${m.totalCostUsd.toFixed(4)}` : '—');
  setKpi('kpi-talk-messages', m ? (m.totalNotes + m.totalReplies).toLocaleString() : '—');
  setKpi('kpi-talk-rooms', m ? m.totalRooms.toLocaleString() : '—');
  if (!container) return;
  container.innerHTML = `
    <tr>
      <td colspan="6" style="text-align: center; padding: 36px 20px;" role="alert">
        <i class="bx bx-error-circle" style="font-size: 28px; color: #f87171; display: block; margin-bottom: 8px;"></i>
        <strong style="color: white; display: block; margin-bottom: 4px;">Couldn't load the flagged queue</strong>
        <span style="color: rgba(255,255,255,0.55); font-size: 12px; display: block; margin-bottom: 12px;">Nothing is being shown as clear. Try again before relying on this screen.</span>
        <button type="button" class="btn-secondary small" onclick="loadTab('moderation', { force: true })"><i class="bx bx-refresh"></i> Retry</button>
      </td>
    </tr>`;
}

function renderAdminRoomsList(rooms) {
  const container = document.getElementById('admin-rooms-list');
  if (!container) return;

  if (rooms === null) {
    container.innerHTML = `<div style="color: #f87171; text-align: center; padding: 16px; font-size: 12px;">Couldn't load rooms.</div>`;
    return;
  }

  if (!rooms || rooms.length === 0) {
    container.innerHTML = `<div style="color: rgba(255,255,255,0.5); text-align: center; padding: 16px; font-size: 12px;">No active support channels.</div>`;
    return;
  }

  container.innerHTML = rooms.map(room => `
    <div class="glass-card" style="padding: 12px 14px; display: flex; align-items: center; justify-content: space-between; gap: 12px; background: rgba(255,255,255,0.02); border: 1px solid rgba(255,255,255,0.06); border-radius: 8px;">
      <div style="flex: 1; min-width: 0; text-align: left;">
        <div style="display: flex; align-items: center; gap: 6px;">
          <span style="display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: #10b981;"></span>
          <span style="font-weight: 700; color: white; font-size: 12.5px;">${escapeHtml(room.name)}</span>
        </div>
        <div style="font-size: 11px; color: rgba(255,255,255,0.5); margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
          ${escapeHtml(room.description || 'No description provided')}
        </div>
      </div>
      <button onclick="deleteTalkRoom(${jsArg(room.id)})" title="Delete Support Room" aria-label="${escapeHtml('Delete room ' + room.name)}" class="btn-secondary" style="padding: 5px 8px; border-radius: 6px; font-size: 11px; border: 1px solid rgba(239, 68, 68, 0.3); background: rgba(239, 68, 68, 0.1); color: #f87171; cursor: pointer; display: flex; align-items: center;">
        <i class="bx bx-trash"></i>
      </button>
    </div>
  `).join('');
}

// Broad on purpose: a false positive only moves a post up the queue, a miss could bury a crisis.
const CRISIS_LIKE_RE = /crisis|self[\s_-]?harm|suicid|harm|safety|risk|danger|kill|\bdie\b|end my life/i;
function isCrisisLike(item) {
  return item.isCrisis === true || CRISIS_LIKE_RE.test(String(item.moderationReason || ''));
}

// Triage order, the same as the server's (backend services/moderationQueue.ts): crisis, then
// flagged, then notes still up after a user report, then held (PENDING), then automatic rejections.
// Replies cannot be reported as such: a reported reply is FLAGGED, and PENDING only means held
// because the automatic review did not run.
function moderationRank(item, isNote) {
  if (isCrisisLike(item)) return 4;
  if (item.status === 'FLAGGED') return 3;
  if (isNote && item.isReported) return 2;
  if (item.status === 'PENDING') return 1;
  return 0;
}

const MOD_BADGES = {
  crisis: ['red', 'Crisis flag'],
  reported: ['amber', 'User Reported'],
  flagged: ['amber', 'Flagged'],
  pending: ['slate', 'Pending review'],
  muted: ['slate', 'Muted']
};
// One badge per post, from the same facts as moderationRank. isCrisis (from the server) counts for
// replies too; it used to be read for notes only.
function moderationBadge(item, isNote) {
  const key = isCrisisLike(item) ? 'crisis'
    : (isNote && item.isReported) ? 'reported'
    : item.status === 'FLAGGED' ? 'flagged'
    : item.status === 'PENDING' ? 'pending'
    : 'muted';
  const [tone, label] = MOD_BADGES[key];
  return `<span class="status-chip ${tone}"><span class="dot"></span> ${label}</span>`;
}

// The reason line under the badge. A user report stores its reason on the report, not on the
// post, and this list does not include reports, so a reported note without a recorded reason
// says only that a student reported it (it used to claim "Violates safety boundaries").
function moderationReasonText(item, isNote) {
  if (item.moderationReason) return item.moderationReason;
  if (isNote && item.isReported) return 'Reported by a student (reason not shown here)';
  return 'Flagged for review';
}

// "waiting 3h" for the moderation queue; empty-safe when the date is missing.
function waitingLabel(iso) {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 'new';
  const m = Math.floor(ms / 60000);
  if (m < 60) return `waiting ${Math.max(m, 1)}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `waiting ${h}h` : `waiting ${Math.floor(h / 24)}d`;
}

function renderFlaggedQueue() {
  const container = document.getElementById('flagged-content-list');
  const emptyState = document.getElementById('flagged-empty-state');
  if (!container) return;

  const { notes = [], replies = [], totals = null } = state.flaggedData || { notes: [], replies: [] };
  const talkMetrics = state.talkMetrics;

  // "Showing N of M": the server caps each list (crisis posts always included).
  const showing = document.getElementById('flagged-showing');
  if (showing) {
    const loaded = notes.length + replies.length;
    const total = totals ? totals.notes + totals.replies : loaded;
    showing.textContent = total > loaded
      ? `Showing the first ${loaded.toLocaleString()} of ${total.toLocaleString()} posts in the queue, most urgent first. More appear as these are resolved.`
      : '';
    showing.classList.toggle('hidden', !(total > loaded));
  }

  // Update KPI metric counters
  if (talkMetrics) {
    const kpiCost = document.getElementById('kpi-talk-cost');
    const kpiMsgs = document.getElementById('kpi-talk-messages');
    const kpiFlagged = document.getElementById('kpi-talk-flagged');
    const kpiRooms = document.getElementById('kpi-talk-rooms');

    if (kpiCost) kpiCost.textContent = `$${talkMetrics.totalCostUsd.toFixed(4)}`;
    if (kpiMsgs) kpiMsgs.textContent = (talkMetrics.totalNotes + talkMetrics.totalReplies).toLocaleString();
    if (kpiFlagged) kpiFlagged.textContent = (talkMetrics.flaggedNotes + talkMetrics.flaggedReplies).toLocaleString();
    if (kpiRooms) kpiRooms.textContent = talkMetrics.totalRooms.toLocaleString();
  }

  // Filter based on selected flag reason
  const filterReason = filterState.moderation.reason;

  const filterItem = (item, isNote) => {
    if (!filterReason) return true;
    if (filterReason === 'CRISIS') {
      return isCrisisLike(item);
    }
    if (filterReason === 'USER') {
      // Only notes carry a report marker; a PENDING reply was held, not reported.
      return isNote && item.isReported === true;
    }
    if (filterReason === 'PENDING') {
      return item.status === 'PENDING';
    }
    return true;
  };

  // Triage order (moderationRank): likely-crisis first (recall wins: broad match, a false alarm only
  // moves a post up); within a group the longest waiting first.
  const rank = moderationRank;
  const waited = i => { const t = new Date(i.createdAt).getTime(); return Number.isFinite(t) ? t : Infinity; };
  // Notes and replies are one queue, sorted once: a crisis reply must never sit below
  // non-crisis notes (they used to be sorted and rendered as two separate lists, notes first).
  const queue = [
    ...notes.filter(n => filterItem(n, true)).map(item => ({ item, isNote: true })),
    ...replies.filter(r => filterItem(r, false)).map(item => ({ item, isNote: false }))
  ].sort((a, b) => (rank(b.item, b.isNote) - rank(a.item, a.isNote)) || (waited(a.item) - waited(b.item) || 0));
  const totalVisible = queue.length;

  if (totalVisible === 0) {
    container.innerHTML = '';
    if (emptyState) emptyState.classList.remove('hidden');
    return;
  }

  if (emptyState) emptyState.classList.add('hidden');

  // One row per flagged note
  const noteRow = note => {
    const reasonBadge = moderationBadge(note, true);

    // Passed as JS string arguments inside onclick="...". Escaping HTML first
    // and then backslashing ' did not work: escapeHtml turns ' into &#039;,
    // which the HTML parser decodes back to ' before the JS runs, so a student's
    // note could break out of the string. JSON.stringify yields a valid JS
    // string literal; escapeHtml then makes it safe inside the attribute.
    const noteContentSafe = escapeHtml(JSON.stringify(note.content || ''));
    const nickSafe = escapeHtml(JSON.stringify(note.nickname || 'Anonymous Peer'));

    return `
      <tr>
        <td>
          <span class="status-chip teal">Note</span>
        </td>
        <td>
          <div style="font-weight: 700; color: white; font-size: 12.5px;">${escapeHtml(note.room?.name || 'General Support')}</div>
          <div style="font-size: 10px; color: rgba(255,255,255,0.5); margin-top: 2px;">${formatDateString(note.createdAt)} &middot; ${escapeHtml(waitingLabel(note.createdAt))}</div>
        </td>
        <td>
          <span style="font-size: 12px; font-weight: 600; color: #a78bfa;">${escapeHtml(note.nickname || 'Peer')}</span>
        </td>
        <td>
          <div style="font-size: 12px; color: #f1f5f9; min-width: 200px; max-width: 280px; white-space: normal; word-break: break-word; background: rgba(0,0,0,0.25); padding: 8px 10px; border-radius: 6px; border-left: 3px solid #ef4444; line-height: 1.4;">
            "${escapeHtml(note.content)}"
          </div>
        </td>
        <td>
          <div>${reasonBadge}</div>
          <div style="font-size: 10.5px; color: rgba(255,255,255,0.5); margin-top: 4px; max-width: 170px;">
            ${escapeHtml(moderationReasonText(note, true))}
          </div>
        </td>
        <td class="text-right">
          <div style="display: flex; flex-direction: column; gap: 4px; align-items: flex-end;">
            <div style="display: flex; gap: 4px;">
              <button onclick="resolveModeration('note', ${jsArg(note.id)}, 'approve', ${noteContentSafe})" class="btn-primary small" style="background: #047857; border: none; padding: 4px 8px; border-radius: 4px; font-size: 10.5px; cursor: pointer;" title="Keep visible and clear flag">
                <i class="bx bx-check"></i> Approve
              </button>
              <button onclick="resolveModeration('note', ${jsArg(note.id)}, 'reject', ${noteContentSafe})" class="btn-secondary small" style="background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.3); color: #f87171; padding: 4px 8px; border-radius: 4px; font-size: 10.5px; cursor: pointer;" title="Mute and hide from peer rooms">
                <i class="bx bx-x"></i> Reject
              </button>
            </div>
            <div style="display: flex; gap: 4px;">
              <button onclick="escalateModeration('note', ${jsArg(note.id)}, 'counselor', ${noteContentSafe}, ${nickSafe})" class="btn-secondary small" style="background: rgba(122, 91, 147, 0.2); border: 1px solid rgba(122, 91, 147, 0.4); color: #c084fc; padding: 3px 6px; border-radius: 4px; font-size: 10px; cursor: pointer;" title="Escalate to the counselor team (audited, team is emailed)">
                <i class="bx bx-user-voice"></i> Escalate: Counselor
              </button>
              <button onclick="escalateModeration('note', ${jsArg(note.id)}, 'crisis', ${noteContentSafe}, ${nickSafe})" class="btn-secondary small" style="background: rgba(220, 38, 38, 0.25); border: 1px solid rgba(220, 38, 38, 0.6); color: #fca5a5; padding: 3px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; cursor: pointer;" title="Escalate to the crisis team (audited, team is emailed)">
                <i class="bx bx-shield-quarter"></i> Escalate: Crisis
              </button>
            </div>
            <button onclick="toggleEscalationHistory(${jsArg(note.id)})" class="btn-secondary small" style="padding: 3px 6px; border-radius: 4px; font-size: 10px; cursor: pointer;" title="Show escalations recorded for this post">
              <i class="bx bx-history"></i> Escalation history
            </button>
            <div id="esc-history-${escapeHtml(note.id)}" class="hidden" style="max-width: 260px; text-align: left; font-size: 10.5px;"></div>
          </div>
        </td>
      </tr>
    `;
  };

  // One row per flagged reply
  const replyRow = reply => {
    const reasonBadge = moderationBadge(reply, false);

    // See noteContentSafe above: JS string literal first, then HTML-escape.
    const replyContentSafe = escapeHtml(JSON.stringify(reply.content || ''));
    const replyNickSafe = escapeHtml(JSON.stringify(reply.nickname || 'Anonymous Peer'));

    return `
      <tr>
        <td>
          <span class="status-chip amber">Reply</span>
        </td>
        <td>
          <div style="font-weight: 700; color: white; font-size: 12.5px;">${escapeHtml(reply.note?.room?.name || 'Peer Chat')}</div>
          <div style="font-size: 10px; color: rgba(255,255,255,0.5); margin-top: 2px;">${escapeHtml(waitingLabel(reply.createdAt))}</div>
          <div style="font-size: 10px; color: rgba(255,255,255,0.5); max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px;">
            Parent: "${escapeHtml(reply.note?.content || '')}"
          </div>
        </td>
        <td>
          <span style="font-size: 12px; font-weight: 600; color: #a78bfa;">${escapeHtml(reply.nickname || 'Peer')}</span>
        </td>
        <td>
          <div style="font-size: 12px; color: #f1f5f9; min-width: 200px; max-width: 280px; white-space: normal; word-break: break-word; background: rgba(0,0,0,0.25); padding: 8px 10px; border-radius: 6px; border-left: 3px solid #fb923c; line-height: 1.4;">
            "${escapeHtml(reply.content)}"
          </div>
        </td>
        <td>
          <div>${reasonBadge}</div>
          <div style="font-size: 10.5px; color: rgba(255,255,255,0.5); margin-top: 4px; max-width: 170px;">
            ${escapeHtml(moderationReasonText(reply, false))}
          </div>
        </td>
        <td class="text-right">
          <div style="display: flex; flex-direction: column; gap: 4px; align-items: flex-end;">
            <div style="display: flex; gap: 4px;">
              <button onclick="resolveModeration('reply', ${jsArg(reply.id)}, 'approve', ${replyContentSafe})" class="btn-primary small" style="background: #047857; border: none; padding: 4px 8px; border-radius: 4px; font-size: 10.5px; cursor: pointer;" title="Keep visible and clear flag">
                <i class="bx bx-check"></i> Approve
              </button>
              <button onclick="resolveModeration('reply', ${jsArg(reply.id)}, 'reject', ${replyContentSafe})" class="btn-secondary small" style="background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.3); color: #f87171; padding: 4px 8px; border-radius: 4px; font-size: 10.5px; cursor: pointer;" title="Mute and hide from peer rooms">
                <i class="bx bx-x"></i> Reject
              </button>
            </div>
            <div style="display: flex; gap: 4px;">
              <button onclick="escalateModeration('reply', ${jsArg(reply.id)}, 'counselor', ${replyContentSafe}, ${replyNickSafe})" class="btn-secondary small" style="background: rgba(122, 91, 147, 0.2); border: 1px solid rgba(122, 91, 147, 0.4); color: #c084fc; padding: 3px 6px; border-radius: 4px; font-size: 10px; cursor: pointer;" title="Escalate to the counselor team (audited, team is emailed)">
                <i class="bx bx-user-voice"></i> Escalate: Counselor
              </button>
              <button onclick="escalateModeration('reply', ${jsArg(reply.id)}, 'crisis', ${replyContentSafe}, ${replyNickSafe})" class="btn-secondary small" style="background: rgba(220, 38, 38, 0.25); border: 1px solid rgba(220, 38, 38, 0.6); color: #fca5a5; padding: 3px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; cursor: pointer;" title="Escalate to the crisis team (audited, team is emailed)">
                <i class="bx bx-shield-quarter"></i> Escalate: Crisis
              </button>
            </div>
            <button onclick="toggleEscalationHistory(${jsArg(reply.id)})" class="btn-secondary small" style="padding: 3px 6px; border-radius: 4px; font-size: 10px; cursor: pointer;" title="Show escalations recorded for this post">
              <i class="bx bx-history"></i> Escalation history
            </button>
            <div id="esc-history-${escapeHtml(reply.id)}" class="hidden" style="max-width: 260px; text-align: left; font-size: 10.5px;"></div>
          </div>
        </td>
      </tr>
    `;
  };

  const html = queue.map(q => (q.isNote ? noteRow(q.item) : replyRow(q.item))).join('');
  container.innerHTML = html;
}

// Moderation Action: Approve / Reject Content
const OUTREACH_NOTE_MIN = 10;
const OUTREACH_NOTE_MAX = 1000;

// Approving a post flagged for crisis needs a note of the outreach done. Resolves to the
// trimmed note, or null if the admin cancelled. `draft` and `error` re-open the prompt
// with what was typed and why the last attempt failed.
function askOutreachNote(authorNick, { draft = '', error = '' } = {}) {
  return promptDialog({
    title: `Approve crisis-flagged post from "${authorNick || 'Anonymous Peer'}"`,
    message: error
      ? `Not approved: ${error} Your note is kept below.`
      : 'This post was flagged for crisis language. Before it goes back on the wall, record what outreach was done. The note is stored in the audit log.',
    confirmText: 'Approve with note',
    icon: 'bx-error-alt',
    input: {
      label: 'What outreach was done?',
      placeholder: 'For example: counselor team contacted the student by email on Dec 10.',
      required: true,
      multiline: true,
      minLength: OUTREACH_NOTE_MIN,
      maxLength: OUTREACH_NOTE_MAX,
      value: draft,
      errorText: `Write at least ${OUTREACH_NOTE_MIN} characters about the outreach.`
    }
  });
}

const resolvingItems = new Set();
window.resolveModeration = async function(type, itemId, action, contentExcerpt = '') {
  // One resolution per item at a time: a second click cannot open another dialog or send a duplicate.
  if (resolvingItems.has(itemId)) return;
  resolvingItems.add(itemId);
  try {
    const list = (state.flaggedData && (type === 'note' ? state.flaggedData.notes : state.flaggedData.replies)) || [];
    const item = list.find(i => i.id === itemId) || {};
    const approving = String(action).toLowerCase() === 'approve';

    let outreachNote = null;
    let lastError = '';
    if (approving && isCrisisLike(item)) {
      outreachNote = await askOutreachNote(item.nickname);
      if (outreachNote === null) return; // cancelled
    }

    for (;;) {
      let res = null;
      let failure = null;
      try {
        const body = { action: String(action).toUpperCase() };
        if (outreachNote) body.outreachNote = outreachNote;
        res = await apiRequest(`/admin/talk/flagged/${encodeURIComponent(type)}/${encodeURIComponent(itemId)}/resolve`, { method: 'POST', body: JSON.stringify(body) });
      } catch (err) {
        console.error('Resolve moderation error:', err);
        failure = err;
      }
      if (res && res.success) {
        // The server records resolutions in the shared log. Only an older backend
        // (no shared log) still needs the browser copy.
        if (isLocalSharedMode()) {
          const auditEntry = {
            id: 'aud_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
            itemType: type.toUpperCase(),
            contentExcerpt: (contentExcerpt || 'Flagged peer contribution').slice(0, 80) + '...',
            action: action === 'approve' ? 'Approved (Restored)' : 'Rejected (Muted)',
            note: action === 'approve' ? 'Content verified safe by moderator.' : 'Content violates community support standards.',
            resolvedAt: new Date().toISOString()
          };
          state.moderationAuditLog.unshift(auditEntry);
          if (state.moderationAuditLog.length > 50) state.moderationAuditLog.pop();
          writeLocalJSON(LEGACY_SHARED_KEYS.moderationAuditLog, state.moderationAuditLog);
        }

        showToast(`Flag resolved: Content ${action === 'approve' ? 'approved' : 'rejected'}.`, 'success');
        // Drop the row now so the next item is in reach; the refetch below confirms it.
        if (state.flaggedData) {
          const key = type === 'note' ? 'notes' : 'replies';
          state.flaggedData[key] = (state.flaggedData[key] || []).filter(i => i.id !== itemId);
          renderFlaggedQueue();
        }
        fetchTalkModerationData();
        return;
      }

      const message = failure
        ? ((failure.status === 409 || failure.code === 'AUTHOR_DELETED')
          ? 'The author deleted this post, so it cannot be approved. Reject it to clear it from the queue.'
          : (failure.message || 'unknown error'))
        : 'The server did not confirm the change.';
      if (failure && (failure.status === 409 || failure.code === 'AUTHOR_DELETED')) {
        showToast(message, 'error', 8000);
        fetchTalkModerationData();
        return;
      }
      // Anything else that is not a success: if a note is involved (typed, or the server asks for one),
      // keep it and re-open the prompt with the error. Otherwise just report.
      const wantsNote = Boolean(outreachNote) || (failure && failure.code === 'OUTREACH_NOTE_REQUIRED');
      if (!approving || !wantsNote) {
        showToast(failure ? `Error updating moderation status: ${message}` : 'Failed to resolve moderation item.', 'error');
        return;
      }
      lastError = failure && failure.code === 'OUTREACH_NOTE_REQUIRED' && !outreachNote ? '' : message;
      outreachNote = await askOutreachNote(item.nickname, { draft: outreachNote || '', error: lastError });
      if (outreachNote === null) {
        if (lastError) showToast(`Not approved: ${lastError}`, 'error', 8000);
        return;
      }
    }
  } finally {
    resolvingItems.delete(itemId);
  }
};

// Moderation Escalation: Counselor Referral or Crisis Team.
// Posts to the backend, which writes an audit row and emails the team.
window.escalateModeration = async function(type, itemId, level, contentExcerpt = '', authorNick = '') {
  const isCrisis = level === 'crisis';
  const note = await promptDialog({
    title: isCrisis ? `Escalate to the crisis team: "${authorNick}"` : `Escalate to the counselor team: "${authorNick}"`,
    message: 'The team is emailed the post ID and your note, not the post text. An audit entry is recorded under your name.',
    confirmText: isCrisis ? 'Escalate: Crisis' : 'Escalate: Counselor',
    danger: isCrisis,
    icon: isCrisis ? 'bx-error-alt' : 'bx-user-voice',
    input: { label: 'Note for the team (optional, up to 1000 characters)', placeholder: 'What should the team know?', required: false, multiline: true, maxLength: 1000 }
  });
  if (note === null) return; // Dialog dismissed

  const body = { kind: isCrisis ? 'crisis' : 'counselor' };
  if (note) body.note = note.slice(0, 1000);

  try {
    await apiRequest(`/admin/talk/${encodeURIComponent(itemId)}/escalate`, { method: 'POST', body: JSON.stringify(body) });
  } catch (err) {
    const msg = String(err && err.message || '');
    if (err.status === 403) showToast('You do not have permission to escalate posts.', 'error');
    else if (err.status === 404) showToast('This post no longer exists, so it could not be escalated.', 'error');
    else if (err.status === 429) showToast('Too many escalations. Wait a few minutes and try again.', 'warning', 6000);
    else showToast(`Escalation failed: ${msg || 'unknown error'}. Nothing was sent.`, 'error', 6000);
    return;
  }

  showToast('Escalated \u2014 the team has been emailed', 'success', 5000);
  const box = document.getElementById(`esc-history-${itemId}`);
  if (box) loadEscalationHistory(itemId, true);
  loadModerationLog(); // the server appended an ESCALATE_* entry
};

// Escalation history for one post, from the audit log. Everything is escaped.
async function loadEscalationHistory(itemId, forceOpen = false) {
  const box = document.getElementById(`esc-history-${itemId}`);
  if (!box) return;
  if (forceOpen) box.classList.remove('hidden');
  box.innerHTML = '<span style="color: rgba(255,255,255,0.5);">Loading...</span>';
  try {
    const res = await apiRequest(`/admin/talk/${encodeURIComponent(itemId)}/escalations`);
    const rows = Array.isArray(res?.escalations) ? res.escalations : [];
    if (rows.length === 0) {
      box.innerHTML = '<span style="color: rgba(255,255,255,0.5);">No escalations recorded for this post.</span>';
      return;
    }
    box.innerHTML = rows.map(r => {
      const kind = r.kind === 'crisis' ? 'Crisis' : r.kind === 'counselor' ? 'Counselor' : r.kind === 'auto' ? 'Automatic crisis flag' : 'Escalation';
      const when = r.createdAt ? `${formatDateString(r.createdAt)} ${new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
      return `<div style="border-top: 1px solid rgba(255,255,255,0.08); padding: 5px 0; word-break: break-word;">
        <strong style="color: white;">${escapeHtml(kind)}</strong>
        <span style="color: rgba(255,255,255,0.5);"> ${escapeHtml(when)} · ${escapeHtml(r.actorName || 'System')}</span>
        ${r.note ? `<div style="color: #cbd5e1; margin-top: 2px;">${escapeHtml(r.note)}</div>` : ''}
      </div>`;
    }).join('');
  } catch (err) {
    const msg = String(err && err.message || '');
    box.innerHTML = `<span style="color: #f87171;">${escapeHtml(err.status === 403 ? 'You do not have permission to view escalations.' : 'Could not load escalation history.')}</span>`;
  }
}

window.toggleEscalationHistory = function(itemId) {
  const box = document.getElementById(`esc-history-${itemId}`);
  if (!box) return;
  if (box.classList.contains('hidden')) loadEscalationHistory(itemId, true);
  else box.classList.add('hidden');
};

const MODERATION_BADGE_STYLES = {
  APPROVE: 'background: rgba(16, 185, 129, 0.15); color: #10b981; font-weight: 700;',
  REJECT: 'background: rgba(239, 68, 68, 0.15); color: #f87171; font-weight: 700;',
  DELETE: 'background: rgba(239, 68, 68, 0.15); color: #f87171; font-weight: 700;',
  ESCALATE_COUNSELOR: 'background: rgba(122, 91, 147, 0.2); color: #c084fc; font-weight: 700;',
  ESCALATE_CRISIS: 'background: rgba(220, 38, 38, 0.3); color: #fca5a5; font-weight: 700; border: 1px solid rgba(220,38,38,0.6);'
};
const MODERATION_BADGE_ICONS = { ESCALATE_COUNSELOR: 'bx-user-voice', ESCALATE_CRISIS: 'bx-shield-quarter' };

function moderationActionBadge(action, label) {
  const style = MODERATION_BADGE_STYLES[action] || MODERATION_BADGE_STYLES.ESCALATE_CRISIS;
  const icon = MODERATION_BADGE_ICONS[action];
  return `<span class="badge-role" style="${style}">${icon ? `<i class='bx ${icon}'></i> ` : ''}${escapeHtml(label)}</span>`;
}

// Old browser-log labels ("Approved (Restored)") to the server's action names.
function legacyModerationAction(label) {
  const l = String(label || '');
  if (l.includes('Approved')) return 'APPROVE';
  if (l.includes('Rejected')) return 'REJECT';
  if (l.includes('Deleted')) return 'DELETE';
  if (l.includes('Counselor')) return 'ESCALATE_COUNSELOR';
  return 'ESCALATE_CRISIS';
}

function moderationLogMessageRow(text, color = 'rgba(255,255,255,0.4)') {
  return `<tr><td colspan="5" class="text-center py-20 text-secondary" style="padding: 24px; font-size: 12px; color: ${color};">${escapeHtml(text)}</td></tr>`;
}

function renderModerationLoadMore() {
  const more = document.getElementById('moderation-audit-log-more');
  if (!more) return;
  const log = shared.modLog;
  const show = !isLocalSharedMode() && log.loaded && Boolean(log.nextBefore);
  more.classList.toggle('hidden', !show);
  const btn = more.querySelector('button');
  if (btn) {
    btn.disabled = log.loading;
    btn.textContent = log.loading ? 'Loading...' : 'Show older entries';
  }
}

// Render Moderation Audit History Log (every value escaped)
function renderModerationAuditLog() {
  const tbody = document.getElementById('moderation-audit-log-body');
  if (!tbody) return;
  renderModerationLoadMore();

  if (isLocalSharedMode()) {
    const logs = state.moderationAuditLog || [];
    if (logs.length === 0) {
      tbody.innerHTML = moderationLogMessageRow('No moderation interventions recorded in this browser.');
      return;
    }
    tbody.innerHTML = logs.map(log => `
      <tr>
        <td><strong style="color: white; font-size: 11px;">${escapeHtml(log.itemType)}</strong></td>
        <td><span style="color: #cbd5e1; font-size: 12px;">${escapeHtml(log.contentExcerpt)}</span></td>
        <td>${moderationActionBadge(legacyModerationAction(log.action), log.action)}</td>
        <td><span style="color: rgba(255,255,255,0.6); font-size: 11.5px;">${escapeHtml(log.note)}</span></td>
        <td><span style="color: rgba(255,255,255,0.5); font-size: 11px;">This browser<br>${escapeHtml(formatDateTime(log.resolvedAt))}</span></td>
      </tr>
    `).join('');
    return;
  }

  const log = shared.modLog;
  if (!log.loaded) {
    tbody.innerHTML = log.failed
      ? moderationLogMessageRow("Couldn't load the moderation log. Use Refresh to try again.", '#f87171')
      : moderationLogMessageRow('Loading moderation log...');
    return;
  }
  if (log.entries.length === 0) {
    tbody.innerHTML = moderationLogMessageRow('No moderation actions recorded yet.');
    return;
  }
  tbody.innerHTML = log.entries.map(e => {
    const label = MODERATION_ACTION_LABELS[e.action] || String(e.action || 'Unknown');
    const item = e.itemId
      ? `<code style="color: #cbd5e1; font-size: 11px; word-break: break-all;">${escapeHtml(e.itemId)}</code>`
      : `<span style="color: rgba(255,255,255,0.45); font-size: 11.5px;">${e.source === 'IMPORT' ? 'Imported from an admin browser' : 'Not recorded'}</span>`;
    const who = e.source === 'IMPORT' && !e.actor ? 'Imported' : describeActor(e.actor, 'Unknown admin');
    return `
      <tr>
        <td><strong style="color: white; font-size: 11px;">${escapeHtml(e.itemType)}</strong></td>
        <td>${item}</td>
        <td>${moderationActionBadge(e.action, label)}</td>
        <td>${e.hasNote === true
          ? `<span style="color: rgba(255,255,255,0.7); font-size: 11.5px;" title="The note text is kept in the escalation history, not in this log"><i class='bx bx-note'></i> Note recorded</span>`
          : '<span style="color: rgba(255,255,255,0.3); font-size: 11.5px;">\u2014</span>'}</td>
        <td><span style="color: rgba(255,255,255,0.75); font-size: 11.5px;">${escapeHtml(who)}</span><br><span style="color: rgba(255,255,255,0.5); font-size: 11px;">${escapeHtml(formatDateTime(e.createdAt))}</span></td>
      </tr>
    `;
  }).join('');
}

// Clear the browser copy of the log. Only offered on an older backend; the
// shared server log is append-only and cannot be cleared.
window.clearLocalAuditLog = async function() {
  if (!isLocalSharedMode()) return;
  if (await confirmDialog({ title: 'Clear this log?', message: 'This deletes the moderation history stored in this browser. It cannot be undone and is not kept anywhere else. Escalations are still recorded on the server.', confirmText: 'Clear log', danger: true, icon: 'bx-eraser' })) {
    state.moderationAuditLog = [];
    try { localStorage.removeItem(LEGACY_SHARED_KEYS.moderationAuditLog); } catch { /* blocked */ }
    renderModerationAuditLog();
    showToast('Moderation audit log reset.', 'info');
  }
};

// Create a new TalkRoom
async function createTalkRoom() {
  const nameInput = document.getElementById('new-room-name');
  const descInput = document.getElementById('new-room-desc');
  const formContainer = document.getElementById('create-room-form-container');

  const name = nameInput?.value?.trim();
  const description = descInput?.value?.trim();

  if (!name) {
    showToast('Please enter a room name.', 'warning');
    return;
  }

  try {
    const res = await apiAction('/talk/rooms', 'POST', { name, description });
    if (res && (res.success || res.room)) {
      showToast(`TalkRoom "${name}" created successfully!`, 'success');
      if (nameInput) nameInput.value = '';
      if (descInput) descInput.value = '';
      if (formContainer) formContainer.classList.add('hidden');
      fetchTalkModerationData();
    } else {
      showToast(res?.error?.message || 'Failed to create TalkRoom.', 'error');
    }
  } catch (err) {
    console.error('Create room error:', err);
    showToast('Error creating room.', 'error');
  }
}

// Delete a TalkRoom
window.deleteTalkRoom = async function(roomId) {
  if (await confirmDialog({ title: 'Delete TalkRoom?', message: 'Permanently delete this TalkRoom? All associated messages will be removed.', confirmText: 'Delete Room', danger: true, icon: 'bx-trash' })) {
    try {
      const res = await apiAction(`/talk/rooms/${encodeURIComponent(roomId)}`, 'DELETE');
      if (res && res.success) {
        showToast('TalkRoom deleted.', 'info');
        fetchTalkModerationData();
      } else {
        showToast(res?.error?.message || 'Failed to delete TalkRoom.', 'error');
      }
    } catch (err) {
      console.error('Delete room error:', err);
      showToast('Error deleting room.', 'error');
    }
  }
};

// A counselor's areas of expertise (C-24), as labels in the order the API gives.
// The API sends `expertise: [{key, label}]` from the fixed list; an older backend
// only sends `specializations` (strings), which is the fallback.
function counselorExpertiseLabels(c) {
  if (!c) return [];
  if (Array.isArray(c.expertise)) {
    return c.expertise.map(e => (e && typeof e.label === 'string' ? e.label.trim() : '')).filter(Boolean);
  }
  if (Array.isArray(c.specializations)) {
    return c.specializations.filter(s => typeof s === 'string').map(s => s.trim()).filter(Boolean);
  }
  return [];
}

// The labels as chips. Every label is escaped: it comes from the server.
function expertiseChipsHtml(labels) {
  if (!labels.length) return '';
  return `<div class="expertise-chips">${labels.map(l => `<span class="expertise-chip">${escapeHtml(l)}</span>`).join('')}</div>`;
}

// ---------------------------------------------------------------------------
// Static modals in index.html (.modal-wrapper, not the app dialogs built by
// showAppDialog, which manage themselves). Each one gets role="dialog" and a
// label; on open, focus moves into it (unless the opener already put it there);
// Tab stays inside the topmost one; Escape closes it through its own close or
// cancel button, so each modal's close handler still runs; on close, focus
// returns to the element that opened it.
// ---------------------------------------------------------------------------
const MODAL_FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const modalOpeners = new WeakMap();

function isOpenModal(el) {
  return !el.classList.contains('hidden') && el.isConnected;
}

function topmostStaticModal() {
  const open = Array.from(document.querySelectorAll('.modal-wrapper[data-static-modal]')).filter(isOpenModal);
  if (open.length === 0) return null;
  const z = (el) => parseInt(getComputedStyle(el).zIndex, 10) || 0;
  // Highest z-index wins; on a tie the later one in the document is on top.
  return open.reduce((top, el) => (z(el) >= z(top) ? el : top));
}

function visibleFocusables(root) {
  return Array.from(root.querySelectorAll(MODAL_FOCUSABLE)).filter((el) => el.getClientRects().length > 0 && !el.closest('.hidden'));
}

function setupStaticModals() {
  const wrappers = Array.from(document.querySelectorAll('.modal-wrapper')).filter((w) => !w.classList.contains('app-dialog') || w.id === 'modal-custom-alert');
  wrappers.forEach((w) => {
    w.setAttribute('data-static-modal', '');
    if (!w.hasAttribute('role')) w.setAttribute('role', 'dialog');
    w.setAttribute('aria-modal', 'true');
    if (!w.hasAttribute('aria-labelledby')) {
      const heading = w.querySelector('h2, h3');
      if (heading) {
        if (!heading.id) heading.id = `${w.id}-heading`;
        w.setAttribute('aria-labelledby', heading.id);
      }
    }
    let wasOpen = isOpenModal(w);
    new MutationObserver(() => {
      const nowOpen = isOpenModal(w);
      if (nowOpen === wasOpen) return;
      wasOpen = nowOpen;
      if (nowOpen) {
        const opener = document.activeElement;
        if (opener && opener !== document.body && !w.contains(opener)) modalOpeners.set(w, opener);
        // After the opener has filled the modal and maybe focused a field itself.
        requestAnimationFrame(() => {
          if (!isOpenModal(w) || w.contains(document.activeElement)) return;
          const target = w.querySelector('[autofocus]') || w.querySelector('.btn-close-modal') || visibleFocusables(w)[0];
          if (target) target.focus();
        });
      } else {
        const opener = modalOpeners.get(w);
        modalOpeners.delete(w);
        const active = document.activeElement;
        if (opener && opener.isConnected && (!active || active === document.body || w.contains(active))) {
          opener.focus();
        }
      }
    }).observe(w, { attributes: true, attributeFilter: ['class'] });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key !== 'Tab') return;
    // An app dialog (confirmDialog etc.) on top handles its own keys.
    if (Array.from(document.querySelectorAll('.modal-wrapper.app-dialog:not([data-static-modal])')).some(isOpenModal)) return;
    const modal = topmostStaticModal();
    if (!modal) return;
    if (e.key === 'Escape') {
      const closer = modal.querySelector('.btn-close-modal, [data-modal-cancel]');
      if (closer) {
        e.preventDefault();
        closer.click();
      }
      return;
    }
    const items = visibleFocusables(modal);
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    if (!modal.contains(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
}

/** A value passed as a JS string argument inside an inline onclick="..." attribute. */
function jsArg(v) {
  return escapeHtml(JSON.stringify(v === null || v === undefined ? '' : String(v)));
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Counselor Management & Provisioning APIs
async function fetchAdminCounselors() {
  const tableBody = document.getElementById('counselors-table-body');
  if (!tableBody) return;

  const res = await apiGet('/v1/admin/counselors?limit=100');
  if (!res || !res.success) return false;

  const counselors = res.data || [];
  state.counselors = counselors;

  // Update active staff KPI count
  updateCounselorAppKpis();

  if (counselors.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="6" class="text-center py-20 text-secondary" style="padding: 32px; color: rgba(255,255,255,0.5);">No counselors provisioned yet. Click "Invite New Counselor" to begin.</td></tr>`;
    return;
  }

  tableBody.innerHTML = counselors.map(c => {
    const initials = `${c.user?.firstName?.[0] || ''}${c.user?.lastName?.[0] || ''}`.toUpperCase() || 'C';
    const statusClass = c.status === 'ACTIVE' ? 'verified' : c.status === 'UNDER_REVIEW' ? 'pending' : 'risk-tier-critical';

    return `
      <tr>
        <td>
          <div style="display: flex; align-items: center; gap: 10px;">
            ${avatarHtml(c.avatarUrl, initials)}
            <div>
              <div style="font-weight: 700; font-size: 13.5px; color: white;">${escapeHtml(c.user?.firstName)} ${escapeHtml(c.user?.lastName)}</div>
              <div style="font-size: 11px; color: hsl(var(--text-secondary)); margin-top: 1px;">${escapeHtml(c.user?.email)}</div>
            </div>
          </div>
        </td>
        <td><span class="badge-credentials" style="font-size: 11px; padding: 3px 8px;">${escapeHtml(c.credentials || 'General Counseling')}</span></td>
        <td><span style="font-size: 12px; font-weight: 600; color: hsl(var(--text-secondary));"><i class="bx bx-globe" style="margin-right: 4px;"></i>${escapeHtml(c.user?.timezone || 'UTC')}</span></td>
        <td>
          <span class="status-chip ${c.status === 'ACTIVE' ? 'green' : 'amber'}"><span class="dot"></span> ${c.status}</span>
        </td>
        <td>
          <strong style="color: white; font-size: 13px;">${c._count?.sessions || 0}</strong>
          <span style="font-size: 11px; color: hsl(var(--text-secondary));">sessions</span>
        </td>
        <td class="text-right">
          <div style="display: inline-flex; gap: 6px; align-items: center;">
          <button class="btn-secondary small" onclick="toggleCounselorStatus(${jsArg(c.id)}, '${c.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'}')" style="padding: 6px 10px; font-size: 11px;">
            <i class="bx ${c.status === 'ACTIVE' ? 'bx-block' : 'bx-check-circle'}"></i>
            <span>${c.status === 'ACTIVE' ? 'Suspend' : (c.status === 'UNDER_REVIEW' ? 'Approve' : 'Activate')}</span>
          </button>
          <button class="btn-secondary small" onclick="removeCounselorFromDirectory(${jsArg(c.id)})" title="Remove from Counselor Directory" aria-label="Remove ${escapeHtml(c.user?.email || 'counselor')} from Counselor Directory" style="padding: 6px 10px; font-size: 11px; color: #f87171; border-color: rgba(239,68,68,0.3); background: rgba(239,68,68,0.08);">
            <i class="bx bx-trash"></i>
          </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.toggleCounselorStatus = async function(id, newStatus) {
  // Activating makes a counselor bookable by students; suspending hides them.
  // Both are consequential, so confirm with the counselor's name first.
  const counselor = (state.counselors || []).find(c => c.id === id);
  const name = counselor ? formatCounselorDisplayName(counselor.user, counselor.credentials) : 'this counselor';
  const question = newStatus === 'ACTIVE'
    ? `${counselor?.status === 'UNDER_REVIEW' ? 'Approve' : 'Activate'} ${name}? They will become visible and bookable by students. Make sure their credentials have been verified.`
    : `Suspend ${name}? They will no longer be bookable by students.`;
  if (!(await confirmDialog({
    title: newStatus === 'ACTIVE' ? `${counselor?.status === 'UNDER_REVIEW' ? 'Approve' : 'Activate'} counselor?` : 'Suspend counselor?',
    message: question,
    confirmText: newStatus === 'ACTIVE' ? (counselor?.status === 'UNDER_REVIEW' ? 'Approve' : 'Activate') : 'Suspend',
    details: counselor && newStatus === 'ACTIVE' ? counselorVettingDetails(counselor) : null,
    danger: newStatus !== 'ACTIVE',
    icon: newStatus === 'ACTIVE' ? 'bx-check-shield' : 'bx-block'
  }))) return;

  try {
    const res = await apiRequest(`/v1/admin/counselors/${encodeURIComponent(id)}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status: newStatus })
    });
    if (!res || !res.success) throw new Error('Failed to update counselor status.');
    showToast(`Counselor status updated to ${newStatus}.`, 'success');
    fetchAdminCounselors();
  } catch (err) {
    console.error('Counselor status update failed:', err);
    showToast(err.message || 'Failed to update counselor status.', 'error');
  }
};

window.removeCounselorFromDirectory = async function(id) {
  const counselor = (state.counselors || []).find(c => c.id === id);
  const email = counselor?.user?.email || 'this counselor';
  const ok = await confirmDialog({
    title: 'Remove counselor?',
    message: `Remove ${email} from the Counselor Directory? They can no longer sign in, their upcoming sessions are cancelled and those students are emailed. Past session history is kept without their name. You can invite this email again later.`,
    confirmText: 'Remove',
    danger: true,
    icon: 'bx-trash'
  });
  if (!ok) return;
  try {
    const res = await apiRequest(`/v1/admin/counselors/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast(res?.data?.message || 'Counselor removed.', 'success', 5000);
  } catch (err) {
    showToast(err.status === 404 ? 'Already removed. The list has been refreshed.' : (err.message || 'Could not remove this counselor.'), err.status === 404 ? 'info' : 'error', 6000);
  }
  fetchAdminCounselors();
};

// Toggle Invite Counselor Card Form
document.addEventListener('DOMContentLoaded', () => {
  const btnOpen = document.getElementById('btn-open-invite-counselor');
  const btnCancel = document.getElementById('btn-cancel-invite-counselor');
  const inviteCard = document.getElementById('invite-counselor-card');
  const inviteForm = document.getElementById('invite-counselor-form');

  if (btnOpen && inviteCard) {
    btnOpen.addEventListener('click', () => inviteCard.classList.remove('hidden'));
  }
  if (btnCancel && inviteCard) {
    btnCancel.addEventListener('click', () => inviteCard.classList.add('hidden'));
  }
  if (inviteForm) {
    inviteForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const firstName = document.getElementById('invite-first-name').value;
      const lastName = document.getElementById('invite-last-name').value;
      const email = document.getElementById('invite-email').value;

      showToast('Sending counselor invitation email...', 'info');
      const res = await apiAction('/v1/admin/counselors/invite', 'POST', { firstName, lastName, email });
      if (res && res.success) {
        showInviteResult("Counselor Invitation Sent", `Invitation created for ${firstName} ${lastName} (${email}).`, res.data);
        inviteForm.reset();
        if (inviteCard) inviteCard.classList.add("hidden");
        refreshCounselorLists();
      } else {
        showToast(res?.error?.message || 'Failed to send invitation', 'error');
      }
    });
  }
});



// Dual Feedback Analytics API
async function fetchAdminDualFeedback() {
  const studentList = document.getElementById('student-to-counselor-feedback-list');
  const counselorList = document.getElementById('counselor-to-student-feedback-list');

  const res = await apiGet('/v1/admin/feedback');
  if (!res || !res.success) return;

  const { studentToCounselor, counselorToStudent } = res.data;

  if (studentList) {
    studentList.innerHTML = studentToCounselor.length === 0
      ? `<p class="text-secondary" style="font-size: 12px;">No student feedback submitted yet.</p>`
      : studentToCounselor.map(sf => `
          <div style="background: hsl(var(--card-glass) / 0.4); border: 1px solid hsl(var(--border-glass)); border-left: 3px solid hsl(var(--color-green)); padding: 14px; border-radius: 12px; margin-bottom: 12px;">
            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12.5px; font-weight: 700; color: white;">
              <span>To: ${escapeHtml(sf.counselor?.user?.firstName)} ${escapeHtml(sf.counselor?.user?.lastName)}</span>
              <span style="color: hsl(var(--color-amber)); font-size: 14px;">${'★'.repeat(sf.rating)}${'☆'.repeat(5 - sf.rating)}</span>
            </div>
            <p style="font-size: 12px; color: hsl(var(--text-secondary)); margin: 8px 0 0 0; line-height: 1.4;">"${escapeHtml(sf.comments || 'No comment provided')}"</p>
          </div>
        `).join('');
  }

  if (counselorList) {
    counselorList.innerHTML = counselorToStudent.length === 0
      ? `<p class="text-secondary" style="font-size: 12px;">No counselor evaluations submitted yet.</p>`
      : counselorToStudent.map(cf => `
          <div style="background: hsl(var(--card-glass) / 0.4); border: 1px solid hsl(var(--border-glass)); border-left: 3px solid hsl(var(--primary-plum)); padding: 14px; border-radius: 12px; margin-bottom: 12px;">
            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12.5px; font-weight: 700; color: white;">
              <span>Student: ${escapeHtml(cf.session?.student?.firstName)} ${escapeHtml(cf.session?.student?.lastName)}</span>
              <span style="color: hsl(var(--primary-plum)); font-weight: 800; font-size: 12px;">Rating: ${cf.rating}/5</span>
            </div>
            <p style="font-size: 12px; color: hsl(var(--text-secondary)); margin: 8px 0 0 0; line-height: 1.4;">Summary: ${escapeHtml(cf.summaryNote || 'No summary note')}</p>
          </div>
        `).join('');
  }
}

// ── CUSTOM UI ALERT MODAL SYSTEM ─────────────────────────
function showCustomAlert(title, message, setupUrl = null) {
  const modal = document.getElementById('modal-custom-alert');
  const titleEl = document.getElementById('custom-alert-title');
  const msgEl = document.getElementById('custom-alert-message');
  const linkBox = document.getElementById('custom-alert-link-container');
  const linkInput = document.getElementById('custom-alert-link-input');
  const btnCopy = document.getElementById('btn-copy-alert-link');

  if (!modal || !titleEl || !msgEl) {
    showToast(`${title}: ${message}`, 'info');
    return;
  }

  titleEl.textContent = title;
  msgEl.textContent = message;
  const iconEl = document.getElementById('custom-alert-icon');
  if (iconEl) {
    const warn = /could not|failed|not be sent/i.test(message);
    iconEl.className = `app-dialog-icon ${warn ? 'danger' : ''}`;
    iconEl.innerHTML = `<i class="bx ${warn ? 'bx-error' : 'bx-check-circle'}"></i>`;
  }

  if (setupUrl) {
    linkBox.classList.remove('hidden');
    linkInput.value = setupUrl;
    btnCopy.onclick = () => {
      navigator.clipboard.writeText(setupUrl);
      showToast('Registration link copied to clipboard!', 'info');
    };
  } else {
    linkBox.classList.add('hidden');
  }

  modal.classList.remove('hidden');
  document.getElementById('btn-custom-alert-ok')?.focus();
}

function closeCustomAlertModal() {
  const modal = document.getElementById('modal-custom-alert');
  if (modal) modal.classList.add('hidden');
}

// Counselor Applications rows come from two sources (see backend
// services/counselorPipeline.ts): public onboarding applications
// (source 'application', actions under /contacts/counselor/:id) and direct
// admin invitations (source 'invitation', actions under
// /v1/admin/counselors/invitations/:id). Both stay here until the counselor
// activates their account, then they appear only in the Counselor Directory.
function findCounselorPipelineItem(id) {
  return (state.counselorContacts || []).find(c => c.id === id);
}

function refreshCounselorLists() {
  fetchCounselorContacts();
  fetchAdminCounselors();
}

function reopenCounselorDetails(id) {
  const modal = document.getElementById('modal-inquiry');
  if (modal && !modal.classList.contains('hidden') && findCounselorPipelineItem(id)) {
    openInquiryDetails('counselor', id);
  }
}

window.requestCounselorDocs = async function(id) {
  const item = findCounselorPipelineItem(id);
  const isInvitation = item?.source === 'invitation';
  showToast('Sending document request email...', 'info');
  const res = isInvitation
    ? await apiAction(`/v1/admin/counselors/invitations/${encodeURIComponent(id)}/request-docs`, 'POST', {})
    : await apiAction(`/contacts/counselor/${encodeURIComponent(id)}/request-docs`, 'POST', {});
  if (res && res.success) {
    const data = res.data || res;
    if (item) {
      item.stage = 'DOCS_REQUESTED';
      item.stageUpdatedAt = new Date().toISOString();
      item.details = { ...(item.details || {}), requestedDocs: ['Degree Certificate', 'Identity Document', 'Practice Standing License'] };
    }
    renderCounselorContacts();
    showToast(data.message || `Document request email sent to ${item?.email || 'applicant'}`, data.emailDelivered === false ? 'warning' : 'success', data.emailDelivered === false ? 7000 : 3500);
    reopenCounselorDetails(id);
    fetchCounselorContacts();
  } else {
    showToast(res?.error?.message || 'Failed to send document request email', 'error');
    fetchCounselorContacts();
  }
};

function showInviteResult(title, intro, data) {
  let setupUrl = data?.setupUrl || '';
  if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1' && setupUrl.includes('localhost')) {
    setupUrl = setupUrl.replace(/^https?:\/\/localhost(:\d+)?/, 'https://counselor.wellmindly.com');
  }
  const delivery = data?.emailDelivered === false
    ? 'The email could NOT be sent. Copy the setup link below and share it with them directly.'
    : 'An email with the setup link has been sent. You can also copy the link below.';
  showCustomAlert(title, `${intro}\n\n${delivery}\n\nThey stay under Counselor Applications until they activate their account, then move to the Counselor Directory automatically.`, setupUrl || null);
}

window.approveCounselorApplication = async function(id) {
  const item = findCounselorPipelineItem(id);
  if (item?.source === 'invitation') return window.resendCounselorInvite(id);

  const who = `${item?.name || 'this applicant'}${item?.email ? ` (${item.email})` : ''}`;
  const isResend = item?.stage === 'INVITE_SENT' || item?.stage === 'INVITE_EXPIRED';
  // Approving creates an invitation and emails a registration link, so it must
  // not fire from a single stray click in the applications table.
  const ok = await confirmDialog({
    title: isResend ? 'Resend invitation?' : 'Approve applicant?',
    message: isResend
      ? `Send ${who} a fresh counselor registration link? The previous link stops working.`
      : `Approve ${who} and email them a counselor registration link?`,
    confirmText: isResend ? 'Resend Invite' : 'Approve & Invite',
    icon: 'bx-send'
  });
  if (!ok) return;

  showToast('Approving counselor application...', 'info');
  const res = await apiAction(`/contacts/counselor/${encodeURIComponent(id)}/approve-onboard`, 'POST', {});
  if (res && res.success) {
    closeInquiryModal();
    if (res.setupUrl) {
      showInviteResult('Counselor Application Approved', `Application for ${item?.name || 'the counselor'} (${item?.email || ''}) has been approved.`, res);
    } else {
      showToast(res.message || 'Counselor approved and account activated!', 'success', 6000);
    }
    refreshCounselorLists();
  } else {
    showToast(res?.error?.message || 'Failed to approve counselor application', 'error', 6000);
    fetchCounselorContacts();
  }
};

window.resendCounselorInvite = async function(id) {
  const item = findCounselorPipelineItem(id);
  const ok = await confirmDialog({
    title: 'Resend invitation?',
    message: `Send ${item?.name || 'this counselor'}${item?.email ? ` (${item.email})` : ''} a fresh registration link? The previous link stops working.`,
    confirmText: 'Resend Invite',
    icon: 'bx-send'
  });
  if (!ok) return;

  showToast('Resending invitation...', 'info');
  const res = await apiAction(`/v1/admin/counselors/invitations/${encodeURIComponent(id)}/resend`, 'POST', {});
  if (res && res.success) {
    closeInquiryModal();
    showInviteResult('Invitation Re-sent', `A new registration link was issued for ${item?.name || 'the counselor'} (${item?.email || ''}).`, res.data);
    refreshCounselorLists();
  } else {
    showToast(res?.error?.message || 'Failed to resend invitation', 'error', 6000);
    refreshCounselorLists();
  }
};

// One action for every Applications row (application or direct invitation):
// the backend removes all applications for that email and any unused invitation,
// so the row cannot come back as an older duplicate.
window.removeCounselorApplicant = async function(id) {
  const item = findCounselorPipelineItem(id);
  const who = `${item?.name || 'this applicant'}${item?.email ? ` (${item.email})` : ''}`;
  const isInvitation = item?.source === 'invitation' || Boolean(item?.invitationId);
  const ok = await confirmDialog({
    title: isInvitation ? 'Revoke and remove?' : 'Remove applicant?',
    message: isInvitation
      ? `Remove ${who} from Counselor Applications? Their setup link stops working immediately.`
      : `Remove ${who} from Counselor Applications? Every application they sent with this email is deleted.`,
    confirmText: 'Remove',
    danger: true,
    icon: isInvitation ? 'bx-user-x' : 'bx-trash'
  });
  if (!ok) return;

  let res;
  try {
    res = await apiRequest(`/contacts/counselor/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch (err) {
    if (err.status === 404) {
      closeInquiryModal();
      showToast('Already removed. The list has been refreshed.', 'info');
      fetchCounselorContacts();
      return;
    }
    showToast(err.message || 'Could not remove this applicant. Try again.', 'error', 6000);
    return;
  }
  closeInquiryModal();
  showToast(res?.message || 'Removed from Counselor Applications.', 'success');
  fetchCounselorContacts();
};
window.revokeCounselorInvitation = window.removeCounselorApplicant;


function compressImage(file, maxDimension = 800, quality = 0.85) {
  return new Promise((resolve, reject) => {
    if (file.type === 'image/svg+xml') {
      const reader = new FileReader();
      reader.onload = (e) => resolve({ base64Data: e.target.result, mimeType: file.type, fileName: file.name });
      reader.onerror = reject;
      reader.readAsDataURL(file);
      return;
    }
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve({ base64Data: e.target.result, mimeType: file.type, fileName: file.name });
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const mimeType = 'image/jpeg';
        const base64Data = canvas.toDataURL(mimeType, quality);
        const nameWithoutExt = file.name.substring(0, file.name.lastIndexOf('.')) || file.name;
        resolve({ base64Data, mimeType, fileName: `${nameWithoutExt}.jpg` });
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

window.uploadCounselorAvatar = async function(fileInput, targetInputId, previewImgId) {
  const file = fileInput.files?.[0];
  if (!file) return;

  showToast('Uploading profile image...', 'info');

  try {
    const compressed = await compressImage(file, 800, 0.85);
    const res = await apiPost('/admin/upload', {
      fileName: compressed.fileName,
      mimeType: compressed.mimeType,
      base64Data: compressed.base64Data,
      folder: 'avatars'
    });

    if (res && res.success && res.url) {
      if (targetInputId) {
        const input = document.getElementById(targetInputId);
        if (input) input.value = res.url;
      }
      if (previewImgId) {
        const img = document.getElementById(previewImgId);
        if (img) {
          img.src = resolveAvatarUrl(res.url);
          img.classList.remove('hidden');
        }
      }
      showToast('Profile picture uploaded successfully!', 'success');
    } else {
      showToast(res?.error?.message || 'Failed to upload image', 'error');
    }
  } catch (err) {
    console.error('Avatar upload error:', err);
    showToast('Failed to upload image', 'error');
  }
};

// ── MASTER SESSIONS CALENDAR & APPOINTMENT DISPATCHER ────────────────

function formatCounselorDisplayName(user, credentials = '') {
  if (!user && !credentials) return 'Assigned Counselor';
  const first = user?.firstName || '';
  const last = user?.lastName || '';
  const fullName = `${first} ${last}`.trim() || user?.name || 'Counselor';
  return fullName;
}

// Monday 00:00 to the next Monday 00:00 (local time), for the weekly capacity cards.
function currentWeekWindow() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return { startDate: start.toISOString(), endDate: end.toISOString() };
}

// The session list is paged by the server (25 per page) and starts with the
// upcoming sessions (scope: Upcoming | Past | All). The KPI tiles come from
// their own requests (analytics totals, the upcoming set, this week), never from page 1.
function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

function startOfTomorrow() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  return d.toISOString();
}

function calendarScopeParams() {
  const scope = filterState.masterCalendar.scope;
  if (scope === 'upcoming') return `&startDate=${encodeURIComponent(startOfToday())}`;
  if (scope === 'past') return `&endDate=${encodeURIComponent(new Date().toISOString())}`;
  return '';
}

const calendarSessionNames = s => [s.student?.firstName, s.student?.lastName, s.counselor?.user?.firstName, s.counselor?.user?.lastName];

// A page is newest first when its first row is not older than its last one. One row (or a tie)
// cannot show a wrong order, so it passes.
function calendarRowsNewestFirst(rows) {
  if (rows.length < 2) return true;
  return new Date(rows[0].startTime) >= new Date(rows[rows.length - 1].startTime);
}

let calendarRequestId = 0;
async function loadCalendarList() {
  const requestId = ++calendarRequestId;
  const isPast = filterState.masterCalendar.scope === 'past';
  const { page, pageSize } = pagState.masterCalendar;
  const status = filterState.masterCalendar.status;
  const result = await fetchListing({
    key: 'calendar',
    path: '/v1/admin/calendar',
    extra: calendarScopeParams(),
    rowsOf: r => (Array.isArray(r.data) ? r.data : []),
    totalOf: (r, headerTotal) => {
      const n = Number(headerTotal);
      return headerTotal != null && headerTotal !== '' && Number.isFinite(n) ? n : null;
    },
    q: searchState.masterCalendar,
    // "Past" asks the server for newest first (order=desc) and pages it. If the server ignores
    // `order` (first row older than the last), or a status filter (browser-only) is set, "Past" is
    // loaded whole and sorted newest first here so page 1 shows the most recent sessions.
    clientOnly: Boolean(status),
    serverExtra: isPast ? '&order=desc' : '',
    orderOk: isPast ? calendarRowsNewestFirst : null,
    sortFn: isPast ? (a, b) => new Date(b.startTime) - new Date(a.startTime) : null,
    matches: (sess, qq) => wordsMatch(qq, calendarSessionNames(sess)),
    passes: (sess, qq) => (!qq || wordsMatch(qq, [...calendarSessionNames(sess), sess.student?.email])) && (!status || sess.status === status),
    page,
    pageSize
  });
  if (requestId !== calendarRequestId) return true;
  if (!result) return false;
  state.masterCalendarSessions = result.items;
  state.masterCalendarMode = result.mode;
  const total = result.total;
  state.masterCalendarTotal = total;
  state.masterCalendarFiltered = Boolean(searchState.masterCalendar.trim() || status);
  return true;
}

async function fetchAdminMasterCalendar() {
  const monday = new Date();
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const nextMonday = new Date(monday);
  nextMonday.setDate(nextMonday.getDate() + 7);

  const [listOk, weekRes, counsRes, analytics, upcomingRows] = await Promise.all([
    loadCalendarList(),
    apiFetch(`/v1/admin/calendar?startDate=${encodeURIComponent(monday.toISOString())}&endDate=${encodeURIComponent(nextMonday.toISOString())}&limit=2000`),
    // Always refresh counselors so status (e.g. SUSPENDED) is accurate
    apiFetch('/v1/admin/counselors?limit=100').catch(() => null),
    apiFetch('/v1/admin/analytics'),
    fetchAllRows('/v1/admin/calendar', `&startDate=${encodeURIComponent(startOfToday())}`, r => (Array.isArray(r.data) ? r.data : []))
  ]);
  if (!listOk) return false;

  state.calendarWeekSessions = weekRes && Array.isArray(weekRes.data) ? weekRes.data : [];
  state.calendarAnalytics = analytics && analytics.data ? analytics.data : null;
  state.calendarUpcomingSessions = upcomingRows;
  if (counsRes && counsRes.data) {
    state.counselors = counsRes.data;
    updateCounselorAppKpis();
  }
  renderMasterCalendar();
  renderCounselorAvailabilitySlots();
}

window.switchCalendarLayout = function(layout) {
  state.calendarLayout = layout;
  const btnCards = document.getElementById('btn-calendar-view-cards');
  const btnTable = document.getElementById('btn-calendar-view-table');
  const cardsView = document.getElementById('master-calendar-cards-view');
  const tableView = document.getElementById('master-calendar-table-view');

  if (layout === 'cards') {
    if (btnCards) btnCards.className = 'btn-primary small';
    if (btnTable) btnTable.className = 'btn-secondary small';
    if (cardsView) cardsView.classList.remove('hidden');
    if (tableView) tableView.classList.add('hidden');
  } else {
    if (btnCards) btnCards.className = 'btn-secondary small';
    if (btnTable) btnTable.className = 'btn-primary small';
    if (cardsView) cardsView.classList.add('hidden');
    if (tableView) tableView.classList.remove('hidden');
  }

  renderMasterCalendar();
};

function renderCounselorAvailabilitySlots() {
  const container = document.getElementById('counselor-slots-grid');
  if (!container) return;

  const sessions = state.calendarWeekSessions || [];
  let counselors = [];
  const colors = ['hsl(var(--primary-plum))', 'hsl(var(--primary-teal))', '#2563eb', '#10b981', '#f59e0b'];

  // Exclude suspended counselors - only display ACTIVE counselors in capacity
  const activeCounselors = (state.counselors || []).filter(c => c.status === 'ACTIVE');

  if (activeCounselors.length > 0) {
    counselors = activeCounselors.map((c, i) => {
      const booked = sessions.filter(s => (s.counselorId === c.id || s.counselor?.id === c.id) && s.status !== 'CANCELLED_BY_STUDENT' && s.status !== 'CANCELLED_BY_COUNSELOR').length;
      const total = 20;
      const u = c.user;
      const name = formatCounselorDisplayName(u, c.credentials);
      return {
        name,
        role: c.credentials || 'Clinical Counselor',
        expertise: counselorExpertiseLabels(c),
        special: u?.email || 'Student Support',
        avatarUrl: c.avatarUrl || null,
        booked,
        total,
        color: colors[i % colors.length]
      };
    });
  } else {
    // Derive active counselors from session records, strictly omitting suspended ones
    const suspendedSet = new Set(
      (state.counselors || [])
        .filter(c => c.status === 'SUSPENDED' || c.status === 'INACTIVE')
        .flatMap(c => [c.id, c.userId, c.user?.id].filter(Boolean))
    );

    const cMap = new Map();
    sessions.forEach((s, i) => {
      if (s.counselor) {
        const cId = s.counselor.id || s.counselorId || ('c-' + i);
        const isSuspended = s.counselor.status === 'SUSPENDED' || s.counselor.status === 'INACTIVE' || suspendedSet.has(s.counselor.id) || suspendedSet.has(s.counselor.userId);
        if (isSuspended) return;

        if (!cMap.has(cId)) {
          const u = s.counselor.user;
          const name = formatCounselorDisplayName(u, s.counselor?.credentials);
          cMap.set(cId, {
            name,
            role: s.counselor?.credentials || 'Clinical Counselor',
            special: u?.email || 'Counseling Services',
            avatarUrl: s.counselor?.avatarUrl || null,
            booked: 0,
            total: 20,
            color: colors[cMap.size % colors.length]
          });
        }
        if (s.status !== 'CANCELLED_BY_STUDENT' && s.status !== 'CANCELLED_BY_COUNSELOR') {
          cMap.get(cId).booked++;
        }
      }
    });
    counselors = Array.from(cMap.values());
  }

  if (counselors.length === 0) {
    container.innerHTML = `
      <div style="background: rgba(255,255,255,0.02); border: 1px solid rgba(255,255,255,0.06); padding: 14px; border-radius: 10px; grid-column: 1 / -1; text-align: center; color: rgba(255,255,255,0.5); font-size: 12px;">
        No active counselors registered yet.
      </div>
    `;
    return;
  }

  container.innerHTML = counselors.map(c => {
    const initials = (c.name.replace(/^Dr\.\s*/i, '').trim().split(/\s+/).map(n => n[0]).join('').slice(0, 2) || 'WC').toUpperCase();
    const pct = Math.round((c.booked / c.total) * 100);
    const isNearFull = pct >= 85;

    return `
      <div style="background: rgba(255,255,255,0.02); border: 1px solid rgba(255,255,255,0.06); padding: 14px; border-radius: 10px;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
          <div style="display: flex; align-items: center; gap: 10px;">
            ${avatarHtml(c.avatarUrl, initials, { size: 32, radius: "8px", gradient: c.color, fontSize: 11 })}
            <div>
              <strong style="color: white; font-size: 12.5px; display: block;">${escapeHtml(c.name)}</strong>
              ${c.expertise?.length ? expertiseChipsHtml(c.expertise) : `<span style="font-size: 10.5px; color: rgba(255,255,255,0.5);">${escapeHtml(c.special)}</span>`}
            </div>
          </div>
          <span style="font-size: 10px; font-weight: 700; color: ${isNearFull ? '#fbbf24' : '#10b981'}; background: ${isNearFull ? 'rgba(245,158,11,0.15)' : 'rgba(16,185,129,0.15)'}; padding: 2px 6px; border-radius: 4px;">
            ${isNearFull ? 'Near Capacity' : 'Available'}
          </span>
        </div>
        <div style="margin-top: 8px;">
          <div style="display: flex; justify-content: space-between; font-size: 11px; margin-bottom: 4px;">
            <span style="color: rgba(255,255,255,0.5);">Weekly Capacity</span>
            <strong style="color: white;">${c.booked} / ${c.total} slots (${pct}%)</strong>
          </div>
          <div style="height: 5px; background: rgba(255,255,255,0.08); border-radius: 3px; overflow: hidden;">
            <div style="width: ${pct}%; height: 100%; background: ${isNearFull ? '#fbbf24' : '#10b981'}; transition: width 0.4s ease;"></div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function renderMasterCalendar() {
  const sessions = state.masterCalendarSessions || [];

  // Update KPI Strip using only active counselors
  const kpiTotal = document.getElementById('kpi-cal-total');
  const kpiUpcoming = document.getElementById('kpi-cal-upcoming');
  const kpiCompleted = document.getElementById('kpi-cal-completed');
  const kpiUtilization = document.getElementById('kpi-cal-utilization');

  const calCfg = pagState.masterCalendar;
  const pageHasMore = sessions.length >= calCfg.pageSize;
  const analytics = state.calendarAnalytics;
  const upcomingSet = state.calendarUpcomingSessions;
  // Total for the pager: X-Total-Count (or the filtered count) when the list gave one,
  // otherwise derived from the analytics and upcoming requests.
  let knownTotal = state.masterCalendarTotal;
  if (knownTotal === null && !state.masterCalendarFiltered) {
    const scope = filterState.masterCalendar.scope;
    const allCount = analytics ? analytics.totalSessions : null;
    if (scope === 'upcoming' && upcomingSet && upcomingSet.length < 2000) knownTotal = upcomingSet.length;
    else if (scope === 'all') knownTotal = allCount;
    else if (scope === 'past' && allCount !== null && upcomingSet && upcomingSet.length < 2000) knownTotal = Math.max(0, allCount - upcomingSet.length);
  }
  const dash = '—';
  if (kpiTotal) kpiTotal.textContent = analytics ? Number(analytics.totalSessions).toLocaleString() : dash;
  if (kpiUpcoming) {
    kpiUpcoming.textContent = upcomingSet
      ? `${upcomingSet.filter(s => s.status === 'CONFIRMED' || s.status === 'IN_PROGRESS').length}${upcomingSet.length >= 2000 ? '+' : ''}`
      : dash;
  }
  if (kpiCompleted) kpiCompleted.textContent = analytics ? Number(analytics.completedSessions).toLocaleString() : dash;
  const activeCounselors = (state.counselors || []).filter(c => c.status === 'ACTIVE');
  const totalCapacity = Math.max(1, (activeCounselors.length || 1) * 20);
  const activeSessions = (state.calendarWeekSessions || []).filter(s => s.status !== 'CANCELLED_BY_STUDENT' && s.status !== 'CANCELLED_BY_COUNSELOR').length;
  if (kpiUtilization) kpiUtilization.textContent = `${Math.min(100, Math.round((activeSessions / totalCapacity) * 100))}%`;

  // Rows are already searched, filtered and paged by loadCalendarList.
  const filtered = sessions;

  const emptyState = document.getElementById('calendar-empty-state');
  if (emptyState) {
    if (filtered.length === 0) emptyState.classList.remove('hidden');
    else emptyState.classList.add('hidden');
  }

  // 1. Render Cards Layout
  const cardsContainer = document.getElementById('master-calendar-list');
  if (cardsContainer) {
    cardsContainer.innerHTML = '';
    filtered.forEach(s => {
      const studentName = s.student ? `${s.student.firstName || ''} ${s.student.lastName || ''}`.trim() : 'Anonymous Student';
      const studentEmail = s.student?.email || 'N/A';
      const studentInitials = (studentName.replace(/[^a-zA-Z0-9 ]/g, '').trim().split(/\s+/).map(n => n[0]).join('').slice(0, 2) || 'ST').toUpperCase();

      const counselorUser = s.counselor?.user;
      const counselorName = counselorUser ? formatCounselorDisplayName(counselorUser, s.counselor?.credentials) : (s.counselor?.name ? formatCounselorDisplayName(s.counselor, s.counselor?.credentials) : 'Assigned Counselor');
      const roomLink = roomLinkFor(s);

      const canReschedule = ['PENDING', 'CONFIRMED'].includes(s.status);
      let statusBadge = '';
      if (s.status === 'IN_PROGRESS') {
        statusBadge = `<span class="status-chip teal"><span class="dot"></span> In Progress</span>`;
      } else if (s.status === 'COMPLETED') {
        statusBadge = `<span class="status-chip green"><span class="dot"></span> Completed</span>`;
      } else if (s.status === 'CANCELLED_BY_STUDENT' || s.status === 'CANCELLED_BY_COUNSELOR') {
        statusBadge = `<span class="status-chip red"><span class="dot"></span> Cancelled</span>`;
      } else {
        statusBadge = `<span class="status-chip amber"><span class="dot"></span> Confirmed</span>`;
      }

      const card = document.createElement('div');
      card.className = 'glass-card glow-card';
      card.style.padding = '18px';
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      card.style.justifyContent = 'space-between';

      card.innerHTML = `
        <div>
          <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px;">
            <div style="display: flex; align-items: center; gap: 10px;">
              <div style="width: 36px; height: 36px; border-radius: 50%; background: linear-gradient(135deg, hsl(var(--primary-teal)), #2563eb); display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 12px; color: white; border: 1px solid rgba(255,255,255,0.2);">
                ${studentInitials}
              </div>
              <div>
                <strong style="color: white; font-size: 13.5px; display: block;">${escapeHtml(studentName)}</strong>
                <span style="font-size: 11px; color: rgba(255,255,255,0.5);">${escapeHtml(studentEmail)}</span>
              </div>
            </div>
            ${statusBadge}
          </div>

          <div style="background: rgba(0,0,0,0.2); padding: 10px 12px; border-radius: 8px; margin-bottom: 12px;">
            <div style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: white; margin-bottom: 4px;">
              <i class="bx bx-calendar text-teal"></i>
              <span>${formatDateString(s.startTime)} at ${new Date(s.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: rgba(255,255,255,0.6);">
              <i class="bx bx-user-pin text-plum"></i>
              <span>Counselor: <strong style="color: #cbd5e1;">${escapeHtml(counselorName)}</strong></span>
            </div>
          </div>
        </div>

        <div>
          <div style="display: flex; gap: 6px; justify-content: space-between; align-items: center; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.06);">
            <button class="btn-view-details" onclick="openAppointmentModal(${jsArg(s.id)})" style="flex: 1; justify-content: center; font-size: 11.5px;">
              <i class="bx bx-detail"></i> Inspect Details
            </button>
            <a href="${escapeHtml(roomLink)}" target="_blank" class="btn-view-details" style="background: rgba(5, 149, 157, 0.2); border-color: rgba(5, 149, 157, 0.4); color: #2dd4bf; text-decoration: none; display: inline-flex; align-items: center; padding: 6px 10px;" title="Launch Telehealth Video Room">
              <i class="bx bx-video"></i>
            </a>
            ${canReschedule ? `<button class="btn-view-details" onclick="openRescheduleModal(${jsArg(s.id)})" style="background: rgba(99, 102, 241, 0.2); border-color: rgba(99, 102, 241, 0.4); color: #818cf8; padding: 6px 10px;" title="Reschedule Session">
              <i class="bx bx-calendar-edit"></i>
            </button>` : ''}
          </div>
        </div>
      `;
      cardsContainer.appendChild(card);
    });
  }

  // 2. Render Table Layout
  const tableBody = document.getElementById('master-calendar-table-body');
  if (tableBody) {
    tableBody.innerHTML = '';
    filtered.forEach(s => {
      const studentName = s.student ? `${s.student.firstName || ''} ${s.student.lastName || ''}`.trim() : 'Anonymous Student';
      const studentEmail = s.student?.email || 'N/A';
      const counselorUser = s.counselor?.user;
      const counselorName = counselorUser ? formatCounselorDisplayName(counselorUser, s.counselor?.credentials) : (s.counselor?.name ? formatCounselorDisplayName(s.counselor, s.counselor?.credentials) : 'Assigned Counselor');
      const roomLink = roomLinkFor(s);

      const canReschedule = ['PENDING', 'CONFIRMED'].includes(s.status);
      let statusBadge = '';
      if (s.status === 'IN_PROGRESS') {
        statusBadge = `<span class="badge-role" style="background: rgba(59, 130, 246, 0.2); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.4); font-size: 11px;">In Progress</span>`;
      } else if (s.status === 'COMPLETED') {
        statusBadge = `<span class="badge-status verified" style="font-size: 11px;">Completed</span>`;
      } else if (s.status === 'CANCELLED_BY_STUDENT' || s.status === 'CANCELLED_BY_COUNSELOR') {
        statusBadge = `<span class="badge-role" style="background: rgba(239, 68, 68, 0.2); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.4); font-size: 11px;">Cancelled</span>`;
      } else {
        statusBadge = `<span class="badge-role" style="background: rgba(16, 185, 129, 0.15); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.3); font-size: 11px;">Confirmed</span>`;
      }

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <strong style="color: white; font-size: 13px;">${escapeHtml(studentName)}</strong>
          <div style="font-size: 11px; color: rgba(255,255,255,0.5);">${escapeHtml(studentEmail)}</div>
        </td>
        <td><span class="cell-primary">${escapeHtml(counselorName)}</span></td>
        <td><span style="font-size: 12px; color: #cbd5e1;">${formatDateString(s.startTime)} ${new Date(s.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></td>
        <td>${statusBadge}</td>
        <td>
          <a href="${escapeHtml(roomLink)}" target="_blank" style="color: #2dd4bf; text-decoration: none; font-size: 11.5px; display: inline-flex; align-items: center; gap: 4px;">
            <i class="bx bx-video"></i> ${(s.id || '').slice(0, 8)}
          </a>
        </td>
        <td class="text-right">
          <div style="display: flex; gap: 6px; justify-content: flex-end;">
            <button class="btn-view-details" onclick="openAppointmentModal(${jsArg(s.id)})">Inspect</button>
            ${canReschedule ? `<button class="btn-view-details" onclick="openRescheduleModal(${jsArg(s.id)})" style="background: rgba(99, 102, 241, 0.2); border-color: rgba(99, 102, 241, 0.4); color: #818cf8;">Move</button>` : ''}
            <button class="btn-view-details" onclick="deleteSessionAdmin(${jsArg(s.id)})" title="Remove session" aria-label="Remove session" style="background: rgba(220, 38, 38, 0.2); border-color: rgba(220, 38, 38, 0.4); color: #ef4444;"><i class="bx bx-trash"></i></button>
          </div>
        </td>
      `;
      tableBody.appendChild(tr);
    });
  }

  const calTotalPages = knownTotal !== null
    ? Math.ceil(knownTotal / calCfg.pageSize) || 1
    : (pageHasMore ? calCfg.page + 1 : calCfg.page);
  renderPaginationControls('calendar-pagination', calCfg.page, calTotalPages, nextPage => {
    pagState.masterCalendar.page = nextPage;
    loadCalendarList().then(ok => { if (ok) renderMasterCalendar(); });
  });
}

// ── APPOINTMENT MODAL INSPECTOR & RESCHEDULE HANDLERS ──────────────────

window.openAppointmentModal = function(sessionId) {
  const session = state.masterCalendarSessions.find(s => s.id === sessionId);
  if (!session) return;

  state.activeAppointment = session;

  const studentName = session.student ? `${session.student.firstName || ''} ${session.student.lastName || ''}`.trim() : 'Anonymous Student';
  const studentEmail = session.student?.email || 'N/A';
  const counselorUser = session.counselor?.user;
  const counselorName = counselorUser ? formatCounselorDisplayName(counselorUser, session.counselor?.credentials) : (session.counselor?.name ? formatCounselorDisplayName(session.counselor, session.counselor?.credentials) : 'Assigned Counselor');
  const counselorEmail = counselorUser?.email || session.counselor?.email || 'N/A';
  const roomLink = roomLinkFor(session);

  const nameEl = document.getElementById('app-modal-student-name');
  const emailEl = document.getElementById('app-modal-student-email');
  const cNameEl = document.getElementById('app-modal-counselor-name');
  const cEmailEl = document.getElementById('app-modal-counselor-email');
  const dtEl = document.getElementById('app-modal-datetime');
  const videoInput = document.getElementById('app-modal-video-link');
  const joinBtn = document.getElementById('btn-join-video-room');
  const badgeContainer = document.getElementById('app-modal-status-badge');
  const notesEl = document.getElementById('app-modal-notes');

  if (nameEl) nameEl.textContent = studentName;
  if (emailEl) emailEl.textContent = studentEmail;
  if (cNameEl) cNameEl.textContent = counselorName;
  if (cEmailEl) cEmailEl.textContent = counselorEmail;
  if (dtEl) dtEl.textContent = `${formatDateString(session.startTime)} at ${new Date(session.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  if (videoInput) videoInput.value = roomLink;
  if (joinBtn) joinBtn.href = roomLink;

  if (badgeContainer) {
    if (session.status === 'IN_PROGRESS') {
      badgeContainer.innerHTML = `<span class="badge-role" style="background: rgba(59, 130, 246, 0.2); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.4);"><i class='bx bx-broadcast'></i> Live Telehealth</span>`;
    } else if (session.status === 'COMPLETED') {
      badgeContainer.innerHTML = `<span class="badge-status verified"><i class='bx bx-check-circle'></i> Completed</span>`;
    } else if (session.status === 'CANCELLED_BY_STUDENT' || session.status === 'CANCELLED_BY_COUNSELOR') {
      badgeContainer.innerHTML = `<span class="badge-role" style="background: rgba(239, 68, 68, 0.2); color: #f87171;"><i class='bx bx-x'></i> Cancelled</span>`;
    } else if (session.status === 'NO_SHOW') {
      badgeContainer.innerHTML = `<span class="badge-role" style="background: rgba(245, 158, 11, 0.2); color: #fbbf24;"><i class='bx bx-user-x'></i> No show</span>`;
    } else if (session.status === 'PENDING') {
      badgeContainer.innerHTML = `<span class="badge-role" style="background: rgba(245, 158, 11, 0.2); color: #fbbf24;"><i class='bx bx-time-five'></i> Pending</span>`;
    } else {
      badgeContainer.innerHTML = `<span class="badge-role" style="background: rgba(16, 185, 129, 0.2); color: #34d399;"><i class='bx bx-calendar-check'></i> Confirmed</span>`;
    }
  }

  if (notesEl) {
    notesEl.textContent = session.cancellationReason || 'Standard clinical consultation encounter.';
  }

  // Cancel and Reschedule only make sense for sessions that have not happened yet.
  const isUpcoming = ['PENDING', 'CONFIRMED'].includes(session.status);
  document.getElementById('btn-modal-cancel-session')?.classList.toggle('hidden', !isUpcoming);
  document.getElementById('btn-modal-reschedule-session')?.classList.toggle('hidden', !isUpcoming);

  document.getElementById('modal-appointment-detail')?.classList.remove('hidden');
};

window.closeAppointmentModal = function() {
  document.getElementById('modal-appointment-detail')?.classList.add('hidden');
  state.activeAppointment = null;
};

window.openRescheduleModal = function(sessionId) {
  const session = state.masterCalendarSessions.find(s => s.id === sessionId);
  if (!session) return;

  const idInput = document.getElementById('reschedule-session-id');
  const timeInput = document.getElementById('reschedule-start-time');
  const counselorSelect = document.getElementById('reschedule-counselor-id');

  if (idInput) idInput.value = session.id;

  // Format date to datetime-local (YYYY-MM-DDTHH:mm)
  if (timeInput) {
    const d = new Date(session.startTime);
    const isoStr = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    timeInput.value = isoStr;
  }

  // Populate counselor select options dynamically - exclude suspended counselors
  if (counselorSelect) {
    const activeCounselors = (state.counselors || []).filter(c => c.status === 'ACTIVE');
    if (activeCounselors.length > 0) {
      counselorSelect.innerHTML = activeCounselors.map(c => {
        const u = c.user;
        const name = formatCounselorDisplayName(u, c.credentials);
        return `<option value="${escapeHtml(c.id)}">${escapeHtml(name)} (${escapeHtml(c.credentials || 'Counselor')})</option>`;
      }).join('');
    } else if (session.counselor) {
      const cName = session.counselor.user ? formatCounselorDisplayName(session.counselor.user, session.counselor.credentials) : 'Assigned Counselor';
      counselorSelect.innerHTML = `<option value="${escapeHtml(session.counselor.id)}">${escapeHtml(cName)}</option>`;
    }
    const currentCId = session.counselorId || session.counselor?.id;
    if (currentCId) counselorSelect.value = currentCId;
  }

  document.getElementById('modal-reschedule-session')?.classList.remove('hidden');
};

window.closeRescheduleModal = function() {
  document.getElementById('modal-reschedule-session')?.classList.add('hidden');
};

async function handleRescheduleSessionSubmit(e) {
  e.preventDefault();
  const sessionId = document.getElementById('reschedule-session-id')?.value;
  const newTime = document.getElementById('reschedule-start-time')?.value;
  const counselorId = document.getElementById('reschedule-counselor-id')?.value;

  if (!sessionId || !newTime) return;

  const startTime = new Date(newTime);
  const endTime = new Date(startTime.getTime() + 1000 * 60 * 50); // 50 mins

  try {
    const res = await apiFetch(`/v1/admin/sessions/${encodeURIComponent(sessionId)}/reschedule`, {
      method: 'PUT',
      body: JSON.stringify({
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
        counselorId
      })
    });

    if (res && res.success) {
      // Update in local state
      const session = state.masterCalendarSessions.find(s => s.id === sessionId);
      if (session) {
        session.startTime = startTime.toISOString();
        session.endTime = endTime.toISOString();
        session.status = 'CONFIRMED';
        if (counselorId && state.counselors) {
          const newC = state.counselors.find(c => c.id === counselorId);
          if (newC) {
            session.counselorId = counselorId;
            session.counselor = newC;
          }
        }
      }

      showToast('Session rescheduled successfully and calendar updated.', 'success');
      closeRescheduleModal();
      renderMasterCalendar();
      renderCounselorAvailabilitySlots();
    } else {
      showToast(res?.error?.message || res?.error || 'Failed to reschedule session', 'error');
    }
  } catch (err) {
    console.error('Reschedule error:', err);
    showToast(err.message || 'Error rescheduling session.', 'error');
  }
}

window.cancelSessionAdmin = async function(sessionId) {
  const reason = await promptDialog({
    title: 'Cancel session?',
    message: 'The student and counselor will be notified of the cancellation.',
    confirmText: 'Cancel Session',
    cancelText: 'Keep Session',
    danger: true,
    icon: 'bx-calendar-x',
    input: { label: 'Cancellation reason', placeholder: 'e.g. Counselor unavailable due to an emergency', required: false, multiline: true }
  });
  if (reason === null) return; // Dialog dismissed

  try {
    await apiRequest(`/v1/admin/sessions/${encodeURIComponent(sessionId)}/cancel`, {
      method: 'PUT',
      body: JSON.stringify({ reason: reason || 'Cancelled by Clinical Administrator' })
    });
  } catch (err) {
    // Never fake a cancellation locally: the student and counselor would still
    // see the session as booked.
    console.error('Cancel session failed:', err);
    showToast(err.message || 'Failed to cancel session.', 'error');
    return;
  }

  const session = state.masterCalendarSessions.find(s => s.id === sessionId);
  if (session) {
    session.status = 'CANCELLED_BY_COUNSELOR';
    session.cancellationReason = reason || 'Cancelled by Clinical Administrator';
  }

  showToast('Session cancelled.', 'success');
  closeAppointmentModal();
  renderMasterCalendar();
};

window.deleteSessionAdmin = async function(sessionId) {
  if (!(await confirmDialog({ title: 'Remove session?', message: 'Remove this session record from the calendar?', confirmText: 'Remove', danger: true, icon: 'bx-trash' }))) return;

  try {
    await apiRequest(`/v1/admin/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  } catch (err) {
    console.error('Delete session failed:', err);
    showToast(err.message || 'Failed to delete session.', 'error');
    return;
  }

  state.masterCalendarSessions = state.masterCalendarSessions.filter(s => s.id !== sessionId);
  showToast('Session record deleted from calendar.', 'info');
  renderMasterCalendar();
};

window.showToast = showToast;
window.showCustomAlert = showCustomAlert;
window.closeCustomAlertModal = closeCustomAlertModal;
window.openStudentDetails = openStudentDetails;
window.closeStudentModal = closeStudentModal;
window.exportStudentDossier = exportStudentDossier;
window.exportStudentProfile = exportStudentDossier;
window.openAssessmentSheet = openAssessmentSheet;
window.closeAssessmentModal = closeAssessmentModal;
window.openQuizDetails = openQuizDetails;
window.closeQuizDetailView = closeQuizDetailView;
window.fetchAdminMasterCalendar = fetchAdminMasterCalendar;

// =========================================================================
// Student Access Control Management
// =========================================================================

async function fetchAccessControlData() {
  try {
    const res = await apiFetch('/admin/access-control');
    if (!res) return false;

    state.accessControl.domains = Array.isArray(res.domains) ? res.domains : [];
    state.accessControl.bypassEmails = Array.isArray(res.bypassEmails) ? res.bypassEmails : [];
    state.accessControl.loaded = true;

    // Update summary badge numbers
    const statDomains = document.getElementById('stat-allowed-domains-count');
    const statBypass = document.getElementById('stat-bypass-emails-count');
    if (statDomains) statDomains.textContent = state.accessControl.domains.length;
    if (statBypass) statBypass.textContent = state.accessControl.bypassEmails.length;

    renderAllowedDomainsTable();
    renderBypassEmailsTable();
  } catch (err) {
    console.error('Failed to load access control data:', err);
    return false;
  }
}

function renderAllowedDomainsTable() {
  const tbody = document.getElementById('allowed-domains-tbody');
  const emptyNotice = document.getElementById('allowed-domains-empty');
  if (!tbody) return;

  const filter = (searchState.allowedDomains || '').toLowerCase().trim();
  const list = state.accessControl.domains.filter(item => {
    if (!filter) return true;
    return (
      (item.domain || '').toLowerCase().includes(filter) ||
      (item.name || '').toLowerCase().includes(filter)
    );
  });

  if (list.length === 0) {
    tbody.innerHTML = '';
    if (emptyNotice) emptyNotice.classList.remove('hidden');
    return;
  }

  if (emptyNotice) emptyNotice.classList.add('hidden');

  tbody.innerHTML = list.map(item => {
    const formattedDate = item.createdAt ? new Date(item.createdAt).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    }) : 'Active';

    return `
      <tr>
        <td>
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 6px; background: rgba(6,182,212,0.12); color: #06b6d4; font-size: 14px;">
              <i class="bx bxs-check-shield"></i>
            </span>
            <span style="font-family: monospace; font-size: 13px; font-weight: 700; color: #38bdf8;">@${escapeHtml(item.domain)}</span>
          </div>
        </td>
        <td>
          <span style="color: #cbd5e1; font-size: 13px;">${escapeHtml(item.name || 'University Domain')}</span>
        </td>
        <td>
          <span style="color: #94a3b8; font-size: 12px;">${formattedDate}</span>
        </td>
        <td class="text-right">
          <button class="btn-secondary small btn-delete-domain" data-id="${escapeHtml(item.id)}" data-domain="${escapeHtml(item.domain)}" title="Delete domain" aria-label="Remove allowed domain" style="color: #f87171; border-color: rgba(239,68,68,0.25); background: rgba(239,68,68,0.08); font-size: 11px; padding: 5px 10px;">
            <i class="bx bx-trash"></i> Remove
          </button>
        </td>
      </tr>
    `;
  }).join('');

  // Attach delete handlers
  tbody.querySelectorAll('.btn-delete-domain').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = e.currentTarget.getAttribute('data-id');
      const domain = e.currentTarget.getAttribute('data-domain');
      openDeleteAccessRuleModal('domain', id, `@${domain}`);
    });
  });
}

function renderBypassEmailsTable() {
  const tbody = document.getElementById('bypass-emails-tbody');
  const emptyNotice = document.getElementById('bypass-emails-empty');
  if (!tbody) return;

  const filter = (searchState.bypassEmails || '').toLowerCase().trim();
  const list = state.accessControl.bypassEmails.filter(item => {
    if (!filter) return true;
    return (
      (item.email || '').toLowerCase().includes(filter) ||
      (item.note || '').toLowerCase().includes(filter)
    );
  });

  if (list.length === 0) {
    tbody.innerHTML = '';
    if (emptyNotice) emptyNotice.classList.remove('hidden');
    return;
  }

  if (emptyNotice) emptyNotice.classList.add('hidden');

  tbody.innerHTML = list.map(item => {
    const formattedDate = item.createdAt ? new Date(item.createdAt).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    }) : 'Active';

    return `
      <tr>
        <td>
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 6px; background: rgba(168,85,247,0.12); color: #c084fc; font-size: 14px;">
              <i class="bx bxs-user"></i>
            </span>
            <span style="font-family: monospace; font-size: 13px; font-weight: 700; color: #c084fc;">${escapeHtml(item.email)}</span>
          </div>
        </td>
        <td>
          <span style="color: #cbd5e1; font-size: 13px;">${escapeHtml(item.note || 'Allowed bypass student')}</span>
        </td>
        <td>
          <span style="color: #94a3b8; font-size: 12px;">${formattedDate}</span>
        </td>
        <td class="text-right">
          <button class="btn-secondary small btn-delete-bypass" data-id="${escapeHtml(item.id)}" data-email="${escapeHtml(item.email)}" title="Delete bypass account" aria-label="Remove bypass email" style="color: #f87171; border-color: rgba(239,68,68,0.25); background: rgba(239,68,68,0.08); font-size: 11px; padding: 5px 10px;">
            <i class="bx bx-trash"></i> Remove
          </button>
        </td>
      </tr>
    `;
  }).join('');

  // Attach delete handlers
  tbody.querySelectorAll('.btn-delete-bypass').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = e.currentTarget.getAttribute('data-id');
      const email = e.currentTarget.getAttribute('data-email');
      openDeleteAccessRuleModal('bypass', id, email);
    });
  });
}

function openAddDomainModal() {
  const modal = document.getElementById('modal-add-allowed-domain');
  if (modal) {
    const domInput = document.getElementById('input-new-domain');
    const nameInput = document.getElementById('input-new-domain-name');
    if (domInput) domInput.value = '';
    if (nameInput) nameInput.value = '';
    modal.classList.remove('hidden');
    if (domInput) domInput.focus();
  }
}

function closeAddDomainModal() {
  const modal = document.getElementById('modal-add-allowed-domain');
  if (modal) modal.classList.add('hidden');
}

function openAddBypassModal() {
  const modal = document.getElementById('modal-add-bypass-email');
  if (modal) {
    const emailInput = document.getElementById('input-new-bypass-email');
    const noteInput = document.getElementById('input-new-bypass-note');
    if (emailInput) emailInput.value = '';
    if (noteInput) noteInput.value = '';
    modal.classList.remove('hidden');
    if (emailInput) emailInput.focus();
  }
}

function closeAddBypassModal() {
  const modal = document.getElementById('modal-add-bypass-email');
  if (modal) modal.classList.add('hidden');
}

function openDeleteAccessRuleModal(type, id, label) {
  state.accessControl.deleteTarget = { type, id, label };
  const modal = document.getElementById('modal-delete-access-rule');
  const title = document.getElementById('delete-access-rule-title');
  const desc = document.getElementById('delete-access-rule-desc');

  if (title) {
    title.textContent = type === 'domain' ? `Remove Domain: ${label}` : `Remove Bypass: ${label}`;
  }
  if (desc) {
    desc.textContent = type === 'domain'
      ? `Are you sure you want to remove ${label}? Students signing up or logging in with emails ending in this domain will no longer have access to 1-on-1 counseling.`
      : `Are you sure you want to remove ${label}? This user will no longer be allowed to bypass university domain requirements.`;
  }

  if (modal) modal.classList.remove('hidden');
}

function closeDeleteAccessRuleModal() {
  state.accessControl.deleteTarget = null;
  const modal = document.getElementById('modal-delete-access-rule');
  if (modal) modal.classList.add('hidden');
}

async function handleConfirmDeleteRule() {
  const target = state.accessControl.deleteTarget;
  if (!target) return;

  const btnConfirm = document.getElementById('btn-confirm-delete-rule');
  if (btnConfirm) btnConfirm.disabled = true;

  try {
    const endpoint = target.type === 'domain'
      ? `/admin/access-control/domains/${encodeURIComponent(target.id)}`
      : `/admin/access-control/bypass-emails/${encodeURIComponent(target.id)}`;

    const res = await apiFetch(endpoint, { method: 'DELETE' });
    if (res && res.success) {
      showToast(`Removed ${target.label} successfully.`, 'info');
      closeDeleteAccessRuleModal();
      await fetchAccessControlData();
    } else {
      showToast('Failed to delete access rule', 'error');
    }
  } catch (err) {
    console.error('Delete rule error:', err);
    showToast('Failed to delete access rule', 'error');
  } finally {
    if (btnConfirm) btnConfirm.disabled = false;
  }
}

async function handleAddDomainSubmit(e) {
  e.preventDefault();
  const domainInput = document.getElementById('input-new-domain');
  const nameInput = document.getElementById('input-new-domain-name');
  const btn = document.getElementById('btn-submit-add-domain');

  const domain = (domainInput?.value || '').trim();
  const name = (nameInput?.value || '').trim();

  if (!domain) {
    showToast('Please provide a domain name (e.g. ves.ac.in)', 'error');
    return;
  }

  if (btn) btn.disabled = true;

  try {
    const res = await apiAction('/admin/access-control/domains', 'POST', { domain, name: name || undefined });

    if (res && res.success) {
      showToast(`Domain @${res.domain.domain} added successfully!`, 'success');
      closeAddDomainModal();
      await fetchAccessControlData();
    } else {
      showToast(res?.error?.message || res?.error || 'Failed to add domain', 'error');
    }
  } catch (err) {
    console.error('Add domain error:', err);
    showToast('Failed to add domain', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleAddBypassSubmit(e) {
  e.preventDefault();
  const emailInput = document.getElementById('input-new-bypass-email');
  const noteInput = document.getElementById('input-new-bypass-note');
  const btn = document.getElementById('btn-submit-add-bypass');

  const email = (emailInput?.value || '').trim();
  const note = (noteInput?.value || '').trim();

  if (!email || !email.includes('@')) {
    showToast('Please enter a valid student email address', 'error');
    return;
  }

  if (btn) btn.disabled = true;

  try {
    const res = await apiAction('/admin/access-control/bypass-emails', 'POST', { email, note: note || undefined });

    if (res && res.success) {
      showToast(`Bypass access granted to ${res.bypassEmail.email}!`, 'success');
      closeAddBypassModal();
      await fetchAccessControlData();
    } else {
      showToast(res?.error?.message || res?.error || 'Failed to add bypass email', 'error');
    }
  } catch (err) {
    console.error('Add bypass email error:', err);
    showToast('Failed to add bypass email', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleTestAccessEmail() {
  const input = document.getElementById('input-test-access-email');
  const resultDiv = document.getElementById('test-access-result');
  const btn = document.getElementById('btn-test-access-email');

  const email = (input?.value || '').trim();
  if (!email || !email.includes('@')) {
    if (resultDiv) {
      resultDiv.innerHTML = '<span style="color: #f87171;">Please enter a valid email address.</span>';
    }
    return;
  }

  if (btn) btn.disabled = true;
  if (resultDiv) {
    resultDiv.innerHTML = '<span style="color: #94a3b8;"><i class="bx bx-loader-alt bx-spin"></i> Checking rules...</span>';
  }

  try {
    const res = await apiFetch('/admin/access-control/check', {
      method: 'POST',
      body: JSON.stringify({ email })
    });

    if (!res) {
      if (resultDiv) resultDiv.innerHTML = '<span style="color: #f87171;">Check failed</span>';
      return;
    }

    if (res.eligible) {
      if (res.reason === 'BYPASS_EMAIL') {
        resultDiv.innerHTML = `<span class="badge" style="background: rgba(168,85,247,0.2); color: #c084fc; border: 1px solid rgba(168,85,247,0.4); padding: 4px 10px; border-radius: 8px;"><i class="bx bx-check-circle"></i> ELIGIBLE: Explicit Bypass Account (${escapeHtml(email)})</span>`;
      } else {
        resultDiv.innerHTML = `<span class="badge" style="background: rgba(16,185,129,0.2); color: #34d399; border: 1px solid rgba(16,185,129,0.4); padding: 4px 10px; border-radius: 8px;"><i class="bx bx-check-circle"></i> ELIGIBLE: Allowed University Domain (@${escapeHtml(res.domain || '')})</span>`;
      }
    } else {
      resultDiv.innerHTML = `<span class="badge" style="background: rgba(239,68,68,0.2); color: #f87171; border: 1px solid rgba(239,68,68,0.4); padding: 4px 10px; border-radius: 8px;"><i class="bx bx-x-circle"></i> RESTRICTED: Domain not allowed (University students only)</span>`;
    }
  } catch (err) {
    if (resultDiv) resultDiv.innerHTML = '<span style="color: #f87171;">Error checking eligibility</span>';
  } finally {
    if (btn) btn.disabled = false;
  }
}

function setupAccessControlEventHandlers() {
  // Modal openers
  const btnOpenAddDomain = document.getElementById('btn-open-add-domain-modal');
  if (btnOpenAddDomain) btnOpenAddDomain.addEventListener('click', openAddDomainModal);

  const btnOpenAddBypass = document.getElementById('btn-open-add-bypass-modal');
  if (btnOpenAddBypass) btnOpenAddBypass.addEventListener('click', openAddBypassModal);

  // Modal closers
  const btnCloseAddDomain = document.getElementById('btn-close-add-domain-modal');
  const btnCancelAddDomain = document.getElementById('btn-cancel-add-domain');
  if (btnCloseAddDomain) btnCloseAddDomain.addEventListener('click', closeAddDomainModal);
  if (btnCancelAddDomain) btnCancelAddDomain.addEventListener('click', closeAddDomainModal);

  const btnCloseAddBypass = document.getElementById('btn-close-add-bypass-modal');
  const btnCancelAddBypass = document.getElementById('btn-cancel-add-bypass');
  if (btnCloseAddBypass) btnCloseAddBypass.addEventListener('click', closeAddBypassModal);
  if (btnCancelAddBypass) btnCancelAddBypass.addEventListener('click', closeAddBypassModal);

  const btnCancelDeleteRule = document.getElementById('btn-cancel-delete-rule');
  if (btnCancelDeleteRule) btnCancelDeleteRule.addEventListener('click', closeDeleteAccessRuleModal);

  const btnConfirmDeleteRule = document.getElementById('btn-confirm-delete-rule');
  if (btnConfirmDeleteRule) btnConfirmDeleteRule.addEventListener('click', handleConfirmDeleteRule);

  // Forms
  const formAddDomain = document.getElementById('form-add-allowed-domain');
  if (formAddDomain) formAddDomain.addEventListener('submit', handleAddDomainSubmit);

  const formAddBypass = document.getElementById('form-add-bypass-email');
  if (formAddBypass) formAddBypass.addEventListener('submit', handleAddBypassSubmit);

  // Search inputs
  const searchDomains = document.getElementById('search-allowed-domains');
  if (searchDomains) {
    searchDomains.addEventListener('input', (e) => {
      searchState.allowedDomains = e.target.value;
      renderAllowedDomainsTable();
    });
  }

  const searchBypass = document.getElementById('search-bypass-emails');
  if (searchBypass) {
    searchBypass.addEventListener('input', (e) => {
      searchState.bypassEmails = e.target.value;
      renderBypassEmailsTable();
    });
  }

  // Diagnostic tester
  const btnTestAccess = document.getElementById('btn-test-access-email');
  if (btnTestAccess) btnTestAccess.addEventListener('click', handleTestAccessEmail);

  const inputTestAccess = document.getElementById('input-test-access-email');
  if (inputTestAccess) {
    inputTestAccess.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleTestAccessEmail();
      }
    });
  }
}

// Global window bindings for access control
window.fetchAccessControlData = fetchAccessControlData;
window.openAddDomainModal = openAddDomainModal;
window.closeAddDomainModal = closeAddDomainModal;
window.openAddBypassModal = openAddBypassModal;
window.closeAddBypassModal = closeAddBypassModal;
window.closeDeleteAccessRuleModal = closeDeleteAccessRuleModal;

// =========================================================================
// Policy Guide tab
// =========================================================================

function initPolicyGuide() {
  const pane = document.getElementById('tab-policies');
  if (!pane) return;
  const searchInput = document.getElementById('search-policy-guide');
  const filterContainer = document.getElementById('policy-category-filters');
  const cards = Array.from(pane.querySelectorAll('.policy-item-card'));
  const headings = Array.from(pane.querySelectorAll('.pg-section-title'));
  const empty = document.getElementById('policy-no-results');

  // Header counts come from the cards themselves, so they cannot drift from the page.
  const countOf = (section) => cards.filter(c => c.dataset.pgSection === section).length;
  [['pg-count-user', 'user'], ['pg-count-gap', 'gap'], ['pg-count-internal', 'internal']].forEach(([id, section]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(countOf(section));
  });

  let currentCat = 'all';
  let currentQuery = '';

  function filterCards() {
    let shown = 0;
    cards.forEach(card => {
      const audience = (card.dataset.audience || '').split(/\s+/);
      const matchesCat = currentCat === 'all' || audience.includes(currentCat);
      const matchesSearch = !currentQuery || card.textContent.toLowerCase().includes(currentQuery);
      const visible = matchesCat && matchesSearch;
      card.style.display = visible ? '' : 'none';
      if (visible) shown++;
    });
    // Hide a section heading when none of its cards are visible.
    headings.forEach(h => {
      const section = h.dataset.pgSection;
      const any = cards.some(c => c.dataset.pgSection === section && c.style.display !== 'none');
      h.style.display = any ? '' : 'none';
    });
    if (empty) empty.classList.toggle('hidden', shown > 0);
  }

  if (searchInput) {
    searchInput.oninput = (e) => {
      currentQuery = e.target.value.toLowerCase().trim();
      filterCards();
    };
  }

  if (filterContainer) {
    const buttons = filterContainer.querySelectorAll('.policy-filter-btn');
    buttons.forEach(btn => {
      btn.onclick = () => {
        buttons.forEach(b => {
          b.className = 'btn-secondary small policy-filter-btn';
          b.setAttribute('aria-pressed', 'false');
        });
        btn.className = 'btn-primary small policy-filter-btn';
        btn.setAttribute('aria-pressed', 'true');
        currentCat = btn.getAttribute('data-category') || 'all';
        filterCards();
      };
    });
  }

  filterCards();
}

// =========================================================================
// Global CSV Export Utility & Export Functions
// =========================================================================

function downloadCSV(filename, headers, rows) {
  if (!rows || rows.length === 0) {
    showToast('No records available to export.', 'info');
    return;
  }

  const escapeCSV = (val) => {
    if (val === null || val === undefined) return '""';
    let str = String(val);
    // Names, messages and survey answers are user-supplied. A leading = + - @
    // (or tab/CR) would run as a formula when the export is opened in Excel or
    // Sheets (CSV injection), so prefix those cells with an apostrophe.
    if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
    return `"${str.replace(/"/g, '""')}"`;
  };

  const csvContent = [
    headers.map(escapeCSV).join(','),
    ...rows.map(row => row.map(escapeCSV).join(','))
  ].join('\r\n');

  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(`Exported ${rows.length} rows to ${a.download}`, 'success');
}

// 1. Dashboard Summary KPIs CSV
window.exportDashboardSummaryCSV = async function() {
  const m = state.metrics || {};
  const rows = [
    ['Quizzes & Check-ins', 'Total Assessments Administered', m.totalSubmissions || 0, 'Completed quizzes and check-ins', new Date().toISOString()],
    ['TalkMindly Safety', 'Flagged Posts Awaiting Review', state.overviewCounts.talkFlagged ?? 0, 'Moderation queue', new Date().toISOString()],
    ['Student Registry', 'Registered Students', state.studentsTotal ?? 0, 'Enrolled student accounts', new Date().toISOString()],
    ['Counselor Network', 'Active Clinical Counselors', state.overviewCounts.activeCounselors ?? (state.counselors || []).filter(c => c.status === 'ACTIVE').length, 'Active telehealth providers', new Date().toISOString()],
    ['Counselor Network', 'Total Counselor Applications', state.overviewCounts.counselorApps.total, 'Inbound onboarding applications', new Date().toISOString()],
    ['Appointments', 'Total Master Calendar Sessions', state.masterCalendarTotal ?? state.masterCalendarSessions?.length ?? 0, 'Clinical appointments', new Date().toISOString()],
    ['Partnerships', 'University Inquiries', state.overviewCounts.universityRequests.total, 'Campus collaboration requests', new Date().toISOString()],
    ['Support', 'General Visitor Inquiries', state.generalContacts?.length || 0, 'Contact requests logged', new Date().toISOString()],
    ['Student Voice', 'Platform Feedback Reviews', state.feedbacks?.length || 0, 'Student experience reviews', new Date().toISOString()]
  ];
  downloadCSV('wellmindly-dashboard-summary-kpis', ['Metric Category', 'KPI Name', 'Value', 'Context / Status', 'Exported At'], rows);
};

// 2. Students CSV
window.exportStudentsCSV = async function() {
  // The loaded table is only one page; an export fetches the whole roster (API cap 2000).
  let list = state.students;
  try {
    const res = await apiFetch('/admin/students');
    if (res && res.students) list = res.students;
  } catch (e) {
    console.warn('Failed to fetch students for CSV:', e);
  }
  const rows = (list || []).map(s => [
    s.id,
    `${s.firstName || ''} ${s.lastName || ''}`.trim() || 'Anonymous Student',
    s.firstName || '',
    s.lastName || '',
    s.email || '',
    s.university || s.college || 'N/A',
    s.role || 'STUDENT',
    s.status || 'ACTIVE',
    s.createdAt ? formatDateString(s.createdAt) : 'N/A',
    s.quizCount ?? (s.quizzes?.length || 0),
    s.lastActiveAt ? formatDateString(s.lastActiveAt) : (s.createdAt ? formatDateString(s.createdAt) : 'N/A')
  ]);
  downloadCSV('wellmindly-students-registry', ['Student ID', 'Full Name', 'First Name', 'Last Name', 'Email', 'University', 'Role', 'Status', 'Registered Date', 'Assessments Count', 'Last Active'], rows);
};

// 3. Assessments CSV (one row per submitted assessment, not per quiz blueprint)
window.exportAssessmentsCSV = async function() {
  showToast('Fetching assessment submissions for export...', 'info');
  const res = await apiFetch('/admin/quiz-results');
  if (!res) {
    showToast('Failed to load assessment submissions for export.', 'error');
    return;
  }
  const rows = (res.quizResults || []).map(r => {
    let classification = r.classification || '';
    if (classification.startsWith('{')) {
      try {
        classification = JSON.parse(classification).classification || '';
      } catch {
        // keep the raw value
      }
    }
    return [
      r.id,
      r.user ? `${r.user.firstName || ''} ${r.user.lastName || ''}`.trim() : 'Anonymous',
      r.user?.email || 'N/A',
      r.quiz?.title || 'Assessment',
      r.quiz?.category || '',
      r.overallScore ?? 'N/A',
      r.quiz?.maxScore ?? 'N/A',
      classification || 'Completed',
      r.completedAt ? formatDateString(r.completedAt) : 'N/A'
    ];
  });
  downloadCSV('wellmindly-assessment-submissions', ['Submission ID', 'Student Name', 'Student Email', 'Assessment', 'Category', 'Score', 'Max Score', 'Classification', 'Completed At'], rows);
};

// 4. Counselor Applications CSV
window.exportCounselorApplicationsCSV = async function() {
  let list = state.counselorContacts;
  if (!list || list.length === 0) {
    try {
      const res = await apiFetch('/contacts/counselor?page=1&limit=200');
      if (res && res.requests) list = res.requests;
    } catch (e) {
      console.warn('Failed to prefetch counselor applications for CSV:', e);
    }
  }
  const rows = (list || []).map(c => {
    const stage = c.stage || 'NEW_APPLICATION';
    return [
      c.id,
      c.name || '',
      c.email || '',
      c.phone || 'N/A',
      c.credentials || 'Credentials not provided',
      (c.experience || '').replace(/\r?\n/g, ' '),
      (c.message || '').replace(/\r?\n/g, ' '),
      stage,
      c.createdAt ? formatDateString(c.createdAt) : 'N/A',
      c.stageUpdatedAt ? formatDateString(c.stageUpdatedAt) : (c.createdAt ? formatDateString(c.createdAt) : 'N/A')
    ];
  });
  downloadCSV('wellmindly-counselor-onboarding-applications', ['Application ID', 'Applicant Name', 'Email Address', 'Phone Number', 'Credentials / Licenses', 'Experience Summary', 'Cover Note', 'Onboarding Stage', 'Submitted Date', 'Stage Updated At'], rows);
};

// 5. Counselor Directory CSV
window.exportCounselorsCSV = async function() {
  let list = state.counselors;
  if (!list || list.length === 0) {
    try {
      const res = await apiFetch('/v1/admin/counselors?limit=100');
      if (res && res.data) list = res.data;
    } catch (e) {
      console.warn('Failed to prefetch counselors for CSV:', e);
    }
  }
  const rows = (list || []).map(c => [
    c.id,
    formatCounselorDisplayName(c.user, c.credentials),
    c.user?.email || 'N/A',
    c.credentials || 'General Counseling',
    counselorExpertiseLabels(c).join('; ') || 'N/A',
    c.status || 'ACTIVE',
    c.user?.timezone || 'UTC',
    c._count?.sessions || 0,
    (c.bio || '').replace(/\r?\n/g, ' ')
  ]);
  downloadCSV('wellmindly-counselor-roster', ['Counselor ID', 'Full Name', 'Email Address', 'Credentials', 'Areas of Expertise', 'Account Status', 'Timezone', 'Completed Sessions', 'Bio Summary'], rows);
};

// 6. Master Calendar Sessions CSV
window.exportSessionsCSV = async function() {
  // The loaded table is only one page; an export fetches every session (API cap 2000).
  let list = state.masterCalendarSessions;
  try {
    const res = await apiFetch('/v1/admin/calendar');
    if (res && res.data) list = res.data;
  } catch (e) {
    console.warn('Failed to fetch calendar sessions for CSV:', e);
  }
  const rows = (list || []).map(s => {
    const counselorUser = s.counselor?.user;
    const counselorName = counselorUser ? formatCounselorDisplayName(counselorUser, s.counselor?.credentials) : (s.counselor?.name ? formatCounselorDisplayName(s.counselor, s.counselor?.credentials) : 'Assigned Counselor');
    return [
      s.id,
      s.student ? `${s.student.firstName || ''} ${s.student.lastName || ''}`.trim() : 'Anonymous Student',
      s.student?.email || 'N/A',
      counselorName,
      s.startTime ? new Date(s.startTime).toISOString() : 'N/A',
      s.endTime ? new Date(s.endTime).toISOString() : 'N/A',
      s.status || 'CONFIRMED',
      roomLinkFor(s),
      s.cancellationReason || '',
      s.createdAt ? formatDateString(s.createdAt) : 'N/A'
    ];
  });
  downloadCSV('wellmindly-master-calendar-sessions', ['Session ID', 'Student Name', 'Student Email', 'Counselor Name', 'Scheduled Start Time', 'End Time', 'Status', 'Meeting Link', 'Cancellation Reason', 'Booked At'], rows);
};

// 7. University Contacts CSV
window.exportUniversityContactsCSV = async function() {
  let list = state.universityContacts;
  if (!list || list.length === 0) {
    try {
      const res = await apiFetch('/contacts/university?page=1&limit=200');
      if (res && res.requests) list = res.requests;
    } catch (e) {
      console.warn('Failed to prefetch university contacts for CSV:', e);
    }
  }
  const rows = (list || []).map(u => [
    u.id,
    u.universityName || 'Campus Institution',
    u.name || '',
    u.role || '',
    u.email || '',
    u.phone || 'N/A',
    (u.message || '').replace(/\r?\n/g, ' '),
    state.universityStages?.[u.id] || 'NEW',
    u.createdAt ? formatDateString(u.createdAt) : 'N/A'
  ]);
  downloadCSV('wellmindly-university-partnerships', ['Inquiry ID', 'Campus Institution', 'Contact Person', 'Official Role', 'Institutional Email', 'Phone', 'Requirements & Message', 'Partnership Pipeline Stage', 'Submission Date'], rows);
};

// 8. General Contacts CSV
window.exportGeneralContactsCSV = async function() {
  const currentSubTab = state.contactsSubTab || 'inquiries';

  if (currentSubTab === 'newsletter') {
    // The mailing list: only people who clicked the confirmation link. The server
    // filters (audience=confirmed) and answers 503 rather than guess, so a failed
    // fetch must not fall back to the unfiltered rows on screen.
    showToast('Fetching confirmed subscribers for export...', 'info');
    let confirmed = null;
    try {
      const res = await apiFetch('/contacts/general?page=1&limit=10000&type=newsletter&audience=confirmed');
      if (res && Array.isArray(res.contacts)) confirmed = res.contacts.filter(g => g.audience === 'confirmed');
    } catch (e) {
      console.warn('Failed to fetch confirmed subscribers for CSV:', e);
    }
    if (!confirmed) {
      showToast('Could not load confirmed subscribers. Nothing was exported; try again.', 'error');
      return;
    }
    const rows = confirmed.map(g => [
      g.email || '',
      g.subject || 'Waitlist: Human Counselling',
      g.verifiedAt ? formatDateString(g.verifiedAt) : '',
      g.createdAt ? formatDateString(g.createdAt) : ''
    ]);
    downloadCSV('wellmindly-newsletter-confirmed', ['Email', 'List', 'Confirmed On', 'Signed Up On'], rows);
    return;
  }

  showToast('Fetching all support inquiries for export...', 'info');
  let list = [];
  try {
    const res = await apiFetch('/contacts/general?page=1&limit=10000&type=inquiries');
    if (res && res.contacts) list = res.contacts;
  } catch (e) {
    console.warn('Failed to prefetch contacts for CSV:', e);
    list = state.generalContacts || [];
  }
  const inqList = list.filter(g => g.name !== 'Newsletter Subscriber');
  const rows = inqList.map(g => [
    g.id,
    g.name || '',
    g.email || '',
    g.subject || 'General Inquiry',
    (g.message || '').replace(/\r?\n/g, ' '),
    state.generalContactStatus?.[g.id] || 'PENDING_REPLY',
    g.createdAt ? formatDateString(g.createdAt) : 'N/A'
  ]);
  downloadCSV('wellmindly-support-inquiries', ['Inquiry ID', 'Sender Name', 'Sender Email', 'Subject', 'Message Details', 'Resolution Status', 'Submission Date'], rows);
};

// 9. Feedback Reviews CSV
window.exportFeedbackCSV = async function() {
  let list = state.feedbacks;
  if (!list || list.length === 0) {
    try {
      const res = await apiFetch('/admin/feedbacks');
      if (res && res.feedbacks) list = res.feedbacks;
    } catch (e) {
      console.warn('Failed to prefetch feedbacks for CSV:', e);
    }
  }
  const rows = (list || []).map(f => [
    f.id,
    f.student ? `${f.student.firstName || ''} ${f.student.lastName || ''}`.trim() : 'Anonymous Student',
    f.student?.email || 'N/A',
    ({ helpful: 'Helpful', not_helpful: 'Not helpful' })[getFeedbackKind(f)] || (f.rating ?? ''),
    f.category || 'General Platform',
    (f.comments || f.message || '').replace(/\r?\n/g, ' '),
    f.createdAt ? formatDateString(f.createdAt) : 'N/A'
  ]);
  downloadCSV('wellmindly-student-feedbacks', ['Feedback ID', 'Student Name', 'Student Email', 'Rating', 'Category', 'Comments', 'Submitted Date'], rows);
};

// 10. Dual Feedback Analytics CSV
window.exportDualFeedbackCSV = async function() {
  const sf = state.dualFeedback?.studentToCounselor || [];
  const cf = state.dualFeedback?.counselorToStudent || [];

  const rows = [
    ...sf.map(s => [
      'STUDENT_TO_COUNSELOR',
      s.id,
      s.session?.student ? `${s.session.student.firstName || ''} ${s.session.student.lastName || ''}`.trim() : 'Student',
      s.counselor?.user ? formatCounselorDisplayName(s.counselor.user, s.counselor.credentials) : 'Counselor',
      s.rating ?? 5,
      (s.comments || '').replace(/\r?\n/g, ' '),
      s.createdAt ? formatDateString(s.createdAt) : 'N/A'
    ]),
    ...cf.map(c => [
      'COUNSELOR_TO_STUDENT',
      c.id,
      c.counselor?.user ? formatCounselorDisplayName(c.counselor.user, c.counselor.credentials) : 'Counselor',
      c.session?.student ? `${c.session.student.firstName || ''} ${c.session.student.lastName || ''}`.trim() : 'Student',
      c.rating ?? 5,
      (c.summaryNote || '').replace(/\r?\n/g, ' '),
      c.createdAt ? formatDateString(c.createdAt) : 'N/A'
    ])
  ];
  downloadCSV('wellmindly-dual-clinical-evaluations', ['Evaluation Direction', 'Record ID', 'Evaluator', 'Recipient', 'Rating (1-5)', 'Clinical Feedback / Summary Note', 'Timestamp'], rows);
};

// 11. TalkMindly Safety & Moderation CSV
window.exportTalkMindlyCSV = async function() {
  const notes = state.flaggedData?.notes || [];
  const replies = state.flaggedData?.replies || [];

  const rows = [
    ...notes.map(n => [
      n.id,
      'COMMUNITY_NOTE',
      n.authorName || n.pseudonym || 'Anonymous Peer',
      n.moderationStatus || (n.isFlagged ? 'FLAGGED_AUTO' : 'REVIEWED'),
      n.flagReason || 'Content Safety Filter Triggered',
      (n.content || '').replace(/\r?\n/g, ' '),
      n.createdAt ? formatDateString(n.createdAt) : 'N/A'
    ]),
    ...replies.map(r => [
      r.id,
      'THREAD_REPLY',
      r.authorName || r.pseudonym || 'Anonymous Peer',
      r.moderationStatus || (r.isFlagged ? 'FLAGGED_AUTO' : 'REVIEWED'),
      r.flagReason || 'Peer Safety Heuristics Triggered',
      (r.content || '').replace(/\r?\n/g, ' '),
      r.createdAt ? formatDateString(r.createdAt) : 'N/A'
    ])
  ];
  downloadCSV('wellmindly-talkmindly-moderation-queue', ['Content ID', 'Type', 'Author / Alias', 'Status', 'Flag Reason', 'Content Snippet', 'Timestamp'], rows);
};

// 12. Student Access Control Rules CSV
window.exportAccessControlCSV = async function() {
  let domains = state.accessControl?.domains || [];
  let bypassEmails = state.accessControl?.bypassEmails || [];

  if (domains.length === 0 && bypassEmails.length === 0) {
    try {
      const res = await apiFetch('/admin/access-control');
      if (res) {
        domains = Array.isArray(res.domains) ? res.domains : [];
        bypassEmails = Array.isArray(res.bypassEmails) ? res.bypassEmails : [];
      }
    } catch (e) {
      console.warn('Failed to prefetch access control rules for CSV:', e);
    }
  }

  const rows = [
    ...domains.map(d => [
      'ALLOWED_UNIVERSITY_DOMAIN',
      d.domain || d,
      d.notes || 'Institutional Campus Domain',
      'ACTIVE_ELIGIBLE',
      d.createdAt ? formatDateString(d.createdAt) : 'N/A'
    ]),
    ...bypassEmails.map(b => [
      'BYPASS_STUDENT_EMAIL',
      b.email || b,
      b.reason || 'VIP / Support Testing Bypass',
      'ACTIVE_ELIGIBLE',
      b.createdAt ? formatDateString(b.createdAt) : 'N/A'
    ])
  ];
  downloadCSV('wellmindly-student-access-control-rules', ['Rule Type', 'Rule Identifier (Domain / Email)', 'Description / Notes', 'Status', 'Created / Updated At'], rows);
};

window.initPolicyGuide = initPolicyGuide;
window.downloadCSV = downloadCSV;




