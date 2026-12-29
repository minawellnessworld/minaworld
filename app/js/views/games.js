/* S11. BRAIN GAME — 두뇌게임 11종 + 최고기록·연속 출석(스트릭)
   ---------------------------------------------------------------------
   · 저장·표시하는 값은 본인이 실제로 플레이한 기록뿐입니다.
     (최고기록 · 최근기록 · 오늘 완료 · 연속 플레이 일수 / 타인 비교·뇌나이 없음)
   · 로그인 회원이 KST 하루에 게임을 1판 이상 완료하면 그날 최초 1회만
     두뇌게임 출석 포인트(+5P)가 서버 트리거로 적립됩니다. (2판째부터는 미적립 · 게스트 미적립)
   · 타이머(setTimeout/setInterval)와 애니메이션(requestAnimationFrame)은
     게임 종료·다른 화면 이동(destroy) 시 모두 정리합니다.
   · 게임 개수는 config.js 의 BRAIN_GAMES 길이를 그대로 따릅니다.
   · '오늘 챌린지' 완주 목표는 Math.min(4, 게임 수) — 게임이 늘어도 하루 부담은 4종.
   ===================================================================== */
import { BRAIN_GAMES, brainGameMeta, brainGameScoreText } from '../config.js?v=2.0.58';
import {
  state, listBrainGameLogs, saveBrainGameLog, computeBrainGameStats, friendlyError, getBrainGameAttendanceToday
} from '../store.js?v=2.0.58';
import { icon, esc, toast, go, noticeBox } from '../ui.js?v=2.0.58';
import { sfx, unlockSfx, sfxToggleHtml, bindSfxToggles } from '../game-sfx.js?v=2.0.58';

var WEEK_SHORT = ['일', '월', '화', '수', '목', '금', '토'];

var STROOP_COLORS = [
  { name: '빨강', ink: '#B4453F' },
  { name: '파랑', ink: '#1F4E9C' },
  { name: '초록', ink: '#1F7A5A' },
  { name: '노랑', ink: '#C98A0B' }
];

/* ---------------------------------------------------------------- timers */
var timers = [];
var rafId = 0;
/* 드래그 앤 드롭처럼 게임 밖(window/document)에 붙인 리스너의 정리 함수 —
   destroy()·게임 종료·화면 이동 시 확실히 떼어 냅니다. */
var activeDragCancel = null;

function cancelActiveDrag() {
  if (typeof activeDragCancel === 'function') {
    var fn = activeDragCancel;
    activeDragCancel = null;
    try { fn(); } catch (err) { /* 이미 정리된 경우 무시 */ }
  }
}

function later(fn, ms) {
  var id = setTimeout(function () {
    timers = timers.filter(function (t) { return t !== id; });
    fn();
  }, ms);
  timers.push(id);
  return id;
}

function every(fn, ms) {
  var id = setInterval(fn, ms);
  timers.push(id);
  return id;
}

/* requestAnimationFrame 루프 — 한 프레임만 예약하고, 끝나면 스스로 다시 예약합니다. */
function frame(fn) {
  rafId = requestAnimationFrame(fn);
  return rafId;
}

function stopFrames() {
  if (rafId) {
    window.cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function clearAllTimers() {
  for (var i = 0; i < timers.length; i++) {
    clearTimeout(timers[i]);
    clearInterval(timers[i]);
  }
  timers = [];
  stopFrames();
}

export function destroy() {
  clearAllTimers();
  cancelActiveDrag();
}

/* ----------------------------------------------------------------- html */
function weekHtml(stats) {
  return stats.last7Days.map(function (d) {
    return '<span class="bg-week-day' + (d.played ? ' is-on' : '') + '" title="' + esc(d.date) + '">' +
      '<span class="bg-week-dot"></span>' +
      '<span class="bg-week-num">' + WEEK_SHORT[d.weekday] + '</span>' +
    '</span>';
  }).join('');
}

/* 두뇌게임 출석 포인트 상태 문구 — 허브 상단 · 오늘 챌린지 카드 공용 */
function attendRewardOf(attendance) {
  var n = attendance && attendance.reward !== undefined && attendance.reward !== null ? Number(attendance.reward) : 5;
  return isFinite(n) && n >= 0 ? n : 5;
}

function attendText(attendance, loggedIn) {
  var reward = attendRewardOf(attendance);
  if (!loggedIn) return '로그인하면 하루 첫 두뇌게임에 +' + reward + 'P 출석 적립';
  if (attendance && attendance.awarded) return '오늘 게임 출석 +' + reward + 'P 적립 완료';
  return '1판만 완료하면 +' + reward + 'P 출석 적립';
}

function boardHtml(stats, attendance) {
  var total = stats.gameCount || BRAIN_GAMES.length;
  var goal = stats.todayGoal || Math.min(4, total);
  var done = Math.min(stats.todayCount, goal);
  var pct = goal ? Math.round((done / goal) * 100) : 0;
  var complete = stats.todayCount >= goal;
  var loggedIn = !!state.session;
  var awarded = loggedIn && !!(attendance && attendance.awarded);
  return '<div class="bg-board-inner">' +
    '<div class="bg-streak">' +
      '<span class="bg-streak-ico">' + icon('flame', 22) + '</span>' +
      '<span class="bg-streak-body">' +
        '<strong>' + (stats.streakDays > 0 ? stats.streakDays + '일 연속 플레이' : '오늘 첫 판을 시작해 보세요') + '</strong>' +
        '<span>' + (stats.streakDays > 0 ? '하루 한 판이면 기록이 이어집니다' : total + '종 두뇌게임 · 1~2분이면 충분해요') + '</span>' +
      '</span>' +
      '<span class="bg-streak-total">누적<strong>' + stats.totalPlays + '</strong>판</span>' +
    '</div>' +
    '<div class="bg-today">' +
      '<div class="bg-today-head"><strong>오늘 챌린지</strong><span>' + done + '/' + goal + ' 완료</span></div>' +
      '<div class="bg-progress"><span class="bg-progress-bar" style="width:' + pct + '%"></span></div>' +
      '<div class="bg-week" aria-label="최근 7일 플레이 기록">' + weekHtml(stats) + '</div>' +
      '<div class="bg-attend' + (awarded ? ' is-done' : '') + '">' +
        icon(awarded ? 'check' : 'coin', 14) +
        '<span>' + esc(attendText(attendance, loggedIn)) + '</span>' +
      '</div>' +
    '</div>' +
    (complete
      ? '<div class="bg-complete">' + icon('trophy', 18) +
          '<span><strong>오늘의 두뇌 워밍업 ' + goal + '종 완주!</strong><span>내일도 한 판씩 이어가면 연속 기록이 늘어납니다.</span></span>' +
        '</div>'
      : '') +
    (!state.session
      ? '<div class="bg-guest">' + icon('user', 16) +
          '<span>로그인하면 최고기록과 연속 플레이 일수가 내 계정에 저장됩니다.</span>' +
          '<button type="button" class="btn btn-ghost btn-sm" id="bg-login">로그인</button>' +
        '</div>'
      : '') +
  '</div>';
}

/* 게임 선택 카드의 예시 그림 — 게임별 미니 플레이 프리뷰 (인라인 SVG 84×68, 바깥 배경은 CSS 톤) */
function previewSvg(inner) {
  return '<svg class="bg-game-thumb-svg" viewBox="0 0 84 68" width="84" height="68" aria-hidden="true" focusable="false">' + inner + '</svg>';
}

var BB_PREVIEW_COLORS = { a: '#E4694F', b: '#F5B82E', c: '#3E9E8A', d: '#4A7BC4', e: '#8B6BC7' };

var GAME_PREVIEWS = {
  /* 1) 순서 기억 — 3×3 격자 + 켜진 불빛 1·2·3 + 연결선 */
  memory_seq: function () {
    var out = '';
    for (var r = 0; r < 3; r++) {
      for (var c = 0; c < 3; c++) {
        out += '<rect x="' + (14 + c * 20) + '" y="' + (5 + r * 20) + '" width="16" height="16" rx="5" ' +
          'fill="rgba(255,255,255,.13)" stroke="rgba(255,255,255,.2)"/>';
      }
    }
    out += '<path d="M22 13 42 33 62 53" fill="none" stroke="#F5B82E" stroke-width="1.6" stroke-dasharray="3 2.4" stroke-linecap="round"/>';
    var lit = [[22, 13, '1'], [42, 33, '2'], [62, 53, '3']];
    for (var i = 0; i < lit.length; i++) {
      out += '<rect x="' + (lit[i][0] - 8) + '" y="' + (lit[i][1] - 8) + '" width="16" height="16" rx="5" fill="#F5B82E"/>' +
        '<text x="' + lit[i][0] + '" y="' + (lit[i][1] + 3.4) + '" text-anchor="middle" font-size="9" font-weight="800" fill="#241A02">' + lit[i][2] + '</text>';
    }
    return out;
  },
  /* 2) 색깔 vs 글자 — 파란 잉크 '빨강' + 색상 버튼 4개 */
  stroop_color: function () {
    var dots = [['#B4453F', 18], ['#1F4E9C', 34], ['#1F7A5A', 50], ['#C98A0B', 66]];
    var out = '<rect x="8" y="6" width="68" height="33" rx="9" fill="#FFFFFF"/>' +
      '<text x="42" y="29" text-anchor="middle" font-size="17" font-weight="900" letter-spacing="-0.6" fill="#1F4E9C">빨강</text>';
    for (var i = 0; i < dots.length; i++) {
      out += '<circle cx="' + dots[i][1] + '" cy="54" r="6.5" fill="' + dots[i][0] + '"' +
        (i === 1 ? ' stroke="#FFFFFF" stroke-width="2"' : ' opacity=".88"') + '/>';
    }
    return out;
  },
  /* 3) 1→25 숫자 터치 — 1·2·3 이 골드로 눌린 미니 숫자판 */
  number_grid: function () {
    var out = '';
    var nums = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    for (var i = 0; i < nums.length; i++) {
      var r = Math.floor(i / 3);
      var c = i % 3;
      var x = 13 + c * 20;
      var y = 5 + r * 20;
      var hit = nums[i] <= 3;
      out += '<rect x="' + x + '" y="' + y + '" width="16" height="16" rx="4.5" fill="' + (hit ? '#C9A96E' : '#FFFFFF') + '" stroke="rgba(7,13,30,.1)" stroke-width="1"/>' +
        '<text x="' + (x + 8) + '" y="' + (y + 12) + '" text-anchor="middle" font-size="9.5" font-weight="800" fill="' + (hit ? '#FFFFFF' : '#8A93A6') + '">' + nums[i] + '</text>';
    }
    return out;
  },
  /* 4) 양궁 과녁 — 5중 동심원 + 중앙 조준점 + 화살 */
  archery_target: function () {
    return '<circle cx="42" cy="34" r="30" fill="#FAF7F2"/>' +
      '<circle cx="42" cy="34" r="24" fill="#2B2B33"/>' +
      '<circle cx="42" cy="34" r="18" fill="#3F6FB5"/>' +
      '<circle cx="42" cy="34" r="12" fill="#B4453F"/>' +
      '<circle cx="42" cy="34" r="6.5" fill="#F5B82E"/>' +
      '<path d="M62 11 48 27" stroke="#4A5568" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M62 11 58 12 61 15Z" fill="#B4453F"/>' +
      '<circle cx="47.5" cy="28.5" r="7" fill="none" stroke="#FFFFFF" stroke-width="1.6" stroke-opacity=".92"/>' +
      '<circle cx="47.5" cy="28.5" r="1.6" fill="#FFFFFF"/>';
  },
  /* 5) 브레인 주방 매드니스 — 손님 + 주문 말풍선(버거·음료) + 조리대 */
  order_cooking: function () {
    return '<circle cx="20" cy="31" r="11" fill="#F6CEAA"/>' +
      '<path d="M9.4 28.6a10.8 10.8 0 0 1 21.2 0c-2.6-3.4-6-5-10.6-5s-8 1.6-10.6 5Z" fill="#2C2C35"/>' +
      '<circle cx="16.2" cy="31" r="1.3" fill="#2B2B33"/><circle cx="23.8" cy="31" r="1.3" fill="#2B2B33"/>' +
      '<path d="M17 35.6c1 1.7 5 1.7 6 0" stroke="#B4736B" stroke-width="1.4" fill="none" stroke-linecap="round"/>' +
      '<path d="M3.4 52c0-5.4 5.2-8.6 11.6-8.6S26.6 46.6 26.6 52Z" fill="#41587C"/>' +
      '<rect x="34" y="5" width="44" height="30" rx="9" fill="#FFFFFF"/>' +
      '<path d="M36 34 33 41 42.6 35.6Z" fill="#FFFFFF"/>' +
      '<rect x="40" y="11" width="15" height="4.4" rx="2.2" fill="#E0A93C"/>' +
      '<rect x="40" y="15.8" width="15" height="3.6" rx="1.6" fill="#7A4A2C"/>' +
      '<rect x="40" y="19.8" width="15" height="3.4" rx="1.7" fill="#E0A93C"/>' +
      '<path d="M43 16.4h9" stroke="#3E9E8A" stroke-width="1.6" stroke-linecap="round"/>' +
      '<path d="M60 12h9l-1.4 13h-6.2Z" fill="#B4453F"/>' +
      '<path d="M60 12h9l-.3 3h-8.4Z" fill="#FFFFFF" fill-opacity=".55"/>' +
      '<path d="M66 12 69 6" stroke="#8A93A6" stroke-width="1.4" stroke-linecap="round"/>' +
      '<rect x="6" y="54" width="72" height="9" rx="4.5" fill="rgba(255,255,255,.22)"/>' +
      '<path d="M12 60.5h16M32 60.5h16M52 60.5h16" stroke="rgba(7,13,30,.35)" stroke-width="1.4" stroke-linecap="round"/>' +
      '<ellipse cx="66" cy="57.5" rx="9" ry="2.6" fill="#FFFFFF" fill-opacity=".75"/>' +
      '<circle cx="66" cy="56" r="3" fill="#7A4A2C"/>';
  },
  /* 6) 블록 블라스트 — 컬러 블록 격자 + 빛나는 클리어 줄 + 하단 3조각 */
  block_blast: function () {
    var map = [
      ['a', '', '', 'b', ''],
      ['a', 'a', '', 'b', 'c'],
      ['', '', '', '', ''],
      ['', 'd', 'd', 'c', 'c']
    ];
    var out = '';
    for (var r = 0; r < 4; r++) {
      for (var c = 0; c < 5; c++) {
        var x = 15 + c * 11;
        var y = 4 + r * 11;
        var clearRow = r === 2;
        var key = map[r][c];
        var fill = clearRow ? '#FFF1C9' : (key ? BB_PREVIEW_COLORS[key] : 'rgba(255,255,255,.1)');
        out += '<rect x="' + x + '" y="' + y + '" width="9" height="9" rx="2.4" fill="' + fill + '"' +
          (clearRow ? ' stroke="#F5B82E" stroke-width="1"' : '') + '/>';
      }
    }
    out += '<rect x="13" y="25" width="59" height="11" rx="4" fill="none" stroke="#F5B82E" stroke-opacity=".55" stroke-width="1.2"/>';
    /* 하단 블록 조각 3개 */
    out += '<rect x="16" y="52" width="9" height="9" rx="2.4" fill="#E4694F"/>' +
      '<rect x="34" y="52" width="9" height="9" rx="2.4" fill="#F5B82E"/><rect x="45" y="52" width="9" height="9" rx="2.4" fill="#F5B82E"/>' +
      '<rect x="63" y="52" width="9" height="9" rx="2.4" fill="#4A7BC4"/><rect x="63" y="63" width="9" height="9" rx="2.4" fill="#4A7BC4"/>' +
      '<rect x="74" y="63" width="9" height="9" rx="2.4" fill="#4A7BC4"/>';
    return out;
  },
  /* 7) 미니 스도쿠 — 6×6 숫자판 + 선택 칸(후보 메모) + 박스 구분 */
  mini_sudoku: function () {
    var board = [
      [5, 0, 0, 4, 0, 0],
      [0, 0, 3, 0, 0, 2],
      [1, 0, 0, 0, 5, 0],
      [0, 6, 0, 0, 0, 3],
      [0, 0, 4, 1, 0, 0],
      [2, 0, 0, 0, 6, 0]
    ];
    var selR = 2;
    var selC = 3;
    var out = '';
    for (var r = 0; r < 6; r++) {
      for (var c = 0; c < 6; c++) {
        var x = 12 + c * 10 + (c >= 3 ? 2 : 0);
        var y = 3 + r * 10 + (r >= 2 ? 2 : 0);
        var isSel = r === selR && c === selC;
        out += '<rect x="' + x + '" y="' + y + '" width="9" height="9" rx="2" ' +
          'fill="' + (isSel ? '#FBE4AB' : (r === 0 || r === 3 ? '#FFFFFF' : '#F4F7FC')) + '" ' +
          'stroke="rgba(7,13,30,.15)" stroke-width=".7"/>';
        if (board[r][c]) {
          out += '<text x="' + (x + 4.5) + '" y="' + (y + 6.7) + '" text-anchor="middle" font-size="6.6" ' +
            'font-weight="800" fill="#2A3550">' + board[r][c] + '</text>';
        } else if (isSel) {
          out += '<text x="' + (x + 2.4) + '" y="' + (y + 4) + '" font-size="2.7" font-weight="700" fill="#8A6D2F">2</text>' +
            '<text x="' + (x + 5.4) + '" y="' + (y + 4) + '" font-size="2.7" font-weight="700" fill="#8A6D2F">5</text>' +
            '<text x="' + (x + 2.4) + '" y="' + (y + 7.6) + '" font-size="2.7" font-weight="700" fill="#8A6D2F">6</text>';
        }
      }
    }
    return out;
  },
  /* 8) 숫자 합 10 매치 — 9칸 숫자판 + 합이 10인 3·7 연결선 */
  num_match: function () {
    var grid = [
      [4, 3, 8, 6, 2, 9],
      [2, 0, 1, 9, 5, 4],
      [6, 7, 3, 2, 8, 1],
      [1, 5, 9, 4, 7, 6]
    ];
    var out = '';
    for (var r = 0; r < 4; r++) {
      for (var c = 0; c < 6; c++) {
        var x = 8 + c * 12;
        var y = 6 + r * 12;
        var v = grid[r][c];
        var hl = (r === 0 && c === 1) || (r === 2 && c === 1);
        out += '<rect x="' + x + '" y="' + y + '" width="10" height="10" rx="3" fill="' +
          (hl ? '#F5B82E' : (v ? '#FFFFFF' : 'rgba(255,255,255,.16)')) + '"' +
          (hl ? ' stroke="#C98A0B" stroke-width="1"' : (v ? ' stroke="rgba(7,13,30,.08)" stroke-width=".6"' : '')) + '/>';
        if (v) {
          out += '<text x="' + (x + 5) + '" y="' + (y + 7.4) + '" text-anchor="middle" font-size="6" font-weight="800" fill="' +
            (hl ? '#241A02' : '#2A3550') + '">' + v + '</text>';
        }
      }
    }
    out += '<path d="M25 18.5 25 29" stroke="#C98A0B" stroke-width="1.2" stroke-dasharray="2.4 1.8" stroke-linecap="round"/>';
    return out;
  },
  /* 9) 한글 워드 퍼즐 — 교차하는 음절 타일(마음결 · 웃음) */
  word_puzzle: function () {
    var tiles = [
      [0, 1, '웃', 0], [1, 0, '마', 0], [1, 1, '음', 1], [1, 2, '결', 0], [2, 2, '실', 0]
    ];
    var out = '';
    for (var i = 0; i < tiles.length; i++) {
      var x = 11 + tiles[i][1] * 19;
      var y = 7 + tiles[i][0] * 19;
      var gold = tiles[i][3] === 1;
      out += '<rect x="' + x + '" y="' + y + '" width="17" height="17" rx="4.5" fill="' +
        (gold ? '#F5B82E' : 'rgba(255,255,255,.92)') + '"' +
        (gold ? ' stroke="#C98A0B" stroke-width="1"' : '') + '/>' +
        '<text x="' + (x + 8.5) + '" y="' + (y + 12.4) + '" text-anchor="middle" font-size="9.6" ' +
        'font-weight="800" fill="' + (gold ? '#241A02' : '#2A3550') + '">' + tiles[i][2] + '</text>';
    }
    return out;
  },
  /* 10) 숨은그림 찾기 — 목표 아이콘 바 + 파스텔 타일 장면 + 골드로 강조된 돋보기 */
  hidden_find: function () {
    var cells = [
      ['leaf', 1], ['clover', 0], ['mushroom', 0], ['pinecone', 0],
      ['acorn', 0], ['flower', 0], ['mushroom', 0], ['acorn', 0],
      ['butterfly', 0], ['leaf', 0], ['snail', 0], ['clover', 0]
    ];
    var tones = ['#F5FAEE', '#EAF4DF', '#FBF5E4', '#EFF6EA'];
    var bar = [['mushroom', 2], ['acorn', 1], ['leaf', 2]];
    var out = '';
    for (var b = 0; b < bar.length; b++) {
      var bx = 7 + b * 24;
      out += '<rect x="' + bx + '" y="2.6" width="22" height="10.4" rx="5" fill="#FFFFFF" stroke="#E3D3AC" stroke-width=".8"/>' +
        '<svg x="' + (bx + 2.2) + '" y="4.2" width="7.2" height="7.2" viewBox="0 0 32 32">' + (HF_ICONS[bar[b][0]] || '') + '</svg>' +
        '<text x="' + (bx + 17.2) + '" y="10.2" text-anchor="middle" font-size="5.8" font-weight="800" fill="#7A5B12">' + bar[b][1] + '</text>';
    }
    for (var i = 0; i < cells.length; i++) {
      var r = Math.floor(i / 4);
      var c = i % 4;
      var x = 8 + c * 17.5;
      var y = 17.5 + r * 17;
      var hot = cells[i][1] === 1;
      out += '<rect x="' + x + '" y="' + y + '" width="15.5" height="15.5" rx="4.5" fill="' + (hot ? '#FDE7A8' : tones[(i + r) % tones.length]) + '"' +
        (hot ? ' stroke="#E0A82E" stroke-width="1.3"' : ' stroke="rgba(7,13,30,.07)" stroke-width=".6"') + '/>' +
        '<svg x="' + (x + 2.4) + '" y="' + (y + 2.4) + '" width="10.7" height="10.7" viewBox="0 0 32 32">' + (HF_ICONS[cells[i][0]] || '') + '</svg>';
    }
    out += '<circle cx="15.8" cy="25.2" r="10.2" fill="none" stroke="#C9A96E" stroke-width="1.8"/>' +
      '<path d="M23.4 32.8 29 38.6" stroke="#C9A96E" stroke-width="2.6" stroke-linecap="round"/>';
    return out;
  },
  /* 11) 노노그램 네모로직 — 숫자 힌트 + 5×5 하트 픽셀 그림 + 골드 힌트 칸 */
  nonogram: function () {
    var art = ['.X.X.', 'XXXXX', 'XXXXX', '.XXX.', '..X..'];
    var rclue = [[1, 1], [5], [5], [3], [1]];
    var cclue = [[2], [4], [4], [4], [2]];
    var x0 = 27, y0 = 20, pitch = 8.2, cs = 7;
    var out = '<rect x="11" y="6" width="62" height="56" rx="9" fill="#FFFFFF" opacity=".97"/>';
    var c, r, k;
    for (c = 0; c < 5; c++) {
      out += '<text x="' + (x0 + c * pitch + cs / 2) + '" y="16.4" text-anchor="middle" font-size="5.6" ' +
        'font-weight="800" fill="#7A5B12">' + cclue[c][0] + '</text>';
    }
    for (r = 0; r < 5; r++) {
      var cy = y0 + r * pitch + cs / 2 + 2;
      for (k = 0; k < rclue[r].length; k++) {
        out += '<text x="' + (23.4 - (rclue[r].length - 1 - k) * 4.2) + '" y="' + cy + '" text-anchor="end" ' +
          'font-size="5.6" font-weight="800" fill="#7A5B12">' + rclue[r][k] + '</text>';
      }
    }
    for (r = 0; r < 5; r++) {
      for (c = 0; c < 5; c++) {
        var x = x0 + c * pitch;
        var y = y0 + r * pitch;
        var on = art[r].charAt(c) === 'X';
        var hot = (r === 3 && c === 2);
        out += '<rect x="' + x + '" y="' + y + '" width="' + cs + '" height="' + cs + '" rx="1.8" fill="' +
          (hot ? '#F5B82E' : (on ? '#E4694F' : '#E8ECF4')) + '"' +
          (hot ? ' stroke="#C98A0B" stroke-width=".8"' : '') + '/>';
      }
    }
    return out;
  }
};

function gamePreviewHtml(key) {
  var fn = GAME_PREVIEWS[key];
  if (fn) return previewSvg(fn());
  /* 앞으로 게임이 더 늘어도 그림이 비지 않도록 두는 기본 폴백 */
  return previewSvg(
    '<rect x="12" y="10" width="60" height="40" rx="11" fill="rgba(255,255,255,.14)" stroke="rgba(255,255,255,.3)"/>' +
    '<circle cx="30" cy="30" r="7" fill="#F5B82E"/>' +
    '<circle cx="44" cy="30" r="7" fill="rgba(255,255,255,.4)"/>' +
    '<circle cx="58" cy="30" r="7" fill="rgba(255,255,255,.22)"/>' +
    '<text x="42" y="62" text-anchor="middle" font-size="9" font-weight="700" fill="rgba(255,255,255,.6)">NEW GAME</text>'
  );
}

function hubHtml(stats, attendance) {
  var total = BRAIN_GAMES.length;
  var goal = stats.todayGoal || Math.min(4, total);
  var loggedIn = !!state.session;
  var awarded = loggedIn && !!(attendance && attendance.awarded);
  var cards = BRAIN_GAMES.map(function (g) {
    var best = stats.bestByGame[g.key];
    var latest = stats.latestByGame[g.key];
    var doneToday = Boolean(stats.todayGames[g.key]);
    return '<button type="button" class="bg-game-card' + (doneToday ? ' is-done' : '') + '" data-game="' + esc(g.key) + '">' +
      '<span class="bg-game-thumb tone-' + esc(g.tone) + '">' + gamePreviewHtml(g.key) + '</span>' +
      '<span class="bg-game-text">' +
        '<span class="bg-game-area">' + esc(g.area) + '</span>' +
        '<span class="bg-game-title-row"><strong>' + esc(g.title) + '</strong>' +
          (doneToday ? '<span class="bg-done">' + icon('check', 11) + '오늘 완료</span>' : '') +
        '</span>' +
        '<span class="bg-game-sub">' + esc(g.desc) + '</span>' +
        '<span class="bg-game-meta">' +
          '<span class="bg-game-best">' + (best ? '최고 ' + brainGameScoreText(g.key, best.score) : '첫 기록 도전') + '</span>' +
          (latest ? '<span class="bg-game-latest">최근 ' + brainGameScoreText(g.key, latest.score) + '</span>' : '') +
        '</span>' +
      '</span>' +
      '<span class="bg-play-ico">' + icon('chevronRight', 16) + '</span>' +
    '</button>';
  }).join('');

  return '<div class="section-head"><h2 class="section-title">' + total + '종 두뇌게임</h2>' +
      '<div class="section-action bg-hub-tools"><span class="muted small">자유롭게 · 몇 번이든</span>' +
        sfxToggleHtml('bg-sfx-hub') + '</div></div>' +
    '<div class="bg-attend bg-attend-hub' + (awarded ? ' is-done' : '') + '">' +
      icon(awarded ? 'check' : 'coin', 15) +
      '<span>' + esc(attendText(attendance, loggedIn)) + '</span>' +
      '<span class="bg-attend-note">하루 1회</span>' +
    '</div>' +
    '<div class="bg-games">' + cards + '</div>' +
    '<p class="bg-guide">게임은 골라서 몇 번이든 즐길 수 있어요. 아무 게임이나 ' + goal + '종을 하면 오늘 챌린지가 완성됩니다.</p>';
}

function resultHtml(key, meta, result, isRecord, stats, saveFailed, award) {
  var best = stats.bestByGame[key];
  var latest = stats.latestByGame[key];
  var total = stats.gameCount || BRAIN_GAMES.length;
  var goal = stats.todayGoal || Math.min(4, total);
  var accuracyLabel = key === 'stroop_color' ? '정답률' : '정확도';
  var note = saveFailed
    ? '기록 저장에 실패했습니다. 잠시 후 다시 시도해 주세요.'
    : (state.session ? '기록이 내 계정에 저장되었습니다.' : '게스트 기록으로 이 기기에 저장되었습니다 · 로그인하면 계정에 남습니다.');
  award = award || {};
  var reward = award.reward !== undefined && award.reward !== null ? Number(award.reward) : 5;
  if (!isFinite(reward) || reward < 0) reward = 5;
  var balance = award.pointsBalance !== undefined && award.pointsBalance !== null ? Number(award.pointsBalance) : null;
  var awardHtml = '';
  if (!saveFailed && state.session) {
    if (Number(award.awardedPoints) > 0) {
      awardHtml =
        '<div class="bg-award">' + icon('coin', 18) +
          '<span class="bg-award-body">' +
            '<strong>+' + Number(award.awardedPoints) + 'P 두뇌게임 출석 포인트가 적립되었어요!</strong>' +
            '<span>오늘 첫 두뇌게임 완료' + (balance !== null ? ' · 보유 ' + balance + 'P' : '') + '</span>' +
          '</span>' +
        '</div>';
    } else if (award.awardedToday) {
      awardHtml =
        '<div class="bg-attend bg-attend-result is-done">' + icon('check', 14) +
          '<span>오늘 게임 출석 포인트는 이미 적립되었어요 (하루 1회' + (balance !== null ? ' · 보유 ' + balance + 'P' : '') + ')</span>' +
        '</div>';
    }
  } else if (!saveFailed && !state.session) {
    awardHtml =
      '<div class="bg-attend bg-attend-result">' + icon('coin', 14) +
        '<span>로그인하면 하루 첫 두뇌게임에 +' + reward + 'P 출석 적립</span>' +
      '</div>';
  }
  return '<div class="bg-result">' +
    '<span class="bg-result-tag">' + esc(meta.area) + '</span>' +
    '<strong class="bg-result-title">' + esc(meta.title) + '</strong>' +
    '<div class="bg-result-score">' + brainGameScoreText(key, result.score) + '</div>' +
    (isRecord
      ? '<span class="bg-new-record">' + icon('trophy', 14) + '새 최고 기록!</span>'
      : '<span class="bg-result-sub">이번 판 기록</span>') +
    '<div class="bg-result-rows">' +
      '<div class="bg-result-row"><span>최고 기록</span><strong>' + (best ? brainGameScoreText(key, best.score) : '-') + '</strong></div>' +
      '<div class="bg-result-row"><span>최근 기록</span><strong>' + (latest ? brainGameScoreText(key, latest.score) : '-') + '</strong></div>' +
      (result.accuracy === null || result.accuracy === undefined
        ? ''
        : '<div class="bg-result-row"><span>' + accuracyLabel + '</span><strong>' + Number(result.accuracy) + '%</strong></div>') +
      '<div class="bg-result-row"><span>오늘 챌린지</span><strong>' + Math.min(stats.todayCount, goal) + '/' + goal + ' 완료</strong></div>' +
      '<div class="bg-result-row"><span>연속 플레이</span><strong>' + stats.streakDays + '일</strong></div>' +
    '</div>' +
    awardHtml +
    '<p class="bg-save-note">' + esc(note) + '</p>' +
    '<div class="bg-result-actions">' +
      '<button type="button" class="btn btn-primary btn-block" data-again="1">다시 하기</button>' +
      '<button type="button" class="btn btn-ghost btn-block" data-hub="1">다른 게임 선택</button>' +
    '</div>' +
  '</div>';
}

/* ------------------------------------------------------------ 게임 공통 */
function tilesHtml() {
  var out = '';
  for (var i = 0; i < 9; i++) {
    out += '<button type="button" class="bg-tile" data-tile="' + i + '" aria-label="' + (i + 1) + '번 칸"><span class="bg-tile-dot"></span></button>';
  }
  return out;
}

function shuffleNumbers() {
  var arr = [];
  for (var i = 1; i <= 25; i++) arr.push(i);
  for (var j = arr.length - 1; j > 0; j--) {
    var k = Math.floor(Math.random() * (j + 1));
    var tmp = arr[j];
    arr[j] = arr[k];
    arr[k] = tmp;
  }
  return arr;
}

function pickIndex(length, exclude) {
  var idx = Math.floor(Math.random() * length);
  if (length > 1 && idx === exclude) idx = (idx + 1) % length;
  return idx;
}

/* ------------------------------------------------- 1) 순서 기억 (memory_seq) */
function runMemory(playEl, done) {
  var seq = [];
  var completed = 0;
  var pos = 0;
  var locked = true;

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">라운드<strong id="bg-mem-round">1</strong></span>' +
      '<span class="bg-hud-item">길이<strong id="bg-mem-len">3</strong>칸</span>' +
      '<span class="bg-hud-item">클리어<strong id="bg-mem-clear">0</strong></span>' +
    '</div>' +
    '<div class="bg-tiles" id="bg-tiles">' + tilesHtml() + '</div>' +
    '<p class="bg-status" id="bg-status">잠시 후 불빛 순서가 시작됩니다…</p>';

  var tilesEl = playEl.querySelector('#bg-tiles');
  var statusEl = playEl.querySelector('#bg-status');
  var roundEl = playEl.querySelector('#bg-mem-round');
  var lenEl = playEl.querySelector('#bg-mem-len');
  var clearEl = playEl.querySelector('#bg-mem-clear');
  var tileBtns = tilesEl.querySelectorAll('.bg-tile');

  function buildSeq(length) {
    var out = [];
    var prev = -1;
    for (var i = 0; i < length; i++) {
      prev = pickIndex(9, prev);
      out.push(prev);
    }
    return out;
  }

  function playSequence() {
    locked = true;
    var i = 0;
    function step() {
      if (i >= seq.length) {
        later(function () {
          locked = false;
          pos = 0;
          tilesEl.classList.add('is-input');
          statusEl.textContent = '이제 순서대로 눌러 보세요!';
        }, 300);
        return;
      }
      var idx = seq[i];
      tileBtns[idx].classList.add('is-lit');
      sfx.note(idx);
      later(function () {
        tileBtns[idx].classList.remove('is-lit');
        i += 1;
        later(step, 160);
      }, 500);
    }
    later(step, 450);
  }

  function startRound() {
    var level = completed + 1;
    seq = buildSeq(2 + level);
    pos = 0;
    roundEl.textContent = String(level);
    lenEl.textContent = String(seq.length);
    clearEl.textContent = String(completed);
    statusEl.textContent = '순서를 기억하세요…';
    tilesEl.classList.remove('is-input');
    playSequence();
  }

  function onTile() {
    if (locked) return;
    var idx = Number(this.getAttribute('data-tile'));
    if (idx === seq[pos]) {
      var self = this;
      self.classList.add('is-tap');
      sfx.note(idx);
      later(function () { self.classList.remove('is-tap'); }, 180);
      pos += 1;
      if (pos >= seq.length) {
        locked = true;
        completed += 1;
        clearEl.textContent = String(completed);
        tilesEl.classList.remove('is-input');
        statusEl.textContent = '좋아요! ' + completed + '단계 성공 — 다음 라운드로 이어집니다.';
        sfx.correct();
        later(startRound, 800);
      }
    } else {
      locked = true;
      this.classList.add('is-wrong');
      sfx.wrong();
      tilesEl.classList.remove('is-input');
      statusEl.textContent = '앗, 순서가 달라요. ' + completed + '단계에서 기록이 저장됩니다.';
      later(function () {
        done({ game_key: 'memory_seq', score: completed, metric_ms: null, accuracy: null });
      }, 900);
    }
  }

  for (var t = 0; t < tileBtns.length; t++) {
    tileBtns[t].addEventListener('click', onTile);
  }

  later(startRound, 500);
}

/* --------------------------------------- 2) 색깔 vs 글자 (stroop_color) */
function runStroop(playEl, done) {
  var TOTAL_MS = 30000;
  var endAt = 0;
  var correct = 0;
  var attempts = 0;
  var answerName = '';
  var finished = false;

  var optionHtml = STROOP_COLORS.map(function (c) {
    return '<button type="button" class="bg-stroop-btn" data-color="' + esc(c.name) + '">' + esc(c.name) + '</button>';
  }).join('');

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">남은 시간<strong id="bg-stroop-time">30.0</strong>초</span>' +
      '<span class="bg-hud-item">정답<strong id="bg-stroop-score">0</strong></span>' +
    '</div>' +
    '<div class="bg-timerbar"><span class="bg-timerbar-fill" id="bg-stroop-bar"></span></div>' +
    '<div class="bg-stroop-card">' +
      '<span class="bg-stroop-hint">글자의 뜻이 아니라 <strong>글자 색깔</strong>을 고르세요</span>' +
      '<div class="bg-stroop-word" id="bg-stroop-word">빨강</div>' +
    '</div>' +
    '<div class="bg-stroop-options" id="bg-stroop-options">' + optionHtml + '</div>' +
    '<p class="bg-status" id="bg-status">곧 시작합니다…</p>';

  var wordEl = playEl.querySelector('#bg-stroop-word');
  var statusEl = playEl.querySelector('#bg-status');
  var timeEl = playEl.querySelector('#bg-stroop-time');
  var scoreEl = playEl.querySelector('#bg-stroop-score');
  var barEl = playEl.querySelector('#bg-stroop-bar');
  var optionEl = playEl.querySelector('#bg-stroop-options');
  var optionBtns = optionEl.querySelectorAll('[data-color]');

  function nextWord() {
    var wordIdx = pickIndex(STROOP_COLORS.length, -1);
    var inkIdx = pickIndex(STROOP_COLORS.length, wordIdx);
    answerName = STROOP_COLORS[inkIdx].name;
    wordEl.textContent = STROOP_COLORS[wordIdx].name;
    wordEl.style.color = STROOP_COLORS[inkIdx].ink;
  }

  function tick() {
    var left = Math.max(0, endAt - Date.now());
    timeEl.textContent = (left / 1000).toFixed(1);
    barEl.style.width = Math.max(0, Math.min(100, (left / TOTAL_MS) * 100)) + '%';
    if (left <= 0 && !finished) finish();
  }

  function finish() {
    if (finished) return;
    finished = true;
    clearAllTimers();
    var accuracy = attempts > 0 ? Math.round((correct / attempts) * 100) : 0;
    wordEl.textContent = '끝!';
    wordEl.style.color = '#070D1E';
    sfx.chime();
    statusEl.textContent = '30초 완료 — 맞힌 개수 ' + correct + '개 · 정답률 ' + accuracy + '%';
    done({ game_key: 'stroop_color', score: correct, metric_ms: null, accuracy: accuracy });
  }

  function onAnswer() {
    if (finished) return;
    var picked = this.getAttribute('data-color');
    attempts += 1;
    if (picked === answerName) {
      correct += 1;
      sfx.correct();
      scoreEl.textContent = String(correct);
      wordEl.classList.add('is-correct');
      later(function () { wordEl.classList.remove('is-correct'); }, 160);
    } else {
      sfx.nope();
      wordEl.classList.add('is-miss');
      later(function () { wordEl.classList.remove('is-miss'); }, 180);
    }
    nextWord();
  }

  for (var o = 0; o < optionBtns.length; o++) {
    optionBtns[o].addEventListener('click', onAnswer);
  }

  later(function () {
    nextWord();
    endAt = Date.now() + TOTAL_MS;
    statusEl.textContent = '시작! 색깔을 고르세요.';
    every(tick, 100);
    tick();
  }, 700);
}

/* ------------------------------------- 3) 1→25 숫자 터치 (number_grid) */
function runNumberGrid(playEl, done) {
  var cells = shuffleNumbers();
  var next = 1;
  var started = false;
  var finished = false;
  var startAt = 0;
  var mistakes = 0;

  var cellHtml = cells.map(function (n) {
    return '<button type="button" class="bg-num" data-num="' + n + '">' + n + '</button>';
  }).join('');

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">시간<strong id="bg-num-time">0.00</strong>초</span>' +
      '<span class="bg-hud-item">다음 숫자<strong id="bg-num-next">1</strong></span>' +
      '<span class="bg-hud-item">실수<strong id="bg-num-miss">0</strong></span>' +
    '</div>' +
    '<div class="bg-number-grid" id="bg-number-grid">' + cellHtml + '</div>' +
    '<p class="bg-status" id="bg-status">1을 누르면 타이머가 시작됩니다!</p>';

  var gridEl = playEl.querySelector('#bg-number-grid');
  var timeEl = playEl.querySelector('#bg-num-time');
  var nextEl = playEl.querySelector('#bg-num-next');
  var missEl = playEl.querySelector('#bg-num-miss');
  var statusEl = playEl.querySelector('#bg-status');
  var numBtns = gridEl.querySelectorAll('.bg-num');

  every(function () {
    if (!started || finished) return;
    timeEl.textContent = ((Date.now() - startAt) / 1000).toFixed(2);
  }, 50);

  function finish() {
    if (finished) return;
    finished = true;
    clearAllTimers();
    var elapsed = Math.max(1, Date.now() - startAt);
    timeEl.textContent = (elapsed / 1000).toFixed(2);
    nextEl.textContent = '완료';
    sfx.chime();
    statusEl.textContent = '25까지 완료! 걸린 시간 ' + (elapsed / 1000).toFixed(2) + '초 · 실수 ' + mistakes + '회';
    done({ game_key: 'number_grid', score: elapsed, metric_ms: elapsed, accuracy: null });
  }

  function onCell() {
    if (finished) return;
    var value = Number(this.getAttribute('data-num'));
    if (value !== next) {
      var self = this;
      self.classList.add('is-shake');
      sfx.nope();
      later(function () { self.classList.remove('is-shake'); }, 320);
      mistakes += 1;
      missEl.textContent = String(mistakes);
      statusEl.textContent = '다음은 ' + next + '입니다!';
      return;
    }
    if (!started) {
      started = true;
      startAt = Date.now();
      statusEl.textContent = '좋아요, 끝까지 이어가세요!';
    }
    this.classList.add('is-done');
    this.disabled = true;
    sfx.pop(value);
    next += 1;
    if (next > 25) {
      finish();
      return;
    }
    nextEl.textContent = String(next);
  }

  for (var c = 0; c < numBtns.length; c++) {
    numBtns[c].addEventListener('click', onCell);
  }
}

/* ----------------------- 4) 양궁 과녁 맞히기 (archery_target) */
var ARC_TOTAL_SHOTS = 5;
var ARC_MAX_SCORE = 50;

/* 과녁판 한가운데를 0, 흰색(6점) 테두리를 1로 본 거리 비율 */
function arcRingOf(dx, dy) {
  var r = Math.sqrt(dx * dx + dy * dy) / 50;
  if (r <= 0.2) return 10;
  if (r <= 0.4) return 9;
  if (r <= 0.6) return 8;
  if (r <= 0.8) return 7;
  if (r <= 1) return 6;
  return 0;
}

function arcFeedback(score) {
  if (score === 10) return '10점! 정중앙!';
  if (score === 9) return '9점! 아주 좋아요';
  if (score === 8) return '8점! 좋아요';
  if (score === 7) return '7점 — 조금만 더 중앙으로';
  if (score === 6) return '6점 — 과녁 끝이에요';
  return '과녁 밖! 다음 발을 노려 보세요';
}

function runArchery(playEl, done) {
  var shots = [];
  var phase = 'wait';       /* wait | aim | feedback */
  var activeT = 0;          /* 조준점이 실제로 움직인 시간(초) */
  var lastTick = 0;
  var speedUp = 1;
  var finished = false;
  var aimX = 0;
  var aimY = 0;

  var ringHtml = ['6', '7', '8', '9', '10'].map(function (n) {
    return '<span class="bg-arc-ring is-' + n + '" aria-hidden="true"></span>';
  }).join('');

  var badgeHtml = '';
  for (var b = 0; b < ARC_TOTAL_SHOTS; b++) {
    badgeHtml += '<span class="bg-arc-shot" data-shot="' + b + '">-</span>';
  }

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">라운드<strong id="bg-arc-round">1</strong>/' + ARC_TOTAL_SHOTS + '</span>' +
      '<span class="bg-hud-item">합계<strong id="bg-arc-total">0</strong>점</span>' +
    '</div>' +
    '<div class="bg-archery">' +
      '<div class="bg-archery-board" id="bg-arc-board" role="button" tabindex="0" aria-label="과녁판 — 누르면 화살을 쏩니다">' +
        ringHtml +
        '<span class="bg-arc-x" aria-hidden="true"></span>' +
        '<span class="bg-arc-aim" id="bg-arc-aim" aria-hidden="true"></span>' +
      '</div>' +
    '</div>' +
    '<div class="bg-arc-shots" id="bg-arc-shots">' + badgeHtml + '</div>' +
    '<button type="button" class="btn btn-primary btn-block bg-arc-shoot" id="bg-arc-shoot">화살 쏘기</button>' +
    '<p class="bg-status" id="bg-status">조준점이 과녁 위를 흔들립니다. 중앙에 가까울 때 쏘세요!</p>';

  var boardEl = playEl.querySelector('#bg-arc-board');
  var aimEl = playEl.querySelector('#bg-arc-aim');
  var shotsEl = playEl.querySelector('#bg-arc-shots');
  var roundEl = playEl.querySelector('#bg-arc-round');
  var totalEl = playEl.querySelector('#bg-arc-total');
  var statusEl = playEl.querySelector('#bg-status');
  var shootBtn = playEl.querySelector('#bg-arc-shoot');

  function totalScore() {
    var sum = 0;
    for (var i = 0; i < shots.length; i++) sum += shots[i];
    return sum;
  }

  function updateAim() {
    /* 리사주 궤적 — 두 축의 주기가 달라 과녁 안을 자연스럽게 흔들립니다.
       발사할수록 조금씩 빨라지지만 5발 안에 충분히 맞힐 수 있는 속도입니다. */
    var amp = 40;
    var w = 1.7 * speedUp;
    aimX = amp * Math.sin(activeT * w + 0.7);
    aimY = amp * Math.sin(activeT * w * 1.41 + 2.1);
    aimEl.style.left = (50 + aimX) + '%';
    aimEl.style.top = (50 + aimY) + '%';
  }

  function loop() {
    if (finished) return;
    var now = Date.now();
    var dt = lastTick ? (now - lastTick) / 1000 : 0;
    lastTick = now;
    if (phase === 'aim') {
      activeT += dt;
      updateAim();
    }
    frame(loop);
  }

  function finish() {
    if (finished) return;
    finished = true;
    clearAllTimers();
    var sum = totalScore();
    var accuracy = Math.round((sum / ARC_MAX_SCORE) * 100);
    statusEl.textContent = ARC_TOTAL_SHOTS + '발 완료 — 합계 ' + sum + '점 · 정확도 ' + accuracy + '%';
    done({ game_key: 'archery_target', score: sum, metric_ms: null, accuracy: accuracy });
  }

  function shoot() {
    if (finished || phase !== 'aim') return;
    phase = 'feedback';
    speedUp += 0.12;
    var score = arcRingOf(aimX, aimY);
    shots.push(score);
    sfx.bow();
    later(function () { sfx.hit(score); }, 90);

    var pin = document.createElement('span');
    pin.className = 'bg-arc-pin' + (score === 10 ? ' is-ten' : '') + (score === 0 ? ' is-out' : '');
    pin.style.left = (50 + aimX) + '%';
    pin.style.top = (50 + aimY) + '%';
    boardEl.appendChild(pin);

    var badge = shotsEl.querySelector('[data-shot="' + (shots.length - 1) + '"]');
    if (badge) {
      badge.textContent = score === 0 ? 'X' : String(score);
      badge.className = 'bg-arc-shot is-filled' + (score === 10 ? ' is-ten' : '') + (score === 0 ? ' is-zero' : '');
    }
    totalEl.textContent = String(totalScore());
    roundEl.textContent = String(Math.min(ARC_TOTAL_SHOTS, shots.length + 1));
    statusEl.textContent = arcFeedback(score);

    if (shots.length >= ARC_TOTAL_SHOTS) {
      later(finish, 1100);
    } else {
      later(function () {
        if (finished) return;
        phase = 'aim';
        statusEl.textContent = '다음 발 — 중앙을 노려 보세요!';
      }, 850);
    }
  }

  boardEl.addEventListener('click', shoot);
  shootBtn.addEventListener('click', shoot);
  boardEl.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
      ev.preventDefault();
      shoot();
    }
  });

  later(function () {
    if (finished) return;
    phase = 'aim';
    lastTick = Date.now();
    updateAim();
    loop();
    statusEl.textContent = '시작! 조준점이 중앙에 올 때 과녁을 누르세요.';
  }, 650);
}

