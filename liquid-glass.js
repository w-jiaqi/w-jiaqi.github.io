/* Contact lens: interaction and DOM-aligned texture for Liquid Glass Studio. */
(() => {
  'use strict';
  const bar = document.querySelector('.profile-links');
  if (!bar) return;
  const links = [...bar.querySelectorAll('a')];
  const padding = 32;
  const canvas = document.createElement('canvas');
  canvas.className = 'glass-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const lens = document.createElement('span');
  lens.className = 'glass-shadow';
  lens.setAttribute('aria-hidden', 'true');
  bar.append(lens, canvas);
  const source = document.createElement('canvas');
  const ctx = source.getContext('2d');
  const reducedGlass = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let renderer = null;
  try {
    renderer = ctx ? window.LiquidGlassStudio?.createRenderer(canvas) || null : null;
  } catch (error) {
    console.warn('Liquid Glass is unavailable; keeping the native links.', error);
  }
  bar.classList.add('has-liquid-lens');
  bar.dataset.glassRenderer = renderer ? 'liquid-glass-studio-webgl2' : 'native-fallback';
  bar.classList.toggle('reduced-glass', reducedGlass.matches || !renderer);

  const axes = ['x', 'y', 'width', 'height', 'lift'];
  const current = { x: 0, y: 0, width: 80, height: 58, lift: 0 };
  const target = { ...current };
  const velocity = { x: 0, y: 0, width: 0, height: 0, lift: 0 };
  let active = null;
  let selected = null;
  let pressed = false;
  let pointerInside = false;
  let touchStart = null;
  let suppressDragClick = false;
  let frame = 0;
  let previousTime = 0;
  let lightAngle = -Math.PI / 4;
  let dpr = 1;
  let horizontalPadding = padding;
  let sceneWidth = 0;
  let sceneHeight = 0;
  let labels = [];

  function sizeScene() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    horizontalPadding = Math.min(padding, Math.max(0,
      Math.floor((document.documentElement.clientWidth - bar.offsetWidth) / 2 - 2)));
    sceneWidth = bar.offsetWidth + horizontalPadding * 2;
    sceneHeight = bar.offsetHeight + padding * 2;
    source.width = Math.round(sceneWidth * dpr);
    source.height = Math.round(sceneHeight * dpr);
    canvas.style.width = `${sceneWidth}px`;
    canvas.style.height = `${sceneHeight}px`;
    canvas.style.left = `${-horizontalPadding}px`;
    canvas.style.top = `${-padding}px`;
    const barBounds = bar.getBoundingClientRect();
    labels = links.map(link => {
      const span = link.querySelector('span');
      const bounds = span.getBoundingClientRect();
      const style = getComputedStyle(span);
      return {
        link, text: span.textContent,
        x: bounds.left - barBounds.left + bounds.width / 2 + horizontalPadding,
        y: bounds.top - barBounds.top + bounds.height / 2 + padding,
        font: `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
      };
    });
  }

  // Only the page background and these link labels are sampled by the shader.
  // No screenshot library,
  // remote images, page capture, or cross-origin texture is needed for file://.
  function paintSource(lift) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
    ctx.fillRect(0, 0, sceneWidth, sceneHeight);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    labels.forEach(label => {
      ctx.save();
      ctx.font = label.font;
      const metrics = ctx.measureText(label.text);
      const ascent = metrics.fontBoundingBoxAscent ?? 13;
      const descent = metrics.fontBoundingBoxDescent ?? 3;
      const amount = label.link === selected ? lift : 0;
      // The lifted label grows with the material, as in the iPhone held state.
      ctx.translate(label.x, label.y);
      ctx.scale(1 + amount * .09, 1 + amount * .09);
      ctx.fillStyle = `rgb(${53 * (1 - amount)}, ${72 + 50 * amount}, ${90 + 165 * amount})`;
      ctx.fillText(label.text, 0, (ascent - descent) / 2);
      ctx.restore();
    });
  }

  function paint() {
    const lift = Math.max(0, Math.min(1, current.lift));
    const hidden = lift < .015;
    const stretch = reducedMotion.matches ? 0 : Math.min(9, Math.abs(velocity.x) * .012);
    const width = Math.max(1, current.width + stretch);
    const height = Math.max(1, current.height - stretch * .18);
    const x = current.x - stretch / 2;
    const y = current.y + stretch * .09;
    lens.style.width = `${width}px`;
    lens.style.height = `${height}px`;
    lens.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    lens.style.setProperty('--lift', lift);
    bar.classList.toggle('is-interacting', !hidden);
    if (!renderer || reducedGlass.matches || hidden) return;
    try {
      paintSource(lift);
      const rendered = renderer.render({
        source, width: sceneWidth, height: sceneHeight, dpr, lift,
        lens: { x: x + horizontalPadding, y: y + padding, width, height, radius: height / 2 },
        optics: { refThickness: 10, refDistance: .016, refDispersion: 7, glareAngle: lightAngle },
      });
      if (rendered === false) throw new Error('WebGL rendering failed');
    } catch (error) {
      renderer.destroy();
      renderer = null;
      bar.dataset.glassRenderer = 'native-fallback';
      bar.classList.add('reduced-glass');
      console.warn('Liquid Glass is unavailable; keeping the native links.', error);
    }
  }
  sizeScene();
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
    selected = link;
    target.lift = 1;
    const rect = link.getBoundingClientRect();
    const dx = pointer ? Math.max(-1, Math.min(1, (pointer.clientX - rect.left) / rect.width * 2 - 1)) : 0;
    const dy = pointer ? Math.max(-1, Math.min(1, (pointer.clientY - rect.top) / rect.height * 2 - 1)) : 0;
    const pull = reducedMotion.matches ? 0 : (pressed ? 4 : 2);
    target.width = link.offsetWidth + (pressed ? 30 : 20);
    target.height = bar.clientHeight + (pressed ? 28 : 20);
    target.x = link.offsetLeft + (link.offsetWidth - target.width) / 2 + dx * pull;
    target.y = (bar.clientHeight - target.height) / 2 + dy * pull;
    lightAngle = -Math.PI / 4 + dx * .12 + dy * .06;
    links.forEach(item => item.classList.toggle('is-lensed', item === link));
    if (entering) {
      // Materialize from the link's own bounds instead of flying in from an edge.
      current.lift = 0;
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
    const containing = links.find(link => {
      const bounds = link.getBoundingClientRect();
      return event.clientX >= bounds.left && event.clientX <= bounds.right;
    });
    if (containing) return containing;
    return links.reduce((closest, link) => {
      const bounds = link.getBoundingClientRect();
      const distance = Math.abs(event.clientX - (bounds.left + bounds.width / 2));
      return distance < closest.distance ? { link, distance } : closest;
    }, { link: null, distance: Infinity }).link;
  }

  function deactivate() {
    pressed = false;
    target.lift = 0;
    bar.classList.remove('is-pressed');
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

  function resetInteraction() {
    touchStart = null;
    pointerInside = false;
    suppressDragClick = false;
    deactivate();
    // Page transitions can suspend animation frames or preserve them in BFCache.
    // Hide synchronously so returning to Safari never restores a held lens.
    settle();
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
  window.addEventListener('blur', resetInteraction);
  window.addEventListener('pagehide', resetInteraction);
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    resetInteraction();
    const focused = focusedLink();
    if (focused) activate(focused);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetInteraction();
  });
  canvas.addEventListener('webglcontextlost', () => {
    renderer = null;
    bar.dataset.glassRenderer = 'native-fallback';
    bar.classList.add('reduced-glass');
    deactivate();
  });
  bar.addEventListener('click', event => {
    // A touch drag previews the lens without accidentally opening the starting link.
    if (suppressDragClick && event.detail !== 0) event.preventDefault();
    suppressDragClick = false;
  });
  bar.addEventListener('focusin', event => {
    // A touch tap may focus its anchor after pointerup; only keyboard focus
    // should reopen the lens. Pointerdown already handles the held touch state.
    if (links.includes(event.target) && event.target.matches(':focus-visible')) activate(event.target);
  });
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
  reducedMotion.addEventListener('change', () => { if (active) activate(active); else settle(); });
  reducedGlass.addEventListener('change', () => {
    bar.classList.toggle('reduced-glass', reducedGlass.matches || !renderer);
    paint();
  });
  document.fonts?.ready.then(() => { sizeScene(); if (active) paint(); });
  window.addEventListener('resize', () => { sizeScene(); if (active) activate(active); });
  if ('ResizeObserver' in window) {
    new ResizeObserver(() => { sizeScene(); if (active) activate(active); else paint(); }).observe(bar);
  }
})();
