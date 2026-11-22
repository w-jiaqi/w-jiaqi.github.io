(() => {
  'use strict';
  const bar = document.querySelector('.profile-links');
  if (!bar) return;
  const links = [...bar.querySelectorAll('a')];
  const lens = document.createElement('span');
  lens.className = 'glass-lens';
  lens.setAttribute('aria-hidden', 'true');
  bar.prepend(lens);
  bar.classList.add('has-liquid-lens');

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const axes = ['x', 'y', 'width', 'height'];
  const current = { x: 0, y: 0, width: 80, height: 58 };
  const target = { ...current };
  const velocity = { x: 0, y: 0, width: 0, height: 0 };
  let active = null;
  let pressed = false;
  let pointerInside = false;
  let touchStart = null;
  let suppressDragClick = false;
  let frame = 0;
  let previousTime = 0;

  function paint() {
    lens.style.width = `${current.width}px`;
    lens.style.height = `${current.height}px`;
    lens.style.transform = `translate3d(${current.x}px, ${current.y}px, 0)`;
  }

  function settle() {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const axis of axes) {
      current[axis] = target[axis];
      velocity[axis] = 0;
    }
    paint();
  }

  function animate(time) {
    const dt = Math.min((time - previousTime) / 1000, 1 / 30);
    previousTime = time;
    let moving = false;
    for (const axis of axes) {
      // A damped spring gives the glass a brief elastic response, then rests.
      velocity[axis] += ((target[axis] - current[axis]) * 420 - velocity[axis] * 30) * dt;
      current[axis] += velocity[axis] * dt;
      moving ||= Math.abs(target[axis] - current[axis]) > .04 || Math.abs(velocity[axis]) > .04;
    }
    paint();
    if (moving) frame = requestAnimationFrame(animate);
    else settle();
  }

  function move() {
    if (reducedMotion.matches) return settle();
    if (!frame) {
      previousTime = performance.now();
      frame = requestAnimationFrame(animate);
    }
  }

  function focusedLink() {
    return links.find(link => link === document.activeElement && link.matches(':focus-visible'));
  }

  function activate(link, pointer) {
    if (!link) return;
    const entering = !active;
    active = link;
    const rect = link.getBoundingClientRect();
    const dx = pointer ? Math.max(-1, Math.min(1, (pointer.clientX - rect.left) / rect.width * 2 - 1)) : 0;
    const dy = pointer ? Math.max(-1, Math.min(1, (pointer.clientY - rect.top) / rect.height * 2 - 1)) : 0;
    const pull = reducedMotion.matches ? 0 : (pressed ? 4 : 2);
    target.width = link.offsetWidth + (pressed ? 26 : 15);
    target.height = bar.clientHeight + (pressed ? 26 : 18);
    target.x = link.offsetLeft + (link.offsetWidth - target.width) / 2 + dx * pull;
    target.y = (bar.clientHeight - target.height) / 2 + dy * pull;
    lens.style.setProperty('--light-x', `${50 + dx * 28}%`);
    lens.style.setProperty('--light-y', `${24 + dy * 16}%`);
    links.forEach(item => item.classList.toggle('is-lensed', item === link));
    if (entering) {
      // Materialize from the link's own bounds instead of flying in from an edge.
      current.width = link.offsetWidth;
      current.height = link.offsetHeight;
      current.x = link.offsetLeft;
      current.y = link.offsetTop;
      axes.forEach(axis => { velocity[axis] = 0; });
      paint();
    }
    bar.classList.add('is-interacting');
    bar.classList.toggle('is-pressed', pressed);
    move();
  }

  function nearestLink(event) {
    // Touch events stay captured by the first anchor; use coordinates, not target.
    return links.reduce((closest, link) => {
      const bounds = link.getBoundingClientRect();
      const distance = Math.abs(event.clientX - (bounds.left + bounds.width / 2));
      return distance < closest.distance ? { link, distance } : closest;
    }, { link: null, distance: Infinity }).link;
  }

  function deactivate() {
    pressed = false;
    bar.classList.remove('is-pressed', 'is-interacting');
    links.forEach(link => link.classList.remove('is-lensed'));
    if (active) {
      target.x = active.offsetLeft;
      target.y = active.offsetTop;
      target.width = active.offsetWidth;
      target.height = active.offsetHeight;
    }
    active = null;
    move();
  }

  bar.addEventListener('pointerenter', event => {
    pointerInside = true;
    if (event.pointerType !== 'touch') activate(nearestLink(event), event);
  });
  bar.addEventListener('pointermove', event => {
    const bounds = bar.getBoundingClientRect();
    pointerInside = event.clientX >= bounds.left && event.clientX <= bounds.right &&
      event.clientY >= bounds.top && event.clientY <= bounds.bottom;
    if (touchStart && Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y) > 10) {
      suppressDragClick = true;
    }
    if (!pointerInside) { deactivate(); return; }
    if (event.pointerType !== 'touch' || pressed) activate(nearestLink(event), event);
  });
  bar.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    suppressDragClick = false;
    touchStart = event.pointerType === 'touch' ? { x: event.clientX, y: event.clientY } : null;
    pressed = true;
    activate(nearestLink(event), event);
  });
  bar.addEventListener('pointerleave', () => {
    pointerInside = false;
    pressed = false;
    const focused = focusedLink();
    if (focused) activate(focused);
    else deactivate();
  });
  window.addEventListener('pointerup', event => {
    touchStart = null;
    if (!pressed) return;
    pressed = false;
    if (event.pointerType === 'touch') {
      pointerInside = false;
      deactivate();
    } else if (pointerInside) activate(active, event);
    else deactivate();
  });
  window.addEventListener('pointercancel', () => { touchStart = null; suppressDragClick = false; pointerInside = false; deactivate(); });
  window.addEventListener('blur', () => { touchStart = null; pointerInside = false; deactivate(); });
  bar.addEventListener('click', event => {
    // A touch drag previews the lens without accidentally opening the starting link.
    if (suppressDragClick && event.detail !== 0) event.preventDefault();
    suppressDragClick = false;
  });
  bar.addEventListener('focusin', event => { if (links.includes(event.target)) activate(event.target); });
  bar.addEventListener('focusout', () => {
    requestAnimationFrame(() => {
      const focused = focusedLink();
      if (focused) activate(focused);
      else if (!pointerInside) deactivate();
    });
  });
  bar.addEventListener('keydown', event => {
    if (event.key === 'Enter' && links.includes(event.target)) {
      pressed = true;
      activate(event.target);
    }
  });
  bar.addEventListener('keyup', event => {
    if (event.key === 'Enter') { pressed = false; if (active) activate(active); }
  });
  reducedMotion.addEventListener('change', () => { if (active) activate(active); });
  if ('ResizeObserver' in window) {
    new ResizeObserver(() => { if (active) activate(active); }).observe(bar);
  }
})();
