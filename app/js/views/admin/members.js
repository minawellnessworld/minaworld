/* 관리자 → 회원 관리: 통합 상세 뷰(가입·프로그램·예약·결제·검사·훈련·상담) + 상태 관리 */
import { ROLES, GRADES, PROFILE_STATUS, CHECK_TYPES, BOOKING_STATUS, POINT_REASONS } from '../../config.js?v=2.0.58';
import {
  state, listProfiles, adminUpdateProfile, listBookings, listResults, listSessions,
  listPayments, listNotes, listPackages, listOrganizations, friendlyError, getPointSettings, listPointTransactions,
  formatBirthDate, healthSummary, parseHealthFlag, cleanHealthDetail, HEALTH_DETAIL_MAX
} from '../../store.js?v=2.0.58';
import { listMembershipsForUser } from '../../store-org.js?v=2.0.58';
import { logAudit } from '../../store-security.js?v=2.0.58';
import {
  icon, esc, fmtKRW, fmtDate, fmtDateTime, toast, badge, openSheet, closeSheet, noticeBox, loadingBlock, setBusy
} from '../../ui.js?v=2.0.58';

function opt(value, label, selected) {
  return '<option value="' + esc(value) + '"' + (selected === value ? ' selected' : '') + '>' + esc(label) + '</option>';
}

function statusTone(status) {
  if (status === 'suspended') return 'red';
  if (status === 'withdrawn') return 'neutral';
  return 'green';
}

function table(headers, rows) {
  return '<div class="table-scroll"><table class="data-table"><thead><tr>' +
    headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') +
    '</tr></thead><tbody>' + rows + '</tbody></table></div>';
}

function emptyRow(cols, text) {
  return '<tr><td colspan="' + cols + '" class="table-empty">' + esc(text) + '</td></tr>';
}

/* ------------------------------------------------- 상담용 건강정보 (v2.0.58)
   관리자 목록·상세에서 질병·복용약을 배지 + 요약으로 보여 줍니다. */
function healthBadge(summary) {
  if (summary === '-') return '<span class="muted small">미입력</span>';
  if (summary === '없음') return badge('없음', 'neutral');
  return badge('있음', 'yellow');
}

function healthLine(label, has, detail) {
  var summary = healthSummary(has, detail);
  var text = summary.indexOf('있음 · ') === 0 ? summary.slice('있음 · '.length) : '';
  var shortText = text.length > 24 ? text.slice(0, 24) + '…' : text;
  return '<span class="muted small">' + esc(label) + '</span> ' + healthBadge(summary) +
    (shortText ? ' <span class="muted small" title="' + esc(text) + '">' + esc(shortText) + '</span>' : '');
}

/* ------------------------------------------- 질병·복용약 수정 탭 (v2.0.58)
   통합 보기 시트에서 관리자가 질병·복용약 정보를 직접 입력·수정합니다.
   마이페이지(account.js)의 healthFieldHtml 과 같은 '없음/있음' 칩 라디오 구조를 씁니다. */
function mdHealthFieldHtml(prefix, label, placeholder, has, detail) {
  var yes = parseHealthFlag(has) === true;
  return '<div class="field">' +
    '<span class="field-label">' + esc(label) + '</span>' +
    '<div class="chip-radio-group">' +
      '<label class="chip-radio"><input type="radio" name="' + prefix + '" id="' + prefix + '-no" value="no"' + (yes ? '' : ' checked') + '><span>없음</span></label>' +
      '<label class="chip-radio"><input type="radio" name="' + prefix + '" id="' + prefix + '-yes" value="yes"' + (yes ? ' checked' : '') + '><span>있음</span></label>' +
    '</div>' +
    '<input type="text" id="' + prefix + '-detail" class="health-detail' + (yes ? '' : ' is-hidden') + '" maxlength="' + HEALTH_DETAIL_MAX + '"' +
      ' value="' + esc(yes ? (detail || '') : '') + '" placeholder="' + esc(placeholder) + '">' +
  '</div>';
}