/* ------------- 5) 브레인 주방 매드니스 (order_cooking · 타임 매니지먼트)
   · 손님이 카운터로 걸어 들어와 주문하고, 서빙받으면 웃으며 걸어 나갑니다.
   · 조리대(음료 머신 · 도자기 접시 · 철판 그릴)와 재료 바구니를 직접 눌러 요리합니다.
   · 슬롯 DOM은 한 번만 만들고, 상태가 바뀐 슬롯만 다시 그려 입장·퇴장 애니메이션이 끊기지 않습니다. */
var RUSH_DURATION = 60000;
var RUSH_PATTY_MS = 2200;      /* 패티 익는 시간 */
var RUSH_BURN_MS = 4500;       /* 다 익은 뒤 태우기까지 */
var RUSH_DRINK_MS = 1500;      /* 음료 채우는 시간 */
var RUSH_COMBO_WINDOW = 3500;  /* 연속 서빙 콤보 인정 시간 */
var RUSH_LEAVE_MS = 720;       /* 웃으며/화나서 걸어 나가는 연출 길이 */
var RUSH_RESPAWN_MS = 380;     /* 빈 자리에 다음 손님이 오기까지 */
var RUSH_ITEM = {
  basic: { e: '🍔', n: '기본 버거' },
  special: { e: '🥗', n: '스페셜 버거' },
  drink: { e: '🥤', n: '음료' }
};

/* 손님 캐릭터 풀 — 머리·옷·피부·소품이 모두 다른 6종 */
var RUSH_GUESTS = [
  { skin: '#F6CEAA', hair: '#2C2C35', shirt: '#41587C', style: 'short' },
  { skin: '#F2C39B', hair: '#5A3524', shirt: '#C46A5B', style: 'bob', glasses: true },
  { skin: '#EFC9B0', hair: '#1F1F27', shirt: '#4F8A6B', style: 'long' },
  { skin: '#F7D2B2', hair: '#7A4A2C', shirt: '#E0A93C', style: 'cap' },
  { skin: '#EBC0A0', hair: '#3A3A44', shirt: '#6F5EA8', style: 'bun' },
  { skin: '#F0CBB3', hair: '#B9B4AE', shirt: '#8E6A5A', style: 'elder', glasses: true }
];

function guestSvg(g) {
  var hair = '<path d="M9.6 17.2a10.4 10.4 0 0 1 20.8 0c-1.8-3.2-5.6-4.8-10.4-4.8s-8.6 1.6-10.4 4.8Z" fill="' + g.hair + '"/>';
  if (g.style === 'bob') {
    hair += '<path d="M9.4 16.6c-1.2 3.6-1 7.8.3 10.6 1.3-.5 2-1.6 2.2-3.3-.8-2.4-.8-5.2 0-7.3Zm21.2 0c1.2 3.6 1 7.8-.3 10.6-1.3-.5-2-1.6-2.2-3.3.8-2.4.8-5.2 0-7.3Z" fill="' + g.hair + '"/>';
  } else if (g.style === 'long') {
    hair += '<path d="M9.2 16.2c-1.6 4.8-1.4 10.2.4 13.8 1.6-.4 2.5-1.7 2.7-3.7-1-3.6-1-7.4-.2-10.1Zm21.6 0c1.6 4.8 1.4 10.2-.4 13.8-1.6-.4-2.5-1.7-2.7-3.7 1-3.6 1-7.4.2-10.1Z" fill="' + g.hair + '"/>';
  } else if (g.style === 'bun') {
    hair += '<circle cx="20" cy="5.6" r="3.2" fill="' + g.hair + '"/>';
  } else if (g.style === 'cap') {
    hair = '<path d="M9.8 14.6c.5-5.2 4.5-8.8 10.2-8.8s9.7 3.6 10.2 8.8Z" fill="' + g.shirt + '"/>' +
      '<path d="M28.6 13.2h6.6c1 0 1.5 1 1 1.8-.9 1.2-2.8 1.8-4.9 1.5-1.4-.2-2.4-1.3-2.7-3.3Z" fill="' + g.shirt + '"/>';
  } else if (g.style === 'elder') {
    hair = '<path d="M9.6 17.4a10.4 10.4 0 0 1 20.8 0c-2-2.8-5.6-4.2-10.4-4.2s-8.4 1.4-10.4 4.2Z" fill="' + g.hair + '"/>' +
      '<path d="M12.4 9.4c1.6-1.6 4.2-2.6 7.6-2.6" stroke="rgba(255,255,255,.8)" stroke-width="1.2" fill="none" stroke-linecap="round"/>';
  }
  var glasses = g.glasses
    ? '<g fill="none" stroke="#54545F" stroke-width="1.1"><circle cx="15.9" cy="17.6" r="3.3"/><circle cx="24.1" cy="17.6" r="3.3"/><path d="M19.2 17.6h1.6"/></g>'
    : '';
  return '<svg viewBox="0 0 40 42" class="bg-rush-av" aria-hidden="true">' +
    '<path d="M5.2 42c0-6.8 6.7-11.2 14.8-11.2S34.8 35.2 34.8 42Z" fill="' + g.shirt + '"/>' +
    '<path d="M16.2 31.4 20 34.5l3.8-3.1" stroke="rgba(255,255,255,.6)" stroke-width="1.3" fill="none" stroke-linecap="round"/>' +
    '<rect x="16.8" y="25.2" width="6.4" height="7" rx="3" fill="' + g.skin + '"/>' +
    '<circle cx="20" cy="17.6" r="10.2" fill="' + g.skin + '"/>' +
    '<circle cx="9.7" cy="18.4" r="1.9" fill="' + g.skin + '"/><circle cx="30.3" cy="18.4" r="1.9" fill="' + g.skin + '"/>' +
    hair +
    '<circle cx="16.1" cy="17.6" r="1.3" fill="#2B2B33"/><circle cx="23.9" cy="17.6" r="1.3" fill="#2B2B33"/>' +
    glasses +
    '<g class="av-brow" stroke="#2B2B33" stroke-width="1.1" stroke-linecap="round"><path d="M13.6 14 18 15.4"/><path d="M26.4 14 22 15.4"/></g>' +
    '<g class="av-blush"><ellipse cx="13.4" cy="20.6" rx="1.7" ry="1" fill="#F09A8E" opacity=".6"/><ellipse cx="26.6" cy="20.6" rx="1.7" ry="1" fill="#F09A8E" opacity=".6"/></g>' +
    '<g class="av-m av-m-calm"><path d="M17 21.2c1 2 5 2 6 0" stroke="#B4736B" stroke-width="1.4" fill="none" stroke-linecap="round"/></g>' +
    '<g class="av-m av-m-neutral"><path d="M17.8 21.9h4.4" stroke="#B4736B" stroke-width="1.4" stroke-linecap="round"/></g>' +
    '<g class="av-m av-m-warn"><path d="M17.2 22.6c1.2-1.5 4.4-1.5 5.6 0" stroke="#B4736B" stroke-width="1.4" fill="none" stroke-linecap="round"/></g>' +
    '<g class="av-m av-m-angry"><path d="M16.9 22.8c1.5-1.5 4.7-1.5 6.2 0" stroke="#A2564E" stroke-width="1.5" fill="none" stroke-linecap="round"/></g>' +
    '<g class="av-m av-m-joy"><path d="M16.3 20.7a4.6 3.4 0 0 0 7.4 0Z" fill="#B4736B"/></g>' +
  '</svg>';
}

/* 토핑 스테이션 그림 — 스텐 바트에 담긴 양상추·토마토·치즈 */
function toppingSvg() {
  return '<svg viewBox="0 0 56 46" class="bg-rush-topping-art" aria-hidden="true">' +
    '<defs>' +
      '<linearGradient id="bgTopSteel" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="#F7FAFD"/><stop offset=".5" stop-color="#CFD7E1"/><stop offset="1" stop-color="#828C9A"/>' +
      '</linearGradient>' +
      '<linearGradient id="bgTopInner" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="#AEBBCC"/><stop offset="1" stop-color="#E6ECF3"/>' +
      '</linearGradient>' +
      '<linearGradient id="bgTopLeaf" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="#A6E4AE"/><stop offset="1" stop-color="#3E8C56"/>' +
      '</linearGradient>' +
    '</defs>' +
    /* 스텐 바트 */
    '<path d="M5 24h46c0 11.8-10 19.2-23 19.2S5 35.8 5 24Z" fill="url(#bgTopSteel)"/>' +
    '<ellipse cx="28" cy="24" rx="23" ry="6" fill="url(#bgTopInner)" stroke="#8E99A7" stroke-width="1.1"/>' +
    '<path d="M8.4 26c1.6 8 9.2 13.9 19.6 13.9" stroke="rgba(255,255,255,.8)" stroke-width="1.6" fill="none" stroke-linecap="round"/>' +
    /* 내용물 — 바트에 수북이 담긴 양상추·토마토·치즈 */
    '<g>' +
      '<path d="M8.6 25.6c-2.1-5.2-.2-10.6 4.8-12.6 3-1.2 6.1 0 7.1 2.3-4.1 1-6.3 4.2-6.6 8.5Z" fill="url(#bgTopLeaf)"/>' +
      '<path d="M15.6 26.6c-1.7-5.7 1-11.2 6.5-12.9 3-.9 6 .3 7.4 2.6-5.1.3-8.6 4.1-9.4 9.5Z" fill="#7ECB8E"/>' +
      '<path d="M27.4 26.2c-.9-5.5 2-10.2 7.5-11.2 2.6-.5 5.2.4 6.7 2.4-4.9.6-8 3.9-8.6 8.6Z" fill="url(#bgTopLeaf)"/>' +
      '<path d="M38.8 27c.6-4.7 3.6-8.1 8.1-8.3 1.8 0 3.4.6 4.4 2-3.9.6-6.3 3.1-6.7 6.3Z" fill="#6FBF80"/>' +
      '<circle cx="18.6" cy="21" r="6" fill="#E05348"/>' +
      '<circle cx="18.6" cy="21" r="4" fill="#F27F6D"/>' +
      '<circle cx="18.6" cy="21" r="1.8" fill="#FBB9A9"/>' +
      '<circle cx="35" cy="20" r="5.4" fill="#D64A40"/>' +
      '<circle cx="35" cy="20" r="3.6" fill="#EE7A67"/>' +
      '<circle cx="35" cy="20" r="1.6" fill="#FBB9A9"/>' +
      '<path d="M23.6 14.2 31.8 10.2l8.8 4.1-8.6 4.5Z" fill="#F6C74A"/>' +
      '<path d="M26.8 13.8 31.8 11.2l4.7 2.2-4.7 2.4Z" fill="#FFE08A"/>' +
      '<rect x="14.6" y="26.2" width="4.6" height="3.2" rx="1" fill="#F6C74A"/>' +
      '<rect x="33.4" y="25.6" width="4" height="3" rx="1" fill="#FFD873"/>' +
    '</g>' +
  '</svg>';
}

