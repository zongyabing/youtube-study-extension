'use strict';
(() => {
  const videoId = 'jiHZqamCD8c';
  const origin = 'https://www.youtube.com';
  const main = document.querySelector('main');
  const follow = document.getElementById('follow-toggle');
  const clock = document.getElementById('play-time');
  const chapter = document.querySelector('select');
  const color = document.querySelector('[data-chunk-handler-click="1"]');
  const answers = document.querySelector('[data-chunk-handler-click="2"]');
  const size = document.querySelector('[data-chunk-handler-input="3"]');
  const leadKey = 'chunk-lead-tenths:' + videoId;
  const earlier = document.getElementById('highlight-earlier');
  const later = document.getElementById('highlight-later');
  const reset = document.getElementById('highlight-reset');
  // Positive values look ahead in the transcript. Never offset the player or clock.
  let lead = 0;
  try {
    const stored = Number(localStorage.getItem(leadKey));
    if (Number.isInteger(stored) && Math.abs(stored) <= 20) lead = stored;
  } catch {}
  const timeline = [];
  let section;
  for (const el of main.querySelectorAll('h2[id], .transcript .chunk')) {
    if (el.tagName === 'H2') { section = el.id; continue; }
    timeline.push({el, section, article:el.closest('article'), start:Number(el.dataset.start), end:Number(el.dataset.end)});
  }

  // Look up absolute video time, including backwards seeks, pauses and A/B replay.
  function entryAt(time) {
    let lo = 0, hi = timeline.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (timeline[mid].start <= time) lo = mid + 1;
      else hi = mid;
    }
    const entry = timeline[lo - 1];
    return entry && time < entry.end ? entry : null;
  }

  let following = true, active = null, lastTime = null, lastSecond = -1;
  let lines = 0, lastLine = -1;
  function lineAt(time) {
    return Math.min(lines - 1, Math.max(0, Math.floor(lines * (time - active.start) / (active.end - active.start))));
  }
  function position(instant = false) {
    if (!following || !active || !main.clientHeight) return;
    const {el, article, section} = active;
    chapter.value = section;
    const hidden = article.classList.contains('recall');
    let rect = (hidden ? article.querySelector('header') : el).getBoundingClientRect();
    const h = main.clientHeight, y = main.getBoundingClientRect().top;
    lines = 0;
    // When docked underneath the player, a long thought group can span several screens.
    if (!hidden && rect.height > h * .86) {
      const boxes = el.getClientRects();
      if (boxes.length) {
        lines = boxes.length;
        lastLine = lineAt(lastTime + lead / 10);
        rect = boxes[lastLine];
      }
    }
    const top = rect.top - y, bottom = rect.bottom - y;
    if (!instant && top >= h * .09 && bottom <= h * .84) return;
    const offset = Math.max(0, (h - rect.height) * .43);
    const dest = main.scrollTop + top - offset;
    // Snap only at the viewport edge. A native smooth scroll could still be
    // moving while the next (sometimes sub-second) group is already spoken.
    main.scrollTo({top:Math.max(0, dest), behavior:'instant'});
  }

  function update(time, ad) {
    if (ad) {
      clock.textContent = '广告';
      lastTime = null;
      lastSecond = -1;
    } else {
      const second = Math.floor(time);
      if (second !== lastSecond) {
        clock.textContent = [Math.floor(second / 60), second % 60].map(x => String(x).padStart(2,'0')).join(':');
        lastSecond = second;
      }
    }
    const jump = !ad && (lastTime === null || time < lastTime - .15 || time > lastTime + 1);
    if (!ad) lastTime = time;
    const readingTime = time + lead / 10;
    const next = ad ? null : entryAt(readingTime);
    if (next === active) {
      if (active && following && (jump || (lines && lineAt(readingTime) !== lastLine))) position(jump);
      return;
    }
    if (active) {
      active.el.classList.remove('is-current');
      active.el.removeAttribute('aria-current');
      active.article.classList.remove('playing');
    }
    active = next;
    if (!active) return; // No speech during applause or advertising.
    active.el.classList.add('is-current');
    active.el.setAttribute('aria-current', 'true');
    active.article.classList.add('playing');
    position(jump);
  }

  function showLead() {
    reset.textContent = (lead > 0 ? '+' : '') + (lead / 10).toFixed(1) + ' 秒';
    reset.title = (lead ? '高亮' + (lead > 0 ? '提前' : '延后') + (Math.abs(lead) / 10).toFixed(1) + ' 秒' : '原声同步') + '，点击复位';
    earlier.disabled = lead >= 20;
    later.disabled = lead <= -20;
  }
  function adjustLead(tenths) {
    lead = Math.max(-20, Math.min(20, tenths));
    showLead();
    if (lastTime !== null) update(lastTime, false);
    try { localStorage.setItem(leadKey, String(lead)); } catch {}
  }
  earlier.addEventListener('click', () => adjustLead(lead + 1));
  later.addEventListener('click', () => adjustLead(lead - 1));
  reset.addEventListener('click', () => adjustLead(0));
  showLead();

  function setFollowing(enabled) {
    if (enabled === following) return;
    following = enabled;
    follow.setAttribute('aria-pressed', String(enabled));
    follow.querySelector('span').textContent = enabled ? '自动跟随' : '恢复跟随';
    follow.title = enabled ? '暂停自动滚动，高亮仍与视频同步' : '返回视频正在播放的语块';
    if (enabled) position(true);
    else main.scrollTo({top:main.scrollTop, behavior:'instant'});
  }
  follow.addEventListener('click', () => setFollowing(!following));
  // Only explicit user input suspends following. Programmatic scroll events do not.
  main.addEventListener('wheel', e => { if (e.deltaY && !e.ctrlKey) setFollowing(false); }, {passive:true});
  main.addEventListener('touchmove', () => setFollowing(false), {passive:true});
  main.addEventListener('pointerdown', e => {
    if (e.clientX >= main.getBoundingClientRect().left + main.clientWidth) setFollowing(false);
  });
  window.addEventListener('keydown', e => {
    if (e.target.closest('select, input, button, summary, a')) return;
    if (['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(e.key)) setFollowing(false);
  });
  chapter.addEventListener('change', () => {
    setFollowing(false);
    document.getElementById(chapter.value)?.scrollIntoView({block:'start',behavior:'instant'});
  });
  main.querySelector('a[href="#p39"]')?.addEventListener('click', () => setFollowing(false));

  color.addEventListener('click', () => {
    const plain = document.body.classList.toggle('plain');
    color.setAttribute('aria-pressed',String(!plain));
    color.title = plain ? '恢复语块分色' : '切换为素文，保留播放高亮';
  });
  answers.addEventListener('click', () => {
    const hidden = document.body.classList.toggle('hideanswers');
    answers.setAttribute('aria-pressed', String(hidden));
    answers.textContent = hidden ? '显示答案' : '遮住答案';
  });
  let hasCustomSize = false;
  size.addEventListener('input', () => {
    hasCustomSize = true;
    document.documentElement.style.setProperty('--reading-size',size.value+'px');
    position(true);
  });
  for (const button of main.querySelectorAll('article header button')) {
    button.addEventListener('click', () => {
      const article = button.closest('article');
      const hidden = article.classList.toggle('recall');
      button.setAttribute('aria-pressed',String(hidden));
      if (article === active?.article) position(true);
    });
  }
  for (const answer of main.querySelectorAll('.answer')) {
    answer.addEventListener('click', () => answer.classList.toggle('open'));
  }
  // An iframe can start at zero width until the extension panel is shown.
  new ResizeObserver(() => {
    if (!hasCustomSize && main.clientHeight) {
      size.value = String(parseFloat(getComputedStyle(timeline[0].el).fontSize));
    }
    position(true);
  }).observe(main);

  if (parent === window || new URLSearchParams(location.search).get('v') !== videoId) return;
  window.addEventListener('message', event => {
    const data = event.data;
    if (event.source !== parent || event.origin !== origin ||
        data?.channel !== 'youtube-study-state-v1' || data.videoId !== videoId ||
        data.type !== 'time' || !Number.isFinite(data.time) || data.time < 0) return;
    update(data.time, data.ad === true);
  });
  parent.postMessage({channel:'youtube-study-command-v1', videoId, action:'ready'}, origin);
})();