function mdHealthEditPaneHtml(profile) {
  var p = profile || {};
  return '<div class="md-pane is-hidden" data-md-pane="edit">' +
    '<p class="muted small">상담 중 확인한 회원의 질병·복용약 정보를 관리자가 직접 입력·수정합니다. 저장한 내용은 회원의 마이페이지에도 표시됩니다.</p>' +
    '<div class="md-health-form">' +
      mdHealthFieldHtml('md-disease', '현재 앓고 있는 질병 · 진단 이력', '예: 고혈압, 불면증, 우울감 등', p.has_disease, p.disease_detail) +
      mdHealthFieldHtml('md-medication', '현재 복용 중인 약', '예: 혈압약, 수면제, 영양제 등', p.has_medication, p.medication_detail) +
      '<div class="md-health-actions">' +
        '<button type="button" class="btn btn-primary" id="md-health-save">저장</button>' +
        '<button type="button" class="btn btn-ghost" id="md-health-cancel">취소</button>' +
      '</div>' +
      '<div class="md-health-note">' + noticeBox('질병·복용약 정보는 상담 참고용으로만 쓰고 의료 진단·치료에 사용하지 않습니다. “없음”을 선택하면 상세 내용은 비워진 채로 저장됩니다.', 'neutral') + '</div>' +
    '</div>' +
  '</div>';
}