function runCooking(playEl, done) {
  var endAt = 0;
  var lastNow = 0;
  var finished = false;
  var score = 0;
  var comboStreak = 0;
  var lastServeAt = 0;
  var servedCustomers = 0;
  var lostCustomers = 0;
  var nextId = 1;
  var customers = [null, null, null];
  var nextSpawnAt = [0, 0, 0];
  var grill = [
    { state: 'empty', startAt: 0, readyAt: 0 },
    { state: 'empty', startAt: 0, readyAt: 0 }
  ];
  var plates = [
    { bun: false, patty: false, special: false },
    { bun: false, patty: false, special: false }
  ];
  var drinks = [
    { state: 'empty', startAt: 0, readyAt: 0 },
    { state: 'empty', startAt: 0, readyAt: 0 }
  ];
  var slotEls = [];
  var custEls = [null, null, null];
  var grillEls = [];
  var plateEls = [];
  var drinkEls = [];
  var sigG = [null, null];
  var sigP = [null, null];
  var sigD = [null, null];

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">남은 시간<strong id="bg-rush-time">60.0</strong>초</span>' +
      '<span class="bg-hud-item">점수<strong id="bg-rush-score">0</strong>점</span>' +
      '<span class="bg-hud-item">COMBO<strong id="bg-rush-combo">x0</strong></span>' +
      '<span class="bg-hud-item">서빙<strong id="bg-rush-served">0</strong>명</span>' +
    '</div>' +
    '<div class="bg-timerbar"><span class="bg-timerbar-fill" id="bg-rush-bar"></span></div>' +
    '<div class="bg-rush-floor">' +
      '<div class="bg-rush-custs" id="bg-rush-custs">' +
        '<div class="bg-rush-slotwrap is-empty" data-slot="0"><div class="bg-rush-seat"><span class="bg-rush-seat-e">💺</span><span>다음 손님…</span></div></div>' +
        '<div class="bg-rush-slotwrap is-empty" data-slot="1"><div class="bg-rush-seat"><span class="bg-rush-seat-e">💺</span><span>다음 손님…</span></div></div>' +
        '<div class="bg-rush-slotwrap is-empty" data-slot="2"><div class="bg-rush-seat"><span class="bg-rush-seat-e">💺</span><span>다음 손님…</span></div></div>' +
      '</div>' +
    '</div>' +
    '<div class="bg-rush-kitchen">' +
      '<div class="bg-rush-station is-drink">' +
        '<span class="bg-rush-station-label">음료 머신</span>' +
        '<div class="bg-rush-machine" id="bg-rush-drinks"></div>' +
      '</div>' +
      '<div class="bg-rush-station is-plate">' +
        '<span class="bg-rush-station-label">접시</span>' +
        '<div class="bg-rush-slots" id="bg-rush-plates"></div>' +
      '</div>' +
      '<div class="bg-rush-station is-grill">' +
        '<span class="bg-rush-station-label">철판 그릴</span>' +
        '<div class="bg-rush-slots" id="bg-rush-grill"></div>' +
      '</div>' +
      '<div class="bg-rush-station is-topping">' +
        '<span class="bg-rush-station-label">토핑</span>' +
        '<button type="button" class="bg-rush-topping" data-act="top" aria-label="토핑 올리기 — 버거에 양상추·토마토·치즈 올리기">' +
          toppingSvg() +
          '<span class="bg-rush-topping-n">토핑 올리기</span>' +
        '</button>' +
      '</div>' +
    '</div>' +
    '<p class="bg-status" id="bg-status">곧 영업이 시작됩니다. 손님 주문을 확인하세요!</p>';

  var custsEl = playEl.querySelector('#bg-rush-custs');
  var grillEl = playEl.querySelector('#bg-rush-grill');
  var platesEl = playEl.querySelector('#bg-rush-plates');
  var drinksEl = playEl.querySelector('#bg-rush-drinks');
  var timeEl = playEl.querySelector('#bg-rush-time');
  var barEl = playEl.querySelector('#bg-rush-bar');
  var scoreEl = playEl.querySelector('#bg-rush-score');
  var comboEl = playEl.querySelector('#bg-rush-combo');
  var servedEl = playEl.querySelector('#bg-rush-served');
  var statusEl = playEl.querySelector('#bg-status');

  for (var s = 0; s < 3; s++) {
    slotEls.push(custsEl.querySelector('[data-slot="' + s + '"]'));
  }

  /* ---- 슬롯 래퍼는 한 번만 만들어 두고 안쪽만 갈아 끼웁니다 ---- */
  function makeSlot(host, cls, act, idx, list) {
    var el = document.createElement('div');
    el.className = cls;
    el.setAttribute('data-act', act);
    el.setAttribute('data-idx', String(idx));
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    host.appendChild(el);
    list.push(el);
    return el;
  }
  for (var g0 = 0; g0 < 2; g0++) makeSlot(grillEl, 'bg-rush-gslot is-empty', 'gs', g0, grillEls);
  for (var p0 = 0; p0 < 2; p0++) makeSlot(platesEl, 'bg-rush-plate is-empty', 'ps', p0, plateEls);
  for (var d0 = 0; d0 < 2; d0++) makeSlot(drinksEl, 'bg-rush-drink is-empty', 'ds', d0, drinkEls);

  function dishOfPlate(p) {
    if (!p.bun || !p.patty) return '';
    return p.special ? 'special' : 'basic';
  }

  function allDone(c) {
    for (var i = 0; i < c.done.length; i++) {
      if (!c.done[i]) return false;
    }
    return true;
  }

  /* --------------------------------------------------------- 손님 그리기 */
  function orderHtml(c) {
    var out = '';
    for (var j = 0; j < c.items.length; j++) {
      var it = RUSH_ITEM[c.items[j]];
      out += '<span class="bg-rush-order' + (c.done[j] ? ' is-done' : '') + '">' +
        '<span class="bg-rush-order-e">' + it.e + '</span>' +
        '<span class="bg-rush-order-n">' + it.n + '</span>' +
      '</span>';
    }
    return out;
  }

  function buildCustEl(c) {
    var el = document.createElement('div');
    el.className = 'bg-rush-cust mood-calm is-entering from-' + (c.slot % 2 === 0 ? 'left' : 'right');
    el.setAttribute('data-cid', String(c.id));
    el.innerHTML =
      '<span class="bg-rush-avatar">' + guestSvg(RUSH_GUESTS[c.guest]) + '</span>' +
      '<span class="bg-rush-bubble">' + orderHtml(c) + '</span>' +
      '<span class="bg-rush-pat"><i class="bg-rush-pat-fill" style="width:100%"></i></span>';
    return el;
  }

  function paintCust(i) {
    var c = customers[i];
    var el = custEls[i];
    if (!c || !el) return;
    var ratio = Math.max(0, Math.min(1, c.patienceLeft / c.patienceMax));
    var fill = el.querySelector('.bg-rush-pat-fill');
    if (fill) {
      fill.style.width = (ratio * 100) + '%';
      fill.className = 'bg-rush-pat-fill' + (ratio <= 0.25 ? ' is-low' : (ratio <= 0.5 ? ' is-warn' : ''));
    }
    if (c.phase === 'wait') {
      var mood = ratio > 0.62 ? 'calm' : (ratio > 0.32 ? 'neutral' : (ratio > 0.12 ? 'warn' : 'angry'));
      el.classList.remove('mood-calm', 'mood-neutral', 'mood-warn', 'mood-angry', 'mood-joy');
      el.classList.add('mood-' + mood);
    }
    var items = el.querySelectorAll('.bg-rush-order');
    for (var j = 0; j < items.length && j < c.done.length; j++) {
      if (c.done[j]) items[j].classList.add('is-done');
      else items[j].classList.remove('is-done');
    }
  }

  function syncCustomers() {
    for (var i = 0; i < 3; i++) {
      var c = customers[i];
      var el = custEls[i];
      if (c && !el) {
        el = buildCustEl(c);
        custEls[i] = el;
        slotEls[i].classList.remove('is-empty');
        slotEls[i].appendChild(el);
        paintCust(i);
        continue;
      }
      if (!c && el) {
        if (el.parentNode) el.parentNode.removeChild(el);
        custEls[i] = null;
        slotEls[i].classList.add('is-empty');
        continue;
      }
      if (!c || !el) continue;
      if (c.phase === 'happy' && !el.classList.contains('is-leaving-happy')) {
        el.classList.remove('is-entering', 'from-left', 'from-right');
        el.classList.remove('mood-calm', 'mood-neutral', 'mood-warn', 'mood-angry');
        el.classList.add('mood-joy', 'is-leaving-happy');
        el.insertAdjacentHTML('beforeend', '<span class="bg-rush-say is-happy">맛있어요! 👍</span>');
        var b1 = el.querySelector('.bg-rush-bubble');
        if (b1) b1.classList.add('is-faded');
      } else if (c.phase === 'angry' && !el.classList.contains('is-leaving-angry')) {
        el.classList.remove('is-entering', 'from-left', 'from-right');
        el.classList.remove('mood-calm', 'mood-neutral', 'mood-warn', 'mood-joy');
        el.classList.add('mood-angry', 'is-leaving-angry');
        el.insertAdjacentHTML('beforeend', '<span class="bg-rush-say is-angry">너무 늦었어요 😤</span>');
        var b2 = el.querySelector('.bg-rush-bubble');
        if (b2) b2.classList.add('is-faded');
      }
      paintCust(i);
    }
  }

  /* 점수 팝업 (+10! · COMBO x2 +20!) */
  function popScore(slot, text, tone) {
    var host = slotEls[slot];
    if (!host) return;
    var el = document.createElement('span');
    el.className = 'bg-rush-float' + (tone ? ' ' + tone : '');
    el.textContent = text;
    el.style.marginLeft = (Math.random() * 16 - 8) + 'px';
    host.appendChild(el);
    later(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 950);
  }

  /* --------------------------------------------------------- 주방 그리기 */
  function grillInner(i) {
    var st = grill[i];
    var body;
    if (st.state === 'empty') {
      body = '<span class="bg-rush-gslot-plus">＋</span><span class="bg-rush-slot-n">패티 굽기</span>';
    } else if (st.state === 'cooking') {
      body = '<span class="bg-rush-grill-lines"></span><span class="bg-rush-patty is-cooking"></span>' +
        '<span class="bg-rush-heat"></span><span class="bg-rush-gbar"><i></i></span>' +
        '<span class="bg-rush-slot-n is-light">지글지글…</span>';
    } else if (st.state === 'ready') {
      body = '<span class="bg-rush-grill-lines"></span><span class="bg-rush-patty is-ready"></span>' +
        '<span class="bg-rush-slot-n is-gold">완성! 접시로</span>';
    } else {
      body = '<span class="bg-rush-grill-lines"></span><span class="bg-rush-patty is-burnt"></span>' +
        '<span class="bg-rush-smoke"></span><span class="bg-rush-slot-n">탄 패티</span>';
    }
    var trash = (st.state === 'ready' || st.state === 'burnt')
      ? '<span class="bg-rush-trash" data-trash="g' + i + '">🗑️</span>'
      : '';
    return body + trash;
  }

  function plateInner(i) {
    var p = plates[i];
    var dish = dishOfPlate(p);
    var layers = '';
    if (dish) layers += '<span class="bg-rush-layer is-top"></span>';
    if (p.special) layers += '<span class="bg-rush-layer is-lettuce"></span>';
    if (p.patty) layers += '<span class="bg-rush-layer is-patty"></span>';
    if (p.bun) layers += '<span class="bg-rush-layer is-bun"></span>';
    if (!layers) layers = '<span class="bg-rush-bun-hint"></span>';
    var label = dish ? '서빙 →' : (!p.bun ? '번 올리기' : '패티 올리기');
    var trash = (p.bun || p.patty || p.special)
      ? '<span class="bg-rush-trash" data-trash="p' + i + '">🗑️</span>'
      : '';
    return '<span class="bg-rush-stack">' + layers + '</span>' +
      '<span class="bg-rush-plate-base"></span>' +
      '<span class="bg-rush-slot-n' + (dish ? ' is-gold' : '') + '">' + label + '</span>' + trash;
  }

  function drinkInner(i) {
    var ds = drinks[i];
    var label = ds.state === 'ready' ? '서빙 →' : (ds.state === 'brewing' ? '따르는 중' : '음료 붓기');
    return '<span class="bg-rush-nozzle"></span>' +
      '<span class="bg-rush-cup">' +
        (ds.state === 'empty' ? '' : '<i class="bg-rush-cup-fill"></i>') +
        (ds.state === 'brewing' ? '<span class="bg-rush-stream"></span>' : '') +
      '</span>' +
      '<span class="bg-rush-slot-n' + (ds.state === 'ready' ? ' is-gold' : '') + '">' + label + '</span>' +
      (ds.state === 'ready' ? '<span class="bg-rush-trash" data-trash="d' + i + '">🗑️</span>' : '');
  }

  function paintGrill(i) {
    var el = grillEls[i];
    if (!el) return;
    var st = grill[i];
    if (sigG[i] !== st.state) {
      sigG[i] = st.state;
      el.className = 'bg-rush-gslot is-' + st.state;
      el.innerHTML = grillInner(i);
    }
    if (st.state === 'cooking') {
      var f = el.querySelector('.bg-rush-gbar > i');
      if (f) f.style.width = Math.max(0, Math.min(100, ((Date.now() - st.startAt) / RUSH_PATTY_MS) * 100)) + '%';
    }
  }

  function paintPlate(i) {
    var el = plateEls[i];
    if (!el) return;
    var p = plates[i];
    var dish = dishOfPlate(p);
    var sig = (p.bun ? '1' : '0') + (p.patty ? '1' : '0') + (p.special ? '1' : '0') + (dish ? 'D' : '');
    if (sigP[i] !== sig) {
      sigP[i] = sig;
      el.className = 'bg-rush-plate' + (dish ? ' is-dish' : (p.bun || p.patty ? ' is-started' : ' is-empty'));
      el.innerHTML = plateInner(i);
    }
  }

  function paintDrink(i) {
    var el = drinkEls[i];
    if (!el) return;
    var ds = drinks[i];
    if (sigD[i] !== ds.state) {
      sigD[i] = ds.state;
      el.className = 'bg-rush-drink is-' + (ds.state === 'ready' ? 'ready' : (ds.state === 'brewing' ? 'filling' : 'empty'));
      el.innerHTML = drinkInner(i);
    }
    if (ds.state === 'brewing') {
      var f = el.querySelector('.bg-rush-cup-fill');
      if (f) f.style.height = Math.max(0, Math.min(100, ((Date.now() - ds.startAt) / RUSH_DRINK_MS) * 100)) + '%';
    }
  }

  function paintKitchen() {
    for (var g = 0; g < 2; g++) paintGrill(g);
    for (var p = 0; p < 2; p++) paintPlate(p);
    for (var d = 0; d < 2; d++) paintDrink(d);
  }

  function paintHud() {
    scoreEl.textContent = String(score);
    comboEl.textContent = 'x' + comboStreak;
    servedEl.textContent = String(servedCustomers);
  }

  function paintAll() {
    paintHud();
    syncCustomers();
    paintKitchen();
  }

  /* ------------------------------------------------------------- 손님 흐름 */
  function spawn(slot) {
    var pool = ['basic', 'special', 'drink'];
    var a = pool[Math.floor(Math.random() * pool.length)];
    var items = [a];
    if (Math.random() < 0.45) {
      var b = a;
      var guard = 0;
      while (b === a && guard < 12) {
        b = pool[Math.floor(Math.random() * pool.length)];
        guard += 1;
      }
      items.push(b);
    }
    var max = 16000 + Math.floor(Math.random() * 9000);
    customers[slot] = {
      id: nextId,
      slot: slot,
      guest: Math.floor(Math.random() * RUSH_GUESTS.length),
      items: items,
      done: items.map(function () { return false; }),
      patienceMax: max,
      patienceLeft: max,
      phase: 'wait',
      leaveAt: 0
    };
    nextId += 1;
  }

  function findTarget(dishKey) {
    var best = -1;
    var bestLeft = Infinity;
    for (var i = 0; i < customers.length; i++) {
      var c = customers[i];
      if (!c || c.phase !== 'wait') continue;
      for (var j = 0; j < c.items.length; j++) {
        if (c.items[j] === dishKey && !c.done[j] && c.patienceLeft < bestLeft) {
          bestLeft = c.patienceLeft;
          best = i;
        }
      }
    }
    return best;
  }

  function serveItem(dishKey, clearFn) {
    var idx = findTarget(dishKey);
    if (idx < 0) {
      statusEl.textContent = '지금은 ' + RUSH_ITEM[dishKey].n + '을 기다리는 손님이 없어요.';
      sfx.nope();
      return;
    }
    var c = customers[idx];
    for (var k = 0; k < c.items.length; k++) {
      if (c.items[k] === dishKey && !c.done[k]) { c.done[k] = true; break; }
    }
    var now = Date.now();
    var bonus = 0;
    if (lastServeAt && now - lastServeAt <= RUSH_COMBO_WINDOW) {
      comboStreak += 1;
      bonus = Math.min(30, comboStreak * 10);
    } else {
      comboStreak = 0;
    }
    lastServeAt = now;
    score += 10 + bonus;
    clearFn();
    popScore(idx, '+' + (10 + bonus) + (bonus ? ' COMBO!' : ''));
    sfx.serve(comboStreak);
    if (allDone(c)) {
      servedCustomers += 1;
      score += 15;
      c.phase = 'happy';
      c.leaveAt = now;
      popScore(idx, '+25!');
      statusEl.textContent = '서빙 완료! +' + (25 + bonus) + '점' + (bonus ? ' (COMBO +' + bonus + ')' : '') + ' — 손님이 좋아하며 나갑니다.';
      sfx.happy();
    } else {
      statusEl.textContent = RUSH_ITEM[dishKey].n + ' 서빙! +' + (10 + bonus) + '점' + (bonus ? ' (COMBO +' + bonus + ')' : '');
    }
    paintAll();
  }

  /* --------------------------------------------------------------- 조리 */
  function startPatty(idx) {
    var target = -1;
    if (idx >= 0 && grill[idx] && grill[idx].state === 'empty') {
      target = idx;
    } else {
      for (var i = 0; i < grill.length; i++) {
        if (grill[i].state === 'empty') { target = i; break; }
      }
    }
    if (target < 0) {
      statusEl.textContent = '그릴이 꽉 찼어요 — 다 익은 패티를 접시로 옮겨 주세요.';
      sfx.nope();
      return;
    }
    var now = Date.now();
    grill[target] = { state: 'cooking', startAt: now, readyAt: now + RUSH_PATTY_MS };
    statusEl.textContent = '철판에 생패티를 올렸어요. 지글지글…';
    sfx.sizzle();
    paintAll();
  }

  function addTopping() {
    for (var i = 0; i < plates.length; i++) {
      var p = plates[i];
      if (p.bun && !p.special) {
        p.special = true;
        statusEl.textContent = p.patty
          ? '토핑을 올려 스페셜 버거 완성!'
          : '토핑을 올렸어요. 이제 구운 패티를 올리면 스페셜 버거 완성!';
        sfx.topping();
        paintAll();
        return;
      }
    }
    statusEl.textContent = '번이 올라간 접시에만 토핑을 올릴 수 있어요 — 빈 접시를 눌러 번을 먼저 올려 주세요.';
    sfx.nope();
  }

  function startDrink(idx) {
    var target = -1;
    if (idx >= 0 && drinks[idx] && drinks[idx].state === 'empty') target = idx;
    else {
      for (var i = 0; i < drinks.length; i++) {
        if (drinks[i].state === 'empty') { target = i; break; }
      }
    }
    if (target < 0) {
      statusEl.textContent = '음료 머신이 꽉 찼어요 — 완성된 음료를 서빙해 주세요.';
      sfx.nope();
      return;
    }
    var now = Date.now();
    drinks[target] = { state: 'brewing', startAt: now, readyAt: now + RUSH_DRINK_MS };
    statusEl.textContent = '음료 머신에서 컵에 음료를 따르고 있어요.';
    sfx.drink();
    paintAll();
  }

  function tapGrill(idx) {
    var st = grill[idx];
    if (!st) return;
    if (st.state === 'empty') { startPatty(idx); return; }
    if (st.state === 'burnt') {
      grill[idx] = { state: 'empty', startAt: 0, readyAt: 0 };
      statusEl.textContent = '탄 패티를 버렸어요.';
      sfx.push();
      paintAll();
      return;
    }
    if (st.state !== 'ready') {
      statusEl.textContent = '아직 지글지글 익는 중이에요.';
      return;
    }
    for (var i = 0; i < plates.length; i++) {
      if (plates[i].bun && !plates[i].patty) {
        plates[i].patty = true;
        grill[idx] = { state: 'empty', startAt: 0, readyAt: 0 };
        statusEl.textContent = '구운 패티를 접시에 올렸어요. 완성하면 접시를 눌러 서빙하세요!';
        sfx.topping();
        paintAll();
        return;
      }
    }
    statusEl.textContent = '패티를 올릴 접시가 없어요 — 빈 접시를 눌러 번을 먼저 올려 주세요.';
    sfx.nope();
  }

  function tapPlate(idx) {
    var p = plates[idx];
    if (!p) return;
    var dish = dishOfPlate(p);
    if (!dish) {
      if (!p.bun && !p.patty) {
        p.bun = true;
        statusEl.textContent = '빈 접시에 번을 올렸어요. 이제 철판 그릴을 눌러 패티를 구우세요.';
        sfx.topping();
      } else {
        statusEl.textContent = '패티를 올려야 버거가 완성됩니다.';
        sfx.nope();
      }
      paintAll();
      return;
    }
    serveItem(dish, function () {
      plates[idx] = { bun: false, patty: false, special: false };
    });
  }

  function tapDrink(idx) {
    var ds = drinks[idx];
    if (!ds) return;
    if (ds.state === 'empty') { startDrink(idx); return; }
    if (ds.state !== 'ready') {
      statusEl.textContent = '음료가 아직 채워지는 중이에요.';
      return;
    }
    serveItem('drink', function () {
      drinks[idx] = { state: 'empty', startAt: 0, readyAt: 0 };
    });
  }

  function discard(code) {
    var kind = code.charAt(0);
    var idx = Number(code.charAt(1));
    if (kind === 'g') grill[idx] = { state: 'empty', startAt: 0, readyAt: 0 };
    else if (kind === 'p') plates[idx] = { bun: false, patty: false, special: false };
    else if (kind === 'd') drinks[idx] = { state: 'empty', startAt: 0, readyAt: 0 };
    statusEl.textContent = '버렸어요.';
    sfx.push();
    paintAll();
  }

  function onClick(ev) {
    if (finished) return;
    var target = ev.target;
    if (!target || !target.closest) return;
    var trash = target.closest('[data-trash]');
    if (trash) {
      ev.stopPropagation();
      discard(trash.getAttribute('data-trash'));
      return;
    }
    var el = target.closest('[data-act]');
    if (!el) return;
    var act = el.getAttribute('data-act');
    var idx = Number(el.getAttribute('data-idx') || 0);
    if (act === 'top') addTopping();
    else if (act === 'gs') tapGrill(idx);
    else if (act === 'ps') tapPlate(idx);
    else if (act === 'ds') tapDrink(idx);
  }

  /* --------------------------------------------------------------- 진행 */
  function tick() {
    var now = Date.now();
    var dt = lastNow ? Math.min(400, now - lastNow) : 0;
    lastNow = now;
    var left = Math.max(0, endAt - now);
    timeEl.textContent = (left / 1000).toFixed(1);
    barEl.style.width = Math.max(0, Math.min(100, (left / RUSH_DURATION) * 100)) + '%';
    paintHud();

    for (var i = 0; i < customers.length; i++) {
      var c = customers[i];
      if (c && (c.phase === 'happy' || c.phase === 'angry')) {
        if (now - c.leaveAt >= RUSH_LEAVE_MS) {
          customers[i] = null;
          nextSpawnAt[i] = now + RUSH_RESPAWN_MS;
        }
        continue;
      }
      if (c) {
        c.patienceLeft -= dt;
        if (c.patienceLeft <= 0) {
          c.patienceLeft = 0;
          lostCustomers += 1;
          comboStreak = 0;
          lastServeAt = 0;
          c.phase = 'angry';
          c.leaveAt = now;
          popScore(i, '😤', 'is-bad');
          sfx.sad();
          statusEl.textContent = '손님이 기다리다 화나서 떠났어요…';
        }
      } else if (now >= nextSpawnAt[i] && left > 0) {
        spawn(i);
        sfx.door();
      }
    }
    syncCustomers();

    for (var g = 0; g < grill.length; g++) {
      var st = grill[g];
      if (st.state === 'cooking' && now >= st.readyAt) {
        st.state = 'ready';
        st.readyAt = now;
        sfx.ready();
      } else if (st.state === 'ready' && now - st.readyAt >= RUSH_BURN_MS) {
        st.state = 'burnt';
      }
    }

    for (var d = 0; d < drinks.length; d++) {
      var ds = drinks[d];
      if (ds.state === 'brewing' && now >= ds.readyAt) ds.state = 'ready';
    }

    paintKitchen();

    if (left <= 0 && !finished) finish();
  }

  function finish() {
    if (finished) return;
    finished = true;
    clearAllTimers();
    var total = servedCustomers + lostCustomers;
    var accuracy = total ? Math.round((servedCustomers / total) * 100) : 0;
    statusEl.textContent = '영업 종료 — ' + score + '점 · 서빙 ' + servedCustomers + '명';
    sfx.close();
    done({ game_key: 'order_cooking', score: score, metric_ms: null, accuracy: accuracy });
  }

  playEl.addEventListener('click', onClick);
  /* 더블클릭(더블탭) 기본동작 차단 — 화면 확대·텍스트 선택 방지 */
  playEl.addEventListener('dblclick', function (ev) { ev.preventDefault(); });

  later(function () {
    if (finished) return;
    var now = Date.now();
    endAt = now + RUSH_DURATION;
    lastNow = now;
    nextSpawnAt = [now, now + 1100, now + 2200];
    paintAll();
    statusEl.textContent = '영업 시작! 손님이 왔어요 — 접시·그릴·토핑·음료를 눌러 요리하세요.';
    sfx.start();
    every(tick, 80);
    tick();
  }, 700);
}

/* ------------- 6) 블록 블라스트 (block_blast · 8×8 블록 퍼즐)
   · 아래 3개 조각을 보드로 **끌어다 놓는 드래그 앤 드롭**이 기본 조작입니다.
     (짧게 탭해 조각을 고른 뒤 보드 칸을 누르는 방법도 보조로 함께 동작합니다.)
   · 가로·세로 8칸이 꽉 차면 줄이 지워집니다.
   · 점수 = 놓은 칸 수 × 2 + 줄 보너스(1줄 10 · 2줄 30 · 3줄 60 · 4줄 이상 100) + 콤보 보너스
   · 3조각을 모두 쓰면 새 조각 3개를 받고, 남은 조각 중 하나도 놓을 곳이 없으면 결과를 저장합니다. */
var BB_N = 8;
var BB_LIFT = 62;          /* 드래그 중 조각을 손가락보다 위로 띄우는 높이(px) */
var BB_CELL_POINTS = 2;
var BB_LINE_POINTS = [0, 10, 30, 60, 100];
var BB_COLORS = ['c1', 'c2', 'c3', 'c4', 'c5'];
var BB_POOL = [
  { w: 1, h: 1, cells: [[0, 0]] },
  { w: 2, h: 1, cells: [[0, 0], [0, 1]] },
  { w: 1, h: 2, cells: [[0, 0], [1, 0]] },
  { w: 3, h: 1, cells: [[0, 0], [0, 1], [0, 2]] },
  { w: 1, h: 3, cells: [[0, 0], [1, 0], [2, 0]] },
  { w: 4, h: 1, cells: [[0, 0], [0, 1], [0, 2], [0, 3]] },
  { w: 1, h: 4, cells: [[0, 0], [1, 0], [2, 0], [3, 0]] },
  { w: 2, h: 2, cells: [[0, 0], [0, 1], [1, 0], [1, 1]] },
  /* ㄱ자 3칸 — 네 방향 */
  { w: 2, h: 2, cells: [[0, 0], [0, 1], [1, 0]] },
  { w: 2, h: 2, cells: [[0, 0], [0, 1], [1, 1]] },
  { w: 2, h: 2, cells: [[0, 0], [1, 0], [1, 1]] },
  { w: 2, h: 2, cells: [[0, 1], [1, 0], [1, 1]] },
  /* ㄴ자 4칸 */
  { w: 3, h: 2, cells: [[0, 0], [0, 1], [0, 2], [1, 2]] },
  { w: 3, h: 2, cells: [[0, 0], [0, 1], [0, 2], [1, 0]] },
  { w: 2, h: 3, cells: [[0, 0], [1, 0], [2, 0], [2, 1]] },
  { w: 2, h: 3, cells: [[0, 1], [1, 1], [2, 0], [2, 1]] },
  { w: 2, h: 3, cells: [[0, 0], [0, 1], [1, 0], [2, 0]] },
  { w: 2, h: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] },
  { w: 3, h: 2, cells: [[0, 0], [1, 0], [1, 1], [1, 2]] },
  { w: 3, h: 2, cells: [[0, 2], [1, 0], [1, 1], [1, 2]] },  /* T자 · S자 · Z자 */
  { w: 3, h: 2, cells: [[0, 0], [0, 1], [0, 2], [1, 1]] },
  { w: 3, h: 2, cells: [[0, 1], [1, 0], [1, 1], [1, 2]] },
  { w: 2, h: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
  { w: 2, h: 3, cells: [[0, 1], [1, 0], [1, 1], [2, 0]] },
  /* 3×2 큰 블록 */
  { w: 3, h: 2, cells: [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]] }
];

