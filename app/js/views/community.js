/* S07. MINA COMMUNITY — 7개 카테고리 · 게시글 · 댓글 + 하루 한 스푼, 뇌과학 연재 */
import { COMMUNITY_CATEGORIES, categoryLabel, BRAND, HEROES_EVENT } from '../config.js?v=2.0.49';
import {
  state, listPosts, getPost, createPost, updatePost, deletePost,
  listComments, addComment, deleteComment, isStaff, isAdmin, friendlyError
} from '../store.js?v=2.0.49';
import {
  listSpoonArticles, getSpoonArticle, spoonDateLabel, spoonWeekday
} from '../spoon.js?v=2.0.49';
import {
  icon, esc, timeAgo, fmtDateTime, toast, emptyState, noticeBox, sectionHead,
  badge, openSheet, closeSheet, setBusy, confirmDialog, go, track
} from '../ui.js?v=2.0.49';
import { shareBar, shareChipButton, shareIconButton } from '../share.js?v=2.0.49';

var SPOON_TAG = '하루 한 스푼';

function spoonSharePayload(article) {
  return {
    id: article.id,
    kicker: 'MINA WORLD ' + SPOON_TAG,
    title: article.title,
    summary: article.summary,
    url: article.url
  };
}

function spoonCard(article) {
  var href = '#/community/spoon/' + esc(article.id);
  return '<article class="spoon-card">' +
    '<a class="spoon-card-main" href="' + href + '">' +
      '<div class="spoon-card-top">' +
        '<span class="pill pill-gold">' + esc(SPOON_TAG) + '</span>' +
        '<span class="spoon-date">' + esc(spoonDateLabel(article.date)) + '</span>' +
      '</div>' +
      '<h3 class="spoon-title">' + esc(article.title) + '</h3>' +
      (article.summary ? '<p class="spoon-preview">' + esc(article.summary) + '</p>' : '') +
    '</a>' +
    '<div class="spoon-meta"><span>' + esc(article.categoryLabel) + '</span>' +
      '<span class="spoon-meta-actions">' +
        shareChipButton(spoonSharePayload(article), '공유') +
        '<a class="spoon-more" href="' + href + '">읽기' + icon('chevronRight', 12) + '</a>' +
      '</span></div>' +
  '</article>';
}

/* 본문 평탄화 텍스트 → 읽기 좋은 문단/불릿 HTML */
function spoonBody(body) {
  var lines = String(body || '').split('\n');
  var html = '';
  var bullets = [];
  function flush() {
    if (!bullets.length) return;
    html += '<ul class="spoon-list">' + bullets.join('') + '</ul>';
    bullets = [];
  }
  for (var i = 0; i < lines.length; i++) {
    var line = String(lines[i] || '').trim();
    if (!line) continue;
    if (line.slice(0, 2) === '• ') {
      bullets.push('<li>' + esc(line.slice(2)) + '</li>');
      continue;
    }
    flush();
    if (line.slice(0, 2) === '▸ ') {
      html += '<p class="spoon-sub">' + esc(line.slice(2)) + '</p>';
    } else {
      html += '<p class="spoon-p">' + esc(line) + '</p>';
    }
  }
  flush();
  return html;
}

function postRow(post) {
  return '<a class="post-row" href="#/community/post/' + esc(post.id) + '">' +
    '<div class="post-top">' +
      '<span class="pill pill-soft">' + esc(categoryLabel(post.category)) + '</span>' +
      (post.is_pinned ? '<span class="pin-mark">' + icon('pin', 14) + '고정</span>' : '') +
      (post.is_hidden ? '<span class="badge badge-red">숨김</span>' : '') +
    '</div>' +
    '<h3 class="post-title">' + esc(post.title) + '</h3>' +
    '<p class="post-preview">' + esc(String(post.body || '').replace(/\n/g, ' ').slice(0, 70)) + '</p>' +
    '<div class="post-meta"><span>' + esc(post.author_name || 'MINA WORLD') + '</span><span>' + timeAgo(post.created_at) + '</span></div>' +
  '</a>';
}

