import { ChevronRight, type LucideIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import styles from "./MapSelector.module.css";

export default function InspectorSection({
  group, label, value, icon: Icon, children,
}: {
  group: string;
  label: string;
  value?: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <details className={styles.inspectorSection} name={group}>
      <summary className={styles.inspectorSummary}>
        <Icon size={16} aria-hidden="true" />
        <span className={styles.inspectorSummaryLabel}>{label}</span>
        {value && <span className={styles.inspectorValue} title={value}>{value}</span>}
        <ChevronRight className={styles.inspectorChevron} size={14} aria-hidden="true" />
      </summary>
      <div className={styles.inspectorSectionContent}>{children}</div>
    </details>
  );
}

export function AdvancedSettings({ group, label, children }: { group: string; label: string; children: ReactNode }) {
  return (
    <details className={styles.inlineAdvanced} name={group}>
      <summary aria-label={label}>高级设置 <ChevronRight size={13} aria-hidden="true" /></summary>
      <div className={styles.inspectorSectionContent}>{children}</div>
    </details>
  );
}

export function InspectorSwitch({
  label, checked, disabled, onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={styles.inspectorSwitch}>
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled}
        onChange={event => onChange(event.target.checked)} />
      <span className={styles.inspectorSwitchTrack} aria-hidden="true">{checked ? "ON" : "OFF"}</span>
    </label>
  );
}

export function SteppedAdjustment({
  label, value, levels, format, onChange,
}: {
  label: string;
  value: number;
  levels: readonly number[];
  format: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const ticksId = useId();
  const step = levels.reduce((nearest, level, index) =>
    Math.abs(level - value) < Math.abs(levels[nearest] - value) ? index : nearest, 0) + 1;
  const readout = format(value);
  return (
    <label className={styles.overlaySlider}>
      <span><span>{label}</span><span>{readout}</span></span>
      <input type="range" min={1} max={levels.length} step={1} value={step} list={ticksId} aria-label={label}
        aria-valuetext={`第 ${step} 档，${readout}`}
        onChange={event => onChange(levels[Number(event.target.value) - 1])} />
      <datalist id={ticksId}>{levels.map((level, index) => <option key={level} value={index + 1} />)}</datalist>
    </label>
  );
}