function bbMakePiece(def) {
  return {
    w: def.w,
    h: def.h,
    cells: def.cells,
    color: BB_COLORS[Math.floor(Math.random() * BB_COLORS.length)],
    used: false
  };
}

function bbRandomPiece(smallOnly) {
  var pool = BB_POOL;
  if (smallOnly) {
    pool = BB_POOL.filter(function (d) { return d.cells.length <= 3; });
  }
  return bbMakePiece(pool[Math.floor(Math.random() * pool.length)]);
}

function runBlockBlast(playEl, done) {
  var grid = [];
  for (var gi = 0; gi < BB_N * BB_N; gi++) grid.push('');
  var pieces = [];
  var selected = -1;
  var score = 0;
  var linesTotal = 0;
  var combo = 0;
  var locked = false;
  var finished = false;
  var clearing = {};
  var ghost = null;
  var dragState = null;
  var suppressTrayClick = 0;

  var cellsHtml = '';
  for (var b = 0; b < BB_N * BB_N; b++) {
    cellsHtml += '<button type="button" class="bg-bb-cell" data-idx="' + b + '" aria-label="' +
      (Math.floor(b / BB_N) + 1) + '행 ' + (b % BB_N + 1) + '열"></button>';
  }

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">점수<strong id="bg-bb-score">0</strong></span>' +
      '<span class="bg-hud-item">지운 줄<strong id="bg-bb-lines">0</strong></span>' +
      '<span class="bg-hud-item">콤보<strong id="bg-bb-combo">x0</strong></span>' +
    '</div>' +
    '<div class="bg-bb-board" id="bg-bb-board">' + cellsHtml + '</div>' +
    '<div class="bg-bb-tray" id="bg-bb-tray"></div>' +
    '<p class="bg-status" id="bg-status">조각을 고르고 보드에 놓아 보세요.</p>';

  var boardEl = playEl.querySelector('#bg-bb-board');
  var trayEl = playEl.querySelector('#bg-bb-tray');
  var statusEl = playEl.querySelector('#bg-status');
  var scoreEl = playEl.querySelector('#bg-bb-score');
  var linesEl = playEl.querySelector('#bg-bb-lines');
  var comboEl = playEl.querySelector('#bg-bb-combo');
  var cellEls = boardEl.querySelectorAll('.bg-bb-cell');

  function at(r, c) { return r * BB_N + c; }

  function fits(piece, r0, c0) {
    if (r0 < 0 || c0 < 0 || r0 + piece.h > BB_N || c0 + piece.w > BB_N) return false;
    for (var i = 0; i < piece.cells.length; i++) {
      var rr = r0 + piece.cells[i][0];
      var cc = c0 + piece.cells[i][1];
      if (rr < 0 || cc < 0 || rr >= BB_N || cc >= BB_N) return false;
      if (grid[at(rr, cc)]) return false;
    }
    return true;
  }

  function fitsAnywhere(piece) {
    for (var r = 0; r + piece.h <= BB_N; r++) {
      for (var c = 0; c + piece.w <= BB_N; c++) {
        if (fits(piece, r, c)) return true;
      }
    }
    return false;
  }

  function remaining() {
    var out = [];
    for (var i = 0; i < pieces.length; i++) {
      if (pieces[i] && !pieces[i].used) out.push(i);
    }
    return out;
  }

  function hasAnyMove() {
    var left = remaining();
    for (var i = 0; i < left.length; i++) {
      if (fitsAnywhere(pieces[left[i]])) return true;
    }
    return false;
  }

  function filledCount() {
    var n = 0;
    for (var i = 0; i < grid.length; i++) if (grid[i]) n += 1;
    return n;
  }

  /* --------------------------------------------------------- 그리기 */
  function paintBoard() {
    for (var i = 0; i < cellEls.length; i++) {
      var cls = 'bg-bb-cell';
      if (grid[i]) cls += ' is-filled ' + grid[i];
      if (clearing[i]) cls += ' is-clearing';
      if (ghost && ghost.map[i]) cls += ghost.ok ? ' is-ghost ' + ghost.color : ' is-ghost-bad';
      if (ghost && ghost.lines && ghost.lines[i]) cls += ' is-ghost-line';
      cellEls[i].className = cls;
    }
  }

  function paintHud() {
    scoreEl.textContent = String(score);
    linesEl.textContent = String(linesTotal);
    comboEl.textContent = 'x' + combo;
  }

  function pieceMiniGrid(piece) {
    var out = '';
    for (var r = 0; r < piece.h; r++) {
      for (var c = 0; c < piece.w; c++) {
        var on = false;
        for (var i = 0; i < piece.cells.length; i++) {
          if (piece.cells[i][0] === r && piece.cells[i][1] === c) { on = true; break; }
        }
        out += '<span class="bg-bb-mini' + (on ? ' is-on ' + piece.color : ' is-off') + '"></span>';
      }
    }
    return '<span class="bg-bb-mini-grid" style="grid-template-columns:repeat(' + piece.w + ',1fr)">' + out + '</span>';
  }

  function paintTray() {
    var html = '';
    for (var i = 0; i < 3; i++) {
      var p = pieces[i];
      if (!p || p.used) {
        html += '<span class="bg-bb-slot is-used" aria-hidden="true"></span>';
        continue;
      }
      html += '<button type="button" class="bg-bb-slot' + (selected === i ? ' is-selected' : '') + '"' +
        ' data-piece="' + i + '" aria-label="블록 조각 ' + (i + 1) + ' — ' + p.cells.length + '칸"' +
        ' aria-pressed="' + (selected === i ? 'true' : 'false') + '">' + pieceMiniGrid(p) + '</button>';
    }
    trayEl.innerHTML = html;
  }

  /* ------------------------------------------------------- 새 조각 */
  function trayFits(list) {
    for (var i = 0; i < list.length; i++) {
      if (fitsAnywhere(list[i])) return true;
    }
    return false;
  }

  function newTray() {
    var tight = filledCount() >= 34;
    var out = [];
    for (var i = 0; i < 3; i++) out.push(bbRandomPiece(tight && i === 0));
    var guard = 0;
    while (!trayFits(out) && guard < 40) {
      out[guard % 3] = bbRandomPiece(guard < 24);
      guard += 1;
    }
    return out;
  }

  /* --------------------------------------------------------- 놓기 */
  function selectPiece(i) {
    if (locked || finished) return;
    if (!pieces[i] || pieces[i].used) return;
    if (selected === i) return;
    selected = i;
    sfx.select();
    paintTray();
    statusEl.textContent = '보드에서 놓을 칸을 눌러 주세요.';
  }

  function placePiece(p, r0, c0) {
    locked = true;
    ghost = null;
    for (var i = 0; i < p.cells.length; i++) {
      grid[at(r0 + p.cells[i][0], c0 + p.cells[i][1])] = p.color;
    }
    p.used = true;
    selected = -1;
    score += p.cells.length * BB_CELL_POINTS;
    paintBoard();
    paintTray();
    paintHud();
    sfx.place();
    later(function () { resolveLines(); }, 110);
  }

  function resolveLines() {
    if (finished) return;
    var rows = [];
    var cols = [];
    var r, c;
    for (r = 0; r < BB_N; r++) {
      var rowFull = true;
      for (c = 0; c < BB_N; c++) {
        if (!grid[at(r, c)]) { rowFull = false; break; }
      }
      if (rowFull) rows.push(r);
    }
    for (c = 0; c < BB_N; c++) {
      var colFull = true;
      for (r = 0; r < BB_N; r++) {
        if (!grid[at(r, c)]) { colFull = false; break; }
      }
      if (colFull) cols.push(c);
    }
    var count = rows.length + cols.length;
    if (!count) {
      combo = 0;
      paintHud();
      afterPlace();
      return;
    }

    combo += 1;
    linesTotal += count;
    var base = BB_LINE_POINTS[Math.min(BB_LINE_POINTS.length - 1, count)] || 0;
    var bonus = base + (combo > 1 ? (combo - 1) * 5 : 0);
    score += bonus;
    clearing = {};
    for (var i = 0; i < rows.length; i++) {
      for (c = 0; c < BB_N; c++) clearing[at(rows[i], c)] = true;
    }
    for (var j = 0; j < cols.length; j++) {
      for (r = 0; r < BB_N; r++) clearing[at(r, cols[j])] = true;
    }
    paintBoard();
    paintHud();
    sfx.clear(count);
    statusEl.textContent = (count > 1 ? count + '줄 동시 클리어! ' : '줄 클리어! ') + '+' + bonus + '점' +
      (combo > 1 ? ' · 콤보 x' + combo : '');

    later(function () {
      for (var k = 0; k < grid.length; k++) {
        if (clearing[k]) grid[k] = '';
      }
      clearing = {};
      paintBoard();
      afterPlace();
    }, 340);
  }

  function afterPlace() {
    if (finished) return;
    var left = remaining();
    if (!left.length) {
      pieces = newTray();
      selected = 0;
      paintTray();
      sfx.refill();
      later(function () {
        if (finished) return;
        if (!hasAnyMove()) { gameOver(); return; }
        locked = false;
        if (remaining().length === 1) selected = remaining()[0];
        paintTray();
        statusEl.textContent = '새 조각 3개! 이어서 놓아 보세요.';
      }, 240);
      return;
    }
    if (!hasAnyMove()) { gameOver(); return; }
    locked = false;
    if (remaining().length === 1) {
      selected = remaining()[0];
      paintTray();
      statusEl.textContent = '마지막 조각이에요. 보드에서 놓을 칸을 눌러 주세요.';
      return;
    }
    if (selected < 0 || !pieces[selected] || pieces[selected].used) {
      selected = remaining()[0];
    }
    paintTray();
    statusEl.textContent = '다음 조각을 골라 보드에 놓아 보세요.';
  }

  function gameOver() {
    if (finished) return;
    finished = true;
    locked = true;
    cleanupDrag();
    paintBoard();
    clearAllTimers();
    statusEl.textContent = '더 이상 놓을 곳이 없어요! ' + score + '점으로 기록을 저장합니다.';
    sfx.close();
    later(function () {
      done({ game_key: 'block_blast', score: score, metric_ms: null, accuracy: null });
    }, 950);
  }

  /* --------------------------------------------------------- 입력 */
  function onTray(ev) {
    if (Date.now() < suppressTrayClick) return;
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-piece]') : null;
    if (!el) return;
    selectPiece(Number(el.getAttribute('data-piece')));
  }

  function showGhost(idx) {
    if (dragState || selected < 0 || locked || finished) return;
    var p = pieces[selected];
    if (!p || p.used) return;
    var r0 = Math.floor(idx / BB_N);
    var c0 = idx % BB_N;
    var map = {};
    for (var i = 0; i < p.cells.length; i++) {
      var r = r0 + p.cells[i][0];
      var c = c0 + p.cells[i][1];
      if (r < BB_N && c < BB_N) map[at(r, c)] = true;
    }
    ghost = { map: map, ok: fits(p, r0, c0), color: p.color };
    paintBoard();
  }

  function clearGhost() {
    if (!ghost) return;
    ghost = null;
    paintBoard();
  }

  function onBoard(ev) {
    if (finished || dragState) return;
    var el = ev.target && ev.target.closest ? ev.target.closest('.bg-bb-cell') : null;
    if (!el) return;
    if (locked) return;
    var idx = Number(el.getAttribute('data-idx'));
    if (selected < 0) {
      sfx.nope();
      statusEl.textContent = '아래 블록 조각을 먼저 고르거나, 조각을 보드로 끌어다 놓아 주세요.';
      return;
    }
    var p = pieces[selected];
    var r0 = Math.floor(idx / BB_N);
    var c0 = idx % BB_N;
    if (!p || !fits(p, r0, c0)) {
      sfx.nope();
      el.classList.remove('is-blocked');
      void el.offsetWidth;
      el.classList.add('is-blocked');
      later(function () { el.classList.remove('is-blocked'); }, 360);
      statusEl.textContent = '여기에는 이 조각을 놓을 수 없어요. 다른 칸을 눌러 주세요.';
      return;
    }
    placePiece(p, r0, c0);
  }

  /* ------------------------------------------- 드래그 앤 드롭 (기본 조작) */
  function boardMetrics() {
    var c0 = cellEls[0].getBoundingClientRect();
    var c1 = cellEls[1].getBoundingClientRect();
    var c8 = cellEls[8].getBoundingClientRect();
    return {
      cellW: c0.width,
      cellH: c0.height,
      strideX: c1.left - c0.left,
      strideY: c8.top - c0.top,
      originX: c0.left + c0.width / 2,
      originY: c0.top + c0.height / 2
    };
  }

  function buildDragNode(p, m) {
    var gap = Math.max(1, m.strideX - m.cellW);
    var el = document.createElement('div');
    el.className = 'bg-bb-drag';
    el.setAttribute('aria-hidden', 'true');
    el.style.gridTemplateColumns = 'repeat(' + p.w + ', ' + m.cellW + 'px)';
    el.style.gap = gap + 'px';
    el.style.width = (p.w * m.cellW + (p.w - 1) * gap) + 'px';
    el.style.height = (p.h * m.cellH + (p.h - 1) * gap) + 'px';
    for (var r = 0; r < p.h; r++) {
      for (var c = 0; c < p.w; c++) {
        var on = false;
        for (var i = 0; i < p.cells.length; i++) {
          if (p.cells[i][0] === r && p.cells[i][1] === c) { on = true; break; }
        }
        var cell = document.createElement('span');
        cell.className = 'bg-bb-cell' + (on ? ' is-filled ' + p.color : ' is-void');
        cell.style.width = m.cellW + 'px';
        cell.style.height = m.cellH + 'px';
        el.appendChild(cell);
      }
    }
    return el;
  }

  function positionDragNode(x, y, moved) {
    var d = dragState;
    if (!d) return;
    var w = d.node.offsetWidth || 0;
    var h = d.node.offsetHeight || 0;
    var left = x - w / 2;
    var top = y - BB_LIFT - h;
    if (top < 4) top = 4;
    d.left = left;
    d.top = top;
    d.node.style.left = Math.round(left) + 'px';
    d.node.style.top = Math.round(top) + 'px';
    if (moved) d.node.classList.add('is-moved');
  }

  /* 끌고 다니는 조각이 놓일 칸 + 그 배치로 지워질 줄을 미리 보여줍니다. */
  function updateDragTarget() {
    var d = dragState;
    if (!d) return;
    var p = pieces[d.idx];
    if (!p || p.used) { ghost = null; paintBoard(); return; }
    var m = boardMetrics();
    var col = Math.round((d.left + m.cellW / 2 - m.originX) / m.strideX);
    var row = Math.round((d.top + m.cellH / 2 - m.originY) / m.strideY);
    if (!fits(p, row, col)) {
      d.row = -1;
      d.col = -1;
      d.ok = false;
      ghost = null;
      if (row >= 0 && row < BB_N && col >= 0 && col < BB_N) {
        var bad = {};
        for (var i = 0; i < p.cells.length; i++) {
          var rr = row + p.cells[i][0];
          var cc = col + p.cells[i][1];
          if (rr >= 0 && rr < BB_N && cc >= 0 && cc < BB_N) bad[at(rr, cc)] = true;
        }
        ghost = { map: bad, ok: false, color: p.color };
      }
      paintBoard();
      return;
    }

    d.row = row;
    d.col = col;
    d.ok = true;
    var map = {};
    var sim = grid.slice();
    for (var k = 0; k < p.cells.length; k++) {
      var pr = row + p.cells[k][0];
      var pc = col + p.cells[k][1];
      map[at(pr, pc)] = true;
      sim[at(pr, pc)] = p.color;
    }
    var lines = {};
    var r2, c2;
    for (r2 = 0; r2 < BB_N; r2++) {
      var full = true;
      for (c2 = 0; c2 < BB_N; c2++) { if (!sim[at(r2, c2)]) { full = false; break; } }
      if (full) { for (c2 = 0; c2 < BB_N; c2++) lines[at(r2, c2)] = true; }
    }
    for (c2 = 0; c2 < BB_N; c2++) {
      var fullC = true;
      for (r2 = 0; r2 < BB_N; r2++) { if (!sim[at(r2, c2)]) { fullC = false; break; } }
      if (fullC) { for (r2 = 0; r2 < BB_N; r2++) lines[at(r2, c2)] = true; }
    }
    ghost = { map: map, ok: true, color: p.color, lines: lines };
    paintBoard();
  }

  function removeDragListeners() {
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragUp);
    window.removeEventListener('pointercancel', onDragCancel);
    window.removeEventListener('blur', onDragCancel);
  }

  function cleanupDrag() {
    removeDragListeners();
    if (dragState && dragState.node && dragState.node.parentNode) {
      dragState.node.parentNode.removeChild(dragState.node);
    }
    dragState = null;
    ghost = null;
    if (activeDragCancel === cleanupDrag) activeDragCancel = null;
  }

  function onDragMove(ev) {
    if (!dragState) return;
    if (ev.cancelable) ev.preventDefault();
    var dx = ev.clientX - dragState.startX;
    var dy = ev.clientY - dragState.startY;
    if (!dragState.moved && (dx * dx + dy * dy) > 36) {
      dragState.moved = true;
      statusEl.textContent = '손가락을 떼면 그 자리에 놓입니다. 빛나는 줄을 노려 보세요!';
    }
    positionDragNode(ev.clientX, ev.clientY, dragState.moved);
    updateDragTarget();
  }

  function onDragUp() {
    if (!dragState) return;
    var d = dragState;
    var wasMoved = d.moved;
    var ok = d.ok;
    var row = d.row;
    var col = d.col;
    var idx = d.idx;
    cleanupDrag();
    paintBoard();
    if (!wasMoved) {
      /* 거의 움직이지 않은 탭 — 조각 선택(탭 → 보드 칸 방법의 보조 조작) */
      selectPiece(idx);
      return;
    }
    suppressTrayClick = Date.now() + 450;
    if (ok) {
      var p = pieces[idx];
      if (p && !p.used && fits(p, row, col)) placePiece(p, row, col);
      return;
    }
    sfx.nope();
    paintTray();
    statusEl.textContent = '보드 안의 놓을 수 있는 칸에 놓아 주세요.';
  }

  function onDragCancel() {
    if (!dragState) return;
    cleanupDrag();
    paintBoard();
    paintTray();
    suppressTrayClick = Date.now() + 450;
    statusEl.textContent = '드래그를 취소했어요. 조각을 다시 끌어다 놓아 보세요.';
  }

  function onTrayPointerDown(ev) {
    if (finished || locked || dragState) return;
    if (typeof ev.button === 'number' && ev.button > 0) return;
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-piece]') : null;
    if (!el) return;
    var idx = Number(el.getAttribute('data-piece'));
    var p = pieces[idx];
    if (!p || p.used) return;
    if (ev.cancelable) ev.preventDefault();
    var m = boardMetrics();
    var node = buildDragNode(p, m);
    document.body.appendChild(node);
    dragState = {
      idx: idx,
      node: node,
      startX: ev.clientX,
      startY: ev.clientY,
      moved: false,
      row: -1,
      col: -1,
      ok: false,
      left: 0,
      top: 0
    };
    activeDragCancel = cleanupDrag;
    selectPiece(idx);
    positionDragNode(ev.clientX, ev.clientY, false);
    updateDragTarget();
    window.addEventListener('pointermove', onDragMove, { passive: false });
    window.addEventListener('pointerup', onDragUp);
    window.addEventListener('pointercancel', onDragCancel);
    window.addEventListener('blur', onDragCancel);
    statusEl.textContent = '조각을 보드 위로 끌어다 놓아 보세요.';
  }

  trayEl.addEventListener('click', onTray);
  trayEl.addEventListener('pointerdown', onTrayPointerDown);
  boardEl.addEventListener('click', onBoard);
  boardEl.addEventListener('pointermove', function (ev) {
    if (dragState) return;
    if (ev.pointerType && ev.pointerType !== 'mouse') return;
    var el = ev.target && ev.target.closest ? ev.target.closest('.bg-bb-cell') : null;
    if (el) showGhost(Number(el.getAttribute('data-idx')));
  });
  boardEl.addEventListener('pointerleave', clearGhost);

  /* --------------------------------------------------------- 시작 */
  pieces = newTray();
  selected = 0;
  paintBoard();
  paintTray();
  paintHud();
  later(function () {
    if (finished) return;
    statusEl.textContent = '아래 조각을 보드로 끌어다 놓아 보세요. 가로·세로 8칸을 채우면 줄이 지워집니다!';
    sfx.start();
  }, 500);
}

/* --------------------------------------------- 7) 미니 스도쿠 (mini_sudoku) */
var SD_SIZE = 6;
var SD_BLANKS = 18;
var SD_HINTS = 2;

/* 6×6 판의 2×3 박스 번호 (0~5) */
function sdBoxIndex(r, c) {
  return Math.floor(r / 2) * 2 + Math.floor(c / 3);
}

function sdCanPut(grid, r, c, v) {
  var i;
  for (i = 0; i < SD_SIZE; i++) {
    if (grid[r * SD_SIZE + i] === v) return false;
    if (grid[i * SD_SIZE + c] === v) return false;
  }
  var br = Math.floor(r / 2) * 2;
  var bc = Math.floor(c / 3) * 3;
  for (var rr = br; rr < br + 2; rr++) {
    for (var cc = bc; cc < bc + 3; cc++) {
      if (grid[rr * SD_SIZE + cc] === v) return false;
    }
  }
  return true;
}

function sdShuffledDigits() {
  var arr = [];
  for (var i = 1; i <= SD_SIZE; i++) arr.push(i);
  for (var j = arr.length - 1; j > 0; j--) {
    var k = Math.floor(Math.random() * (j + 1));
    var tmp = arr[j];
    arr[j] = arr[k];
    arr[k] = tmp;
  }
  return arr;
}

/* 빈 칸을 무작위 순서로 채워 완성판을 만듭니다. */
function sdFill(grid) {
  var idx = -1;
  for (var i = 0; i < grid.length; i++) {
    if (!grid[i]) { idx = i; break; }
  }
  if (idx < 0) return true;
  var r = Math.floor(idx / SD_SIZE);
  var c = idx % SD_SIZE;
  var order = sdShuffledDigits();
  for (var k = 0; k < order.length; k++) {
    if (sdCanPut(grid, r, c, order[k])) {
      grid[idx] = order[k];
      if (sdFill(grid)) return true;
      grid[idx] = 0;
    }
  }
  return false;
}

/* 해답 개수(최대 limit개) — 빈칸을 뚫어도 답이 하나뿐인지 확인합니다. */
function sdCountSolutions(grid, limit) {
  var idx = -1;
  for (var i = 0; i < grid.length; i++) {
    if (!grid[i]) { idx = i; break; }
  }
  if (idx < 0) return 1;
  var r = Math.floor(idx / SD_SIZE);
  var c = idx % SD_SIZE;
  var count = 0;
  for (var v = 1; v <= SD_SIZE; v++) {
    if (sdCanPut(grid, r, c, v)) {
      grid[idx] = v;
      count += sdCountSolutions(grid, limit - count);
      grid[idx] = 0;
      if (count >= limit) return count;
    }
  }
  return count;
}

/* 매 판 새 퍼즐 — 완성판을 만든 뒤 답이 하나로 유지되는 만큼만 빈칸을 뚫습니다. */
function sdMakePuzzle() {
  var solution = [];
  for (var i = 0; i < SD_SIZE * SD_SIZE; i++) solution.push(0);
  sdFill(solution);
  var puzzle = solution.slice();
  var order = [];
  for (var j = 0; j < puzzle.length; j++) order.push(j);
  for (var k = order.length - 1; k > 0; k--) {
    var t = Math.floor(Math.random() * (k + 1));
    var tmp = order[k];
    order[k] = order[t];
    order[t] = tmp;
  }
  var blanks = 0;
  for (var n = 0; n < order.length && blanks < SD_BLANKS; n++) {
    var cell = order[n];
    var keep = puzzle[cell];
    puzzle[cell] = 0;
    if (sdCountSolutions(puzzle.slice(), 2) !== 1) puzzle[cell] = keep;
    else blanks += 1;
  }
  return { solution: solution, puzzle: puzzle, blanks: blanks };
}

