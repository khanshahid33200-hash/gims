import { animate, hover, inView, press, stagger } from 'motion';

const SPRING_SMOOTH = { type: 'spring', stiffness: 320, damping: 30, mass: 0.9 };
const SPRING_SNAPPY = { type: 'spring', stiffness: 460, damping: 32, mass: 0.75 };
const EASE_OUT = [0.22, 1, 0.36, 1];

const reduced = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const modalTokens = new WeakMap();
const toastTokens = new WeakMap();

function toArray(target) {
  if (!target) return [];
  if (typeof target === 'string') return Array.from(document.querySelectorAll(target));
  if (target instanceof Element) return [target];
  return Array.from(target).filter(Boolean);
}

function animateHeader(el) {
  if (!el || reduced()) return;
  animate(el, { opacity: [0, 1], y: [-8, 0] }, { duration: 0.35, ease: EASE_OUT });
}

function enterView(el, opts = {}) {
  if (!el || reduced()) return;
  const y = opts.y ?? 14;
  return animate(el, { opacity: [0, 1], y: [y, 0] }, SPRING_SMOOTH);
}

function staggerIn(target, opts = {}) {
  const els = toArray(target);
  if (!els.length || reduced()) return;
  const limit = opts.limit ?? els.length;
  const group = els.slice(0, limit);
  const y = opts.y ?? 12;
  const scale = opts.scale ?? 0.98;
  const delayStep = opts.step ?? 0.045;
  return animate(
    group,
    { opacity: [0, 1], y: [y, 0], scale: [scale, 1] },
    { ...SPRING_SMOOTH, delay: stagger(delayStep, { startDelay: opts.startDelay ?? 0 }) }
  );
}

function enterQuestion(container, dir = 1) {
  if (!container || reduced()) return;
  const head = container.querySelector('#qText');
  const opts = container.querySelectorAll('.opt');
  const shift = dir === 0 ? 0 : dir * 16;
  const y = dir === 0 ? 8 : 0;

  if (head) {
    animate(head, { opacity: [0, 1], x: [shift, 0], y: [y, 0] }, { duration: 0.24, ease: EASE_OUT });
  }
  if (opts.length) {
    animate(
      opts,
      { opacity: [0, 1], x: [shift * 0.65, 0], y: [6, 0] },
      { duration: 0.24, ease: EASE_OUT, delay: stagger(0.03, { startDelay: 0.02 }) }
    );
  }
}

function pulseSelect(el) {
  if (!el || reduced()) return;
  animate(el, { scale: [0.985, 1] }, SPRING_SNAPPY);
}

function pulseFocus(el) {
  if (!el || reduced()) return;
  animate(el, { scale: [0.88, 1] }, SPRING_SNAPPY);
}

function openModal(modalEl) {
  if (!modalEl) return;
  const token = (modalTokens.get(modalEl) || 0) + 1;
  modalTokens.set(modalEl, token);
  modalEl.classList.remove('hidden');
  if (reduced()) return;

  const card = modalEl.querySelector('.card');
  modalEl.style.opacity = '0';
  animate(modalEl, { opacity: [0, 1] }, { duration: 0.18, ease: EASE_OUT });
  if (card) {
    animate(card, { opacity: [0, 1], scale: [0.94, 1], y: [12, 0] }, SPRING_SNAPPY);
  }
}

function closeModal(modalEl, onDone) {
  if (!modalEl || modalEl.classList.contains('hidden')) {
    if (onDone) onDone();
    return;
  }
  const token = (modalTokens.get(modalEl) || 0) + 1;
  modalTokens.set(modalEl, token);

  const finish = () => {
    if (modalTokens.get(modalEl) !== token) return;
    modalEl.classList.add('hidden');
    modalEl.style.opacity = '';
    const card = modalEl.querySelector('.card');
    if (card) {
      card.style.opacity = '';
      card.style.transform = '';
    }
    if (onDone) onDone();
  };

  if (reduced()) {
    finish();
    return;
  }

  const card = modalEl.querySelector('.card');
  const p1 = animate(modalEl, { opacity: 0 }, { duration: 0.15, ease: 'easeIn' });
  const p2 = card
    ? animate(card, { opacity: 0, scale: 0.96, y: 8 }, { duration: 0.15, ease: 'easeIn' })
    : Promise.resolve();
  Promise.all([p1.finished, p2.finished]).then(finish, finish);
}

function bindButtons(target) {
  const els = toArray(target);
  if (!els.length || reduced()) return;
  els.forEach((el) => {
    if (el.dataset.motionBound) return;
    el.dataset.motionBound = '1';
    press(el, () => {
      if (el.disabled) return;
      animate(el, { scale: 0.965 }, { duration: 0.08, ease: 'easeOut' });
      return () => {
        animate(el, { scale: 1 }, SPRING_SNAPPY);
      };
    });
    hover(el, () => {
      if (el.disabled) return;
      animate(el, { y: -1 }, { duration: 0.14, ease: EASE_OUT });
      return () => {
        animate(el, { y: 0 }, { duration: 0.14, ease: EASE_OUT });
      };
    });
  });
}

