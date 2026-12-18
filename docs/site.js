/* ZIDEKICK – kleine Interaktionen der Landingpage.
   Alles bleibt auf zidekick.app: keine Bibliothek, kein Tracker, keine Verbindung nach außen.
   Ohne JavaScript funktioniert die Seite wie vorher. */
(function () {
  'use strict';
  var EN = document.documentElement.lang === 'en';
  var T = EN ? {
    share: 'Send link to my PC', copied: 'Link copied ✓',
    shareText: 'ZIDEKICK – the bike computer for Zwift. Open this on your Zwift PC to install it:',
    zoom: 'Enlarge image', close: 'Close', prev: 'Previous image', next: 'Next image', dialog: 'Image view',
    full: 'Five values at most. Remove one first.', none: 'HUD hidden', count: '{n} of 5 values', baText: '{n} % without HUD'
  } : {
    share: 'Link an meinen PC schicken', copied: 'Link kopiert ✓',
    shareText: 'ZIDEKICK – der Radcomputer für Zwift. Zum Installieren auf dem Zwift-PC öffnen:',
    zoom: 'Bild vergrößern', close: 'Schließen', prev: 'Vorheriges Bild', next: 'Nächstes Bild', dialog: 'Bildansicht',
    full: 'Maximal fünf Werte. Nimm erst einen raus.', none: 'HUD ausgeblendet', count: '{n} von 5 Werten', baText: '{n} % ohne HUD'
  };
  var mq = function (q) { return window.matchMedia && matchMedia(q).matches; };
  var still = mq('(prefers-reduced-motion: reduce)');
  var EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

  /* 1. Auf Handy und Tablet: Link an den PC schicken statt eine Windows-ZIP zu laden */
  (function shareToPc() {
    if (!mq('(hover: none) and (pointer: coarse)')) return;
    var canon = document.querySelector('link[rel="canonical"]');
    var url = canon ? canon.href : location.href.split('#')[0];
    var icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>';
    document.querySelectorAll('.cta a.btn-primary[href*="/releases/latest"]').forEach(function (dl) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-primary share-btn';
      b.innerHTML = icon + '<span>' + T.share + '</span>';
      var label = b.querySelector('span'), timer;
      b.addEventListener('click', function () {
        if (navigator.share) {
          navigator.share({ title: 'ZIDEKICK', text: T.shareText, url: url }).catch(function () {});
          return;
        }
        var done = function () {
          label.textContent = T.copied;
          clearTimeout(timer);
          timer = setTimeout(function () { label.textContent = T.share; }, 2200);
        };
        if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, function () { location.href = 'mailto:?subject=ZIDEKICK&body=' + encodeURIComponent(T.shareText + ' ' + url); });
        else location.href = 'mailto:?subject=ZIDEKICK&body=' + encodeURIComponent(T.shareText + ' ' + url);
      });
      // Die Windows-ZIP nützt am Handy nichts; GitHub bleibt als zweiter Knopf erreichbar
      dl.parentNode.insertBefore(b, dl);
      dl.hidden = true;
    });
  })();

  /* 2. Screenshots antippen: groß ansehen, wischen zum Blättern, nach unten wischen zum Schließen */
  (function lightbox() {
    if (!window.HTMLDialogElement) return;
    var imgs = Array.prototype.slice.call(document.querySelectorAll('.shot img, .auto-shot img, .portal-media figure > img, .dash-shot img'));
    if (!imgs.length) return;
    var items = imgs.map(function (img) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'zoom';
      btn.setAttribute('aria-label', T.zoom);
      img.parentNode.insertBefore(btn, img);
      btn.appendChild(img);
      var cap = img.closest('figure') && img.closest('figure').querySelector('figcaption');
      return { btn: btn, img: img, cap: cap ? cap.innerHTML : '' };
    });

    var dlg = document.createElement('dialog');
    dlg.className = 'lb';
    dlg.setAttribute('aria-label', T.dialog);
    dlg.innerHTML = '<div class="lb-bg"></div><div class="lb-stage"><figure><img alt=""><figcaption></figcaption></figure></div>' +
      '<button class="lb-close" type="button" aria-label="' + T.close + '">×</button>' +
      '<button class="lb-prev" type="button" aria-label="' + T.prev + '">‹</button>' +
      '<button class="lb-next" type="button" aria-label="' + T.next + '">›</button>';
    document.body.appendChild(dlg);
    var bg = dlg.querySelector('.lb-bg'), stage = dlg.querySelector('.lb-stage');
    var big = dlg.querySelector('img'), cap = dlg.querySelector('figcaption');
    var idx = 0, closing = false;

    function show(i) {
      idx = (i + items.length) % items.length;
      var it = items[idx];
      big.src = it.img.dataset.full || it.img.currentSrc || it.img.src;
      big.alt = it.img.alt;
      big.width = it.img.naturalWidth || it.img.width;
      big.height = it.img.naturalHeight || it.img.height;
      cap.innerHTML = it.cap;
      dlg.querySelector('.lb-prev').hidden = dlg.querySelector('.lb-next').hidden = items.length < 2;
    }
    // Versatz vom Vorschaubild zum großen Bild, damit es dort herauswächst (und zurück)
    function fromThumb() {
      var a = items[idx].img.getBoundingClientRect(), b = big.getBoundingClientRect();
      var visible = a.bottom > 0 && a.top < innerHeight && a.width > 0;
      if (!visible || !b.width) return 'translateY(24px) scale(.96)';
      return 'translate(' + (a.left + a.width / 2 - (b.left + b.width / 2)) + 'px,' + (a.top + a.height / 2 - (b.top + b.height / 2)) + 'px) scale(' + (a.width / b.width) + ')';
    }
    function open(i) {
      show(i);
      closing = false;
      dlg.showModal();
      document.documentElement.style.overflow = 'hidden';
      if (still) { bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150 }); return; }
      big.style.transform = '';
      bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: EASE });
      cap.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: 80, easing: EASE, fill: 'backwards' });
      big.animate([{ transform: fromThumb() }, { transform: 'none' }], { duration: 300, easing: EASE });
    }
    function close() {
      if (closing || !dlg.open) return;
      closing = true;
      var start = big.style.transform || 'none';
      var done = function () {
        big.style.transform = '';
        dlg.close();
        document.documentElement.style.overflow = '';
        closing = false;
      };
      if (still) { done(); return; }
      var to = fromThumb();
      big.style.transform = '';
      big.animate([{ transform: start }, { transform: to }], { duration: 220, easing: EASE, fill: 'forwards' });
      cap.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' });
      var a = bg.animate([{ opacity: getComputedStyle(bg).opacity }, { opacity: 0 }], { duration: 220, easing: EASE, fill: 'forwards' });
      a.onfinish = function () { done(); big.getAnimations().concat(bg.getAnimations(), cap.getAnimations()).forEach(function (x) { x.cancel(); }); bg.style.opacity = ''; };
    }
    function step(dir, fromX) {
      show(idx + dir);
      if (still) return;
      big.animate([{ transform: 'translateX(' + (fromX != null ? fromX : dir * 60) + 'px)', opacity: fromX != null ? 1 : 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: EASE });
    }

    items.forEach(function (it, i) { it.btn.addEventListener('click', function () { open(i); }); });
    dlg.querySelector('.lb-close').addEventListener('click', close);
    dlg.querySelector('.lb-prev').addEventListener('click', function () { step(-1); });
    dlg.querySelector('.lb-next').addEventListener('click', function () { step(1); });
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
    dlg.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
    });
    dlg.addEventListener('close', function () { document.documentElement.style.overflow = ''; });

    // Wischen: Bild folgt dem Finger 1:1; Achse wird nach den ersten Pixeln festgelegt
    var drag = null;
    stage.addEventListener('pointerdown', function (e) {
      if (closing || e.button > 0) return;
      drag = { x: e.clientX, y: e.clientY, t: e.timeStamp, axis: null, dx: 0, dy: 0, id: e.pointerId, onImg: e.target === big };
    });
    stage.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      drag.dx = e.clientX - drag.x; drag.dy = e.clientY - drag.y;
      if (!drag.axis) {
        if (Math.abs(drag.dx) < 8 && Math.abs(drag.dy) < 8) return;
        drag.axis = Math.abs(drag.dy) > Math.abs(drag.dx) ? 'y' : 'x';
        stage.setPointerCapture(e.pointerId);
      }
      if (drag.axis === 'y') {
        var dy = drag.dy > 0 ? drag.dy : drag.dy / 4; // nach oben nur gedämpft
        big.style.transform = 'translateY(' + dy + 'px) scale(' + Math.max(.85, 1 - Math.abs(dy) / 1500) + ')';
        bg.style.opacity = Math.max(.3, 1 - Math.abs(dy) / 400);
      } else {
        var dx = items.length < 2 ? drag.dx / 4 : drag.dx;
        big.style.transform = 'translateX(' + dx + 'px)';
      }
    });
    function release(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag; drag = null;
      if (!d.axis) {
        if (!d.onImg && e.type === 'pointerup') close(); // Tipp neben das Bild schließt
        return;
      }
      var ms = Math.max(1, e.timeStamp - d.t);
      if (d.axis === 'y') {
        var fast = Math.abs(d.dy) / ms > 0.11;
        if (d.dy > 120 || (fast && d.dy > 30)) { close(); return; }
      } else if (items.length > 1) {
        var fastX = Math.abs(d.dx) / ms > 0.11;
        if (Math.abs(d.dx) > 80 || (fastX && Math.abs(d.dx) > 30)) {
          big.style.transform = '';
          step(d.dx < 0 ? 1 : -1, d.dx < 0 ? 120 : -120);
          return;
        }
      }
      var from = big.style.transform;
      big.style.transform = '';
      bg.style.opacity = '';
      if (!still) big.animate([{ transform: from }, { transform: 'none' }], { duration: 200, easing: EASE });
    }
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);
  })();

  /* 3. HUD-Baukasten: bis zu fünf Werte antippen, die Leiste zeigt sie in Klick-Reihenfolge */
  (function hudLab() {
    var lab = document.getElementById('hud-lab');
    if (!lab) return;
    var bar = lab.querySelector('.hud-bar'), note = lab.querySelector('.hud-note');
    var chips = Array.prototype.slice.call(lab.querySelectorAll('.chip'));
    var VAL = {
      speed: EN ? '34.2<small>km/h</small>' : '34,2<small>km/h</small>',
      power: '245<small>W</small>',
      wkg: EN ? '3.3<small>W/kg</small>' : '3,3<small>W/kg</small>',
      ftp: '89<small>%</small><i class="zone">Z3</i>',
      cadence: '88<small>rpm</small>',
      heartrate: '148<small>bpm</small>',
      gear: '14<small>/ 24</small>',
      grade: '4<small>%</small>'
    };
    var order = chips.filter(function (c) { return c.getAttribute('aria-pressed') === 'true'; }).map(function (c) { return c.dataset.hud; });

    function render(added) {
      bar.innerHTML = '';
      if (!order.length) bar.innerHTML = '<span class="empty">' + T.none + '</span>';
      order.forEach(function (k) {
        var s = document.createElement('div');
        s.className = 'stat';
        s.innerHTML = '<b>' + VAL[k] + '</b>';
        bar.appendChild(s);
        if (k === added && !still) s.animate([{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: EASE });
      });
      chips.forEach(function (c) {
        var on = order.indexOf(c.dataset.hud) > -1;
        c.setAttribute('aria-pressed', on ? 'true' : 'false');
        c.classList.toggle('full', !on && order.length >= 5);
      });
      bar.setAttribute('aria-label', order.length ? order.map(function (k) { return lab.querySelector('[data-hud="' + k + '"]').textContent; }).join(', ') : T.none);
    }
    chips.forEach(function (c) {
      c.addEventListener('click', function () {
        var k = c.dataset.hud, i = order.indexOf(k);
        if (i > -1) { order.splice(i, 1); note.textContent = T.count.replace('{n}', order.length); render(); return; }
        if (order.length >= 5) { note.textContent = T.full; return; }
        order.push(k);
        note.textContent = T.count.replace('{n}', order.length);
        render(k);
      });
    });
    lab.hidden = false;
    render();
  })();
  /* 4. Automatik zum Ausprobieren: Abbiege-Knopf an, der Pfeil fährt zur Kreuzung und biegt der Route nach rechts.
     Läuft nur nach dem Tippen, nie in Schleife. Aus setzt sofort zurück. */
  (function autoScene() {
    var box = document.getElementById('auto-demo');
    if (!box) return;
    var btn = box.querySelector('.sc-btn'), rider = box.querySelector('.rider'), ridden = box.querySelector('.ridden');
    var path = box.querySelector('.route'), msg = box.querySelector('.sc-msg'), nav = box.querySelector('.sc-nav');
    var dist = box.querySelector('.sc-dist'), key = box.querySelector('.sc-right'), hint = box.querySelector('.sc-hint');
    var D = box.dataset, L = path.getTotalLength();
    var JUNCTION = 97, START = 52, END = L - 100, DUR = 3200, raf = 0, t0 = 0, queued = false;
    // Bewegung auf dem Bildschirm: kubisches ease-in-out
    function ease(x) { return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
    function place(s) {
      var p = path.getPointAtLength(s), q = path.getPointAtLength(Math.min(L, s + 1));
      var a = Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI + 90;
      rider.setAttribute('transform', 'translate(' + p.x.toFixed(1) + ' ' + p.y.toFixed(1) + ') rotate(' + a.toFixed(1) + ')');
      ridden.style.strokeDasharray = s.toFixed(1) + ' 9999';
      var left = Math.max(10, Math.round((JUNCTION - s) / (JUNCTION - START) * 12) * 10);
      dist.textContent = D.dist.replace('{m}', left);
      nav.style.opacity = s > JUNCTION + 15 ? 0 : 1;
      if (!queued && s > START + (JUNCTION - START) * .5) { queued = true; say(D.m2); key.classList.add('queued'); }
    }
    function say(text) {
      msg.classList.remove('show');
      msg.textContent = text;
      void msg.offsetWidth;
      msg.classList.add('show');
    }
    function reset() {
      cancelAnimationFrame(raf);
      queued = false;
      msg.classList.remove('show');
      msg.textContent = '';
      key.classList.remove('queued');
      hint.textContent = D.off;
      hint.style.opacity = 1;
      place(START);
    }
    function frame(now) {
      var x = Math.min(1, (now - t0) / DUR);
      place(START + (END - START) * ease(x));
      if (x < 1) raf = requestAnimationFrame(frame);
    }
    btn.addEventListener('click', function () {
      var on = btn.getAttribute('aria-pressed') !== 'true';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (!on) { reset(); return; }
      hint.textContent = D.on;
      say(D.m1);
      if (still) { queued = false; place(END); return; }
      t0 = performance.now() + 700; // kurz die Meldung lesen lassen, dann losfahren
      place(START);
      raf = requestAnimationFrame(function wait(now) { if (now < t0) { raf = requestAnimationFrame(wait); } else { frame(now); } });
    });
    btn.disabled = false;
    reset();
  })();

  /* Vorher/Nachher: Regler ziehen (Finger folgt 1:1), irgendwo tippen springt hin, Pfeiltasten gehen auch */
  (function beforeAfter() {
    document.querySelectorAll('.ba-frame').forEach(function (frame) {
      var top = frame.querySelector('.ba-top');
      var handle = frame.querySelector('.ba-handle');
      if (!top || !handle) return;
      var pos = 50, touched = false, glideTimer;

      function set(p, glide) {
        pos = Math.max(0, Math.min(100, p));
        clearTimeout(glideTimer);
        frame.classList.toggle('is-gliding', !!glide && !still);
        if (glide) glideTimer = setTimeout(function () { frame.classList.remove('is-gliding'); }, 320);
        // direkt auf die Elemente schreiben, kein Neuberechnen der ganzen Gruppe
        top.style.clipPath = 'inset(0 ' + (100 - pos) + '% 0 0)';
        handle.style.left = pos + '%';
        handle.setAttribute('aria-valuenow', Math.round(pos));
        handle.setAttribute('aria-valuetext', T.baText.replace('{n}', Math.round(100 - pos)));
        frame.classList.toggle('hide-l', pos < 24);
        frame.classList.toggle('hide-r', pos > 76);
      }
      function fromX(x) {
        var r = frame.getBoundingClientRect();
        return (x - r.left) / r.width * 100;
      }

      var drag = null; // { id, x, y, active, onHandle }
      frame.addEventListener('pointerdown', function (e) {
        if (e.button > 0) return;
        touched = true;
        var onHandle = !!e.target.closest('.ba-handle');
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, active: false, onHandle: onHandle };
        // Maus und Griff: sofort ziehen. Finger auf dem Bild: erst entscheiden, ob gewischt oder gescrollt wird
        if (e.pointerType === 'mouse' || onHandle) {
          drag.active = true;
          frame.setPointerCapture(e.pointerId);
          frame.classList.add('is-dragging');
          if (!onHandle) set(fromX(e.clientX), true);
          if (e.pointerType === 'mouse') e.preventDefault();
        }
      });
      frame.addEventListener('pointermove', function (e) {
        if (!drag || e.pointerId !== drag.id) return;
        if (!drag.active) {
          var dx = Math.abs(e.clientX - drag.x), dy = Math.abs(e.clientY - drag.y);
          if (dx > 6 && dx > dy) {
            drag.active = true;
            frame.setPointerCapture(e.pointerId);
            frame.classList.add('is-dragging');
          } else return;
        }
        frame.classList.remove('is-gliding');
        set(fromX(e.clientX));
      });
      function end(e) {
        if (!drag || e.pointerId !== drag.id) return;
        var tap = !drag.active && e.type === 'pointerup' && Math.abs(e.clientX - drag.x) < 8 && Math.abs(e.clientY - drag.y) < 8;
        if (tap) set(fromX(e.clientX), true);
        drag = null;
        frame.classList.remove('is-dragging');
      }
      frame.addEventListener('pointerup', end);
      frame.addEventListener('pointercancel', end);

      handle.addEventListener('keydown', function (e) {
        var step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -20, PageUp: 20 }[e.key];
        if (e.key === 'Home') set(0, true);
        else if (e.key === 'End') set(100, true);
        else if (step) set(pos + step, true);
        else return;
        touched = true;
        e.preventDefault();
      });

      set(50);

      // Einmaliger kleiner Hinweis, dass man ziehen kann – nur wenn noch niemand dran war
      if (still || !('IntersectionObserver' in window)) return;
      var io = new IntersectionObserver(function (entries) {
        if (!entries[0].isIntersecting) return;
        io.disconnect();
        setTimeout(function () {
          if (touched) return;
          set(62, true);
          setTimeout(function () { if (!touched) set(50, true); }, 420);
        }, 500);
      }, { threshold: 0.6 });
      io.observe(frame);
    });
  })();

  /* Erklärpunkte auf den Screenshots der Auswertung: Maus zeigt per CSS, Antippen und Tastatur hier */
  (function hotspots() {
    var spots = Array.prototype.slice.call(document.querySelectorAll('[data-hs] .hs'));
    if (!spots.length) return;
    function shut(except) {
      spots.forEach(function (s) {
        if (s === except) return;
        s.classList.remove('open');
        s.querySelector('button').setAttribute('aria-expanded', 'false');
      });
    }
    spots.forEach(function (s) {
      var b = s.querySelector('button');
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var open = !s.classList.contains('open');
        shut(s);
        s.classList.toggle('open', open);
        b.setAttribute('aria-expanded', String(open));
      });
    });
    document.addEventListener('click', function (e) { if (!e.target.closest || !e.target.closest('.hs')) shut(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') shut(); });
  })();

  /* Hero-Video: Einblendungen über und unter dem Handy laufen mit dem Video mit */
  (function () {
    var fig = document.querySelector('.demo-fig'), v = fig && fig.querySelector('video.demo');
    if (!v) return;
    var caps = [].map.call(fig.querySelectorAll('.demo-cap[data-t]'), function (p) {
      var cues = p.dataset.t.split('|').map(function (c) { var i = c.indexOf(':'); return { t: parseFloat(c.slice(0, i)), x: c.slice(i + 1) }; });
      return { el: p, span: p.querySelector('span'), cues: cues, cur: null };
    });
    function show(c, txt) {
      if (c.cur === txt) return;
      c.cur = txt;
      var auto = txt.charAt(0) === '!', s = c.span;
      s.style.opacity = '0';
      setTimeout(function () {
        if (c.cur !== txt) return;
        s.textContent = auto ? txt.slice(1) : txt;
        s.classList.toggle('is-auto', auto);
        s.style.opacity = txt ? '1' : '0';
      }, still ? 0 : 160);
    }
    function sync() {
      if (!v.played.length && v.paused) return;   // noch Poster: Text im HTML passt dazu
      caps.forEach(function (c) {
        var txt = '';
        c.cues.forEach(function (q) { if (v.currentTime >= q.t) txt = q.x; });
        show(c, txt);
      });
    }
    v.addEventListener('timeupdate', sync);
    v.addEventListener('seeked', sync);
  })();
})();
