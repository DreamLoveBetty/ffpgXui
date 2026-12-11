import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

interface StudioSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  displayValue: string;
  onChange: (value: number) => void;
  ariaLabel?: string;
  disabled?: boolean;
}

export function StudioSlider({
  label,
  value,
  min,
  max,
  step = 1,
  displayValue,
  onChange,
  ariaLabel,
  disabled = false
}: StudioSliderProps) {
  const ratio = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-ink-3">{label}</span>
        <span className="glass-chip min-w-[54px] rounded-md px-2 py-0.5 text-center text-[11px] font-semibold tabular-nums text-ink">
          {displayValue}
        </span>
      </div>
      <div className="flex items-center">
        <input
          type="range"
          aria-label={ariaLabel ?? label}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          className="studio-slider w-full disabled:cursor-not-allowed disabled:opacity-50"
          style={{
            background: `linear-gradient(to right, rgb(var(--c-primary)) 0%, rgb(var(--c-primary)) ${ratio}%, rgb(var(--c-line) / 0.12) ${ratio}%, rgb(var(--c-line) / 0.12) 100%)`
          }}
        />
      </div>
    </div>
  );
}

interface PillSwitchProps {
  label?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
  description?: string;
  disabled?: boolean;
}

export function PillSwitch({
  label,
  checked,
  onChange,
  ariaLabel,
  description,
  disabled = false
}: PillSwitchProps) {
  return (
    <div className="flex items-center justify-between gap-3">
      {(label || description) && (
        <div className="min-w-0">
          {label && <div className="text-[12px] font-medium text-ink-3">{label}</div>}
          {description && <div className="text-[11px] text-ink-muted">{description}</div>}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel ?? label ?? '切换开关'}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50 ${
          checked ? 'bg-primary' : 'bg-[rgba(118,118,128,0.24)]'
        }`}
      >
        <span
          className={`inline-block h-[18px] w-[18px] rounded-full shadow-[0_1px_3px_rgba(15,23,42,0.25),0_1px_1px_rgba(15,23,42,0.12)] transition-transform duration-150 ${
            checked ? 'translate-x-[18px] bg-on-primary' : 'translate-x-[2px] bg-white'
          }`}
        />
      </button>
    </div>
  );
}

interface AccordionSectionProps {
  title: string;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
  children?: ReactNode;
}

export function AccordionSection({
  title,
  open,
  onToggle,
  action,
  children
}: AccordionSectionProps) {
  return (
    <div className="border-b border-line/[0.07] py-2.5 last:border-b-0">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onToggle}
          className="flex flex-1 items-center gap-1.5 py-0.5 text-left text-[12px] font-semibold text-ink hover:text-ink"
        >
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-ink-muted" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-ink-muted" />
          )}
          <span>{title}</span>
        </button>
        {action && <div className="flex items-center">{action}</div>}
      </div>
      {open && children && <div className="mt-2.5 space-y-3 pl-1">{children}</div>}
    </div>
  );
}

interface SegmentedTabItem<T extends string> {
  id: T;
  label: string;
}

interface SegmentedTabsProps<T extends string> {
  items: Array<SegmentedTabItem<T>>;
  value: T;
  onChange: (id: T) => void;
  size?: 'sm' | 'md';
}

export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  size = 'sm'
}: SegmentedTabsProps<T>) {
  return (
    <div
      role="tablist"
      className="glass-segment-track inline-flex w-full items-center gap-1 rounded-xl p-1"
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={`flex-1 rounded-lg font-medium transition-all duration-150 ${
              size === 'sm' ? 'px-2.5 py-1.5 text-[12px]' : 'px-3.5 py-1.5 text-[13px]'
            } ${
              active
                ? 'glass-segment-thumb font-semibold'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