function runMiniSudoku(playEl, done) {
  var made = sdMakePuzzle();
  var solution = made.solution;
  var value = made.puzzle.slice();
  var given = [];
  var notes = [];
  var hintCells = [];
  var i;
  for (i = 0; i < value.length; i++) {
    given.push(Boolean(value[i]));
    notes.push(0);
    hintCells.push(false);
  }
  var blanksTotal = made.blanks;
  var selected = -1;
  var memoMode = false;
  var mistakes = 0;
  var hintsLeft = SD_HINTS;
  var started = false;
  var startAt = 0;
  var finished = false;

  var cellsHtml = '';
  for (i = 0; i < value.length; i++) {
    var r = Math.floor(i / SD_SIZE);
    var c = i % SD_SIZE;
    var cls = 'bg-sdk-cell';
    if (c % 3 === 0 && c > 0) cls += ' is-box-left';
    if (r % 2 === 0 && r > 0) cls += ' is-box-top';
    cellsHtml += '<button type="button" class="' + cls + '" data-cell="' + i + '" ' +
      'aria-label="' + (r + 1) + '행 ' + (c + 1) + '열">' +
      '<span class="bg-sdk-num"></span><span class="bg-sdk-notes"></span></button>';
  }

  var keyHtml = '';
  for (i = 1; i <= SD_SIZE; i++) {
    keyHtml += '<button type="button" class="bg-sdk-key" data-num="' + i + '" aria-label="숫자 ' + i + '">' + i + '</button>';
  }

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">시간<strong id="bg-sdk-time">0.0</strong>초</span>' +
      '<span class="bg-hud-item">남은 칸<strong id="bg-sdk-left">' + blanksTotal + '</strong></span>' +
      '<span class="bg-hud-item">실수<strong id="bg-sdk-miss">0</strong></span>' +
      '<span class="bg-hud-item">힌트<strong id="bg-sdk-hints">' + SD_HINTS + '</strong></span>' +
    '</div>' +
    '<div class="bg-sudoku-board" id="bg-sdk-board">' + cellsHtml + '</div>' +
    '<div class="bg-sudoku-pad" id="bg-sdk-pad">' + keyHtml + '</div>' +
    '<div class="bg-sudoku-tools">' +
      '<button type="button" class="bg-sdk-tool" id="bg-sdk-memo" aria-pressed="false">메모</button>' +
      '<button type="button" class="bg-sdk-tool" id="bg-sdk-erase">지우기</button>' +
      '<button type="button" class="bg-sdk-tool" id="bg-sdk-hint">힌트 <strong>' + SD_HINTS + '</strong></button>' +
    '</div>' +
    '<p class="bg-status" id="bg-status">빈칸을 눌러 고른 뒤 1~6 중 맞는 숫자를 누르세요.</p>';

  var boardEl = playEl.querySelector('#bg-sdk-board');
  var padEl = playEl.querySelector('#bg-sdk-pad');
  var statusEl = playEl.querySelector('#bg-status');
  var timeEl = playEl.querySelector('#bg-sdk-time');
  var leftEl = playEl.querySelector('#bg-sdk-left');
  var missEl = playEl.querySelector('#bg-sdk-miss');
  var hintsEl = playEl.querySelector('#bg-sdk-hints');
  var memoBtn = playEl.querySelector('#bg-sdk-memo');
  var eraseBtn = playEl.querySelector('#bg-sdk-erase');
  var hintBtn = playEl.querySelector('#bg-sdk-hint');
  var cellEls = boardEl.querySelectorAll('.bg-sdk-cell');
  var keyEls = padEl.querySelectorAll('.bg-sdk-key');

  function cellsFilled() {
    var n = 0;
    for (var k = 0; k < value.length; k++) {
      if (!given[k] && value[k]) n += 1;
    }
    return n;
  }

  function notesHtml(mask) {
    var out = '';
    for (var v = 1; v <= SD_SIZE; v++) {
      out += '<i>' + ((mask & (1 << (v - 1))) ? v : '') + '</i>';
    }
    return out;
  }

  function paint() {
    var selR = selected >= 0 ? Math.floor(selected / SD_SIZE) : -1;
    var selC = selected >= 0 ? selected % SD_SIZE : -1;
    var selVal = selected >= 0 ? value[selected] : 0;
    for (var k = 0; k < cellEls.length; k++) {
      var r = Math.floor(k / SD_SIZE);
      var c = k % SD_SIZE;
      var cls = 'bg-sdk-cell';
      if (c % 3 === 0 && c > 0) cls += ' is-box-left';
      if (r % 2 === 0 && r > 0) cls += ' is-box-top';
      if (given[k]) cls += ' is-given';
      else if (value[k]) cls += hintCells[k] ? ' is-hint' : ' is-user';
      if (selected >= 0) {
        if (k === selected) cls += ' is-sel';
        else {
          if (r === selR || c === selC || sdBoxIndex(r, c) === sdBoxIndex(selR, selC)) cls += ' is-peer';
          if (selVal && value[k] === selVal) cls += ' is-same';
        }
      }
      cellEls[k].className = cls;
      cellEls[k].children[0].textContent = value[k] ? String(value[k]) : '';
      cellEls[k].children[1].innerHTML = value[k] ? '' : notesHtml(notes[k]);
    }
  }

  function paintHud() {
    leftEl.textContent = String(blanksTotal - cellsFilled());
    missEl.textContent = String(mistakes);
    hintsEl.textContent = String(hintsLeft);
    hintBtn.innerHTML = '힌트 <strong>' + hintsLeft + '</strong>';
    hintBtn.disabled = hintsLeft <= 0;
  }

  function startTimer() {
    if (started) return;
    started = true;
    startAt = Date.now();
    every(function () {
      if (finished) return;
      timeEl.textContent = ((Date.now() - startAt) / 1000).toFixed(1);
    }, 100);
  }

  function finish() {
    if (finished) return;
    finished = true;
    clearAllTimers();
    var elapsed = started ? Math.max(1, Date.now() - startAt) : 1;
    var ownInputs = Math.max(0, blanksTotal - (SD_HINTS - hintsLeft));
    var attempts = ownInputs + mistakes;
    var accuracy = attempts > 0 ? Math.round((ownInputs / attempts) * 100) : 100;
    timeEl.textContent = (elapsed / 1000).toFixed(1);
    leftEl.textContent = '0';
    statusEl.textContent = '완성! ' + (elapsed / 1000).toFixed(1) + '초 · 실수 ' + mistakes + '회 · 힌트 ' +
      (SD_HINTS - hintsLeft) + '회';
    sfx.chime();
    done({ game_key: 'mini_sudoku', score: elapsed, metric_ms: elapsed, accuracy: accuracy });
  }

  function onCell() {
    if (finished) return;
    var idx = Number(this.getAttribute('data-cell'));
    selected = idx;
    startTimer();
    sfx.select();
    paint();
    if (given[idx]) statusEl.textContent = '처음부터 주어진 숫자예요. 다른 빈칸을 골라 보세요.';
    else if (value[idx]) statusEl.textContent = '쓴 숫자는 [지우기]로 지우거나 메모를 바꿀 수 있어요.';
    else statusEl.textContent = '숫자를 누르거나, [메모]를 켜고 후보 숫자를 적어 보세요.';
  }

  function onKey() {
    if (finished) return;
    var v = Number(this.getAttribute('data-num'));
    if (selected < 0) {
      sfx.nope();
      statusEl.textContent = '먼저 채울 빈칸을 눌러 주세요.';
      return;
    }
    if (given[selected]) {
      sfx.nope();
      statusEl.textContent = '주어진 숫자는 바꿀 수 없어요.';
      return;
    }
    if (value[selected]) {
      sfx.nope();
      statusEl.textContent = '이미 채운 칸이에요. 바꾸려면 [지우기]로 지우세요.';
      return;
    }
    startTimer();
    if (memoMode) {
      if (value[selected]) {
        sfx.nope();
        statusEl.textContent = '숫자가 있는 칸에는 메모를 넣을 수 없어요.';
        return;
      }
      notes[selected] ^= (1 << (v - 1));
      sfx.memo();
      paint();
      return;
    }
    if (v === solution[selected]) {
      value[selected] = v;
      notes[selected] = 0;
      hintCells[selected] = false;
      sfx.pop(v);
      paint();
      paintHud();
      var left = blanksTotal - cellsFilled();
      if (left <= 0) { finish(); return; }
      statusEl.textContent = '좋아요! 남은 칸 ' + left + '개';
      return;
    }
    mistakes += 1;
    sfx.wrong();
    var el = cellEls[selected];
    el.classList.add('is-wrong');
    later(function () {
      el.classList.remove('is-wrong');
      if (!finished) paint();
    }, 400);
    paintHud();
    statusEl.textContent = '앗, 이 칸에 ' + v + '는 들어가지 않아요. 다시 생각해 보세요.';
  }

  function onMemo() {
    if (finished) return;
    memoMode = !memoMode;
    if (memoMode) memoBtn.classList.add('is-on');
    else memoBtn.classList.remove('is-on');
    memoBtn.setAttribute('aria-pressed', memoMode ? 'true' : 'false');
    sfx.tap();
    statusEl.textContent = memoMode
      ? '메모 모드 — 숫자를 누르면 후보 숫자가 적히거나 지워집니다.'
      : '메모 모드를 껐어요. 이제 숫자를 누르면 칸에 들어갑니다.';
  }

  function onErase() {
    if (finished) return;
    if (selected < 0) {
      sfx.nope();
      statusEl.textContent = '지울 칸을 먼저 눌러 주세요.';
      return;
    }
    if (given[selected]) {
      sfx.nope();
      statusEl.textContent = '주어진 숫자는 지울 수 없어요.';
      return;
    }
    if (!value[selected] && !notes[selected]) {
      sfx.nope();
      return;
    }
    value[selected] = 0;
    notes[selected] = 0;
    hintCells[selected] = false;
    sfx.tap();
    paint();
    paintHud();
    statusEl.textContent = '칸을 비웠어요.';
  }

  function onHint() {
    if (finished) return;
    if (hintsLeft <= 0) {
      sfx.nope();
      statusEl.textContent = '힌트를 모두 썼어요. 남은 칸은 직접 채워 보세요.';
      return;
    }
    var target = -1;
    if (selected >= 0 && !given[selected] && !value[selected]) target = selected;
    if (target < 0) {
      for (var k = 0; k < value.length; k++) {
        if (!given[k] && !value[k]) { target = k; break; }
      }
    }
    if (target < 0) return;
    startTimer();
    value[target] = solution[target];
    notes[target] = 0;
    hintCells[target] = true;
    hintsLeft -= 1;
    selected = target;
    sfx.hint();
    paint();
    paintHud();
    var left = blanksTotal - cellsFilled();
    if (left <= 0) { finish(); return; }
    statusEl.textContent = '힌트로 한 칸을 채웠어요 · 남은 힌트 ' + hintsLeft + '회';
  }

  for (i = 0; i < cellEls.length; i++) cellEls[i].addEventListener('click', onCell);
  for (i = 0; i < keyEls.length; i++) keyEls[i].addEventListener('click', onKey);
  memoBtn.addEventListener('click', onMemo);
  eraseBtn.addEventListener('click', onErase);
  hintBtn.addEventListener('click', onHint);

  paint();
  paintHud();
  later(function () {
    if (finished) return;
    sfx.start();
  }, 400);
}

/* ---------------------------------------- 8) 숫자 합 10 매치 (num_match)
   · 9열 보드에서 '같은 숫자' 또는 '합이 10'인 두 칸을 이어 지웁니다.
   · 이어지는 조건: 같은 줄·같은 열에서 사이가 모두 빈칸 · 대각선으로 바로 붙은 칸 ·
     줄 끝에서 다음 줄 첫 칸으로 넘어가는 읽기 순서(사이 모두 빈칸).
   · 한 줄(9칸)을 모두 비우면 그 줄이 사라지고 +20, 보드를 다 비우면 +100. */
var NM_COLS = 9;
var NM_START_ROWS = 4;
var NM_MAX_ROWS = 8;
var NM_PAIR_POINTS = 10;
var NM_ROW_BONUS = 20;
var NM_CLEAR_BONUS = 100;
var NM_COMBO_STEP = 5;
var NM_COMBO_MAX = 25;
var NM_HINTS = 3;
var NM_ADDS = 4;

function nmRandNum() {
  return 1 + Math.floor(Math.random() * 9);
}

function nmCellKey(r, c) {
  return r + ':' + c;
}

/* 읽기 순서(줄 끝 → 다음 줄 첫 칸)에서 i1 과 i2 사이가 모두 빈칸인지 */
function nmGapClear(rows, i1, i2) {
  var from = Math.min(i1, i2);
  var to = Math.max(i1, i2);
  for (var i = from + 1; i < to; i++) {
    var r = Math.floor(i / NM_COLS);
    var c = i % NM_COLS;
    if (rows[r] && rows[r][c]) return false;
  }
  return true;
}

function nmLinkable(rows, a, b) {
  if (!a || !b || (a.r === b.r && a.c === b.c)) return false;
  if (a.r === b.r) return nmGapClear(rows, a.r * NM_COLS + a.c, b.r * NM_COLS + b.c);
  if (a.c === b.c) {
    var from = Math.min(a.r, b.r) + 1;
    var to = Math.max(a.r, b.r);
    for (var r = from; r < to; r++) {
      if (rows[r][a.c]) return false;
    }
    return true;
  }
  if (Math.abs(a.r - b.r) === 1 && Math.abs(a.c - b.c) === 1) return true;
  /* 줄 끝에서 다음 줄 첫 칸처럼 읽기 순서로 이어지는 경우 */
  return nmGapClear(rows, a.r * NM_COLS + a.c, b.r * NM_COLS + b.c);
}

/* 지울 수 있는 쌍 목록 (limit 개까지만 모읍니다) */
function nmCollectPairs(rows, limit) {
  var out = [];
  var cells = [];
  var r, c;
  for (r = 0; r < rows.length; r++) {
    for (c = 0; c < NM_COLS; c++) {
      if (rows[r][c]) cells.push({ r: r, c: c });
    }
  }
  for (var i = 0; i < cells.length; i++) {
    for (var j = i + 1; j < cells.length; j++) {
      var va = rows[cells[i].r][cells[i].c];
      var vb = rows[cells[j].r][cells[j].c];
      if (va !== vb && va + vb !== 10) continue;
      if (!nmLinkable(rows, cells[i], cells[j])) continue;
      out.push([cells[i], cells[j]]);
      if (limit && out.length >= limit) return out;
    }
  }
  return out;
}

function nmCellsLeft(rows) {
  var n = 0;
  for (var r = 0; r < rows.length; r++) {
    for (var c = 0; c < NM_COLS; c++) {
      if (rows[r][c]) n += 1;
    }
  }
  return n;
}

/* 초기 4줄 36칸 — 이을 쌍이 3개 이상 있는 판이 나올 때까지 다시 만듭니다. */
function nmMakeBoard() {
  var rows = [];
  for (var attempt = 0; attempt < 40; attempt++) {
    rows = [];
    for (var r = 0; r < NM_START_ROWS; r++) {
      var row = [];
      for (var c = 0; c < NM_COLS; c++) row.push(nmRandNum());
      rows.push(row);
    }
    if (nmCollectPairs(rows, 3).length >= 3) return rows;
  }
  return rows;
}

function runNumMatch(playEl, done) {
  var rows = nmMakeBoard();
  var selected = null;
  var hintCells = {};
  var wrongCell = null;
  var score = 0;
  var combo = 0;
  var matches = 0;
  var mistakes = 0;
  var hintsLeft = NM_HINTS;
  var addsLeft = NM_ADDS;
  var finished = false;
  var locked = false;

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">점수<strong id="bg-nm-score">0</strong>점</span>' +
      '<span class="bg-hud-item">지운 쌍<strong id="bg-nm-pairs">0</strong></span>' +
      '<span class="bg-hud-item">실수<strong id="bg-nm-miss">0</strong></span>' +
      '<span class="bg-hud-item">힌트<strong id="bg-nm-hints">' + NM_HINTS + '</strong></span>' +
      '<span class="bg-hud-item">줄 추가<strong id="bg-nm-adds">' + NM_ADDS + '</strong></span>' +
    '</div>' +
    '<div class="bg-nm-board" id="bg-nm-board" role="group" aria-label="숫자 합 10 매치 보드"></div>' +
    '<div class="bg-nm-tools">' +
      '<button type="button" class="bg-nm-tool" id="bg-nm-hint">힌트</button>' +
      '<button type="button" class="bg-nm-tool" id="bg-nm-add">줄 추가</button>' +
      '<button type="button" class="bg-nm-tool" id="bg-nm-quit">여기서 마치기</button>' +
    '</div>' +
    '<p class="bg-status" id="bg-status">같은 숫자, 또는 합이 10이 되는 두 숫자를 차례로 누르세요. 9칸을 다 비우면 줄 보너스!</p>';

  var boardEl = playEl.querySelector('#bg-nm-board');
  var scoreEl = playEl.querySelector('#bg-nm-score');
  var pairEl = playEl.querySelector('#bg-nm-pairs');
  var missEl = playEl.querySelector('#bg-nm-miss');
  var hintEl = playEl.querySelector('#bg-nm-hints');
  var addEl = playEl.querySelector('#bg-nm-adds');
  var statusEl = playEl.querySelector('#bg-status');
  var hintBtn = playEl.querySelector('#bg-nm-hint');
  var addBtn = playEl.querySelector('#bg-nm-add');
  var quitBtn = playEl.querySelector('#bg-nm-quit');

  function status(msg) {
    statusEl.textContent = msg;
  }

  function paint() {
    var html = '';
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < NM_COLS; c++) {
        var v = rows[r][c];
        var cls = 'bg-nm-cell';
        if (!v) cls += ' is-empty';
        if (selected && selected.r === r && selected.c === c) cls += ' is-sel';
        if (v && hintCells[nmCellKey(r, c)]) cls += ' is-hint';
        if (wrongCell && wrongCell.r === r && wrongCell.c === c) cls += ' is-wrong';
        html += '<button type="button" class="' + cls + '" data-r="' + r + '" data-c="' + c + '"' +
          (v ? '' : ' disabled tabindex="-1"') +
          ' aria-label="' + (v ? (r + 1) + '행 ' + (c + 1) + '열 숫자 ' + v : '빈칸') + '">' +
          (v || '') + '</button>';
      }
    }
    boardEl.innerHTML = html;
  }

  function paintHud() {
    scoreEl.textContent = String(score);
    pairEl.textContent = String(matches);
    missEl.textContent = String(mistakes);
    hintEl.textContent = String(hintsLeft);
    addEl.textContent = String(addsLeft);
    hintBtn.disabled = finished || hintsLeft <= 0;
    addBtn.disabled = finished || addsLeft <= 0 || rows.length >= NM_MAX_ROWS;
    quitBtn.disabled = finished;
  }

  function finish(reason) {
    if (finished) return;
    finished = true;
    locked = false;
    clearAllTimers();
    var attempts = matches + mistakes;
    var accuracy = attempts > 0 ? Math.round((matches / attempts) * 100) : 100;
    var head = reason === 'clear' ? '보드 올 클리어! ' : (reason === 'quit' ? '여기까지! ' : '');
    status(head + '점수 ' + score + '점 · 지운 쌍 ' + matches + ' · 실수 ' + mistakes + '회');
    paintHud();
    sfx.chime();
    later(function () {
      done({ game_key: 'num_match', score: score, metric_ms: null, accuracy: accuracy });
    }, 650);
  }

  function miss(b, msg) {
    mistakes += 1;
    combo = 0;
    wrongCell = b;
    sfx.wrong();
    paint();
    paintHud();
    status(msg);
    later(function () {
      wrongCell = null;
      if (!finished) paint();
    }, 380);
  }

  function settle(msg) {
    if (finished) return;
    var cleared = 0;
    for (var r = rows.length - 1; r >= 0; r--) {
      var empty = true;
      for (var c = 0; c < NM_COLS; c++) {
        if (rows[r][c]) { empty = false; break; }
      }
      if (empty) {
        rows.splice(r, 1);
        cleared += 1;
      }
    }
    if (cleared > 0) {
      score += cleared * NM_ROW_BONUS;
      msg += ' · 한 줄 완성 +' + (cleared * NM_ROW_BONUS);
      sfx.clear(cleared);
    }
    paint();
    paintHud();
    if (nmCellsLeft(rows) === 0) {
      score += NM_CLEAR_BONUS;
      paintHud();
      status('보드를 모두 비웠어요! 올 클리어 +' + NM_CLEAR_BONUS + '점');
      later(function () { finish('clear'); }, 800);
      return;
    }
    locked = false;
    if (nmCollectPairs(rows, 1).length === 0) {
      if (addsLeft > 0) {
        status(msg + ' · 지금은 이을 숫자가 없어요 — [줄 추가]를 눌러 보세요.');
      } else {
        status(msg + ' · 이을 숫자가 더 없어요. 기록을 저장합니다.');
        finish('stuck');
      }
      return;
    }
    status(msg + ' · 계속 이어 보세요!');
  }

  function doMatch(a, b) {
    locked = true;
    selected = null;
    hintCells = {};
    rows[a.r][a.c] = 0;
    rows[b.r][b.c] = 0;
    matches += 1;
    combo += 1;
    var bonus = Math.min(NM_COMBO_MAX, (combo - 1) * NM_COMBO_STEP);
    var gain = NM_PAIR_POINTS + bonus;
    score += gain;
    sfx.correct();
    paint();
    paintHud();
    var msg = '+' + gain + (bonus > 0 ? ' 콤보 x' + combo : '');
    status(msg + ' — 잘 지웠어요!');
    later(function () { settle(msg); }, 220);
  }

  function onCell(ev) {
    if (finished || locked) return;
    var btn = ev.target && ev.target.closest ? ev.target.closest('.bg-nm-cell') : null;
    if (!btn) return;
    var r = Number(btn.getAttribute('data-r'));
    var c = Number(btn.getAttribute('data-c'));
    if (!rows[r] || !rows[r][c]) return;
    hintCells = {};
    wrongCell = null;
    if (!selected) {
      selected = { r: r, c: c };
      sfx.select();
      paint();
      status('이제 같은 숫자나 합이 10인 숫자를 하나 더 눌러 보세요.');
      return;
    }
    if (selected.r === r && selected.c === c) {
      selected = null;
      sfx.tap();
      paint();
      status('선택을 풀었어요.');
      return;
    }
    var a = selected;
    var b = { r: r, c: c };
    var va = rows[a.r][a.c];
    var vb = rows[b.r][b.c];
    selected = b;
    if (!(va === vb || va + vb === 10)) {
      miss(b, '같은 숫자이거나 더해서 10이 되는 두 숫자만 지울 수 있어요.');
      return;
    }
    if (!nmLinkable(rows, a, b)) {
      miss(b, '두 숫자 사이가 비어 있어야 이어져요. 붙어 있거나, 사이가 빈 같은 줄·열·대각선을 골라 보세요.');
      return;
    }
    doMatch(a, b);
  }

  function useHint() {
    if (finished || locked) return;
    if (hintsLeft <= 0) {
      sfx.nope();
      status('힌트를 모두 썼어요. 남은 숫자는 직접 찾아보세요.');
      return;
    }
    var pairs = nmCollectPairs(rows, 1);
    if (!pairs.length) {
      sfx.nope();
      status(addsLeft > 0 ? '지금은 이을 수 있는 숫자가 없어요. [줄 추가]를 눌러 보세요.' : '이을 수 있는 숫자가 더 없어요.');
      return;
    }
    hintCells = {};
    hintCells[nmCellKey(pairs[0][0].r, pairs[0][0].c)] = true;
    hintCells[nmCellKey(pairs[0][1].r, pairs[0][1].c)] = true;
    selected = null;
    combo = 0;
    hintsLeft -= 1;
    sfx.hint();
    paint();
    paintHud();
    status('반짝이는 두 숫자(같은 숫자 또는 합 10)를 차례로 눌러 보세요.');
  }

  function addRow() {
    if (finished || locked) return;
    if (addsLeft <= 0) {
      sfx.nope();
      status('줄 추가를 모두 썼어요.');
      return;
    }
    if (rows.length >= NM_MAX_ROWS) {
      sfx.nope();
      status('보드가 가득 찼어요 — 남은 숫자를 이어 보세요.');
      return;
    }
    var remain = [];
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < NM_COLS; c++) {
        if (rows[r][c]) remain.push(rows[r][c]);
      }
    }
    if (!remain.length) return;
    var row = [];
    for (var i = 0; i < NM_COLS; i++) row.push(remain[i % remain.length]);
    rows.push(row);
    addsLeft -= 1;
    combo = 0;
    selected = null;
    hintCells = {};
    sfx.refill();
    paint();
    paintHud();
    if (nmCollectPairs(rows, 1).length === 0) {
      if (addsLeft > 0) {
        status('새 줄을 추가했어요 · 아직 이을 숫자가 없으면 [줄 추가]를 한 번 더 눌러 보세요.');
      } else {
        status('새 줄을 추가했어요 · 기록을 저장합니다.');
        finish('stuck');
      }
      return;
    }
    status('아래에 새 줄을 추가했어요 · 남은 줄 추가 ' + addsLeft + '회');
  }

  boardEl.addEventListener('click', onCell);
  hintBtn.addEventListener('click', useHint);
  addBtn.addEventListener('click', addRow);
  quitBtn.addEventListener('click', function () {
    if (finished) return;
    sfx.tap();
    finish('quit');
  });

  paint();
  paintHud();
  later(function () {
    if (!finished) sfx.start();
  }, 350);
}

/* --------------------------------------- 9) 한글 워드 퍼즐 (word_puzzle)
   · 가로·세로 힌트를 보고 아래 음절 타일을 빈칸에 놓아 미니 낱말판을 완성합니다.
   · 스테이지 6종을 순서대로 돌아가며 내고, 겹치는 글자는 양쪽 낱말에 함께 쓰입니다.
   · 점수 = 완성 낱말 ×25 + 남은 힌트 ×15 - [완성]에서 틀린 낱말 ×10 (최소 0점).
   · 세로·가로 단어 배치는 표준 크로스워드 규칙(교차 칸 글자 일치, 같은 방향 맞닿음 없음)을
     지킨 6개 판으로, 배치 검증 스크립트로 전수 확인했습니다. */
var WP_STAGES = [
  /* 숲의 아침 · 자연 · 산책 · 3×4 */
  {
    name: '숲의 아침',
    theme: '자연 · 산책',
    rows: 3, cols: 4,
    words: [
      { n: 1, dir: 'across', r: 0, c: 0, answer: '산책길', hint: '천천히 걸으며 마음을 쉬어 가는 길' },
      { n: 1, dir: 'down', r: 0, c: 0, answer: '산소', hint: '숨을 쉬며 들이마시는 기체' },
      { n: 2, dir: 'down', r: 0, c: 2, answer: '길잡이', hint: '가는 방향을 이끌어 주는 것' },
      { n: 3, dir: 'across', r: 1, c: 2, answer: '잡초', hint: '길가에 저절로 자라는 풀' }
    ]
  },
  /* 평온의 저녁 · 마음 · 일상 · 3×4 */
  {
    name: '평온의 저녁',
    theme: '마음 · 일상',
    rows: 3, cols: 4,
    words: [
      { n: 1, dir: 'across', r: 0, c: 0, answer: '평온', hint: '잔잔하고 고요한 마음 상태' },
      { n: 2, dir: 'down', r: 0, c: 1, answer: '온기', hint: '손끝에 스며드는 따뜻함' },
      { n: 3, dir: 'across', r: 1, c: 1, answer: '기대', hint: '좋은 일을 바라며 마음이 앞서는 것' },
      { n: 4, dir: 'down', r: 1, c: 2, answer: '대화', hint: '말을 주고받으며 마음을 나누는 일' },
      { n: 5, dir: 'across', r: 2, c: 2, answer: '화분', hint: '창가에 두고 식물을 키우는 그릇' }
    ]
  },
  /* 회복의 시간 · 건강 · 회복 · 4×3 */
  {
    name: '회복의 시간',
    theme: '건강 · 회복',
    rows: 4, cols: 3,
    words: [
      { n: 1, dir: 'down', r: 0, c: 0, answer: '건강', hint: '몸과 마음이 탄탄한 상태' },
      { n: 2, dir: 'across', r: 1, c: 0, answer: '강물', hint: '강을 따라 흐르는 물' },
      { n: 3, dir: 'down', r: 1, c: 1, answer: '물결', hint: '수면이 일렁이는 모양' },
      { n: 4, dir: 'across', r: 2, c: 1, answer: '결실', hint: '정성 들인 일이 맺는 열매' },
      { n: 5, dir: 'down', r: 2, c: 2, answer: '실천', hint: '생각을 실제 행동으로 옮기는 일' }
    ]
  },
  /* 마음의 결 · 마음 · 일상 · 3×3 */
  {
    name: '마음의 결',
    theme: '마음 · 일상',
    rows: 3, cols: 3,
    words: [
      { n: 1, dir: 'down', r: 0, c: 1, answer: '웃음', hint: '기분이 좋을 때 지어지는 표정' },
      { n: 2, dir: 'across', r: 1, c: 0, answer: '마음결', hint: '한 사람의 마음 바탕과 결' },
      { n: 2, dir: 'down', r: 1, c: 0, answer: '마루', hint: '집 안팎을 잇는 넓고 평평한 바닥' },
      { n: 3, dir: 'down', r: 1, c: 2, answer: '결실', hint: '정성 들인 일이 맺는 열매' }
    ]
  },
  /* 숲의 선물 · 자연 · 쉼 · 5×4 */
  {
    name: '숲의 선물',
    theme: '자연 · 쉼',
    rows: 5, cols: 4,
    words: [
      { n: 1, dir: 'across', r: 0, c: 2, answer: '정원', hint: '꽃과 나무를 가꾸는 뜰' },
      { n: 1, dir: 'down', r: 0, c: 2, answer: '정리', hint: '어지러운 것을 가지런히 하는 일' },
      { n: 2, dir: 'across', r: 1, c: 0, answer: '새소리', hint: '아침을 여는 새의 노래' },
      { n: 3, dir: 'down', r: 1, c: 1, answer: '소나무', hint: '사철 푸른 잎을 지닌 늘푸른나무' },
      { n: 4, dir: 'across', r: 3, c: 1, answer: '무지개', hint: '비가 그친 뒤 하늘에 뜨는 일곱 빛' },
      { n: 5, dir: 'down', r: 3, c: 3, answer: '개울', hint: '작은 물이 흐르는 도랑' }
    ]
  },
  /* 한 걸음 · 성장 · 다짐 · 3×4 */
  {
    name: '한 걸음',
    theme: '성장 · 다짐',
    rows: 3, cols: 4,
    words: [
      { n: 1, dir: 'across', r: 0, c: 0, answer: '한걸음', hint: '앞으로 내딛는 한 번의 걸음' },
      { n: 1, dir: 'down', r: 0, c: 0, answer: '한숨', hint: '길게 내쉬는 한 번의 숨' },
      { n: 2, dir: 'down', r: 0, c: 2, answer: '음악', hint: '소리로 마음을 움직이는 예술' },
      { n: 3, dir: 'across', r: 1, c: 2, answer: '악수', hint: '서로 손을 마주 잡는 인사' },
      { n: 4, dir: 'down', r: 1, c: 3, answer: '수면', hint: '잠들어 쉬는 시간' }
    ]
  }
];

var WP_HINTS = 3;
var WP_WORD_POINTS = 25;
var WP_HINT_BONUS = 15;
var WP_MISS_PENALTY = 10;
var WP_STAGE_KEY = 'mina_wp_stage_v1';

function wpKey(r, c) {
  return r + ':' + c;
}

/* 스테이지 순환 — 같은 판이 연달아 나오지 않도록 마지막 판 번호를 기억해 둡니다. */
function wpNextStage() {
  var last = -1;
  try {
    var raw = window.localStorage.getItem(WP_STAGE_KEY);
    if (raw !== null && raw !== '') last = Number(raw);
  } catch (err) { last = -1; }
  if (!isFinite(last)) last = -1;
  var idx = (Math.round(last) + 1) % WP_STAGES.length;
  if (!(idx >= 0)) idx = 0;
  try { window.localStorage.setItem(WP_STAGE_KEY, String(idx)); } catch (err) { /* 저장 실패는 무시 */ }
  return idx;
}

function wpShuffle(arr) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

function wpClock(ms) {
  var s = Math.max(0, Math.floor(ms / 1000));
  var m = Math.floor(s / 60);
  var rest = s % 60;
  return m + ':' + (rest < 10 ? '0' : '') + rest;
}

