import * as React from "react";

export interface ContextMenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  separatorBefore?: boolean;
  disabled?: boolean;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    window.addEventListener("mousedown", handleClick);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("mousedown", handleClick);
    };
  }, [onClose]);

  const left = Math.min(x, Math.max(8, window.innerWidth - 220));
  const top = Math.min(y, Math.max(8, window.innerHeight - items.length * 32 - 16));

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left, top }}
      className="fixed z-50 min-w-[200px] rounded-md border bg-popover p-1 text-xs text-popover-foreground shadow-lg"
    >
      {items.map((item) => (
        <React.Fragment key={item.id}>
          {item.separatorBefore && <div className="my-1 h-px bg-border" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              item.onSelect();
              onClose();
            }}
            className="flex w-full items-center rounded px-2.5 py-1.5 text-left hover:bg-accent hover:text-accent-foreground disabled:opacity-40"
          >
            {item.label}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}
