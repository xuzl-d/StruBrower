import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

/** 指示器与菜单项共用一个定位容器，滚动时跟随列表，切换时只移动背景。 */
export function MenuIndicator({ selector, active }: { selector: string; active: string | null }) {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const marker = ref.current!;
    const list = marker.parentElement!;
    const item = list.querySelector<HTMLElement>(selector);
    marker.hidden = !item;
    if (!item) return;

    const align = () => {
      const rect = item.getBoundingClientRect();
      if (!rect.width) return; // 打开账户中心时，工作台暂时隐藏。
      const bounds = list.getBoundingClientRect();
      const x = rect.left - bounds.left - list.clientLeft + list.scrollLeft;
      const y = rect.top - bounds.top - list.clientTop + list.scrollTop;
      marker.style.transform = `translate(${x}px, ${y}px)`;
      marker.style.width = `${rect.width}px`;
      marker.style.height = `${rect.height}px`;
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(list);
    observer.observe(item);
    // 标高重排时，选中项和列表的尺寸可能都不变。
    const order = new MutationObserver(align);
    order.observe(list, { childList: true });
    return () => {
      observer.disconnect();
      order.disconnect();
    };
  }, [selector, active]);

  return <span className="menu-indicator" ref={ref} aria-hidden />;
}

/** 收起过渡结束后释放子树，避免折叠的大模型仍逐帧生成构件列表。 */
export function MenuBranch({ open, children }: { open: boolean; children: () => ReactNode }) {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setMounted(false), 240);
    return () => window.clearTimeout(timer);
  }, [open]);

  return (
    <div className="menu-branch" inert={!open}>
      <div className="menu-rows">{open || mounted ? children() : null}</div>
    </div>
  );
}
