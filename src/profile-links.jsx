import { createRoot } from 'react-dom/client';
import { TabBar } from 'glisse';

// Preserve native HTML links if JavaScript or the required browser APIs are unavailable.
const nav = document.querySelector('.profile-links');
if (nav && window.ResizeObserver && window.PointerEvent) {
  const items = Array.from(nav.querySelectorAll('a[href]'), link => {
    const href = link.getAttribute('href');
    const name = link.textContent.trim();
    const label = name === 'Google Scholar'
      ? <><span className="scholar-prefix">Google </span>Scholar</>
      : name;
    return { value: href, href, label };
  });
  // These are destinations, so no tab represents the current page.
  createRoot(nav).render(
    <TabBar role="none" items={items} value={null} data-lift-on-hover="" />
  );
}