function runWordPuzzle(playEl, done) {
  var stageIdx = wpNextStage();
  var stage = WP_STAGES[stageIdx];
  var words = stage.words;
  var cells = {};
  var numbers = {};
  var i, j, n, k;

  for (i = 0; i < words.length; i++) {
    var w = words[i];
    var dr = w.dir === 'across' ? 0 : 1;
    var dc = w.dir === 'across' ? 1 : 0;
    for (j = 0; j < w.answer.length; j++) {
      var r = w.r + dr * j;
      var c = w.c + dc * j;
      var key = wpKey(r, c);
      if (!cells[key]) cells[key] = { r: r, c: c, ch: w.answer.charAt(j), words: [] };
      cells[key].words.push(i);
    }
    if (!numbers[wpKey(w.r, w.c)] || w.n < numbers[wpKey(w.r, w.c)]) numbers[wpKey(w.r, w.c)] = w.n;
  }

  var cellKeys = Object.keys(cells);
  var tray = [];
  for (i = 0; i < cellKeys.length; i++) {
    tray.push({ id: 't' + i, ch: cells[cellKeys[i]].ch, used: false });
  }
  wpShuffle(tray);

  var filled = {};
  var sel = null;
  var active = 0;
  var held = null;
  var lastKey = null;
  var mistakes = 0;
  var hintsLeft = WP_HINTS;
  var wrong = {};
  var finished = false;
  var startedAt = Date.now();
  var elapsed = 0;

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">점수<strong id="bg-wp-score">0</strong>점</span>' +
      '<span class="bg-hud-item">시간<strong id="bg-wp-time">0:00</strong></span>' +
      '<span class="bg-hud-item">실수<strong id="bg-wp-miss">0</strong></span>' +
      '<span class="bg-hud-item">힌트<strong id="bg-wp-hints">' + WP_HINTS + '</strong></span>' +
    '</div>' +
    '<div class="bg-wp-stage"><b>' + (stageIdx + 1) + '/' + WP_STAGES.length + '</b>' +
      esc(stage.name) + ' · ' + esc(stage.theme) + '</div>' +
    '<div class="bg-wp-clue">' +
      '<span class="bg-wp-clue-badge" id="bg-wp-badge">가로 1</span>' +
      '<span class="bg-wp-clue-body">' +
        '<strong id="bg-wp-hint">낱말을 골라 주세요</strong>' +
        '<span class="bg-wp-clue-meta" id="bg-wp-meta"></span>' +
      '</span>' +
    '</div>' +
    '<div class="bg-wp-board" id="bg-wp-board" style="grid-template-columns:repeat(' + stage.cols + ',1fr)" role="group" aria-label="한글 워드 퍼즐 낱말판"></div>' +
    '<div class="bg-wp-tray" id="bg-wp-tray" role="group" aria-label="음절 타일"></div>' +
    '<div class="bg-wp-tools">' +
      '<button type="button" class="bg-wp-tool" id="bg-wp-erase">지우기</button>' +
      '<button type="button" class="bg-wp-tool" id="bg-wp-hintbtn">힌트</button>' +
      '<button type="button" class="bg-wp-tool" id="bg-wp-submit">완성</button>' +
    '</div>' +
    '<div class="bg-wp-clues" id="bg-wp-clues"></div>' +
    '<p class="bg-status" id="bg-status">빈칸을 누르고 아래 음절 타일을 누르면 글자가 들어갑니다. 타일을 먼저 눌러도 됩니다.</p>';

  var boardEl = playEl.querySelector('#bg-wp-board');
  var trayEl = playEl.querySelector('#bg-wp-tray');
  var cluesEl = playEl.querySelector('#bg-wp-clues');
  var scoreEl = playEl.querySelector('#bg-wp-score');
  var timeEl = playEl.querySelector('#bg-wp-time');
  var missEl = playEl.querySelector('#bg-wp-miss');
  var hintCountEl = playEl.querySelector('#bg-wp-hints');
  var badgeEl = playEl.querySelector('#bg-wp-badge');
  var clueHintEl = playEl.querySelector('#bg-wp-hint');
  var metaEl = playEl.querySelector('#bg-wp-meta');
  var statusEl = playEl.querySelector('#bg-status');
  var eraseBtn = playEl.querySelector('#bg-wp-erase');
  var hintBtn = playEl.querySelector('#bg-wp-hintbtn');
  var submitBtn = playEl.querySelector('#bg-wp-submit');

  function status(msg) {
    statusEl.textContent = msg;
  }

  function wordCells(wi) {
    var out = [];
    var ww = words[wi];
    var wr = ww.dir === 'across' ? 0 : 1;
    var wc = ww.dir === 'across' ? 1 : 0;
    for (var step = 0; step < ww.answer.length; step++) {
      out.push(wpKey(ww.r + wr * step, ww.c + wc * step));
    }
    return out;
  }

  function isSolved(wi) {
    var ks = wordCells(wi);
    for (var step = 0; step < ks.length; step++) {
      var f = filled[ks[step]];
      if (!f || f.ch !== cells[ks[step]].ch) return false;
    }
    return true;
  }

  function solvedCount() {
    var total = 0;
    for (var wi = 0; wi < words.length; wi++) if (isSolved(wi)) total += 1;
    return total;
  }

  function scoreNow() {
    var s = solvedCount() * WP_WORD_POINTS + hintsLeft * WP_HINT_BONUS - mistakes * WP_MISS_PENALTY;
    return Math.max(0, s);
  }

  function filledCount() {
    var total = 0;
    for (var ck in filled) { if (filled[ck]) total += 1; }
    return total;
  }

  function tileById(id) {
    for (var step = 0; step < tray.length; step++) {
      if (tray[step].id === id) return tray[step];
    }
    return null;
  }

  function firstEmptyOf(wi) {
    var ks = wordCells(wi);
    for (var step = 0; step < ks.length; step++) {
      if (!filled[ks[step]]) return ks[step];
    }
    return null;
  }

  function firstOpenWord() {
    for (var wi = 0; wi < words.length; wi++) {
      if (firstEmptyOf(wi)) return wi;
    }
    return null;
  }

  function nextOpenWord(from) {
    for (var step = 1; step <= words.length; step++) {
      var wi = (from + step) % words.length;
      if (firstEmptyOf(wi)) return wi;
    }
    return null;
  }

  function paintBoard() {
    var html = '';
    for (var row = 0; row < stage.rows; row++) {
      for (var col = 0; col < stage.cols; col++) {
        var key = wpKey(row, col);
        var cell = cells[key];
        if (!cell) { html += '<span class="bg-wp-void"></span>'; continue; }
        var cls = 'bg-wp-cell';
        if (active !== null && active !== undefined && cell.words.indexOf(active) >= 0) cls += ' is-word';
        if (sel === key) cls += ' is-sel';
        if (filled[key] && filled[key].hint) cls += ' is-hint';
        if (wrong[key]) cls += ' is-wrong';
        for (var wn = 0; wn < cell.words.length; wn++) {
          if (isSolved(cell.words[wn])) { cls += ' is-done'; break; }
        }
        var num = numbers[key] ? '<i class="bg-wp-num">' + numbers[key] + '</i>' : '';
        var ch = filled[key] ? esc(filled[key].ch) : '';
        html += '<button type="button" class="' + cls + '" data-cell="' + key + '" aria-label="' +
          (row + 1) + '행 ' + (col + 1) + '열 ' + (ch ? ch : '빈칸') + '">' +
          num + '<span class="bg-wp-ch">' + ch + '</span></button>';
      }
    }
    boardEl.innerHTML = html;
  }

  function paintTray() {
    var html = '';
    for (var step = 0; step < tray.length; step++) {
      var t = tray[step];
      var cls = 'bg-wp-tile';
      if (t.used) cls += ' is-used';
      if (held === t.id) cls += ' is-held';
      html += '<button type="button" class="' + cls + '" data-tile="' + t.id + '"' +
        (t.used ? ' disabled tabindex="-1"' : '') + ' aria-label="음절 ' + esc(t.ch) + '">' +
        esc(t.ch) + '</button>';
    }
    trayEl.innerHTML = html;
  }

  function paintClue() {
    if (active === null || active === undefined || !words[active]) {
      badgeEl.textContent = '힌트';
      clueHintEl.textContent = '아래 낱말 목록에서 힌트를 골라 주세요.';
      metaEl.textContent = '';
      return;
    }
    var w = words[active];
    var ks = wordCells(active);
    var done = 0;
    for (var step = 0; step < ks.length; step++) if (filled[ks[step]]) done += 1;
    badgeEl.textContent = (w.dir === 'across' ? '가로 ' : '세로 ') + w.n;
    clueHintEl.textContent = w.hint;
    metaEl.textContent = w.answer.length + '글자 · ' + done + '/' + ks.length;
  }

  function paintClues() {
    var html = '';
    var dirs = [{ dir: 'across', label: '가로' }, { dir: 'down', label: '세로' }];
    for (var d = 0; d < dirs.length; d++) {
      var items = [];
      for (var wi = 0; wi < words.length; wi++) {
        if (words[wi].dir === dirs[d].dir) items.push(wi);
      }
      if (!items.length) continue;
      items.sort(function (a, b) { return words[a].n - words[b].n; });
      html += '<span class="bg-wp-clue-head">' + dirs[d].label + '</span>';
      for (var it = 0; it < items.length; it++) {
        var idx = items[it];
        var cls = 'bg-wp-clue-chip';
        if (active === idx) cls += ' is-on';
        if (isSolved(idx)) cls += ' is-done';
        html += '<button type="button" class="' + cls + '" data-word="' + idx + '">' +
          '<b>' + words[idx].n + '</b><span>' + esc(words[idx].hint) + '</span>' +
          '<em>' + words[idx].answer.length + '글자</em></button>';
      }
    }
    cluesEl.innerHTML = html;
  }

  function paintHud() {
    scoreEl.textContent = String(scoreNow());
    timeEl.textContent = wpClock(elapsed);
    missEl.textContent = String(mistakes);
    hintCountEl.textContent = String(hintsLeft);
    hintBtn.disabled = finished || hintsLeft <= 0;
    submitBtn.disabled = finished;
  }

  function paintAll() {
    paintBoard();
    paintTray();
    paintClues();
    paintClue();
    paintHud();
  }

  function advanceFrom(key) {
    if (active === null || !words[active]) return;
    var ks = wordCells(active);
    var at = ks.indexOf(key);
    if (at < 0) return;
    for (var step = 1; step <= ks.length; step++) {
      var next = ks[(at + step) % ks.length];
      if (!filled[next]) { sel = next; return; }
    }
    var nextWi = nextOpenWord(active);
    if (nextWi !== null) {
      active = nextWi;
      sel = firstEmptyOf(nextWi);
      return;
    }
    sel = key;
  }

  function finish(reason) {
    if (finished) return;
    finished = true;
    clearAllTimers();
    elapsed = Date.now() - startedAt;
    var total = words.length;
    var score = scoreNow();
    var accuracy = Math.round((total / (total + mistakes)) * 100);
    status((reason === 'clear' ? '완성! ' : '') + total + '낱말을 모두 맞췄어요 · ' + score + '점 · 실수 ' + mistakes + '회');
    paintAll();
    sfx.chime();
    later(function () {
      done({ game_key: 'word_puzzle', score: score, metric_ms: elapsed, accuracy: accuracy });
    }, 700);
  }

  function placeAt(key, tileId) {
    if (finished || !cells[key]) return;
    if (filled[key] && filled[key].hint) {
      sfx.nope();
      status('힌트로 채운 칸은 바꿀 수 없어요.');
      return;
    }
    var tile = tileById(tileId);
    if (!tile || tile.used) return;
    var before = solvedCount();
    if (filled[key] && filled[key].tileId) {
      var oldTile = tileById(filled[key].tileId);
      if (oldTile) oldTile.used = false;
    }
    tile.used = true;
    filled[key] = { ch: tile.ch, tileId: tile.id, hint: false };
    lastKey = key;
    held = null;
    wrong = {};
    var wordOfCell = active;
    if (sel !== key) sel = key;
    sfx.pop(1);
    advanceFrom(key);
    var after = solvedCount();
    paintAll();
    if (after > before) {
      var doneWord = words[wordOfCell];
      sfx.correct();
      status(doneWord ? '“' + doneWord.answer + '” 낱말을 완성했어요!' : '낱말 하나를 완성했어요!');
    } else {
      var nextW = words[active];
      status(nextW ? ((nextW.dir === 'across' ? '가로 ' : '세로 ') + nextW.n + ' · ' + nextW.hint) : '이어서 채워 보세요.');
    }
    if (after === words.length) later(function () { finish('clear'); }, 420);
  }

  function onBoard(ev) {
    if (finished) return;
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-cell]') : null;
    if (!btn) return;
    var key = btn.getAttribute('data-cell');
    var cell = cells[key];
    if (!cell) return;
    sel = key;
    if (active === null || cell.words.indexOf(active) < 0) active = cell.words[0];
    if (held) { placeAt(key, held); return; }
    wrong = {};
    if (filled[key] && filled[key].hint) {
      sfx.tap();
      paintAll();
      status('힌트로 채운 칸이에요 — 나머지 칸을 채워 보세요.');
      return;
    }
    if (filled[key]) {
      sfx.tap();
      paintAll();
      status('이미 놓은 글자예요 — [지우기]로 지우거나 다른 타일을 누르면 바뀝니다.');
      return;
    }
    sfx.select();
    paintAll();
    var w = words[active];
    status((w.dir === 'across' ? '가로 ' : '세로 ') + w.n + ' · ' + w.hint);
  }

  function onTray(ev) {
    if (finished) return;
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-tile]') : null;
    if (!btn) return;
    var id = btn.getAttribute('data-tile');
    var tile = tileById(id);
    if (!tile || tile.used) return;
    if (held === id) {
      held = null;
      sfx.tap();
      paintAll();
      status('타일 선택을 풀었어요.');
      return;
    }
    if (sel && cells[sel] && !(filled[sel] && filled[sel].hint)) {
      placeAt(sel, id);
      return;
    }
    held = id;
    sfx.select();
    paintAll();
    status('“' + tile.ch + '” 타일을 들었어요 — 넣을 칸을 눌러 주세요.');
  }

  function onClueChip(ev) {
    if (finished) return;
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-word]') : null;
    if (!btn) return;
    var wi = Number(btn.getAttribute('data-word'));
    if (!words[wi]) return;
    active = wi;
    var empty = firstEmptyOf(wi);
    sel = empty || wpKey(words[wi].r, words[wi].c);
    held = null;
    sfx.select();
    paintAll();
    status((words[wi].dir === 'across' ? '가로 ' : '세로 ') + words[wi].n + ' · ' + words[wi].hint);
  }

  function erase() {
    if (finished) return;
    /* 방금 놓은 칸이 자동으로 다음 칸으로 넘어가므로, 고른 칸이 비어 있으면
       마지막으로 놓은 칸을 되돌립니다. */
    var target = sel;
    if (!target || !filled[target]) {
      target = (lastKey && filled[lastKey]) ? lastKey : null;
    }
    if (!target) {
      sfx.nope();
      status('지울 글자가 없어요 — 칸을 눌러 고르거나 타일을 놓아 보세요.');
      return;
    }
    if (filled[target].hint) {
      sfx.nope();
      sel = target;
      paintAll();
      status('힌트로 채운 칸은 지울 수 없어요.');
      return;
    }
    var tile = filled[target].tileId ? tileById(filled[target].tileId) : null;
    if (tile) tile.used = false;
    delete filled[target];
    if (lastKey === target) lastKey = null;
    sel = target;
    wrong = {};
    held = null;
    sfx.tap();
    paintAll();
    status('글자를 트레이로 되돌렸어요.');
  }

  function useHint() {
    if (finished) return;
    if (hintsLeft <= 0) {
      sfx.nope();
      status('힌트를 모두 썼어요 — 타일을 바꿔 보세요.');
      return;
    }
    var wi = (active === null || active === undefined || !words[active]) ? firstOpenWord() : active;
    if (wi === null) {
      sfx.nope();
      status('모든 낱말이 이미 완성됐어요.');
      return;
    }
    var key = firstEmptyOf(wi);
    if (!key) {
      var alt = nextOpenWord(wi);
      if (alt === null) {
        sfx.nope();
        status('모든 낱말이 이미 완성됐어요.');
        return;
      }
      wi = alt;
      active = wi;
      key = firstEmptyOf(wi);
    }
    var need = cells[key].ch;
    var picked = null;
    for (n = 0; n < tray.length; n++) {
      if (!tray[n].used && tray[n].ch === need) { picked = tray[n]; break; }
    }
    if (picked) picked.used = true;
    var before = solvedCount();
    filled[key] = { ch: need, tileId: picked ? picked.id : null, hint: true };
    lastKey = key;
    hintsLeft -= 1;
    sel = key;
    active = wi;
    wrong = {};
    sfx.hint();
    var after = solvedCount();
    paintAll();
    status('힌트로 “' + need + '” 글자를 채웠어요 · 남은 힌트 ' + hintsLeft + '회');
    if (after > before) sfx.correct();
    if (after === words.length) later(function () { finish('clear'); }, 420);
  }

  function submit() {
    if (finished) return;
    var empty = cellKeys.length - filledCount();
    if (empty > 0) {
      sfx.nope();
      status('아직 ' + empty + '칸이 비어 있어요 — 타일을 놓아 모두 채운 뒤 [완성]을 눌러 주세요.');
      return;
    }
    var bad = [];
    for (var wi = 0; wi < words.length; wi++) {
      if (isSolved(wi)) continue;
      bad.push(wi);
      var ks = wordCells(wi);
      for (var step = 0; step < ks.length; step++) wrong[ks[step]] = true;
    }
    if (!bad.length) { finish('clear'); return; }
    mistakes += bad.length;
    sfx.wrong();
    paintAll();
    status(bad.length + '개 낱말이 아직 맞지 않아요 — 빨간 칸을 다시 살펴보세요.');
    later(function () {
      wrong = {};
      if (!finished) paintAll();
    }, 1500);
  }

  boardEl.addEventListener('click', onBoard);
  trayEl.addEventListener('click', onTray);
  cluesEl.addEventListener('click', onClueChip);
  eraseBtn.addEventListener('click', erase);
  hintBtn.addEventListener('click', useHint);
  submitBtn.addEventListener('click', submit);

  every(function () {
    if (finished) return;
    elapsed = Date.now() - startedAt;
    timeEl.textContent = wpClock(elapsed);
  }, 500);

  paintAll();
  later(function () {
    if (!finished) sfx.start();
  }, 350);
}

/* ----------------------------------------- 10) 숨은그림 찾기 (hidden_find)
   · 60초 동안 5개 스테이지(5×5 → 5×6 → 6×6 → 6×6 → 6×7) 타일 장면에서
     위쪽 목표 아이콘 바에 표시된 그림을 모두 찾아 탭하는 시각 탐색 게임입니다.
   · 타일은 테마별 인라인 SVG 일러스트 아이콘 · 파스텔 타일 색조 · 살짝씩 다른
     회전/크기로 채우고, 목표와 색감·실루엣이 비슷한 방해 아이콘을 섞었습니다.
   · 점수 = 찾은 목표 ×15 + 연속 콤보(+5씩, 최대 +20)
            + 스테이지 올 클리어 +25 + (5스테이지 완주 시) 남은 시간 ×2
   · 오답: shake + 실수 +1 + 콤보 초기화 + 남은 시간 2초 차감 (점수는 내려가지 않음)
   · 힌트 3회: 아직 못 찾은 목표 타일 하나를 반짝 강조
   · 기록: score(점) · metric_ms(플레이 ms) · accuracy = 맞힘 ÷ (맞힘 + 실수) */
var HF_TIME = 60000;
var HF_WRONG_PENALTY = 2000;
var HF_HINTS = 3;
var HF_POINT = 15;
var HF_COMBO_POINT = 5;
var HF_COMBO_MAX = 4;
var HF_ROUND_BONUS = 25;
var HF_TIME_BONUS = 2;       /* 완주 시 남은 시간 1초당 점수 */