function writeSheet(ctx, defaultCategory) {
  if (!state.session) {
    openSheet({
      title: '로그인이 필요합니다',
      content: '<p class="sheet-help">후기와 Q&A 글쓰기는 로그인 후 이용할 수 있습니다.</p>',
      footer: '<button type="button" class="btn btn-ghost" data-close>닫기</button>' +
        '<button type="button" class="btn btn-primary" data-login>로그인</button>',
      onMount: function (el) {
        var c = el.querySelector('[data-close]');
        if (c) c.addEventListener('click', function () { closeSheet(); });
        var l = el.querySelector('[data-login]');
        if (l) l.addEventListener('click', function () { closeSheet(); go('/account'); });
      }
    });
    return;
  }

  var allowed = COMMUNITY_CATEGORIES.filter(function (cat) {
    return isStaff() || cat.writable;
  });
  var options = allowed.map(function (cat) {
    var selected = (defaultCategory && cat.id === defaultCategory) || (!defaultCategory && cat.id === 'review');
    return '<option value="' + cat.id + '"' + (selected ? ' selected' : '') + '>' + esc(cat.label) + '</option>';
  }).join('');

  openSheet({
    title: '글쓰기',
    subtitle: isStaff() ? '관리자 · 상담사는 전체 카테고리에 작성할 수 있습니다.' : '후기 · Q&A 카테고리에 작성할 수 있습니다.',
    content:
      '<label class="field"><span class="field-label">카테고리</span><select id="post-cat">' + options + '</select></label>' +
      '<label class="field"><span class="field-label">제목</span><input type="text" id="post-title" maxlength="80" placeholder="제목을 입력해 주세요"></label>' +
      '<label class="field"><span class="field-label">내용</span><textarea id="post-body" rows="7" maxlength="4000" placeholder="내용을 입력해 주세요"></textarea></label>' +
      noticeBox('개인정보(연락처·주민등록번호 등)는 게시글에 남기지 않는 것을 권장합니다.', 'neutral'),
    footer: '<button type="button" class="btn btn-ghost" data-close>취소</button>' +
      '<button type="button" class="btn btn-primary btn-grow" id="post-submit">등록</button>',
    onMount: function (el) {
      var close = el.querySelector('[data-close]');
      if (close) close.addEventListener('click', function () { closeSheet(); });
      var submit = el.querySelector('#post-submit');
      submit.addEventListener('click', async function () {
        var category = el.querySelector('#post-cat').value;
        var title = el.querySelector('#post-title').value.trim();
        var body = el.querySelector('#post-body').value.trim();
        if (!title) { toast('제목을 입력해 주세요.'); return; }
        if (!body) { toast('내용을 입력해 주세요.'); return; }
        setBusy(submit, true, '등록 중');
        try {
          var post = await createPost({ category: category, title: title, body: body });
          closeSheet();
          toast('게시글이 등록되었습니다.', 'success');
          go('/community/post/' + post.id);
        } catch (err) {
          toast(friendlyError(err), 'error');
          setBusy(submit, false);
        }
      });
    }
  });
}