function bindDelegatedPress(container, selector) {
  if (!container || reduced() || container.dataset.motionDelegated) return;
  container.dataset.motionDelegated = '1';
  let active = null;
  container.addEventListener('pointerdown', (e) => {
    const el = e.target.closest(selector);
    if (!el || el.disabled) return;
    active = el;
    animate(el, { scale: 0.94 }, { duration: 0.08, ease: 'easeOut' });
  });
  const release = () => {
    if (!active) return;
    const el = active;
    active = null;
    animate(el, { scale: 1 }, SPRING_SNAPPY);
  };
  container.addEventListener('pointerup', release);
  container.addEventListener('pointercancel', release);
  container.addEventListener('pointerleave', release);
}

function revealInView(target) {
  const els = toArray(target);
  if (!els.length || reduced()) return;
  els.forEach((el, idx) => {
    if (idx < 8) {
      animate(
        el,
        { opacity: [0, 1], y: [14, 0] },
        { ...SPRING_SMOOTH, delay: idx * 0.035 }
      );
      return;
    }
    el.style.opacity = '0';
    inView(
      el,
      () => {
        animate(el, { opacity: [0, 1], y: [14, 0] }, SPRING_SMOOTH);
      },
      { amount: 0.08 }
    );
  });
}

function animateBar(el, targetWidth) {
  if (!el) return;
  if (reduced()) {
    el.style.width = targetWidth;
    return;
  }
  animate(el, { width: ['0%', targetWidth] }, { duration: 0.55, ease: EASE_OUT });
}

function showToast(el, text, durationMs = 2600) {
  if (!el) return;
  const token = (toastTokens.get(el) || 0) + 1;
  toastTokens.set(el, token);
  el.textContent = text;
  el.classList.remove('hidden');

  if (!reduced()) {
    animate(el, { opacity: [0, 1], y: [14, 0], scale: [0.95, 1] }, SPRING_SNAPPY);
  }

  clearTimeout(el._t);
  el._t = setTimeout(() => {
    if (toastTokens.get(el) !== token) return;
    if (reduced()) {
      el.classList.add('hidden');
      return;
    }
    animate(el, { opacity: 0, y: 10, scale: 0.97 }, { duration: 0.18, ease: 'easeIn' }).finished.then(
      () => {
        if (toastTokens.get(el) !== token) return;
        el.classList.add('hidden');
        el.style.opacity = '';
        el.style.transform = '';
      },
      () => {}
    );
  }, durationMs);
}

function expandSection(el) {
  if (!el || reduced()) return;
  animate(el, { opacity: [0, 1], y: [-6, 0] }, { duration: 0.2, ease: EASE_OUT });
}

function openDrawer(sideEl) {
  if (!sideEl) return;
  sideEl.classList.add('open');
  if (reduced()) return;
  const pal = sideEl.querySelector('.pal');
  const bg = sideEl.querySelector('.drawerbg');
  if (bg) animate(bg, { opacity: [0, 1] }, { duration: 0.2, ease: EASE_OUT });
  if (pal) animate(pal, { x: ['100%', '0%'] }, SPRING_SMOOTH);
}

function closeDrawer(sideEl) {
  if (!sideEl || !sideEl.classList.contains('open')) return;
  if (reduced()) {
    sideEl.classList.remove('open');
    return;
  }
  const pal = sideEl.querySelector('.pal');
  const bg = sideEl.querySelector('.drawerbg');
  const p1 = bg ? animate(bg, { opacity: 0 }, { duration: 0.16, ease: 'easeIn' }).finished : Promise.resolve();
  const p2 = pal ? animate(pal, { x: '105%' }, { duration: 0.2, ease: 'easeIn' }).finished : Promise.resolve();
  Promise.all([p1, p2]).then(
    () => {
      sideEl.classList.remove('open');
      if (pal) pal.style.transform = '';
      if (bg) bg.style.opacity = '';
    },
    () => {
      sideEl.classList.remove('open');
    }
  );
}

export const MotionUI = {
  SPRING_SMOOTH,
  SPRING_SNAPPY,
  EASE_OUT,
  animate,
  stagger,
  animateHeader,
  enterView,
  staggerIn,
  enterQuestion,
  pulseSelect,
  pulseFocus,
  openModal,
  closeModal,
  bindButtons,
  bindDelegatedPress,
  revealInView,
  animateBar,
  showToast,
  expandSection,
  openDrawer,
  closeDrawer,
};

if (typeof window !== 'undefined') {
  window.MotionUI = MotionUI;
}
