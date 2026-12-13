import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Glass } from 'glisse';

function ProfileLinks({ links }) {
  const row = useRef(null);
  const lens = useRef(null);
  const touch = useRef(null);
  const dragged = useRef(false);
  const [active, setActive] = useState(null);
  const [pressed, setPressed] = useState(false);
  const [position, setPosition] = useState(null);

  // The links have unequal widths. Keep one lens mounted as it slides between them.
  useLayoutEffect(() => {
    if (!active) {
      const timer = setTimeout(() => setPosition(null), 160);
      return () => clearTimeout(timer);
    }
    const measure = () => {
      const box = active.getBoundingClientRect();
      const nav = row.current.parentElement.getBoundingClientRect();
      setPosition({ left: box.left - nav.left, width: box.width });
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const link of row.current.children) observer.observe(link);
    return () => observer.disconnect();
  }, [active]);

  useEffect(() => {
    // Safari can freeze a page mid-press. Discard the glass before it is cached.
    function reset() {
      touch.current = null;
      dragged.current = false;
      flushSync(() => {
        setActive(null);
        setPressed(false);
        setPosition(null);
      });
    }
    function restore(event) {
      if (!event.persisted) return;
      reset();
      setActive(row.current.querySelector('a:focus-visible'));
    }
    function visibility() {
      if (document.hidden) reset();
    }
    window.addEventListener('blur', reset);
    window.addEventListener('pagehide', reset);
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('blur', reset);
      window.removeEventListener('pagehide', reset);
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  function press(event) {
    if (!event.isPrimary || event.button !== 0) return;
    dragged.current = false;
    if (event.pointerType === 'touch') {
      touch.current = { x: event.clientX, y: event.clientY };
    }
    setPressed(true);
    setActive(event.currentTarget);
  }

  function move(event) {
    if (!event.isPrimary) return;
    if (event.pointerType !== 'touch') {
      const link = event.currentTarget;
      setActive(link);
      // Pull the lens slightly toward the cursor without shifting the click target.
      if (lens.current) {
        const box = link.getBoundingClientRect();
        const dx = (event.clientX - box.left) / box.width - .5;
        const dy = (event.clientY - box.top) / box.height - .5;
        lens.current.style.setProperty('--pull-x', (dx * 5) + 'px');
        lens.current.style.setProperty('--pull-y', (dy * 4) + 'px');
      }
      return;
    }
    if (!touch.current) return;
    // Touch capture keeps the first anchor as the event target during a swipe.
    const { clientX: x, clientY: y } = event;
    if (Math.hypot(x - touch.current.x, y - touch.current.y) > 10) dragged.current = true;
    const underFinger = Array.from(row.current.children).find(link => {
      const box = link.getBoundingClientRect();
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    });
    setActive(underFinger ?? null);
  }

  function release(event) {
    if (!event.isPrimary) return;
    touch.current = null;
    setPressed(false);
    if (event.pointerType === 'touch' || event.type === 'pointercancel') setActive(null);
  }

  return (
    <>
      <div
        ref={row}
        className={pressed ? 'profile-labels is-pressed' : 'profile-labels'}
        data-glisse-backdrop=""
        onPointerLeave={event => {
          if (event.pointerType === 'touch') return;
          setPressed(false);
          setActive(row.current.querySelector('a:focus-visible'));
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onClick={event => {
          if (dragged.current && event.detail !== 0) event.preventDefault();
          dragged.current = false;
        }}
      >
        {links.map(({ href, label }) => (
          <a
            key={href}
            href={href}
            className={active?.getAttribute('href') === href ? 'is-lensed' : undefined}
            onPointerEnter={move}
            onPointerMove={move}
            onPointerDown={press}
            onFocus={event => {
              if (event.currentTarget.matches(':focus-visible')) setActive(event.currentTarget);
            }}
            onBlur={event => {
              if (event.currentTarget === active) setActive(null);
              setPressed(false);
            }}
            onKeyDown={event => { if (event.key === 'Enter') setPressed(true); }}
            onKeyUp={event => { if (event.key === 'Enter') setPressed(false); }}
          >
            <span>{label}</span>
          </a>
        ))}
      </div>
      {position && (
        <Glass
          ref={lens}
          variant="clear"
          aria-hidden="true"
          data-pressed={pressed ? '' : undefined}
          className={active ? 'profile-lens' : 'profile-lens is-leaving'}
          style={position}
        />
      )}
    </>
  );
}

// Keep the hrefs in the HTML so the page also works before the bundle loads.
const nav = document.querySelector('.profile-links');
if (nav && window.ResizeObserver && window.PointerEvent) {
  const links = Array.from(nav.querySelectorAll('a'), link => ({
    href: link.getAttribute('href'),
    label: link.textContent.trim(),
  }));
  createRoot(nav).render(<ProfileLinks links={links} />);
}