async function renderSpoonDetail(ctx, articleId) {
  var article = null;
  var error = '';
  try {
    article = await getSpoonArticle(articleId);
  } catch (err) {
    error = friendlyError(err);
  }

  if (!article) {
    return {
      title: '하루 한 스푼, 뇌과학',
      html:
        '<div class="detail-nav">' +
          '<a class="btn btn-ghost btn-xs" href="#/community?c=neuroscience">' + icon('chevronLeft', 15) + '뇌과학 정보</a>' +
          '<span class="muted small">' + esc(SPOON_TAG) + '</span>' +
        '</div>' +
        (error ? noticeBox(esc(error), 'warn') : emptyState({
          icon: 'search',
          title: '아티클을 찾을 수 없습니다',
          desc: '주소가 바뀌었거나 아직 앱에 반영되지 않은 글입니다. 홈페이지에서 원문을 확인해 주세요.',
          action: '<a class="btn btn-ghost btn-sm" href="#/community?c=neuroscience">목록으로</a>' +
            '<a class="btn btn-ghost btn-sm" href="https://www.minaworld.co.kr/community.html" target="_blank" rel="noopener">홈페이지 연재</a>'
        }))
    };
  }

  var sharePayload = spoonSharePayload(article);

  var tldrHtml = '';
  if (article.tldr && article.tldr.length) {
    tldrHtml =
      '<div class="spoon-tldr">' +
        '<div class="spoon-tldr-head">' + icon('sparkle', 15) + '<span>30초 핵심 요약</span></div>' +
        '<ul>' + article.tldr.map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('') + '</ul>' +
      '</div>';
  }

  var sectionsHtml = article.sections.map(function (sec) {
    var heading = String(sec.heading || '');
    var num = '';
    var text = heading;
    var matched = heading.match(/^(\d{1,2}\.)\s+(.+)$/);
    if (matched) {
      num = matched[1];
      text = matched[2];
    }
    return '<section class="spoon-section">' +
      (heading ? '<h2 class="spoon-h2">' + (num ? '<span class="spoon-num">' + esc(num) + '</span>' : '') +
        esc(text) + '</h2>' : '') +
      '<div class="spoon-rich">' + spoonBody(sec.body) + '</div>' +
    '</section>';
  }).join('');

  var html =
    '<div class="detail-nav">' +
      '<a class="btn btn-ghost btn-xs" href="#/community?c=neuroscience">' + icon('chevronLeft', 15) + '뇌과학 정보</a>' +
      '<div class="detail-nav-right">' +
        '<span class="muted small">' + esc(SPOON_TAG) + '</span>' +
        shareIconButton(sharePayload) +
      '</div>' +
    '</div>' +

    '<article class="spoon-reader">' +
      '<div class="spoon-reader-head">' +
        '<span class="pill pill-gold">' + esc(SPOON_TAG) + '</span>' +
        '<h1 class="spoon-reader-title">' + esc(article.title) + '</h1>' +
        (article.summary ? '<p class="spoon-lead">' + esc(article.summary) + '</p>' : '') +
        '<div class="spoon-reader-meta">' +
          '<span class="badge badge-gold">' + esc(spoonWeekday(article.categoryLabel)) + '</span>' +
          '<span>' + esc(spoonDateLabel(article.date)) + '</span>' +
          '<span class="spoon-dot">·</span>' +
          '<span>' + esc(String(article.categoryLabel).replace(/^[월화수목금토일]요일\s*·\s*/, '')) + '</span>' +
        '</div>' +
      '</div>' +

      shareBar(sharePayload, { variant: 'top' }) +

      tldrHtml +

      '<div class="spoon-body">' + sectionsHtml + '</div>' +

      noticeBox(esc(BRAND.nonMedical), 'neutral') +

      shareBar(sharePayload, { variant: 'bottom' }) +

      '<div class="spoon-actions">' +
        '<a class="btn btn-primary btn-block" href="#/brain-check">' + icon('pulse', 16) + 'BRAIN CHECK 바로 예약</a>' +
        '<a class="btn btn-ghost btn-block" href="' + esc(article.url) + '" target="_blank" rel="noopener">홈페이지 원문 보기' + icon('chevronRight', 14) + '</a>' +
      '</div>' +
    '</article>' +

    '<footer class="app-footer"><p class="footer-note">미나월드의 연재 콘텐츠는 일상 속 뇌 컨디션 관리를 위한 참고 자료입니다.</p></footer>';

  return {
    title: article.title,
    html: html,
    mount: function () {
      track('spoon_read', { id: article.id, title: article.title });
    }
  };
}

