import React from 'react';
import { Check, CircleDot, Lock, LucideIcon, Search, X } from 'lucide-react';
import { STAGES } from '../../constants';
import { ProductionStage } from '../../types';

interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  actions?: React.ReactNode;
}

export function SectionHeader({ title, subtitle, eyebrow, actions }: SectionHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-1">
      <div className="min-w-0 space-y-1">
        {eyebrow && (
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
            {eyebrow}
          </p>
        )}
        <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white font-display text-balance">
          {title}
        </h2>
        {subtitle && (
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
}

interface SegmentedTabItem<T extends string> {
  id: T;
  label: string;
}

export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  fullWidthOnMobile = true,
}: {
  items: SegmentedTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  fullWidthOnMobile?: boolean;
}) {
  return (
    <div
      className={`inline-flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${
        fullWidthOnMobile ? 'w-full sm:w-fit' : 'w-fit'
      }`}
    >
      {items.map((item) => {
        const active = value === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors ${
              fullWidthOnMobile ? 'flex-1 sm:flex-initial' : ''
            } ${
              active
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

interface FilterBarProps {
  search: string;
  onSearchChange: (val: string) => void;
  searchPlaceholder?: string;
  children?: React.ReactNode;
}

export function FilterBar({
  search,
  onSearchChange,
  searchPlaceholder = 'Cari data...',
  children,
}: FilterBarProps) {
  return (
    <div className="bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 flex flex-col md:flex-row md:items-center gap-2.5">
      <div className="relative flex-1 min-w-0">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          className="w-full min-h-[40px] pl-10 pr-8 py-2 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-500"
        />
        {search && (
          <button
            type="button"
            aria-label="Hapus pencarian"
            onClick={() => onSearchChange('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2 shrink-0">{children}</div>}
    </div>
  );
}

interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  helper?: string;
  tone?: 'default' | 'accent' | 'positive' | 'danger';
  icon?: LucideIcon;
  onClick?: () => void;
}

export function MetricCard({
  label,
  value,
  helper,
  tone = 'default',
  icon: Icon,
  onClick,
}: MetricCardProps) {
  const toneClass =
    tone === 'accent'
      ? 'text-amber-600 dark:text-amber-400'
      : tone === 'positive'
      ? 'text-emerald-600 dark:text-emerald-400'
      : tone === 'danger'
      ? 'text-rose-600 dark:text-rose-400'
      : 'text-slate-900 dark:text-white';

  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{label}</p>
        {Icon && <Icon className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />}
      </div>
      <p className={`text-xl sm:text-2xl font-extrabold mt-1 tabular-nums ${toneClass}`}>{value}</p>
      {helper && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate tabular-nums">
          {helper}
        </p>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 rounded-2xl p-4 sm:p-5 transition-colors"
      >
        {content}
      </button>
    );
  }

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
      {content}
    </div>
  );
}

interface StatusIndicatorProps {
  icon?: LucideIcon;
  label: string;
  tone?: 'neutral' | 'accent' | 'positive' | 'danger';
}

export function StatusIndicator({ icon: Icon, label, tone = 'neutral' }: StatusIndicatorProps) {
  const color =
    tone === 'positive'
      ? 'text-emerald-600 dark:text-emerald-400'
      : tone === 'accent'
      ? 'text-amber-600 dark:text-amber-400'
      : tone === 'danger'
      ? 'text-rose-600 dark:text-rose-400'
      : 'text-slate-500 dark:text-slate-400';

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${color}`}>
      {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
      <span>{label}</span>
    </span>
  );
}

interface ModalFrameProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
}

export function ModalFrame({
  title,
  subtitle,
  eyebrow,
  onClose,
  children,
  maxWidthClass = 'max-w-lg',
}: ModalFrameProps) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div
        className={`w-full ${maxWidthClass} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4 my-6 shadow-2xl`}
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            {eyebrow && (
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                {eyebrow}
              </p>
            )}
            <h3 className="text-lg font-extrabold text-slate-900 dark:text-white font-display">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Tutup dialog"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 sm:p-10 text-center flex flex-col items-center justify-center gap-3">
      <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-400">
        <Icon className="w-5 h-5" />
      </div>
      <div className="space-y-1 max-w-md">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white font-display">
          {title}
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          {description}
        </p>
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-1 min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition-colors whitespace-nowrap shrink-0"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
      <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
        <div className="h-3 w-28 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="px-4 py-3.5 flex items-center justify-between gap-4">
            <div className="space-y-1.5 flex-1">
              <div className="h-3.5 w-44 max-w-[70%] rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="h-2.5 w-28 rounded bg-slate-100 dark:bg-slate-800/70 animate-pulse" />
            </div>
            <div className="h-7 w-16 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-2.5"
        >
          <div className="h-3 w-32 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
          <div className="h-4 w-64 max-w-[85%] rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
          <div className="h-3 w-full rounded bg-slate-100 dark:bg-slate-800/70 animate-pulse" />
        </div>
      ))}
    </div>
  );
}

interface StageStepperProps {
  currentStage: ProductionStage;
  onSelectStage?: (stage: ProductionStage) => void;
  stageAssessmentCounts?: Partial<Record<ProductionStage, number>>;
}

export function StageStepper({
  currentStage,
  onSelectStage,
  stageAssessmentCounts,
}: StageStepperProps) {
  const activeIdx = STAGES.findIndex((s) => s.key === currentStage);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 mb-3">
        <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Alur 4 Tahap Produksi Teater
        </p>
        <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400 tabular-nums">
          Tahap {activeIdx + 1} dari {STAGES.length}
        </span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {STAGES.map((st, idx) => {
          const isCurrent = st.key === currentStage;
          const isDone = idx < activeIdx;
          const count = stageAssessmentCounts?.[st.key];

          return (
            <button
              key={st.key}
              type="button"
              disabled={!onSelectStage}
              onClick={() => onSelectStage?.(st.key)}
              className={`min-h-[44px] p-3 rounded-xl border text-left transition-colors ${
                isCurrent
                  ? 'bg-amber-500/10 border-amber-500/60 dark:border-amber-400/60'
                  : isDone
                  ? 'bg-emerald-500/5 border-emerald-500/30 hover:border-emerald-500/50'
                  : 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800'
              } ${onSelectStage ? 'cursor-pointer' : 'cursor-default'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-[11px] font-bold uppercase tracking-wide ${
                    isCurrent
                      ? 'text-amber-700 dark:text-amber-400'
                      : isDone
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {idx + 1}. {st.label}
                </span>
                {isDone ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : isCurrent ? (
                  <CircleDot className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                ) : (
                  <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                )}
              </div>

              <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                <span className="font-mono font-semibold">Bobot {st.weight}%</span>
                {typeof count === 'number' && <span>{count} nilai</span>}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
