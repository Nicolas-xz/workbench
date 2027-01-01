// Atelier Optique · 全局轻量交互引擎（零框架依赖、0 空闲开销）
// 1. Pointer Spotlight：单监听追踪当前悬停卡片，实时写 --px / --py / --at-o（Linear / Raycast 质感）
// 2. 自动排除已有自定义 ::before 装饰的容器（如 .gy-body）与触屏 / 减少动效模式。

const SEL = '.fx-card, .ls-col';

if (matchMedia('(hover: hover) and (pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  let active = null;
  let raf = 0, lastX = 0, lastY = 0;

  const update = () => {
    raf = 0;
    if (!active || !active.isConnected) { active = null; return; }
    const r = active.getBoundingClientRect();
    if (!r.width || !r.height) return;
    active.style.setProperty('--px', (lastX - r.left).toFixed(1) + 'px');
    active.style.setProperty('--py', (lastY - r.top).toFixed(1) + 'px');
  };

  document.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    lastX = e.clientX;
    lastY = e.clientY;
    const hit = e.target?.closest?.(SEL) || null;
    if (hit !== active) {
      if (active) active.style.setProperty('--at-o', '0');
      active = hit;
      if (active) {
        active.classList.add('at-lit');
        active.style.setProperty('--at-o', '1');
      }
    }
    if (active && !raf) raf = requestAnimationFrame(update);
  }, { passive: true });

  document.addEventListener('pointerleave', () => {
    if (active) { active.style.setProperty('--at-o', '0'); active = null; }
  });
}
