/* A.M. Aliman page motion (GSAP + ScrollTrigger).
   - [data-anim]: page header pieces rise in on load, one after another.
   - Cards, tiles and section headings ease in as they scroll into view.
   Content stays visible if GSAP fails to load or the visitor prefers reduced motion. */
(function () {
  var gsap = window.gsap;
  if (!gsap) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var intro = document.querySelectorAll('[data-anim]');
  if (intro.length) {
    gsap.from(intro, { y: 12, opacity: 0, duration: 0.42, ease: 'power2.out', stagger: 0.035, clearProps: 'transform,opacity' });
  }

  var ST = window.ScrollTrigger;
  if (!ST) return;
  gsap.registerPlugin(ST);

  function skip(el) {
    return el.closest('#stage-landing') || el.closest('#stage-confirmation') || el.closest('[data-anim]') || el.closest('.hidden') || el.closest('.pw-marquee-track');
  }

  // Subtle parallax glide on hero banner collage while scrolling down
  var collageStage = document.getElementById('heroCollageStage');
  if (collageStage) {
    gsap.to(collageStage, {
      y: -14,
      ease: 'none',
      scrollTrigger: {
        trigger: '#stage-landing',
        start: 'top top',
        end: 'bottom top',
        scrub: 0.4
      }
    });
  }

  var items = [];
  document.querySelectorAll('.tile, .card, [data-reveal]').forEach(function (el) {
    if (!skip(el) && !el.parentElement.closest('.tile, .card')) items.push(el);
  });
  document.querySelectorAll('section h2').forEach(function (h) {
    if (h.closest('.tile, .card') || skip(h)) return;
    var head = h.parentElement && h.parentElement.classList.contains('text-center') ? h.parentElement : h;
    if (items.indexOf(head) === -1) items.push(head);
  });
  if (items.length) {
    gsap.set(items, { opacity: 0, y: 18 });
    ST.batch(items, {
      start: 'top 92%',
      once: true,
      onEnter: function (batch) {
        gsap.to(batch, {
          opacity: 1,
          y: 0,
          duration: 0.48,
          ease: 'power2.out',
          stagger: 0.05,
          clearProps: 'transform,opacity'
        });
      }
    });
  }

  // Scroll-reactive ambient mesh lighting (gentle parallax drift & color-zone shift)
  var ambientStage = document.getElementById('alimanAmbientStage');
  if (ambientStage) {
    var orb1 = ambientStage.querySelector('[data-ambient-orb="1"]');
    var orb2 = ambientStage.querySelector('[data-ambient-orb="2"]');
    var orb3 = ambientStage.querySelector('[data-ambient-orb="3"]');
    var orb4 = ambientStage.querySelector('[data-ambient-orb="4"]');
    var bookSec = document.getElementById('book-now');

    if (orb1 && orb2 && orb3 && orb4) {
      var tl = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: document.body,
          start: 'top top',
          endTrigger: bookSec || document.body,
          end: bookSec ? 'top center' : 'bottom bottom',
          scrub: 0.85
        }
      });

      // Hero -> Services -> Process -> Past Work / Why Us color & depth flow
      tl.to(orb1, { y: '18vh', x: '-8vw', scale: 0.92, opacity: 0.52 }, 0)
        .to(orb2, { y: '-14vh', x: '11vw', scale: 1.12, opacity: 1.0 }, 0)
        .to(orb3, { y: '-24vh', x: '-9vw', scale: 1.14, opacity: 0.98 }, 0)
        .to(orb4, { y: '-18vh', x: '-12vw', scale: 1.08, opacity: 0.88 }, 0);
    }
  }

  window.addEventListener('load', function () { ST.refresh(); });
})();

/* Lightweight fallback for ambient mesh scroll parallax if GSAP CDN is unavailable */
(function () {
  if (window.gsap && window.ScrollTrigger) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var stage = document.getElementById('alimanAmbientStage');
  if (!stage) return;
  var orb1 = stage.querySelector('[data-ambient-orb="1"]');
  var orb2 = stage.querySelector('[data-ambient-orb="2"]');
  var orb3 = stage.querySelector('[data-ambient-orb="3"]');
  var orb4 = stage.querySelector('[data-ambient-orb="4"]');
  if (!orb1 || !orb2 || !orb3 || !orb4) return;

  var ticking = false;
  function updateOrbs() {
    ticking = false;
    var bookSec = document.getElementById('book-now');
    var maxDist = bookSec ? Math.max(1, bookSec.offsetTop - window.innerHeight * 0.5) : Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    var p = Math.min(1, Math.max(0, (window.scrollY || 0) / maxDist));

    orb1.style.transform = 'translate3d(' + (-8 * p).toFixed(2) + 'vw,' + (18 * p).toFixed(2) + 'vh,0) scale(' + (1 - 0.08 * p).toFixed(3) + ')';
    orb1.style.opacity = (0.96 - 0.44 * p).toFixed(3);

    orb2.style.transform = 'translate3d(' + (11 * p).toFixed(2) + 'vw,' + (-14 * p).toFixed(2) + 'vh,0) scale(' + (1 + 0.12 * p).toFixed(3) + ')';
    orb2.style.opacity = (0.78 + 0.22 * p).toFixed(3);

    orb3.style.transform = 'translate3d(' + (-9 * p).toFixed(2) + 'vw,' + (-24 * p).toFixed(2) + 'vh,0) scale(' + (1 + 0.14 * p).toFixed(3) + ')';
    orb3.style.opacity = (0.62 + 0.36 * p).toFixed(3);

    orb4.style.transform = 'translate3d(' + (-12 * p).toFixed(2) + 'vw,' + (-18 * p).toFixed(2) + 'vh,0) scale(' + (1 + 0.08 * p).toFixed(3) + ')';
    orb4.style.opacity = (0.56 + 0.32 * p).toFixed(3);
  }

  window.addEventListener('scroll', function () {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(updateOrbs);
    }
  }, { passive: true });
  updateOrbs();
})();