async function renderDetail(ctx, postId) {
  var post = null;
  var comments = [];
  var error = '';
  try {
    post = await getPost(postId);
    if (post) comments = await listComments(postId);
  } catch (err) {
    error = friendlyError(err);
  }

  if (!post) {
    return {
      title: '커뮤니티',
      html: '<div class="page-head"><span class="page-eyebrow">' + icon('chat', 16) + ' COMMUNITY</span></div>' +
        (error ? noticeBox(esc(error), 'warn') : emptyState({
          icon: 'search',
          title: '게시글을 찾을 수 없습니다',
          desc: '삭제되었거나 비공개 처리된 글입니다.',
          action: '<a class="btn btn-ghost btn-sm" href="#/community">목록으로</a>'
        }))
    };
  }

  var commentHtml = comments.length
    ? comments.map(function (c) {
        return '<div class="comment-row">' +
          '<div class="comment-head"><strong>' + esc(c.author_name) + '</strong><span class="muted small">' + timeAgo(c.created_at) + '</span></div>' +
          '<p class="comment-body">' + esc(c.body) + '</p>' +
          (isAdmin() ? '<button type="button" class="comment-del" data-del-comment="' + esc(c.id) + '">삭제</button>' : '') +
        '</div>';
      }).join('')
    : '<p class="muted small comment-empty">첫 댓글을 남겨 보세요.</p>';

  var adminBar = isStaff()
    ? '<div class="admin-inline-bar">' +
        '<span class="badge badge-navy">관리자</span>' +
        '<button type="button" class="btn btn-ghost btn-xs" data-admin="pin">' + (post.is_pinned ? '고정 해제' : '고정') + '</button>' +
        '<button type="button" class="btn btn-ghost btn-xs" data-admin="hide">' + (post.is_hidden ? '숨김 해제' : '숨김') + '</button>' +
        '<button type="button" class="btn btn-ghost btn-xs btn-quiet-danger" data-admin="delete">삭제</button>' +
      '</div>'
    : '';

  /* 이벤트 공지는 본문을 6개 안내 카드(event-info)로 구조화해 보여 주므로
     같은 내용이 두 번 나오지 않도록 평문 본문은 생략합니다. */
  var bodyHtml = String(post.id) === HEROES_EVENT.postId
    ? ''
    : '<div class="post-body">' + esc(post.body).replace(/\n/g, '<br>') + '</div>';

  var poster = String(post.id) === HEROES_EVENT.postId
    ? '<figure class="event-poster">' +
        '<img src="' + esc(HEROES_EVENT.image) + '" alt="경찰관 · 소방관 무료 뇌파측정 이벤트 대표 사진">' +
        '<figcaption class="muted small">개인 및 팀 단위(지구대·파출소·119안전센터) 신청 · 문의 ' + esc(HEROES_EVENT.contact) + '</figcaption>' +
      '</figure>' +
      (HEROES_EVENT.gallery && HEROES_EVENT.gallery.length
        ? '<div class="event-gallery">' + HEROES_EVENT.gallery.map(function (g) {
            return '<figure class="event-gallery-item">' +
              '<img src="' + esc(g.src) + '" alt="' + esc(g.alt) + '" loading="lazy">' +
              '<figcaption class="muted small">' + esc(g.caption || '') + '</figcaption>' +
            '</figure>';
          }).join('') + '</div>'
        : '') +
      (HEROES_EVENT.details && HEROES_EVENT.details.length
        ? '<div class="event-info">' + HEROES_EVENT.details.map(function (d) {
            return '<section class="event-info-card' + (d.no === '04' ? ' is-accent' : '') + '">' +
              '<div class="event-info-head"><span class="event-info-no">' + esc(d.no) + '</span>' +
              '<strong>' + esc(d.title) + '</strong></div>' +
              '<p>' + esc(d.body).replace(/\n/g, '<br>') + '</p>' +
            '</section>';
          }).join('') + '</div>'
        : '')
    : '';

  var postShareBtn = (post.category === 'neuroscience' && !post.is_hidden)
    ? shareIconButton({
        id: 'post-' + post.id,
        kicker: 'MINA WORLD 커뮤니티 · 뇌과학 정보',
        title: post.title,
        summary: String(post.body || '').replace(/\n/g, ' ').slice(0, 90),
        url: 'https://www.minaworld.co.kr/app/#/community/post/' + post.id
      })
    : '';

  var html =
    '<div class="detail-nav">' +
      '<a class="btn btn-ghost btn-xs" href="#/community?c=' + esc(post.category) + '">' + icon('chevronLeft', 15) + '목록</a>' +
      '<div class="detail-nav-right">' +
        '<span class="muted small">' + esc(categoryLabel(post.category)) + '</span>' +
        postShareBtn +
      '</div>' +
    '</div>' +
    '<article class="post-detail">' +
      '<div class="post-detail-head">' +
        '<span class="pill pill-soft">' + esc(categoryLabel(post.category)) + '</span>' +
        (post.is_pinned ? '<span class="pin-mark">' + icon('pin', 14) + '고정</span>' : '') +
        (post.is_hidden ? '<span class="badge badge-red">숨김 상태</span>' : '') +
      '</div>' +
      '<h1 class="post-detail-title">' + esc(post.title) + '</h1>' +
      '<div class="post-meta"><span>' + esc(post.author_name || 'MINA WORLD') + '</span><span>' + fmtDateTime(post.created_at) + '</span></div>' +
      adminBar +
      poster +
      bodyHtml +
    '</article>' +

    '<section class="section">' +
      sectionHead('댓글', '<span class="muted small">' + comments.length + '개</span>') +
      '<div class="comment-list">' + commentHtml + '</div>' +
      (state.session
        ? '<div class="comment-form">' +
            '<textarea id="comment-input" rows="2" maxlength="500" placeholder="댓글을 입력해 주세요"></textarea>' +
            '<button type="button" class="btn btn-primary btn-sm" id="comment-submit">등록</button>' +
          '</div>'
        : '<p class="muted small">댓글 작성은 로그인 후 이용할 수 있습니다.</p>') +
    '</section>' +

    '<footer class="app-footer"><p class="footer-note">커뮤니티 글은 회원 간 정보 공유용이며, 의료적 진단·치료를 대체하지 않습니다.</p></footer>';

  return {
    title: post.title,
    html: html,
    mount: function (el) {
      var submit = el.querySelector('#comment-submit');
      if (submit) {
        submit.addEventListener('click', async function () {
          var input = el.querySelector('#comment-input');
          var body = input ? input.value.trim() : '';
          if (!body) { toast('댓글 내용을 입력해 주세요.'); return; }
          setBusy(submit, true, '등록 중');
          try {
            await addComment(post.id, body);
            toast('댓글이 등록되었습니다.', 'success');
            ctx.rerender();
          } catch (err) {
            toast(friendlyError(err), 'error');
            setBusy(submit, false);
          }
        });
      }

      var commentDels = el.querySelectorAll('[data-del-comment]');
      for (var d = 0; d < commentDels.length; d++) {
        commentDels[d].addEventListener('click', async function () {
          var id = this.getAttribute('data-del-comment');
          var ok = await confirmDialog({ title: '댓글 삭제', message: '이 댓글을 삭제할까요?', confirmLabel: '삭제' });
          if (!ok) return;
          try {
            await deleteComment(id);
            toast('댓글이 삭제되었습니다.', 'success');
            ctx.rerender();
          } catch (err) {
            toast(friendlyError(err), 'error');
          }
        });
      }

      var adminButtons = el.querySelectorAll('[data-admin]');
      for (var a = 0; a < adminButtons.length; a++) {
        adminButtons[a].addEventListener('click', async function () {
          var action = this.getAttribute('data-admin');
          try {
            if (action === 'pin') {
              await updatePost(post.id, { is_pinned: !post.is_pinned });
              toast(post.is_pinned ? '고정을 해제했습니다.' : '고정했습니다.', 'success');
              ctx.rerender();
            } else if (action === 'hide') {
              await updatePost(post.id, { is_hidden: !post.is_hidden });
              toast(post.is_hidden ? '숨김을 해제했습니다.' : '숨김 처리했습니다.', 'success');
              ctx.rerender();
            } else if (action === 'delete') {
              var ok = await confirmDialog({ title: '게시글 삭제', message: '이 게시글과 댓글이 삭제됩니다. 계속할까요?', confirmLabel: '삭제' });
              if (!ok) return;
              await deletePost(post.id);
              toast('게시글이 삭제되었습니다.', 'success');
              go('/community?c=' + post.category);
            }
          } catch (err) {
            toast(friendlyError(err), 'error');
          }
        });
      }
    }
  };
}