/* 테마별 인라인 SVG 일러스트 아이콘 (viewBox 0 0 32 32) */
var HF_ICONS = {
  /* 숲속 산책 */
  leaf: '<path d="M6.5 25.5C6 14.5 12.5 7.5 25.5 6.5c1 11.5-5.5 19-17 19Z" fill="#57A85E"/>' +
    '<path d="M6.5 25.5C12 19 18.5 13 25 8" fill="none" stroke="#2F7B45" stroke-width="1.7" stroke-linecap="round"/>' +
    '<path d="M12.5 20c2-4.2 5.2-7.2 9.4-8.7M15 17.4c-1.4 2.4-1.6 4.8-1.2 7.2" fill="none" stroke="#2F7B45" stroke-width="1.15" stroke-linecap="round"/>',
  clover: '<circle cx="10.6" cy="10.6" r="5.4" fill="#74C476"/><circle cx="21.4" cy="10.6" r="5.4" fill="#63B56A"/>' +
    '<circle cx="10.6" cy="21.4" r="5.4" fill="#63B56A"/><circle cx="21.4" cy="21.4" r="5.4" fill="#74C476"/>' +
    '<circle cx="16" cy="16" r="2.6" fill="#3E8E4E"/>' +
    '<path d="M16 18c0 4.5-.8 7.4-2.6 10" fill="none" stroke="#3E8E4E" stroke-width="1.9" stroke-linecap="round"/>',
  mushroom: '<path d="M4.8 17.4C4.8 10.6 9.8 5.6 16 5.6s11.2 5 11.2 11.8Z" fill="#D9584F"/>' +
    '<circle cx="10.6" cy="12.6" r="1.9" fill="#FFF3E0"/><circle cx="17.6" cy="9.4" r="1.5" fill="#FFF3E0"/><circle cx="22.4" cy="13.8" r="1.7" fill="#FFF3E0"/>' +
    '<path d="M12.3 17.4h7.4v6.2c0 1.9-1.6 3.2-3.7 3.2s-3.7-1.3-3.7-3.2Z" fill="#F3E3C3"/>' +
    '<path d="M12.3 17.4h7.4v2.1h-7.4Z" fill="#E2CEA6"/>',
  pinecone: '<path d="M16 5.6c4.4 0 7.4 3.6 7.4 9.2 0 6.2-3 11.4-7.4 11.4s-7.4-5.2-7.4-11.4c0-5.6 3-9.2 7.4-9.2Z" fill="#A17B4D"/>' +
    '<path d="M9.4 12.4c4 .6 9.2.6 13.2 0M8.7 17c4.8 1 9.8 1 14.6 0M10.2 21.8c3.8.8 7.8.8 11.6 0" fill="none" stroke="#6E5231" stroke-width="1.35" stroke-linecap="round"/>' +
    '<path d="M16 5.6V3.4" stroke="#6E5231" stroke-width="2" stroke-linecap="round"/>',
  acorn: '<path d="M10.2 13.4h11.6c.7 6.4-1.6 12.8-5.8 12.8s-6.5-6.4-5.8-12.8Z" fill="#C98B4B"/>' +
    '<path d="M8.8 10.4c1.4-3.6 13-3.6 14.4 0 .6 1.7-.6 3-2.2 3H11c-1.6 0-2.8-1.3-2.2-3Z" fill="#8B5A2B"/>' +
    '<path d="M16 7.4V4.6" stroke="#8B5A2B" stroke-width="2.2" stroke-linecap="round"/>' +
    '<path d="M12.6 15c1 2.8 1.3 5.6.8 8.2" fill="none" stroke="#E5B77E" stroke-width="1.2" stroke-linecap="round"/>',
  flower: '<circle cx="16" cy="6.6" r="4.1" fill="#F2A0B5"/><circle cx="21.2" cy="10.4" r="4.1" fill="#F2A0B5"/>' +
    '<circle cx="19.2" cy="16.4" r="4.1" fill="#F2A0B5"/><circle cx="12.8" cy="16.4" r="4.1" fill="#F2A0B5"/>' +
    '<circle cx="10.8" cy="10.4" r="4.1" fill="#F2A0B5"/><circle cx="16" cy="12" r="3.2" fill="#F5C24C"/>' +
    '<path d="M16 17v10" stroke="#3E8E4E" stroke-width="1.9" stroke-linecap="round"/>' +
    '<path d="M16 22c3-2.6 5.4-2.6 7-1.4-1.6 2.6-4 3.6-7 3Z" fill="#63B56A"/>' +
    '<path d="M16 25c-3-2.6-5.4-2.6-7-1.4 1.6 2.6 4 3.6 7 3Z" fill="#57A85E"/>',
  butterfly: '<path d="M15.4 15.4C12.4 8.6 6.6 6.4 5.2 10.2c-1.1 3 3 6.2 10.2 6.4Z" fill="#8E7CE0"/>' +
    '<path d="M16.6 15.4c3-6.8 8.8-9 10.2-5.2 1.1 3-3 6.2-10.2 6.4Z" fill="#8E7CE0"/>' +
    '<path d="M15.4 17.6c-5 1-8.6 3.6-7.4 6.4 1 2.4 5.4 1 7.4-3.6Z" fill="#A99BF0"/>' +
    '<path d="M16.6 17.6c5 1 8.6 3.6 7.4 6.4-1 2.4-5.4 1-7.4-3.6Z" fill="#A99BF0"/>' +
    '<path d="M16 12.6v9.6" stroke="#3B3355" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M15 10.8c-1.4-1.6-2.6-2.2-3.8-2.4M17 10.8c1.4-1.6 2.6-2.2 3.8-2.4" stroke="#3B3355" stroke-width="1.2" fill="none" stroke-linecap="round"/>',
  snail: '<path d="M4.6 25c0-3.6 3.4-5.4 8-5.4h9.8c3.4 0 5.4 2.2 5.4 5.4Z" fill="#E9D6A8"/>' +
    '<circle cx="14.6" cy="16.4" r="7.6" fill="#C98B4B"/>' +
    '<path d="M14.6 16.4c-2.6-1.4-2.4-5 .6-5.4 3.6-.5 5.2 3.8 2.6 6.2-2.8 2.6-7.4.2-6.4-3.6" fill="none" stroke="#8B5A2B" stroke-width="1.5" stroke-linecap="round"/>' +
    '<path d="M25 21.2l2-5.6M23.4 21.2l-1-5.4" stroke="#B08A5B" stroke-width="1.3" stroke-linecap="round"/>' +
    '<circle cx="27.2" cy="15" r="1.2" fill="#B08A5B"/><circle cx="22.2" cy="15.4" r="1.2" fill="#B08A5B"/>',

  /* 카페 브런치 */
  coffee: '<ellipse cx="15.4" cy="27.4" rx="10.4" ry="2.1" fill="#D9C6A8"/>' +
    '<path d="M6.6 13.8h15.2v6.2a5.6 5.6 0 0 1-5.6 5.6h-4a5.6 5.6 0 0 1-5.6-5.6Z" fill="#FFFFFF" stroke="#B08A5B" stroke-width="1.5"/>' +
    '<ellipse cx="14.2" cy="13.8" rx="7.6" ry="2.3" fill="#7A4A2C"/>' +
    '<path d="M21.8 15.4h2.2a3.6 3.6 0 0 1 0 7.2h-2.2" fill="none" stroke="#B08A5B" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M11.2 10c0-1.6 1.8-1.8 1.8-3.6M16.2 10c0-1.6 1.8-1.8 1.8-3.6" fill="none" stroke="#C9A96E" stroke-width="1.4" stroke-linecap="round"/>',
  teapot: '<path d="M8.6 17.6c-2.4-.4-4.2-1.8-5.2-4.2 2 .2 3.6 1 5.2 2.6Z" fill="#8FB6D9"/>' +
    '<path d="M24 15.8c3-.6 4.4.8 4.4 3s-1.6 3.6-4.4 3.6" fill="none" stroke="#7398BB" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M8 17c0-4.6 3.4-7.6 8-7.6s8 3 8 7.6v3c0 3.4-3.4 5.4-8 5.4s-8-2-8-5.4Z" fill="#8FB6D9"/>' +
    '<path d="M11 11.6c1.2-1.8 8.8-1.8 10 0-1.2 1.4-8.8 1.4-10 0Z" fill="#7398BB"/><circle cx="16" cy="9.4" r="1.7" fill="#7398BB"/>' +
    '<path d="M11.6 16.2c.6-2 2-3.4 4-4" stroke="#C6DCEF" stroke-width="1.4" fill="none" stroke-linecap="round"/>',
  croissant: '<path d="M5 20.6C5.4 12.6 10.4 6.8 17 6.8 22.8 6.8 26.8 11.4 27 17.4 24.4 15.2 21.2 14.2 17 14.2 12.6 14.2 9 16.2 5 20.6Z" fill="#E0A240"/>' +
    '<path d="M12 12.6c1.4 1.6 1.8 3.4 1.4 5.4M17 11c.8 1.8.8 3.6 0 5.4M22 12.4c-.6 1.6-.8 3.2-.4 5" fill="none" stroke="#B9782A" stroke-width="1.35" stroke-linecap="round"/>' +
    '<path d="M6.4 19.4c3.6-4 7.2-5.8 10.6-5.8" fill="none" stroke="#F2C67E" stroke-width="1.2" stroke-linecap="round"/>',
  macaron: '<ellipse cx="16" cy="10.6" rx="9.2" ry="4.6" fill="#F29DB4"/>' +
    '<rect x="7.4" y="12.2" width="17.2" height="5" rx="2" fill="#FFF2D8"/>' +
    '<ellipse cx="16" cy="21.2" rx="9.2" ry="4.6" fill="#F29DB4"/>' +
    '<path d="M8.8 13.8h14.4M8.8 16h14.4" stroke="#E7C9A0" stroke-width=".9" opacity=".8"/>' +
    '<ellipse cx="12" cy="9.2" rx="3.2" ry="1.2" fill="#F9C6D4" opacity=".85"/>',
  donut: '<circle cx="16" cy="16" r="10.8" fill="#E6B269"/>' +
    '<circle cx="16" cy="16" r="9.2" fill="#F08CA8"/>' +
    '<circle cx="16" cy="16" r="3.4" fill="#F6EFE2"/>' +
    '<path d="M10.6 11.6l1.8-.8M18.4 9.6l1.6.8M22 12.8l1.4.6M20 19.6l1.4.6M11.6 20l1.6-.8M14 13l1.6-.6" stroke="#FFF6DC" stroke-width="1.6" stroke-linecap="round"/>',
  toast: '<rect x="5.4" y="7.6" width="21.2" height="19.6" rx="6" fill="#D9A55E"/>' +
    '<rect x="8" y="10.2" width="16" height="14.6" rx="3.6" fill="#F4DEB0"/>' +
    '<rect x="12.4" y="14" width="7.2" height="6.6" rx="2" fill="#FBDC6E"/>' +
    '<path d="M12 10.4c1.4-1 2.6-1 3.8 0s2.4 1 3.6 0" fill="none" stroke="#E3BD80" stroke-width="1.2" stroke-linecap="round"/>',
  strawberry: '<path d="M16 27.2c-5.6 0-9.4-4.6-9.4-9.6 0-3.8 4-6.4 9.4-6.4s9.4 2.6 9.4 6.4c0 5-3.8 9.6-9.4 9.6Z" fill="#E4574F"/>' +
    '<path d="M16 11.6c-1.6-2.6-4.4-3.6-7-2.8 1 2.2 2.8 3.6 5.2 4.2Z" fill="#57A85E"/>' +
    '<path d="M16 11.6c1.6-2.6 4.4-3.6 7-2.8-1 2.2-2.8 3.6-5.2 4.2Z" fill="#57A85E"/>' +
    '<path d="M16 11.4V5.8" stroke="#3E8E4E" stroke-width="1.8" stroke-linecap="round"/>' +
    '<path d="M12 16l.7.8M16 15l.7.8M20 16l.7.8M14 19.6l.7.8M18 19.6l.7.8M16 23l.7.8" stroke="#FFE1A8" stroke-width="1.6" stroke-linecap="round"/>',
  cake: '<rect x="7" y="15" width="18" height="5.4" rx="1.8" fill="#F7D9A8"/>' +
    '<rect x="7" y="19.2" width="18" height="3.4" rx="1.5" fill="#FFFDF8"/>' +
    '<rect x="7" y="21.4" width="18" height="5.6" rx="1.8" fill="#E7A95B"/>' +
    '<path d="M7 15.6c3-3.8 6.6-5.6 9-5.6s6 1.8 9 5.6c-3 1.2-6 1.8-9 1.8s-6-.6-9-1.8Z" fill="#F29DB4"/>' +
    '<circle cx="16" cy="8.8" r="2.7" fill="#D9433F"/>' +
    '<path d="M16 6.4c.6-1.6 1.8-2.6 3-2.8" fill="none" stroke="#57A85E" stroke-width="1.3" stroke-linecap="round"/>',

  /* 바다 여행 */
  shell: '<path d="M16 25.6c-6.6 0-11.6-5-11.4-11.6C5 7.4 10 4.6 16 4.6s11 2.8 11.4 9.4C27.6 20.6 22.6 25.6 16 25.6Z" fill="#F6B8A0"/>' +
    '<path d="M16 25.6V7M16 25.6 8.6 10.4M16 25.6l7.4-15.2M16 25.6 6 15.6M16 25.6l10-10" fill="none" stroke="#D98F76" stroke-width="1.3" stroke-linecap="round"/>' +
    '<path d="M12.4 24.4h7.2l-3.6 3.2Z" fill="#E8A38C"/>',
  starfish: '<path d="M16 6 18.82 13.12 26.46 13.6 20.57 18.48 22.47 25.9 16 21.8 9.53 25.9 11.43 18.48 5.54 13.6 13.18 13.12Z" fill="#F28C5B" stroke="#F28C5B" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="16" cy="11" r="1" fill="#FBD3A8"/><circle cx="22" cy="15.6" r="1" fill="#FBD3A8"/><circle cx="19.4" cy="22.4" r="1" fill="#FBD3A8"/><circle cx="12.6" cy="22.4" r="1" fill="#FBD3A8"/><circle cx="10" cy="15.6" r="1" fill="#FBD3A8"/>',
  fish: '<path d="M26.6 16l4.2-4.4v8.8Z" fill="#3F8DC2"/>' +
    '<path d="M27 16c-3.8-5.6-9.4-8.2-14.2-8.2-5 0-8.8 3.8-8.8 8.2s3.8 8.2 8.8 8.2c4.8 0 10.4-2.6 14.2-8.2Z" fill="#5AA9DD"/>' +
    '<path d="M14 13.6V8.2c2-1.4 4.2-1.4 6 0-1 2.2-2.8 3.8-5 4.6Z" fill="#3F8DC2"/>' +
    '<path d="M12.6 11.6c1.2 2.6 1.2 6.2 0 8.8" fill="none" stroke="#3F8DC2" stroke-width="1.3" stroke-linecap="round"/>' +
    '<circle cx="9.6" cy="14" r="1.8" fill="#12324F"/><circle cx="9.2" cy="13.4" r=".6" fill="#FFFFFF"/>',
  wave: '<path d="M4 12.8c3-4 6.6-4 9.6 0s6.6 4 9.6 0 4.4-3 4.8-1.2" fill="none" stroke="#4A90D9" stroke-width="2.7" stroke-linecap="round"/>' +
    '<path d="M4 19.6c3-4 6.6-4 9.6 0s6.6 4 9.6 0 4.4-3 4.8-1.2" fill="none" stroke="#6FB2EC" stroke-width="2.5" stroke-linecap="round"/>' +
    '<path d="M4 26.2c3-4 6.6-4 9.6 0s6.6 4 9.6 0 4.4-3 4.8-1.2" fill="none" stroke="#A5D0F5" stroke-width="2.3" stroke-linecap="round"/>',
  sailboat: '<path d="M16 5v15.4" stroke="#8B5A2B" stroke-width="1.8" stroke-linecap="round"/>' +
    '<path d="M14.6 7.6 6.8 18.8h7.8Z" fill="#FFFFFF" stroke="#C9D3E3" stroke-width="1"/>' +
    '<path d="M17.4 9.6l6.4 9.2h-6.4Z" fill="#F5C24C"/>' +
    '<path d="M5.4 20.8h21.2l-3 5.6H8.4Z" fill="#B4473F"/>' +
    '<path d="M4.4 28.8c2.4-1.4 4.8-1.4 7.2 0s4.8 1.4 7.2 0 4.8-1.4 7.2 0" fill="none" stroke="#5AA9DD" stroke-width="1.6" stroke-linecap="round"/>',
  crab: '<path d="M7.6 14.8C5 13.2 3.6 10.6 4.4 8.2c2.4.4 4 2 4.8 4.2" fill="none" stroke="#E4635A" stroke-width="2.2" stroke-linecap="round"/>' +
    '<path d="M24.4 14.8c2.6-1.6 4-4.2 3.2-6.6-2.4.4-4 2-4.8 4.2" fill="none" stroke="#E4635A" stroke-width="2.2" stroke-linecap="round"/>' +
    '<path d="M8 23l-3 3M11 24.8l-1.6 3.2M24 23l3 3M21 24.8l1.6 3.2" stroke="#E4635A" stroke-width="1.8" stroke-linecap="round"/>' +
    '<ellipse cx="16" cy="18" rx="9" ry="6.6" fill="#E4635A"/>' +
    '<path d="M12.4 12.2V9.4M19.6 12.2V9.4" stroke="#E4635A" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="12.4" cy="8.4" r="1.9" fill="#FFFFFF"/><circle cx="19.6" cy="8.4" r="1.9" fill="#FFFFFF"/>' +
    '<circle cx="12.4" cy="8.6" r=".9" fill="#2B2B33"/><circle cx="19.6" cy="8.6" r=".9" fill="#2B2B33"/>' +
    '<path d="M13 19.6c1.6 1.8 4.4 1.8 6 0" fill="none" stroke="#B4473F" stroke-width="1.4" stroke-linecap="round"/>',
  anchor: '<circle cx="16" cy="6.8" r="2.8" fill="none" stroke="#3F5D8C" stroke-width="2.4"/>' +
    '<path d="M16 9.6v16.2M10 14h12" stroke="#3F5D8C" stroke-width="2.6" stroke-linecap="round"/>' +
    '<path d="M5.6 18.6c0 5 4.6 8.4 10.4 8.4s10.4-3.4 10.4-8.4" fill="none" stroke="#3F5D8C" stroke-width="2.6" stroke-linecap="round"/>' +
    '<path d="M3.4 17l2.2 3.8 3.8-1.6Z" fill="#3F5D8C"/><path d="M28.6 17l-2.2 3.8-3.8-1.6Z" fill="#3F5D8C"/>',
  palm: '<path d="M13.6 28.4c.4-6.8 2-12 4.6-16" fill="none" stroke="#8B5A2B" stroke-width="3" stroke-linecap="round"/>' +
    '<path d="M18.2 12.4c-3.8-4.2-8.6-4.8-12.2-2.2 3.6 2.6 7.8 3.2 12.2 2.2Z" fill="#4FA35B"/>' +
    '<path d="M18.2 12.4c.8-5.4 4.2-8.8 8.6-9.2-.6 4.2-3.4 7.4-8.6 9.2Z" fill="#57A85E"/>' +
    '<path d="M18.2 12.4c4.2-.6 8 1 10.4 4.4-4.2.8-7.8-.4-10.4-4.4Z" fill="#4FA35B"/>' +
    '<path d="M18.2 12.4c-1.6 4-4.6 6.4-9 6.8.6-3.6 3.4-6.2 9-6.8Z" fill="#57A85E"/>' +
    '<circle cx="18" cy="12.6" r="2" fill="#8B5A2B"/>',

  /* 꽃밭 정원 */
  tulip: '<path d="M9.4 9.4c0 8.6 2.6 14.4 6.6 14.4s6.6-5.8 6.6-14.4c-2 1.6-3.4 1.6-4.4 0-1.2 1.6-2.6 1.6-4.4 0-1 1.6-2.4 1.6-4.4 0Z" fill="#E8586B"/>' +
    '<path d="M16 23.4v5.4" stroke="#3E8E4E" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M16 22.6c-3-2.4-5.6-2.2-7.4-.6 1.6 2.6 4.2 3.4 7.4 2.6Z" fill="#57A85E"/>' +
    '<path d="M16 25.6c3-2.4 5.6-2.2 7.4-.6-1.6 2.6-4.2 3.4-7.4 2.6Z" fill="#4FA35B"/>',
  sunflower: '<circle cx="24.6" cy="13.4" r="3.4" fill="#F5C24C"/><circle cx="22.1" cy="19.5" r="3.4" fill="#F5C24C"/>' +
    '<circle cx="16" cy="22" r="3.4" fill="#F5C24C"/><circle cx="9.9" cy="19.5" r="3.4" fill="#F5C24C"/>' +
    '<circle cx="7.4" cy="13.4" r="3.4" fill="#F5C24C"/><circle cx="9.9" cy="7.3" r="3.4" fill="#F5C24C"/>' +
    '<circle cx="16" cy="4.8" r="3.4" fill="#F5C24C"/><circle cx="22.1" cy="7.3" r="3.4" fill="#F5C24C"/>' +
    '<circle cx="16" cy="13.4" r="5.6" fill="#7A4A2C"/>' +
    '<path d="M16 22v6.6" stroke="#3E8E4E" stroke-width="2.2" stroke-linecap="round"/>' +
    '<path d="M16 24.4c2.6-2 4.8-2 6.2-.8-1.4 2.2-3.4 3-6.2 2.4Z" fill="#57A85E"/>',
  daisy: '<circle cx="16" cy="4.6" r="3.6" fill="#FFFFFF" stroke="#DDE4EE" stroke-width="1"/>' +
    '<circle cx="22.1" cy="7" r="3.6" fill="#FFFFFF" stroke="#DDE4EE" stroke-width="1"/>' +
    '<circle cx="24.6" cy="13" r="3.6" fill="#FFFFFF" stroke="#DDE4EE" stroke-width="1"/>' +
    '<circle cx="22.1" cy="19" r="3.6" fill="#FFFFFF" stroke="#DDE4EE" stroke-width="1"/>' +
    '<circle cx="16" cy="21.4" r="3.6" fill="#FFFFFF" stroke="#DDE4EE" stroke-width="1"/>' +
    '<circle cx="9.9" cy="19" r="3.6" fill="#FFFFFF" stroke="#DDE4EE" stroke-width="1"/>' +
    '<circle cx="7.4" cy="13" r="3.6" fill="#FFFFFF" stroke="#DDE4EE" stroke-width="1"/>' +
    '<circle cx="9.9" cy="7" r="3.6" fill="#FFFFFF" stroke="#DDE4EE" stroke-width="1"/>' +
    '<circle cx="16" cy="13" r="4.6" fill="#F5C24C"/>' +
    '<path d="M16 21.4v6.8" stroke="#3E8E4E" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M16 24.2c-2.6-2-4.8-2-6.2-.8 1.4 2.2 3.4 3 6.2 2.4Z" fill="#57A85E"/>',
  rose: '<circle cx="16" cy="13.4" r="8.8" fill="#E06A85"/>' +
    '<path d="M16 13.4c-2.6-1.6-2.4-5 .8-5.6 4-.8 6 3.6 3 6.4-3.2 3-8.6.6-7.8-4.2" fill="none" stroke="#B84A63" stroke-width="1.6" stroke-linecap="round"/>' +
    '<path d="M16 22.2v6" stroke="#3E8E4E" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M16 24.4c3-2.4 5.6-2.2 7.4-.6-1.6 2.6-4.2 3.4-7.4 2.6Z" fill="#4FA35B"/>' +
    '<path d="M16 26.6c-3-2.4-5.6-2.2-7.4-.6 1.6 2.6 4.2 3.4 7.4 2.6Z" fill="#57A85E"/>',
  lavender: '<ellipse cx="16" cy="8.4" rx="2.8" ry="5.2" fill="#9B7CD6"/><ellipse cx="12" cy="13.6" rx="2.3" ry="4.4" fill="#A98BE0"/><ellipse cx="20" cy="14.6" rx="2.3" ry="4.4" fill="#A98BE0"/>' +
    '<path d="M16 12v15.6M12 17.4V27.6M20 18.4V27.6" stroke="#4E9B5B" stroke-width="1.8" stroke-linecap="round"/>' +
    '<path d="M16 24.6c2.2-1.8 4.2-1.8 5.4-.6-1.2 2-3 2.6-5.4 2Z" fill="#57A85E"/>',
  bee: '<ellipse cx="14.6" cy="8.6" rx="4.4" ry="2.8" transform="rotate(-24 14.6 8.6)" fill="#DCEBFA" opacity=".9"/>' +
    '<ellipse cx="19.2" cy="8.2" rx="4.4" ry="2.8" transform="rotate(20 19.2 8.2)" fill="#DCEBFA" opacity=".9"/>' +
    '<rect x="7.8" y="12.4" width="4.6" height="11.4" rx="2.3" fill="#F5C24C"/>' +
    '<rect x="11.6" y="11.8" width="3.6" height="12.6" rx="1.8" fill="#3B3355"/>' +
    '<rect x="14.4" y="11.4" width="4.2" height="13.4" rx="2.1" fill="#F5C24C"/>' +
    '<rect x="17.8" y="11.8" width="3.6" height="12.6" rx="1.8" fill="#3B3355"/>' +
    '<rect x="20.6" y="12.4" width="4.4" height="11.4" rx="2.2" fill="#F5C24C"/>' +
    '<path d="M25 16.8l3.4 1.2-3 1.4Z" fill="#3B3355"/>' +
    '<path d="M12 11.8c-.6-2-1.6-3.2-3-3.8M16 11.4c.2-2 .8-3.6 2-4.6" fill="none" stroke="#3B3355" stroke-width="1.2" stroke-linecap="round"/>' +
    '<circle cx="9.6" cy="15.4" r="1.3" fill="#FFFFFF"/><circle cx="9.6" cy="15.4" r=".6" fill="#2B2B33"/>',
  pot: '<path d="M8.6 15h14.8l-2 9.6c-.2 1.2-1.2 2-2.4 2h-6c-1.2 0-2.2-.8-2.4-2Z" fill="#D08A5C"/>' +
    '<rect x="7" y="12.4" width="18" height="3.4" rx="1.7" fill="#B87446"/>' +
    '<path d="M16 12.4c-4-4.6-8.4-5-11.4-2.6 3 3 6.8 4 11.4 2.6Z" fill="#57A85E"/>' +
    '<path d="M16 12.4c4-4.6 8.4-5 11.4-2.6-3 3-6.8 4-11.4 2.6Z" fill="#4FA35B"/>' +
    '<path d="M16 12.4V5.6" stroke="#3E8E4E" stroke-width="1.8" stroke-linecap="round"/>',

  /* 별빛 우주 */
  star: '<path d="M16 4.5 18.94 11.95 26.94 12.45 20.76 17.55 22.76 25.3 16 21 9.24 25.3 11.24 17.55 5.06 12.45 13.06 11.95Z" fill="#F5C24C" stroke="#E0A82E" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<circle cx="16" cy="14.4" r="1.6" fill="#FFF3C4"/>',
  comet: '<path d="M14.6 10.6 29 4c-4 4.2-8.2 8-13.6 10.4Z" fill="#F7A04B"/>' +
    '<path d="M13 15.4 26.6 12c-4.6 3.2-8.8 5.4-13.4 6.6Z" fill="#F5C24C" opacity=".85"/>' +
    '<circle cx="11" cy="13" r="4.8" fill="#F5D76E" stroke="#E0A82E" stroke-width="1.4"/>' +
    '<path d="M23.4 21.6l.6 1.8 1.8.6-1.8.6-.6 1.8-.6-1.8-1.8-.6 1.8-.6Z" fill="#F5E6A8"/>' +
    '<path d="M6.4 22.4l.5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5Z" fill="#F5E6A8"/>',
  moon: '<path d="M21 5.6a11.4 11.4 0 1 0 5.4 19.4A9.2 9.2 0 0 1 21 5.6Z" fill="#F5E6A8" stroke="#E0C975" stroke-width="1.3" stroke-linejoin="round"/>',
  planet: '<circle cx="16" cy="15" r="8.4" fill="#8E7CE0"/>' +
    '<path d="M8.2 12.6c4 1.8 11.6 1.8 15.6 0M8.4 17.6c4 1.6 11.2 1.6 15.2 0" fill="none" stroke="#6F5DC4" stroke-width="1.6"/>' +
    '<ellipse cx="16" cy="16.4" rx="13.2" ry="4.2" transform="rotate(-20 16 16.4)" fill="none" stroke="#F5C24C" stroke-width="2.4"/>',
  ufo: '<path d="M13 23.6 10.6 29.4h10.8L19 23.6Z" fill="#F5C24C" opacity=".28"/>' +
    '<path d="M9.4 16.4c.6-4.8 3.2-7.6 6.6-7.6s6 2.8 6.6 7.6Z" fill="#BFE3F2"/>' +
    '<ellipse cx="16" cy="18.6" rx="11.6" ry="4.4" fill="#9AA7BE"/>' +
    '<circle cx="9.6" cy="18.8" r="1.3" fill="#F5C24C"/><circle cx="16" cy="19.6" r="1.3" fill="#E8586B"/><circle cx="22.4" cy="18.8" r="1.3" fill="#57C4A8"/>',
  rocket: '<path d="M12.8 20.6c-2.8.8-4.6 2.6-5.4 5.4 2.4-.2 4.4-.8 6-2Z" fill="#E8586B"/>' +
    '<path d="M19.2 20.6c2.8.8 4.6 2.6 5.4 5.4-2.4-.2-4.4-.8-6-2Z" fill="#E8586B"/>' +
    '<path d="M14.4 24.6c0 2 .7 3.4 1.6 4.4.9-1 1.6-2.4 1.6-4.4Z" fill="#F5A623"/>' +
    '<path d="M16 3.6c4 2.8 6.2 7 6.2 12 0 3.6-1.2 6.6-3 8.6h-6.4c-1.8-2-3-5-3-8.6 0-5 2.2-9.2 6.2-12Z" fill="#E6ECF5" stroke="#B9C6DB" stroke-width="1.2"/>' +
    '<circle cx="16" cy="13" r="2.8" fill="#6FA8DC"/>',
  satellite: '<rect x="3.6" y="13.2" width="7.4" height="5.6" rx="1.2" fill="#6FA8DC"/>' +
    '<rect x="21" y="13.2" width="7.4" height="5.6" rx="1.2" fill="#6FA8DC"/>' +
    '<path d="M7.4 13.2v5.6M3.6 16h7.4M24.6 13.2v5.6M21 16h7.4" stroke="#4C86B8" stroke-width=".9"/>' +
    '<path d="M12.4 16h7.2" stroke="#9AA7BE" stroke-width="2"/>' +
    '<rect x="12.2" y="12.6" width="7.6" height="6.8" rx="1.8" fill="#9AA7BE"/>' +
    '<path d="M16 12.6V8.6" stroke="#9AA7BE" stroke-width="1.6"/>' +
    '<path d="M12.6 9.4c1-2.6 5.8-2.6 6.8 0Z" fill="#E6ECF5" stroke="#9AA7BE" stroke-width="1.1"/>' +
    '<circle cx="16" cy="10.6" r="1" fill="#E8586B"/>'
};

var HF_NAMES = {
  leaf: '잎', mushroom: '버섯', acorn: '도토리',
  coffee: '커피', croissant: '크루아상', macaron: '마카롱',
  shell: '조개', starfish: '불가사리', fish: '물고기',
  tulip: '튤립', sunflower: '해바라기', bee: '꿀벌',
  star: '별', planet: '행성', rocket: '로켓'
};

/* 5개 스테이지 — 5×5 → 5×6 → 6×6 → 6×6 → 6×7 로 확장 */
var HF_STAGES = [
  {
    name: '숲속 산책', theme: '자연 · 숲', rows: 5, cols: 5,
    targets: ['leaf', 'mushroom', 'acorn'], need: [2, 2, 1],
    extras: ['clover', 'pinecone', 'flower', 'butterfly', 'snail'],
    tiles: ['#F4F9EE', '#EAF4E0', '#FBF5E4', '#EFF6EA', '#F6F1E2'],
    board: 'linear-gradient(150deg, #DDEBD4 0%, #C9DFC0 100%)'
  },
  {
    name: '카페 브런치', theme: '카페 · 브런치', rows: 5, cols: 6,
    targets: ['coffee', 'croissant', 'macaron'], need: [2, 2, 2],
    extras: ['teapot', 'donut', 'toast', 'strawberry', 'cake'],
    tiles: ['#FBF4EA', '#F6EBDD', '#FFF9F0', '#F3ECDF', '#FAF0E4'],
    board: 'linear-gradient(150deg, #EEDFC8 0%, #E3CDAE 100%)'
  },
  {
    name: '바다 여행', theme: '바다 · 여행', rows: 6, cols: 6,
    targets: ['shell', 'starfish', 'fish'], need: [2, 2, 2],
    extras: ['wave', 'sailboat', 'crab', 'anchor', 'palm'],
    tiles: ['#EFF6FC', '#E6F1FA', '#F3F8FD', '#E8F2F8', '#F7FBFE'],
    board: 'linear-gradient(150deg, #CBE1F2 0%, #B3D2EA 100%)'
  },
  {
    name: '꽃밭 정원', theme: '정원 · 꽃', rows: 6, cols: 6,
    targets: ['tulip', 'sunflower', 'bee'], need: [2, 2, 2],
    extras: ['daisy', 'rose', 'lavender', 'butterfly', 'pot'],
    tiles: ['#FDF3F5', '#FAF0F6', '#FEF7F2', '#F3F7EE', '#FBF4F0'],
    board: 'linear-gradient(150deg, #EEDCE8 0%, #DFC9DC 100%)'
  },
  {
    name: '별빛 우주', theme: '별빛 · 우주', rows: 6, cols: 7,
    targets: ['star', 'planet', 'rocket'], need: [3, 2, 2],
    extras: ['moon', 'comet', 'ufo', 'satellite'],
    tiles: ['#2A3358', '#232B4D', '#303A63', '#262F52', '#1F2745'],
    board: 'linear-gradient(150deg, #101732 0%, #070D1E 100%)'
  }
];

function hfShuffle(arr) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

function hfSvg(name, size) {
  var inner = HF_ICONS[name] || '';
  return '<svg viewBox="0 0 32 32" width="' + (size || 24) + '" height="' + (size || 24) + '" aria-hidden="true" focusable="false">' +
    inner + '</svg>';
}

function runHiddenFind(playEl, done) {
  var last = HF_STAGES.length - 1;
  var stageIdx = 0;
  var st = HF_STAGES[0];
  var remaining = [];
  var score = 0;
  var combo = 0;
  var hits = 0;
  var mistakes = 0;
  var hintsLeft = HF_HINTS;
  var finished = false;
  var locked = false;
  var startedAt = Date.now();
  var deadline = startedAt + HF_TIME;
  var timeLeft = HF_TIME;

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">점수<strong id="bg-hf-score">0</strong>점</span>' +
      '<span class="bg-hud-item">시간<strong id="bg-hf-time">60</strong>초</span>' +
      '<span class="bg-hud-item">실수<strong id="bg-hf-miss">0</strong></span>' +
      '<span class="bg-hud-item">힌트<strong id="bg-hf-hints">' + HF_HINTS + '</strong></span>' +
    '</div>' +
    '<div class="bg-hf-timer"><span class="bg-hf-timer-fill" id="bg-hf-timerfill"></span></div>' +
    '<div class="bg-hf-stage"><b id="bg-hf-stageno">1/' + HF_STAGES.length + '</b>' +
      '<span class="bg-hf-stage-name" id="bg-hf-stagename"></span>' +
      '<span class="bg-hf-stage-theme" id="bg-hf-stagetheme"></span>' +
      '<span class="bg-hf-combo" id="bg-hf-combo" hidden></span>' +
    '</div>' +
    '<div class="bg-hf-targets" id="bg-hf-targets" role="group" aria-label="찾을 목표 아이콘"></div>' +
    '<div class="bg-hf-board" id="bg-hf-board" role="group" aria-label="숨은그림 타일 장면"></div>' +
    '<div class="bg-hf-tools">' +
      '<button type="button" class="bg-hf-tool" id="bg-hf-hintbtn">힌트</button>' +
      '<button type="button" class="bg-hf-tool" id="bg-hf-quitbtn">여기서 마치기</button>' +
    '</div>' +
    '<p class="bg-status" id="bg-status">위 목표 아이콘을 타일 장면에서 찾아 탭하세요.</p>';

  var boardEl = playEl.querySelector('#bg-hf-board');
  var targetsEl = playEl.querySelector('#bg-hf-targets');
  var scoreEl = playEl.querySelector('#bg-hf-score');
  var timeEl = playEl.querySelector('#bg-hf-time');
  var missEl = playEl.querySelector('#bg-hf-miss');
  var hintCountEl = playEl.querySelector('#bg-hf-hints');
  var fillEl = playEl.querySelector('#bg-hf-timerfill');
  var stageNoEl = playEl.querySelector('#bg-hf-stageno');
  var stageNameEl = playEl.querySelector('#bg-hf-stagename');
  var stageThemeEl = playEl.querySelector('#bg-hf-stagetheme');
  var comboEl = playEl.querySelector('#bg-hf-combo');
  var statusEl = playEl.querySelector('#bg-status');
  var hintBtn = playEl.querySelector('#bg-hf-hintbtn');
  var quitBtn = playEl.querySelector('#bg-hf-quitbtn');

  function paintHud() {
    scoreEl.textContent = String(score);
    timeEl.textContent = String(Math.max(0, Math.ceil(timeLeft / 1000)));
    missEl.textContent = String(mistakes);
    hintCountEl.textContent = String(hintsLeft);
    var pct = Math.max(0, Math.min(100, (timeLeft / HF_TIME) * 100));
    fillEl.style.width = pct.toFixed(1) + '%';
    if (timeLeft <= 10000) fillEl.classList.add('is-low');
    else fillEl.classList.remove('is-low');
    hintBtn.disabled = finished || hintsLeft <= 0;
    hintBtn.textContent = '힌트 (' + hintsLeft + ')';
    if (combo >= 2) {
      comboEl.hidden = false;
      comboEl.textContent = '연속 ×' + combo;
    } else {
      comboEl.hidden = true;
    }
  }

  function paintTargets() {
    var html = '';
    for (var i = 0; i < st.targets.length; i++) {
      var name = st.targets[i];
      var got = remaining[i] <= 0;
      html += '<span class="bg-hf-target' + (got ? ' is-done' : '') + '" data-target="' + name + '">' +
        '<span class="bg-hf-target-ico">' + hfSvg(name, 28) + '</span>' +
        '<span class="bg-hf-target-name">' + esc(HF_NAMES[name] || name) + '</span>' +
        '<span class="bg-hf-target-count">' + (got ? '✓' : remaining[i]) + '</span>' +
      '</span>';
    }
    targetsEl.innerHTML = html;
  }

  function buildStage(idx) {
    stageIdx = idx;
    st = HF_STAGES[idx];
    remaining = st.need.slice();
    stageNoEl.textContent = (idx + 1) + '/' + HF_STAGES.length;
    stageNameEl.textContent = st.name;
    stageThemeEl.textContent = st.theme;
    var total = st.rows * st.cols;
    var kinds = [];
    var i, j;
    for (i = 0; i < st.targets.length; i++) {
      for (j = 0; j < st.need[i]; j++) kinds.push(st.targets[i]);
    }
    var extras = st.extras.slice();
    hfShuffle(extras);
    var k = 0;
    while (kinds.length < total) {
      kinds.push(extras[k % extras.length]);
      k += 1;
    }
    hfShuffle(kinds);

    var html = '';
    var lastTone = -1;
    for (i = 0; i < total; i++) {
      var toneIdx = Math.floor(Math.random() * st.tiles.length);
      if (toneIdx === lastTone) toneIdx = (toneIdx + 1) % st.tiles.length;
      lastTone = toneIdx;
      var rot = (Math.random() * 10 - 5).toFixed(1);
      var sc = (0.9 + Math.random() * 0.16).toFixed(2);
      var kind = kinds[i];
      html += '<button type="button" class="bg-hf-cell" data-idx="' + i + '" data-kind="' + kind + '" ' +
        'style="background:' + st.tiles[toneIdx] + '" aria-label="타일 ' + (i + 1) + '">' +
        '<span class="bg-hf-ico" style="--hf-rot:' + rot + 'deg;--hf-sc:' + sc + '">' + hfSvg(kind, 32) + '</span>' +
      '</button>';
    }
    boardEl.style.background = st.board;
    boardEl.style.gridTemplateColumns = 'repeat(' + st.cols + ', 1fr)';
    if (st.cols >= 7) boardEl.classList.add('is-dense');
    else boardEl.classList.remove('is-dense');
    boardEl.innerHTML = html;
    paintTargets();
    paintHud();
  }

  function finish(reason) {
    if (finished) return;
    finished = true;
    clearAllTimers();
    timeLeft = Math.max(0, deadline - Date.now());
    var bonus = 0;
    if (reason === 'clear') {
      bonus = Math.ceil(timeLeft / 1000) * HF_TIME_BONUS;
      score += bonus;
    }
    var elapsed = Math.min(HF_TIME, Math.max(0, Date.now() - startedAt));
    var trials = hits + mistakes;
    var accuracy = trials > 0 ? Math.round((hits / trials) * 100) : 0;
    paintHud();
    hintBtn.disabled = true;
    quitBtn.disabled = true;
    if (reason === 'clear') statusEl.textContent = '5개 스테이지 완주! 남은 시간 보너스 +' + bonus + '점 · 총 ' + score + '점';
    else if (reason === 'quit') statusEl.textContent = '여기서 마쳤어요 — ' + score + '점';
    else statusEl.textContent = '시간 종료 — ' + score + '점';
    sfx.chime();
    later(function () {
      done({ game_key: 'hidden_find', score: score, metric_ms: elapsed, accuracy: accuracy });
    }, 650);
  }

  function stageClear() {
    score += HF_ROUND_BONUS;
    paintHud();
    if (stageIdx >= last) {
      finish('clear');
      return;
    }
    locked = true;
    statusEl.textContent = '스테이지 클리어! +' + HF_ROUND_BONUS + '점 — 다음 장면으로…';
    sfx.chime();
    later(function () {
      if (finished) return;
      locked = false;
      buildStage(stageIdx + 1);
      statusEl.textContent = '새 장면! 목표 아이콘 ' + st.targets.length + '종을 모두 찾아 보세요.';
    }, 700);
  }

  function onCell(ev) {
    if (finished || locked) return;
    var btn = ev.target && ev.target.closest ? ev.target.closest('.bg-hf-cell') : null;
    if (!btn || btn.classList.contains('is-found')) return;
    var kind = btn.getAttribute('data-kind');
    var ti = st.targets.indexOf(kind);
    if (ti >= 0) {
      btn.classList.remove('is-hint');
      btn.classList.add('is-found');
      remaining[ti] -= 1;
      hits += 1;
      combo += 1;
      var bonus = Math.min(combo - 1, HF_COMBO_MAX) * HF_COMBO_POINT;
      var gain = HF_POINT + bonus;
      score += gain;
      sfx.correct();
      paintTargets();
      paintHud();
      var allDone = true;
      for (var i = 0; i < remaining.length; i++) {
        if (remaining[i] > 0) allDone = false;
      }
      if (allDone) {
        stageClear();
      } else {
        statusEl.textContent = (HF_NAMES[kind] || kind) + ' 발견! +' + gain + '점' +
          (bonus ? ' (연속 보너스 +' + bonus + ')' : '');
      }
    } else {
      mistakes += 1;
      combo = 0;
      deadline -= HF_WRONG_PENALTY;
      timeLeft = Math.max(0, deadline - Date.now());
      btn.classList.add('is-wrong');
      sfx.wrong();
      paintHud();
      later(function () { btn.classList.remove('is-wrong'); }, 380);
      if (timeLeft <= 0) { finish('time'); return; }
      statusEl.textContent = '다른 그림이에요 — 실수 +1 · 콤보 초기화 · 남은 시간 2초 감소';
    }
  }

  function useHint() {
    if (finished || locked) return;
    if (hintsLeft <= 0) {
      sfx.nope();
      statusEl.textContent = '힌트를 모두 썼어요 — 남은 목표를 직접 찾아보세요.';
      return;
    }
    var cells = boardEl.querySelectorAll('.bg-hf-cell');
    var cand = [];
    for (var i = 0; i < cells.length; i++) {
      if (cells[i].classList.contains('is-found')) continue;
      if (st.targets.indexOf(cells[i].getAttribute('data-kind')) >= 0) cand.push(cells[i]);
    }
    if (!cand.length) { sfx.nope(); return; }
    var pick = cand[Math.floor(Math.random() * cand.length)];
    hintsLeft -= 1;
    pick.classList.remove('is-hint');
    void pick.offsetWidth;
    pick.classList.add('is-hint');
    sfx.hint();
    paintHud();
    statusEl.textContent = '반짝이는 타일을 눌러 보세요 · 남은 힌트 ' + hintsLeft + '회';
    later(function () { pick.classList.remove('is-hint'); }, 1700);
  }

  boardEl.addEventListener('click', onCell);
  hintBtn.addEventListener('click', useHint);
  quitBtn.addEventListener('click', function () { if (!finished) finish('quit'); });

  every(function () {
    if (finished) return;
    timeLeft = Math.max(0, deadline - Date.now());
    paintHud();
    if (timeLeft <= 0) finish('time');
  }, 100);

  buildStage(0);
  later(function () {
    if (!finished) sfx.start();
  }, 350);
}