/* 통합 보기 시트의 탭 전환 · 건강정보 저장 핸들러 */
function bindMemberHealthEdit(body, profile) {
  function showTab(name) {
    var tabs = body.querySelectorAll('[data-md-tab]');
    for (var t = 0; t < tabs.length; t++) {
      var on = tabs[t].getAttribute('data-md-tab') === name;
      tabs[t].classList.toggle('is-active', on);
      tabs[t].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    var panes = body.querySelectorAll('[data-md-pane]');
    for (var q = 0; q < panes.length; q++) {
      panes[q].classList.toggle('is-hidden', panes[q].getAttribute('data-md-pane') !== name);
    }
    body.scrollTop = 0;
  }

  var tabButtons = body.querySelectorAll('[data-md-tab]');
  for (var i = 0; i < tabButtons.length; i++) {
    tabButtons[i].addEventListener('click', function () { showTab(this.getAttribute('data-md-tab')); });
  }
  var tabLinks = body.querySelectorAll('[data-md-tab-link]');
  for (var j = 0; j < tabLinks.length; j++) {
    tabLinks[j].addEventListener('click', function () { showTab(this.getAttribute('data-md-tab-link')); });
  }

  function bindToggle(name, detailSelector) {
    var radios = body.querySelectorAll('input[name="' + name + '"]');
    var detail = body.querySelector(detailSelector);
    if (!detail) return;
    for (var r = 0; r < radios.length; r++) {
      radios[r].addEventListener('change', function () {
        var isYes = this.checked && this.value === 'yes';
        detail.classList.toggle('is-hidden', !isYes);
        if (!isYes) detail.value = '';
        else detail.focus();
      });
    }
  }
  bindToggle('md-disease', '#md-disease-detail');
  bindToggle('md-medication', '#md-medication-detail');

  function flagOn(name) {
    var yes = body.querySelector('#' + name + '-yes');
    return Boolean(yes && yes.checked);
  }
  function detailValue(selector) {
    var input = body.querySelector(selector);
    return input && !input.classList.contains('is-hidden') ? cleanHealthDetail(input.value, true) : '';
  }
  function fillForm() {
    var diseaseYes = parseHealthFlag(profile.has_disease) === true;
    var medicationYes = parseHealthFlag(profile.has_medication) === true;
    var dNo = body.querySelector('#md-disease-no');
    var dYes = body.querySelector('#md-disease-yes');
    var dDetail = body.querySelector('#md-disease-detail');
    if (dNo) dNo.checked = !diseaseYes;
    if (dYes) dYes.checked = diseaseYes;
    if (dDetail) {
      dDetail.value = diseaseYes ? String(profile.disease_detail || '') : '';
      dDetail.classList.toggle('is-hidden', !diseaseYes);
    }
    var mNo = body.querySelector('#md-medication-no');
    var mYes = body.querySelector('#md-medication-yes');
    var mDetail = body.querySelector('#md-medication-detail');
    if (mNo) mNo.checked = !medicationYes;
    if (mYes) mYes.checked = medicationYes;
    if (mDetail) {
      mDetail.value = medicationYes ? String(profile.medication_detail || '') : '';
      mDetail.classList.toggle('is-hidden', !medicationYes);
    }
  }
  fillForm();

  var cancelBtn = body.querySelector('#md-health-cancel');
  if (cancelBtn) cancelBtn.addEventListener('click', function () {
    fillForm();
    showTab('info');
  });

  var saveBtn = body.querySelector('#md-health-save');
  if (!saveBtn) return;
  saveBtn.addEventListener('click', async function () {
    var hasDisease = flagOn('md-disease');
    var hasMedication = flagOn('md-medication');
    var patch = {
      has_disease: hasDisease,
      disease_detail: hasDisease ? detailValue('#md-disease-detail') : '',
      has_medication: hasMedication,
      medication_detail: hasMedication ? detailValue('#md-medication-detail') : ''
    };
    setBusy(saveBtn, true, '저장 중');
    try {
      var updated = await adminUpdateProfile(profile.id, patch);
      var saved = updated || patch;
      profile.has_disease = saved.has_disease !== undefined ? saved.has_disease : patch.has_disease;
      profile.disease_detail = saved.disease_detail !== undefined ? saved.disease_detail : patch.disease_detail;
      profile.has_medication = saved.has_medication !== undefined ? saved.has_medication : patch.has_medication;
      profile.medication_detail = saved.medication_detail !== undefined ? saved.medication_detail : patch.medication_detail;

      var dCell = body.querySelector('#md-health-disease');
      if (dCell) dCell.textContent = healthSummary(profile.has_disease, profile.disease_detail);
      var mCell = body.querySelector('#md-health-medication');
      if (mCell) mCell.textContent = healthSummary(profile.has_medication, profile.medication_detail);

      var rowCell = document.querySelector('[data-member-row="' + profile.id + '"] .health-cell');
      if (rowCell) {
        rowCell.innerHTML = healthLine('질병', profile.has_disease, profile.disease_detail) + '<br>' +
          healthLine('복용약', profile.has_medication, profile.medication_detail);
      }

      await logAudit({
        action: 'member_health_updated',
        target_table: 'profiles',
        target_id: profile.id,
        detail: { has_disease: profile.has_disease, has_medication: profile.has_medication }
      });
      toast('질병·복용약 정보가 저장되었습니다.', 'success');
      setBusy(saveBtn, false);
      fillForm();
      showTab('info');
    } catch (err) {
      toast(friendlyError(err), 'error');
      setBusy(saveBtn, false);
    }
  });
}

export async function build(ctx) {
  var profiles = [];
  var bookings = [];
  var results = [];
  var sessions = [];
  var orgs = [];
  var packages = [];
  var krwPerPoint = 10;
  var writable = state.profile && (state.profile.role === 'admin' || state.profile.role === 'super_admin');
  var loadError = '';

  try {
    var loaded = await Promise.all([listProfiles(), listBookings(), listResults(), listSessions(), listOrganizations(), listPackages()]);
    profiles = loaded[0] || [];
    bookings = loaded[1] || [];
    results = loaded[2] || [];
    sessions = loaded[3] || [];
    orgs = loaded[4] || [];
    packages = loaded[5] || [];
  } catch (err) {
    loadError = friendlyError(err);
  }
  try {
    var pts = await getPointSettings();
    krwPerPoint = Math.max(1, Number(pts && pts.krw_per_point ? pts.krw_per_point : 10));
  } catch (err) { krwPerPoint = 10; }

  function orgName(id) {
    for (var i = 0; i < orgs.length; i++) if (String(orgs[i].id) === String(id)) return orgs[i].name;
    return '';
  }

  /* 탈퇴 회원은 기본 목록에서 숨깁니다 (v2.0.58). 검색·상세의 이름 매핑용 profiles 원본은 그대로 둡니다. */
  var visibleProfiles = profiles.filter(function (p) { return p.status !== 'withdrawn'; });
  var rows = visibleProfiles.map(function (p) {
    var bookingCount = bookings.filter(function (b) { return String(b.user_id) === String(p.id); }).length;
    var resultCount = results.filter(function (r) { return String(r.user_id) === String(p.id); }).length;
    var sessionCount = sessions.filter(function (s) { return String(s.user_id) === String(p.id); }).length;
    var isWithdrawn = p.status === 'withdrawn';
    return '<tr data-member-row="' + esc(p.id) + '"' + (isWithdrawn ? ' class="is-dim"' : '') + '>' +
      '<td><strong>' + esc(p.full_name || '-') + '</strong>' +
        '<br><span class="muted small">생년월일 ' + esc(formatBirthDate(p.birth_date) || '-') + '</span>' +
        '<br><span class="muted small">' + esc(p.phone || '-') + '</span></td>' +
      '<td class="health-cell">' +
        healthLine('질병', p.has_disease, p.disease_detail) + '<br>' +
        healthLine('복용약', p.has_medication, p.medication_detail) + '</td>' +
      '<td>' + (writable
        ? '<select data-role="' + esc(p.id) + '">' + Object.keys(ROLES).map(function (role) { return opt(role, ROLES[role], p.role); }).join('') + '</select>'
        : esc(ROLES[p.role] || p.role || '')) +
        (p.staff_role ? '<br><span class="muted small">' + esc(p.staff_role) + '</span>' : '') + '</td>' +      '<td>' + (writable
        ? '<select data-grade="' + esc(p.id) + '">' + Object.keys(GRADES).map(function (g) { return opt(g, g, p.member_grade); }).join('') + '</select>'
        : esc(p.member_grade || '')) + '</td>' +
      '<td>' + (writable
        ? '<select data-status="' + esc(p.id) + '">' + Object.keys(PROFILE_STATUS).map(function (s) { return opt(s, PROFILE_STATUS[s], p.status || 'active'); }).join('') + '</select>'
        : badge(PROFILE_STATUS[p.status || 'active'], statusTone(p.status))) + '</td>' +
      '<td class="muted small">포인트 <strong>' + Number(p.points_balance || 0) + 'P</strong><br>예약 ' + bookingCount + ' · 검사 ' + resultCount + ' · 훈련 ' + sessionCount + '</td>' +
      '<td class="muted small">' + fmtDate(p.created_at) + '</td>' +
      '<td><button type="button" class="btn btn-ghost btn-xs" data-detail="' + esc(p.id) + '">통합 보기</button></td>' +
    '</tr>';
  }).join('');

  var activeCount = visibleProfiles.filter(function (p) { return (p.status || 'active') === 'active'; }).length;
  var suspended = visibleProfiles.filter(function (p) { return p.status === 'suspended'; }).length;
  var withdrawn = profiles.filter(function (p) { return p.status === 'withdrawn'; }).length;

  var html =
    (loadError ? noticeBox(esc(loadError), 'warn') : '') +
    '<div class="stat-grid">' +
      '<div class="stat-card tone-navy"><span class="stat-label">전체 회원</span><strong class="stat-value">' + visibleProfiles.length + '명</strong><span class="stat-sub">탈퇴 제외 · 이용 중 ' + activeCount + '명</span></div>' +
      '<div class="stat-card tone-ivory"><span class="stat-label">이용 정지</span><strong class="stat-value">' + suspended + '명</strong><span class="stat-sub">상태 관리</span></div>' +
      '<div class="stat-card tone-ivory"><span class="stat-label">탈퇴</span><strong class="stat-value">' + withdrawn + '명</strong><span class="stat-sub">목록에서 숨김</span></div>' +
      '<div class="stat-card tone-gold"><span class="stat-label">기관 소속</span><strong class="stat-value">' + visibleProfiles.filter(function (p) { return p.org_id; }).length + '명</strong><span class="stat-sub">제휴 연결</span></div>' +
    '</div>' +
    '<section class="admin-section">' +
      '<div class="admin-toolbar">' +
        '<input type="search" id="member-search" placeholder="이름 · 생년월일 · 휴대폰번호 · 질병 · 복용약 검색">' +
        '<span class="muted small">총 ' + visibleProfiles.length + '명</span>' +
      '</div>' +
      table(['회원', '상담 정보', '권한', '등급', '상태', '이용 이력', '가입일', ''], rows || emptyRow(8, '회원이 없습니다.')) +
      noticeBox('회원의 <strong>질병·복용약</strong>은 가입과 마이페이지에서 본인이 입력한 상담 참고 정보입니다(미입력은 화면에 미입력). 상담 시 참고용으로만 쓰고, 의료 진단·치료에 사용하지 않습니다.', 'neutral') +
      noticeBox('회원 상태를 <strong>이용 정지</strong>로 바꾸면 로그인 후 주요 기능 이용이 제한됩니다. <strong>탈퇴</strong>는 회원이 직접 탈퇴 RPC로 처리하며 개인정보가 비식별화되고, 탈퇴 회원은 이 목록과 회원 선택 목록에 표시되지 않습니다.', 'neutral') +
    '</section>';

  return {
    html: html,
    bind: function (el) {
      var search = el.querySelector('#member-search');
      if (search) {
        search.addEventListener('input', function () {
          var needle = this.value.toLowerCase();
          var trs = el.querySelectorAll('[data-member-row]');
          for (var i = 0; i < trs.length; i++) {
            trs[i].style.display = trs[i].textContent.toLowerCase().indexOf(needle) >= 0 ? '' : 'none';
          }
        });
      }

      function profileById(id) {
        for (var i = 0; i < profiles.length; i++) if (String(profiles[i].id) === String(id)) return profiles[i];
        return null;
      }

      async function change(id, patch, action, message) {
        try {
          await adminUpdateProfile(id, patch);
          await logAudit({ action: action, target_table: 'profiles', target_id: id, detail: patch });
          toast(message, 'success');
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } catch (err) {
          toast(friendlyError(err), 'error');
        }
      }

      var roleSelects = el.querySelectorAll('[data-role]');
      for (var i = 0; i < roleSelects.length; i++) {
        roleSelects[i].addEventListener('change', function () {
          change(this.getAttribute('data-role'), { role: this.value }, 'member_role_changed', '권한이 변경되었습니다.');
        });
      }
      var gradeSelects = el.querySelectorAll('[data-grade]');
      for (var g = 0; g < gradeSelects.length; g++) {
        gradeSelects[g].addEventListener('change', function () {
          change(this.getAttribute('data-grade'), { member_grade: this.value }, 'member_role_changed', '회원 등급이 변경되었습니다.');
        });
      }
      var statusSelects = el.querySelectorAll('[data-status]');
      for (var s = 0; s < statusSelects.length; s++) {
        statusSelects[s].addEventListener('change', function () {
          change(this.getAttribute('data-status'), { status: this.value }, 'member_status_changed', '회원 상태가 변경되었습니다.');
        });
      }

      var detailButtons = el.querySelectorAll('[data-detail]');
      for (var d = 0; d < detailButtons.length; d++) {
        detailButtons[d].addEventListener('click', function () {
          var id = this.getAttribute('data-detail');
          openMemberDetail(id, profileById(id), orgs, writable);
        });
      }
    }
  };
}

async function openMemberDetail(userId, profile, orgs, canEditHealth) {
  openSheet({
    title: profile ? (profile.full_name || '회원') : '회원 상세',
    subtitle: profile ? (formatBirthDate(profile.birth_date) || '생년월일 미입력') + ' · ' + (profile.phone || '휴대폰번호 미입력') : '',
    wide: true,
    content: '<div id="md-body">' + loadingBlock('통합 이력을 불러오는 중') + '</div>',
    footer: '<button type="button" class="btn btn-primary" data-close>닫기</button>',
    onMount: async function (el) {
      var close = el.querySelector('[data-close]');
      if (close) close.addEventListener('click', function () { closeSheet(); });
      var body = el.querySelector('#md-body');
      try {
        var loaded = await Promise.all([
          listBookings(userId), listPayments(userId), listResults(userId),
          listSessions(userId), listNotes(userId), listPackages(userId)
        ]);
        var myMemberships = [];
        try { myMemberships = await listMembershipsForUser(userId); } catch (err) { myMemberships = []; }

        var bookings = loaded[0] || [];
        var payments = loaded[1] || [];
        var results = loaded[2] || [];
        var sessions = loaded[3] || [];
        var notes = loaded[4] || [];
        var packages = loaded[5] || [];

        var orgName = '';
        for (var i = 0; i < orgs.length; i++) if (String(orgs[i].id) === String(profile ? profile.org_id : '')) orgName = orgs[i].name;

        var paidTotal = payments.reduce(function (sum, p) { return p.status === 'paid' ? sum + Number(p.amount || 0) : sum; }, 0);

        var myPoints = profile && profile.points_balance !== undefined && profile.points_balance !== null ? Number(profile.points_balance) : 0;
        var krw = 10;
        try {
          var ps = await getPointSettings();
          krw = Math.max(1, Number(ps && ps.krw_per_point ? ps.krw_per_point : 10));
        } catch (err) { krw = 10; }
        var myPointTxs = [];
        try { myPointTxs = await listPointTransactions(userId, 8); } catch (err) { myPointTxs = []; }

        var canEditHealthForm = Boolean(canEditHealth && profile);
        var healthEditBtn = canEditHealthForm
          ? '<button type="button" class="md-health-edit-btn" data-md-tab-link="edit">수정</button>'
          : '';
        var mdTabsHtml = canEditHealthForm
          ? '<div class="md-tabs" role="tablist" aria-label="회원 통합 보기 탭">' +
              '<button type="button" class="md-tab is-active" data-md-tab="info" role="tab" aria-selected="true">기본 · 상담 정보</button>' +
              '<button type="button" class="md-tab" data-md-tab="edit" role="tab" aria-selected="false">질병 · 복용약 수정</button>' +
            '</div>'
          : '';

        body.innerHTML =
          mdTabsHtml +
          '<div class="md-pane" data-md-pane="info">' +
          '<div class="detail-grid">' +
            '<div class="detail-cell"><span>이름</span><strong>' + esc(profile ? (profile.full_name || '-') : '-') + '</strong></div>' +
            '<div class="detail-cell"><span>생년월일</span><strong>' + esc(profile ? (formatBirthDate(profile.birth_date) || '-') : '-') + '</strong></div>' +
            '<div class="detail-cell"><span>휴대폰번호</span><strong>' + esc(profile ? (profile.phone || '-') : '-') + '</strong></div>' +
            '<div class="detail-cell is-wide"><div class="md-health-head"><span>질병 유무 · 내용</span>' + healthEditBtn + '</div><strong id="md-health-disease">' + esc(profile ? healthSummary(profile.has_disease, profile.disease_detail) : '-') + '</strong></div>' +
            '<div class="detail-cell is-wide"><div class="md-health-head"><span>복용 중인 약</span>' + healthEditBtn + '</div><strong id="md-health-medication">' + esc(profile ? healthSummary(profile.has_medication, profile.medication_detail) : '-') + '</strong></div>' +
            '<div class="detail-cell"><span>가입일</span><strong>' + fmtDate(profile ? profile.created_at : '') + '</strong></div>' +
            '<div class="detail-cell"><span>권한</span><strong>' + esc(ROLES[profile ? profile.role : ''] || '') + '</strong></div>' +
            '<div class="detail-cell"><span>등급</span><strong>' + esc(profile ? profile.member_grade : '') + '</strong></div>' +
            '<div class="detail-cell"><span>상태</span><strong>' + esc(PROFILE_STATUS[profile ? (profile.status || 'active') : 'active']) + '</strong></div>' +
            '<div class="detail-cell"><span>소속 기관</span><strong>' + esc(orgName || '없음') + '</strong></div>' +
            '<div class="detail-cell"><span>누적 결제</span><strong>' + fmtKRW(paidTotal) + '</strong></div>' +
            '<div class="detail-cell"><span>보유 포인트</span><strong>' + myPoints + 'P</strong><span class="muted small">' + fmtKRW(myPoints * krw) + ' 상당</span></div>' +
          '</div>' +

          '<h4 class="admin-h4">이용 프로그램 ' + packages.length + '개</h4>' +
          (packages.length
            ? packages.map(function (p) {
                return '<div class="mini-row"><span>' + esc(p.package_name) + '</span><strong>' +
                  Math.max(0, Number(p.total_sessions || 0) - Number(p.used_sessions || 0)) + ' / ' + p.total_sessions + '회 남음</strong>' +
                  badge(p.status === 'completed' ? '완료' : p.status === 'expired' ? '만료' : '진행 중', p.status === 'active' ? 'green' : 'neutral') + '</div>';
              }).join('')
            : '<p class="muted small">이용 중인 프로그램이 없습니다.</p>') +

          '<h4 class="admin-h4">예약 ' + bookings.length + '건</h4>' +
          (bookings.length
            ? bookings.slice(0, 12).map(function (b) {
                return '<div class="mini-row"><span>' + fmtDate(b.preferred_date) + ' ' + esc(b.preferred_time) + '</span><strong>' + esc(b.program_title) + '</strong>' +
                  badge(BOOKING_STATUS[b.status] || b.status, b.status === 'completed' ? 'green' : b.status === 'canceled' || b.status === 'noshow' ? 'red' : 'yellow') + '</div>';
              }).join('')
            : '<p class="muted small">예약이 없습니다.</p>') +

          '<h4 class="admin-h4">결제 ' + payments.length + '건</h4>' +
          (payments.length
            ? payments.map(function (p) {
                return '<div class="mini-row"><span>' + fmtDate(p.created_at) + '</span><strong>' + esc(p.title) + '</strong>' +
                  fmtKRW(p.amount) + badge(p.status === 'paid' ? '결제 완료' : p.status === 'refunded' ? '환불' : '대기', p.status === 'paid' ? 'green' : p.status === 'refunded' ? 'red' : 'yellow') + '</div>';
              }).join('')
            : '<p class="muted small">결제 내역이 없습니다.</p>') +

          '<h4 class="admin-h4">검사 결과 ' + results.length + '건</h4>' +
          (results.length
            ? results.map(function (r) {
                return '<div class="mini-row"><span>' + fmtDate(r.measured_at) + '</span><strong>' + esc(CHECK_TYPES[r.check_type] || r.check_type) + '</strong>' +
                  badge(r.is_public === false ? '비공개' : '공개', r.is_public === false ? 'neutral' : 'green') +
                  (r.file_path ? badge('결과지', 'navy') : '') + '</div>';
              }).join('')
            : '<p class="muted small">검사 결과가 없습니다.</p>') +

          '<h4 class="admin-h4">뉴로피드백 ' + sessions.length + '회</h4>' +
          (sessions.length
            ? sessions.map(function (s) {
                var d = s.session_details || {};
                var detail = '';
                if (d.exercises && d.exercises.length) {
                  var sPart = d.total_score_s === null || d.total_score_s === undefined ? '-' : d.total_score_s;
                  var pPart = d.total_points_p === null || d.total_points_p === undefined ? '-' : d.total_points_p;
                  detail = ' · ' + d.exercises.length + '단계 ' + sPart + 'S/' + pPart + 'P';
                }
                return '<div class="mini-row"><span>' + (s.session_no || '') + '회 · ' + fmtDate(s.trained_at) + detail + '</span><strong>' + esc(s.protocol || '') + '</strong>' +
                  (s.counselor_name ? '<em class="muted small">' + esc(s.counselor_name) + '</em>' : '') + '</div>';
              }).join('')
            : '<p class="muted small">훈련 기록이 없습니다.</p>') +

          '<h4 class="admin-h4">상담 기록 ' + notes.length + '건</h4>' +
          (notes.length
            ? notes.map(function (n) {
                return '<div class="mini-row"><span>' + fmtDateTime(n.created_at) + '</span><strong>' + esc(n.memo) + '</strong></div>';
              }).join('')
            : '<p class="muted small">상담 기록이 없습니다.</p>') +

          '<h4 class="admin-h4">포인트 내역 ' + myPointTxs.length + '건</h4>' +
          (myPointTxs.length
            ? myPointTxs.map(function (tx) {
                var plus = Number(tx.delta) > 0;
                return '<div class="mini-row"><span>' + fmtDate(tx.created_at) + ' · ' + esc(POINT_REASONS[tx.reason] || tx.reason || '') + '</span>' +
                  '<strong class="' + (plus ? 'point-plus' : 'point-minus') + '">' + (plus ? '+' : '') + Number(tx.delta) + 'P</strong>' +
                  '<em class="muted small">잔액 ' + Number(tx.balance_after || 0) + 'P</em></div>';
              }).join('')
            : '<p class="muted small">포인트 내역이 없습니다.</p>') +

          '<h4 class="admin-h4">기관 소속 ' + myMemberships.length + '건</h4>' +
          (myMemberships.length
            ? myMemberships.map(function (m) {
                return '<div class="mini-row"><span>' + fmtDate(m.created_at) + '</span><strong>' + esc((m.organizations && m.organizations.name) || '기관') + '</strong>' +
                  badge(m.status === 'approved' ? '소속 승인' : m.status === 'pending' ? '대기' : '거절', m.status === 'approved' ? 'green' : m.status === 'pending' ? 'yellow' : 'neutral') +
                  badge(m.share_brain_results ? '결과 공유' : '공유 안 함', m.share_brain_results ? 'green' : 'neutral') + '</div>';
              }).join('')
            : '<p class="muted small">기관 소속이 없습니다.</p>') +
          '</div>' +
          (canEditHealthForm ? mdHealthEditPaneHtml(profile) : '');

        if (canEditHealthForm) bindMemberHealthEdit(body, profile);
      } catch (err) {
        body.innerHTML = noticeBox(friendlyError(err), 'warn');
      }
    }
  });
}