export async function render(ctx) {
  if (ctx.segments[1] === 'post' && ctx.segments[2]) {
    return renderDetail(ctx, ctx.segments[2]);
  }
  if (ctx.segments[1] === 'spoon' && ctx.segments[2]) {
    return renderSpoonDetail(ctx, ctx.segments[2]);
  }

  var category = ctx.query.get('c') || 'notice';
  var showAll = category === 'all';
  if (!showAll) {
    var valid = COMMUNITY_CATEGORIES.filter(function (c) { return c.id === category; });
    if (!valid.length) category = 'notice';
  }
  var showSpoon = showAll || category === 'neuroscience';

  var posts = [];
  var spoonArticles = [];
  var error = '';
  try {
    posts = await listPosts({ category: showAll ? '' : category });
  } catch (err) {
    error = friendlyError(err);
  }
  if (showSpoon) {
    try {
      spoonArticles = await listSpoonArticles();
    } catch (err) {
      spoonArticles = [];
    }
  }

  /* 경찰관·소방관 무료 뇌파측정 이벤트 — 전체/이벤트 탭에서만 상단 배너 표시 */
  var showEventHero = showAll || category === 'event';
  var heroesPost = null;
  if (showEventHero) {
    try {
      heroesPost = await getPost(HEROES_EVENT.postId);
      if (heroesPost && heroesPost.is_hidden) heroesPost = null;
    } catch (err) {
      heroesPost = null;
    }
  }
  var eventHero = heroesPost
    ? '<section class="section">' +
        '<a class="event-hero" href="#/community/post/' + esc(heroesPost.id) + '">' +
          '<span class="event-hero-thumb"><img src="' + esc(HEROES_EVENT.image) + '" alt="경찰관 · 소방관 무료 뇌파측정 이벤트 포스터"></span>' +
          '<span class="event-hero-body">' +
            '<span class="event-hero-tag">NOTICE · ' + esc(HEROES_EVENT.tag) + '</span>' +
            '<strong>' + esc(HEROES_EVENT.title) + '</strong>' +
            '<span class="event-hero-desc">' + esc(HEROES_EVENT.desc) + '</span>' +
            '<span class="event-hero-points">' + HEROES_EVENT.points.map(function (pt) {
              return '<span class="event-hero-point">' + esc(pt) + '</span>';
            }).join('') + '</span>' +
            '<span class="event-hero-cta">자세히 보기' + icon('chevronRight', 13) + '</span>' +
          '</span>' +
        '</a>' +
      '</section>'
    : '';

  var tabs = '<a class="chip' + (showAll ? ' is-on' : '') + '" href="#/community?c=all">전체</a>' +
    COMMUNITY_CATEGORIES.map(function (cat) {
      return '<a class="chip' + (!showAll && cat.id === category ? ' is-on' : '') + '" href="#/community?c=' + cat.id + '">' + esc(cat.label) + '</a>';
    }).join('');

  var writable = !showAll && (isStaff() || (state.session && COMMUNITY_CATEGORIES.filter(function (c) { return c.id === category && c.writable; }).length > 0));

  var spoonBlock = showSpoon
    ? '<div class="spoon-block">' +
        '<div class="spoon-block-head">' +
          '<div><span class="spoon-eyebrow">DAILY BRAIN INSIGHTS</span>' +
            '<h2 class="spoon-block-title">하루 한 스푼, 뇌과학</h2></div>' +
          '<span class="muted small">' + spoonArticles.length + '편</span>' +
        '</div>' +
        '<p class="spoon-block-desc">매일 새로 올라오는 뇌과학 연재 글을 앱에서 바로 읽어보세요. 30초 핵심 요약과 4개 본문 섹션으로 정리되어 있습니다.</p>' +
        (spoonArticles.length
          ? '<div class="spoon-list-wrap">' + spoonArticles.map(spoonCard).join('') + '</div>'
          : (error ? '' : '<p class="muted small">연재 글을 불러오지 못했습니다. 홈페이지 community.html에서 확인해 주세요.</p>')) +
      '</div>'
    : '';

  var listHead = showSpoon
    ? '<div class="list-toolbar"><span class="muted small">' +
        esc(showAll ? '커뮤니티 전체' : categoryLabel(category)) + ' · ' + posts.length + '건</span>' +
        (writable ? '<button type="button" class="btn btn-primary btn-xs" id="write-btn">글쓰기</button>' : '') +
      '</div>'
    : '<div class="list-toolbar">' +
        '<span class="muted small">' + esc(categoryLabel(category)) + ' · ' + posts.length + '건</span>' +
        (writable ? '<button type="button" class="btn btn-primary btn-xs" id="write-btn">글쓰기</button>' : '') +
      '</div>';

  return {
    title: 'MINA COMMUNITY',
    html:
      '<header class="page-head">' +
        '<span class="page-eyebrow">' + icon('chat', 16) + ' MINA COMMUNITY</span>' +
        '<h1 class="page-title">함께 관리하는<br>뇌 웰니스</h1>' +
        '<p class="page-desc">공지 · 뇌과학 정보 · 웰니스 콘텐츠 · 이벤트 · 후기 · Q&A · 전문가 칼럼</p>' +
      '</header>' +

      eventHero +

      '<section class="section">' +
        '<div class="chip-scroll">' + tabs + '</div>' +
        (error ? noticeBox(esc(error), 'warn') : '') +
        spoonBlock +
        listHead +
        (posts.length
          ? posts.map(postRow).join('')
          : (showSpoon
            ? '<p class="spoon-empty-note">' + (showAll ? '아직 커뮤니티 게시글이 없습니다.' : '이 카테고리에 등록된 게시글이 아직 없습니다.') + '</p>'
            : emptyState({
                icon: 'chat',
                title: '아직 등록된 글이 없습니다',
                desc: isStaff() ? '관리자로서 첫 글을 작성할 수 있습니다.' : '곧 새로운 소식이 올라옵니다.',
                action: writable ? '<button type="button" class="btn btn-ghost btn-sm" id="write-btn-empty">글쓰기</button>' : ''
              }))) +
      '</section>' +

      '<footer class="app-footer"><p class="footer-note">커뮤니티의 모든 정보는 웰니스 참고 자료이며 의료적 진단을 대체하지 않습니다.</p></footer>',
    mount: function (el) {
      var writeBtn = el.querySelector('#write-btn');
      if (writeBtn) writeBtn.addEventListener('click', function () { writeSheet(ctx, category); });
      var emptyWrite = el.querySelector('#write-btn-empty');
      if (emptyWrite) emptyWrite.addEventListener('click', function () { writeSheet(ctx, category); });
    }
  };
}