/* ------------------------------------------ 11) 노노그램 네모로직 (nonogram)
   · 가로·세로 숫자 힌트(연속으로 칠해진 칸의 개수)를 보고 5×5 ~ 6×6 격자를
     채워 픽셀 그림을 완성하는 논리 퍼즐입니다.
   · 스테이지 6종 순환 — 모든 퍼즐은 행·열 힌트만으로 유일해가 검증된 그림
     (scratch/app/gen_nonogram_stages.py 로 해 개수 1 확인).
     localStorage 'mina_nono_stage_v1' 에 마지막 판 번호를 저장해 연달아 중복 방지.
   · 조작: [■ 채우기] / [× 제외] 모드 토글 · 탭 · 드래그(지나가는 칸 연속 입력).
   · 오답: 채우기 모드에서 정답이 아닌 빈칸을 채우면 shake + 실수 +1 + sfx.wrong()
     → × 로 바뀝니다.
   · 점수 = 채운 정답 칸 × 10 + 완성 보너스 +50 + 남은 힌트 × 15 − 실수 × 10 (최소 0).
   · 힌트 3회: 아직 안 채운 정답 칸 하나를 정확히 채우고 강조.
   · 기록: score(점) · metric_ms(플레이 ms) · accuracy = 맞힘 ÷ (맞힘 + 실수) */
var NN_HINTS = 3;
var NN_POINT = 10;
var NN_CLEAR_BONUS = 50;
var NN_HINT_BONUS = 15;
var NN_MISS_PENALTY = 10;
var NN_STAGE_KEY = 'mina_nono_stage_v1';

/* 6개 스테이지 — 5×5 → 6×6. 모두 행·열 힌트만으로 유일해 검증 완료. */
var NN_STAGES = [
  {
    name: '사랑의 하트', theme: '사랑 · 마음', art: [
      '.X.X.',
      'XXXXX',
      'XXXXX',
      '.XXX.',
      '..X..'
    ]
  },
  {
    name: '반짝이는 별', theme: '밤하늘 · 별', art: [
      '..X..',
      '.XXX.',
      'XXXXX',
      '.XXX.',
      '.X.X.'
    ]
  },
  {
    name: '아늑한 집', theme: '집 · 쉼', art: [
      '..X..',
      '.XXX.',
      'XXXXX',
      '.XX..',
      '.XX..'
    ]
  },
  {
    name: '고양이 얼굴', theme: '동물 · 고양이', art: [
      'X....X',
      'XX..XX',
      'XXXXXX',
      'X.XX.X',
      'XXXXXX',
      '.X..X.'
    ]
  },
  {
    name: '한 송이 꽃', theme: '꽃 · 정원', art: [
      '..XX..',
      '.XXXX.',
      'XX..XX',
      '.XXXX.',
      '..XX..',
      '..XX..'
    ]
  },
  {
    name: '소나무', theme: '나무 · 숲', art: [
      '..XX..',
      '.XXXX.',
      'XXXXXX',
      '..XX..',
      '..XX..',
      '..XX..'
    ]
  }
];

function nnNextStage() {
  var last = -1;
  try {
    var raw = localStorage.getItem(NN_STAGE_KEY);
    if (raw !== null && raw !== '') {
      var n = parseInt(raw, 10);
      if (isFinite(n) && n >= 0) last = n;
    }
  } catch (err) { /* 저장소를 못 읽어도 기본 순서로 진행 */ }
  var idx = (last + 1) % NN_STAGES.length;
  try { localStorage.setItem(NN_STAGE_KEY, String(idx)); } catch (err) { /* 무시 */ }
  return idx;
}

function nnClue(line) {
  var out = [];
  var run = 0;
  for (var i = 0; i < line.length; i++) {
    if (line.charAt(i) === 'X') run += 1;
    else if (run) { out.push(run); run = 0; }
  }
  if (run) out.push(run);
  if (!out.length) out.push(0);
  return out;
}

function runNonogram(playEl, done) {
  var stageIdx = nnNextStage();
  var st = NN_STAGES[stageIdx];
  var rows = st.art.length;
  var cols = st.art[0].length;
  /* sol[r][c] === 'X' 이면 정답 칸 */
  var sol = [];
  var rowClues = [];
  var colClues = [];
  var r, c;
  for (r = 0; r < rows; r++) {
    sol.push(st.art[r].split(''));
    rowClues.push(nnClue(st.art[r]));
  }
  for (c = 0; c < cols; c++) {
    var colStr = '';
    for (r = 0; r < rows; r++) colStr += st.art[r].charAt(c);
    colClues.push(nnClue(colStr));
  }
  var totalCells = 0;
  for (r = 0; r < rows; r++) {
    for (c = 0; c < cols; c++) if (sol[r][c] === 'X') totalCells += 1;
  }

  /* 0 = 빈칸 · 1 = 채움 · 2 = × 제외 */
  var cells = [];
  for (r = 0; r < rows; r++) {
    cells.push([]);
    for (c = 0; c < cols; c++) cells[r].push(0);
  }
  var mode = 'fill';
  var filled = 0;        /* 채운 정답 칸 */
  var hits = 0;          /* 맞힌 채우기 (탭·드래그·힌트) */
  var mistakes = 0;
  var hintsLeft = NN_HINTS;
  var finished = false;
  var startedAt = Date.now();
  var drag = null;

  var gridHtml = '<span class="bg-nn-corner" aria-hidden="true"></span>';
  for (c = 0; c < cols; c++) {
    gridHtml += '<span class="bg-nn-clue bg-nn-clue-col" aria-hidden="true">';
    for (var k = 0; k < colClues[c].length; k++) gridHtml += '<i>' + colClues[c][k] + '</i>';
    gridHtml += '</span>';
  }
  for (r = 0; r < rows; r++) {
    gridHtml += '<span class="bg-nn-clue bg-nn-clue-row" aria-hidden="true">';
    for (var k2 = 0; k2 < rowClues[r].length; k2++) gridHtml += '<i>' + rowClues[r][k2] + '</i>';
    gridHtml += '</span>';
    for (c = 0; c < cols; c++) {
      gridHtml += '<button type="button" class="bg-nn-cell" data-r="' + r + '" data-c="' + c + '" ' +
        'aria-label="' + (r + 1) + '행 ' + (c + 1) + '열"></button>';
    }
  }

  playEl.innerHTML =
    '<div class="bg-hud">' +
      '<span class="bg-hud-item">점수<strong id="bg-nn-score">0</strong>점</span>' +
      '<span class="bg-hud-item">실수<strong id="bg-nn-miss">0</strong></span>' +
      '<span class="bg-hud-item">남은 칸<strong id="bg-nn-left">' + totalCells + '</strong></span>' +
      '<span class="bg-hud-item">힌트<strong id="bg-nn-hints">' + NN_HINTS + '</strong></span>' +
    '</div>' +
    '<div class="bg-nn-stage">' +
      '<b id="bg-nn-stageno">' + (stageIdx + 1) + '/' + NN_STAGES.length + '</b>' +
      '<span class="bg-nn-stage-name" id="bg-nn-stagename"></span>' +
      '<span class="bg-nn-stage-theme" id="bg-nn-stagetheme"></span>' +
    '</div>' +
    '<div class="bg-nn-modes" role="group" aria-label="입력 모드">' +
      '<button type="button" class="bg-nn-mode is-on" id="bg-nn-mode-fill" data-mode="fill" aria-pressed="true"><i>■</i>채우기</button>' +
      '<button type="button" class="bg-nn-mode" id="bg-nn-mode-x" data-mode="x" aria-pressed="false"><i>×</i>제외</button>' +
    '</div>' +
    '<div class="bg-nn-board" id="bg-nn-board" role="group" aria-label="노노그램 격자"></div>' +
    '<div class="bg-nn-tools">' +
      '<button type="button" class="bg-nn-tool" id="bg-nn-hintbtn">힌트 (' + NN_HINTS + ')</button>' +
      '<button type="button" class="bg-nn-tool" id="bg-nn-quitbtn">여기서 마치기</button>' +
    '</div>' +
    '<p class="bg-status" id="bg-status">숫자 힌트를 보고 정답인 칸을 모두 채워 그림을 완성하세요.</p>';

  var boardEl = playEl.querySelector('#bg-nn-board');
  var scoreEl = playEl.querySelector('#bg-nn-score');
  var missEl = playEl.querySelector('#bg-nn-miss');
  var leftEl = playEl.querySelector('#bg-nn-left');
  var hintCountEl = playEl.querySelector('#bg-nn-hints');
  var stageNameEl = playEl.querySelector('#bg-nn-stagename');
  var stageThemeEl = playEl.querySelector('#bg-nn-stagetheme');
  var statusEl = playEl.querySelector('#bg-status');
  var hintBtn = playEl.querySelector('#bg-nn-hintbtn');
  var quitBtn = playEl.querySelector('#bg-nn-quitbtn');
  var fillBtn = playEl.querySelector('#bg-nn-mode-fill');
  var xBtn = playEl.querySelector('#bg-nn-mode-x');

  boardEl.style.gridTemplateColumns = 'auto repeat(' + cols + ', minmax(0, 1fr))';
  boardEl.innerHTML = gridHtml;
  stageNameEl.textContent = st.name;
  stageThemeEl.textContent = st.theme;

  function liveScore(complete) {
    var s = filled * NN_POINT + (complete ? NN_CLEAR_BONUS : 0) + hintsLeft * NN_HINT_BONUS - mistakes * NN_MISS_PENALTY;
    return Math.max(0, s);
  }

  function paintHud() {
    scoreEl.textContent = String(liveScore(false));
    missEl.textContent = String(mistakes);
    leftEl.textContent = String(totalCells - filled);
    hintCountEl.textContent = String(hintsLeft);
    hintBtn.disabled = finished || hintsLeft <= 0;
    hintBtn.textContent = '힌트 (' + hintsLeft + ')';
    fillBtn.classList.toggle('is-on', mode === 'fill');
    xBtn.classList.toggle('is-on', mode === 'x');
    fillBtn.setAttribute('aria-pressed', mode === 'fill' ? 'true' : 'false');
    xBtn.setAttribute('aria-pressed', mode === 'x' ? 'true' : 'false');
  }

  function cellEl(r0, c0) {
    return boardEl.querySelector('.bg-nn-cell[data-r="' + r0 + '"][data-c="' + c0 + '"]');
  }

  function paintCell(r0, c0) {
    var el = cellEl(r0, c0);
    if (!el) return;
    el.classList.toggle('is-fill', cells[r0][c0] === 1);
    el.classList.toggle('is-x', cells[r0][c0] === 2);
  }

  function setMode(m) {
    if (finished) return;
    mode = m;
    paintHud();
    statusEl.textContent = m === 'fill'
      ? '[채우기] 모드 — 칠할 칸을 탭하거나 끌어서 채우세요.'
      : '[제외] 모드 — 칠하지 않을 칸에 × 표시를 하세요.';
  }

  function finish(reason) {
    if (finished) return;
    finished = true;
    drag = null;
    clearAllTimers();
    var complete = reason === 'clear';
    if (complete) boardEl.classList.add('is-complete');
    var elapsed = Math.max(0, Date.now() - startedAt);
    var trials = hits + mistakes;
    var accuracy = trials > 0 ? Math.round((hits / trials) * 100) : 0;
    var finalScore = liveScore(complete);
    paintHud();
    hintBtn.disabled = true;
    quitBtn.disabled = true;
    scoreEl.textContent = String(finalScore);
    if (complete) {
      statusEl.textContent = '그림 완성! 「' + st.name + '」 완성 보너스 +' + NN_CLEAR_BONUS + '점 · 총 ' + finalScore + '점';
      sfx.correct();
      later(function () { sfx.chime(); }, 220);
    } else {
      statusEl.textContent = '여기서 마쳤어요 — ' + filled + '/' + totalCells + '칸 완성 · ' + finalScore + '점';
      sfx.chime();
    }
    later(function () {
      done({ game_key: 'nonogram', score: finalScore, metric_ms: elapsed, accuracy: accuracy });
    }, 680);
  }

  function checkComplete() {
    if (filled >= totalCells) finish('clear');
  }

  /* 한 칸에 동작 적용 — action: 'fill' | 'x' | 'clear'
     돌려주는 값: 'wrong' 이면 드래그 스트로크를 멈출 신호 */
  function applyTo(r0, c0, action) {
    if (finished) return 'stop';
    var cur = cells[r0][c0];
    var el = cellEl(r0, c0);
    if (action === 'fill') {
      if (cur === 1) return 'noop';
      if (sol[r0][c0] === 'X') {
        cells[r0][c0] = 1;
        filled += 1;
        hits += 1;
        paintCell(r0, c0);
        sfx.pop(hits);
        paintHud();
        checkComplete();
        return 'ok';
      }
      /* 오답 — 빨간 표시 후 × 로 */
      mistakes += 1;
      cells[r0][c0] = 2;
      if (el) {
        el.classList.remove('is-wrong');
        void el.offsetWidth;
        el.classList.add('is-wrong');
        var mark = el;
        later(function () { mark.classList.remove('is-wrong'); }, 480);
      }
      paintCell(r0, c0);
      sfx.wrong();
      paintHud();
      statusEl.textContent = '앗, 정답이 아닌 칸이에요 — 실수 +1 (' + mistakes + ') · ×로 바꿨어요.';
      return 'wrong';
    }
    if (action === 'x') {
      if (cur !== 0) return 'noop';
      cells[r0][c0] = 2;
      paintCell(r0, c0);
      sfx.tap();
      paintHud();
      return 'ok';
    }
    if (action === 'clear') {
      if (cur === 0) return 'noop';
      cells[r0][c0] = 0;
      if (cur === 1) filled -= 1;
      paintCell(r0, c0);
      sfx.tap();
      paintHud();
      return 'ok';
    }
    return 'noop';
  }

  /* 빈칸 탭: 현재 모드에 따라 채우기/× · 채운 칸은 지우기 · × 칸은 채우기 모드면 채우기, 제외 모드면 지우기 */
  function tapAction(cur) {
    if (cur === 0) return mode === 'fill' ? 'fill' : 'x';
    if (cur === 1) return 'clear';
    return mode === 'fill' ? 'fill' : 'clear';
  }

  function cellFromEvent(ev) {
    var t = ev.target;
    var el = t && t.closest ? t.closest('.bg-nn-cell') : null;
    if (!el && document.elementFromPoint) {
      var p = document.elementFromPoint(ev.clientX, ev.clientY);
      el = p && p.closest ? p.closest('.bg-nn-cell') : null;
    }
    return el && boardEl.contains(el) ? el : null;
  }

  function onDown(ev) {
    if (finished) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    var el = cellFromEvent(ev);
    if (!el) return;
    ev.preventDefault();
    var r0 = Number(el.getAttribute('data-r'));
    var c0 = Number(el.getAttribute('data-c'));
    var action = tapAction(cells[r0][c0]);
    drag = { action: action, seen: {}, pointerId: ev.pointerId };
    drag.seen[r0 + ':' + c0] = true;
    var res = applyTo(r0, c0, action);
    if (res === 'wrong') { drag = null; return; }
    try { boardEl.setPointerCapture(ev.pointerId); } catch (err) { /* 무시 */ }
  }

  function onMove(ev) {
    if (!drag || finished) return;
    var el = cellFromEvent(ev);
    if (!el) return;
    var r0 = Number(el.getAttribute('data-r'));
    var c0 = Number(el.getAttribute('data-c'));
    var key = r0 + ':' + c0;
    if (drag.seen[key]) return;
    drag.seen[key] = true;
    var res = applyTo(r0, c0, drag.action);
    if (res === 'wrong') {
      drag = null;
      try { boardEl.releasePointerCapture(ev.pointerId); } catch (err) { /* 무시 */ }
    }
  }

  function onUp() { drag = null; }

  function onKeyClick(ev) {
    /* 키보드(Enter/Space)로 누른 click 은 detail === 0 — 포인터 입력은 pointerdown 에서 처리 */
    if (finished || ev.detail !== 0) return;
    var el = ev.target && ev.target.closest ? ev.target.closest('.bg-nn-cell') : null;
    if (!el) return;
    var r0 = Number(el.getAttribute('data-r'));
    var c0 = Number(el.getAttribute('data-c'));
    applyTo(r0, c0, tapAction(cells[r0][c0]));
  }

  function useHint() {
    if (finished) return;
    if (hintsLeft <= 0) { sfx.nope(); return; }
    var pick = null;
    for (var rr = 0; rr < rows && !pick; rr++) {
      for (var cc = 0; cc < cols; cc++) {
        if (sol[rr][cc] === 'X' && cells[rr][cc] !== 1) { pick = { r: rr, c: cc }; break; }
      }
    }
    if (!pick) { sfx.nope(); return; }
    hintsLeft -= 1;
    cells[pick.r][pick.c] = 1;
    filled += 1;
    hits += 1;
    var el = cellEl(pick.r, pick.c);
    paintCell(pick.r, pick.c);
    if (el) {
      el.classList.remove('is-hint');
      void el.offsetWidth;
      el.classList.add('is-hint');
      var mark = el;
      later(function () { mark.classList.remove('is-hint'); }, 1700);
    }
    sfx.hint();
    paintHud();
    statusEl.textContent = '힌트! 반짝이는 칸을 채웠어요 · 남은 힌트 ' + hintsLeft + '회';
    checkComplete();
  }

  fillBtn.addEventListener('click', function () { setMode('fill'); });
  xBtn.addEventListener('click', function () { setMode('x'); });
  hintBtn.addEventListener('click', useHint);
  quitBtn.addEventListener('click', function () { if (!finished) finish('quit'); });
  boardEl.addEventListener('pointerdown', onDown);
  boardEl.addEventListener('pointermove', onMove);
  boardEl.addEventListener('pointerup', onUp);
  boardEl.addEventListener('pointercancel', onUp);
  boardEl.addEventListener('click', onKeyClick);

  paintHud();
  later(function () {
    if (!finished) sfx.start();
  }, 350);
}

/* ------------------------------------------------------------- 결과 저장 */
function finishGame(playEl, key, meta, result, logs, refreshBoard, showHub, restart, attendanceState) {
  cancelActiveDrag();
  var before = computeBrainGameStats(logs);
  var prevBest = before.bestByGame[key];
  var prevScore = prevBest ? Number(prevBest.score) : null;
  var isRecord = prevScore === null
    ? Number(result.score) > 0
    : (meta.direction === 'lower' ? Number(result.score) < prevScore : Number(result.score) > prevScore);
  var lastAward = {
    awardedPoints: 0,
    pointsBalance: null,
    awardedToday: !!(attendanceState && attendanceState.awarded),
    reward: attendRewardOf(attendanceState)
  };

  clearAllTimers();
  playEl.innerHTML = '<div class="bg-result is-loading"><span class="spinner"></span><span>기록을 저장하는 중…</span></div>';

  saveBrainGameLog(result).then(function (res) {
    var row = res && res.row ? res.row : res;
    if (row) logs.push(row);
    if (res && Number(res.awardedPoints) > 0) {
      lastAward.awardedPoints = Number(res.awardedPoints);
      if (attendanceState) attendanceState.awarded = true;
    }
    if (res && res.pointsBalance !== undefined && res.pointsBalance !== null) {
      lastAward.pointsBalance = Number(res.pointsBalance);
      if (attendanceState) attendanceState.balance = Number(res.pointsBalance);
    }
    if (attendanceState) {
      lastAward.awardedToday = !!attendanceState.awarded;
      lastAward.reward = attendRewardOf(attendanceState);
    }
    refreshBoard();
    showResult(false);
  }).catch(function (err) {
    console.warn('[MINA] 두뇌게임 기록 저장 실패', err);
    toast(friendlyError(err), 'error');
    showResult(true);
  });

  function showResult(saveFailed) {
    var stats = computeBrainGameStats(logs);
    playEl.innerHTML = resultHtml(key, meta, result, isRecord, stats, saveFailed, lastAward);
    sfx.finish();
    if (isRecord) later(function () { sfx.record(); }, 560);
    var again = playEl.querySelector('[data-again]');
    if (again) again.addEventListener('click', function () { restart(key); });
    var hub = playEl.querySelector('[data-hub]');
    if (hub) hub.addEventListener('click', function () { showHub(); });
  }
}

/* ------------------------------------------------------------------ 페이지 */
export async function render(ctx) {
  var logs = [];
  try {
    logs = await listBrainGameLogs(state.session ? state.session.user.id : null, 300);
  } catch (err) {
    console.warn('[MINA] 두뇌게임 기록 조회 실패', err);
    logs = [];
  }
  var attendance = { awarded: false, reward: 5 };
  if (state.session) {
    try {
      attendance = await getBrainGameAttendanceToday(state.session.user.id);
    } catch (err) {
      console.warn('[MINA] 두뇌게임 출석 포인트 상태 조회 실패', err);
      attendance = { awarded: false, reward: 5 };
    }
  }

  var html =
    '<header class="page-head">' +
      '<span class="page-eyebrow">' + icon('gamepad', 16) + ' BRAIN GAME</span>' +
      '<h1 class="page-title">오늘의 두뇌 워밍업</h1>' +
      '<p class="page-desc">기억 · 집중 · 주의전환 · 조준 · 멀티태스킹 · 공간지각 · 논리 · 수리 · 어휘 · 시각 탐색 · 시공간 추론 ' + BRAIN_GAMES.length + '종을 1~2분씩 가볍게. 매일 한 판이면 기록이 이어집니다.</p>' +
    '</header>' +

    '<div id="bg-board" class="bg-board"></div>' +
    '<section class="section" id="bg-hub"></section>' +
    '<section class="bg-stage" id="bg-stage" hidden></section>' +

    '<section class="section">' +
      noticeBox('<strong>비의료 웰니스 안내</strong><br>두뇌게임 기록은 본인이 플레이한 결과일 뿐, 인지능력이나 건강 상태를 평가하는 의학적 검사가 아닙니다. 진단·치료를 대체하지 않습니다.', 'warn') +
    '</section>' +

    '<footer class="app-footer">' +
      '<p class="footer-brand">MINA Wellness World</p>' +
      '<p class="footer-note">기록은 본인 계정에만 저장되며 다른 사람과 비교하지 않습니다.</p>' +
      '<p class="footer-links"><a href="#/home">홈</a><span>·</span><a href="../index.html">미나월드 홈페이지</a></p>' +
    '</footer>';

  return {
    title: '두뇌게임',
    html: html,
    mount: function (el) { mountGames(el, logs, attendance); },
    destroy: function () { clearAllTimers(); }
  };
}

function mountGames(el, logs, attendance) {
  var boardEl = el.querySelector('#bg-board');
  var hubEl = el.querySelector('#bg-hub');
  var stageEl = el.querySelector('#bg-stage');
  attendance = attendance || { awarded: false, reward: 5 };

  function refreshBoard() {
    var stats = computeBrainGameStats(logs);
    boardEl.innerHTML = boardHtml(stats, attendance);
    var login = boardEl.querySelector('#bg-login');
    if (login) login.addEventListener('click', function () { go('/account'); });
    return stats;
  }

  function renderHub() {
    var stats = refreshBoard();
    hubEl.innerHTML = hubHtml(stats, attendance);
    var cards = hubEl.querySelectorAll('[data-game]');
    for (var i = 0; i < cards.length; i++) {
      cards[i].addEventListener('click', function () {
        startGame(this.getAttribute('data-game'));
      });
    }
    bindSfxToggles(hubEl);
  }

  function showHub() {
    clearAllTimers();
    cancelActiveDrag();
    el.classList.remove('bg-playing');
    stageEl.hidden = true;
    stageEl.innerHTML = '';
    boardEl.hidden = false;
    hubEl.hidden = false;
    renderHub();
  }

  function startGame(key) {
    var meta = brainGameMeta(key);
    if (!meta) return;
    unlockSfx();
    clearAllTimers();
    el.classList.add('bg-playing');
    boardEl.hidden = true;
    hubEl.hidden = true;
    stageEl.hidden = false;
    stageEl.innerHTML =
      '<div class="bg-game-head">' +
        '<button type="button" class="bg-back" id="bg-back">' + icon('chevronLeft', 16) + '게임 목록</button>' +
        '<span class="bg-head-right"><span class="bg-game-area">' + esc(meta.area) + '</span>' +
          sfxToggleHtml('bg-sfx-play') + '</span>' +
      '</div>' +
      '<h2 class="bg-game-title">' + esc(meta.title) + '</h2>' +
      '<p class="bg-game-desc">' + esc(meta.howto) + '</p>' +
      '<div class="bg-play" id="bg-play"></div>';
    var back = stageEl.querySelector('#bg-back');
    back.addEventListener('click', showHub);
    bindSfxToggles(stageEl);

    var playEl = stageEl.querySelector('#bg-play');
    function done(result) {
      finishGame(playEl, key, meta, result, logs, refreshBoard, showHub, startGame, attendance);
    }
    if (key === 'memory_seq') runMemory(playEl, done);
    else if (key === 'stroop_color') runStroop(playEl, done);
    else if (key === 'number_grid') runNumberGrid(playEl, done);
    else if (key === 'archery_target') runArchery(playEl, done);
    else if (key === 'order_cooking') runCooking(playEl, done);
    else if (key === 'block_blast') runBlockBlast(playEl, done);
    else if (key === 'mini_sudoku') runMiniSudoku(playEl, done);
    else if (key === 'num_match') runNumMatch(playEl, done);
    else if (key === 'word_puzzle') runWordPuzzle(playEl, done);
    else if (key === 'hidden_find') runHiddenFind(playEl, done);
    else if (key === 'nonogram') runNonogram(playEl, done);
  }

  el.addEventListener('pointerdown', function () { unlockSfx(); }, { once: true });
  renderHub();
}
