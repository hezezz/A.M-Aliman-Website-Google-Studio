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

  // Keep scrolling 100% silky: skip per-scroll-frame parallax scrubbing on the hero image.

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
    gsap.set(items, { opacity: 0, y: 14, force3D: true });
    ST.batch(items, {
      start: 'top 94%',
      once: true,
      onEnter: function (batch) {
        gsap.to(batch, {
          opacity: 1,
          y: 0,
          duration: 0.38,
          ease: 'power2.out',
          stagger: 0.035,
          force3D: true,
          overwrite: 'auto',
          clearProps: 'transform,opacity'
        });
      }
    });
  }

  // Keep scroll buttery-smooth: avoid heavy 4-orb ScrollTrigger scrubbing on every scroll frame.
  window.addEventListener('load', function () { ST.refresh(); });
})();
